// The emails around a course day: what they say and how they look. Sending, queueing and the feedback form are in
// worker/course-delegates.js. The design is the confirmation the owner approved and sent by hand on 7 December 2026.
// The Google review link goes to every delegate who sends the form, whatever they scored, and is never a condition of
// the certificate (Google's review policy).
import SITE from './site-data.json';

export const ORIGIN = 'https://thewavelength.co.uk';
export const BOOKINGS = 'bookings@thewavelength.co.uk';
export const esc = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
export const longDate = (iso, opts = { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }) => new Date(iso + 'T12:00:00Z').toLocaleDateString('en-GB', { ...opts, timeZone: 'UTC' }).replace(/^(\w+),/, '$1');
export const plainDate = (iso) => longDate(iso, { day: 'numeric', month: 'long', year: 'numeric' });
export const addDays = (iso, n) => new Date(Date.parse(iso + 'T12:00:00Z') + n * 864e5).toISOString().slice(0, 10);
export const hoursText = (n) => `${n} ${n === 1 ? 'hour' : 'hours'}`;
export const reviewUrl = () => (/^https:\/\//.test(SITE.reviewUrl || '') ? SITE.reviewUrl : '');

// The date and minute of the day in London, where the courses run.
export function londonNow(now = Date.now()) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(now)).map((x) => [x.type, x.value]));
  return { day: `${p.year}-${p.month}-${p.day}`, minutes: Number(p.hour) * 60 + Number(p.minute) };
}
// What the website says about a course date, or null when it is not listed (past dates may be removed).
export function courseInfo(slug, date, courses = SITE.courses || []) {
  const c = courses.find((x) => x.slug === slug);
  const d = c && (c.dates || []).find((x) => x.date === date);
  if (!d) return null;
  return { title: c.title, start: c.registration || '08:30', end: c.end || '17:00', volunteerArrival: c.volunteerArrival || null, cpd: c.cpdHours ?? null, sessions: c.sessions || [], venue: d.venue, address: d.address || d.city || '' };
}

// SQL for a course_delegates row d: whether this person should hear from us or hold a certificate. Booked, and the Stripe
// booking (if any) neither refunded in full, cancelled nor marked "Did not attend" on the Courses tab.
export const LIVE = "d.status = 'booked' AND NOT EXISTS (SELECT 1 FROM bookings b WHERE b.stripe_session = d.stripe_session AND (b.status IN ('refunded', 'cancelled') OR b.attended = 0))";

// Volunteer scanning models a course date needs until the team sets another number on the Volunteers page. Owner,
// 17 Dec 2026: at least 6 per date. The owner may confirm more; fewer is flagged in the course briefs and on the admin pages.
export const VOLUNTEER_PLACES = 6;
// The owner's warning when a date has fewer confirmed volunteers than its places; null when it has enough.
export function volunteerShortfall(confirmed, places) {
  if (confirmed >= places) return null;
  return `Only ${confirmed} of ${places} volunteers confirmed: ${places - confirmed} more needed.`;
}

export const P = 'margin:0 0 16px 0;';
export const A = 'color:#1F6670;font-weight:bold;text-decoration:none;';
const LABEL = 'font-size:11px;font-weight:bold;letter-spacing:2px;text-transform:uppercase;color:#2A7F8A;';
export const button = (href, label) => `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:8px 0 26px 0;"><tr><td align="center" bgcolor="#0F1E33" style="background:#0F1E33;border-radius:999px;"><a href="${esc(href)}" style="display:inline-block;padding:14px 28px;font-family:Arial,Helvetica,sans-serif;font-size:15px;font-weight:bold;color:#F7F5F0;text-decoration:none;">${esc(label)}</a></td></tr></table>`;
export const cardBox = (rows) => `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#F7F5F0" style="background:#F7F5F0;border-left:4px solid #2A7F8A;margin:0 0 26px 0;"><tr><td style="padding:22px 24px;font-family:Arial,Helvetica,sans-serif;font-size:16px;line-height:1.5;color:#0F1E33;">${rows.map(([k, v], i) => `<div style="${LABEL}">${esc(k)}</div><div style="margin:2px 0 ${i === rows.length - 1 ? 0 : 16}px 0;">${v}</div>`).join('')}</td></tr></table>`;

