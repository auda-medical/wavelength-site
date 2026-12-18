// Volunteer scanning models on a course date (migration 0023). Owner, 17 December 2026.
//   Sign-up (/volunteer/, worker/index.js)  the volunteer chooses one or more course dates and ticks every required box.
//                                           Each date is then settled at once (owner, 18 Dec 2026): confirmed while the date has
//                                           places, else the reserve list, with the email for it. Only a volunteer who wrote
//                                           something for us to read in advance, or who signs up on the day, waits for the team
//                                           (status requested, and a receipt). The owner gets an alert either way (bookings@).
//   Admin (/admin/volunteers/)              one click accepts, declines or cancels; the places for each date (at least 6) are set
//                                           there. Accepting emails the date, times, venue and what to wear.
//   7 and 3 days before                     confirmed volunteers are listed in the owner's course brief
//                                           (worker/course-delegates.js briefs and the Courses page).
//   Course day, from the finish time        a confirmed volunteer gets a feedback link; one reminder three days later.
//   Feedback form sent                      the owner is emailed the answers (marked for attention when the volunteer
//                                           raised a concern or scored dignity or consent 3 or lower), and the volunteer
//                                           gets the Certificate of Attendance (Volunteer) as a PDF: no CPD hours.
//   The Google review link is offered to every volunteer who sends the form, whatever they answered, and is never a
//   condition of the certificate (Google's review policy).
// GET, POST /volunteer-feedback/<id>-<signature>/  the form: not linked, not indexed, opens only with the volunteer's link
// /elearning/certificate/WL-VOL-....(.pdf)         the certificate, public by code like the other certificates
import TEMPLATE from './volunteer-cert-template.bin';
import META from './volunteer-cert-template.json';
import SITE from './site-data.json';
import { stampCertificate, unprintable } from './cert.js';
import { queueStmt, deliver as deliverNotice } from './notify.js';
import { send, finished } from './course-delegates.js';
import { consentFor, consentLists, consentLabel, sweepConsents, termsLine, termsInFull } from './volunteer-consent.js';
import { ORIGIN, BOOKINGS, esc, longDate, plainDate, addDays, reviewUrl, londonNow, courseInfo, branded, cardBox, button, P, A, SIGN, VOLUNTEER_PLACES, volunteerShortfall } from './course-mail.js';

// How many volunteers a date needs until the team sets it on the Volunteers page (worker/course-mail.js: 6, owner 17 Dec 2026).
export const DEFAULT_PLACES = VOLUNTEER_PLACES;

// When a confirmed volunteer should arrive: data/courses.json `volunteerArrival` { ideal, latest } (owner, 17 Dec 2026: ideally
// before 09:00, no later than 10:15 when the scanning starts), else the course's registration time.
export function arrival(i) {
  const a = i.volunteerArrival || {};
  if (a.ideal && a.latest) return `Please arrive before ${a.ideal} if you can, to get the most from the day, and no later than ${a.latest}, when the scanning starts. We finish at ${i.end}.`;
  if (a.latest) return `Please arrive no later than ${a.latest}, when the scanning starts. We finish at ${i.end}.`;
  return `Please arrive by ${i.start}. We finish at ${i.end}.`;
}
export const shortfall = volunteerShortfall;
export const CERT_TITLE = 'Certificate of Attendance (Volunteer)';
const ROLE = 'Volunteer scanning model';
const WHY = 'You receive this email because you volunteered for a Wavelength course.';

const enc = new TextEncoder();
const clip = (v, n) => String(v == null ? '' : v).replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, n);
const para = (v, n) => String(v == null ? '' : v).replace(/\r\n?/g, '\n').replace(/[\u0000-\u0009\u000b-\u001f]/g, ' ').trim().slice(0, n);
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const isDay = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s || '');
const sqlTime = (ms) => new Date(ms).toISOString().replace('T', ' ').slice(0, 19);
const HEAD = { 'X-Robots-Tag': 'noindex, nofollow', 'Cache-Control': 'no-store', 'Referrer-Policy': 'same-origin', 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Content-Security-Policy': "frame-ancestors 'none'; base-uri 'self'; object-src 'none'", 'Strict-Transport-Security': 'max-age=31536000; includeSubDomains' };
const redirect = (to) => new Response(null, { status: 303, headers: { Location: to, ...HEAD } });
export const STATUSES = [['requested', 'Requested'], ['confirmed', 'Confirmed'], ['reserve', 'Reserve list'], ['declined', 'Declined'], ['absent', 'Absent'], ['cancelled', 'Cancelled']];

const READY = new WeakMap();
export async function volunteersReady(env) {
  if (!env || !env.DB) return false;
  const c = READY.get(env.DB);
  if (c && (c.ok || Date.now() - c.at < 60e3)) return c.ok;
  let ok = true;
  try { await env.DB.prepare('SELECT v.id, v.notes, x.needs FROM course_volunteers v, course_volunteer_mail m, course_volunteer_feedback f, course_volunteer_places p, course_volunteer_details x LIMIT 0').all(); } catch { ok = false; }
  READY.set(env.DB, { ok, at: Date.now() });
  return ok;
}

// A course date as the form sends it ("slug@YYYY-MM-DD"), when that date is on the website and has not passed.
export function courseKey(value, now = Date.now()) {
  const m = String(value || '').match(/^([a-z0-9-]{1,80})@(\d{4}-\d{2}-\d{2})$/);
  if (!m) return null;
  const i = courseInfo(m[1], m[2]);
  if (!i || m[2] < londonNow(now).day) return null;
  return { slug: m[1], date: m[2], info: i, label: `${i.title}, ${longDate(m[2])}` };
}
// Every date on the website, for the admin forms (past dates too, so volunteers can be added after a course).
const dateOptions = () => (SITE.courses || []).flatMap((c) => (c.dates || []).map((d) => [`${c.slug}@${d.date}`, `${c.title}, ${plainDate(d.date)}`]));

// ---------- The volunteer's own link: id plus an HMAC with the course feedback secret ----------
const SECRETS = new WeakMap();
async function secret(env) {
  if (SECRETS.has(env.DB)) return SECRETS.get(env.DB);
  const read = () => env.DB.prepare("SELECT value FROM settings WHERE key = 'course_feedback_secret'").first();
  let row = await read();
  if (!row) {
    await env.DB.prepare("INSERT OR IGNORE INTO settings (key, value) VALUES ('course_feedback_secret', ?)").bind(btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32))))).run();
    row = await read();
  }
  const k = await crypto.subtle.importKey('raw', enc.encode(row.value), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
  SECRETS.set(env.DB, k);
  return k;
}
const b64u = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/[+/=]/g, (c) => ({ '+': '-', '/': '_', '=': '' }[c]));
const unb64u = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)), (c) => c.charCodeAt(0));
// "volunteer-feedback:" is signed, never "course-feedback:", so a delegate's link never opens a volunteer's form.
export async function volunteerFeedbackPath(env, id) {
  return `/volunteer-feedback/${id}-${b64u(await crypto.subtle.sign('HMAC', await secret(env), enc.encode(`volunteer-feedback:${id}`)))}/`;
}
async function volunteerFromPath(env, p) {
  const m = p.match(/^\/volunteer-feedback\/(\d{1,9})-([A-Za-z0-9_-]{43})\/?$/);
  if (!m) return null;
  let ok = false;
  try { ok = await crypto.subtle.verify('HMAC', await secret(env), unb64u(m[2]), enc.encode(`volunteer-feedback:${m[1]}`)); } catch { ok = false; }
  return ok ? env.DB.prepare('SELECT * FROM course_volunteers WHERE id = ?').bind(Number(m[1])).first() : null;
}

// ---------- Places ----------
export async function placesFor(env, slug, date) {
  const r = await env.DB.prepare('SELECT places FROM course_volunteer_places WHERE course_slug = ? AND course_date = ?').bind(slug, date).first();
  return r ? r.places : DEFAULT_PLACES;
}
const countOf = async (env, slug, date, status) => (await env.DB.prepare('SELECT COUNT(*) AS n FROM course_volunteers WHERE course_slug = ? AND course_date = ? AND status = ?').bind(slug, date, status).first('n')) || 0;

