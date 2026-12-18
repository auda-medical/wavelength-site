// Volunteer scanning models on a course date (migration 0023, worker/course-volunteers.js): choosing a date at
// /volunteer/, the receipt and the owner's alert, confirming against the places set (6 unless changed; reserve list), the confirmation,
// the course brief, the volunteer's own feedback form after the course with an alert for any concern, the Google
// review offered to everyone, and the Certificate of Attendance (Volunteer) with no CPD hours.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeEnv, ORIGIN } from './helpers/env.mjs';
import worker from '../worker/index.js';
import { hashPassword } from '../worker/app-util.js';
import { MONITOR_CRON } from '../worker/cron.js';
import { courseMailSweep, comingHtml, feedbackPath } from '../worker/course-delegates.js';
import { volunteerSweep, volunteerFeedbackPath, volunteerFeedbackRoute, volunteerAdminPost, courseVolunteersHtml, readVolunteerFeedback, composeVolunteer, courseKey, arrival, shortfall, firstName, DEFAULT_PLACES, CERT_TITLE } from '../worker/course-volunteers.js';
import { TERMS_VERSION, TERMS_URL } from '../worker/volunteer-consent.js';
import TERMS from '../worker/volunteer-terms.json';
import { render } from '../worker/notify.js';
import SITE from '../worker/site-data.json'; // the Worker's own copy (test/helpers/loader.mjs)

globalThis.HTMLRewriter = class {
  constructor() { this.hs = []; }
  on(sel, h) { this.hs.push([sel, h]); return this; }
  transform(res) {
    const hs = this.hs;
    const body = new ReadableStream({ async start(c) {
      let out = await res.text();
      for (const [sel, h] of hs) { let inner = null; h.element({ setInnerContent: (x) => { inner = x; } }); if (inner != null) out = out.replace(`<div id="${sel.slice(1)}"></div>`, () => `<div id="${sel.slice(1)}">${inner}</div>`); }
      c.enqueue(new TextEncoder().encode(out)); c.close();
    } });
    return new Response(body, { headers: res.headers });
  }
};

const C = { slug: 'vol-test-course', title: 'Volunteer Test Course', status: 'open', price: 375, registration: '08:30', end: '17:00', volunteerArrival: { ideal: '09:00', latest: '10:15' }, cpdHours: 6, sessions: ['eFAST'], dates: [{ date: '2030-03-04', venue: 'Test Hospital', city: 'Kent', address: 'Test Road, Kent', capacity: 12, price: 375, stripeLink: 'x' }, { date: '2030-04-01', venue: 'Other Hospital', city: 'Kent', address: 'Other Road, Kent', capacity: 12, price: 375, stripeLink: 'x' }] };
SITE.courses.push(C);
const DAY = Date.parse('2030-03-04T00:00:00Z'), HOUR = 36e5, KEY = `${C.slug}@2030-03-04`, KEY2 = `${C.slug}@2030-04-01`;
const VOL_PW = 'Volunteer pw 12345', ADMIN_PW = 'Admin password 12345';

// A test environment whose emails land in `out` (volunteers) and `owner` (bookings@).
async function setup({ status = () => 200, skip = [] } = {}) {
  const out = [], owner = [];
  globalThis.fetch = async (url, init) => { const b = JSON.parse(init.body); const s = status(b); if (s === 0) throw new Error('timeout'); if (s === 200) (b.to[0].email_address.address === 'bookings@thewavelength.co.uk' ? owner : out).push(b); return new Response('{}', { status: s }); };
  const shell = '<div id="cert-title"></div><div id="feedback-root"></div><div id="cert-root"></div><div id="admin-root"></div>';
  const env = makeEnv({ ZEPTOMAIL_TOKEN: 'test', ASSETS: { fetch: async () => new Response(shell, { headers: { 'Content-Type': 'text/html' } }) } }, { skipMigrations: skip });
  for (const [k, v] of [['volunteer_username', 'volunteer'], ['admin_username', 'wavelength'], ['volunteer_hash', await hashPassword(VOL_PW)], ['admin_hash', await hashPassword(ADMIN_PW)], ['session_secret', 'test-secret']]) await env.DB.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').bind(k, v).run();
  const jobs = [];
  const t = { env, out, owner, c: { waitUntil: (p) => jobs.push(p) }, settle: async () => { while (jobs.length) await jobs.shift(); } };
  t.go = async (path, { cookie = '', form: f, headers = {} } = {}) => {
    let body;
    if (f) { body = new FormData(); for (const [k, v] of Object.entries(f)) for (const x of [].concat(v)) body.append(k, x); }
    const r = await worker.fetch(new Request(ORIGIN + path, { method: f ? 'POST' : 'GET', headers: { ...(cookie ? { Cookie: cookie } : {}), ...headers }, body }), env, t.c);
    await t.settle();
    return r;
  };
  t.login = async (at, username, password) => (await t.go(at, { form: { username, password } })).headers.get('Set-Cookie').split(';')[0];
  return t;
}
const SIGNUP = { first_name: 'Vera', last_name: 'Volunteer', email: 'Vera@Example.com', phone: '07700 900111', notes: 'Can stay late', confirm_age: 'yes', confirm_scan: 'yes', confirm_findings: 'yes', confirm_terms: TERMS.version, confirm_privacy: 'yes' };
const signUp = async (t, extra = {}) => {
  const cookie = await t.login('/volunteer/login/', 'volunteer', VOL_PW);
  return t.go('/volunteer/', { cookie, form: { ...SIGNUP, ...extra } });
};
const one = (env, q, ...a) => env.DB.prepare(q).bind(...a).first();
const form = (o) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.append(k, v); return f; };
const act = (t, o, now) => volunteerAdminPost(t.env, form(o), now);
const GOOD = { cert_name: 'Vera Volunteer', attended: 'yes', overall: '5', explained: '5', dignity: '5', consent: '5', comfort: '4', chaperone: 'offered', concerns: 'no', concerns_text: '', again: 'yes', comments: 'Lovely team' };
const visit = async (t, path, now, data, headers = {}) => { const r = await volunteerFeedbackRoute(new Request(ORIGIN + path, data ? { method: 'POST', body: form(data), headers } : {}), t.env, t.c, now); await t.settle(); return r; };
// Signs up for the first date and is confirmed by the team; returns the volunteer's id.
async function confirmed(t, extra = {}) {
  await signUp(t, { dates: KEY, ...extra });
  const v = await one(t.env, 'SELECT id FROM course_volunteers ORDER BY id DESC LIMIT 1');
  await act(t, { action: 'vol_status', id: String(v.id), status: 'confirmed' }, DAY - 10 * 24 * HOUR);
  t.out.length = 0; t.owner.length = 0;
  return v.id;
}

