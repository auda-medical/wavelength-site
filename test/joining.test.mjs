// Automatic joining instructions (migration 0025, worker/joining.js, worker/joining-admin.js): the approval gate, once
// per delegate, the right words for the right course, the owner's alerts, and delegates 1 to 4 of 21 December never mailed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { makeEnv, ORIGIN } from './helpers/env.mjs';
import { setupEnv, bootstrapOwner, addAdmin, activateAndEnrol, advance, resetClock } from './helpers/admin-accounts.mjs';
import worker from '../worker/index.js';
import { signStripe } from '../worker/bookings.js';
import { courseMailSweep, readingPath, feedbackPath, delegateAdminPost } from '../worker/course-delegates.js';
import { volunteerSweep } from '../worker/course-volunteers.js';
import { composeJoining, gateOf, oneStmt, parseProgramme, problems, replyBy, warnings } from '../worker/joining.js';
import { joiningAdminHtml, joiningAdminPost, packUpload } from '../worker/joining-admin.js';
import { POST_ROUTES, UPLOADS, permissionFor } from '../worker/admin/permissions.js';
import { SAMPLE } from './fixtures/joining-sample.mjs';
import SITE from '../worker/site-data.json'; // the Worker's own copy (test/helpers/loader.mjs)

globalThis.HTMLRewriter = class {
  on(sel, h) { this.h = h; return this; }
  transform(res) { let inner = ''; this.h.element({ setInnerContent: (x) => { inner = x; } }); return new Response(inner, { headers: res.headers, status: res.status }); }
};

const CORE = 'core-emergency-ultrasound', DEC = '2026-12-21';
// A second date of the real course type, and the sample FAMUS date, listed as the website would list them.
const core = SITE.courses.find((c) => c.slug === CORE);
core.dates.push({ ...core.dates.find((d) => d.date === DEC), date: '2030-03-04', stripePaymentLink: 'plink_core2030' });
SITE.courses.push(SAMPLE.course);
const HOUR = 36e5, DAYMS = 24 * HOUR, at = (iso, h = 9) => Date.parse(`${iso}T00:00:00Z`) + h * HOUR;
const PDF = new TextEncoder().encode('%PDF-1.4 sample reading pack');
const SECRET = 'whsec_test_secret';

function setup(status = () => 200) {
  const out = [], owner = [];
  globalThis.fetch = async (url, init) => {
    const b = JSON.parse(init.body), s = status(b);
    if (s === 0) throw new Error('timeout');
    if (s === 200) (b.to[0].email_address.address === 'bookings@thewavelength.co.uk' ? owner : out).push(b);
    return new Response('{}', { status: s });
  };
  const jobs = [], env = makeEnv({ STRIPE_WEBHOOK_SECRET: SECRET, ZEPTOMAIL_TOKEN: 'test' });
  env.SHARED_IMAGES.m.set('course-pack:core-20261221', PDF); // the launcher uploads this file
  return { env, out, owner, jobs, c: { waitUntil: (p) => jobs.push(p) } };
}
const form = (o) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.append(k, String(v ?? '')); return f; };
const post = (t, o, now) => joiningAdminPost(t.env, form(o), 'Olivia Owner', now);
const one = (env, q, ...a) => env.DB.prepare(q).bind(...a).first();
const row = (env, slug, date) => oneStmt(env, slug, date).first();
const person = async (env, slug, date, name, extra = {}) => {
  const r = await env.DB.prepare('INSERT INTO course_delegates (course_slug, course_date, course_title, venue, name, email, source, stripe_session) VALUES (?,?,?,?,?,?,?,?)').bind(slug, date, slug === CORE ? 'Core Emergency Ultrasound' : SAMPLE.course.title, 'V', name, `${name.toLowerCase().replace(/\W/g, '')}@example.com`, extra.session ? 'stripe' : 'manual', extra.session || null).run();
  if (extra.needs) await env.DB.prepare('INSERT INTO course_delegate_details (delegate_id, needs) VALUES (?, ?)').bind(r.meta.last_row_id, extra.needs).run();
  return r.meta.last_row_id;
};
async function approve(t, slug, date, now) {
  const g = await gateOf(await row(t.env, slug, date));
  assert.deepEqual(g.problems, []);
  return post(t, { action: 'join_approve', course: `${slug}@${date}`, hash: g.hash }, now);
}
// Core on 4 March 2030 at Darent Valley, with its own pack.
const CORE2030 = { action: 'join_date', course: `${CORE}@2030-03-04`, venue_id: 1, type_id: 1, registration: '08:30', start: '09:00', finish: '17:00', programme: '', note: '', pack_id: 1 };
const core2030 = (t) => post(t, CORE2030);
const idIn = (x) => Number(/=(\d+)$/.exec(x.to)[1]);
async function famus(t) {
  const venue = idIn(await post(t, { action: 'join_venue', id: '', ...SAMPLE.venue })), type = idIn(await post(t, { action: 'join_type', id: '', ...SAMPLE.type }));
  await post(t, { action: 'join_date', course: 'sample-famus@2030-06-10', venue_id: venue, type_id: type, ...SAMPLE.date });
  return { venue, type };
}
const joining = (t) => t.out.filter((m) => /^Joining instructions/.test(m.subject));
const hook = async (t, id, link, name = 'Dr Ada Example') => {
  const raw = JSON.stringify({ id: 'evt_' + id, type: 'checkout.session.completed', livemode: true, data: { object: { id: 'cs_' + id, mode: 'payment', payment_status: 'paid', amount_total: 37500, currency: 'gbp', payment_intent: 'pi_' + id, payment_link: link, customer_details: { name, email: `${id}@example.com` }, collected_information: { individual_name: name }, custom_fields: [{ key: 'notes', text: { value: 'Vegan' } }] } } });
  await worker.fetch(new Request(`${ORIGIN}/api/stripe/webhook`, { method: 'POST', headers: { 'Stripe-Signature': await signStripe(SECRET, raw) }, body: raw }), t.env, t.c);
  while (t.jobs.length) await t.jobs.shift();
};
// The clock the Worker itself reads, for a booking through the webhook.
const withClock = async (ms, fn) => { const real = Date.now; Date.now = () => ms; try { return await fn(); } finally { Date.now = real; } };

