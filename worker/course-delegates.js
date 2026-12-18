// Course delegates (migration 0021): the automatic emails around a course day, the private feedback form and the
// certificate of attendance. Owner, 7 December 2026. What the emails say: worker/course-mail.js.
//   Booking paid (worker/bookings.js)   the delegate is saved and the branded confirmation goes out at once; the owner is
//                                       emailed who booked and what they need (bookingAlert)
//   7 and 3 days before the course      the owner is emailed who is coming and their dietary and access needs (briefs)
//   14 days before, or on a later booking  the joining instructions, once the owner has approved the date (worker/joining.js)
//   Course day, from the finish time    an email with the delegate's own feedback link (courseMailSweep, worker/cron.js)
//   Three days later                    one reminder, if the form has not come back
//   Feedback form sent                  the certificate of attendance is emailed with the PDF attached
// GET /course-reading/<id>-<signature>/          the reading pack of the delegate's date: opens only with their own link
// GET, POST /course-feedback/<id>-<signature>/   the form: not linked, not indexed, opens only with a delegate's link
// /elearning/certificate/WL-CRS-....(.pdf)        the certificate, public by code like Academy certificates
import TEMPLATE from './course-cert-template.bin';
import META from './course-cert-template.json';
import { stampCertificate, unprintable } from './cert.js';
import { queueStmt, deliver as deliverNotice } from './notify.js';
import { ORIGIN, BOOKINGS, esc, longDate, plainDate, addDays, hoursText, reviewUrl, londonNow, courseInfo, compose, LIVE, VOLUNTEER_PLACES, volunteerShortfall } from './course-mail.js';
import { joiningReady, joiningSweep, oneStmt, gateOf, started, composeJoining, datePath } from './joining.js';