test('choosing a course date saves a request, emails the volunteer a receipt and alerts the owner', async () => {
  const t = await setup();
  const r = await signUp(t, { dates: [KEY, KEY2, 'Any date: contact me when dates are set'] });
  assert.equal(r.headers.get('Location'), '/volunteer/thanks/');
  const s = await one(t.env, 'SELECT * FROM volunteers');
  assert.equal(s.dates, 'Volunteer Test Course, Monday 4 March 2030; Volunteer Test Course, Monday 1 April 2030; Any date: contact me when dates are set');
  const rows = (await t.env.DB.prepare('SELECT * FROM course_volunteers ORDER BY id').all()).results;
  assert.deepEqual(rows.map((x) => [x.course_date, x.status, x.signup_id, x.name, x.email, x.venue]), [['2030-03-04', 'requested', s.id, 'Vera Volunteer', 'vera@example.com', 'Test Hospital'], ['2030-04-01', 'requested', s.id, 'Vera Volunteer', 'vera@example.com', 'Other Hospital']]);
  assert.equal(rows[0].role, '', 'role, organisation and year are no longer asked');
  assert.equal(t.out.length, 1, 'one receipt for the whole sign-up');
  const m = t.out[0];
  assert.equal(m.to[0].email_address.address, 'vera@example.com');
  assert.equal(m.subject, 'We have your volunteer request');
  assert.doesNotMatch(m.htmlbody + m.textbody, /Dear Vera Volunteer/);
  assert.match(m.textbody, /^Dear Vera,\n/);
  assert.match(m.htmlbody, /<span style="color:#7FC4CC;">Questions<\/span>/);
  assert.doesNotMatch(m.htmlbody, /Bookings and invoices/);
  for (const x of [/Dear Vera,/, /Monday 4 March 2030, Test Hospital/, /Monday 1 April 2030, Other Hospital/, /not confirmed yet/, /you volunteered for a Wavelength course/]) assert.match(m.htmlbody, x);
  assert.doesNotMatch(m.htmlbody, /because you booked/);
  assert.equal(t.owner.length, 1);
  const a = t.owner[0];
  assert.match(a.subject, /^Volunteer waiting for you: Vera Volunteer for Volunteer Test Course, Monday 4 March 2030/);
  for (const x of [/waiting for you to accept, 0 of 6 places confirmed/, /Please read their note, then press Accept or Decline/, /Any date/, /07700 900111/, /Can stay late/, /\/admin\/volunteers\//]) assert.match(a.htmlbody, x);
});

test('a sign-up without a note is confirmed at once, with one email that carries the terms in full', async () => {
  const t = await setup();
  await signUp(t, { dates: [KEY, KEY2], notes: '', needs: 'Vegan' });
  const rows = (await t.env.DB.prepare('SELECT status, decided_at FROM course_volunteers ORDER BY id').all()).results;
  assert.deepEqual(rows.map((x) => [x.status, !!x.decided_at]), [['confirmed', true], ['confirmed', true]]);
  assert.deepEqual(t.out.map((m) => m.subject), ['Your volunteer place is confirmed: Volunteer Test Course, 4 March', 'Your volunteer place is confirmed: Volunteer Test Course, 1 April'], 'a confirmation for each date and no receipt');
  for (const x of [/Test Road, Kent/, /Vegan/, /They are at the end of this email in full/, /Volunteer terms, version/]) assert.match(t.out[0].htmlbody, x);
  assert.ok(t.out[0].textbody.includes(TERMS.clauses[0][1]));
  const a = t.owner[0];
  assert.match(a.subject, /^Volunteer confirmed: Vera Volunteer/);
  for (const x of [/confirmed automatically, 1 of 6 places confirmed/, /You do not need to do anything/, /Vegan/]) assert.match(a.htmlbody, x);
  // Signing up again changes nothing and sends nothing.
  t.out.length = 0;
  await signUp(t, { dates: KEY, notes: 'Please read this' });
  assert.equal(t.out.length, 0);
  assert.equal((await one(t.env, 'SELECT status FROM course_volunteers WHERE id = 1')).status, 'confirmed');
  assert.match(t.owner.at(-1).htmlbody, /already on this date \(confirmed\)/);
  assert.doesNotMatch(t.owner.at(-1).htmlbody, /do not need to do anything/, 'their new note is for the owner to read');
});

test('once the places are filled, sign-ups join the reserve list by themselves, and one click accepts them', async () => {
  const t = await setup();
  await act(t, { action: 'vol_places', course: KEY, places: '2' });
  for (const n of ['a', 'b', 'c']) await signUp(t, { dates: KEY, notes: '', email: `${n}@example.com` });
  const status = async () => (await t.env.DB.prepare('SELECT status FROM course_volunteers ORDER BY id').all()).results.map((x) => x.status);
  assert.deepEqual(await status(), ['confirmed', 'confirmed', 'reserve']);
  assert.match(t.out[2].subject, /^You are on the volunteer reserve list/);
  assert.match(t.out[2].htmlbody, /Volunteer terms, version/);
  assert.match(t.owner[2].htmlbody, /on the reserve list, because the places are filled, 2 of 2 places confirmed/);
  // Both at the same moment for the last place: only one gets it.
  await act(t, { action: 'vol_places', course: KEY, places: '3' });
  await Promise.all(['d', 'e'].map((n) => signUp(t, { dates: KEY, notes: '', email: `${n}@example.com` })));
  assert.equal((await status()).filter((x) => x === 'confirmed').length, 3);
  const html = await courseVolunteersHtml(t.env, DAY - 10 * 24 * HOUR);
  assert.match(html, /aria-label="Accept: Vera Volunteer">Accept</);
  assert.match(await act(t, { action: 'vol_status', id: '3', status: 'confirmed' }, DAY - 10 * 24 * HOUR), /more than its 3 places\. Saved\. Confirmation email sent/);
});

test('a note, or signing up on the day, waits for the team; a mixed sign-up never tells a confirmed date it is not confirmed', async () => {
  const t = await setup();
  await signUp(t, { dates: KEY, notes: 'Please do not scan my chest' });
  assert.equal((await one(t.env, 'SELECT status FROM course_volunteers')).status, 'requested');
  assert.equal(t.out.length, 1);
  assert.match(t.out[0].htmlbody, /reads what you told us first/);
  const { recordSignup } = await import('../worker/course-volunteers.js');
  const k = (x) => courseKey(x, DAY + 7 * HOUR);
  const d = { first: 'Day', last: 'Of', email: 'day@example.com', phone: '07700 900222', notes: '', needs: '', other: '', status: '', year: '', org: '' };
  const out = await recordSignup(t.env, 99, d, [k(KEY), k(KEY2)], DAY + 7 * HOUR);
  const rows = (await t.env.DB.prepare('SELECT status FROM course_volunteers WHERE signup_id = 99 ORDER BY id').all()).results;
  assert.deepEqual(rows.map((x) => x.status), ['requested', 'confirmed']);
  const { deliverVolunteer } = await import('../worker/course-volunteers.js');
  t.out.length = 0;
  for (const id of out.mail) await deliverVolunteer(t.env, id, DAY + 7 * HOUR);
  const receipt = t.out.find((m) => /We have your volunteer request/.test(m.subject));
  assert.match(receipt.textbody, /4 March 2030/);
  assert.doesNotMatch(receipt.textbody, /1 April 2030/);
});

test('someone who chose no date is accepted for one from the list', async () => {
  const t = await setup();
  await signUp(t, { dates: 'Any date: contact me when dates are set', notes: '' });
  assert.match(t.owner[0].htmlbody, /choose it beside their name/);
  const cookie = await t.login('/admin/login/', 'wavelength', ADMIN_PW);
  let html = await (await t.go('/admin/volunteers/', { cookie })).text();
  assert.match(html, /<h4>Any date<\/h4>/);
  assert.match(html, /Volunteer Test Course, 4 March 2030<\/option>/);
  assert.doesNotMatch(html, /contacted/i);
  const r = await t.go('/admin/volunteers/', { cookie, form: { action: 'vol_accept', id: '1', course: KEY } });
  assert.match(decodeURIComponent(r.headers.get('Location')), /Confirmation email sent/);
  assert.match(t.out[0].subject, /^Your volunteer place is confirmed/);
  assert.match(t.out[0].htmlbody, /Volunteer terms, version/);
  html = await (await t.go('/admin/volunteers/', { cookie })).text();
  assert.doesNotMatch(html, /<h4>Any date<\/h4>/);
  assert.match(await act(t, { action: 'vol_accept', id: '1', course: KEY }), /already a volunteer/);
  assert.match(await act(t, { action: 'vol_accept', id: '1', course: `${C.slug}@2020-03-04` }), /has not passed/);
  assert.match(await act(t, { action: 'vol_accept', id: '77', course: KEY }), /Choose a course date/);
});

test('a date not on the website, a past date, "any date" alone and a repeat sign-up', async () => {
  const t = await setup();
  await signUp(t, { dates: [`${C.slug}@2030-05-05`, `${C.slug}@2020-03-04`, 'Any date: contact me when dates are set'] });
  assert.equal((await one(t.env, 'SELECT COUNT(*) AS n FROM course_volunteers')).n, 0);
  assert.equal((await one(t.env, 'SELECT dates FROM volunteers')).dates, 'Any date: contact me when dates are set');
  assert.equal(t.out.length, 0, 'no receipt without a course date: the thanks page says what happens');
  assert.match(t.owner[0].htmlbody, /did not choose a course date/);
  assert.equal(courseKey(`${C.slug}@2030-03-04`, Date.parse('2030-03-05T12:00:00Z')), null, 'the day after, the date has passed');
  // A label from a form cached before this release is kept as text.
  await signUp(t, { dates: 'Volunteer Test Course, Monday 4 March 2030, Kent' });
  assert.equal((await one(t.env, 'SELECT dates FROM volunteers ORDER BY id DESC')).dates, 'Volunteer Test Course, Monday 4 March 2030, Kent');
  // The same email on the same date: no second request and no second receipt; the owner is told.
  await signUp(t, { dates: KEY });
  t.out.length = 0;
  await signUp(t, { dates: KEY, email: 'VERA@example.com' });
  assert.equal((await one(t.env, 'SELECT COUNT(*) AS n FROM course_volunteers')).n, 1);
  assert.equal(t.out.length, 0);
  assert.match(t.owner.at(-1).htmlbody, /already on this date \(requested\)/);
  // Missing confirmations still refuse the sign-up, as before.
  const r = await signUp(t, { dates: KEY, confirm_scan: '' });
  assert.equal(r.headers.get('Location'), '/volunteer/?error=1');
});

test('confirming emails the date, arrival times, venue and what to wear; fewer than the places is flagged, more is allowed; the reserve list', async () => {
  const t = await setup();
  for (const n of ['a', 'b', 'c']) await signUp(t, { dates: KEY, email: `${n}@example.com`, first_name: n.toUpperCase() });
  t.out.length = 0;
  const now = DAY - 10 * 24 * HOUR;
  assert.match(await act(t, { action: 'vol_places', course: KEY, places: '1' }, now), /Places set to 1/);
  assert.match(await act(t, { action: 'vol_places', course: KEY, places: '-1' }, now), /from 0 to 40/);
  assert.match(await act(t, { action: 'vol_status', id: '1', status: 'confirmed' }, now), /Confirmation email sent/);
  const m = t.out[0];
  assert.equal(m.subject, 'Your volunteer place is confirmed: Volunteer Test Course, 4 March');
  for (const x of [/Monday 4 March 2030/, /Please arrive before 09:00 if you can, to get the most from the day, and no later than 10:15, when the scanning starts\. We finish at 17:00\./, /Test Hospital/, /Test Road, Kent/, /two-piece outfit/, /chaperone is available/, /Certificate of Attendance \(Volunteer\)/, /reserve list/]) assert.match(m.htmlbody, x);
  assert.equal(m.from.address, 'bookings@thewavelength.co.uk');
  assert.match(m.textbody, /no later than 10:15, when the scanning starts/);
  assert.doesNotMatch(m.htmlbody + m.textbody, /arrive by 08:30/);
  assert.match(await act(t, { action: 'vol_status', id: '2', status: 'reserve' }, now), /Reserve list email sent/);
  assert.match(t.out[1].subject, /^You are on the volunteer reserve list: Volunteer Test Course, 4 March/);
  assert.match(t.out[1].htmlbody, /do not come on the day unless we have confirmed/);
  assert.match(await act(t, { action: 'vol_status', id: '3', status: 'declined' }, now), /No email was sent/);
  assert.equal(t.out.length, 2);
  // The confirmed volunteer drops out: the reserve can be confirmed, and is emailed.
  await act(t, { action: 'vol_status', id: '1', status: 'cancelled' }, now);
  assert.match(await courseVolunteersHtml(t.env, now), /Only 0 of 1 volunteers confirmed: 1 more needed\.<\/b> Accept someone below/);
  assert.match(await act(t, { action: 'vol_status', id: '2', status: 'confirmed' }, now), /Confirmation email sent/);
  assert.equal(t.out.length, 3);
  // Saving the same status again sends nothing; Send again repeats the confirmation.
  assert.match(await act(t, { action: 'vol_status', id: '2', status: 'confirmed' }, now), /Nothing changed/);
  assert.match(await act(t, { action: 'vol_send', id: '2', kind: 'confirm' }, now), /Confirmation email sent/);
  assert.equal(t.out.length, 4);
  assert.match(await act(t, { action: 'vol_send', id: '3', kind: 'confirm' }, now), /Only confirmed volunteers/);
  // The owner may confirm more than the places (owner, 17 Dec): it is saved and emailed, with a note.
  assert.match(await act(t, { action: 'vol_status', id: '3', status: 'confirmed' }, now), /^This date now has 2 confirmed, more than its 1 places\. Saved\. Confirmation email sent/);
  assert.equal(t.out.length, 5);
  const [first, second] = (await courseVolunteersHtml(t.env, now)).split('Monday 1 April 2030');
  assert.match(first, /2 of 1 places confirmed, 1 volunteer more than the places set/);
  assert.doesNotMatch(first, /more needed/);
  assert.match(second, /Only 0 of 6 volunteers confirmed: 6 more needed\.<\/b> Share the \/volunteer\/ link/, 'a date nobody chose is flagged too');
  assert.equal(DEFAULT_PLACES, 6);
  assert.equal(shortfall(3, 6), 'Only 3 of 6 volunteers confirmed: 3 more needed.');
  assert.equal(shortfall(6, 6), null);
  assert.equal(arrival({ start: '08:30', end: '17:00' }), 'Please arrive by 08:30. We finish at 17:00.', 'a course without volunteer times uses registration');
});

test('the admin page lists each date with its places, volunteers and emails, escaped', async () => {
  const t = await setup();
  await signUp(t, { dates: KEY, first_name: '<b>Bold</b>', notes: '<script>x</script>' });
  const cookie = await t.login('/admin/login/', 'wavelength', ADMIN_PW);
  const html = await (await t.go('/admin/volunteers/', { cookie })).text();
  for (const x of [/Course volunteers/, /<h4>Volunteer Test Course<\/h4><p class="vd-when">Monday 4 March 2030/, /0 of 6 places confirmed/, /Only 0 of 6 volunteers confirmed: 6 more needed\./, /1 waiting for you/, /&lt;b&gt;Bold&lt;\/b&gt; Volunteer/, /Add a volunteer by hand/, /All sign-ups/, /Receipt: sent/]) assert.match(html, x);
  assert.doesNotMatch(html, /<script>x/);
  assert.doesNotMatch(html, /<b>Bold/);
  // The console's own form posts reach the same actions (shared admin login).
  const r = await t.go('/admin/volunteers/', { cookie, form: { action: 'vol_status', id: '1', status: 'confirmed' } });
  assert.match(decodeURIComponent(r.headers.get('Location')), /Confirmation email sent/);
  assert.match(await (await t.go(r.headers.get('Location'), { cookie })).text(), /Confirmation email sent/);
  // Deleting the sign-up removes its course request too.
  await t.go('/admin/volunteers/', { cookie, form: { action: 'delete', id: '1' } });
  assert.equal((await one(t.env, 'SELECT COUNT(*) AS n FROM course_volunteers')).n, 0);
});

test('dietary and access requirements and notes: kept apart, shown to the owner, repeated to the volunteer, deleted 31 days after', async () => {
  const t = await setup();
  await t.env.DB.prepare("INSERT INTO course_delegates (course_slug, course_date, course_title, venue, name, email, source) VALUES (?, '2030-03-04', 'Volunteer Test Course', 'Test Hospital', 'Dr Delegate', 'd@example.com', 'manual')").bind(C.slug).run();
  await signUp(t, { dates: KEY, needs: 'Vegetarian, nut <allergy>', notes: 'I would like a chaperone' });
  // The owner's alert says both.
  assert.match(t.owner[0].htmlbody, /Dietary or access requirements: Vegetarian, nut &lt;allergy&gt;/);
  assert.match(t.owner[0].htmlbody, /To know in advance: I would like a chaperone/);
  // Needs are not in the sign-ups table (or its spreadsheet): only in course_volunteer_details.
  assert.doesNotMatch(JSON.stringify(await one(t.env, 'SELECT * FROM volunteers')), /Vegetarian/);
  assert.equal((await one(t.env, 'SELECT needs FROM course_volunteer_details WHERE volunteer_id = 1')).needs, 'Vegetarian, nut <allergy>');
  assert.equal((await one(t.env, 'SELECT notes FROM course_volunteers WHERE id = 1')).notes, 'I would like a chaperone');
  // The confirmation repeats them.
  await act(t, { action: 'vol_status', id: '1', status: 'confirmed' }, DAY - 10 * 24 * HOUR);
  const m = t.out.find((x) => /is confirmed/.test(x.subject));
  assert.match(m.htmlbody, /You told us about your dietary or access requirements: <b style="color:#0F1E33;">Vegetarian, nut &lt;allergy&gt;<\/b>\. If anything has changed, reply to this email\./);
  assert.match(m.textbody, /You told us about your dietary or access requirements: Vegetarian, nut <allergy>\. If anything has changed/);
  // The brief and the Courses page count them with the delegates.
  await courseMailSweep(t.env, DAY - 7 * 24 * HOUR + 9 * HOUR);
  const brief = t.owner.find((x) => /delegate coming/.test(x.subject));
  assert.match(brief.htmlbody, /Dietary, access and other notes:/);
  assert.match(brief.htmlbody, /Vera Volunteer \(volunteer\): Vegetarian, nut &lt;allergy&gt;/);
  assert.match(brief.htmlbody, /Vera Volunteer, volunteer, 07700 900111\. To know in advance: I would like a chaperone/);
  const coming = await comingHtml(t.env, DAY - 10 * 24 * HOUR);
  assert.match(coming, /1 delegate coming, and 1 scanning volunteer\./);
  assert.match(coming, /<li><b>Vera Volunteer \(volunteer\):<\/b> Vegetarian, nut &lt;allergy&gt;<\/li>/);
  assert.match(coming, /\(07700 900111\): to know in advance, I would like a chaperone/);
  // The admin page shows and edits them (escaped).
  let html = await courseVolunteersHtml(t.env, DAY - 10 * 24 * HOUR);
  assert.match(html, /name="needs" maxlength="500" value="Vegetarian, nut &lt;allergy&gt;"/);
  assert.match(html, />I would like a chaperone<\/textarea>/);
  assert.equal(await act(t, { action: 'vol_update', id: '1', needs: 'Vegan', notes: 'Can stay late' }), 'Saved.');
  assert.equal((await one(t.env, 'SELECT needs FROM course_volunteer_details WHERE volunteer_id = 1')).needs, 'Vegan');
  assert.equal((await one(t.env, 'SELECT notes FROM course_volunteers WHERE id = 1')).notes, 'Can stay late');
  // Added by hand, with both.
  assert.match(await act(t, { action: 'vol_add', course: KEY, name: 'Hand Added', email: 'hand@example.com', needs: 'Halal', notes: 'Arrives by train', status: 'confirmed', notify: 'no' }, DAY - 10 * 24 * HOUR), /^Volunteer added/);
  const h = await one(t.env, "SELECT v.notes, x.needs FROM course_volunteers v JOIN course_volunteer_details x ON x.volunteer_id = v.id WHERE v.email = 'hand@example.com'");
  assert.deepEqual([h.notes, h.needs], ['Arrives by train', 'Halal']);
  // Cleared by the team: the row goes.
  await act(t, { action: 'vol_update', id: '2', needs: '', notes: '' });
  assert.equal((await one(t.env, 'SELECT COUNT(*) AS n FROM course_volunteer_details WHERE volunteer_id = 2')).n, 0);
  // Deleted 31 days after the course, as delegates' are; the notes stay with the request.
  await volunteerSweep(t.env, DAY + 30 * 24 * HOUR + 12 * HOUR);
  assert.equal((await one(t.env, 'SELECT COUNT(*) AS n FROM course_volunteer_details')).n, 1, 'still there 30 days after');
  await volunteerSweep(t.env, DAY + 31 * 24 * HOUR + 12 * HOUR);
  assert.equal((await one(t.env, 'SELECT COUNT(*) AS n FROM course_volunteer_details')).n, 0, 'gone 31 days after');
  assert.equal((await one(t.env, 'SELECT notes FROM course_volunteers WHERE id = 1')).notes, 'Can stay late');
});

test('a confirmation without needs asks for them; deleting a sign-up deletes its needs', async () => {
  const t = await setup();
  await signUp(t, { dates: KEY });
  await act(t, { action: 'vol_status', id: '1', status: 'confirmed' }, DAY - 10 * 24 * HOUR);
  assert.match(t.out.at(-1).htmlbody, /Lunch and refreshments are provided\. If you have any dietary or access requirements, just reply to this email\./);
  await signUp(t, { dates: KEY2, email: 'two@example.com', needs: 'Coeliac' });
  assert.equal((await one(t.env, 'SELECT COUNT(*) AS n FROM course_volunteer_details')).n, 1);
  const cookie = await t.login('/admin/login/', 'wavelength', ADMIN_PW);
  await t.go('/admin/volunteers/', { cookie, form: { action: 'delete', id: '2' } });
  assert.equal((await one(t.env, 'SELECT COUNT(*) AS n FROM course_volunteer_details')).n, 0);
});

test('a volunteer added by hand after the course still gets the feedback link and a certificate', async () => {
  const t = await setup();
  const after = DAY + 20 * HOUR;
  assert.match(await act(t, { action: 'vol_add', course: KEY, name: 'Late Larry', email: 'larry@example.com', status: 'confirmed', notify: 'yes' }, after), /course has finished, so no confirmation email/);
  assert.match(await act(t, { action: 'vol_add', course: KEY, name: 'Late Larry', email: 'LARRY@example.com', status: 'confirmed' }, after), /already a volunteer on this date/);
  assert.equal(t.out.length, 0);
  await volunteerSweep(t.env, after);
  assert.equal(t.out.length, 1);
  assert.match(t.out[0].subject, /^How was your day as a volunteer\? Volunteer Test Course/);
  assert.ok(t.out[0].textbody.includes(ORIGIN + (await volunteerFeedbackPath(t.env, 1))));
});

test('the course brief and the Courses page list the confirmed volunteers', async () => {
  const t = await setup();
  await t.env.DB.prepare("INSERT INTO course_delegates (course_slug, course_date, course_title, venue, name, email, source) VALUES (?, '2030-03-04', 'Volunteer Test Course', 'Test Hospital', 'Dr Delegate', 'd@example.com', 'manual')").bind(C.slug).run();
  await confirmed(t);
  await courseMailSweep(t.env, DAY - 7 * 24 * HOUR + 9 * HOUR);
  const brief = t.owner.find((m) => /delegate coming/.test(m.subject));
  assert.ok(brief, 'the 7-day brief went');
  for (const x of [/1 scanning volunteer is confirmed/, /Only 1 of 6 volunteers confirmed: 5 more needed\. Confirm more on the Volunteers page\./, /Scanning volunteers:/, /Vera Volunteer, volunteer, 07700 900111/]) assert.match(brief.htmlbody, x);
  assert.match(brief.subject, /\(more volunteers needed\)$/);
  const coming = await comingHtml(t.env, DAY - 10 * 24 * HOUR);
  assert.match(coming, /Only 1 of 6 volunteers confirmed: 5 more needed\./);
  assert.match(coming, /Volunteers confirmed:<\/b> Vera Volunteer \(07700 900111\)/);
  // With the places met, no warning: the 3-day brief after the places are set to 1.
  await act(t, { action: 'vol_places', course: KEY, places: '1' }, DAY - 5 * 24 * HOUR);
  await courseMailSweep(t.env, DAY - 3 * 24 * HOUR + 9 * HOUR);
  const three = t.owner.filter((m) => /delegate coming/.test(m.subject))[1];
  assert.ok(three, 'the 3-day brief went');
  assert.doesNotMatch(three.subject + three.htmlbody, /more needed|more volunteers needed/);
  assert.doesNotMatch(await comingHtml(t.env, DAY - 2 * 24 * HOUR), /more needed/);
  assert.match(render('course_brief', { course: 'X', when: 'Y', people: [{ name: 'A' }] }).text, /No scanning volunteers are confirmed yet/);
});

test('the feedback link goes to confirmed volunteers at the finish time, with one reminder; never to absentees', async () => {
  const t = await setup();
  const id = await confirmed(t);
  await signUp(t, { dates: KEY, email: 'absent@example.com' });
  await act(t, { action: 'vol_status', id: '2', status: 'confirmed' }, DAY - HOUR);
  await act(t, { action: 'vol_status', id: '2', status: 'absent' }, DAY + 10 * HOUR);
  t.out.length = 0;
  await volunteerSweep(t.env, DAY + 16.9 * HOUR);
  assert.equal(t.out.length, 0, 'the course has not finished');
  await volunteerSweep(t.env, DAY + 17.5 * HOUR); // once: sent_at is the real clock, so a second sweep would see the reminder as due
  assert.equal(t.out.length, 1);
  assert.equal(t.out[0].to[0].email_address.address, 'vera@example.com');
  await t.env.DB.prepare("UPDATE course_volunteer_mail SET sent_at = '2030-03-04 17:30:00' WHERE kind = 'feedback'").run();
  await volunteerSweep(t.env, DAY + 3 * 24 * HOUR);
  assert.equal(t.out.length, 1, 'not yet three days');
  await volunteerSweep(t.env, DAY + 3 * 24 * HOUR + 18 * HOUR);
  await volunteerSweep(t.env, DAY + 6 * 24 * HOUR);
  assert.equal(t.out.length, 2);
  assert.match(t.out[1].subject, /certificate is waiting/);
  const r = await visit(t, await volunteerFeedbackPath(t.env, 2), DAY + 18 * HOUR, GOOD);
  assert.equal(r.status, 403, 'absent: no form, no certificate');
  assert.ok(id);
});

test('the Worker cron (minutes 24 and 54) sends volunteer emails after the delegates\' sweep', async () => {
  let code = 500;
  const t = await setup({ status: () => code });
  await signUp(t, { dates: KEY });
  assert.equal(t.out.length, 0);
  code = 200;
  const jobs = [];
  await worker.scheduled({ cron: MONITOR_CRON, scheduledTime: Date.UTC(2030, 2, 4, 10, 24) }, t.env, { waitUntil: (p) => jobs.push(p) });
  await Promise.all(jobs);
  assert.equal(t.out.length, 1);
  assert.equal(t.out[0].subject, 'We have your volunteer request');
});

test('the form opens only with the volunteer\'s own link, and only from the course day', async () => {
  const t = await setup();
  await confirmed(t);
  const path = await volunteerFeedbackPath(t.env, 1);
  assert.equal((await visit(t, '/volunteer-feedback/', DAY + 18 * HOUR)).status, 404);
  assert.equal((await visit(t, path.replace('/1-', '/2-'), DAY + 18 * HOUR)).status, 404);
  const delegateLink = (await feedbackPath(t.env, 1)).replace('/course-feedback/', '/volunteer-feedback/');
  assert.equal((await visit(t, delegateLink, DAY + 18 * HOUR)).status, 404, "a delegate's signature never opens a volunteer's form");
  assert.equal((await visit(t, path, DAY - 24 * HOUR)).status, 403, 'before the course');
  const r = await visit(t, path, DAY + 18 * HOUR);
  assert.equal(r.status, 200);
  assert.match(r.headers.get('X-Robots-Tag'), /noindex/);
  assert.equal(r.headers.get('Cache-Control'), 'no-store');
  const html = await r.text();
  for (const x of [/dignity and respect/, /Delegates asked before scanning you/, /Were you offered a chaperone/, /made you uncomfortable/, /Would you volunteer with us again/, /do not include any medical details/]) assert.match(html, x);
  assert.equal((await t.go(path)).status, 403, 'routed by the Worker (its clock is not on the course day)');
  assert.equal((await t.go('/volunteer-feedback/')).status, 404);
});

test('sending the form saves it, emails the owner, and emails the Certificate of Attendance (Volunteer) once', async () => {
  const t = await setup();
  await confirmed(t);
  const path = await volunteerFeedbackPath(t.env, 1), now = DAY + 18 * HOUR;
  assert.equal((await visit(t, path, now, { ...GOOD, dignity: '' })).status, 422);
  assert.equal((await visit(t, path, now, { ...GOOD, attended: '' })).status, 422);
  assert.equal((await visit(t, path, now, { ...GOOD, chaperone: 'maybe' })).status, 422);
  assert.equal((await visit(t, path, now, { ...GOOD, cert_name: '张伟' })).status, 422);
  assert.match(await (await visit(t, path, now, { ...GOOD, concerns: 'yes', concerns_text: '' })).text(), /Please tell us what happened/);
  assert.equal((await visit(t, path, now, GOOD, { Origin: 'https://evil.example' })).status, 403);
  assert.equal(t.out.length + t.owner.length, 0);
  const r = await visit(t, path, now, GOOD);
  assert.deepEqual([r.status, r.headers.get('Location')], [303, path]);
  await visit(t, path, now, { ...GOOD, overall: '1', cert_name: 'Someone Else' });
  assert.equal(t.out.length, 1);
  const v = await one(t.env, 'SELECT * FROM course_volunteers');
  assert.match(v.cert_code, /^WL-VOL-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
  assert.equal(v.cert_name, 'Vera Volunteer');
  const f = await one(t.env, 'SELECT * FROM course_volunteer_feedback');
  assert.deepEqual([f.overall, f.dignity, f.chaperone, f.concerns, f.again, f.flagged], [5, 5, 'offered', 0, 'yes', 0]);
  const m = t.out[0];
  assert.equal(m.subject, `Your ${CERT_TITLE}: Volunteer Test Course`);
  assert.equal(CERT_TITLE, 'Certificate of Attendance (Volunteer)');
  assert.equal(Buffer.from(m.attachments[0].content, 'base64').subarray(0, 5).toString(), '%PDF-');
  assert.match(m.attachments[0].name, /^Wavelength-volunteer-certificate-WL-VOL-/);
  assert.match(m.htmlbody, /Review Wavelength on Google/);
  assert.match(m.htmlbody, /Volunteer scanning model/);
  assert.doesNotMatch(m.htmlbody + m.textbody, /CPD/);
  assert.equal(t.owner.length, 1, 'the owner hears once');
  assert.match(t.owner[0].subject, /^Volunteer feedback: Vera Volunteer \(overall 5\/5\)/);
  assert.match(t.owner[0].htmlbody, /Lovely team/);
  const thanks = await (await visit(t, path, now)).text();
  assert.match(thanks, /Review Wavelength on Google/);
  await volunteerSweep(t.env, now + 5 * 24 * HOUR);
  assert.equal(t.out.length, 1, 'no feedback link or reminder after the form is in');
  // The certificate checks like the others, says what it is, and claims no CPD.
  const page = await (await t.go(`/elearning/certificate/${v.cert_code}/`)).text();
  assert.match(page, /Genuine Wavelength Certificate of Attendance \(Volunteer\)/);
  assert.match(page, /Volunteer scanning model/);
  assert.doesNotMatch(page, /<dt>CPD/);
  const pdf = await t.go(`/elearning/certificate/${v.cert_code}.pdf`);
  assert.equal(pdf.headers.get('Content-Type'), 'application/pdf');
  assert.equal(Buffer.from(await pdf.arrayBuffer()).subarray(0, 5).toString(), '%PDF-');
  assert.equal((await t.go(`/elearning/verify/?code=${v.cert_code.toLowerCase()}`)).headers.get('Location'), `/elearning/certificate/${v.cert_code}/`);
  assert.equal((await t.go('/elearning/certificate/WL-VOL-AAAA-AAAA/')).headers.get('Location'), '/elearning/verify/?error=1');
  assert.equal((await t.go('/elearning/certificate/WL-CRS-AAAA-AAAA/')).headers.get('Location'), '/elearning/verify/?error=1', 'delegate codes still go to their own check');
});

test('a concern, or dignity or consent scored 3 or lower, is flagged to the owner; the Google review is still offered', async () => {
  for (const [extra, why] of [[{ concerns: 'yes', concerns_text: 'A delegate did not <b>ask</b> first' }, /they raised a concern/], [{ dignity: '3' }, /dignity and respect scored 3\/5/], [{ consent: '2' }, /stopping scored 2\/5/]]) {
    const t = await setup();
    await confirmed(t);
    await visit(t, await volunteerFeedbackPath(t.env, 1), DAY + 18 * HOUR, { ...GOOD, overall: '1', ...extra });
    assert.match(t.owner[0].subject, /^Volunteer feedback needs your attention: Vera Volunteer/);
    assert.match(t.owner[0].htmlbody, why);
    assert.match(t.out[0].htmlbody, /Review Wavelength on Google/, 'whatever they answered');
    assert.equal((await one(t.env, 'SELECT flagged FROM course_volunteer_feedback')).flagged, 1);
    const html = await courseVolunteersHtml(t.env, DAY + 18 * HOUR);
    assert.match(html, /Needs attention/);
    if (extra.concerns_text) { assert.match(t.owner[0].htmlbody, /did not &lt;b&gt;ask&lt;\/b&gt; first/); assert.doesNotMatch(html, /<b>ask/); }
  }
  assert.equal(readVolunteerFeedback(form({ ...GOOD, overall: '6' })).error, 'Please answer every question that is not marked optional.');
});

test('email failures: refused is retried by the sweep, no answer is not sent twice', async () => {
  let code = 500;
  const t = await setup({ status: () => code });
  await signUp(t, { dates: KEY });
  assert.equal((await one(t.env, "SELECT status FROM course_volunteer_mail WHERE kind = 'received'")).status, 'failed');
  code = 200;
  await volunteerSweep(t.env, DAY - 20 * 24 * HOUR);
  assert.equal(t.out.length, 1);
  code = 0;
  assert.match(await act(t, { action: 'vol_status', id: '1', status: 'confirmed' }, DAY - 10 * 24 * HOUR), /did not answer/);
  code = 200;
  await volunteerSweep(t.env, DAY - 9 * 24 * HOUR);
  assert.equal(t.out.filter((m) => /confirmed/.test(m.subject)).length, 0, 'it may have gone, so it is not sent twice');
});

test('volunteer greetings use the first name; the form\'s word choices size to their words', async () => {
  assert.equal(firstName({ first_name: 'Sarah', name: 'Sarah Ahmed' }), 'Sarah');
  assert.equal(firstName({ name: 'Late Larry' }), 'Late', 'added by hand: the first word');
  assert.equal(firstName({ name: '' }), 'volunteer');
  const t = await setup();
  await act(t, { action: 'vol_add', course: KEY, name: 'Mary Anne Smith', email: 'ma@example.com', status: 'confirmed', notify: 'yes' }, DAY - 10 * 24 * HOUR);
  assert.match(t.out[0].htmlbody, /Dear Mary,<\/div>/);
  assert.equal((await one(t.env, 'SELECT first_name FROM course_volunteers')).first_name, 'Mary');
  await signUp(t, { dates: KEY, first_name: 'Mary Anne', last_name: 'Jones', email: 'mj@example.com' });
  assert.match(t.out.at(-1).textbody, /^Dear Mary Anne,\n/, 'a two-word first name from the form is kept whole');
  // The feedback form: words (Yes, No, Maybe, I am not sure) in their own row style; the 1 to 5 scores unchanged.
  await act(t, { action: 'vol_status', id: '2', status: 'confirmed' }, DAY - 10 * 24 * HOUR);
  const html = await (await visit(t, await volunteerFeedbackPath(t.env, 2), DAY + 18 * HOUR)).text();
  assert.match(html, /<div class="rate-row rate-words"><label><input type="radio" name="chaperone" value="offered"/);
  assert.match(html, /<div class="rate-row"><label><input type="radio" name="overall" value="1"/);
  assert.doesNotMatch(html, /style="width:auto/);
  const { readFileSync } = await import('node:fs');
  const css = readFileSync(new URL('../src/assets/style.css', import.meta.url), 'utf8');
  assert.match(css, /\.rate-row\.rate-words\{display:flex;flex-wrap:wrap;max-width:none\}\.rate-words span\{min-width:56px;padding:0 18px;white-space:nowrap/);
});

test('the form needs a best contact number and all four ticks, on the page and in the Worker; role, organisation and year are gone', async () => {
  const t = await setup();
  for (const miss of [{ phone: '' }, { phone: '12345' }, { confirm_age: '' }, { confirm_scan: '' }, { confirm_findings: '' }, { confirm_privacy: '' }, { email: 'not-an-email' }, { first_name: '' }]) {
    const r = await signUp(t, { dates: KEY, ...miss });
    assert.equal(r.headers.get('Location'), '/volunteer/?error=1', JSON.stringify(miss));
  }
  assert.equal((await one(t.env, 'SELECT COUNT(*) AS n FROM volunteers')).n, 0, 'nothing saved');
  assert.equal(t.out.length + t.owner.length, 0, 'nothing sent');
  // Old forms that still send the removed fields: ignored.
  await signUp(t, { dates: KEY, status: 'Medical student', organisation: 'Uni', year: 'Year 4' });
  const v = await one(t.env, 'SELECT status, organisation, year FROM volunteers');
  assert.deepEqual([v.status, v.organisation, v.year], ['', '', '']);
  assert.doesNotMatch(t.owner[0].htmlbody, /Role:|Medical student/);
  const { readFileSync, existsSync } = await import('node:fs');
  const built = new URL('../dist/volunteer/index.html', import.meta.url);
  if (existsSync(built)) {
    const page = readFileSync(built, 'utf8');
    assert.match(page, /<label>Best contact number<input name="phone" type="tel" autocomplete="tel" required maxlength="40"><\/label>/);
    for (const n of ['confirm_age', 'confirm_scan', 'confirm_findings', 'confirm_privacy']) assert.match(page, new RegExp(`name="${n}" value="yes" required`), n);
    assert.match(page, new RegExp(`name="confirm_terms" value="${TERMS.version}" required`));
    assert.doesNotMatch(page, /name="status"|name="organisation"|name="year"/);
    assert.match(page, /<textarea class="short" name="needs" rows="2" maxlength="500" placeholder="For example vegetarian, halal, a food allergy, or step-free access\."><\/textarea>/);
    assert.match(page, /What volunteering involves/);
    assert.match(page, /usually for about 45 minutes at a time \(between half an hour and an hour\), with breaks in between\.<\/span>/);
    assert.doesNotMatch(page, /In total|across the day|4 hours/, 'no total time');
    assert.ok(page.indexOf('What you get') > 0 && page.indexOf('What you get') < page.indexOf('What volunteering involves'), 'the benefits come first');
    for (const x of ['<b>Try scanning yourself.</b> Our faculty give you the chance to pick up the probe and scan, with guidance.', '<b>Learn as you go.</b> See ultrasound anatomy live on screen, and watch how emergency clinicians use point-of-care ultrasound.', '<b>A Certificate of Attendance (Volunteer)</b>, useful for your portfolio or applications.', '<b>Lunch and refreshments</b> included.']) assert.ok(page.includes(`<span>${x}</span>`), x);
    assert.equal(page.slice(page.indexOf('What volunteering involves'), page.indexOf('Teaching, not diagnosis')).split('<li>').length - 1, 4);
    assert.match(page, /<span>Please do not volunteer if you are unwell on the day, are or may be pregnant, have a wound, infection or rash on an area to be scanned, or know you react to ultrasound gel\.<\/span>/);
    assert.doesNotMatch(page, /You watch expert scanning|Lunch and refreshments are included/);
    assert.match(page, /<label>Anything you would like us to know in advance \(optional\)<textarea name="notes" maxlength="1000" placeholder="For example, travel limits, times you cannot make, or if you would like a chaperone\. Please do not include medical details\.">/);
    assert.doesNotMatch(page, /rather not have scanned/);
    assert.match(page, /name="confirm_scan" value="yes" required><span>I agree to be scanned by course delegates under faculty supervision, including my abdomen, chest, neck and legs, as described above, and I understand I may take a break or stop at any time\.<\/span>/);
  }
});

test('the emails describe the day as the volunteer page does', () => {
  const v = { name: 'A', first_name: 'A', course_slug: C.slug, course_date: '2030-03-04', course_title: C.title, venue: 'Test Hospital', email: 'a@b.c' };
  for (const k of ['received', 'confirm']) {
    const m = composeVolunteer(v, k);
    assert.match(m.text, /abdomen, chest and neck, and your legs for one session/, k);
    assert.match(m.text, /Towels and sheets keep you covered apart from the area being scanned, a chaperone is available on request, and you may stop or take a break at any time\./, k);
    assert.doesNotMatch(m.text, /heart and neck|expose your abdomen/, k);
  }
  const c = composeVolunteer(v, 'confirm');
  for (const body of [c.html, c.text]) assert.match(body, /Your place as a scanning model is confirmed\. You will also get the chance to try scanning yourself\./);
  assert.doesNotMatch(composeVolunteer(v, 'received').text, /try scanning yourself/);
  for (const k of ['received', 'confirm']) assert.doesNotMatch(composeVolunteer(v, k).text, /\d hours|in total/i, k);
  assert.match(composeVolunteer(v, 'confirm').text, /What to wear: A two-piece outfit, such as loose trousers or shorts and a vest top or T-shirt\.\n/);
});

test('the emails say nothing they should not, and the receipt reads well for one date', () => {
  const v = { name: 'A', course_slug: C.slug, course_date: '2030-03-04', course_title: C.title, venue: 'Test Hospital', email: 'a@b.c' };
  const r = composeVolunteer(v, 'received');
  assert.match(r.html, /Course date/);
  for (const k of ['received', 'confirm', 'reserve']) { const m = composeVolunteer(v, k); assert.doesNotMatch(m.html + m.text, /small groups|CPD|—/, k); }
  assert.equal(composeVolunteer({ ...v, course_slug: 'gone' }, 'confirm'), null);
  assert.equal(composeVolunteer(v, 'feedback'), null, 'no link, no email');
});

test('before migration 0024 a sign-up is refused with a message, never saved without its consent; nothing else breaks', async () => {
  const t = await setup({ skip: ['0024_volunteer_consents.sql'] });
  const r = await signUp(t, { dates: [KEY, 'Any date: contact me when dates are set'] });
  assert.equal(r.headers.get('Location'), '/volunteer/?error=save');
  for (const table of ['volunteers', 'course_volunteers']) assert.equal((await one(t.env, `SELECT COUNT(*) AS n FROM ${table}`)).n, 0, table);
  assert.equal(t.out.length + t.owner.length, 0, 'no emails');
  assert.match(await act(t, { action: 'vol_add', course: KEY, name: 'Hand Added', email: 'hand@example.com', status: 'confirmed', notify: 'yes' }, DAY - 10 * 24 * HOUR), /Confirmation email sent/);
  assert.match(await courseVolunteersHtml(t.env, DAY - 10 * 24 * HOUR), /Terms not agreed online/);
  assert.deepEqual(await volunteerSweep(t.env, DAY - 10 * 24 * HOUR), { sent: 0 });
});

test('before migration 0023 the console, the sweep and the old sign-ups still work', async () => {
  const t = await setup({ skip: ['0023_course_volunteers.sql'] });
  await t.env.DB.prepare("INSERT INTO volunteers (first_name, last_name, email) VALUES ('Vera', 'Volunteer', 'vera@example.com')").run();
  assert.deepEqual(await volunteerSweep(t.env), { sent: 0 });
  assert.match(await courseVolunteersHtml(t.env), /migration 0023/);
  assert.match(await volunteerAdminPost(t.env, form({ action: 'vol_places', course: KEY, places: '2' })), /migration 0023/);
  assert.match(await comingHtml(t.env, DAY - 30 * 24 * HOUR), /No delegates booked|Who is coming/);
  const cookie = await t.login('/admin/login/', 'wavelength', ADMIN_PW);
  assert.match(await (await t.go('/admin/volunteers/', { cookie })).text(), /vera@example\.com/);
  await t.go('/admin/volunteers/', { cookie, form: { action: 'delete', id: '1' } });
  assert.equal((await one(t.env, 'SELECT COUNT(*) AS n FROM volunteers')).n, 0);
  assert.equal((await t.go('/volunteer-feedback/1-AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA/')).status, 503);
});

const REQUIRED = ['confirm_age', 'confirm_scan', 'confirm_findings', 'confirm_terms', 'confirm_privacy'];
test('each sign-up is saved with the terms version and the exact statements ticked, in the Worker\'s own words', async () => {
  const t = await setup();
  await signUp(t, { dates: [KEY2, KEY], newsletter: '', future_contact: 'yes', statements: 'Forged', confirm_age: 'I am 12', terms_version: '1999-01-01' });
  const c = await one(t.env, 'SELECT * FROM volunteer_consents');
  assert.equal(c.signup_id, (await one(t.env, 'SELECT id FROM volunteers')).id);
  assert.deepEqual([c.email, c.terms_version, c.course_date], ['vera@example.com', TERMS_VERSION, '2030-04-01'], 'the last date chosen');
  assert.match(c.agreed_at, /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);
  assert.deepEqual(JSON.parse(c.statements), [...REQUIRED, 'future_contact'].map((name) => ({ name, text: TERMS.statements[name] })));
  // The same volunteer again, with no date: a second record of its own.
  await signUp(t, { dates: 'Any date: contact me when dates are set' });
  assert.deepEqual((await t.env.DB.prepare('SELECT signup_id, course_date FROM volunteer_consents ORDER BY id').all()).results, [{ signup_id: 1, course_date: '2030-04-01' }, { signup_id: 2, course_date: '' }]);
});

test('every required box is enforced; a form opened before the terms (or an older version) is refused and says so', async () => {
  const t = await setup();
  for (const n of REQUIRED) assert.equal((await signUp(t, { dates: KEY, [n]: '' })).headers.get('Location'), `/volunteer/?error=${n === 'confirm_terms' ? 'terms' : '1'}`, n);
  const cookie = await t.login('/volunteer/login/', 'volunteer', VOL_PW);
  const { confirm_terms, ...old } = SIGNUP; // the page as it was before this release
  assert.equal((await t.go('/volunteer/', { cookie, form: { ...old, dates: KEY } })).headers.get('Location'), '/volunteer/?error=terms');
  assert.equal((await signUp(t, { dates: KEY, confirm_terms: '2026-01-01' })).headers.get('Location'), '/volunteer/?error=terms');
  for (const table of ['volunteers', 'course_volunteers', 'volunteer_consents']) assert.equal((await one(t.env, `SELECT COUNT(*) AS n FROM ${table}`)).n, 0, table);
  assert.equal(t.out.length + t.owner.length, 0);
});

test('if the consent cannot be saved, the sign-up is not saved either', async () => {
  const t = await setup();
  await t.env.DB.exec("CREATE TRIGGER no_consent BEFORE INSERT ON volunteer_consents BEGIN SELECT RAISE(ABORT, 'no'); END");
  assert.equal((await signUp(t, { dates: KEY })).headers.get('Location'), '/volunteer/?error=save');
  assert.equal((await one(t.env, 'SELECT COUNT(*) AS n FROM volunteers')).n, 0);
});

test('the receipt carries the terms in full; the confirmation links to them, or asks a hand-added volunteer to read them', async () => {
  const t = await setup();
  await signUp(t, { dates: KEY });
  const r = t.out[0], esc = (x) => x.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  assert.ok(r.htmlbody.includes(`href="${TERMS_URL}"`) && r.textbody.includes(TERMS_URL));
  assert.match(r.textbody, /When you signed up, you agreed to our Volunteer terms \(version 18 December 2026\)/);
  for (const x of [TERMS.intro, ...TERMS.clauses.flat()]) { assert.ok(r.htmlbody.includes(esc(x)), x.slice(0, 40)); assert.ok(r.textbody.includes(x), x.slice(0, 40)); }
  assert.ok(r.textbody.indexOf('Kind regards') < r.textbody.indexOf(TERMS.intro), 'after the signature');
  const now = DAY - 10 * 24 * HOUR;
  await act(t, { action: 'vol_status', id: '1', status: 'confirmed' }, now);
  const c = t.out[1];
  assert.match(c.textbody, /you agreed to our Volunteer terms \(version 18 December 2026\): https:\/\/thewavelength\.co\.uk\/volunteer-terms\//);
  assert.ok(c.htmlbody.includes(`href="${TERMS_URL}"`));
  assert.ok(!c.textbody.includes(TERMS.intro), 'the confirmation links only');
  await act(t, { action: 'vol_add', course: KEY, name: 'Hand Added', email: 'hand@example.com', status: 'confirmed', notify: 'yes' }, now);
  const h = t.out[2];
  assert.ok(h.textbody.includes(`Please read our Volunteer terms before the day: ${TERMS_URL}`));
  assert.match(h.htmlbody, /Please read our Volunteer terms before the day: <a href="https:\/\/thewavelength\.co\.uk\/volunteer-terms\/"/);
  assert.doesNotMatch(h.htmlbody + h.textbody, /you agreed to our/);
  // The console says which is which.
  const html = await courseVolunteersHtml(t.env, now);
  assert.equal(html.split(/Terms agreed \d{1,2} \w+ \d{4} \(version 2026-12-18\)/).length - 1, 1);
  assert.equal(html.split('Terms not agreed online').length - 1, 1);
  const cookie = await t.login('/admin/login/', 'wavelength', ADMIN_PW);
  assert.equal((await (await t.go('/admin/volunteers/', { cookie })).text()).split('(version 2026-12-18)').length - 1, 2, 'and in All sign-ups');
});

test('a volunteer from before the terms: not agreed, until they sign up again', async () => {
  const t = await setup();
  await t.env.DB.prepare("INSERT INTO course_volunteers (signup_id, course_slug, course_date, course_title, venue, name, first_name, email, source) VALUES (90, ?, '2030-03-04', ?, 'Test Hospital', 'Vera Volunteer', 'Vera', 'vera@example.com', 'form')").bind(C.slug, C.title).run();
  assert.match(await courseVolunteersHtml(t.env, DAY - 10 * 24 * HOUR), /Terms not agreed online/);
  await signUp(t, { dates: KEY });
  assert.equal((await one(t.env, 'SELECT COUNT(*) AS n FROM course_volunteers')).n, 1, 'the place they already had');
  assert.match(await courseVolunteersHtml(t.env, DAY - 10 * 24 * HOUR), /Terms agreed \d+ \w+ \d{4} \(version 2026-12-18\)/);
  await act(t, { action: 'vol_status', id: '1', status: 'confirmed' }, DAY - 10 * 24 * HOUR);
  assert.match(t.out.at(-1).textbody, /you agreed to our Volunteer terms/);
});

test('the consent record outlives a deleted sign-up and goes three years after the course', async () => {
  const t = await setup();
  await signUp(t, { dates: KEY });
  const cookie = await t.login('/admin/login/', 'wavelength', ADMIN_PW);
  assert.match(await (await t.go('/admin/volunteers/', { cookie })).text(), /permanently\? The record of the terms they agreed to is kept for three years after the course\./);
  await t.go('/admin/volunteers/', { cookie, form: { action: 'delete', id: '1' } });
  const n = async () => (await one(t.env, 'SELECT COUNT(*) AS n FROM volunteer_consents')).n;
  assert.equal(await n(), 1);
  await volunteerSweep(t.env, Date.parse('2033-03-04T12:00:00Z'));
  assert.equal(await n(), 1, 'kept on the day three years after');
  await volunteerSweep(t.env, Date.parse('2033-03-05T12:00:00Z'));
  assert.equal(await n(), 0);
  // No date chosen: three years from the sign-up, or from a course they are added to later.
  await signUp(t, { dates: 'Any date: contact me when dates are set' });
  await t.env.DB.prepare("UPDATE volunteer_consents SET agreed_at = '2029-01-01 10:00:00'").run();
  await act(t, { action: 'vol_add', course: KEY, name: 'Vera Volunteer', email: 'vera@example.com', status: 'confirmed', notify: 'no' }, DAY - 10 * 24 * HOUR);
  await volunteerSweep(t.env, Date.parse('2033-01-01T12:00:00Z'));
  assert.equal(await n(), 1);
  await volunteerSweep(t.env, Date.parse('2033-03-05T12:00:00Z'));
  assert.equal(await n(), 0);
});

test('migration 0024 is additive and safe to run twice', async () => {
  const { readFileSync } = await import('node:fs');
  const sql = readFileSync(new URL('../migrations/0024_volunteer_consents.sql', import.meta.url), 'utf8');
  const t = await setup();
  await signUp(t, { dates: KEY });
  await t.env.DB.exec(sql);
  assert.equal((await one(t.env, 'SELECT COUNT(*) AS n FROM volunteer_consents')).n, 1);
  assert.doesNotMatch(sql.replace(/--.*$/gm, ''), /\b(DROP|ALTER|DELETE|UPDATE|INSERT)\b/i);
});

// Wording and version move together: a sign-up's record is only as good as the version it names. After a wording change,
// set a new version in worker/volunteer-terms.json and put its new fingerprint here.
test('the terms and tick boxes do not change without a new version', async () => {
  const { createHash } = await import('node:crypto');
  const print = createHash('sha256').update(JSON.stringify([TERMS.statements, TERMS.intro, TERMS.clauses])).digest('hex').slice(0, 16);
  assert.deepEqual([TERMS.version, print], ['2026-12-18', '5f4cbd483e58384f']);
  assert.deepEqual(TERMS.required, REQUIRED);
  assert.equal(TERMS.clauses.length, 13);
});

test('the pages: terms public and unlisted, the form\'s words from the same source, findings never said to go unrecorded', async () => {
  const { readFileSync, existsSync } = await import('node:fs');
  const at = (p) => new URL(`../dist/${p}`, import.meta.url);
  if (!existsSync(at('volunteer-terms/index.html'))) return;
  const plain = (f) => readFileSync(at(f), 'utf8').replace(/<span class="sr">.*?<\/span>/g, '').replace(/<[^>]+>/g, '').replace(/&quot;/g, '"').replace(/&amp;/g, '&');
  const terms = readFileSync(at('volunteer-terms/index.html'), 'utf8'), text = plain('volunteer-terms/index.html');
  assert.match(terms, /<meta name="robots" content="noindex">/);
  assert.match(text, /Version 18 December 2026\./);
  assert.ok(text.includes(TERMS.intro));
  TERMS.clauses.forEach(([h, x], i) => assert.ok(text.includes(`${i + 1}. ${h} ${x}`), h));
  assert.match(terms, /our <a class="text-link" href="\/privacy\/">privacy notice<\/a>/);
  assert.match(terms, /<a class="text-link" href="mailto:bookings@thewavelength\.co\.uk">/);
  assert.doesNotMatch(readFileSync(at('sitemap.xml'), 'utf8') + readFileSync(at('llms.txt'), 'utf8') + readFileSync(at('index.html'), 'utf8'), /volunteer-terms/);
  const w = JSON.parse(readFileSync(new URL('../wrangler.jsonc', import.meta.url), 'utf8').replace(/^\s*\/\/.*$/gm, ''));
  assert.ok(!w.assets.run_worker_first.some((p) => p === '/volunteer-terms/' || (p.endsWith('*') && '/volunteer-terms/'.startsWith(p.slice(0, -1)))), 'no login');
  const page = readFileSync(at('volunteer/index.html'), 'utf8'), form = plain('volunteer/index.html');
  for (const x of Object.values(TERMS.statements)) assert.ok(form.includes(x), x);
  assert.match(page, /<a class="text-link" href="\/volunteer-terms\/" target="_blank" rel="noopener">Volunteer terms/);
  assert.ok(page.indexOf('name="confirm_findings"') < page.indexOf('name="confirm_terms"') && page.indexOf('name="confirm_terms"') < page.indexOf('name="confirm_privacy"'));
  for (const k of ['error-terms', 'error-save']) assert.ok(page.includes(`data-show-on="${k}" hidden`), k);
  assert.match(page, /We keep a short private note of what we advised, and you may ask for a copy\./);
  const privacy = plain('privacy/index.html');
  assert.match(privacy, /short private note of what they advised, with the explicit consent you give when you sign up\. We keep the note securely, off this website, for three years after the course\./);
  assert.match(privacy, /we keep a record of the Volunteer terms and the statements you agreed to, with your email address and the date and time/);
  for (const x of [form, privacy]) assert.doesNotMatch(x, /do not record it/);
});

test('the Worker runs first for the volunteer feedback form (wrangler.jsonc), as for the delegates\' form', async () => {
  const { readFileSync } = await import('node:fs');
  const w = JSON.parse(readFileSync(new URL('../wrangler.jsonc', import.meta.url), 'utf8').replace(/^\s*\/\/.*$/gm, ''));
  for (const p of ['/volunteer-feedback', '/volunteer-feedback/*', '/course-feedback/*']) assert.ok(w.assets.run_worker_first.includes(p), p);
});