// ---------- The content ----------
test('21 December is seeded complete but not approved, and says what the approved email said', async () => {
  const t = setup(), r = await row(t.env, CORE, DEC), g = await gateOf(r);
  assert.deepEqual(g.problems, []);
  assert.equal(g.state, 'unapproved');
  assert.equal(g.ready, false);
  assert.deepEqual(warnings(r), [], 'agrees with the website');
  const m = composeJoining({ name: 'Dr Example', needs: '' }, r, { now: at('2026-12-18'), packUrl: `${ORIGIN}/course-reading/x/` });
  assert.equal(m.subject, 'Joining instructions: Core Emergency Ultrasound, Monday 21 December 2026');
  const plain = m.html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  for (const x of ['Dear Dr Example,', 'Monday 21 December 2026', 'Registration and coffee from 08:30. We start at 09:00 and finish at 17:00.', 'Philip Farrant Education Centre', 'Darent Valley Hospital, Darenth Wood Road, Dartford, Kent DA2 8DA', 'Lost or running late? Call or text +44 7999 777715',
    'The hospital charges £10 for up to 10 hours.', 'Fastrack bus B stops in the hospital grounds', 'go one floor down', 'Allow about an hour and a half. If you are short of time, read section 1. You do not need any ultrasound experience.', 'Please bring your phone.', 'Get the Wavelength app',
    'If you have any dietary or access requirements, please reply by Saturday 19 December.', '13:15 Echo in life support', '15:45 Bonus learning 16:10', 'You will scan healthy volunteers, and practise vascular access on phantoms.', 'Wavelength USB drive with the course files. That evening we will email you a short feedback form', 'We look forward to meeting you.']) assert.ok(plain.includes(x), x);
  assert.doesNotMatch(plain, /attached|simulated|deep vein|undefined|null/);
  assert.ok(m.text.includes('09:20  Hands-on') && m.text.includes('/course-reading/x/'));
  assert.doesNotMatch(m.html + m.text, /\u2014|undefined|null/);
});

test('the reply-by date is never in the past, however late the booking', () => {
  const d = (iso, h) => replyBy(DEC, at(iso, h));
  assert.equal(d('2026-12-01'), 'please reply by Thursday 17 December');
  assert.equal(d('2026-12-16'), 'please reply by Thursday 17 December');
  assert.equal(d('2026-12-17'), 'please reply by Friday 18 December');
  assert.equal(d('2026-12-19'), 'please reply by Sunday 20 December');
  assert.equal(d('2026-12-20'), 'please reply today');
  assert.equal(d('2026-12-21', 7), 'please tell us when you arrive');
});

test('what the delegate already told us is repeated, and "none" is not treated as a requirement', async () => {
  const t = setup(), r = await row(t.env, CORE, DEC);
  const say = (needs) => composeJoining({ name: 'A', needs }, r, { now: at('2026-12-10') }).text;
  assert.match(say('Vegetarian, no nuts'), /When you booked, you told us: Vegetarian, no nuts\. If that changes/);
  for (const x of ['None', 'n/a', 'N/A.', '-', 'nil', '']) assert.match(say(x), /If you have any dietary or access requirements, please reply by/, x);
});

test('two venues and two course types side by side never share a word', async () => {
  const t = setup();
  await core2030(t); await famus(t);
  await approve(t, CORE, '2030-03-04', at('2030-02-01')); await approve(t, 'sample-famus', '2030-06-10', at('2030-02-01'));
  await person(t.env, CORE, '2030-03-04', 'Dr Core'); await person(t.env, 'sample-famus', '2030-06-10', 'Dr Famus');
  await courseMailSweep(t.env, at('2030-03-01'));
  await courseMailSweep(t.env, at('2030-06-05'));
  assert.equal(joining(t).length, 2);
  const [a, b] = joining(t);
  assert.equal(a.to[0].email_address.name, 'Dr Core'); assert.equal(b.to[0].email_address.name, 'Dr Famus');
  for (const x of [/Philip Farrant/, /DA2 8DA/, /eFAST/, /USB drive/, /course-reading/, /777715/]) { assert.match(a.htmlbody, x); assert.doesNotMatch(b.htmlbody, x); }
  for (const x of [/Sample Training Suite/, /ZZ1 1ZZ/, /leg veins/, /FAMUS logbook/, /900111/]) { assert.match(b.htmlbody, x); assert.doesNotMatch(a.htmlbody, x); }
  assert.doesNotMatch(b.htmlbody + b.textbody, /reading pack|pre-course/i, 'no pack, so no mention of one');
  assert.match(b.htmlbody, /Monday 10 June 2030/);
});