const enc = new TextEncoder();
const clip = (v, n) => String(v == null ? '' : v).replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, n);
const para = (v, n) => String(v == null ? '' : v).replace(/\r\n?/g, '\n').replace(/[\u0000-\u0009\u000b-\u001f]/g, ' ').trim().slice(0, n);
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const isDay = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s || '');
const sqlTime = (ms) => new Date(ms).toISOString().replace('T', ' ').slice(0, 19);
const HEAD = { 'X-Robots-Tag': 'noindex, nofollow', 'Cache-Control': 'no-store', 'Referrer-Policy': 'same-origin', 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Content-Security-Policy': "frame-ancestors 'none'; base-uri 'self'; object-src 'none'", 'Strict-Transport-Security': 'max-age=31536000; includeSubDomains' };
const redirect = (to) => new Response(null, { status: 303, headers: { Location: to, ...HEAD } });

export function finished(slug, date, now = Date.now()) {
  if (!isDay(date)) return false;
  const l = londonNow(now), i = courseInfo(slug, date);
  const [h, m] = String((i && i.end) || '17:00').split(':').map(Number);
  return l.day > date || (l.day === date && l.minutes >= h * 60 + (m || 0));
}

const READY = new WeakMap();
export async function delegatesReady(env) {
  if (!env || !env.DB) return false;
  const c = READY.get(env.DB);
  if (c && (c.ok || Date.now() - c.at < 60e3)) return c.ok;
  let ok = true;
  try { await env.DB.prepare('SELECT d.id FROM course_delegates d, course_mail m, course_feedback f LIMIT 0').all(); } catch { ok = false; }
  READY.set(env.DB, { ok, at: Date.now() });
  return ok;
}

// Dietary and access needs, phone and job (migration 0022). Deleted 30 days after the course (courseMailSweep).
const DETAILS = new WeakMap();
async function detailsReady(env) {
  const c = DETAILS.get(env.DB);
  if (c && (c.ok || Date.now() - c.at < 60e3)) return c.ok;
  let ok = true;
  try { await env.DB.prepare('SELECT needs FROM course_delegate_details LIMIT 0').all(); } catch { ok = false; }
  DETAILS.set(env.DB, { ok, at: Date.now() });
  return ok;
}
const saveDetails = (env, id, x) => env.DB.prepare("INSERT INTO course_delegate_details (delegate_id, needs, phone, role) VALUES (?,?,?,?) ON CONFLICT (delegate_id) DO UPDATE SET needs = excluded.needs, phone = excluded.phone, role = excluded.role, updated_at = datetime('now')").bind(id, x.needs, x.phone, x.role).run();
// What they typed on the payment page: the Payment Link's own questions, by key, or by label if a key changes.
export function detailsFromSession(s) {
  const ask = (key, label) => {
    const fs = s.custom_fields || [];
    const f = fs.find((x) => x.key === key) || fs.find((x) => label.test((x.label && x.label.custom) || ''));
    const v = f && (f.text || f.dropdown || f.numeric);
    return clip(v && v.value, 300);
  };
  return { needs: ask('notes', /diet|access|allerg/i), phone: clip((s.customer_details || {}).phone, 40), role: ask('roleworkplace', /job|grade|workplace/i) };
}

// ---------- The delegate's own link: id plus an HMAC with a secret kept in the settings table ----------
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
// area: course-feedback or course-reading. It is part of what is signed, so one link never opens the other page.
const linkPath = async (env, area, id) => `/${area}/${id}-${b64u(await crypto.subtle.sign('HMAC', await secret(env), enc.encode(`${area}:${id}`)))}/`;
export const feedbackPath = (env, id) => linkPath(env, 'course-feedback', id);
export const readingPath = (env, id) => linkPath(env, 'course-reading', id);
async function delegateFromPath(env, p, area = 'course-feedback') {
  const m = p.match(/^\/([a-z-]+)\/(\d{1,9})-([A-Za-z0-9_-]{43})\/?$/);
  if (!m || m[1] !== area) return null;
  let ok = false;
  try { ok = await crypto.subtle.verify('HMAC', await secret(env), unb64u(m[3]), enc.encode(`${area}:${m[2]}`)); } catch { ok = false; }
  return ok ? env.DB.prepare('SELECT * FROM course_delegates WHERE id = ?').bind(Number(m[2])).first() : null;
}

// ---------- Saving a delegate ----------
// From a paid Checkout Session. The delegate and their confirmation email are saved together, once per session, so a
// repeated webhook sends nothing twice. Returns the confirmation's course_mail id when it is waiting to go, or null.
export async function recordDelegate(env, s, course) {
  if (!(await delegatesReady(env))) return null;
  const cd = s.customer_details || {}, ci = s.collected_information || {};
  const name = clip(ci.individual_name || cd.individual_name || cd.name, 120);
  const email = clip(cd.email || s.customer_email, 160).toLowerCase();
  if (!EMAIL.test(email)) return null;
  const info = courseInfo(course.slug, course.date);
  const session = String(s.id);
  await env.DB.batch([
    env.DB.prepare("INSERT OR IGNORE INTO course_delegates (course_slug, course_date, course_title, venue, cpd_hours, name, email, source, stripe_session) VALUES (?,?,?,?,?,?,?,'stripe',?)")
      .bind(course.slug, course.date, info ? info.title : '', info ? info.venue : '', info ? info.cpd : null, name, email, session),
    env.DB.prepare("INSERT OR IGNORE INTO course_mail (delegate_id, kind) SELECT id, 'confirm' FROM course_delegates WHERE stripe_session = ? AND course_date != ''").bind(session),
  ]);
  if (await detailsReady(env)) {
    const x = detailsFromSession(s);
    await env.DB.prepare('INSERT OR IGNORE INTO course_delegate_details (delegate_id, needs, phone, role) SELECT id, ?, ?, ? FROM course_delegates WHERE stripe_session = ?').bind(x.needs, x.phone, x.role, session).run();
  }
  const m = await env.DB.prepare("SELECT m.id FROM course_mail m JOIN course_delegates d ON d.id = m.delegate_id WHERE d.stripe_session = ? AND m.kind = 'confirm' AND m.status = 'queued'").bind(session).first();
  return m ? m.id : null;
}
// Tells the owner about a paid booking: who, which course, and anything they need. Once per Checkout Session (the key).
// The notification outbox forgets the contents once the email has gone.
export async function bookingAlert(env, s, course) {
  const cd = s.customer_details || {}, ci = s.collected_information || {}, i = courseInfo(course.slug, course.date);
  const key = `course_booking:${s.id}`;
  let count = 0;
  if (i && (await delegatesReady(env))) count = (await env.DB.prepare(`SELECT COUNT(*) AS n FROM course_delegates d WHERE d.course_slug = ? AND d.course_date = ? AND ${LIVE}`).bind(course.slug, course.date).first('n')) || 0;
  await queueStmt(env, { key, kind: 'course_booking', to: BOOKINGS, toName: 'Wavelength', data: { name: clip(ci.individual_name || cd.individual_name || cd.name, 120), email: clip(cd.email || s.customer_email, 160), course: i ? i.title : '', when: i ? longDate(course.date) : '', paid: Number(s.amount_total) || 0, count, ...detailsFromSession(s) } }).run();
  return deliverNotice(env, [key]);
}
const queue = (env, id, kind) => env.DB.prepare('INSERT OR IGNORE INTO course_mail (delegate_id, kind) VALUES (?, ?)').bind(id, kind);

const isLive = async (env, id) => !!(await env.DB.prepare(`SELECT d.id FROM course_delegates d WHERE d.id = ? AND ${LIVE}`).bind(id).first());

// ---------- Sending ----------
const b64 = (bytes) => { let s = ''; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000)); return btoa(s); };
// 'sent', 'refused' (safe to retry), 'unknown' (no answer: it may have gone, so not retried), 'off' (no token).
// From bookings@; if the provider refuses that sender, once more from the Academy address every other email uses.
// Also used for volunteers' emails (worker/course-volunteers.js).
export async function send(env, d, m, attachments) {
  if (!env.ZEPTOMAIL_TOKEN) return { result: 'off', why: 'Email not set up (ZEPTOMAIL_TOKEN missing)' };
  const token = env.ZEPTOMAIL_TOKEN.replace(/^Zoho-enczapikey\s+/i, '');
  let why = '';
  for (const from of new Set([env.COURSE_MAIL_FROM || BOOKINGS, env.MAIL_FROM || 'academy@thewavelength.co.uk'])) {
    try {
      const res = await fetch(env.ZEPTOMAIL_API || 'https://cpaas.zoho.eu/v1.1/email', {
        method: 'POST',
        signal: typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(20000) : undefined,
        headers: { Accept: 'application/json', 'Content-Type': 'application/json', Authorization: `Zoho-enczapikey ${token}` },
        body: JSON.stringify({ from: { address: from, name: 'Wavelength' }, to: [{ email_address: { address: d.email, name: d.name || d.email } }], reply_to: [{ address: BOOKINGS, name: 'Wavelength' }], subject: m.subject, htmlbody: m.html, textbody: m.text, ...(attachments ? { attachments } : {}), track_clicks: false, track_opens: false }),
      });
      if (res.ok) return { result: 'sent' };
      why = `ZeptoMail ${res.status}: ${(await res.text().catch(() => '')).slice(0, 300)}`;
      console.warn('course email refused', res.status);
    } catch { return { result: 'unknown', why: 'No answer from the email provider' }; }
  }
  return { result: 'refused', why };
}

// Sends one course_mail row. The row is claimed first, so two runs never send the same email. The claim and the
// delegate are read in one batch: on the Workers free plan one run may make only 50 database calls.
// dates: joining instructions already read in this run, by course date (courseMailSweep).
export async function deliver(env, mailId, now = Date.now(), dates = new Map()) {
  const x = await detailsReady(env);
  const [claim, row] = await env.DB.batch([
    env.DB.prepare("UPDATE course_mail SET status = 'sending', tries = tries + 1, updated_at = datetime('now') WHERE id = ? AND status IN ('queued', 'failed')").bind(mailId),
    env.DB.prepare(`SELECT d.*, m.kind AS mail_kind, ${x ? "COALESCE(x.needs, '')" : "''"} AS needs, (${LIVE}) AS live FROM course_mail m JOIN course_delegates d ON d.id = m.delegate_id ${x ? 'LEFT JOIN course_delegate_details x ON x.delegate_id = d.id' : ''} WHERE m.id = ?`).bind(mailId),
  ]);
  if (!(claim.meta && claim.meta.changes)) return 'skipped';
  const set = (status, error = null) => env.DB.prepare("UPDATE course_mail SET status = ?, error = ?, sent_at = CASE WHEN ? = 'sent' THEN datetime('now') ELSE sent_at END, updated_at = datetime('now') WHERE id = ?").bind(status, error, status, mailId).run();
  const d = (row.results || [])[0], kind = d && d.mail_kind;
  let msg, attachments;
  try {
    if (!d || !d.live) { await set('held', 'Not attending: absent, cancelled or refunded'); return 'held'; }
    if (kind === 'joining') {
      const r = await joiningMessage(env, d, now, dates);
      if (r.held) { await set('held', r.held); return 'held'; }
      msg = r.msg;
    } else msg = compose(d, kind, { now, link: kind === 'feedback' || kind === 'reminder' ? ORIGIN + (await feedbackPath(env, d.id)) : '' });
    if (!msg) { await set('held', 'The course date is not on the website'); return 'held'; }
    if (kind === 'certificate') attachments = [{ content: b64(certificatePdf(d)), mime_type: 'application/pdf', name: pdfName(d) }];
  } catch (e) {
    await set('failed', String((e && e.message) || e).slice(0, 400));
    return 'failed';
  }
  const { result, why } = await send(env, d, msg, attachments);
  await set(result === 'sent' ? 'sent' : result === 'unknown' ? 'unknown' : 'failed', result === 'sent' ? null : String(why || result).slice(0, 400));
  return result;
}

