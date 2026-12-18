// Notification outbox for supervisor lifecycle emails (notification_log, migration 0012).
//
// Duplicate protection, stated exactly: every email has a unique key (for example "app_received:<application>").
// The row is written before anything is sent, in the same D1 batch as the state change where there is one, so a
// retried request, a double tap or a second run of the daily job cannot queue a second copy. A sender claims a row
// (pending or failed to 'sending') with a guarded update before calling the email provider, so two senders cannot both
// send it. This gives at most one email per event in normal operation. It is not "exactly once": ZeptoMail offers no
// idempotency key, so if the provider accepts a message but the answer never reaches the Worker (a timeout or a lost
// connection), the row is marked 'unknown' and is never retried automatically. An administrator can see these on the
// System page, check the recipient's mailbox or the ZeptoMail log, and resend or mark as sent. A provider error (it
// answered, and refused) is 'failed' and retried by the daily job, up to three attempts in all.
import { sendMailResult } from './academy.js';
import { SITE } from './app-util.js';
import { nowIso, longDate } from './time.js';

const SUPPORT = 'hello@thewavelength.co.uk';
const REVIEW_TIME = `Supervisor applications are usually reviewed quickly. Please allow up to 3 business days during busy periods. If you have not heard from us after 3 business days, please contact us at ${SUPPORT}.`;
export const MAX_ATTEMPTS = 3;
const APP = `${SITE}/app/#`;

// A statement that queues one email. INSERT OR IGNORE: a second queue with the same key does nothing.
export function queueStmt(env, { key, learnerId = null, kind, to, toName = '', data = {} }) {
  return env.DB.prepare("INSERT OR IGNORE INTO notification_log (key, learner_id, kind, payload, status, created_at) VALUES (?,?,?,?,'pending',?)")
    .bind(String(key).slice(0, 200), learnerId, kind, JSON.stringify({ to, toName, data }), nowIso());
}
export async function queue(env, n) { await queueStmt(env, n).run(); return n.key; }

// Sends the given keys now (after a request), or every due row (daily job). Returns counts.
export async function deliver(env, keys = null, limit = 50) {
  const now = nowIso();
  const rows = keys
    ? ((await env.DB.prepare(`SELECT * FROM notification_log WHERE key IN (${keys.map(() => '?').join(',')}) AND status = 'pending'`).bind(...keys).all()).results || [])
    : ((await env.DB.prepare("SELECT * FROM notification_log WHERE (status = 'pending' OR (status = 'failed' AND attempts < ? AND (next_attempt_at IS NULL OR next_attempt_at <= ?))) ORDER BY created_at LIMIT ?").bind(MAX_ATTEMPTS, now, limit).all()).results || []);
  const out = { sent: 0, failed: 0, unknown: 0, skipped: 0 };
  for (const row of rows) {
    const claim = await env.DB.prepare("UPDATE notification_log SET status = 'sending', attempts = attempts + 1 WHERE key = ? AND status IN ('pending', 'failed')").bind(row.key).run();
    if (!(claim.meta && claim.meta.changes)) { out.skipped++; continue; }
    let p; try { p = JSON.parse(row.payload || '{}'); } catch { p = {}; }
    const msg = render(row.kind, p.data || {});
    if (!msg || !p.to) {
      await env.DB.prepare("UPDATE notification_log SET status = 'failed', attempts = ?, last_error = 'no template or recipient' WHERE key = ?").bind(MAX_ATTEMPTS, row.key).run();
      out.failed++; continue;
    }
    const res = await sendMailResult(env, { to: p.to, toName: p.toName || p.to, ...msg }).catch(() => 'unknown');
    if (res === 'sent') {
      // The payload (addresses and names) is no longer needed once the email has gone.
      await env.DB.prepare("UPDATE notification_log SET status = 'sent', sent_at = ?, payload = NULL, last_error = NULL WHERE key = ?").bind(nowIso(), row.key).run();
      out.sent++;
    } else if (res === 'unknown') {
      await env.DB.prepare("UPDATE notification_log SET status = 'unknown', last_error = 'no answer from the email provider' WHERE key = ?").bind(row.key).run();
      out.unknown++;
    } else {
      // 'refused' or 'off' (no email token): try again later, at most MAX_ATTEMPTS in all.
      const next = new Date(Date.now() + 6 * 3600e3).toISOString();
      await env.DB.prepare("UPDATE notification_log SET status = 'failed', last_error = ?, next_attempt_at = ? WHERE key = ?").bind(res === 'off' ? 'email sending is not set up' : 'refused by the email provider', next, row.key).run();
      out.failed++;
    }
  }
  return out;
}
// Sends in the background after a response, where the runtime allows it.
export function deliverLater(env, ctx, keys) {
  if (!keys || !keys.length) return;
  const p = deliver(env, keys).catch(() => null);
  if (ctx && ctx.waitUntil) ctx.waitUntil(p);
  return p;
}