test('text typed in the console is escaped everywhere in the email and the console', async () => {
  const t = setup(), bad = '<img src=x onerror=alert(1)>"\'&';
  const v = {}, y = {};
  for (const k of Object.keys(SAMPLE.venue)) v[k] = `${k} ${bad}`;
  for (const k of Object.keys(SAMPLE.type)) y[k] = `${k} ${bad}`;
  y.programme = `08:45 One ${bad}\n09:15 Two ${bad}\n16:30 Three ${bad}`;
  const vid = idIn(await post(t, { action: 'join_venue', id: '', ...v })), tid = idIn(await post(t, { action: 'join_type', id: '', ...y }));
  await post(t, { action: 'join_date', course: 'sample-famus@2030-06-10', venue_id: vid, type_id: tid, ...SAMPLE.date, note: bad, pack_id: 1 });
  await person(t.env, 'sample-famus', '2030-06-10', bad, { needs: bad });
  const r = await row(t.env, 'sample-famus', '2030-06-10');
  assert.deepEqual(problems(r), []);
  const m = composeJoining({ name: bad, needs: bad }, r, { now: at('2030-06-01'), packUrl: 'https://x/' });
  assert.doesNotMatch(m.html, /<img src=x/);
  // Title tag and heading, name, needs, note, 7 venue fields, 5 course-type fields, 3 programme lines.
  assert.equal(m.html.split('&lt;img src=x').length - 1, 20);
  for (const q of ['', `?venue=${vid}`, `?type=${tid}`, '?date=sample-famus@2030-06-10', `?m=${encodeURIComponent(bad)}`]) {
    const h = await joiningAdminHtml(t.env, new URL(`${ORIGIN}/admin/joining/${q}`), at('2030-06-01'));
    assert.match(h, /&lt;img src=x/, q); assert.doesNotMatch(h, /<img src=x/, q);
  }
});

// ---------- The gate ----------
test('nothing is sent before approval; approval sends; a change stops it until it is approved again', async () => {
  const t = setup();
  await core2030(t);
  await person(t.env, CORE, '2030-03-04', 'Ada');
  await courseMailSweep(t.env, at('2030-02-20'));
  assert.equal(joining(t).length, 0);
  assert.match((await approve(t, CORE, '2030-03-04', at('2030-02-21'))).m, /^Approved/);
  await courseMailSweep(t.env, at('2030-02-21'));
  assert.equal(joining(t).length, 1);
  // Venue, course type and date each lapse it.
  const venue = await one(t.env, 'SELECT * FROM joining_venues WHERE id = 1'), type = await one(t.env, 'SELECT * FROM joining_types WHERE id = 1');
  const edits = [{ action: 'join_venue', ...venue, by_car: 'Park behind the school.' }, { action: 'join_type', ...type, bring: 'Please bring a coat.' }, { ...CORE2030, note: 'Please use the side door.' }];
  let n = 1;
  for (const [i, e] of edits.entries()) {
    const said = (await post(t, e, at('2030-02-21'))).m;
    assert.match(said, i < 2 ? /Approve 4 March 2030 again/ : /read the preview and press Approve/);
    assert.equal((await gateOf(await row(t.env, CORE, '2030-03-04'))).state, 'lapsed');
    await person(t.env, CORE, '2030-03-04', `Late ${i}`);
    await courseMailSweep(t.env, at('2030-02-22', 9 + 2 * i));
    assert.equal(joining(t).length, n, 'lapsed: nothing goes');
    assert.match(await joiningAdminHtml(t.env, new URL(`${ORIGIN}/admin/joining/?date=${CORE}@2030-03-04`), at('2030-02-22')), /Changed since you approved it: approve it again/);
    await approve(t, CORE, '2030-03-04', at('2030-02-22'));
    await courseMailSweep(t.env, at('2030-02-22', 10 + 2 * i));
    assert.equal(joining(t).length, ++n, 'the new booking only');
  }
  // Saving with no change keeps the approval.
  await post(t, { ...CORE2030, note: 'Please use the side door.' });
  assert.equal((await gateOf(await row(t.env, CORE, '2030-03-04'))).state, 'approved');
});

test('an approval covers only the wording that was on the screen', async () => {
  const t = setup();
  const { hash } = await gateOf(await row(t.env, CORE, DEC));
  await t.env.DB.prepare("UPDATE joining_venues SET phone = '+44 7999 000000' WHERE id = 1").run();
  assert.match((await post(t, { action: 'join_approve', course: `${CORE}@${DEC}`, hash }, at('2026-12-18'))).m, /wording changed while this page was open/);
  assert.equal((await one(t.env, 'SELECT approved_hash FROM joining_dates')).approved_hash, null);
});