// The joining instructions for one delegate, or { held: why }. The approval is checked again here, at the last moment.
async function joiningMessage(env, d, now, dates) {
  if (!(await joiningReady(env))) return { held: 'Joining instructions need migration 0025' };
  const k = `${d.course_slug}@${d.course_date}`;
  if (!dates.has(k)) { const r = await oneStmt(env, d.course_slug, d.course_date).first(); dates.set(k, { r, gate: await gateOf(r) }); }
  const { r, gate } = dates.get(k);
  if (started(r || d, now)) return { held: 'The course has started' };
  if (!gate.ready) return { held: 'Waiting for you to approve the joining instructions for this date' };
  return { msg: composeJoining(d, r, { now, packUrl: r.reading && r.p_id ? ORIGIN + (await readingPath(env, d.id)) : '' }) };
}

// GET /course-reading/<id>-<signature>/: the pack approved for the delegate's date, streamed from KV, so a corrected
// pack reaches links already sent as soon as it is approved. Not for someone who has cancelled or been refunded.
export async function courseReadingRoute(req, env) {
  const say = (status, t) => new Response(`${t} Email ${BOOKINGS} and we will help.`, { status, headers: { 'Content-Type': 'text/plain; charset=utf-8', ...HEAD } });
  if (req.method !== 'GET' && req.method !== 'HEAD') return new Response('Method not allowed', { status: 405, headers: HEAD });
  const ready = (await delegatesReady(env)) && (await joiningReady(env)) && !!env.SHARED_IMAGES;
  const d = ready ? await delegateFromPath(env, new URL(req.url).pathname, 'course-reading') : null;
  if (!d) return say(404, 'This reading pack opens only from the link in your joining instructions.');
  if (!(await isLive(env, d.id))) return say(403, 'Our records say that this booking was cancelled.');
  const p = await env.DB.prepare('SELECT p.* FROM joining_dates j JOIN joining_packs p ON p.id = j.approved_pack_id WHERE j.course_slug = ? AND j.course_date = ?').bind(d.course_slug, d.course_date).first();
  return (p && (await packResponse(env, p, req.method))) || say(404, 'The reading pack is not available just now.');
}
// Streamed, never read into memory: a 4 MB file costs almost no CPU time.
export async function packResponse(env, p, method = 'GET') {
  const body = await env.SHARED_IMAGES.get(p.kv_key, 'stream');
  if (!body) return null;
  const headers = { ...HEAD, 'Content-Type': 'application/pdf', 'Content-Disposition': `inline; filename="${p.file_name.replace(/[^\w .()-]/g, '')}"` };
  if (method === 'HEAD') { await body.cancel(); return new Response(null, { headers }); }
  return new Response(body, { headers });
}

const MAX_TRIES = 24;
// Emails in one run. With the volunteers' six afterwards, the run stays inside the free plan's 50 database calls
// (test/joining.test.mjs counts them).
const PER_RUN = 8;
// Who is coming to a course date, with what they need. Newest booking last.
async function coming(env, slug, date) {
  const x = await detailsReady(env);
  const { results = [] } = await env.DB.prepare(`SELECT d.id, d.name, d.email${x ? ", COALESCE(x.needs, '') AS needs, COALESCE(x.phone, '') AS phone, COALESCE(x.role, '') AS role" : ", '' AS needs, '' AS phone, '' AS role"} FROM course_delegates d ${x ? 'LEFT JOIN course_delegate_details x ON x.delegate_id = d.id' : ''} WHERE d.course_slug = ? AND d.course_date = ? AND ${LIVE} ORDER BY d.id`).bind(slug, date).all();
  return results;
}
// Confirmed volunteer scanning models on a date (migration 0023, worker/course-volunteers.js); none before it.
async function volunteersOn(env, slug, date) {
  try { return (await env.DB.prepare("SELECT v.name, v.email, v.phone, v.notes, COALESCE(x.needs, '') AS needs FROM course_volunteers v LEFT JOIN course_volunteer_details x ON x.volunteer_id = v.id WHERE v.course_slug = ? AND v.course_date = ? AND v.status = 'confirmed' ORDER BY v.id").bind(slug, date).all()).results || []; } catch { return []; }
}
// The volunteers a date needs (set on the Volunteers page, else 6) and the warning when fewer are confirmed; none before 0023.
async function volunteerNeed(env, slug, date, confirmed) {
  let places = VOLUNTEER_PLACES;
  try { const r = await env.DB.prepare('SELECT places FROM course_volunteer_places WHERE course_slug = ? AND course_date = ?').bind(slug, date).first(); if (r) places = r.places; } catch { return null; }
  return volunteerShortfall(confirmed, places);
}
const upcoming = async (env, today) => (await env.DB.prepare("SELECT DISTINCT course_slug, course_date, course_title FROM course_delegates WHERE course_date >= ? ORDER BY course_date").bind(today).all()).results || [];
// The owner's summary for the venue and the caterer, a week before the course and again three days before: each once.
async function briefs(env, now) {
  const l = londonNow(now);
  if (l.minutes < 7 * 60) return;
  for (const c of await upcoming(env, addDays(l.day, 1))) {
    const days = [3, 7].find((n) => l.day >= addDays(c.course_date, -n));
    if (!days) continue;
    const key = `course_brief:${c.course_slug}:${c.course_date}:${days}`;
    if (await env.DB.prepare('SELECT 1 AS x FROM notification_log WHERE key = ?').bind(key).first()) continue;
    const people = await coming(env, c.course_slug, c.course_date);
    if (!people.length) continue;
    const vols = await volunteersOn(env, c.course_slug, c.course_date);
    await queueStmt(env, { key, kind: 'course_brief', to: BOOKINGS, toName: 'Wavelength', data: { course: c.course_title, when: longDate(c.course_date), people: people.map(({ name, email, needs, phone, role }) => ({ name: name || email, needs, phone, role })), volunteers: vols.map((v) => ({ name: v.name || v.email, phone: v.phone, needs: v.needs, notes: v.notes })), volunteerShort: await volunteerNeed(env, c.course_slug, c.course_date, vols.length) } }).run();
    await deliverNotice(env, [key]);
  }
}

