// Course delegates (migration 0021, worker/course-delegates.js): one confirmation per paid booking, the feedback link
// after the course and never before, the private form, and a certificate only for people who attended.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeEnv, ctx, ORIGIN } from './helpers/env.mjs';
import worker from '../worker/index.js';
import { signStripe, courseFor } from '../worker/bookings.js';
import { runScheduled, MONITOR_CRON } from '../worker/cron.js';
import { courseMailSweep, feedbackPath, courseFeedbackRoute, delegateAdminPost, delegatesAdminHtml, comingHtml, detailsFromSession, readFeedback } from '../worker/course-delegates.js';
import { compose, joiningBy, courseInfo } from '../worker/course-mail.js';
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

const SECRET = 'whsec_test_secret';
const C = { slug: 'test-course', title: 'Test Ultrasound Course', status: 'open', price: 375, registration: '08:30', end: '17:00', cpdHours: 6, sessions: ['eFAST', 'Vascular access'], dates: [{ date: '2030-03-04', venue: 'Test Hospital', city: 'Kent', address: 'Test Road, Kent', capacity: 25, price: 375, stripeLink: 'x', stripePaymentLink: 'plink_test' }] };
SITE.courses.push(C);
const DAY = Date.parse('2030-03-04T00:00:00Z'), HOUR = 36e5;

// A test environment whose emails land in `out`. status: what the email provider answers (a function of the body).
function setup(status = () => 200) {
  const out = [], owner = [];
  globalThis.fetch = async (url, init) => { const b = JSON.parse(init.body); const s = status(b); if (s === 0) throw new Error('timeout'); if (s === 200) (b.to[0].email_address.address === 'bookings@thewavelength.co.uk' ? owner : out).push(b); return new Response('{}', { status: s }); };
  const env = makeEnv({ STRIPE_WEBHOOK_SECRET: SECRET, ZEPTOMAIL_TOKEN: 'test', ASSETS: { fetch: async () => new Response('<div id="cert-title"></div><div id="feedback-root"></div><div id="cert-root"></div>', { headers: { 'Content-Type': 'text/html' } }) } });
  const jobs = [];
  return { env, out, owner, c: { waitUntil: (p) => jobs.push(p) }, settle: async () => { while (jobs.length) await jobs.shift(); } };
}
const evt = (id, obj = {}, live = true) => ({ id: 'evt_' + id, type: 'checkout.session.completed', livemode: live, data: { object: { id: 'cs_' + id, mode: 'payment', payment_status: 'paid', amount_total: 37500, currency: 'gbp', payment_intent: 'pi_' + id, payment_link: 'plink_test', customer_details: { name: 'CARD HOLDER', email: 'Ada@Example.com' }, collected_information: { individual_name: 'Dr Ada Example' }, ...obj } } });
const hook = async (t, e) => { const raw = JSON.stringify(e); const r = await worker.fetch(new Request(`${ORIGIN}/api/stripe/webhook`, { method: 'POST', headers: { 'Stripe-Signature': await signStripe(SECRET, raw) }, body: raw }), t.env, t.c); await t.settle(); return r; };
const one = (env, q, ...a) => env.DB.prepare(q).bind(...a).first();
const GOOD = { cert_name: 'Dr Ada Example', attended: 'yes', overall: '5', teaching: '5', hands_on: '4', organisation: '4', confidence_before: '2', confidence_after: '4', recommend: '10', went_well: 'Lots of scanning', improve: '', best_session: 'eFAST' };
const form = (o) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.append(k, v); return f; };
const visit = async (t, path, now, data, headers = {}) => { const r = await courseFeedbackRoute(new Request(ORIGIN + path, data ? { method: 'POST', body: form(data), headers } : {}), t.env, t.c, now); await t.settle(); return r; };