test('a row queued before the approval lapsed waits, and goes after the next approval', async () => {
  const t = setup();
  await core2030(t); await approve(t, CORE, '2030-03-04', at('2030-02-01'));
  const id = await person(t.env, CORE, '2030-03-04', 'Ada');
  await t.env.DB.prepare("INSERT INTO course_mail (delegate_id, kind) VALUES (?, 'joining')").bind(id).run();
  await t.env.DB.prepare("UPDATE joining_venues SET by_car = 'Changed' WHERE id = 1").run();
  await courseMailSweep(t.env, at('2030-02-25'));
  assert.equal(joining(t).length, 0);
  assert.deepEqual(await one(t.env, 'SELECT status, error FROM course_mail WHERE delegate_id = ?', id), { status: 'held', error: 'Waiting for you to approve the joining instructions for this date' });
  await approve(t, CORE, '2030-03-04', at('2030-02-25'));
  await courseMailSweep(t.env, at('2030-02-25', 10));
  assert.equal(joining(t).length, 1);
});

test('anything missing blocks approval, in words, and no other course is used instead', async () => {
  const t = setup();
  const { venue, type } = await famus(t), key = 'sample-famus@2030-06-10';
  const list = async () => problems(await row(t.env, 'sample-famus', '2030-06-10')).join(' ');
  assert.equal(await list(), '');
  const set = async (sql, re) => {
    await t.env.DB.exec(sql);
    assert.match(await list(), re, sql);
    assert.equal((await gateOf(await row(t.env, 'sample-famus', '2030-06-10'))).hash, null);
    assert.match((await post(t, { action: 'join_approve', course: key, hash: '' }, at('2030-06-01'))).m, /^Not approved/);
  };
  for (const [c, word] of [['name', 'venue name'], ['address', 'address'], ['by_car', 'by car'], ['by_train', 'by train'], ['finding', 'find the room'], ['phone', 'phone']]) {
    const was = (await one(t.env, `SELECT ${c} AS v FROM joining_venues WHERE id = ?`, venue)).v;
    await set(`UPDATE joining_venues SET ${c} = '' WHERE id = ${venue}`, new RegExp(`venue is missing.*${word}`));
    await t.env.DB.prepare(`UPDATE joining_venues SET ${c} = ? WHERE id = ?`).bind(was, venue).run();
  }
  await set(`UPDATE joining_types SET scanning = '' WHERE id = ${type}`, /course type is missing what happens/);
  await set(`UPDATE joining_types SET scanning = 'Lunch is [tbc]' WHERE id = ${type}`, /gap to fill in/);
  await set(`UPDATE joining_types SET scanning = 'Lunch.', reading = 'Allow an hour.' WHERE id = ${type}`, /Add the reading pack/);
  await set(`UPDATE joining_types SET reading = '', programme = '' WHERE id = ${type}`, /programme needs one line per session/);
  await set(`UPDATE joining_types SET programme = '08:45 A' || char(10) || '09:15 B' || char(10) || '17:00 Close' WHERE id = ${type}`, /does not match the times/);
  await set("UPDATE joining_dates SET venue_id = NULL, start = '' WHERE course_slug = 'sample-famus'", /Choose a venue.*Enter the start time/);
  await set("UPDATE joining_dates SET type_id = NULL WHERE course_slug = 'sample-famus'", /Choose a course type/);
  assert.match(problems(null)[0], /Nothing has been set up/);
  await person(t.env, 'sample-famus', '2030-06-10', 'Ada');
  await courseMailSweep(t.env, at('2030-06-05'));
  assert.equal(joining(t).length, 0);
  assert.equal(parseProgramme('09:00 A\nno time here'), null);
  assert.deepEqual(parseProgramme(' 9.05 - A\n\n10:00 B'), [{ time: '09:05', item: 'A' }, { time: '10:00', item: 'B' }]);
});

test('a reading pack must be in storage before a date can be approved', async () => {
  const t = setup();
  t.env.SHARED_IMAGES.m.clear();
  assert.match((await approve(t, CORE, DEC, at('2026-12-18'))).m, /reading pack file is missing/);
  assert.equal((await gateOf(await row(t.env, CORE, DEC))).ready, false);
});

test('differences from the website are shown as warnings', async () => {
  const t = setup();
  await post(t, { ...CORE2030, course: 'sample-famus@2030-06-10' });
  const w = warnings(await row(t.env, 'sample-famus', '2030-06-10')).join(' ');
  assert.match(w, /calls this course "Sample FAMUS Course"/); assert.match(w, /08:45 to 16:30/); assert.match(w, /different postcode/);
});

// ---------- Sending ----------
test('from 14 days before, at 8 in the morning, once each', async () => {
  const t = setup();
  await core2030(t); await approve(t, CORE, '2030-03-04', at('2030-01-10'));
  await person(t.env, CORE, '2030-03-04', 'Ada'); await person(t.env, CORE, '2030-03-04', 'Bo');
  await courseMailSweep(t.env, at('2030-02-17', 12));
  await courseMailSweep(t.env, at('2030-02-18', 7.5));
  assert.equal(joining(t).length, 0);
  for (let h = 8; h < 20; h++) await courseMailSweep(t.env, at('2030-02-18', h));
  await courseMailSweep(t.env, at('2030-03-03'));
  assert.equal(joining(t).length, 2);
  const link = (m) => m.textbody.match(/course-reading\S+/)[0];
  assert.notEqual(link(joining(t)[0]), link(joining(t)[1]), 'each has their own link');
});