// ---------- Sign-up ----------
// After the volunteers row is saved (worker/index.js saveVolunteer). keys: the course dates chosen. Returns the
// notification keys and volunteer mail ids to send after the response.
// Dietary and access requirements (migration 0023, course_volunteer_details): deleted 31 days after the course.
const saveNeeds = (env, id, needs) => env.DB.prepare("INSERT INTO course_volunteer_details (volunteer_id, needs) VALUES (?, ?) ON CONFLICT (volunteer_id) DO UPDATE SET needs = excluded.needs, updated_at = datetime('now')").bind(id, needs).run();
const needsOf = async (env, id) => (await env.DB.prepare('SELECT needs FROM course_volunteer_details WHERE volunteer_id = ?').bind(id).first('needs')) || '';

// Confirms a new request while the date has places, else puts it on the reserve list, and queues the email for it, all in one
// step: the places are counted inside the update, so two people signing up together never both get the last one.
async function settle(env, id, k, places) {
  const r = await env.DB.batch([
    env.DB.prepare("UPDATE course_volunteers SET decided_at = datetime('now'), status = CASE WHEN (SELECT COUNT(*) FROM course_volunteers c WHERE c.course_slug = ? AND c.course_date = ? AND c.status = 'confirmed') < ? THEN 'confirmed' ELSE 'reserve' END WHERE id = ? AND status = 'requested'").bind(k.slug, k.date, places, id),
    env.DB.prepare("INSERT OR IGNORE INTO course_volunteer_mail (volunteer_id, kind) SELECT id, CASE status WHEN 'confirmed' THEN 'confirm' ELSE 'reserve' END FROM course_volunteers WHERE id = ? AND status IN ('confirmed', 'reserve')").bind(id),
    env.DB.prepare("SELECT v.status, m.id AS mail FROM course_volunteers v LEFT JOIN course_volunteer_mail m ON m.volunteer_id = v.id AND m.status = 'queued' WHERE v.id = ?").bind(id),
  ]);
  return r[2].results[0];
}

export async function recordSignup(env, signupId, d, keys, now = Date.now()) {
  const out = { notices: [], mail: [] };
  const ready = await volunteersReady(env);
  const role = [d.status, d.year, d.org].filter(Boolean).join(', ');
  const name = `${d.first} ${d.last}`.trim();
  const rows = [];
  if (ready) {
    for (const k of keys) {
      const r = await env.DB.prepare("INSERT OR IGNORE INTO course_volunteers (signup_id, course_slug, course_date, course_title, venue, name, first_name, email, phone, role, notes, source) VALUES (?,?,?,?,?,?,?,?,?,?,?,'form')")
        .bind(signupId, k.slug, k.date, k.info.title, k.info.venue, name, d.first || '', d.email, d.phone, clip(role, 300), d.notes || '').run();
      const existing = !(r.meta && r.meta.changes);
      const row = await env.DB.prepare('SELECT id, status FROM course_volunteers WHERE course_slug = ? AND course_date = ? AND email = ?').bind(k.slug, k.date, d.email).first();
      // Signing up again for the same date: what they tell us now replaces what they told us before.
      if (existing && d.notes) await env.DB.prepare('UPDATE course_volunteers SET notes = ? WHERE id = ?').bind(d.notes, row.id).run();
      if (d.needs) await saveNeeds(env, row.id, d.needs);
      const places = await placesFor(env, k.slug, k.date);
      if (!existing && !d.notes && k.date > londonNow(now).day) {
        const s = await settle(env, row.id, k, places);
        row.status = s.status;
        if (s.mail) out.mail.push(s.mail);
      }
      rows.push({ ...k, id: row.id, status: row.status, existing, confirmed: await countOf(env, k.slug, k.date, 'confirmed'), places });
    }
    // One receipt per sign-up, listing every date that waits for the team (compose reads them by signup_id).
    const first = rows.find((x) => !x.existing && x.status === 'requested');
    if (first) {
      await env.DB.prepare("INSERT OR IGNORE INTO course_volunteer_mail (volunteer_id, kind) VALUES (?, 'received')").bind(first.id).run();
      const m = await env.DB.prepare("SELECT id FROM course_volunteer_mail WHERE volunteer_id = ? AND kind = 'received' AND status = 'queued'").bind(first.id).first();
      if (m) out.mail.push(m.id);
    }
  }
  const key = `volunteer_signup:${signupId}`;
  await queueStmt(env, { key, kind: 'volunteer_signup', to: BOOKINGS, toName: 'Wavelength', data: {
    name, email: d.email, phone: d.phone, role, notes: d.notes, needs: d.needs || '', other: d.other,
    dates: rows.map((x) => ({ label: x.label, already: x.existing ? x.status : '', status: x.status, confirmed: x.confirmed, places: x.places })),
    ready,
  } }).run();
  out.notices.push(key);
  return out;
}

// ---------- Emails to the volunteer ----------
const people = (n) => `${n} ${n === 1 ? 'volunteer' : 'volunteers'}`;
// v: the course_volunteers row. o: { link, dates (the receipt: every date this sign-up asked for), consent (what they agreed
// to online, worker/volunteer-consent.js; null when added by hand), full (no receipt carried the terms in full, so this one does) }.
// "Dear Sarah": the first name from the form, else the first word of the name, else "volunteer" (owner, 17 Dec 2026).
export const firstName = (v) => clip(v.first_name, 80) || String(v.name || '').trim().split(/\s+/)[0] || 'volunteer';