test('a paid booking sends one branded confirmation, however often Stripe repeats itself', async () => {
  const t = setup();
  assert.equal((await hook(t, evt('a'))).status, 200);
  await hook(t, evt('a'));
  await hook(t, { ...evt('a'), id: 'evt_again' });
  await courseMailSweep(t.env, DAY - 30 * 24 * HOUR);
  assert.equal(t.out.length, 1);
  const m = t.out[0];
  assert.equal(m.to[0].email_address.address, 'ada@example.com');
  assert.equal(m.from.address, 'bookings@thewavelength.co.uk');
  assert.match(m.htmlbody, /Dear Dr Ada Example/);
  assert.match(m.htmlbody, /Monday 4 March 2030/);
  assert.match(m.htmlbody, /Test Hospital/);
  assert.match(m.htmlbody, /by Monday 18 February/);
  assert.match(m.htmlbody, /\/app\/get\//);
  assert.doesNotMatch(JSON.stringify(await one(t.env, 'SELECT * FROM bookings')), /@/, 'the bookings table still holds no email');
});

test('no confirmation for test mode, an unpaid session or a different Payment Link', async () => {
  const t = setup();
  await hook(t, evt('t', {}, false));
  await hook(t, evt('u', { payment_status: 'unpaid' }));
  await hook(t, evt('o', { payment_link: 'plink_other' }));
  assert.equal(t.out.length, 0);
  assert.equal(courseFor({ payment_link: 'plink_other', amount_total: 37500 }, [C]).how, 'unassigned');
  assert.equal(courseFor({ payment_link: 'plink_new', amount_total: 1, metadata: { course_slug: C.slug, course_date: '2030-03-04' } }, [C]).how, 'metadata');
});

test('a booking whose date the owner assigns later gets its confirmation then', async () => {
  const t = setup();
  await hook(t, evt('o', { payment_link: 'plink_other' }));
  await t.env.DB.prepare('UPDATE bookings SET course_slug = ?, course_date = ?').bind(C.slug, '2030-03-04').run();
  await courseMailSweep(t.env, DAY - 30 * 24 * HOUR);
  assert.equal(t.out.length, 1);
  assert.match(t.out[0].subject, /Your place is confirmed: Test Ultrasound Course, 4 March/);
});

test('a refused sender falls back to the Academy address; a failure is retried; no answer is not', async () => {
  let t = setup((b) => (b.from.address.startsWith('bookings@') ? 500 : 200));
  await hook(t, evt('a'));
  assert.equal(t.out[0].from.address, 'academy@thewavelength.co.uk');
  assert.equal(t.out[0].reply_to[0].address, 'bookings@thewavelength.co.uk');
  let code = 500;
  t = setup(() => code);
  await hook(t, evt('b'));
  assert.equal((await one(t.env, 'SELECT status FROM course_mail')).status, 'failed');
  code = 200;
  await courseMailSweep(t.env, DAY - 30 * 24 * HOUR);
  assert.equal(t.out.length, 1);
  code = 0;
  t = setup(() => code);
  await hook(t, evt('c'));
  code = 200;
  await courseMailSweep(t.env, DAY - 30 * 24 * HOUR);
  assert.equal(t.out.length, 0, 'it may have gone, so it is not sent twice');
  assert.equal((await one(t.env, 'SELECT status FROM course_mail')).status, 'unknown');
});

test('the feedback link goes out at the finish time, once, with one reminder three days later', async () => {
  const t = setup();
  await hook(t, evt('a'));
  t.out.length = 0;
  await courseMailSweep(t.env, DAY + 16.9 * HOUR);
  assert.equal(t.out.length, 0, 'the course has not finished');
  await courseMailSweep(t.env, DAY + 17.1 * HOUR);
  await t.env.DB.prepare("UPDATE course_mail SET sent_at = '2030-03-04 17:06:00' WHERE kind = 'feedback'").run(); // the test clock
  await courseMailSweep(t.env, DAY + 18 * HOUR);
  assert.equal(t.out.length, 1);
  assert.ok(t.out[0].textbody.includes(ORIGIN + (await feedbackPath(t.env, 1))));
  await courseMailSweep(t.env, DAY + 3 * 24 * HOUR);
  assert.equal(t.out.length, 1, 'not yet three days');
  await courseMailSweep(t.env, DAY + 3 * 24 * HOUR + 18 * HOUR);
  await courseMailSweep(t.env, DAY + 6 * 24 * HOUR);
  assert.equal(t.out.length, 2);
  assert.match(t.out[1].subject, /certificate is waiting/);
});

test('absent, refunded and cancelled delegates get neither the form nor a certificate', async () => {
  for (const sql of ["UPDATE course_delegates SET status = 'absent'", "UPDATE bookings SET status = 'refunded'", 'UPDATE bookings SET attended = 0']) {
    const t = setup();
    await hook(t, evt('a'));
    t.out.length = 0;
    await t.env.DB.prepare(sql).run();
    await courseMailSweep(t.env, DAY + 18 * HOUR);
    assert.equal(t.out.length, 0, sql);
    const r = await visit(t, await feedbackPath(t.env, 1), DAY + 18 * HOUR, GOOD);
    assert.equal(r.status, 403, sql);
    assert.equal((await one(t.env, 'SELECT cert_code FROM course_delegates')).cert_code, null);
  }
});

test('the form opens only with the delegate\'s own link, and only from the course day', async () => {
  const t = setup();
  await hook(t, evt('a'));
  const path = await feedbackPath(t.env, 1);
  assert.equal((await visit(t, '/course-feedback/', DAY + 18 * HOUR)).status, 404);
  assert.equal((await visit(t, path.replace('/1-', '/2-'), DAY + 18 * HOUR)).status, 404, "another delegate's number with this signature");
  const last = path.at(-3);
  assert.equal((await visit(t, path.slice(0, -3) + (last === 'A' ? 'B' : 'A') + path.slice(-2), DAY + 18 * HOUR)).status, 404);
  assert.equal((await visit(t, path, DAY - 24 * HOUR)).status, 403, 'before the course');
  const r = await visit(t, path, DAY + 18 * HOUR);
  assert.equal(r.status, 200);
  assert.match(r.headers.get('X-Robots-Tag'), /noindex/);
  assert.equal(r.headers.get('Cache-Control'), 'no-store');
  assert.match(await r.text(), /Send feedback and get my certificate/);
  assert.equal((await worker.fetch(new Request(`${ORIGIN}/course-feedback/`), t.env, t.c)).status, 404, 'routed by the Worker');
});

test('sending the form saves the feedback and emails the certificate, once', async () => {
  const t = setup();
  await hook(t, evt('a'));
  t.out.length = 0;
  const path = await feedbackPath(t.env, 1), now = DAY + 18 * HOUR;
  assert.equal((await visit(t, path, now, { ...GOOD, overall: '' })).status, 422);
  assert.equal((await visit(t, path, now, { ...GOOD, attended: '' })).status, 422);
  assert.equal((await visit(t, path, now, { ...GOOD, cert_name: '张伟' })).status, 422);
  assert.equal((await visit(t, path, now, GOOD, { Origin: 'https://evil.example' })).status, 403);
  assert.equal(t.out.length, 0);
  const r = await visit(t, path, now, GOOD);
  assert.deepEqual([r.status, r.headers.get('Location')], [303, path]);
  await visit(t, path, now, { ...GOOD, overall: '1', cert_name: 'Someone Else' });
  assert.equal(t.out.length, 1);
  const d = await one(t.env, 'SELECT * FROM course_delegates');
  assert.match(d.cert_code, /^WL-CRS-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
  assert.equal(d.cert_name, 'Dr Ada Example');
  assert.equal((await one(t.env, 'SELECT overall FROM course_feedback')).overall, 5);
  const m = t.out[0];
  assert.match(m.subject, /Your certificate of attendance/);
  assert.equal(Buffer.from(m.attachments[0].content, 'base64').subarray(0, 5).toString(), '%PDF-');
  assert.match(m.htmlbody, /Review Wavelength on Google/);
  const thanks = await (await visit(t, path, now)).text();
  assert.match(thanks, /Review Wavelength on Google/);
  await courseMailSweep(t.env, now + 5 * 24 * HOUR);
  assert.equal(t.out.length, 1, 'no feedback request or reminder after the form is in');
  const page = await worker.fetch(new Request(`${ORIGIN}/elearning/certificate/${d.cert_code}/`), t.env, t.c);
  assert.match(await page.text(), /Genuine Wavelength certificate of attendance/);
  const pdf = await worker.fetch(new Request(`${ORIGIN}/elearning/certificate/${d.cert_code}.pdf`), t.env, t.c);
  assert.equal(pdf.headers.get('Content-Type'), 'application/pdf');
  const check = await worker.fetch(new Request(`${ORIGIN}/elearning/verify/?code=${d.cert_code.toLowerCase()}`), t.env, t.c);
  assert.equal(check.headers.get('Location'), `/elearning/certificate/${d.cert_code}/`);
  const none = await worker.fetch(new Request(`${ORIGIN}/elearning/certificate/WL-CRS-AAAA-AAAA/`), t.env, t.c);
  assert.equal(none.headers.get('Location'), '/elearning/verify/?error=1');
});

test('the Google review is offered to everyone, whatever they scored', async () => {
  const t = setup();
  await hook(t, evt('a'));
  t.out.length = 0;
  const low = Object.fromEntries(Object.entries(GOOD).map(([k, v]) => [k, /^\d+$/.test(v) ? '1' : v]));
  await visit(t, await feedbackPath(t.env, 1), DAY + 18 * HOUR, low);
  assert.match(t.out[0].htmlbody, /Review Wavelength on Google/);
});

test('scores outside the scale are refused, and what a delegate types is escaped', async () => {
  assert.ok(readFeedback(form({ ...GOOD, overall: '6' })).error);
  assert.ok(readFeedback(form({ ...GOOD, recommend: '11' })).error);
  assert.equal(readFeedback(form({ ...GOOD, recommend: '0' })).error, '');
  const t = setup();
  await hook(t, evt('a', { collected_information: { individual_name: '<img src=x>' } }));
  assert.doesNotMatch(t.out[0].htmlbody, /<img src=x>/);
  await visit(t, await feedbackPath(t.env, 1), DAY + 18 * HOUR, { ...GOOD, improve: '<script>x</script>' });
  assert.doesNotMatch(await delegatesAdminHtml(t.env, []), /<script>/);
});

test('admin: add a delegate without emailing, resend, mark absent', async () => {
  const t = setup();
  const act = (o) => delegateAdminPost(t.env, form(o));
  const add = { action: 'delegate_add', course: `${C.slug}@2030-03-04`, name: 'Dr Manual', email: 'manual@example.com', confirm: 'no' };
  assert.match(await act(add), /No email was sent/);
  assert.match(await act(add), /already on this course/);
  assert.equal(t.out.length, 0);
  assert.match(await act({ action: 'delegate_send', id: '1', kind: 'confirm' }), /sent/);
  assert.doesNotMatch(t.out[0].textbody, /payment has been received/);
  assert.match(await act({ action: 'delegate_send', id: '1', kind: 'feedback' }), /opens on the day/);
  await act({ action: 'delegate_update', id: '1', name: 'Dr Manual', email: 'manual@example.com', status: 'absent' });
  assert.match(await act({ action: 'delegate_send', id: '1', kind: 'confirm' }), /Not sent/);
  assert.match(await delegatesAdminHtml(t.env, [['a@b', 'A']]), /Dr Manual/);
});

test('joining instructions: two weeks before, or within two working days of a late booking', () => {
  assert.equal(joiningBy('2030-03-04', Date.parse('2030-01-01T12:00:00Z')), 'by Monday 18 February');
  assert.equal(joiningBy('2030-03-04', Date.parse('2030-02-25T12:00:00Z')), 'within two working days');
  assert.equal(compose({ course_slug: 'gone', course_date: '2030-01-01', course_title: 'x' }, 'confirm'), null);
  const real = SITE.courses[0], i = courseInfo(real.slug, real.dates[0].date);
  assert.ok(i.start && i.end && i.address && i.cpd && i.sessions.length, 'the built site gives the emails everything they print');
});

test('before migration 0021 nothing breaks: bookings still record and the sweep does nothing', async () => {
  const env = makeEnv({ STRIPE_WEBHOOK_SECRET: SECRET }, { skipMigrations: ['0021_course_delegates.sql'] });
  const raw = JSON.stringify(evt('a'));
  const r = await worker.fetch(new Request(`${ORIGIN}/api/stripe/webhook`, { method: 'POST', headers: { 'Stripe-Signature': await signStripe(SECRET, raw) }, body: raw }), env, ctx);
  assert.equal((await r.json()).outcome, 'paid');
  assert.deepEqual(await courseMailSweep(env), { sent: 0 });
  assert.match(await delegatesAdminHtml(env, []), /migration 0021/);
});

test('cron: minutes 24 and 54 send course emails, the others check sources', () => {
  const at = (m) => runScheduled({ cron: MONITOR_CRON, scheduledTime: Date.UTC(2030, 0, 1, 10, m) }, { DB: {} }, { waitUntil() {} }, { dailyLifecycle() {}, scheduledNewsletter() {}, monitorRun() {}, courseMail() {} });
  assert.deepEqual([4, 14, 24, 34, 44, 54].map(at), ['source-monitor', 'source-monitor', 'course-mail', 'source-monitor', 'source-monitor', 'course-mail']);
});

// ---------- What delegates tell us for the day (migration 0022) ----------
const ASKED = { custom_fields: [{ key: 'roleworkplace', label: { custom: 'Job title or grade, and workplace' }, text: { value: 'Registrar, Test Hospital' } }, { key: 'registration', label: { custom: 'GMC, NMC or HCPC number' }, text: { value: '7654321' } }, { key: 'notes', label: { custom: 'Dietary requirements or other notes' }, text: { value: 'Vegan & <b>nut allergy</b>' } }], customer_details: { name: 'CARD HOLDER', email: 'ada@example.com', phone: '+447700900123' } };

test('what they type on the payment page reaches the owner at once, the Courses page and their confirmation', async () => {
  const t = setup();
  await hook(t, evt('n', ASKED));
  await hook(t, evt('n', ASKED));
  await hook(t, { ...evt('n', ASKED), id: 'evt_n_again' });
  assert.equal(t.owner.length, 1, 'the owner hears once');
  assert.match(t.owner[0].subject, /New booking: Dr Ada Example \(Vegan/);
  for (const x of [/Vegan &amp; &lt;b&gt;nut allergy/, /Registrar, Test Hospital/, /\+447700900123/, /Monday 4 March 2030/, /£375\.00/, /on this date so far: 1/]) assert.match(t.owner[0].htmlbody, x);
  assert.doesNotMatch(JSON.stringify(t.owner), /7654321/, 'registration numbers stay in Stripe');
  assert.equal((await one(t.env, "SELECT payload FROM notification_log WHERE kind = 'course_booking'")).payload, null, 'the outbox forgets the contents');
  assert.equal(t.out.length, 1);
  assert.match(t.out[0].htmlbody, /you told us: <b[^>]*>Vegan &amp; &lt;b&gt;nut allergy/);
  const page = await comingHtml(t.env, DAY - 30 * 24 * HOUR);
  for (const x of [/1 delegate coming/, /Dr Ada Example:<\/b> Vegan &amp; &lt;b&gt;nut allergy/, /\+447700900123/, /Registrar, Test Hospital/]) assert.match(page, x);
  assert.doesNotMatch(page, /<b>nut/);
});

test('a blank answer is shown as blank, test payments alert nobody, and a booking without a date still alerts', async () => {
  const t = setup();
  await hook(t, evt('b'));
  assert.match(t.owner[0].htmlbody, /notes: left blank/);
  assert.match(await comingHtml(t.env, DAY - 30 * 24 * HOUR), /Left it blank: Dr Ada Example/);
  await hook(t, evt('t', ASKED, false));
  assert.equal(t.owner.length, 1);
  await hook(t, evt('o', { ...ASKED, payment_link: 'plink_other' }));
  assert.match(t.owner[1].htmlbody, /please assign it on the Courses page/);
  assert.deepEqual(detailsFromSession({}), { needs: '', phone: '', role: '' });
});

test('an administrator can add and change what a delegate needs', async () => {
  const t = setup();
  const act = (o) => delegateAdminPost(t.env, form(o));
  await act({ action: 'delegate_add', course: `${C.slug}@2030-03-04`, name: 'Dr Manual', email: 'manual@example.com', confirm: 'no', needs: 'Vegetarian', phone: '1', role: 'Fellow' });
  assert.match(await comingHtml(t.env, DAY - 30 * 24 * HOUR), /Dr Manual:<\/b> Vegetarian/);
  await act({ action: 'delegate_update', id: '1', name: 'Dr Manual', email: 'manual@example.com', status: 'booked' });
  assert.match(await comingHtml(t.env, DAY - 30 * 24 * HOUR), /Vegetarian/, 'a form without the box leaves it alone');
  await act({ action: 'delegate_update', id: '1', name: 'Dr Manual', email: 'manual@example.com', status: 'booked', needs: 'Halal', phone: '2', role: 'Fellow' });
  assert.match(await comingHtml(t.env, DAY - 30 * 24 * HOUR), /Dr Manual:<\/b> Halal/);
  assert.match(await delegatesAdminHtml(t.env, [['a@b', 'A']]), /value="Halal"/);
  await act({ action: 'delegate_update', id: '1', name: 'Dr Manual', email: 'manual@example.com', status: 'cancelled' });
  assert.match(await comingHtml(t.env, DAY - 30 * 24 * HOUR), /No delegates booked/);
});

test('the owner is told who is coming 7 and 3 days before, once each; needs are deleted 30 days after', async () => {
  const t = setup();
  await hook(t, evt('a', ASKED));
  await hook(t, evt('b', { customer_details: { name: 'x', email: 'bo@example.com' }, collected_information: { individual_name: 'Dr Bo' } }));
  // Alerts about the joining instructions (test/joining.test.mjs) are not counted here.
  const briefs = () => t.owner.filter((m) => /coming: /.test(m.subject));
  t.owner.length = 0;
  const day = 24 * HOUR, at9 = DAY + 9 * HOUR;
  await courseMailSweep(t.env, at9 - 8 * day);
  assert.equal(briefs().length, 0);
  await courseMailSweep(t.env, DAY - 7 * day + 5 * HOUR);
  assert.equal(briefs().length, 0, 'not before 7 in the morning');
  for (let i = 0; i < 3; i++) await courseMailSweep(t.env, at9 - 7 * day + i * day);
  assert.equal(briefs().length, 1);
  assert.match(briefs()[0].subject, /^2 delegates coming: Test Ultrasound Course/);
  for (const x of [/Dr Ada Example: Vegan/, /Left it blank: Dr Bo/, /\+447700900123/]) assert.match(briefs()[0].htmlbody, x);
  for (let i = 0; i < 4; i++) await courseMailSweep(t.env, at9 - 3 * day + i * day);
  assert.equal(briefs().length, 2, 'nothing on the course day itself');
  const left = async () => (await one(t.env, 'SELECT COUNT(*) AS n FROM course_delegate_details')).n;
  await courseMailSweep(t.env, at9 + 30 * day);
  assert.equal(await left(), 2);
  await courseMailSweep(t.env, at9 + 31 * day);
  assert.equal(await left(), 0);
  assert.equal((await one(t.env, 'SELECT COUNT(*) AS n FROM course_delegates')).n, 2, 'the attendance record stays');
});

test('before migration 0022 bookings, confirmations and the owner\'s alert still work', async () => {
  const t = setup();
  t.env.DB = makeEnv({}, { skipMigrations: ['0022_course_delegate_details.sql'] }).DB;
  await hook(t, evt('a', ASKED));
  assert.equal(t.out.length, 1);
  assert.match(t.owner[0].htmlbody, /Vegan/);
  assert.match(await comingHtml(t.env, DAY - 30 * 24 * HOUR), /Dr Ada Example/);
  assert.match(await delegatesAdminHtml(t.env, [['a@b', 'A']]), /Dr Ada Example/);
});
