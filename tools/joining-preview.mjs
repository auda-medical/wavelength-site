// Writes the joining instructions as HTML and text files to look at. Sends nothing and touches no real database.
//   node --import ./test/helpers/register.mjs tools/joining-preview.mjs <folder>
// 1. Core Emergency Ultrasound at Darent Valley, 21 December 2026, exactly as migration 0025 seeds it.
// 2. SAMPLE DATA ONLY: a made-up FAMUS date at a made-up hospital, to show that nothing carries over between courses.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { makeEnv } from '../test/helpers/env.mjs';
import { SAMPLE } from '../test/fixtures/joining-sample.mjs';
import { composeJoining, oneStmt, problems } from '../worker/joining.js';

const out = process.argv[2];
if (!out) { console.error('Give the folder to write to.'); process.exit(1); }
mkdirSync(out, { recursive: true });
const env = makeEnv();
const insert = async (table, row) => (await env.DB.prepare(`INSERT INTO ${table} (${Object.keys(row).join(', ')}) VALUES (${Object.keys(row).map(() => '?').join(', ')})`).bind(...Object.values(row)).run()).meta.last_row_id;
const { pack_id, ...date } = SAMPLE.date;
await insert('joining_dates', { course_slug: SAMPLE.course.slug, course_date: '2030-06-10', venue_id: await insert('joining_venues', SAMPLE.venue), type_id: await insert('joining_types', SAMPLE.type), ...date, pack_id: pack_id || null });

const LINK = 'https://thewavelength.co.uk/course-reading/example-link/';
for (const [file, slug, day, delegate, now] of [
  ['core-darent-valley', 'core-emergency-ultrasound', '2026-12-21', { name: 'Dr Example', needs: '' }, '2026-12-07T09:00:00Z'],
  ['core-darent-valley-late-booking', 'core-emergency-ultrasound', '2026-12-21', { name: 'Dr Example', needs: 'Vegetarian' }, '2026-12-20T09:00:00Z'],
  ['sample-famus-second-venue', SAMPLE.course.slug, '2030-06-10', { name: 'Dr Sample', needs: '' }, '2030-05-27T09:00:00Z'],
]) {
  const r = await oneStmt(env, slug, day).first(), wrong = problems(r);
  if (wrong.length) { console.error(file, wrong); process.exit(1); }
  const m = composeJoining(delegate, r, { now: Date.parse(now), packUrl: LINK });
  writeFileSync(join(out, `${file}.html`), m.html);
  writeFileSync(join(out, `${file}.txt`), `Subject: ${m.subject}\n\n${m.text}\n`);
  console.log(`${file}: ${m.subject}`);
}