export function composeVolunteer(v, kind, { link = '', dates = [], consent = null, full = false } = {}) {
  const title = v.course_title, when = v.course_date ? longDate(v.course_date) : '';
  const first = firstName(v);
  const dear = `Dear ${first},\n\n`;
  const wrap = (subject, eyebrow, heading, html, text, after = { html: '', text: '' }) => ({ subject, html: branded({ subject, eyebrow, title: heading, name: first, html, why: WHY, contact: 'Questions', after: after.html }), text: `${dear}${text}\n\n${SIGN}${after.text}` });
  if (kind === 'received') {
    const terms = termsLine(consent, true);
    const list = dates.length ? dates : [{ course_title: title, course_date: v.course_date, venue: v.venue }];
    const lines = list.map((x) => `${x.course_title}, ${longDate(x.course_date)}${x.venue ? `, ${x.venue}` : ''}`);
    const html = `<div style="${P}">Thank you for offering to volunteer as a scanning model. We have your request for:</div>
${cardBox(lines.map((l, i) => [list.length === 1 ? 'Course date' : `Date ${i + 1}`, `<b>${esc(l)}</b>`]))}
<div style="${P}"><b style="color:#0F1E33;">Your place is not confirmed yet.</b> The course team reads what you told us first, then emails you to confirm your place, or to offer you the reserve list, before the day.</div>
<div style="${P}">On the day, delegates scan your abdomen, chest and neck, and your legs for one session, under direct supervision from our faculty. Towels and sheets keep you covered apart from the area being scanned, a chaperone is available on request, and you may stop or take a break at any time. Course scans are for teaching, not diagnosis.</div>
${terms.html}
<div style="margin:0 0 28px 0;">If your plans change, just reply to this email.</div>`;
    const text = `Thank you for offering to volunteer as a scanning model. We have your request for:\n\n${lines.join('\n')}\n\nYour place is not confirmed yet. The course team reads what you told us first, then emails you to confirm your place, or to offer you the reserve list, before the day.\n\nOn the day, delegates scan your abdomen, chest and neck, and your legs for one session, under direct supervision from our faculty. Towels and sheets keep you covered apart from the area being scanned, a chaperone is available on request, and you may stop or take a break at any time. Course scans are for teaching, not diagnosis.\n\n${terms.text}\n\nIf your plans change, just reply to this email.`;
    return wrap('We have your volunteer request', 'Volunteer request received', 'Thank you for volunteering', html, text, termsInFull(consent));
  }
  if (kind === 'confirm') {
    const i = courseInfo(v.course_slug, v.course_date);
    if (!i) return null;
    const terms = termsLine(consent, full);
    const wear = 'A two-piece outfit, such as loose trousers or shorts and a vest top or T-shirt.';
    const html = `<div style="margin:0 0 26px 0;">Thank you for volunteering. Your place as a scanning model is confirmed. You will also get the chance to try scanning yourself.</div>
${cardBox([['Date', `<b>${esc(when)}</b><br>${esc(arrival(i))}`], ['Venue', `<b>${esc(i.venue)}</b><br>${esc(i.address)}`], ['What to wear', esc(wear)]])}
<div style="${P}">Lunch and refreshments are provided. ${v.needs ? `You told us about your dietary or access requirements: <b style="color:#0F1E33;">${esc(v.needs)}</b>. If anything has changed, reply to this email.` : 'If you have any dietary or access requirements, just reply to this email.'}</div>
<div style="${P}">Delegates scan your abdomen, chest and neck, and your legs for one session, under direct supervision from our faculty. Towels and sheets keep you covered apart from the area being scanned, a chaperone is available on request, and you may stop or take a break at any time. Course scans are for teaching, not diagnosis: if faculty notice something unexpected, they tell you privately and advise you to see your GP.</div>
${terms.html}
<div style="${P}">After the course we email you a short feedback form. When you send it, your ${CERT_TITLE} arrives by email.</div>
<div style="margin:0 0 28px 0;">If you can no longer come, please reply as soon as you can, so we can offer your place to someone on the reserve list.</div>`;
    const text = `Thank you for volunteering. Your place as a scanning model is confirmed. You will also get the chance to try scanning yourself.\n\n${title}\n${when}\n${arrival(i)}\n${i.venue}, ${i.address}\n\nWhat to wear: ${wear}\n\nLunch and refreshments are provided. ${v.needs ? `You told us about your dietary or access requirements: ${v.needs}. If anything has changed, reply to this email.` : 'If you have any dietary or access requirements, just reply to this email.'}\n\nDelegates scan your abdomen, chest and neck, and your legs for one session, under direct supervision from our faculty. Towels and sheets keep you covered apart from the area being scanned, a chaperone is available on request, and you may stop or take a break at any time. Course scans are for teaching, not diagnosis.\n\n${terms.text}\n\nAfter the course we email you a short feedback form. When you send it, your ${CERT_TITLE} arrives by email.\n\nIf you can no longer come, please reply as soon as you can, so we can offer your place to someone on the reserve list.`;
    return wrap(`Your volunteer place is confirmed: ${title}, ${longDate(v.course_date, { day: 'numeric', month: 'long' })}`, 'Volunteer place confirmed', title, html, text, full ? termsInFull(consent) : undefined);
  }
  if (kind === 'reserve') {
    if (!courseInfo(v.course_slug, v.course_date)) return null;
    const open = `Thank you for offering to volunteer on ${title}, ${when}. All the volunteer places for this date are now filled, so we have put you on the reserve list.`;
    const terms = full ? termsLine(consent, true) : { html: '', text: '' };
    const html = `<div style="${P}">${esc(open)}</div>
<div style="${P}">If a place comes free, we will email you to confirm it, with the times, the venue and what to wear. Please do not come on the day unless we have confirmed your place.</div>
${terms.html}
<div style="margin:0 0 28px 0;">If you would rather not stay on the reserve list, just reply to this email.</div>`;
    return wrap(`You are on the volunteer reserve list: ${title}, ${longDate(v.course_date, { day: 'numeric', month: 'long' })}`, 'Reserve list', 'You are on the reserve list', html, `${open}\n\nIf a place comes free, we will email you to confirm it, with the times, the venue and what to wear. Please do not come on the day unless we have confirmed your place.${terms.text ? `\n\n${terms.text}` : ''}\n\nIf you would rather not stay on the reserve list, just reply to this email.`, full ? termsInFull(consent) : undefined);
  }
  if (kind === 'feedback' || kind === 'reminder') {
    if (!link) return null;
    const again = kind === 'reminder';
    const open = again ? `Your ${CERT_TITLE} for ${title} on ${when} is ready. We send it as soon as you complete our short feedback form.` : `Thank you for volunteering on ${title}. Please tell us how the day went for you. The form takes about three minutes, and your ${CERT_TITLE} is emailed to you as soon as you send it.`;
    const html = `<div style="${P}">${esc(open)}</div>
${button(link, 'Give feedback and get my certificate')}
<div style="${P}">We want to know how you were looked after: whether we explained each scan, treated you with dignity, and asked before scanning. If anything made you uncomfortable, please tell us. The Course Director reads every form.</div>
<div style="margin:0 0 28px 0;">This link is yours alone, so please do not forward it. If you could not come, or the link does not work, just reply to this email.</div>`;
    return wrap(again ? `Your volunteer certificate is waiting: ${title}` : `How was your day as a volunteer? ${title}`, again ? 'A quick reminder' : 'Thank you for volunteering', again ? 'Your certificate is waiting' : 'How was your day?', html, `${open}\n\nGive feedback and get your certificate:\n${link}\n\nIf anything made you uncomfortable, please tell us. The Course Director reads every form. This link is yours alone, so please do not forward it.`);
  }
  if (kind === 'certificate' && v.cert_code) {
    const view = `${ORIGIN}/elearning/certificate/${v.cert_code}/`;
    const review = reviewUrl();
    const html = `<div style="margin:0 0 26px 0;">Thank you for your feedback, and for volunteering. Your ${CERT_TITLE} is attached as a PDF.</div>
${cardBox([['Name on certificate', esc(v.cert_name)], ['Role', ROLE], ['Course', `${esc(title)}<br>${esc(when)}`], ['Certificate number', esc(v.cert_code)]])}
${button(view, 'View and download your certificate')}
${review ? `<div style="${P}"><b style="color:#0F1E33;">Would you leave us a Google review?</b> An honest line or two about volunteering with us helps others decide. <a href="${esc(review)}" style="${A}">Review Wavelength on Google</a></div>` : ''}
<div style="margin:0 0 28px 0;">We hope to see you again.</div>`;
    const text = `Thank you for your feedback, and for volunteering. Your ${CERT_TITLE} is attached as a PDF.\n\nName on certificate: ${v.cert_name}\nRole: ${ROLE}\nCourse: ${title}, ${when}\nCertificate number: ${v.cert_code}\n\nView it online: ${view}${review ? `\n\nWould you leave us a Google review? ${review}` : ''}`;
    return wrap(`Your ${CERT_TITLE}: ${title}`, CERT_TITLE, title, html, text);
  }
  return null;
}

// Who should get each kind of email: anything else is held.
const SENDABLE = { received: (s) => s === 'requested', reserve: (s) => s === 'reserve', confirm: (s) => s === 'confirmed', feedback: (s) => s === 'confirmed', reminder: (s) => s === 'confirmed', certificate: (s) => s === 'confirmed' };
const b64 = (bytes) => { let s = ''; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000)); return btoa(s); };

// Sends one course_volunteer_mail row, claimed first so two runs never send the same email. The claim and the volunteer
// are read in one batch: on the Workers free plan one run may make only 50 database calls.
export async function deliverVolunteer(env, mailId, now = Date.now()) {
  const [claim, row] = await env.DB.batch([
    env.DB.prepare("UPDATE course_volunteer_mail SET status = 'sending', tries = tries + 1, updated_at = datetime('now') WHERE id = ? AND status IN ('queued', 'failed')").bind(mailId),
    env.DB.prepare('SELECT v.*, m.kind AS mail_kind FROM course_volunteer_mail m JOIN course_volunteers v ON v.id = m.volunteer_id WHERE m.id = ?').bind(mailId),
  ]);
  if (!(claim.meta && claim.meta.changes)) return 'skipped';
  const set = (status, error = null) => env.DB.prepare("UPDATE course_volunteer_mail SET status = ?, error = ?, sent_at = CASE WHEN ? = 'sent' THEN datetime('now') ELSE sent_at END, updated_at = datetime('now') WHERE id = ?").bind(status, error, status, mailId).run();
  const v = (row.results || [])[0], m = { kind: v && v.mail_kind };
  let msg, attachments;
  try {
    if (!v || !SENDABLE[m.kind] || !SENDABLE[m.kind](v.status)) { await set('held', `Not sent: the volunteer is ${v ? v.status : 'not found'}`); return 'held'; }
    if (m.kind === 'confirm') v.needs = await needsOf(env, v.id);
    const dates = m.kind === 'received' && v.signup_id ? ((await env.DB.prepare('SELECT course_title, course_date, venue FROM course_volunteers WHERE signup_id = ? AND status = \'requested\' ORDER BY course_date').bind(v.signup_id).all()).results || []) : [];
    const decision = m.kind === 'confirm' || m.kind === 'reserve';
    const full = decision && !!v.signup_id && !(await env.DB.prepare("SELECT 1 AS x FROM course_volunteer_mail m JOIN course_volunteers v ON v.id = m.volunteer_id WHERE v.signup_id = ? AND m.kind = 'received' AND m.status = 'sent'").bind(v.signup_id).first());
    msg = composeVolunteer(v, m.kind, { dates, full, consent: m.kind === 'received' || decision ? await consentFor(env, v.email) : null, link: m.kind === 'feedback' || m.kind === 'reminder' ? ORIGIN + (await volunteerFeedbackPath(env, v.id)) : '' });
    if (!msg) { await set('held', 'The course date is not on the website'); return 'held'; }
    if (m.kind === 'certificate') attachments = [{ content: b64(volunteerCertificatePdf(v)), mime_type: 'application/pdf', name: pdfName(v) }];
  } catch (e) {
    await set('failed', String((e && e.message) || e).slice(0, 400));
    return 'failed';
  }
  const { result, why } = await send(env, v, msg, attachments);
  await set(result === 'sent' ? 'sent' : result === 'unknown' ? 'unknown' : 'failed', result === 'sent' ? null : String(why || result).slice(0, 400));
  return result;
}
// Queues (or re-queues) one email and sends it now. Returns the deliver result.
async function sendNow(env, id, kind) {
  await env.DB.prepare("INSERT INTO course_volunteer_mail (volunteer_id, kind) VALUES (?, ?) ON CONFLICT (volunteer_id, kind) DO UPDATE SET status = CASE WHEN course_volunteer_mail.status = 'sending' THEN 'sending' ELSE 'queued' END, tries = 0, error = NULL").bind(id, kind).run();
  const m = await env.DB.prepare('SELECT id FROM course_volunteer_mail WHERE volunteer_id = ? AND kind = ?').bind(id, kind).first();
  return deliverVolunteer(env, m.id);
}