test('a booking inside 14 days gets them straight after the confirmation; an earlier one waits', async () => {
  const t = setup();
  await core2030(t); await approve(t, CORE, '2030-03-04', at('2030-01-10'));
  await withClock(at('2030-02-01'), () => hook(t, 'early', 'plink_core2030'));
  assert.deepEqual(t.out.map((m) => m.subject.split(':')[0]), ['Your place is confirmed']);
  t.out.length = 0;
  await withClock(at('2030-02-27', 23), async () => { await hook(t, 'late', 'plink_core2030'); await hook(t, 'late', 'plink_core2030'); });
  assert.deepEqual(t.out.map((m) => m.subject.split(':')[0]), ['Your place is confirmed', 'Joining instructions']);
  assert.match(t.out[1].textbody, /you told us: Vegan/);
  assert.match(t.out[1].textbody, /please reply by Thursday 28 February/);
  await courseMailSweep(t.env, at('2030-02-28'));
  assert.equal(t.out.filter((m) => m.to[0].email_address.address === 'late@example.com').length, 2, 'not again in the sweep');
});

test('a late booking on a date that is not approved alerts the owner at once and sends nothing', async () => {
  const t = setup();
  await withClock(at('2030-02-27'), () => hook(t, 'late', 'plink_core2030'));
  assert.equal(joining(t).length, 0);
  const a = t.owner.filter((m) => /joining instructions/i.test(m.subject));
  assert.equal(a.length, 1);
  assert.equal(a[0].subject, '1 delegate is waiting for joining instructions: Core Emergency Ultrasound, Monday 4 March 2030');
  assert.match(a[0].textbody, /choose a venue and a course type/);
  assert.match(a[0].textbody, /admin\/joining\/\?date=core-emergency-ultrasound%402030-03-04/);
  // Once the owner sets it up and approves it, the delegate gets it.
  await core2030(t); await approve(t, CORE, '2030-03-04', at('2030-02-27', 11));
  await courseMailSweep(t.env, at('2030-02-27', 12));
  assert.equal(joining(t).length, 1);
});

test('cancelled, absent and refunded delegates get nothing, and nor does anyone after the start', async () => {
  const t = setup(), course = `${CORE}@2030-03-04`;
  await core2030(t); await approve(t, CORE, '2030-03-04', at('2030-01-10'));
  const a = await person(t.env, CORE, '2030-03-04', 'Cancelled');
  await person(t.env, CORE, '2030-03-04', 'Absent'); await person(t.env, CORE, '2030-03-04', 'Refunded', { session: 'cs_r' });
  await t.env.DB.exec("UPDATE course_delegates SET status = 'cancelled' WHERE name = 'Cancelled'; UPDATE course_delegates SET status = 'absent' WHERE name = 'Absent'");
  await t.env.DB.exec("INSERT INTO bookings (course_slug, course_date, source, status, gross_pence, stripe_session) VALUES ('core-emergency-ultrasound', '2030-03-04', 'stripe', 'refunded', 37500, 'cs_r')");
  await courseMailSweep(t.env, at('2030-02-25'));
  assert.equal(joining(t).length, 0);
  // Queued, then cancelled before the sweep; and sent from the console.
  await t.env.DB.prepare("INSERT INTO course_mail (delegate_id, kind) VALUES (?, 'joining')").bind(a).run();
  await courseMailSweep(t.env, at('2030-02-25', 10));
  assert.match((await post(t, { action: 'join_send', course, id: a }, at('2030-02-25'))).m, /has cancelled/);
  assert.equal(joining(t).length, 0);
  // Booked on the day: before the 09:00 start yes, after it no.
  await person(t.env, CORE, '2030-03-04', 'Early bird');
  await courseMailSweep(t.env, at('2030-03-04', 8.5));
  assert.equal(joining(t).length, 1);
  assert.match(joining(t)[0].textbody, /please tell us when you arrive/);
  const late = await person(t.env, CORE, '2030-03-04', 'Too late');
  await courseMailSweep(t.env, at('2030-03-04', 9));
  await t.env.DB.prepare("INSERT INTO course_mail (delegate_id, kind) VALUES (?, 'joining')").bind(late).run();
  await courseMailSweep(t.env, at('2030-03-05'));
  assert.equal(joining(t).length, 1);
  assert.equal((await one(t.env, "SELECT error FROM course_mail WHERE delegate_id = ? AND kind = 'joining'", late)).error, 'The course has started');
  assert.match((await post(t, { action: 'join_send', course, id: late }, at('2030-03-05'))).m, /has started/);
});