// why: the footer line saying why this email came (volunteers did not book a course).
// contact: the label over bookings@ in the footer (volunteers have no bookings or invoices).
export function branded({ subject, eyebrow, title, name, html, why = 'You receive this email because you booked a Wavelength course.', contact = 'Bookings and invoices', after = '' }) {
  return `<!doctype html><html lang="en-GB"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="color-scheme" content="light"><title>${esc(subject)}</title></head><body style="margin:0;padding:0;background:#EDEAE3;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#EDEAE3" style="background:#EDEAE3;"><tr><td align="center" style="padding:28px 10px;">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:600px;">
<tr><td align="center" bgcolor="#0F1E33" style="background:#0F1E33;padding:34px 24px;border-radius:14px 14px 0 0;"><a href="${ORIGIN}/" style="text-decoration:none;"><img src="${ORIGIN}/assets/email/logo-header.png" width="300" alt="Wavelength. Tune In, Gain Clarity" style="display:block;border:0;width:300px;max-width:100%;height:auto;color:#F7F5F0;font-family:Arial,Helvetica,sans-serif;font-size:20px;letter-spacing:6px;"></a></td></tr>
<tr><td height="4" bgcolor="#2A7F8A" style="background:#2A7F8A;height:4px;line-height:4px;font-size:0;">&nbsp;</td></tr>
<tr><td bgcolor="#FFFFFF" style="background:#FFFFFF;padding:40px 36px 36px 36px;font-family:Arial,Helvetica,sans-serif;font-size:16px;line-height:1.6;color:#33404F;">
<div style="margin:0 0 12px 0;font-size:12px;font-weight:bold;letter-spacing:3px;text-transform:uppercase;color:#2A7F8A;">${esc(eyebrow)}</div>
<div style="margin:0 0 24px 0;font-family:Georgia,'Times New Roman',serif;font-size:32px;line-height:1.2;color:#0F1E33;">${esc(title)}</div>
<div style="${P}">Dear ${esc(name || 'colleague')},</div>
${html}
<div style="margin:0;">Kind regards,</div>
<div style="margin:0 0 18px 0;">Firas</div>
<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;font-family:Arial,Helvetica,sans-serif;color:#0F1E33;"><tr>
<td style="padding:4px 14px 0 0;vertical-align:top;"><a href="${ORIGIN}/" style="text-decoration:none;"><img src="${ORIGIN}/assets/logo-192.png" width="56" height="56" alt="Wavelength" style="display:block;border:0;width:56px;height:56px;border-radius:12px;"></a></td>
<td style="padding:4px 0 0 14px;vertical-align:top;border-left:2px solid #2A7F8A;"><div style="font-size:15px;font-weight:bold;line-height:20px;color:#0F1E33;">Dr Firas Abou-Auda</div><div style="font-size:13px;line-height:18px;color:#5B6878;">Director, Wavelength</div><div style="font-size:13px;line-height:18px;padding-top:6px;"><a href="${ORIGIN}/" style="${A}">thewavelength.co.uk</a></div></td>
</tr></table>
${after}</td></tr>
<tr><td bgcolor="#0F1E33" style="background:#0F1E33;padding:28px 36px;border-radius:0 0 14px 14px;font-family:Arial,Helvetica,sans-serif;font-size:13px;line-height:1.6;color:#B9C4D0;">
<div style="margin:0 0 12px 0;"><span style="color:#7FC4CC;">${esc(contact)}</span><br><a href="mailto:${BOOKINGS}" style="color:#F7F5F0;text-decoration:none;">${BOOKINGS}</a></div>
<div style="padding-top:14px;border-top:1px solid #24364F;font-size:11px;color:#8796A8;">${esc(why)} Wavelength is a trading name of Auda Medical Ltd. Registered in England and Wales, company number 08487817. Registered office: 99 Erickson Gardens, Bromley BR2 9FZ.</div>
</td></tr></table></td></tr></table></body></html>`;
}

// The joining instructions are promised two weeks before the course, or within two working days of a late booking.
export function joiningBy(date, now = Date.now()) {
  const by = addDays(date, -14);
  return by > addDays(londonNow(now).day, 2) ? `by ${longDate(by, { weekday: 'long', day: 'numeric', month: 'long' })}` : 'within two working days';
}

const APP = 'It is free, and it keeps your scans, reflections and supervisor sign-offs in one place.';
export const SIGN = 'Kind regards,\nFiras\n\nDr Firas Abou-Auda\nDirector, Wavelength';