// ---------- Twice an hour, after the delegates' sweep (worker/index.js cron) ----------
const MAX_TRIES = 24;
export async function volunteerSweep(env, now = Date.now()) {
  if (!(await volunteersReady(env))) return { sent: 0 };
  const today = londonNow(now).day, since = addDays(today, -14);
  // Dietary and access requirements go 31 days after the course, as delegates' do (courseMailSweep).
  await env.DB.prepare("DELETE FROM course_volunteer_details WHERE volunteer_id IN (SELECT id FROM course_volunteers WHERE course_date != '' AND course_date < ?)").bind(addDays(today, -30)).run();
  await sweepConsents(env, today);
  const { results: dates = [] } = await env.DB.prepare("SELECT DISTINCT course_slug, course_date FROM course_volunteers WHERE status = 'confirmed' AND course_date BETWEEN ? AND ?").bind(since, today).all();
  for (const c of dates) {
    if (!finished(c.course_slug, c.course_date, now)) continue;
    await env.DB.prepare("INSERT OR IGNORE INTO course_volunteer_mail (volunteer_id, kind) SELECT v.id, 'feedback' FROM course_volunteers v WHERE v.course_slug = ? AND v.course_date = ? AND v.status = 'confirmed' AND NOT EXISTS (SELECT 1 FROM course_volunteer_feedback f WHERE f.volunteer_id = v.id)").bind(c.course_slug, c.course_date).run();
  }
  const tidy = await env.DB.batch([
    env.DB.prepare("INSERT OR IGNORE INTO course_volunteer_mail (volunteer_id, kind) SELECT v.id, 'reminder' FROM course_volunteers v JOIN course_volunteer_mail m ON m.volunteer_id = v.id AND m.kind = 'feedback' WHERE m.status = 'sent' AND m.sent_at <= ? AND v.course_date >= ? AND v.status = 'confirmed' AND NOT EXISTS (SELECT 1 FROM course_volunteer_feedback f WHERE f.volunteer_id = v.id)").bind(sqlTime(now - 3 * 864e5), since),
    env.DB.prepare("UPDATE course_volunteer_mail SET status = 'held', error = 'Feedback already received' WHERE kind IN ('feedback', 'reminder') AND status IN ('queued', 'failed') AND volunteer_id IN (SELECT volunteer_id FROM course_volunteer_feedback)"),
    env.DB.prepare("UPDATE course_volunteer_mail SET status = 'unknown', error = 'Interrupted while sending' WHERE status = 'sending' AND updated_at < ?").bind(sqlTime(now - 30 * 60e3)),
    env.DB.prepare("SELECT id FROM course_volunteer_mail WHERE status IN ('queued', 'failed') AND tries < ? ORDER BY id LIMIT 6").bind(MAX_TRIES),
  ]);
  const due = tidy[tidy.length - 1].results || [];
  let sent = 0;
  for (const m of due) if ((await deliverVolunteer(env, m.id, now)) === 'sent') sent++;
  return { sent };
}

// Confirmed volunteers on a course date, for the owner's course brief and the Courses page (worker/course-delegates.js).
export async function confirmedVolunteers(env, slug, date) {
  try { return (await env.DB.prepare("SELECT name, email, phone FROM course_volunteers WHERE course_slug = ? AND course_date = ? AND status = 'confirmed' ORDER BY id").bind(slug, date).all()).results || []; } catch { return []; }
}