// Twice an hour (worker/cron.js): queue what is due, then send a few. Cheap when there is nothing to do.
export async function courseMailSweep(env, now = Date.now()) {
  if (!(await delegatesReady(env))) return { sent: 0 };
  const today = londonNow(now).day, since = addDays(today, -14);
  // A booking whose course date the owner assigned later (Courses tab) gets its confirmation now.
  const { results: late = [] } = await env.DB.prepare("SELECT d.id, b.course_slug, b.course_date FROM course_delegates d JOIN bookings b ON b.stripe_session = d.stripe_session WHERE d.course_date = '' AND b.course_date != ''").all();
  for (const x of late) {
    const i = courseInfo(x.course_slug, x.course_date);
    if (!i) continue;
    await env.DB.batch([env.DB.prepare('UPDATE course_delegates SET course_slug = ?, course_date = ?, course_title = ?, venue = ?, cpd_hours = ? WHERE id = ?').bind(x.course_slug, x.course_date, i.title, i.venue, i.cpd, x.id), queue(env, x.id, 'confirm')]);
  }
  try { await briefs(env, now); } catch (e) { console.warn('course brief', e && e.message); }
  try { await joiningSweep(env, now, MAX_TRIES); } catch (e) { console.warn('joining instructions', e && e.message); }
  if (await detailsReady(env)) await env.DB.prepare("DELETE FROM course_delegate_details WHERE delegate_id IN (SELECT id FROM course_delegates WHERE course_date != '' AND course_date < ?)").bind(addDays(today, -30)).run();
  const { results: dates = [] } = await env.DB.prepare('SELECT DISTINCT course_slug, course_date FROM course_delegates WHERE course_date BETWEEN ? AND ?').bind(since, today).all();
  for (const c of dates) {
    if (!finished(c.course_slug, c.course_date, now)) continue;
    await env.DB.prepare(`INSERT OR IGNORE INTO course_mail (delegate_id, kind) SELECT d.id, 'feedback' FROM course_delegates d WHERE d.course_slug = ? AND d.course_date = ? AND ${LIVE} AND NOT EXISTS (SELECT 1 FROM course_feedback f WHERE f.delegate_id = d.id)`).bind(c.course_slug, c.course_date).run();
  }
  // One batch, in order, ending with what is due: it counts as one call towards the 50 a run may make.
  const tidy = await env.DB.batch([
    env.DB.prepare(`INSERT OR IGNORE INTO course_mail (delegate_id, kind) SELECT d.id, 'reminder' FROM course_delegates d JOIN course_mail m ON m.delegate_id = d.id AND m.kind = 'feedback' WHERE m.status = 'sent' AND m.sent_at <= ? AND d.course_date >= ? AND ${LIVE} AND NOT EXISTS (SELECT 1 FROM course_feedback f WHERE f.delegate_id = d.id)`).bind(sqlTime(now - 3 * 864e5), since),
    // A reminder still waiting when the form comes back is not sent.
    env.DB.prepare("UPDATE course_mail SET status = 'held', error = 'Feedback already received' WHERE kind IN ('feedback', 'reminder') AND status IN ('queued', 'failed') AND delegate_id IN (SELECT delegate_id FROM course_feedback)"),
    env.DB.prepare("UPDATE course_mail SET status = 'unknown', error = 'Interrupted while sending' WHERE status = 'sending' AND updated_at < ?").bind(sqlTime(now - 30 * 60e3)),
    env.DB.prepare(`SELECT id FROM course_mail WHERE status IN ('queued', 'failed') AND tries < ? ORDER BY id LIMIT ${PER_RUN}`).bind(MAX_TRIES),
  ]);
  const due = tidy[tidy.length - 1].results || [], read = new Map();
  let sent = 0;
  for (const m of due) if ((await deliver(env, m.id, now, read)) === 'sent') sent++;
  return { sent };
}