test('21 December: delegates 1 to 4 are never mailed, even after approval; a new booking is', async () => {
  const t = setup();
  for (const n of ['One', 'Two', 'Three', 'Four']) await person(t.env, CORE, DEC, n);
  await person(t.env, CORE, '2030-03-04', 'Other date');
  // The migration again, now that the delegates exist, as they do in production.
  const sql = readFileSync(new URL('../migrations/0025_joining_instructions.sql', import.meta.url), 'utf8');
  t.env.DB.db.exec(sql); t.env.DB.db.exec(sql);
  assert.deepEqual((await t.env.DB.prepare('SELECT delegate_id, kind, status, error FROM course_mail ORDER BY delegate_id').all()).results, [1, 2, 3, 4].map((id) => ({ delegate_id: id, kind: 'joining', status: 'sent', error: 'Sent by hand' })));
  await courseMailSweep(t.env, at('2026-12-18'));
  assert.equal(t.owner.filter((m) => /waiting/.test(m.subject)).length, 0, 'nobody is waiting');
  await approve(t, CORE, DEC, at('2026-12-18', 10));
  for (let h = 10; h < 20; h++) await courseMailSweep(t.env, at('2026-12-18', h));
  assert.equal(joining(t).length, 0);
  await withClock(at('2026-12-19'), () => hook(t, 'new', 'plink_1UMBqkCkq8SvrZXBPZy3lGaL'));
  await courseMailSweep(t.env, at('2026-12-20'));
  assert.deepEqual(joining(t).map((m) => m.to[0].email_address.address), ['new@example.com']);
  assert.doesNotMatch(sql, /@/, 'no email address in the migration');
});

test('"Mark as sent by hand" and "Send again" in the console, and when adding a delegate', async () => {
  const t = setup();
  await core2030(t); await approve(t, CORE, '2030-03-04', at('2030-01-10'));
  const id = await person(t.env, CORE, '2030-03-04', 'Ada'), course = `${CORE}@2030-03-04`;
  assert.match((await post(t, { action: 'join_by_hand', course, id }, at('2030-02-20'))).m, /marked as sent by hand/);
  await delegateAdminPost(t.env, form({ action: 'delegate_add', course, name: 'Bo', email: 'bo@example.com', confirm: 'no', joining: 'hand' }));
  await courseMailSweep(t.env, at('2030-02-20'));
  assert.equal(joining(t).length, 0);
  assert.match(await joiningAdminHtml(t.env, new URL(`${ORIGIN}/admin/joining/?date=${course}`), at('2030-02-20')), /Sent by hand/);
  assert.match((await withClock(at('2030-02-20'), () => post(t, { action: 'join_send', course, id }, at('2030-02-20')))).m, /Ada: Joining instructions email sent/);
  assert.equal(joining(t).length, 1);
  assert.match((await post(t, { action: 'join_send', course: 'sample-famus@2030-06-10', id }, at('2030-02-20'))).m, /not on this course date/);
  await post(t, { action: 'join_withdraw', course }, at('2030-02-20'));
  assert.match((await post(t, { action: 'join_send', course, id }, at('2030-02-20'))).m, /approve this date first/);
});

// ---------- Alerts ----------
test('an unapproved date alerts from 21 days, weekly with nobody waiting and at most daily with someone', async () => {
  const t = setup(), alerts = () => t.owner.filter((m) => /joining instructions/i.test(m.subject));
  await famus(t);
  const run = async (from, to) => { for (let d = at(from, 0); d < at(to, 0); d += DAYMS) for (const h of [3, 7.2, 12, 20]) await courseMailSweep(t.env, d + h * HOUR); };
  await run('2030-05-01', '2030-05-20');
  assert.equal(alerts().length, 0);
  await run('2030-05-20', '2030-06-10');
  assert.equal(alerts().length, 3, '21, 14 and 7 days before');
  assert.equal(alerts()[0].subject, 'Joining instructions need your approval: Sample FAMUS Course, Monday 10 June 2030');
  t.owner.length = 0;
  await t.env.DB.exec("DELETE FROM notification_log WHERE key LIKE 'joining%'");
  await person(t.env, 'sample-famus', '2030-06-10', 'Ada');
  await run('2030-05-20', '2030-05-27');
  assert.equal(alerts().length, 1, 'booked, but not yet due');
  await run('2030-05-27', '2030-05-31');
  assert.equal(alerts().length, 5, 'four days late, one a day');
  assert.match(alerts()[4].subject, /^1 delegate is waiting for joining instructions/);
  await approve(t, 'sample-famus', '2030-06-10', at('2030-05-31', 0));
  await run('2030-05-31', '2030-06-03');
  assert.equal(alerts().length, 5);
  assert.equal(joining(t).length, 1);
});