// ---------- Certificates ----------
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const newCode = () => { const s = [...crypto.getRandomValues(new Uint8Array(8))].map((b) => ALPHABET[b % ALPHABET.length]).join(''); return `WL-VOL-${s.slice(0, 4)}-${s.slice(4)}`; };
const pdfName = (v) => `Wavelength-volunteer-certificate-${v.cert_code}.pdf`;
export function volunteerCertificatePdf(v) {
  return stampCertificate(TEMPLATE, META, { name: v.cert_name, module: v.course_title, line: `at ${v.venue}`, box: 'Volunteer', date: v.course_date, code: v.cert_code });
}
export const isVolunteerCode = (code) => /^WL-VOL-[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(String(code || '').toUpperCase());
// /elearning/certificate/WL-VOL-XXXX-XXXX/ and .pdf, and /elearning/verify/?code=WL-VOL-...: null for anything else.
export async function volunteerCertificateRoute(req, env) {
  if (req.method !== 'GET' && req.method !== 'HEAD') return null;
  const url = new URL(req.url), p = url.pathname;
  let code = '', pdf = false;
  const m = p.match(/^\/elearning\/certificate\/([A-Za-z0-9-]{6,40})(\.pdf|\/)?$/);
  if (m) { code = m[1].toUpperCase(); pdf = m[2] === '.pdf'; }
  else if (p === '/elearning/verify/') code = clip(url.searchParams.get('code'), 40).toUpperCase().replace(/\s+/g, '');
  if (!isVolunteerCode(code)) return null;
  const v = (await volunteersReady(env)) ? await env.DB.prepare('SELECT * FROM course_volunteers WHERE cert_code = ?').bind(code).first() : null;
  if (!v) return redirect('/elearning/verify/?error=1');
  if (!m) return redirect(`/elearning/certificate/${v.cert_code}/`);
  if (pdf) return new Response(volunteerCertificatePdf(v), { headers: { 'Content-Type': 'application/pdf', 'Content-Disposition': `inline; filename="${pdfName(v)}"`, ...HEAD } });
  const html = `<div class="ac-cert"><div class="ac-cert-card">
    <p class="ac-valid"><svg viewBox="0 0 24 24" width="22" height="22" fill="none" aria-hidden="true"><circle cx="12" cy="12" r="11" stroke="#2A7F8A" stroke-width="1.6"/><path d="M7.5 12.4l3 3 6-6.6" stroke="#2A7F8A" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>Genuine Wavelength ${CERT_TITLE}</p>
    <dl><dt>Awarded to</dt><dd class="ac-cert-name">${esc(v.cert_name)}</dd><dt>Role</dt><dd>${ROLE}</dd><dt>Course</dt><dd>${esc(v.course_title)}</dd><dt>Venue</dt><dd>${esc(v.venue)}</dd><dt>Date attended</dt><dd>${esc(plainDate(v.course_date))}</dd><dt>Certificate number</dt><dd>${esc(v.cert_code)}</dd></dl>
  </div>
  <div class="ac-noprint"><a class="btn btn-teal" href="/elearning/certificate/${esc(v.cert_code)}.pdf" download>Download the PDF certificate</a></div>
  <p class="form-note ac-noprint">This certificate records attendance as a volunteer scanning model. It carries no CPD hours and does not confirm any clinical competence.</p></div>`;
  return shell(env, req, '/elearning/certificate/', '#cert-root', html, 'Certificate verified.');
}
async function shell(env, req, path, root, html, title, status = 200) {
  const res = await env.ASSETS.fetch(new Request(new URL(path, req.url).toString()));
  const out = new HTMLRewriter().on(root, { element(el) { el.setInnerContent(html, { html: true }); } }).on('#cert-title', { element(el) { el.setInnerContent(title); } }).transform(res);
  const r = new Response(out.body, { status, headers: out.headers });
  for (const [k, v] of Object.entries(HEAD)) r.headers.set(k, v);
  return r;
}

// ---------- The volunteer's feedback form ----------
// Nine questions (owner, 17 December 2026): how they found the day, whether we explained, dignity, consent and
// stopping, comfort and privacy, the chaperone, anything that made them uncomfortable, whether they would come again,
// and anything else. No health questions.
const SCORES = [
  ['overall', 'Overall, how did you find the day?', 'poor', 'excellent'],
  ['explained', 'We explained what would happen before you were scanned', 'strongly disagree', 'strongly agree'],
  ['dignity', 'You were treated with dignity and respect', 'strongly disagree', 'strongly agree'],
  ['consent', 'Delegates asked before scanning you, and you felt able to say stop or take a break', 'strongly disagree', 'strongly agree'],
  ['comfort', 'Your comfort and privacy: changing, breaks and refreshments', 'poor', 'excellent'],
];
const CHAPERONE = [['offered', 'Yes'], ['not_offered', 'No'], ['not_sure', 'I am not sure']];
const AGAIN = [['yes', 'Yes'], ['maybe', 'Maybe'], ['no', 'No']];
const OPT = ' <span class="hint">Optional</span>';
const rate = ([name, label, low, high], v) => `<fieldset class="rate"><legend>${esc(label)}</legend><div class="rate-row">${[1, 2, 3, 4, 5].map((n) => `<label><input type="radio" name="${name}" value="${n}"${String(v[name]) === String(n) ? ' checked' : ''} required><span>${n}</span></label>`).join('')}</div><p class="rate-key"><span>1: ${low}</span><span>5: ${high}</span></p></fieldset>`;
const choose = (name, legend, opts, v) => `<fieldset class="rate"><legend>${esc(legend)}</legend><div class="rate-row rate-words">${opts.map(([k, l]) => `<label><input type="radio" name="${name}" value="${k}"${v[name] === k ? ' checked' : ''} required><span>${esc(l)}</span></label>`).join('')}</div></fieldset>`;
function formHtml(v, x, error) {
  return `<form class="form course-feedback" method="post">
  ${error ? `<p class="form-error" role="alert">${esc(error)}</p>` : ''}
  <p class="lede">${esc(v.course_title)}, ${esc(longDate(v.course_date))}. Thank you for volunteering. This takes about three minutes, and we email your ${CERT_TITLE} to <b>${esc(v.email)}</b> as soon as you send it.</p>
  <h2>Your certificate</h2>
  <label>Your name, as you want it on your certificate<input name="cert_name" required maxlength="100" autocomplete="name" value="${esc(x.cert_name ?? v.name)}"></label>
  <label class="consent"><input type="checkbox" name="attended" value="yes" required${x.attended ? ' checked' : ''}><span>I attended the course on ${esc(plainDate(v.course_date))} as a volunteer.</span></label>
  <h2>Your day</h2>
  ${SCORES.map((s) => rate(s, x)).join('')}
  ${choose('chaperone', 'Were you offered a chaperone?', CHAPERONE, x)}
  ${choose('concerns', 'Did anything happen that made you uncomfortable, or that you want to raise with us?', [['no', 'No'], ['yes', 'Yes']], x)}
  <label><span>If yes, please tell us what happened. The Course Director reads this personally.${OPT}</span><textarea name="concerns_text" maxlength="2000">${esc(x.concerns_text || '')}</textarea></label>
  ${choose('again', 'Would you volunteer with us again?', AGAIN, x)}
  <label><span>Anything else you would like to tell us?${OPT}</span><textarea name="comments" maxlength="2000">${esc(x.comments || '')}</textarea></label>
  <label class="consent"><input type="checkbox" name="quote_ok" value="yes"${x.quote_ok ? ' checked' : ''}><span>You may quote my comments on the Wavelength website, with my first name. (Optional)</span></label>
  <p class="form-note">The course team sees your answers with your name, to look after volunteers and improve our courses. Please do not include any medical details. <a class="text-link" href="/privacy/">Privacy notice</a></p>
  <div><button class="btn btn-teal" type="submit">Send feedback and get my certificate</button></div></form>`;
}
function thanksHtml(v) {
  const review = reviewUrl();
  return `<div class="prose" style="max-width:720px"><p class="lede">Thank you. Your ${CERT_TITLE} is on its way to <b>${esc(v.email)}</b>. If it has not arrived in a few minutes, check your junk folder, or download it here.</p>
  <p><a class="btn btn-teal" href="/elearning/certificate/${esc(v.cert_code)}.pdf" download>Download my certificate</a></p>
  ${review ? `<h2>Would you leave us a Google review?</h2><p>An honest line or two about volunteering with us helps others decide. It takes a minute.</p><p><a class="btn" href="${esc(review)}" target="_blank" rel="noopener noreferrer">Review Wavelength on Google</a></p>` : ''}
  <h2>Interested in ultrasound?</h2><p>Our free weekly Pearls teach one point-of-care ultrasound skill at a time.</p><p><a class="btn btn-ghost" href="/learn/">Read the Pearls</a></p></div>`;
}
export function readVolunteerFeedback(f) {
  const score = (k) => { const t = String(f.get(k) ?? ''); const n = Number(t); return /^\d$/.test(t) && n >= 1 && n <= 5 ? n : null; };
  const pick = (k, opts) => (opts.some(([o]) => o === f.get(k)) ? f.get(k) : '');
  const x = { cert_name: clip(f.get('cert_name'), 100), attended: f.get('attended') === 'yes', quote_ok: f.get('quote_ok') === 'yes', chaperone: pick('chaperone', CHAPERONE), concerns: pick('concerns', [['no'], ['yes']]), concerns_text: para(f.get('concerns_text'), 2000), again: pick('again', AGAIN), comments: para(f.get('comments'), 2000) };
  for (const [k] of SCORES) x[k] = score(k);
  let error = '';
  if (!/\p{L}/u.test(x.cert_name)) error = 'Enter your name as you want it on your certificate.';
  else { const bad = unprintable(META, 'name', x.cert_name); if (bad.length) error = `Write your name in Latin, Greek or Cyrillic letters. The certificate cannot print ${bad.slice(0, 6).join(' ')}.`; }
  if (!error && !x.attended) error = 'Tick the box to confirm that you attended the course.';
  if (!error && (SCORES.some(([k]) => x[k] == null) || !x.chaperone || !x.concerns || !x.again)) error = 'Please answer every question that is not marked optional.';
  if (!error && x.concerns === 'yes' && !x.concerns_text) error = 'You said something made you uncomfortable. Please tell us what happened, so we can put it right.';
  return { x, error };
}
// A concern, or dignity or consent scored 3 or lower: the owner's email says so and the admin list highlights it.
export const needsAttention = (x) => x.concerns === 'yes' || x.concerns === 1 || x.dignity <= 3 || x.consent <= 3;

export async function volunteerFeedbackRoute(req, env, ctx, now = Date.now()) {
  const url = new URL(req.url);
  const page = (html, title, status = 200) => shell(env, req, '/course-feedback/', '#feedback-root', html, title, status);
  const note = (t) => `<div class="prose" style="max-width:720px"><p class="lede">${esc(t)} Email <a class="text-link" href="mailto:${BOOKINGS}">${BOOKINGS}</a> and we will help.</p></div>`;
  if (!['GET', 'HEAD', 'POST'].includes(req.method)) return new Response('Method not allowed', { status: 405, headers: HEAD });
  if (!(await volunteersReady(env))) return page(note('Feedback is not available just now.'), 'Volunteer feedback.', 503);
  const v = await volunteerFromPath(env, url.pathname);
  if (!v) return page(note('This page opens only from the link in your volunteer email.'), 'Volunteer feedback.', 404);
  if (req.method === 'POST') {
    const origin = req.headers.get('Origin');
    if (origin && origin !== url.origin) return new Response('Forbidden', { status: 403, headers: HEAD });
  }
  if (v.cert_code) return req.method === 'POST' ? redirect(url.pathname) : page(thanksHtml(v), 'Thank you.');
  if (v.status !== 'confirmed') return page(note('Our records do not show you as a volunteer on this course, so we cannot issue a certificate.'), 'Volunteer feedback.', 403);
  if (!isDay(v.course_date) || londonNow(now).day < v.course_date) return page(note('This form opens on the day of the course.'), 'Volunteer feedback.', 403);
  if (req.method !== 'POST') return page(formHtml(v, {}, ''), 'Volunteer feedback.');
  const { x, error } = readVolunteerFeedback(await req.formData());
  if (error) return page(formHtml(v, x, error), 'Volunteer feedback.', 422);
  const flagged = needsAttention(x) ? 1 : 0;
  const key = `volunteer_feedback:${v.id}`;
  // Feedback, certificate number, the volunteer's certificate email and the owner's alert are saved together, once.
  for (let i = 0; ; i++) {
    try {
      await env.DB.batch([
        env.DB.prepare('INSERT OR IGNORE INTO course_volunteer_feedback (volunteer_id, course_slug, course_date, overall, explained, dignity, consent, comfort, chaperone, concerns, concerns_text, again, comments, quote_ok, flagged) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
          .bind(v.id, v.course_slug, v.course_date, x.overall, x.explained, x.dignity, x.consent, x.comfort, x.chaperone, x.concerns === 'yes' ? 1 : 0, x.concerns_text, x.again, x.comments, x.quote_ok ? 1 : 0, flagged),
        env.DB.prepare('UPDATE course_volunteers SET cert_code = ?, cert_name = ?, cert_issued_on = ? WHERE id = ? AND cert_code IS NULL').bind(newCode(), x.cert_name, londonNow(now).day, v.id),
        env.DB.prepare("INSERT OR IGNORE INTO course_volunteer_mail (volunteer_id, kind) VALUES (?, 'certificate')").bind(v.id),
        queueStmt(env, { key, kind: 'volunteer_feedback', to: BOOKINGS, toName: 'Wavelength', data: { flagged, name: x.cert_name, email: v.email, phone: v.phone, course: v.course_title, when: longDate(v.course_date), overall: x.overall, explained: x.explained, dignity: x.dignity, consent: x.consent, comfort: x.comfort, chaperone: (CHAPERONE.find(([k]) => k === x.chaperone) || [])[1] || '', concerns: x.concerns === 'yes', concernsText: x.concerns_text, again: x.again, comments: x.comments } }),
      ]);
      break;
    } catch (e) { if (i >= 4) throw e; } // the (unlikely) same certificate number twice
  }
  const m = await env.DB.prepare("SELECT id FROM course_volunteer_mail WHERE volunteer_id = ? AND kind = 'certificate'").bind(v.id).first();
  ctx.waitUntil(Promise.all([deliverVolunteer(env, m.id, now), deliverNotice(env, [key])]));
  return redirect(url.pathname);
}

// ---------- Admin: /admin/volunteers/ ----------
const KINDS = { received: 'Receipt', confirm: 'Confirmation', reserve: 'Reserve list', feedback: 'Feedback link', reminder: 'Reminder', certificate: 'Certificate' };
const opts = (list, cur) => list.map(([k, l]) => `<option value="${esc(k)}"${k === cur ? ' selected' : ''}>${esc(l)}</option>`).join('');
export async function courseVolunteersHtml(env, now = Date.now()) {
  if (!(await volunteersReady(env))) return '<h3 style="margin:28px 0 10px">Course volunteers</h3><p class="admin-summary">Choosing course dates needs migration 0023. It is not applied to this database yet, so sign-ups are listed below only.</p>';
  const today = londonNow(now).day;
  const { results: vs = [] } = await env.DB.prepare("SELECT v.*, COALESCE(x.needs, '') AS needs FROM course_volunteers v LEFT JOIN course_volunteer_details x ON x.volunteer_id = v.id WHERE v.course_date >= ? ORDER BY v.course_date, v.id").bind(addDays(today, -60)).all();
  const { results: ms = [] } = await env.DB.prepare('SELECT * FROM course_volunteer_mail WHERE volunteer_id IN (SELECT id FROM course_volunteers WHERE course_date >= ?)').bind(addDays(today, -60)).all();
  const { results: fs = [] } = await env.DB.prepare('SELECT f.*, v.name, v.email, v.phone FROM course_volunteer_feedback f JOIN course_volunteers v ON v.id = f.volunteer_id ORDER BY f.id DESC LIMIT 200').all();
  const { results: ps = [] } = await env.DB.prepare('SELECT * FROM course_volunteer_places').all();
  const agreed = (await consentLists(env)).email;
  // Dates to show: every date on the website still to run, and any date with volunteers in the last 60 days.
  const dates = new Map();
  for (const c of SITE.courses || []) for (const d of c.dates || []) if (d.date >= today) dates.set(`${c.slug}@${d.date}`, { slug: c.slug, date: d.date, title: c.title });
  for (const v of vs) if (!dates.has(`${v.course_slug}@${v.course_date}`)) dates.set(`${v.course_slug}@${v.course_date}`, { slug: v.course_slug, date: v.course_date, title: v.course_title });
  const mail = (v, k) => {
    const m = ms.find((x) => x.volunteer_id === v.id && x.kind === k);
    const can = v.status === 'confirmed' && (k === 'confirm' ? v.course_date >= today : k === 'feedback' ? v.course_date <= today && !v.cert_code : k === 'certificate' && !!v.cert_code);
    if (!m && !can) return '';
    const text = !m ? 'not sent' : m.status === 'sent' ? `sent ${esc(String(m.sent_at).slice(0, 16))}` : `<b>${esc(m.status)}</b>${m.error ? `: ${esc(m.error)}` : ''}`;
    return `<li><span>${KINDS[k]}: ${text}</span>${can ? ` <form method="post"><input type="hidden" name="action" value="vol_send"><input type="hidden" name="id" value="${v.id}"><input type="hidden" name="kind" value="${k}"><button class="btn btn-ghost small" type="submit">${m ? 'Send again' : 'Send now'}</button></form>` : ''}</li>`;
  };
  // An email that did not go shows without opening anything.
  const stuck = (v) => ms.some((m) => m.volunteer_id === v.id && ['failed', 'unknown'].includes(m.status));
  const move = (v, status, label, style = 'btn-ghost', ask = '') => `<form method="post"${ask ? ` onsubmit="return confirm(this.dataset.confirm)" data-confirm="${esc(ask)}"` : ''}><input type="hidden" name="action" value="vol_status"><input type="hidden" name="id" value="${v.id}"><input type="hidden" name="status" value="${status}"><button class="btn ${style} small" type="submit" aria-label="${esc(`${label}: ${v.name}`)}">${label}</button></form>`;
  const buttons = (v) => {
    if (v.status === 'requested') return move(v, 'confirmed', 'Accept', 'btn-teal') + move(v, 'reserve', 'Reserve list') + move(v, 'declined', 'Decline');
    if (v.status === 'reserve') return move(v, 'confirmed', 'Accept', 'btn-teal') + move(v, 'declined', 'Decline');
    if (v.status !== 'confirmed') return move(v, 'confirmed', v.status === 'absent' ? 'They did come' : 'Accept');
    if (v.cert_code) return '';
    return v.course_date <= today ? move(v, 'absent', 'Did not come') : move(v, 'cancelled', 'Cancel place', 'btn-ghost', `Cancel the place of ${v.name}? No email is sent, so please let them know.`);
  };
  const ORDER = ['requested', 'confirmed', 'reserve', 'absent', 'cancelled', 'declined'];
  const LABEL = { ...Object.fromEntries(STATUSES), requested: 'Waiting for you', absent: 'Did not come' };
  const contact = (v) => `<a class="text-link" href="mailto:${esc(v.email)}">${esc(v.email)}</a>${v.phone ? `<br>${esc(v.phone)}` : ''}`;
  const person = (v) => `<li class="vp is-${v.status}">
      <div class="vp-who"><b>${esc(v.name)}</b> <span class="vp-pill">${LABEL[v.status]}</span><br>${contact(v)}</div>
      <div class="vp-info">${v.notes ? `<p class="vp-note"><b>Their note:</b> ${esc(v.notes)}</p>` : ''}${v.needs ? `<p><b>Dietary or access:</b> ${esc(v.needs)}</p>` : ''}${v.cert_code ? `<p>Certificate <a class="text-link" href="/elearning/certificate/${esc(v.cert_code)}/">${esc(v.cert_code)}</a></p>` : ''}${stuck(v) ? '<p class="vp-warn">An email did not go. See below.</p>' : ''}</div>
      <div class="vp-act">${buttons(v)}</div>
      <details class="vp-more"${stuck(v) ? ' open' : ''}><summary>Details and emails</summary>
        <p class="muted">Asked ${esc(plainDate(String(v.created_at).slice(0, 10)))}${v.source === 'manual' ? ', added by the team' : ''}. ${esc(consentLabel(agreed.get(v.email)))}.${v.role ? ` ${esc(v.role)}.` : ''}</p>
        <ul class="vp-mail">${Object.keys(KINDS).map((k) => mail(v, k)).join('') || '<li>No emails yet.</li>'}</ul>
        <form class="form vp-edit" method="post"><input type="hidden" name="action" value="vol_update"><input type="hidden" name="id" value="${v.id}"><label>Dietary or access requirements<input name="needs" maxlength="500" value="${esc(v.needs)}"></label><label>Note<textarea class="short" name="notes" maxlength="1000" rows="2">${esc(v.notes)}</textarea></label><div><button class="btn btn-ghost small" type="submit">Save details</button></div></form>
      </details></li>`;
  const cards = [...dates.values()].sort((a, b) => a.date.localeCompare(b.date)).map((c) => {
    const here = vs.filter((v) => v.course_slug === c.slug && v.course_date === c.date).sort((a, b) => ORDER.indexOf(a.status) - ORDER.indexOf(b.status) || a.id - b.id);
    const places = (ps.find((p) => p.course_slug === c.slug && p.course_date === c.date) || {}).places ?? DEFAULT_PLACES;
    const n = (s) => here.filter((v) => v.status === s).length;
    const short = shortfall(n('confirmed'), places), over = n('confirmed') - places;
    return `<section class="vd"><div class="vd-head"><div><h4>${esc(c.title)}</h4><p class="vd-when">${esc(longDate(c.date))}</p></div>
      <form class="vd-places" method="post"><input type="hidden" name="action" value="vol_places"><input type="hidden" name="course" value="${esc(c.slug)}@${esc(c.date)}"><label>Volunteers needed<input name="places" type="number" min="0" max="40" value="${places}"></label><button class="btn btn-ghost small" type="submit">Set</button></form></div>
    <p class="vd-count"><b>${n('confirmed')} of ${places} places confirmed${over > 0 ? `, ${people(over)} more than the places set` : ''}.</b>${n('requested') ? ` <b>${n('requested')} waiting for you.</b>` : ''}${n('reserve') ? ` ${n('reserve')} on the reserve list.` : ''}</p>
    ${short && c.date >= today ? `<p class="vd-short"><b>${esc(short)}</b>${n('requested') || n('reserve') ? ' Accept someone below.' : ' Share the /volunteer/ link, or add a volunteer below.'}</p>` : ''}
    ${here.length ? `<ul class="vp-list">${here.map(person).join('')}</ul>` : '<p class="vd-none">No volunteers have chosen this date yet.</p>'}</section>`;
  }).join('');
  // Sign-ups without a course date: pick one and accept (owner, 18 Dec 2026).
  const { results: free = [] } = await env.DB.prepare('SELECT * FROM volunteers s WHERE NOT EXISTS (SELECT 1 FROM course_volunteers v WHERE v.signup_id = s.id) ORDER BY s.id DESC LIMIT 200').all();
  const ahead = dateOptions().filter(([k]) => k.split('@')[1] >= today);
  const undated = !free.length ? '' : `<section class="vd"><div class="vd-head"><div><h4>Any date</h4><p class="vd-when">They signed up without choosing a course date. Pick a date and accept: they get the confirmation email.</p></div></div>
    <ul class="vp-list">${free.map((s) => `<li class="vp"><div class="vp-who"><b>${esc(`${s.first_name} ${s.last_name}`)}</b><br>${contact(s)}</div>
      <div class="vp-info">${s.notes ? `<p class="vp-note"><b>Their note:</b> ${esc(s.notes)}</p>` : ''}<p class="muted">Signed up ${esc(plainDate(String(s.created_at).slice(0, 10)))}. ${esc(consentLabel(agreed.get(s.email)))}.</p></div>
      ${ahead.length ? `<form class="vp-act" method="post"><input type="hidden" name="action" value="vol_accept"><input type="hidden" name="id" value="${s.id}"><select name="course" aria-label="Course date for ${esc(s.first_name)} ${esc(s.last_name)}" required>${opts(ahead)}</select><button class="btn btn-teal small" type="submit">Accept</button></form>` : '<p class="muted">No course dates on the website yet.</p>'}</li>`).join('')}</ul></section>`;
  const fb = fs.map((f) => `<tr${f.flagged ? ' style="background:#FBEAEA"' : ''}><td>${f.flagged ? '<b>Needs attention</b><br>' : ''}${esc(f.name)}<br><a class="text-link" href="mailto:${esc(f.email)}">${esc(f.email)}</a>${f.phone ? `<br>${esc(f.phone)}` : ''}<br><span class="muted">${esc(f.course_date)}</span></td><td>Overall ${f.overall}/5<br>Explained ${f.explained}/5<br>Dignity ${f.dignity}/5<br>Consent ${f.consent}/5<br>Comfort ${f.comfort}/5</td><td>Chaperone: ${esc((CHAPERONE.find(([k]) => k === f.chaperone) || [])[1] || '–')}<br>Again: ${esc(f.again)}</td><td>${f.concerns ? `<b>Concern:</b> ${esc(f.concerns_text)}` : 'No concerns'}${f.comments ? `<br>${esc(f.comments)}` : ''}${f.quote_ok ? '<br><span class="muted">May be quoted</span>' : ''}</td></tr>`).join('');
  return `<h3 style="margin:28px 0 10px">Course volunteers</h3>
  <p class="admin-summary">Volunteers are <b>confirmed automatically</b>, with an email giving the date, times, venue and what to wear, until a date has the number you need. After that they join the reserve list automatically. Only someone who left you a note, or who signs up on the day itself, waits here for you to press <b>Accept</b>. Before a course ends, press <b>Did not come</b> for anyone absent: everyone else confirmed gets the feedback link, then their certificate.</p>
  ${cards || '<p class="admin-summary">No course dates on the website.</p>'}
  ${undated}
  <details class="vd vd-add"><summary>Add a volunteer by hand</summary>
  <form class="form" method="post"><input type="hidden" name="action" value="vol_add"><label>Course date<select name="course" required>${opts(dateOptions())}</select></label><label>Name<input name="name" maxlength="120" required></label><label>Email<input name="email" type="email" maxlength="160" required></label><label>Contact number (optional)<input name="phone" type="tel" maxlength="40"></label><label>Dietary or access requirements (optional)<input name="needs" maxlength="500"></label><label>Note (optional)<textarea class="short" name="notes" maxlength="1000" rows="2"></textarea></label><label class="consent"><input type="checkbox" name="notify" value="yes" checked><span>Email them the confirmation now</span></label><div><button class="btn btn-teal small" type="submit">Add and confirm</button></div></form></details>
  <h3 style="margin:28px 0 10px">Volunteer feedback</h3>
  ${fs.length ? `<p class="admin-summary">${fs.length} form${fs.length === 1 ? '' : 's'}, ${fs.filter((f) => f.flagged).length} needing attention (a concern raised, or dignity or consent scored 3 or lower). You are emailed every form as it arrives.</p><div class="table-wrap"><table class="table admin-table"><thead><tr><th scope="col">Volunteer</th><th scope="col">Scores</th><th scope="col">Chaperone and again</th><th scope="col">What they told us</th></tr></thead><tbody>${fb}</tbody></table></div>` : '<p class="admin-summary">No volunteer feedback yet.</p>'}`;
}

export async function volunteerAdminPost(env, f, now = Date.now()) {
  if (!(await volunteersReady(env))) return 'Course volunteers need migration 0023.';
  const action = String(f.get('action') || '');
  if (action === 'vol_places') {
    const [slug, date] = String(f.get('course') || '').split('@');
    const n = Number(f.get('places'));
    if (!slug || !isDay(date) || !Number.isInteger(n) || n < 0 || n > 40) return 'Enter a number of places from 0 to 40.';
    await env.DB.prepare('INSERT INTO course_volunteer_places (course_slug, course_date, places) VALUES (?,?,?) ON CONFLICT (course_slug, course_date) DO UPDATE SET places = excluded.places').bind(slug, date, n).run();
    return `Places set to ${n}.`;
  }
  const result = (r, what) => ({ sent: `${what} email sent.`, held: 'Not sent: this volunteer\'s status does not allow it, or the date is not on the website.', unknown: 'The email provider did not answer. Check with the volunteer before sending again.' }[r] || 'Not sent yet. It will be tried again within the hour; the reason is in the list.');
  // Moving to confirmed or the reserve list emails the volunteer (once; "Send again" repeats it).
  const decide = async (id, status, row, notify = true) => {
    let above = '';
    if (status === 'confirmed' && row.status !== 'confirmed') {
      const places = await placesFor(env, row.course_slug, row.course_date), had = await countOf(env, row.course_slug, row.course_date, 'confirmed');
      if (had >= places) above = `This date now has ${had + 1} confirmed, more than its ${places} places. `;
    }
    await env.DB.prepare("UPDATE course_volunteers SET status = ?, decided_at = datetime('now') WHERE id = ?").bind(status, id).run();
    return above + await tell(id, status, row, notify);
  };
  const tell = async (id, status, row, notify) => {
    if (!notify || status === row.status || !['confirmed', 'reserve'].includes(status)) return status === row.status ? 'Nothing changed.' : `Saved as ${STATUSES.find(([k]) => k === status)[1].toLowerCase()}. No email was sent.`;
    const kind = status === 'confirmed' ? 'confirm' : 'reserve';
    if (kind === 'confirm' && finished(row.course_slug, row.course_date, now)) return 'Saved as confirmed. The course has finished, so no confirmation email was sent.';
    const done = await env.DB.prepare("SELECT 1 AS x FROM course_volunteer_mail WHERE volunteer_id = ? AND kind = ? AND status = 'sent'").bind(id, kind).first();
    if (done) return `Saved. The ${KINDS[kind].toLowerCase()} email had already been sent; use Send again to repeat it.`;
    return `Saved. ${result(await sendNow(env, id, kind), KINDS[kind])}`;
  };
  if (action === 'vol_add') {
    const k = String(f.get('course') || '').split('@');
    const i = courseInfo(k[0], k[1]);
    const name = clip(f.get('name'), 120), email = clip(f.get('email'), 160).toLowerCase();
    if (!i || !name || !EMAIL.test(email)) return 'Choose a course date and enter a name and an email address.';
    const status = ['requested', 'confirmed', 'reserve'].includes(f.get('status')) ? f.get('status') : 'confirmed';
    if (await env.DB.prepare('SELECT id FROM course_volunteers WHERE course_slug = ? AND course_date = ? AND email = ?').bind(k[0], k[1], email).first()) return 'That email address is already a volunteer on this date.';
    const r = await env.DB.prepare("INSERT INTO course_volunteers (course_slug, course_date, course_title, venue, name, first_name, email, phone, role, notes, source) VALUES (?,?,?,?,?,?,?,?,?,?,'manual')").bind(k[0], k[1], i.title, i.venue, name, name.split(/\s+/)[0], email, clip(f.get('phone'), 40), clip(f.get('role'), 300), para(f.get('notes'), 1000)).run();
    const id = r.meta.last_row_id;
    const needs = clip(f.get('needs'), 500);
    if (needs) await saveNeeds(env, id, needs);
    const row = await env.DB.prepare('SELECT * FROM course_volunteers WHERE id = ?').bind(id).first();
    if (status === 'requested') return 'Volunteer added as requested. No email was sent.';
    const msg = await decide(id, status, row, f.get('notify') === 'yes');
    return `Volunteer added. ${msg.replace(/Saved\.? ?/, '')}`.trim();
  }
  // A sign-up without a course date, accepted for one.
  if (action === 'vol_accept') {
    const k = courseKey(f.get('course'), now);
    const s = k ? await env.DB.prepare('SELECT * FROM volunteers WHERE id = ?').bind(Number(f.get('id'))).first() : null;
    if (!s) return 'Choose a course date that has not passed.';
    const r = await env.DB.prepare("INSERT OR IGNORE INTO course_volunteers (signup_id, course_slug, course_date, course_title, venue, name, first_name, email, phone, notes, source) VALUES (?,?,?,?,?,?,?,?,?,?,'form')")
      .bind(s.id, k.slug, k.date, k.info.title, k.info.venue, `${s.first_name} ${s.last_name}`.trim(), s.first_name || '', s.email, s.phone || '', s.notes || '').run();
    if (!(r.meta && r.meta.changes)) return 'That email address is already a volunteer on this date.';
    return decide(r.meta.last_row_id, 'confirmed', await env.DB.prepare('SELECT * FROM course_volunteers WHERE id = ?').bind(r.meta.last_row_id).first());
  }
  const id = Number(f.get('id'));
  const row = id ? await env.DB.prepare('SELECT * FROM course_volunteers WHERE id = ?').bind(id).first() : null;
  if (!row) return 'Volunteer not found.';
  if (action === 'vol_update') {
    const needs = clip(f.get('needs'), 500);
    await env.DB.batch([env.DB.prepare('UPDATE course_volunteers SET notes = ? WHERE id = ?').bind(para(f.get('notes'), 1000), id),
      needs ? env.DB.prepare("INSERT INTO course_volunteer_details (volunteer_id, needs) VALUES (?, ?) ON CONFLICT (volunteer_id) DO UPDATE SET needs = excluded.needs, updated_at = datetime('now')").bind(id, needs) : env.DB.prepare('DELETE FROM course_volunteer_details WHERE volunteer_id = ?').bind(id)]);
    return 'Saved.';
  }
  if (action === 'vol_status') {
    const status = STATUSES.some(([k]) => k === f.get('status')) ? f.get('status') : null;
    if (!status) return 'Choose a status.';
    const msg = await decide(id, status, row);
    // Back to confirmed: anything held while they were not (a feedback link, say) may go again.
    if (status === 'confirmed' && row.status !== 'confirmed' && !msg.startsWith('All ')) await env.DB.prepare("UPDATE course_volunteer_mail SET status = 'queued', error = NULL WHERE volunteer_id = ? AND status = 'held' AND kind IN ('feedback', 'reminder', 'certificate')").bind(id).run();
    return msg;
  }
  if (action === 'vol_send') {
    const kind = String(f.get('kind') || '');
    if (!['confirm', 'feedback', 'certificate'].includes(kind)) return 'Choose an email.';
    if (row.status !== 'confirmed') return 'Only confirmed volunteers get this email.';
    if (kind === 'feedback' && londonNow(now).day < row.course_date) return 'The feedback form opens on the day of the course.';
    if (kind === 'certificate' && !row.cert_code) return 'The certificate is made when the feedback form comes back.';
    return result(await sendNow(env, id, kind), KINDS[kind]);
  }
  return '';
}

// When a sign-up is deleted from the console: its course requests go too, except any that hold a certificate
// (the certificate must still verify). Returns the statements to run with the deletion.
export function deleteSignupStmts(env, signupId) {
  return [
    env.DB.prepare('DELETE FROM course_volunteer_details WHERE volunteer_id IN (SELECT id FROM course_volunteers WHERE signup_id = ?)').bind(signupId),
    env.DB.prepare('DELETE FROM course_volunteer_mail WHERE volunteer_id IN (SELECT id FROM course_volunteers WHERE signup_id = ? AND cert_code IS NULL)').bind(signupId),
    env.DB.prepare('DELETE FROM course_volunteer_feedback WHERE volunteer_id IN (SELECT id FROM course_volunteers WHERE signup_id = ? AND cert_code IS NULL)').bind(signupId),
    env.DB.prepare('DELETE FROM course_volunteers WHERE signup_id = ? AND cert_code IS NULL').bind(signupId),
  ];
}
