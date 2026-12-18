// Automatic joining instructions (migration 0025). Owner, 18 December 2026.
// One email per delegate, put together from three layers the team edits at /admin/joining/ (worker/joining-admin.js):
//   venue        address, parking, train, finding the room, the number to call on the day
//   course type  title, programme, reading, what to bring, what delegates scan
//   course date  picks one venue and one course type; times, an optional note, the reading pack
// and per delegate: the greeting, the needs they gave us, and a reply-by date that is never in the past.
// The gate: nothing is sent until the owner approves the date. Approval is a hash of everything the email says, so any
// later change to the venue, the type or the date stops the sending until it is approved again. There is never a
// fallback to another course's text: a date with anything missing is not ready, and the owner is told.
// Sending (worker/course-delegates.js): from 14 days before, or straight after the confirmation of a later booking,
// once per delegate (course_mail kind "joining", UNIQUE), never after the start, never to someone no longer coming.
import SITE from './site-data.json';
import { ORIGIN, BOOKINGS, LIVE, SIGN, P, A, esc, longDate, addDays, londonNow, courseInfo, branded, button, cardBox } from './course-mail.js';
import { queueStmt, deliver as deliverNotice } from './notify.js';

// Raise this when the fixed wording in composeJoining changes what a delegate is told: every approval then lapses.
export const WORDING = 1;
export const SEND_DAYS = 14;  // the confirmation email promises them by then (course-mail.js joiningBy)
export const ALERT_DAYS = 21;
const clock = (t) => { const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(t || ''); return m ? Number(m[1]) * 60 + Number(m[2]) : null; };
export const isClock = (t) => clock(t) != null;

const READY = new WeakMap();
export async function joiningReady(env) {
  if (!env || !env.DB) return false;
  const c = READY.get(env.DB);
  if (c && (c.ok || Date.now() - c.at < 60e3)) return c.ok;
  let ok = true;
  try { await env.DB.prepare('SELECT 1 FROM joining_dates, joining_venues, joining_types, joining_packs LIMIT 0').all(); } catch { ok = false; }
  READY.set(env.DB, { ok, at: Date.now() });
  return ok;
}

// ---------- Content ----------
// "08:30 Registration and coffee", one line per session: [{ time, item }], or null when a line has no time.
export function parseProgramme(text) {
  const rows = [];
  for (const line of String(text || '').split('\n').map((x) => x.trim()).filter(Boolean)) {
    const m = /^(\d{1,2})[:.](\d{2})\s*(?:[-|\u2013]\s*)?(\S.*)$/.exec(line);
    const time = m && `${m[1].padStart(2, '0')}:${m[2]}`;
    if (!m || clock(time) == null) return null;
    rows.push({ time, item: m[3] });
  }
  return rows;
}

const COLS = `j.*, v.id AS v_id, v.label AS v_label, v.name AS v_name, v.address, v.by_car, v.by_train, v.finding_title, v.finding, v.phone,
  t.id AS t_id, t.title, t.programme AS t_programme, t.reading, t.experience, t.bring, t.scanning, t.after, t.pack_id AS t_pack_id, p.id AS p_id, p.kv_key, p.file_name, p.bytes`;
const FROM = `FROM joining_dates j LEFT JOIN joining_venues v ON v.id = j.venue_id LEFT JOIN joining_types t ON t.id = j.type_id
  LEFT JOIN joining_packs p ON p.id = COALESCE(j.pack_id, t.pack_id)`;
export const oneStmt = (env, slug, date) => env.DB.prepare(`SELECT ${COLS} ${FROM} WHERE j.course_slug = ? AND j.course_date = ?`).bind(slug, date);
export const fromStmt = (env, day) => env.DB.prepare(`SELECT ${COLS} ${FROM} WHERE j.course_date >= ? ORDER BY j.course_date`).bind(day);

// Everything the email for this date says that is not about one delegate.
const content = (r) => ({
  wording: WORDING, slug: r.course_slug, date: r.course_date, registration: r.registration, start: r.start, finish: r.finish, note: r.note,
  venue: { name: r.v_name, address: r.address, car: r.by_car, train: r.by_train, findingTitle: r.finding_title, finding: r.finding, phone: r.phone },
  title: r.title, programme: r.programme || r.t_programme, reading: r.reading, experience: r.experience, bring: r.bring, scanning: r.scanning, after: r.after,
  pack: r.reading ? r.p_id : null,
});