test('a refusal is retried; a final failure and an unanswered send alert the owner once a day', async () => {
  let code = 500;
  const ada = (b) => b.to[0].email_address.address === 'ada@example.com', course = `${CORE}@2030-03-04`;
  const t = setup((b) => (ada(b) ? code : 200)), alerts = (x) => x.owner.filter((m) => /did not reach/.test(m.subject));
  await core2030(t); await approve(t, CORE, '2030-03-04', at('2030-01-10'));
  const id = await person(t.env, CORE, '2030-03-04', 'Ada');
  await courseMailSweep(t.env, at('2030-02-18', 8));
  await courseMailSweep(t.env, at('2030-02-18', 8.5));
  assert.equal(alerts(t).length, 0, 'still being retried');
  for (let i = 2; i < 30; i++) await courseMailSweep(t.env, at('2030-02-18', 8 + i / 2));
  assert.equal((await one(t.env, "SELECT tries FROM course_mail WHERE kind = 'joining'")).tries, 24);
  assert.equal(alerts(t).length, 1);
  assert.match(alerts(t)[0].textbody, /Ada: the email provider refused it/);
  await courseMailSweep(t.env, at('2030-02-19'));
  assert.equal(alerts(t).length, 2, 'the next day');
  code = 200;
  await withClock(at('2030-02-19'), () => post(t, { action: 'join_send', course, id }, at('2030-02-19')));
  await courseMailSweep(t.env, at('2030-02-20'));
  assert.equal(alerts(t).length, 2);
  assert.equal(joining(t).length, 1);
  // No answer: not sent twice, and the owner is told.
  const t2 = setup((b) => (ada(b) ? 0 : 200));
  await core2030(t2); await approve(t2, CORE, '2030-03-04', at('2030-01-10')); await person(t2.env, CORE, '2030-03-04', 'Ada');
  for (let i = 0; i < 5; i++) await courseMailSweep(t2.env, at('2030-02-18', 9 + i));
  assert.deepEqual(await one(t2.env, "SELECT tries, status FROM course_mail WHERE kind = 'joining'"), { tries: 1, status: 'unknown' });
  assert.equal(alerts(t2).length, 1);
  assert.match(alerts(t2)[0].textbody, /may or may not have arrived/);
});

// ---------- The reading pack ----------
test('the reading pack opens only with the delegate\'s own link, and only while they are coming', async () => {
  const t = setup(), open = async (p, method = 'GET') => worker.fetch(new Request(ORIGIN + p, { method }), t.env, t.c);
  await core2030(t); await approve(t, CORE, '2030-03-04', at('2030-01-10'));
  const a = await person(t.env, CORE, '2030-03-04', 'Ada'), b = await person(t.env, CORE, '2030-03-04', 'Bo');
  const pa = await readingPath(t.env, a), pb = await readingPath(t.env, b);
  const r = await open(pa);
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('Content-Type'), 'application/pdf');
  assert.match(r.headers.get('X-Robots-Tag'), /noindex/);
  assert.deepEqual(new Uint8Array(await r.arrayBuffer()), PDF);
  assert.equal((await open(pa, 'HEAD')).status, 200);
  assert.equal((await open(pa, 'POST')).status, 405);
  for (const p of ['/course-reading/', `/course-reading/${a}/`, pa.replace(`/${a}-`, `/${b}-`), (await feedbackPath(t.env, a)).replace('course-feedback', 'course-reading')]) assert.equal((await open(p)).status, 404, p);
  await t.env.DB.prepare("UPDATE course_delegates SET status = 'cancelled' WHERE id = ?").bind(b).run();
  assert.equal((await open(pb)).status, 403);
  // A new pack is used only once it has been approved.
  const up = await packUpload(t.env, new Request(`${ORIGIN}/x`, { method: 'POST', body: '%PDF-1.7 new', headers: { 'X-File-Name': encodeURIComponent('New <pack> "1".pdf') } }), new URL(`${ORIGIN}/admin/joining/pack/?date=${CORE}@2030-03-04`));
  assert.equal(up.ok, true);
  assert.deepEqual(await one(t.env, 'SELECT file_name, bytes FROM joining_packs WHERE id = ?', up.id), { file_name: 'New pack 1.pdf', bytes: 12 });
  assert.equal((await gateOf(await row(t.env, CORE, '2030-03-04'))).state, 'lapsed');
  assert.deepEqual(new Uint8Array(await (await open(pa)).arrayBuffer()), PDF);
  await approve(t, CORE, '2030-03-04', at('2030-02-10'));
  assert.equal(await (await open(pa)).text(), '%PDF-1.7 new');
});

test('an upload must be a PDF under 20 MB for a date or course type that exists', async () => {
  const t = setup(), up = (q, body) => packUpload(t.env, new Request(`${ORIGIN}/x`, { method: 'POST', body }), new URL(`${ORIGIN}/admin/joining/pack/?${q}`));
  assert.match((await up(`date=${CORE}@${DEC}`, 'hello there')).m, /not a PDF/);
  assert.match((await up('date=nothing@2030-01-01', PDF)).m, /Save the course date/);
  assert.match((await up('type=99', PDF)).m, /Save the course date/);
  const big = new Uint8Array(20e6 + 10); big.set(PDF);
  assert.match((await up('type=1', big)).m, /20 MB/);
  assert.equal((await one(t.env, 'SELECT COUNT(*) AS n FROM joining_packs')).n, 1);
  assert.equal((await up('type=1', PDF)).ok, true);
  assert.equal((await one(t.env, 'SELECT pack_id FROM joining_types WHERE id = 1')).pack_id, 2);
});