// d: the course_delegates row. o: { now, link } (link: the delegate's feedback address, for feedback and reminder).
// Returns { subject, html, text }, or null when that email cannot be written for this delegate.
export function compose(d, kind, { now = Date.now(), link = '' } = {}) {
  const title = d.course_title, when = d.course_date ? longDate(d.course_date) : '';
  const dear = `Dear ${d.name || 'colleague'},\n\n`;
  if (kind === 'confirm') {
    const i = courseInfo(d.course_slug, d.course_date);
    if (!i) return null;
    const subject = `Your place is confirmed: ${title}, ${longDate(d.course_date, { day: 'numeric', month: 'long' })}`;
    const by = joiningBy(d.course_date, now);
    const paid = d.source === 'stripe' ? 'Your payment has been received and your place is confirmed.' : 'Your place is confirmed.';
    const html = `<div style="margin:0 0 26px 0;">Thank you for booking. ${paid}</div>
${cardBox([['Date', `<b>${esc(when)}</b><br>Registration from ${esc(i.start)}, finishing at ${esc(i.end)}`], ['Venue', `<b>${esc(i.venue)}</b><br>${esc(i.address)}`]])}
<div style="${P}">We will email your joining instructions and pre-course reading <b>${by}</b>. If nothing has arrived by then, please check your spam or junk folder, then email <a href="mailto:${BOOKINGS}" style="${A}">${BOOKINGS}</a> and we will send them again.</div>
<div style="${P}"><b style="color:#0F1E33;">Your logbook is the Wavelength app.</b> ${APP} Please set it up before the day, so you can start your portfolio on the course.</div>
${button(`${ORIGIN}/app/get/`, 'Get the Wavelength app')}
<div style="${P}">${d.needs ? `When you booked, you told us: <b style="color:#0F1E33;">${esc(d.needs)}</b>. If that changes, or you have any other dietary or access requirements, just reply to this email.` : 'If you have any dietary or access requirements, just reply to this email.'}</div>
<div style="margin:0 0 28px 0;">We look forward to meeting you.</div>`;
    const text = `${dear}Thank you for booking. ${paid}\n\n${title}\n${when}\nRegistration from ${i.start}, finishing at ${i.end}\n${i.venue}, ${i.address}\n\nWe will email your joining instructions and pre-course reading ${by}. If nothing has arrived by then, please check your spam or junk folder, then email ${BOOKINGS}.\n\nPlease set up the free Wavelength app before the day: ${ORIGIN}/app/get/\n\n${d.needs ? `When you booked, you told us: ${d.needs}. If that changes, or you have any other` : 'If you have any'} dietary or access requirements, just reply to this email.\n\n${SIGN}`;
    return { subject, html: branded({ subject, eyebrow: 'Booking confirmed', title, name: d.name, html }), text };
  }
  if (kind === 'feedback' || kind === 'reminder') {
    if (!link) return null;
    const again = kind === 'reminder';
    const subject = again ? `Your certificate is waiting: ${title}` : `Your feedback and certificate: ${title}`;
    const open = again ? `Your certificate of attendance for ${title} on ${when} is ready. We send it as soon as you complete our short feedback form.` : `Thank you for joining us for ${title}. Please tell us how the day went. The form takes about three minutes, and your certificate of attendance is emailed to you as soon as you send it.`;
    const html = `<div style="${P}">${esc(open)}</div>
${button(link, 'Give feedback and get my certificate')}
<div style="${P}">This link is yours alone, so please do not forward it. Tell us what we should do better as well as what worked: we read every form.</div>
<div style="margin:0 0 28px 0;">If you could not attend, or the link does not work, just reply to this email.</div>`;
    const text = `${dear}${open}\n\nGive feedback and get your certificate:\n${link}\n\nThis link is yours alone, so please do not forward it. If you could not attend, or the link does not work, just reply to this email.\n\n${SIGN}`;
    return { subject, html: branded({ subject, eyebrow: again ? 'A quick reminder' : 'Thank you for coming', title: again ? 'Your certificate is waiting' : 'How was your day?', name: d.name, html }), text };
  }
  if (kind === 'certificate' && d.cert_code) {
    const view = `${ORIGIN}/elearning/certificate/${d.cert_code}/`;
    const subject = `Your certificate of attendance: ${title}`;
    const review = reviewUrl();
    const rows = [['Name on certificate', esc(d.cert_name)], ['Course', `${esc(title)}<br>${esc(when)}`], ...(d.cpd_hours ? [['CPD', hoursText(d.cpd_hours)]] : []), ['Certificate number', esc(d.cert_code)]];
    const html = `<div style="margin:0 0 26px 0;">Thank you for your feedback. Your certificate of attendance is attached as a PDF, ready for your portfolio.</div>
${cardBox(rows)}
${button(view, 'View and download your certificate')}
${review ? `<div style="${P}"><b style="color:#0F1E33;">Would you leave us a Google review?</b> An honest line or two helps other clinicians choose a course. <a href="${esc(review)}" style="${A}">Review Wavelength on Google</a></div>` : ''}
<div style="${P}"><b style="color:#0F1E33;">Log every scan in the Wavelength app,</b> starting with your next shift. ${APP} <a href="${ORIGIN}/app/get/" style="${A}">Get the Wavelength app</a></div>
<div style="margin:0 0 28px 0;">Keep scanning, and keep in touch.</div>`;
    const text = `${dear}Thank you for your feedback. Your certificate of attendance is attached as a PDF.\n\nName on certificate: ${d.cert_name}\nCourse: ${title}, ${when}\n${d.cpd_hours ? `CPD: ${hoursText(d.cpd_hours)}\n` : ''}Certificate number: ${d.cert_code}\n\nView it online: ${view}\n${review ? `\nWould you leave us a Google review? ${review}\n` : ''}\nLog your scans in the free Wavelength app: ${ORIGIN}/app/get/\n\n${SIGN}`;
    return { subject, html: branded({ subject, eyebrow: 'Certificate of attendance', title, name: d.name, html }), text };
  }
  return null;
}