const VENUE_NEEDS = [['v_name', 'the venue name'], ['address', 'the address'], ['by_car', 'how to come by car'], ['by_train', 'how to come by train'], ['finding_title', 'the heading for finding the room'], ['finding', 'how to find the room'], ['phone', 'the phone number for the day']];
const TYPE_NEEDS = [['title', 'the course title'], ['experience', 'the experience needed'], ['bring', 'what to bring'], ['scanning', 'what happens on the day']];
const UNFINISHED = /\[[^\]]*\]|\bTB[ACD]\b|\bto be confirmed\b|\bX{3,}\b|\?\?/i;
// What stops this date being approved, in words for the console and the alert. Empty when it is complete.
export function problems(r) {
  if (!r) return ['Nothing has been set up for this date: choose a venue and a course type.'];
  const out = [], missing = (list) => list.filter(([k]) => !String(r[k] || '').trim()).map(([, l]) => l);
  if (!r.v_id) out.push('Choose a venue.');
  else { const m = missing(VENUE_NEEDS); if (m.length) out.push(`The venue is missing ${m.join(', ')}.`); }
  if (!r.t_id) out.push('Choose a course type.');
  else { const m = missing(TYPE_NEEDS); if (m.length) out.push(`The course type is missing ${m.join(', ')}.`); }
  const times = [['registration', 'registration'], ['start', 'start'], ['finish', 'finish']].filter(([k]) => clock(r[k]) == null).map(([, l]) => l);
  if (times.length) out.push(`Enter the ${times.join(', ')} time.`);
  else if (!(clock(r.registration) <= clock(r.start) && clock(r.start) < clock(r.finish))) out.push('The times are not in order: registration, start, finish.');
  if (r.t_id) {
    const rows = parseProgramme(r.programme || r.t_programme);
    if (!rows || rows.length < 2) out.push('The programme needs one line per session, each starting with its time.');
    else {
      if (rows.some((x, i) => i && clock(x.time) <= clock(rows[i - 1].time))) out.push('The programme times are not in order.');
      if (!times.length && (rows[0].time !== r.registration || rows[rows.length - 1].time !== r.finish || !rows.some((x) => x.time === r.start))) out.push(`The programme runs from ${rows[0].time} to ${rows[rows.length - 1].time}, which does not match the times for this date (registration ${r.registration}, start ${r.start}, finish ${r.finish}).`);
    }
    if (r.reading && !r.p_id) out.push('Add the reading pack for this date, or empty the reading text of the course type if there is no pack.');
  }
  if (r.v_id && r.t_id && UNFINISHED.test(Object.values({ ...content(r), ...content(r).venue, venue: '' }).join('\n'))) out.push('Some text still has a gap to fill in: square brackets, TBC or question marks.');
  return out;
}
// Differences from what the website and the confirmation email say. They do not stop approval: the owner decides.
export function warnings(r) {
  const i = r && courseInfo(r.course_slug, r.course_date);
  if (!r) return [];
  if (!i) return ['This date is not on the website, so nobody can check these details against it.'];
  const out = [], code = (s) => ((/\b([A-Z]{1,2}\d[A-Z\d]?)\s*(\d[A-Z]{2})\b/i.exec(s || '') || []).slice(1).join('')).toUpperCase();
  if (r.title && r.title !== i.title) out.push(`The website calls this course "${i.title}", and these instructions say "${r.title}".`);
  if (r.registration && (r.registration !== i.start || r.finish !== i.end)) out.push(`The website and the booking confirmation say ${i.start} to ${i.end}.`);
  if (r.address && code(i.address) && code(r.address) !== code(i.address)) out.push(`The website and the booking confirmation give a different postcode: ${i.venue}, ${i.address}.`);
  return out;
}

export async function contentHash(r) {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(content(r))));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
// { state: 'incomplete' | 'unapproved' | 'lapsed' | 'approved', ready, problems, hash }. Only 'approved' is ever sent.
export async function gateOf(r) {
  const list = problems(r);
  if (list.length) return { state: r && r.approved_hash ? 'lapsed' : 'incomplete', ready: false, problems: list, hash: null };
  const hash = await contentHash(r);
  const state = r.approved_hash === hash ? 'approved' : r.approved_hash ? 'lapsed' : 'unapproved';
  return { state, ready: state === 'approved', problems: [], hash };
}