// ---------- The console: permission and CSRF ----------
test('the console page needs its own permission, and every change needs the CSRF token', async () => {
  globalThis.fetch = async () => new Response('{}');
  const env = await setupEnv();
  const { owner } = await bootstrapOwner(env);
  const link = await addAdmin(owner.b, { username: 'zara', name: 'Zara Manager', role: 'general_manager' });
  advance(31e3);
  const gm = await activateAndEnrol(env, link, 'Quiet harbour evening 2026');
  assert.equal((await gm.b.go('/admin/joining/')).status, 403);
  assert.equal((await gm.b.go('/admin/joining/', { form: { action: 'join_venue', label: 'X' } })).status, 403);
  const page = await owner.b.go('/admin/joining/?venue=new');
  assert.equal(page.status, 200);
  assert.match(page.text, /name="_csrf"/);
  assert.equal((await owner.b.go('/admin/joining/', { form: { action: 'join_venue', label: 'X' }, keepCsrf: false })).status, 403);
  assert.equal((await owner.b.go('/admin/joining/', { form: { action: 'join_venue', label: 'X' }, origin: 'https://evil.example' })).status, 403);
  const n = async () => (await one(env, 'SELECT COUNT(*) AS n FROM joining_venues')).n, before = await n();
  const ok = await owner.b.go('/admin/joining/', { form: { action: 'join_venue', id: '', label: 'New place' } });
  assert.match(ok.to, /^\/admin\/joining\/\?venue=\d+&m=Added/);
  assert.equal(await n(), before + 1);
  assert.equal((await one(env, "SELECT actor_id AS a FROM audit_events WHERE action = 'joining.join_venue'")).a, 'acct1');
  // The upload is a file, not a form: its token is in a header.
  const cookie = [...owner.b.jar].map(([k, v]) => `${k}=${v}`).join('; ');
  const send = async (h) => (await worker.fetch(new Request(`${ORIGIN}/admin/joining/pack/?type=1`, { method: 'POST', body: PDF, headers: { Cookie: cookie, Origin: ORIGIN, 'Content-Type': 'application/pdf', ...h } }), env, { waitUntil() {} })).status;
  assert.equal(await send({}), 403);
  assert.equal(await send({ 'X-WL-CSRF': 'wrong' }), 403);
  assert.equal(await send({ 'X-WL-CSRF': owner.b.csrf, Origin: 'https://evil.example' }), 403);
  assert.equal(await send({ 'X-WL-CSRF': owner.b.csrf }), 200);
  resetClock();
});

test('every form action of the page is declared, with the joining permission', () => {
  const src = readFileSync(new URL('../worker/joining-admin.js', import.meta.url), 'utf8');
  const found = new Set([...src.matchAll(/'(join_[a-z_]+)'/g), ...src.matchAll(/value="(join_[a-z_]+)"/g)].map((m) => m[1]));
  assert.deepEqual([...found].sort(), Object.keys(POST_ROUTES['/admin/joining/']).sort());
  for (const a of found) assert.equal(permissionFor('POST', '/admin/joining/', a), 'joining.manage');
  assert.deepEqual(UPLOADS, { '/admin/joining/pack/': 'join_pack' });
  assert.equal(permissionFor('POST', '/admin/joining/pack/', 'join_pack'), 'joining.manage');
});

test('before migration 0025 everything else carries on', async () => {
  const t = setup();
  t.env.DB = makeEnv({}, { skipMigrations: ['0025_joining_instructions.sql'] }).DB;
  await withClock(at('2030-02-27'), () => hook(t, 'a', 'plink_core2030'));
  await courseMailSweep(t.env, at('2030-03-04', 18));
  assert.deepEqual(t.out.map((m) => m.subject.split(':')[0]), ['Your place is confirmed', 'Your feedback and certificate']);
  assert.match(await joiningAdminHtml(t.env, new URL(`${ORIGIN}/admin/joining/`)), /need migration 0025/);
});

// ---------- The free plan's 50 database calls in one run ----------
test('the busiest half-hourly run stays under 50 database calls', async () => {
  const t = setup();
  await core2030(t); await approve(t, CORE, '2030-03-04', at('2030-01-10'));
  for (let i = 0; i < 25; i++) await person(t.env, CORE, '2030-03-04', `D${i}`);
  for (let i = 0; i < 12; i++) await t.env.DB.prepare("INSERT INTO course_volunteers (course_slug, course_date, course_title, venue, name, email, status) VALUES (?, '2030-03-04', 'T', 'V', ?, ?, 'confirmed')").bind(CORE, `V${i}`, `v${i}@example.com`).run();
  let calls = 0;
  const db = t.env.DB;
  const count = (s) => ({ bind: (...a) => count(s.bind(...a)), first: (c) => { calls++; return s.first(c); }, all: () => { calls++; return s.all(); }, run: () => { calls++; return s.run(); }, _sync: () => s._sync() });
  t.env.DB = { prepare: (q) => count(db.prepare(q)), batch: (s) => { calls++; return db.batch(s); } };
  const seen = {};
  for (const [name, when] of [['joining at 14 days', at('2030-02-18')], ['the 7-day brief', at('2030-02-25')], ['feedback at the finish', at('2030-03-04', 17.5)], ['an unapproved date', at('2030-05-20')]]) {
    calls = 0;
    await courseMailSweep(t.env, when); await volunteerSweep(t.env, when);
    seen[name] = calls;
  }
  for (const [k, n] of Object.entries(seen)) assert.ok(n <= 48, `${k}: ${n} calls (${JSON.stringify(seen)})`);
});