// ---------- Certificates ----------
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const newCode = () => { const s = [...crypto.getRandomValues(new Uint8Array(8))].map((b) => ALPHABET[b % ALPHABET.length]).join(''); return `WL-CRS-${s.slice(0, 4)}-${s.slice(4)}`; };
const pdfName = (d) => `Wavelength-${d.course_slug}-certificate-${d.cert_code}.pdf`;
export function certificatePdf(d) {
  return stampCertificate(TEMPLATE, META, { name: d.cert_name, module: d.course_title, line: `at ${d.venue}`, cpdHours: d.cpd_hours, date: d.course_date, code: d.cert_code });
}
export const isCourseCode = (code) => /^WL-CRS-[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(String(code || '').toUpperCase());
// /elearning/certificate/WL-CRS-XXXX-XXXX/ and .pdf, and /elearning/verify/?code=WL-CRS-...: null for anything else.
export async function courseCertificateRoute(req, env) {
  if (req.method !== 'GET' && req.method !== 'HEAD') return null;
  const url = new URL(req.url), p = url.pathname;
  let code = '', pdf = false;
  const m = p.match(/^\/elearning\/certificate\/([A-Za-z0-9-]{6,40})(\.pdf|\/)?$/);
  if (m) { code = m[1].toUpperCase(); pdf = m[2] === '.pdf'; }
  else if (p === '/elearning/verify/') code = clip(url.searchParams.get('code'), 40).toUpperCase().replace(/\s+/g, '');
  if (!isCourseCode(code)) return null;
  const d = (await delegatesReady(env)) ? await env.DB.prepare('SELECT * FROM course_delegates WHERE cert_code = ?').bind(code).first() : null;
  if (!d) return redirect('/elearning/verify/?error=1');
  if (!m) return redirect(`/elearning/certificate/${d.cert_code}/`);
  if (pdf) return new Response(certificatePdf(d), { headers: { 'Content-Type': 'application/pdf', 'Content-Disposition': `inline; filename="${pdfName(d)}"`, ...HEAD } });
  const html = `<div class="ac-cert"><div class="ac-cert-card">
    <p class="ac-valid"><svg viewBox="0 0 24 24" width="22" height="22" fill="none" aria-hidden="true"><circle cx="12" cy="12" r="11" stroke="#2A7F8A" stroke-width="1.6"/><path d="M7.5 12.4l3 3 6-6.6" stroke="#2A7F8A" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>Genuine Wavelength certificate of attendance</p>
    <dl><dt>Awarded to</dt><dd class="ac-cert-name">${esc(d.cert_name)}</dd><dt>Course</dt><dd>${esc(d.course_title)}</dd><dt>Venue</dt><dd>${esc(d.venue)}</dd>${d.cpd_hours ? `<dt>CPD</dt><dd>${hoursText(d.cpd_hours)}</dd>` : ''}<dt>Date attended</dt><dd>${esc(plainDate(d.course_date))}</dd><dt>Certificate number</dt><dd>${esc(d.cert_code)}</dd></dl>
  </div>
  <div class="ac-noprint"><a class="btn btn-teal" href="/elearning/certificate/${esc(d.cert_code)}.pdf" download>Download the PDF certificate</a></div>
  <p class="form-note ac-noprint">This certificate records attendance. It does not confirm competence to scan independently, which needs supervised practice and sign-off in the holder's department.</p></div>`;
  return shell(env, req, '/elearning/certificate/', '#cert-root', html, 'Certificate verified.');
}
async function shell(env, req, path, root, html, title, status = 200) {
  const res = await env.ASSETS.fetch(new Request(new URL(path, req.url).toString()));
  const out = new HTMLRewriter().on(root, { element(el) { el.setInnerContent(html, { html: true }); } }).on('#cert-title', { element(el) { el.setInnerContent(title); } }).transform(res);
  const r = new Response(out.body, { status, headers: out.headers });
  for (const [k, v] of Object.entries(HEAD)) r.headers.set(k, v);
  return r;
}

// ---------- The feedback form ----------
const SCORES = [['overall', 'Overall, how was the course?'], ['teaching', 'The teaching'], ['hands_on', 'Time spent scanning'], ['organisation', 'Organisation and venue'], ['reading', 'The pre-course reading', true]];
const CONFIDENCE = [['confidence_before', 'Your confidence with ultrasound before the course'], ['confidence_after', 'Your confidence with ultrasound now']];
const OPT = ' <span class="hint">Optional</span>';
const rate = (name, label, low, high, v, optional) => `<fieldset class="rate"><legend>${esc(label)}${optional ? OPT : ''}</legend><div class="rate-row">${[1, 2, 3, 4, 5].map((n) => `<label><input type="radio" name="${name}" value="${n}"${String(v[name]) === String(n) ? ' checked' : ''}${optional ? '' : ' required'}><span>${n}</span></label>`).join('')}</div><p class="rate-key"><span>1: ${low}</span><span>5: ${high}</span></p></fieldset>`;
function formHtml(d, v, error) {
  const i = courseInfo(d.course_slug, d.course_date);
  const sessions = i ? i.sessions : [];
  return `<form class="form course-feedback" method="post">
  ${error ? `<p class="form-error" role="alert">${esc(error)}</p>` : ''}
  <p class="lede">${esc(d.course_title)}, ${esc(longDate(d.course_date))}. This takes about three minutes. We email your certificate to <b>${esc(d.email)}</b> as soon as you send it.</p>
  <h2>Your certificate</h2>
  <label>Your name, as you want it on your certificate<input name="cert_name" required maxlength="100" autocomplete="name" value="${esc(v.cert_name ?? d.name)}"></label>
  <label class="consent"><input type="checkbox" name="attended" value="yes" required${v.attended ? ' checked' : ''}><span>I attended the course on ${esc(plainDate(d.course_date))}.</span></label>
  <h2>The day</h2>
  ${SCORES.map(([k, l, o]) => rate(k, l, 'poor', 'excellent', v, o)).join('')}
  ${CONFIDENCE.map(([k, l]) => rate(k, l, 'not confident', 'very confident', v)).join('')}
  ${sessions.length ? `<label><span>Which session helped you most?${OPT}</span><select name="best_session"><option value="">Choose one</option>${sessions.map((x) => `<option${v.best_session === x ? ' selected' : ''}>${esc(x)}</option>`).join('')}</select></label>` : ''}
  <label>How likely are you to recommend this course to a colleague?<select name="recommend" required><option value="">From 0 (not at all) to 10 (certain)</option>${[10, 9, 8, 7, 6, 5, 4, 3, 2, 1, 0].map((n) => `<option${String(v.recommend) === String(n) ? ' selected' : ''}>${n}</option>`).join('')}</select></label>
  <label><span>What did we do well?${OPT}</span><textarea name="went_well" maxlength="2000">${esc(v.went_well || '')}</textarea></label>
  <label><span>What should we do better?${OPT}</span><textarea name="improve" maxlength="2000">${esc(v.improve || '')}</textarea></label>
  <label class="consent"><input type="checkbox" name="quote_ok" value="yes"${v.quote_ok ? ' checked' : ''}><span>You may quote my comments on the Wavelength website, with my first name. (Optional)</span></label>
  <p class="form-note">The course team sees your answers with your name, and uses them to improve the course. Please do not include patient details. <a class="text-link" href="/privacy/">Privacy notice</a></p>
  <div><button class="btn btn-teal" type="submit">Send feedback and get my certificate</button></div></form>`;
}
function thanksHtml(d) {
  const review = reviewUrl();
  return `<div class="prose" style="max-width:720px"><p class="lede">Your certificate is on its way to <b>${esc(d.email)}</b>. If it has not arrived in a few minutes, check your junk folder, or download it here.</p>
  <p><a class="btn btn-teal" href="/elearning/certificate/${esc(d.cert_code)}.pdf" download>Download my certificate</a></p>
  ${review ? `<h2>Would you leave us a Google review?</h2><p>An honest line or two helps other clinicians choose a course. It takes a minute.</p><p><a class="btn" href="${esc(review)}" target="_blank" rel="noopener noreferrer">Review Wavelength on Google</a></p>` : ''}
  <h2>Log your scans</h2><p>The Wavelength app is free. Keep your scans, reflections and supervisor sign-offs in one place, starting with your next shift.</p><p><a class="btn btn-ghost" href="/app/get/">Get the Wavelength app</a></p></div>`;
}
export function readFeedback(f) {
  const score = (k, lo = 1, hi = 5) => { const t = String(f.get(k) ?? ''); const n = Number(t); return /^\d{1,2}$/.test(t) && n >= lo && n <= hi ? n : null; };
  const v = { cert_name: clip(f.get('cert_name'), 100), attended: f.get('attended') === 'yes', quote_ok: f.get('quote_ok') === 'yes', best_session: clip(f.get('best_session'), 80), went_well: para(f.get('went_well'), 2000), improve: para(f.get('improve'), 2000), recommend: score('recommend', 0, 10) };
  for (const [k] of [...SCORES, ...CONFIDENCE]) v[k] = score(k);
  let error = '';
  if (!/\p{L}/u.test(v.cert_name)) error = 'Enter your name as you want it on your certificate.';
  else { const bad = unprintable(META, 'name', v.cert_name); if (bad.length) error = `Write your name in Latin, Greek or Cyrillic letters. The certificate cannot print ${bad.slice(0, 6).join(' ')}.`; }
  if (!error && !v.attended) error = 'Tick the box to confirm that you attended the course.';
  if (!error && (v.recommend == null || [...SCORES.filter((x) => !x[2]), ...CONFIDENCE].some(([k]) => v[k] == null))) error = 'Please answer every question that is not marked optional.';
  return { v, error };
}
export async function courseFeedbackRoute(req, env, ctx, now = Date.now()) {
  const url = new URL(req.url);
  const page = (html, title, status = 200) => shell(env, req, '/course-feedback/', '#feedback-root', html, title, status);
  const note = (t) => `<div class="prose" style="max-width:720px"><p class="lede">${esc(t)} Email <a class="text-link" href="mailto:${BOOKINGS}">${BOOKINGS}</a> and we will help.</p></div>`;
  if (!['GET', 'HEAD', 'POST'].includes(req.method)) return new Response('Method not allowed', { status: 405, headers: HEAD });
  if (!(await delegatesReady(env))) return page(note('Feedback is not available just now.'), 'Course feedback.', 503);
  const d = await delegateFromPath(env, url.pathname);
  if (!d) return page(note('This page opens only from the link in your course email.'), 'Course feedback.', 404);
  if (req.method === 'POST') {
    const origin = req.headers.get('Origin');
    if (origin && origin !== url.origin) return new Response('Forbidden', { status: 403, headers: HEAD });
  }
  if (d.cert_code) return req.method === 'POST' ? redirect(url.pathname) : page(thanksHtml(d), 'Thank you.');
  if (!(await isLive(env, d.id))) return page(note('Our records say that you did not attend this course, so we cannot issue a certificate.'), 'Course feedback.', 403);
  if (!isDay(d.course_date) || londonNow(now).day < d.course_date) return page(note('This form opens on the day of your course.'), 'Course feedback.', 403);
  if (req.method !== 'POST') return page(formHtml(d, {}, ''), 'Course feedback.');
  const { v, error } = readFeedback(await req.formData());
  if (error) return page(formHtml(d, v, error), 'Course feedback.', 422);
  // Feedback, certificate number and certificate email are saved together, once.
  for (let i = 0; ; i++) {
    try {
      await env.DB.batch([
        env.DB.prepare('INSERT OR IGNORE INTO course_feedback (delegate_id, course_slug, course_date, overall, teaching, hands_on, organisation, reading, confidence_before, confidence_after, recommend, best_session, went_well, improve, quote_ok) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
          .bind(d.id, d.course_slug, d.course_date, v.overall, v.teaching, v.hands_on, v.organisation, v.reading, v.confidence_before, v.confidence_after, v.recommend, v.best_session, v.went_well, v.improve, v.quote_ok ? 1 : 0),
        env.DB.prepare('UPDATE course_delegates SET cert_code = ?, cert_name = ?, cert_issued_on = ? WHERE id = ? AND cert_code IS NULL').bind(newCode(), v.cert_name, londonNow(now).day, d.id),
        queue(env, d.id, 'certificate'),
      ]);
      break;
    } catch (e) { if (i >= 4) throw e; } // the (unlikely) same certificate number twice
  }
  const m = await env.DB.prepare("SELECT id FROM course_mail WHERE delegate_id = ? AND kind = 'certificate'").bind(d.id).first();
  ctx.waitUntil(deliver(env, m.id, now));
  return redirect(url.pathname);
}

// ---------- Admin: the Courses tab of the business dashboard (worker/business.js) ----------
const KINDS = { confirm: 'Confirmation', joining: 'Joining instructions', feedback: 'Feedback link', reminder: 'Reminder', certificate: 'Certificate' };
// The top of the Courses tab: everyone coming to each course still to run, with what they need on the day.
export async function comingHtml(env, now = Date.now()) {
  if (!(await delegatesReady(env))) return '';
  const cards = [];
  for (const c of await upcoming(env, londonNow(now).day)) {
    const people = await coming(env, c.course_slug, c.course_date);
    if (!people.length) continue;
    const told = people.filter((p) => p.needs), quiet = people.filter((p) => !p.needs);
    const called = (p) => esc(p.name || p.email);
    // Confirmed volunteers eat too: their dietary and access needs sit with the delegates' (owner, 17 Dec 2026).
    const vols = await volunteersOn(env, c.course_slug, c.course_date), volsTold = vols.filter((v) => v.needs);
    const short = await volunteerNeed(env, c.course_slug, c.course_date, vols.length);
    cards.push(`<section class="biz-card"><h3 style="margin-top:0">${esc(c.course_title)}, ${esc(longDate(c.course_date))}</h3>
    <p><b>${people.length} ${people.length === 1 ? 'delegate' : 'delegates'} coming${vols.length ? `, and ${vols.length} scanning ${vols.length === 1 ? 'volunteer' : 'volunteers'}` : ''}.</b></p>
    <p><b>Dietary and access needs:</b>${told.length || volsTold.length ? '' : ' nobody has told us any.'}</p>${told.length || volsTold.length ? `<ul>${told.map((p) => `<li><b>${called(p)}:</b> ${esc(p.needs)}</li>`).join('')}${volsTold.map((v) => `<li><b>${called(v)} (volunteer):</b> ${esc(v.needs)}</li>`).join('')}</ul>` : ''}
    ${quiet.length ? `<p class="biz-note">Left it blank: ${quiet.map(called).join(', ')}.</p>` : ''}
    ${short ? `<p style="color:#9B2C2C"><b>${esc(short)}</b></p>` : ''}<p><b>Volunteers confirmed:</b> ${vols.length ? vols.map((v) => `${called(v)}${v.phone ? ` (${esc(v.phone)})` : ''}${v.notes ? `: to know in advance, ${esc(v.notes)}` : ''}`).join('; ') : 'none yet'}. <a class="text-link" href="/admin/volunteers/">Manage volunteers</a></p>
    <div class="biz-tw"><table><thead><tr><th scope="col">Delegate</th><th scope="col">Job and workplace</th><th scope="col">Phone</th><th scope="col">Email</th><th scope="col">Dietary, access or other notes</th></tr></thead><tbody>${people.map((p) => `<tr><td><b>${called(p)}</b></td><td>${esc(p.role) || '–'}</td><td>${esc(p.phone) || '–'}</td><td>${esc(p.email)}</td><td>${p.needs ? `<b>${esc(p.needs)}</b>` : 'Left blank'}</td></tr>`).join('')}</tbody></table></div></section>`);
  }
  return `<h3>Who is coming</h3>${cards.join('') || '<p class="biz-empty">No delegates booked on a course still to run.</p>'}${cards.length ? '<p class="biz-note">You are emailed this summary 7 days and 3 days before each course. If someone tells you about their needs by email or phone, add it under Delegates, further down.</p>' : ''}`;
}
export async function delegatesAdminHtml(env, dateOpts) {
  if (!(await delegatesReady(env))) return '<h3>Delegates</h3><p class="biz-empty">Delegates need migration 0021. It is not applied to this database yet.</p>';
  const { results: ds = [] } = await env.DB.prepare('SELECT * FROM course_delegates ORDER BY course_date DESC, id DESC LIMIT 200').all();
  const { results: ms = [] } = await env.DB.prepare('SELECT * FROM course_mail ORDER BY id DESC LIMIT 1000').all();
  const { results: fs = [] } = await env.DB.prepare('SELECT f.*, d.name FROM course_feedback f JOIN course_delegates d ON d.id = f.delegate_id ORDER BY f.id DESC LIMIT 100').all();
  const { results: xs = [] } = (await detailsReady(env)) ? await env.DB.prepare('SELECT * FROM course_delegate_details').all() : {};
  const today = londonNow().day;
  const mail = (d, k) => {
    const m = ms.find((x) => x.delegate_id === d.id && x.kind === k);
    if (!m && k === 'reminder') return '';
    const text = !m ? 'not sent' : m.status === 'sent' ? (m.sent_at ? `sent ${esc(String(m.sent_at).slice(0, 16))}` : esc(m.error || 'sent')) : `<b>${esc(m.status)}</b>${m.error ? `: ${esc(m.error)}` : ''}`;
    const can = d.status === 'booked' && !!d.course_date && (k === 'confirm' ? d.course_date >= today : k === 'feedback' ? d.course_date <= today && !d.cert_code : k === 'certificate' && !!d.cert_code);
    return `<div>${KINDS[k]}: ${text}${can ? ` <form class="biz-i" method="post" style="display:inline-flex"><input type="hidden" name="action" value="delegate_send"><input type="hidden" name="id" value="${d.id}"><input type="hidden" name="kind" value="${k}"><button class="btn btn-ghost small" type="submit">${m ? 'Send again' : 'Send now'}</button></form>` : ''}${k === 'joining' && d.course_date >= today ? ` <a class="text-link" href="${esc(datePath(d.course_slug, d.course_date))}">Manage</a>` : ''}</div>`;
  };
  const avg = (k) => { const x = fs.filter((f) => f[k] != null); return x.length ? (x.reduce((a, f) => a + f[k], 0) / x.length).toFixed(1) : '–'; };
  const edit = (d, x = xs.find((y) => y.delegate_id === d.id) || {}) => `<form class="biz-i" method="post"><input type="hidden" name="action" value="delegate_update"><input type="hidden" name="id" value="${d.id}"><input name="needs" aria-label="Dietary, access or other notes" placeholder="Dietary, access or other notes" value="${esc(x.needs)}" maxlength="300"><input name="phone" aria-label="Phone" placeholder="Phone" value="${esc(x.phone)}" maxlength="40"><input name="role" aria-label="Job and workplace" placeholder="Job and workplace" value="${esc(x.role)}" maxlength="300"><input name="name" aria-label="Name" value="${esc(d.name)}" maxlength="120"><input name="email" type="email" aria-label="Email" value="${esc(d.email)}" maxlength="160"><select name="status" aria-label="Status">${[['booked', 'Booked'], ['absent', 'Absent'], ['cancelled', 'Cancelled']].map(([k, l]) => `<option value="${k}"${d.status === k ? ' selected' : ''}>${l}</option>`).join('')}</select><button class="btn btn-ghost small" type="submit">Save</button></form>`;
  return `<h3>Delegates</h3><p class="biz-note">People who pay through Stripe appear here by themselves and get their confirmation at once. From the finish time on the course day each gets a feedback link, and a certificate when the form comes back. <b>Before the course ends, set anyone who did not come to "Absent"</b>: they then get neither.</p>
  ${ds.length ? `<div class="biz-tw"><table><thead><tr><th scope="col">Delegate</th><th scope="col">Course</th><th scope="col">Emails</th><th scope="col">Edit</th></tr></thead><tbody>${ds.map((d) => `<tr><td><b>${esc(d.name || '(no name)')}</b><br>${esc(d.email)}</td><td>${esc(d.course_title || 'Unassigned')}<br><span class="biz-note">${esc(d.course_date)}${d.cert_code ? ` · <a class="text-link" href="/elearning/certificate/${esc(d.cert_code)}/">${esc(d.cert_code)}</a>` : ''}</span></td><td>${Object.keys(KINDS).map((k) => mail(d, k)).join('')}</td><td>${edit(d)}</td></tr>`).join('')}</tbody></table></div>` : '<p class="biz-empty">No delegates yet.</p>'}
  <h3>Add a delegate</h3><form class="biz-f" method="post"><input type="hidden" name="action" value="delegate_add"><label>Course date<select name="course" required>${dateOpts.map(([k, l]) => `<option value="${esc(k)}">${esc(l)}</option>`).join('')}</select></label><label>Name<input name="name" maxlength="120" required></label><label>Email<input name="email" type="email" maxlength="160" required></label><label>Dietary, access or other notes<input name="needs" maxlength="300"></label><label>Phone<input name="phone" maxlength="40"></label><label>Job and workplace<input name="role" maxlength="300"></label><label>Confirmation email<select name="confirm"><option value="no">Do not send: already confirmed</option><option value="yes">Send it now</option></select></label><label>Joining instructions<select name="joining"><option value="auto">Send them automatically</option><option value="hand">Already sent by hand</option></select></label><button class="btn btn-teal small" type="submit">Add delegate</button></form>
  <h3>Feedback</h3>${fs.length ? `<p class="biz-note">${fs.length} form${fs.length === 1 ? '' : 's'}. Averages out of 5: overall ${avg('overall')}, teaching ${avg('teaching')}, scanning time ${avg('hands_on')}, organisation ${avg('organisation')}, reading ${avg('reading')}. Confidence ${avg('confidence_before')} before, ${avg('confidence_after')} after. Recommend ${avg('recommend')} out of 10.</p><div class="biz-tw"><table><thead><tr><th scope="col">Delegate</th><th scope="col">Overall</th><th scope="col">Did well</th><th scope="col">Do better</th><th scope="col">Quote?</th></tr></thead><tbody>${fs.map((f) => `<tr><td>${esc(f.name)}<br><span class="biz-note">${esc(f.course_date)}${f.best_session ? ` · best: ${esc(f.best_session)}` : ''}</span></td><td>${f.overall}/5</td><td>${esc(f.went_well)}</td><td>${esc(f.improve)}</td><td>${f.quote_ok ? 'Yes' : 'No'}</td></tr>`).join('')}</tbody></table></div>` : '<p class="biz-empty">No feedback yet.</p>'}`;
}
export async function delegateAdminPost(env, f) {
  if (!(await delegatesReady(env))) return 'Delegates need migration 0021.';
  const action = String(f.get('action') || '');
  const name = clip(f.get('name'), 120), email = clip(f.get('email'), 160).toLowerCase();
  const keep = async (id) => { if (f.has('needs') && (await detailsReady(env))) await saveDetails(env, id, { needs: clip(f.get('needs'), 300), phone: clip(f.get('phone'), 40), role: clip(f.get('role'), 300) }); };
  if (action === 'delegate_add') {
    const [slug, date] = String(f.get('course') || '').split('@');
    const i = courseInfo(slug, date);
    if (!i || !name || !EMAIL.test(email)) return 'Choose a course date and enter a name and an email address.';
    if (await env.DB.prepare('SELECT id FROM course_delegates WHERE course_slug = ? AND course_date = ? AND email = ?').bind(slug, date, email).first()) return 'That email address is already on this course.';
    const r = await env.DB.prepare("INSERT INTO course_delegates (course_slug, course_date, course_title, venue, cpd_hours, name, email, source) VALUES (?,?,?,?,?,?,?,'manual')").bind(slug, date, i.title, i.venue, i.cpd, name, email).run();
    await keep(r.meta.last_row_id);
    if (f.get('joining') === 'hand') await env.DB.prepare(BY_HAND).bind(r.meta.last_row_id).run();
    return f.get('confirm') === 'yes' ? sendNow(env, r.meta.last_row_id, 'confirm') : 'Delegate added. No email was sent.';
  }
  const id = Number(f.get('id'));
  const d = id ? await env.DB.prepare('SELECT * FROM course_delegates WHERE id = ?').bind(id).first() : null;
  if (!d) return 'Delegate not found.';
  if (action === 'delegate_update') {
    if (!EMAIL.test(email)) return 'Enter a valid email address.';
    const status = ['booked', 'absent', 'cancelled'].includes(f.get('status')) ? f.get('status') : d.status;
    await env.DB.prepare('UPDATE course_delegates SET name = ?, email = ?, status = ? WHERE id = ?').bind(name, email, status, id).run();
    await keep(id);
    if (status === 'booked' && d.status !== 'booked') await env.DB.prepare("UPDATE course_mail SET status = 'queued', error = NULL WHERE delegate_id = ? AND status = 'held'").bind(id).run();
    return 'Delegate updated.';
  }
  if (action === 'delegate_send') {
    const kind = String(f.get('kind') || '');
    if (!['confirm', 'feedback', 'certificate'].includes(kind)) return 'Choose an email.';
    if (kind === 'feedback' && (!d.course_date || londonNow().day < d.course_date)) return 'The feedback form opens on the day of the course.';
    if (kind === 'certificate' && !d.cert_code) return 'The certificate is made when the feedback form comes back.';
    return sendNow(env, id, kind);
  }
  return '';
}
// Records the joining instructions as already sent, so they are never sent again unless someone asks.
export const BY_HAND = "INSERT INTO course_mail (delegate_id, kind, status, error) VALUES (?, 'joining', 'sent', 'Sent by hand') ON CONFLICT (delegate_id, kind) DO UPDATE SET status = 'sent', error = 'Sent by hand', sent_at = NULL, updated_at = datetime('now') WHERE course_mail.status != 'sending'";
export async function sendNow(env, id, kind) {
  await env.DB.prepare("INSERT INTO course_mail (delegate_id, kind) VALUES (?, ?) ON CONFLICT (delegate_id, kind) DO UPDATE SET status = CASE WHEN course_mail.status = 'sending' THEN 'sending' ELSE 'queued' END, tries = 0, error = NULL").bind(id, kind).run();
  const m = await env.DB.prepare('SELECT id FROM course_mail WHERE delegate_id = ? AND kind = ?').bind(id, kind).first();
  const r = await deliver(env, m.id);
  return { sent: `${KINDS[kind]} email sent.`, held: 'Not sent: this delegate is marked as not attending, or the date is not on the website.', unknown: 'The email provider did not answer. Check with the delegate before sending again.' }[r] || 'Not sent yet. It will be tried again within the hour; the reason is in the list.';
}