// From the start time on the day there is nothing left to join.
export function started(r, now = Date.now()) {
  const l = londonNow(now);
  return l.day > r.course_date || (l.day === r.course_date && l.minutes >= (clock(r.start) ?? 9 * 60));
}
export const sendsFrom = (date) => addDays(date, -SEND_DAYS);

// ---------- The email ----------
// Four days before the course, or tomorrow when that has gone: never in the past.
export function replyBy(date, now = Date.now()) {
  const today = londonNow(now).day, tomorrow = addDays(today, 1), usual = addDays(date, -4);
  const by = usual > tomorrow ? usual : tomorrow;
  if (by < date) return `please reply by ${longDate(by, { weekday: 'long', day: 'numeric', month: 'long' })}`;
  return today < date ? 'please reply today' : 'please tell us when you arrive';
}
// "None" in the dietary box is an answer, not a requirement.
const realNeeds = (v) => { const s = String(v || '').trim(); return /^(?:no|none|nil|nothing|not applicable|n\/?a|-+|\.)\.?$/i.test(s) ? '' : s; };

const H = (t) => `<div style="margin:28px 0 10px 0;font-size:12px;font-weight:bold;letter-spacing:2px;text-transform:uppercase;color:#2A7F8A;">${esc(t)}</div>`;
const lead = (t) => `<b style="color:#0F1E33;">${esc(t)}</b>`;
const breaks = (t) => esc(t).replace(/\n/g, '<br>');
const paras = (t) => String(t || '').split(/\n{2,}/).map((x) => x.trim()).filter(Boolean);
const para = (html) => `<div style="${P}">${html}</div>`;
export const sizeText = (bytes) => `${(bytes / 1e6).toFixed(1)} MB`;

// d: the delegate ({ name, needs }). r: a row from oneStmt that has no problems(). packUrl: the delegate's own link.
// Admin text is escaped everywhere: a venue or course type can never put markup in an email.
export function composeJoining(d, r, { now = Date.now(), packUrl = '' } = {}) {
  const c = content(r), v = c.venue, when = longDate(c.date), rows = parseProgramme(c.programme);
  const subject = `Joining instructions: ${c.title}, ${when}`;
  const pack = !!(c.reading && packUrl);
  const times = `Registration and coffee from ${c.registration}. We start at ${c.start} and finish at ${c.finish}.`;
  const intro = `Here is everything you need for the day.${pack ? ' Your pre-course reading is in the link below.' : ''}`;
  const needs = realNeeds(d.needs), by = replyBy(c.date, now);
  const ask = needs ? ['When you booked, you told us: ', needs, `. If that changes, or you have any other dietary or access requirements, ${by}.`] : ['', '', `If you have any dietary or access requirements, ${by}.`];
  const app = 'It is free, and it is the portfolio we use on the course: your scans, reflections and supervisor sign-offs in one place.';
  const last = 'That evening we will email you a short feedback form, and your certificate of attendance follows as soon as you send it.';
  const after = paras(c.after);
  after.push([after.pop(), last].filter(Boolean).join(' '));
  const html = `${para(esc(intro))}
${cardBox([['Date', `<b>${esc(when)}</b><br>${esc(times)}`], ['Venue', `<b>${esc(v.name)}</b><br>${breaks(v.address)}`], ['Phone', `Lost or running late? Call or text <b>${esc(v.phone)}</b>`]])}
${paras(c.note).map((x) => para(breaks(x))).join('')}${H('Getting here')}
${para(`${lead('By car.')} ${breaks(v.car)}`)}
${para(`${lead('By train.')} ${breaks(v.train)}`)}
${para(`${lead(`${v.findingTitle}.`)} ${breaks(v.finding)}`)}
${H('Before the day')}
${pack ? para(`${lead('Read the pre-course pack.')} ${breaks(c.reading)} ${breaks(c.experience)}`) + button(packUrl, `Open the reading pack (PDF, ${sizeText(r.bytes)})`) : para(breaks(c.experience))}
${para(`${lead('Set up the Wavelength app.')} ${app} ${breaks(c.bring)}`)}
${button(`${ORIGIN}/app/get/`, 'Get the Wavelength app')}
${para(`${esc(ask[0])}${needs ? lead(needs) : ''}${esc(ask[2])}`)}
${H('Programme')}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.4;color:#33404F;">${rows.map((x) => `<tr><td width="64" style="padding:8px 8px 8px 0;border-bottom:1px solid #E4DFD5;font-weight:bold;color:#1F6670;vertical-align:top;">${x.time}</td><td style="padding:8px 0;border-bottom:1px solid #E4DFD5;">${esc(x.item)}</td></tr>`).join('')}</table>
${H('On the day')}
${paras(c.scanning).map((x) => para(breaks(x))).join('\n')}
${after.map((x) => para(breaks(x))).join('\n')}
${para(`If you can no longer attend, please email <a href="mailto:${BOOKINGS}" style="${A}">${BOOKINGS}</a>.`)}
<div style="margin:0 0 28px 0;">We look forward to meeting you.</div>`;
  const text = [`Dear ${d.name || 'colleague'},`, intro, `${c.title}\n${when}\n${times}`, `${v.name}\n${v.address}`, `Lost or running late? Call or text ${v.phone}`, c.note,
    'GETTING HERE', `By car. ${v.car}`, `By train. ${v.train}`, `${v.findingTitle}. ${v.finding}`,
    'BEFORE THE DAY', pack ? `Read the pre-course pack. ${c.reading} ${c.experience}\n${packUrl}` : c.experience, `Set up the Wavelength app. ${app} ${c.bring}\n${ORIGIN}/app/get/`, ask.join(''),
    'PROGRAMME', rows.map((x) => `${x.time}  ${x.item}`).join('\n'),
    'ON THE DAY', c.scanning, ...after, `If you can no longer attend, please email ${BOOKINGS}.`, 'We look forward to meeting you.', SIGN].filter(Boolean).join('\n\n');
  return { subject, html: branded({ subject, eyebrow: 'Joining instructions', title: c.title, name: d.name, html }), text };
}