// ---------- Templates ----------
// No email carries findings, registration numbers, evidence or reasons the recipient should not see.
const dot = (s) => (/[.!?]$/.test(s) ? s : `${s}.`);
const list = (a) => (a.length <= 1 ? a.join('') : `${a.slice(0, -1).join(', ')} and ${a[a.length - 1]}`);
export function render(kind, d) {
  const hi = d.firstName ? `Hello ${d.firstName},` : 'Hello,';
  const T = {
    app_received: () => ({
      subject: 'Wavelength supervisor application received',
      heading: 'Application received',
      paragraphs: [hi, 'Thank you for applying to be a Wavelength supervisor.', d.learner ? `Your application follows ${d.learner}'s invitation to supervise their ultrasound logbook. They will see that your supervisor verification is in progress.` : null, 'Your application is pending review by the Wavelength team.', REVIEW_TIME, 'We will contact you if we need more information.'],
      button: { href: `${APP}/supervisor`, label: 'See your application' },
    }),
    renew_received: () => ({
      subject: 'Supervisor renewal received',
      heading: 'Renewal received',
      paragraphs: [hi, 'Thank you for renewing your Wavelength supervisor status. Your renewal is pending review by the Wavelength team.', d.reviewOn ? `Your current approval runs until ${longDate(d.reviewOn)}. If your renewal is still being reviewed then, your status shows as "Renewal under review" for up to 30 days, as long as nothing else has changed.` : null, REVIEW_TIME],
      button: { href: `${APP}/supervisor`, label: 'See your renewal' },
    }),
    app_resubmitted: () => ({
      subject: 'Updated supervisor application received',
      heading: 'Updated application received',
      paragraphs: [hi, 'Thank you. We have received your updated Wavelength supervisor application and it is back with the Wavelength team for review.', REVIEW_TIME, 'We will contact you if we need more information.'],
      button: { href: `${APP}/supervisor`, label: 'See your application' },
    }),
    renew_resubmitted: () => ({
      subject: 'Updated supervisor renewal received',
      heading: 'Updated renewal received',
      paragraphs: [hi, 'Thank you. We have received your updated Wavelength supervisor renewal and it is back with the Wavelength team for review.', d.reviewOn ? `Your current approval runs until ${longDate(d.reviewOn)}. If your renewal is still being reviewed then, your status shows as "Renewal under review" for up to 30 days, as long as nothing else has changed.` : null, REVIEW_TIME],
      button: { href: `${APP}/supervisor`, label: 'See your renewal' },
    }),
    app_admin: () => ({
      subject: `${d.resubmitted ? 'Updated' : 'New'} supervisor ${d.renewal ? 'renewal' : 'application'} to review`,
      heading: `${d.resubmitted ? 'Updated supervisor' : 'Supervisor'} ${d.renewal ? 'renewal' : 'application'} waiting`,
      paragraphs: [d.resubmitted ? `A supervisor ${d.renewal ? 'renewal' : 'application'} (number ${d.application}) has been sent again with more information and is waiting for review.` : `A supervisor ${d.renewal ? 'renewal' : 'application'} (number ${d.application}) is waiting for review.`, d.basis ? `Basis: ${d.basis}.` : null, 'Open the supervisor verification console to review it. This email holds no personal details.'],
      button: { href: `${SITE}/admin/supervisors/?tab=new`, label: 'Open the console' },
    }),
    app_more: () => ({
      subject: 'More information needed for your supervisor application',
      heading: 'More information needed',
      paragraphs: [hi, 'The Wavelength team has looked at your supervisor application and needs a little more information before deciding.', d.note ? `What we need: ${d.note}` : null, 'Add it in the app and send your application again. You do not need to start again.', `Questions: ${SUPPORT}.`],
      button: { href: `${APP}/supervisor/apply`, label: 'Update your application' },
    }),
    // Sent only after the approval is saved (it is queued in the same D1 batch). groups: one line per approved
    // pathway and role (worker/verification/status.js groupLine), from the approval rows just written. Rows queued
    // before October 2026 carry areas instead.
    app_approved: () => ({
      subject: d.renewal ? 'Wavelength | Supervisor Verification Renewed' : 'Wavelength | Supervisor Verification Approved',
      heading: d.renewal ? 'Supervisor verification renewed' : 'Supervisor verification approved',
      paragraphs: [hi,
        d.renewal ? 'Your supervisor verification has been renewed by Wavelength.' : 'Your supervisor verification has been approved by Wavelength.',
        ...(d.groups && d.groups.length ? [`Your approved ${d.groups.length === 1 ? 'pathway and modules are' : 'pathways and modules are'}:`, ...d.groups.map((g) => `${g}.`)] : d.areas && d.areas.length ? [`Approved to supervise: ${list(d.areas)}.`] : []),
        d.reviewOn ? `Your approval runs until ${longDate(d.reviewOn)}. We will remind you to renew from 60 days before.` : null,
        d.learners && d.learners.length ? `${list(d.learners)} ${d.learners.length === 1 ? 'is' : 'are'} waiting: your supervision is now active.` : null,
        'Your verified status is available in your Wavelength profile, under Me, Wavelength supervisor.',
        'You may review eligible supervision requests in accordance with the relevant training requirements.',
        'This is Wavelength’s own verification. It is not accreditation or endorsement by RCEM, FAMUS, FUSIC, the GMC or any other body.',
        'Thank you for supporting ultrasound education.',
        'Wavelength · Tune In · Gain Clarity'],
      button: { href: `${APP}/supervisor`, label: 'Open your Wavelength profile' },
    }),
    app_rejected: () => ({
      subject: 'Update on your Wavelength supervisor application',
      heading: 'Your supervisor application',
      paragraphs: [hi, 'Thank you for applying to be a Wavelength supervisor. After review, the Wavelength team has not been able to approve your application at this time.', d.reason ? `Reason: ${d.reason}` : null, d.mayReapply ? 'You are welcome to apply again with further evidence or a fuller explanation of your experience.' : 'Please contact us before applying again.', 'Your Wavelength account and logbook are not affected.', `Questions: ${SUPPORT}.`],
    }),
    link_active: () => ({
      subject: 'Your supervisor is now active',
      heading: 'Supervisor active',
      paragraphs: [hi, `${d.supervisor} is now a Wavelength Verified Supervisor and your supervision link is active.`, 'You can send sign-off and assessment requests to their dashboard.'],
      button: { href: `${APP}/supervisors`, label: 'Open your supervisors' },
    }),
    link_ended: () => ({
      subject: 'Your supervisor request',
      heading: 'Supervisor not available',
      paragraphs: [hi, `${d.supervisor} is not available as a Wavelength supervisor at present, so your supervision request has ended.`, 'Please arrange another suitable supervisor. You can invite them from the app, or send a one-off sign-off link to someone who supervised your scan.'],
      button: { href: `${APP}/supervisors`, label: 'Open your supervisors' },
    }),
    renew: () => ({
      subject: d.days <= 7 ? 'Your Wavelength supervisor status ends in a week' : 'Your Wavelength supervisor status is due for renewal',
      heading: 'Time to renew',
      paragraphs: [hi, `Your Wavelength supervisor approval runs until ${longDate(d.reviewOn)}.`, 'Renewing takes a few minutes: check your details, confirm what has not changed, and make a fresh declaration. You only need new evidence for anything that has changed or expired.', 'If you do not renew, your supervisor status ends on that date. Records you have already signed stay valid.'],
      button: { href: `${APP}/supervisor`, label: 'Renew now' },
    }),
    expired: () => ({
      subject: 'Your Wavelength supervisor status has expired',
      heading: 'Supervisor status expired',
      paragraphs: [hi, d.underReview ? 'Your renewal is still under review, and the 30-day grace period has ended, so your supervisor status is paused until the Wavelength team approves it.' : `Your Wavelength supervisor approval ended on ${longDate(d.reviewOn)}.`, 'You cannot complete new supervisor sign-offs or assessments through Wavelength until you are approved again.', 'Scans and assessments you validly supervised while your status was active remain part of your trainees’ portfolios.', d.underReview ? 'We will email you as soon as your renewal is decided.' : 'To supervise through Wavelength again, renew from the app. Your previous details are filled in for you.', `Questions: ${SUPPORT}.`],
      button: { href: `${APP}/supervisor`, label: d.underReview ? 'See your renewal' : 'Apply again' },
    }),
    withdrawn: () => ({
      subject: 'Your Wavelength supervisor status has ended',
      heading: 'Supervisor status ended',
      paragraphs: [hi, 'Your Wavelength supervisor status has now ended.', 'You will no longer be able to complete new supervisor sign-offs or assessments through Wavelength.', 'Scans and assessments you validly supervised while your status was active remain part of your trainees’ historical portfolios.', 'Please make sure any trainees you currently supervise are aware that they will need to arrange ongoing supervision. Wavelength will also notify trainees linked to your account.', 'If you wish to supervise through Wavelength again in future, you may submit a new supervisor application.', `Questions: ${SUPPORT}.`],
    }),
    revoked: () => ({
      subject: 'Change to your Wavelength supervisor status',
      heading: 'Change to your supervisor status',
      paragraphs: [hi, d.all ? 'The Wavelength team has ended your Wavelength supervisor approval.' : `The Wavelength team has ended your Wavelength supervisor approval for: ${list(d.areas || [])}.`, d.reason ? `Reason: ${d.reason}` : null, d.all ? 'You can no longer complete supervisor sign-offs or assessments through Wavelength.' : 'Your approval for other areas is not affected.', 'Records you signed while approved stay valid.', `If you have questions, or think this is a mistake, contact ${SUPPORT}.`],
    }),
    lapse: () => ({
      subject: 'Your Wavelength supervisor status is paused',
      heading: 'Supervisor status paused',
      paragraphs: [hi, 'Your Wavelength supervisor status is paused because something it relies on is no longer current:', d.reason || 'a professional registration or credential.', 'While it is paused you cannot complete supervisor sign-offs or assessments through Wavelength. It resumes on its own once this is put right. Your trainees will be told only if it lasts more than 14 days.', `If you think this is a mistake, contact ${SUPPORT}.`],
      button: { href: `${APP}/supervisor`, label: 'See your status' },
    }),
    unavailable: () => ({
      subject: 'Your supervisor is no longer available on Wavelength',
      heading: 'Supervisor no longer available',
      paragraphs: [hi, `${d.supervisor} is no longer available for new supervision through Wavelength.`, 'Sign-offs and assessments they completed while active stay in your portfolio.', d.returned ? `${d.returned} open ${d.returned === 1 ? 'request has' : 'requests have'} come back to you. In the app you can send ${d.returned === 1 ? 'it' : 'them'} to another approved supervisor or to a one-off assessor, or cancel ${d.returned === 1 ? 'it' : 'them'}. Nothing needs re-entering.` : null, 'Please arrange another suitable supervisor.'],
      button: { href: `${APP}/supervisors`, label: 'Open your supervisors' },
    }),
    // Source monitoring (worker/monitor/run.js): only when something needs a person, never for routine checks.
    monitor_summary: () => ({
      subject: 'Wavelength | Source monitoring: review needed',
      heading: 'Source monitoring',
      paragraphs: [
        (d.items || []).length ? `${d.items.length} change${d.items.length === 1 ? '' : 's'} to review:` : null,
        ...(d.items || []).slice(0, 15).map((i) => `${i.name} (${i.classification.replace(/_/g, ' ')}): ${i.summary}`),
        (d.failing || []).length ? `Failing repeatedly: ${(d.failing || []).map((f) => `${f.name} (${f.failures} failures in a row)`).join('; ')}.` : null,
        'No Wavelength guide has been changed. Review each item and update the guide through the normal release if needed. This email holds no personal details.',
      ],
      button: { href: `${SITE}/admin/sources/`, label: 'Open source monitoring' },
    }),
    signup_exists: () => ({
      subject: 'Someone tried to create a Wavelength account with your email',
      heading: 'You already have an account',
      paragraphs: [hi, 'Someone, perhaps you, tried to create a new Wavelength account with this email address. You already have an account, so nothing has changed.', 'If it was you, log in with your password. If you have forgotten it, use the option to reset your password on the login screen.', 'If it was not you, you can ignore this email. Your account and logbook have not been changed.'],
      button: { href: `${SITE}/app/`, label: 'Log in' },
    }),
    search_request: () => ({
      subject: 'New supervision request on Wavelength',
      heading: 'Supervision request',
      paragraphs: [hi, `${d.learner} found you in Wavelength's supervisor search and asked you to supervise their ultrasound logbook.`, 'Accept or decline it in your supervisor dashboard. Nothing is shared until you accept.'],
      button: { href: `${APP}/supervise`, label: 'Open your dashboard' },
    }),
    // Request and outcome notices (alerts.js, 19 Oct 2026). Names and counts only: no findings, images or reasons.
    // The links open the right screen of the logbook (in the app itself once it handles app links, 1.0.20).
    req_signoff: () => ({
      subject: `${d.learner} sent you ${d.count === 1 ? 'a scan' : `${d.count} scans`} to sign off`,
      heading: 'Sign-off request',
      paragraphs: [hi, `${d.learner} sent you ${d.count === 1 ? 'a scan' : `${d.count} scans`} to review and sign off in Wavelength.`, 'Open your supervisor dashboard to review and sign, or to decline with a reason so they can ask someone else.'],
      button: { href: `${APP}/supervise${d.lid ? `/${Number(d.lid)}` : ''}`, label: 'Review and sign' },
    }),
    req_assess: () => ({
      subject: `${d.learner} sent you an assessment to complete`,
      heading: 'Assessment request',
      paragraphs: [hi, `${d.learner} asked you to complete a ${String(d.kind || 'assessment').toLowerCase()} in Wavelength.`, 'Open your supervisor dashboard to complete and sign it, or to decline with a reason so they can ask someone else.'],
      button: { href: `${APP}/supervise${d.lid ? `/${Number(d.lid)}` : ''}`, label: 'Open the assessment' },
    }),
    rem_signoff: () => ({
      subject: `Reminder: ${d.learner} is waiting for your sign-off`,
      heading: 'Waiting for your sign-off',
      paragraphs: [hi, `${d.learner} sent you scans to sign off in Wavelength three days ago, and they are still waiting.`, 'If you cannot review them, decline the request with a reason so they can ask someone else.'],
      button: { href: `${APP}/supervise${d.lid ? `/${Number(d.lid)}` : ''}`, label: 'Review and sign' },
    }),
    rem_assess: () => ({
      subject: `Reminder: ${d.learner} is waiting for an assessment`,
      heading: 'Waiting for your assessment',
      paragraphs: [hi, `${d.learner} asked you to complete an assessment in Wavelength three days ago, and it is still waiting.`, 'If you cannot do it, decline the request with a reason so they can ask someone else.'],
      button: { href: `${APP}/supervise${d.lid ? `/${Number(d.lid)}` : ''}`, label: 'Open the assessment' },
    }),
    as_signed: () => ({
      subject: `Your ${String(d.kind || 'assessment').toLowerCase()} has been signed`,
      heading: 'Assessment signed',
      paragraphs: [hi, `${d.supervisor} completed and signed your ${String(d.kind || 'assessment').toLowerCase()} in Wavelength.`, 'Open the app to read it.', 'To stop these emails, untick the setting under Me, Settings, in the app.'],
      button: { href: `${APP}/assess`, label: 'See your assessment' },
    }),
    req_declined: () => ({
      subject: `${d.supervisor} could not take your ${d.what}`,
      heading: 'Request declined',
      paragraphs: [hi, `${d.supervisor} declined your ${d.what} in Wavelength and gave a reason.`, 'Open the app to read the reason, then send it to another supervisor or cancel it.', 'To stop these emails, untick the setting under Me, Settings, in the app.'],
      button: { href: `${APP}/${d.where || 'signoff'}`, label: 'Open your requests' },
    }),
    req_more: () => ({
      subject: `${d.supervisor} needs more information`,
      heading: 'More information requested',
      paragraphs: [hi, `${d.supervisor} looked at your ${d.what === 'as' ? 'assessment request' : 'scans'} in Wavelength and asked for more before signing.`, 'Open the app to read what they need, add it, then send it back to them.', 'To stop these emails, untick the setting under Me, Settings, in the app.'],
      button: { href: `${APP}/${d.what === 'as' ? 'assess' : 'signoff'}`, label: 'See what they asked' },
    }),
    req_resent: () => ({
      subject: `${d.learner} sent back the ${d.what === 'as' ? 'assessment' : 'scans'} you asked about`,
      heading: 'Sent back to you',
      paragraphs: [hi, `${d.learner} added the information you asked for and sent the ${d.what === 'as' ? 'assessment request' : (d.count === 1 ? 'scan' : `${d.count} scans`)} back to you in Wavelength.`, 'Open your supervisor dashboard to review and sign.'],
      button: { href: `${APP}/supervise${d.lid ? `/${Number(d.lid)}` : ''}`, label: 'Review and sign' },
    }),
    // The weekly Pearl email (worker/newsletter.js tellOwner), only when a person must act. d.reason picks the text.
    newsletter_alert: () => newsletterAlert(d),
    // Courses (worker/course-delegates.js), to the owner only: a paid booking, and who is coming before a course day.
    course_booking: () => ({
      subject: `New booking: ${d.name || d.email}${d.needs ? ` (${d.needs.slice(0, 60)})` : ''}`,
      heading: 'New course booking',
      paragraphs: [`${d.name || 'Someone'} has booked ${d.course ? `${d.course}, ${d.when}` : 'a course. The payment does not say which date, so please assign it on the Courses page'}.`,
        dot(`Dietary, access or other notes: ${d.needs || 'left blank'}`),
        d.role ? dot(`Job and workplace: ${d.role}`) : null, d.phone ? `Phone: ${d.phone}.` : null, `Email: ${d.email || 'not given'}.`,
        `Paid: £${(d.paid / 100).toFixed(2)}.`, d.count ? `Delegates on this date so far: ${d.count}.` : null],
      button: { href: `${SITE}/admin/business/courses/`, label: 'Open the Courses page' },
    }),
    // Volunteer scanning models (worker/course-volunteers.js), to the owner only: a sign-up, and every feedback form.
    volunteer_signup: () => {
      const dates = d.dates || [];
      const waits = (x) => !x.already && (x.status || 'requested') === 'requested';
      const how = (x) => (x.already ? `already on this date (${x.already})` : waits(x) ? 'waiting for you to accept' : x.status === 'confirmed' ? 'confirmed automatically' : 'on the reserve list, because the places are filled');
      return {
        subject: `${dates.some(waits) ? 'Volunteer waiting for you' : dates.length && dates.every((x) => x.status === 'confirmed' && !x.already) ? 'Volunteer confirmed' : 'New volunteer'}: ${d.name || d.email}${dates.length ? ` for ${dates.map((x) => x.label).join('; ').slice(0, 90)}` : ''}`,
        heading: 'New volunteer sign-up',
        paragraphs: [`${d.name || 'Someone'} has signed up to volunteer as a scanning model.`,
          ...(dates.length ? dates.map((x) => dot(`${x.label}: ${how(x)}, ${x.confirmed} of ${x.places} places confirmed so far`)) : [d.ready === false ? 'Course dates cannot be chosen until migration 0023 is applied.' : 'They did not choose a course date.']),
          d.other ? dot(`Also ticked: ${d.other}`) : null,
          d.role ? dot(`Role: ${d.role}`) : null, d.phone ? `Mobile: ${d.phone}.` : null, `Email: ${d.email || 'not given'}.`,
          d.needs ? dot(`Dietary or access requirements: ${d.needs}`) : null,
          d.notes ? dot(`To know in advance: ${d.notes}`) : null,
          dates.some(waits) ? `${d.notes ? 'Please read their note, then press' : 'Please press'} Accept or Decline on the Volunteers page. They have been emailed that their place is not confirmed yet.` : dates.some((x) => !x.already) ? 'They have been emailed. You do not need to do anything.' : dates.length ? null : 'To give them a date, choose it beside their name on the Volunteers page and press Accept.'],
        button: { href: `${SITE}/admin/volunteers/`, label: 'Open the Volunteers page' },
      };
    },
    volunteer_feedback: () => ({
      subject: d.flagged ? `Volunteer feedback needs your attention: ${d.name}` : `Volunteer feedback: ${d.name} (overall ${d.overall}/5)`,
      heading: d.flagged ? 'Volunteer feedback: please read' : 'Volunteer feedback',
      paragraphs: [d.flagged ? `${d.name} sent their volunteer feedback for ${d.course}, ${d.when}, and it needs your attention: ${[d.concerns ? 'they raised a concern' : null, d.dignity <= 3 ? `dignity and respect scored ${d.dignity}/5` : null, d.consent <= 3 ? `asking before scanning and stopping scored ${d.consent}/5` : null].filter(Boolean).join(', ')}. Please contact them personally.` : `${d.name} sent their volunteer feedback for ${d.course}, ${d.when}. Their certificate has been emailed to them.`,
        d.concerns ? dot(`Their concern, in their words: ${d.concernsText}`) : 'No concerns raised.',
        `Scores out of 5: overall ${d.overall}, explained before scanning ${d.explained}, dignity and respect ${d.dignity}, asked before scanning and able to stop ${d.consent}, comfort and privacy ${d.comfort}.`,
        d.chaperone ? dot(`Offered a chaperone: ${d.chaperone}`) : null, d.again ? dot(`Would volunteer again: ${d.again}`) : null,
        d.comments ? dot(`Other comments: ${d.comments}`) : null,
        `Contact: ${[d.email, d.phone].filter(Boolean).join(', ')}.`],
      button: { href: `${SITE}/admin/volunteers/`, label: 'Open the Volunteers page' },
    }),
    // Joining instructions (worker/joining.js), to the owner only: a date not approved, or an email that finally failed.
    joining_alert: () => {
      const button = { href: `${SITE}${d.path}`, label: 'Open the joining instructions' };
      if (d.reason === 'failed') {
        const n = d.people.length;
        return {
          subject: `Joining instructions did not reach ${n} ${n === 1 ? 'delegate' : 'delegates'}: ${d.course}, ${d.when}`,
          heading: 'Joining instructions not sent',
          paragraphs: [`These delegates on ${d.course}, ${d.when}, may not have their joining instructions:`,
            ...d.people.map((p) => `${p.name}: ${p.unknown ? 'the email provider did not answer, so it may or may not have arrived. Ask them before sending it again.' : 'the email provider refused it. Check their email address.'}`),
            'On the joining instructions page, choose "Send again", or "Mark as sent by hand" if you send it yourself.'],
          button,
        };
      }
      const wait = d.waiting && d.due ? `${d.waiting} ${d.waiting === 1 ? 'delegate is' : 'delegates are'} waiting for joining instructions` : '';
      return {
        subject: `${wait ? `${wait}: ` : 'Joining instructions need your approval: '}${d.course}, ${d.when}`,
        heading: d.state === 'lapsed' ? 'Please approve the joining instructions again' : 'Joining instructions are not approved',
        paragraphs: [`${d.course} is on ${d.when}${d.days ? `, in ${d.days} ${d.days === 1 ? 'day' : 'days'}` : ', today'}. ${d.state === 'lapsed' ? 'The wording has changed since you approved it' : 'Its joining instructions are not approved'}, so nothing is being sent.`,
          wait ? `${wait}.` : null,
          ...(d.problems || []).map((x) => `Still to do: ${x}`),
          d.problems && d.problems.length ? 'Fill in what is missing, read the preview, then press Approve.' : 'Open the page, read the preview, then press Approve.',
          'Once you approve, every delegate gets the email by itself, and so does anyone who books later.'],
        button,
      };
    },
    course_brief: () => {
      const vols = d.volunteers || [];
      const told = (d.people || []).filter((p) => p.needs), quiet = (d.people || []).filter((p) => !p.needs), n = (d.people || []).length;
      const volsTold = vols.filter((v) => v.needs);
      return {
        subject: `${n} ${n === 1 ? 'delegate' : 'delegates'} coming: ${d.course}, ${d.when}${d.volunteerShort ? ' (more volunteers needed)' : ''}`,
        heading: 'Who is coming',
        paragraphs: [`${n} ${n === 1 ? 'delegate is' : 'delegates are'} coming to ${d.course} on ${d.when}. ${vols.length ? `${vols.length} scanning ${vols.length === 1 ? 'volunteer is' : 'volunteers are'} confirmed. For lunch, add them, yourself and the faculty.` : 'No scanning volunteers are confirmed yet. For lunch, add yourself, the faculty and the scanning volunteers.'}`,
          d.volunteerShort ? `${d.volunteerShort} Confirm more on the Volunteers page.` : null,
          told.length || volsTold.length ? 'Dietary, access and other notes:' : 'Nobody has told us about any dietary or access needs.', ...told.map((p) => dot(`${p.name}: ${p.needs}`)), ...volsTold.map((v) => dot(`${v.name} (volunteer): ${v.needs}`)),
          quiet.length ? `Left it blank: ${list(quiet.map((p) => p.name))}.` : null,
          'Contacts for the day:', ...(d.people || []).map((p) => `${[p.name, p.role, p.phone || 'no phone number'].filter(Boolean).join(', ')}.`),
          vols.length ? 'Scanning volunteers:' : null, ...vols.map((v) => `${v.name}, volunteer, ${v.phone || 'no phone number'}.${v.notes ? ` To know in advance: ${v.notes}` : ''}`)],
        button: { href: `${SITE}/admin/business/courses/`, label: 'Open the Courses page' },
      };
    },
  };
  const f = T[kind];
  if (!f) return null;
  const m = f();
  m.paragraphs = m.paragraphs.filter(Boolean);
  m.text = m.paragraphs.join('\n\n') + (m.button ? `\n\n${m.button.label}: ${m.button.href}` : '');
  return m;
}

// The owner's email about the weekly Pearl send: what happened and the clicks that fix it. The send itself retries
// hourly on Tuesdays and sends a missed issue first the next Tuesday, so every email ends by saying nothing else is due.
const ADMIN_NEWS = `${SITE}/admin/newsletter/`;
const AFTER = 'Nothing else is needed. The website tries again every hour on Tuesdays until 6:30pm, and an issue that missed its Tuesday goes out first the next week, so no issue is skipped.';
function newsletterAlert(d) {
  const reconnect = ['1. Open thewavelength.co.uk/admin/newsletter/ (the button below) and sign in.', '2. Click "Reconnect Zoho Campaigns".', '3. On the Zoho page, click "Accept".', '4. Back on the Newsletter page, check the top line reads "Connected to Zoho Campaigns."'];
  const R = {
    reconnect: { subject: 'Weekly Pearl email: Zoho needs reconnecting', heading: 'Zoho needs reconnecting', paragraphs: ['The weekly Pearl email could not go out because Zoho Campaigns no longer accepts the website\'s connection.', ...reconnect, AFTER] },
    list: { subject: 'Weekly Pearl email: the Zoho list is missing', heading: 'The newsletter list is missing', paragraphs: ['The weekly Pearl email could not go out because Zoho Campaigns has no list called "Wavelength newsletter".', '1. Open campaigns.zoho.eu and sign in.', '2. Click "Contacts" in the top menu, then "Lists".', '3. If the list has been renamed, click its name, click the pencil next to the name, and type: Wavelength newsletter', '4. Click "Save".', AFTER] },
    empty: { subject: 'Weekly Pearl email: the queue is empty', heading: 'No Pearl issue is queued', paragraphs: ['Every Pearl in the newsletter queue has been sent, so there was nothing to send this Tuesday.', '1. Open a Claude thread for Wavelength.', '2. Ask: "Add the next Pearls to the weekly newsletter queue."', 'Once they are live, the next Tuesday send picks them up by itself.'] },
    low: { subject: `Weekly Pearl email: ${d.left} ${d.left === 1 ? 'issue' : 'issues'} left in the queue`, heading: 'The Pearl queue is running low', paragraphs: [`This week's Pearl email went out. ${d.left ? `Only ${d.left} more ${d.left === 1 ? 'issue is' : 'issues are'}` : 'No more issues are'} queued after it.`, '1. Open a Claude thread for Wavelength.', '2. Ask: "Add the next Pearls to the weekly newsletter queue."'] },
    unknown: { subject: 'Weekly Pearl email: please check one campaign in Zoho', heading: 'Did this campaign go out?', paragraphs: [`Zoho did not say whether the campaign for "${d.slug}" was sent, so the website is holding back rather than risk sending it twice.`, '1. Open campaigns.zoho.eu and sign in.', '2. Click "Campaigns" in the top menu.', `3. Find the campaign starting "Wavelength Pearl" for ${d.slug}. Its status shows under the name.`, '4. If it says Sent, nothing else is needed: the website sees this at its next check.', '5. If it says Draft, click its name, then click "Send now". Then nothing else is needed.'] },
    stuck: { subject: 'Weekly Pearl email: two Tuesdays without a send', heading: 'The Pearl email keeps failing', paragraphs: [`The weekly Pearl email has failed every try since ${longDate(d.since) || d.since}. The last error was: ${d.detail || 'not recorded'}.`, 'The website keeps trying every Tuesday, and the missed issue goes first when sending works again.', '1. Open a Claude thread for Wavelength.', '2. Paste this email and ask: "Fix the weekly Pearl send."'] },
  };
  const m = R[d.reason] || R.stuck;
  return { ...m, button: { href: ADMIN_NEWS, label: 'Open the Newsletter page' } };
}