// ---------- Queueing and the owner's alerts ----------
// Everyone still coming to a date, once each. A row held while the approval had lapsed is queued again.
export const queueStmts = (env, slug, date) => [
  env.DB.prepare(`INSERT OR IGNORE INTO course_mail (delegate_id, kind) SELECT d.id, 'joining' FROM course_delegates d WHERE d.course_slug = ? AND d.course_date = ? AND ${LIVE}`).bind(slug, date),
  env.DB.prepare(`UPDATE course_mail SET status = 'queued', error = NULL WHERE kind = 'joining' AND status = 'held' AND delegate_id IN (SELECT d.id FROM course_delegates d WHERE d.course_slug = ? AND d.course_date = ? AND ${LIVE})`).bind(slug, date),
];
const daysUntil = (today, date) => Math.round((Date.parse(date) - Date.parse(today)) / 864e5);
export const datePath = (slug, date) => `/admin/joining/?date=${encodeURIComponent(`${slug}@${date}`)}`;
const alertStmt = (env, key, reason, c, data) => queueStmt(env, { key, kind: 'joining_alert', to: BOOKINGS, toName: 'Wavelength', data: { reason, course: c.title, when: longDate(c.date), path: datePath(c.slug, c.date), ...data } });

// The date is not ready. waiting: delegates inside the 14 days who should have had it. At most one email a day for a
// date with someone waiting, and about one a week for a date with nobody waiting yet.
export function notReadyAlert(env, c, gate, waiting, today) {
  const left = daysUntil(today, c.date);
  const key = `joining_ready:${c.slug}:${c.date}:${waiting && left <= SEND_DAYS ? today : `w${Math.ceil(left / 7)}`}`;
  return { key, stmt: alertStmt(env, key, 'ready', c, { state: gate.state, problems: gate.problems, waiting, days: left, due: left <= SEND_DAYS }) };
}

// Twice an hour, inside courseMailSweep: queue what is due and tell the owner what is stuck. Returns statements to run
// and alert keys to send, so the whole step costs two database calls on a quiet day.
export async function joiningSweep(env, now, maxTries) {
  if (!(await joiningReady(env))) return;
  const l = londonNow(now), horizon = addDays(l.day, ALERT_DAYS);
  if (l.minutes < 7 * 60) return; // nobody is emailed in the night; a booking made then is answered at once (joiningNow)
  const [rows, people, stuck] = (await env.DB.batch([
    fromStmt(env, l.day),
    env.DB.prepare(`SELECT d.course_slug, d.course_date, MAX(d.course_title) AS title, COUNT(*) AS n, SUM(CASE WHEN m.id IS NULL OR m.status = 'held' THEN 1 ELSE 0 END) AS waiting FROM course_delegates d LEFT JOIN course_mail m ON m.delegate_id = d.id AND m.kind = 'joining' WHERE d.course_date BETWEEN ? AND ? AND ${LIVE} GROUP BY d.course_slug, d.course_date`).bind(l.day, horizon),
    // Finally failed: no answer from the provider, out of tries, or still failing two days before the course.
    env.DB.prepare(`SELECT d.course_slug, d.course_date, d.name, d.email, m.status FROM course_mail m JOIN course_delegates d ON d.id = m.delegate_id WHERE m.kind = 'joining' AND d.course_date >= ? AND ${LIVE} AND (m.status = 'unknown' OR (m.status = 'failed' AND (m.tries >= ? OR d.course_date <= ?))) ORDER BY d.course_date, d.id`).bind(l.day, maxTries, addDays(l.day, 2)),
  ])).map((x) => x.results || []);
  const dates = new Map();
  const add = (slug, date, title) => { const k = `${slug}@${date}`; if (!dates.has(k)) dates.set(k, { slug, date, title, n: 0, waiting: 0 }); return dates.get(k); };
  for (const c of SITE.courses || []) if (c.status !== 'hidden') for (const d of c.dates || []) if (d.date >= l.day && d.date <= horizon) add(c.slug, d.date, c.title);
  for (const p of people) Object.assign(add(p.course_slug, p.course_date, p.title), { n: p.n, waiting: p.waiting });
  const stmts = [], keys = [];
  for (const c of dates.values()) {
    const r = rows.find((x) => x.course_slug === c.slug && x.course_date === c.date) || null;
    if (started(r || { course_date: c.date }, now)) continue;
    const gate = await gateOf(r);
    const failed = stuck.filter((x) => x.course_slug === c.slug && x.course_date === c.date);
    if (failed.length) {
      const key = `joining_failed:${c.slug}:${c.date}:${l.day}`;
      keys.push(key); stmts.push(alertStmt(env, key, 'failed', c, { people: failed.map((x) => ({ name: x.name || x.email, unknown: x.status === 'unknown' })) }));
    }
    if (gate.ready) { if (c.waiting && l.day >= sendsFrom(c.date) && l.minutes >= 8 * 60) stmts.push(...queueStmts(env, c.slug, c.date)); } else {
      const a = notReadyAlert(env, c, gate, c.waiting, l.day);
      keys.push(a.key); stmts.push(a.stmt);
    }
  }
  if (stmts.length) await env.DB.batch(stmts);
  if (keys.length) await deliverNotice(env, keys);
}

// Straight after a paid booking inside the 14 days (worker/bookings.js): queue this delegate's instructions and return
// the course_mail id to send, or tell the owner that the date is not ready. Null when there is nothing to send now.
export async function joiningNow(env, session, now = Date.now()) {
  if (!(await joiningReady(env))) return null;
  const d = await env.DB.prepare(`SELECT d.* FROM course_delegates d WHERE d.stripe_session = ? AND d.course_date != '' AND ${LIVE}`).bind(session).first();
  const today = londonNow(now).day;
  if (!d || today < sendsFrom(d.course_date)) return null;
  const r = await oneStmt(env, d.course_slug, d.course_date).first();
  if (started(r || d, now)) return null;
  const gate = await gateOf(r);
  if (!gate.ready) {
    const a = notReadyAlert(env, { slug: d.course_slug, date: d.course_date, title: d.course_title }, gate, 1, today);
    await a.stmt.run();
    await deliverNotice(env, [a.key]);
    return null;
  }
  await env.DB.prepare("INSERT OR IGNORE INTO course_mail (delegate_id, kind) VALUES (?, 'joining')").bind(d.id).run();
  return env.DB.prepare("SELECT id FROM course_mail WHERE delegate_id = ? AND kind = 'joining' AND status = 'queued'").bind(d.id).first('id');
}
