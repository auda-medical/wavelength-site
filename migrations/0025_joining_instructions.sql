-- Automatic joining instructions (owner, 18 December 2026). D1 database: wavelength-volunteers.
-- Additive and safe to run twice: four new tables, their first rows, and course_mail rows recording four emails already
-- sent by hand. Nothing existing changes. Used by worker/joining.js and worker/joining-admin.js.
-- The email for a course date is put together from three layers, all edited at /admin/joining/ without a release:
-- the venue, the course type and the date. Nothing is sent for a date until the owner approves its exact wording.

-- label: the team's own name for the venue, never shown to delegates. name: the bold line in the email.
CREATE TABLE IF NOT EXISTS joining_venues (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  label TEXT NOT NULL,
  name TEXT NOT NULL DEFAULT '',
  address TEXT NOT NULL DEFAULT '',
  by_car TEXT NOT NULL DEFAULT '',
  by_train TEXT NOT NULL DEFAULT '',
  finding_title TEXT NOT NULL DEFAULT '',
  finding TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- A reading pack (PDF). The file is in KV (binding SHARED_IMAGES) under kv_key and never changes: a new file is a new row.
CREATE TABLE IF NOT EXISTS joining_packs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kv_key TEXT NOT NULL UNIQUE,
  file_name TEXT NOT NULL,
  bytes INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- programme: one line per session, "08:30 Registration and coffee". reading: how long the pack takes; blank when the
-- course has no reading pack. pack_id: only a pack that names no date or venue; otherwise the pack goes on the date.
CREATE TABLE IF NOT EXISTS joining_types (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  programme TEXT NOT NULL DEFAULT '',
  reading TEXT NOT NULL DEFAULT '',
  experience TEXT NOT NULL DEFAULT '',
  bring TEXT NOT NULL DEFAULT '',
  scanning TEXT NOT NULL DEFAULT '',
  after TEXT NOT NULL DEFAULT '',
  pack_id INTEGER,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- One row per course date. programme and pack_id replace the course type's when set.
-- approved_hash: SHA-256 of everything the email says, as approved; any later change no longer matches it, so nothing
-- is sent until the date is approved again. approved_pack_id: the pack a delegate's download link opens.
CREATE TABLE IF NOT EXISTS joining_dates (
  course_slug TEXT NOT NULL,
  course_date TEXT NOT NULL,
  venue_id INTEGER,
  type_id INTEGER,
  registration TEXT NOT NULL DEFAULT '',
  start TEXT NOT NULL DEFAULT '',
  finish TEXT NOT NULL DEFAULT '',
  programme TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '',
  pack_id INTEGER,
  approved_hash TEXT,
  approved_at TEXT,
  approved_by TEXT,
  approved_pack_id INTEGER,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (course_slug, course_date)
);

-- The approved email of 14 December 2026, split into its layers. The date is NOT approved here: the owner does that.
INSERT OR IGNORE INTO joining_venues (id, label, name, address, by_car, by_train, finding_title, finding, phone) VALUES (1, 'Darent Valley Hospital',
  'Philip Farrant Education Centre',
  'Darent Valley Hospital, Darenth Wood Road, Dartford, Kent DA2 8DA',
  'There is parking on the hospital site. Follow the signs for parking. The hospital charges £10 for up to 10 hours.',
  'The nearest station is Dartford, with taxis and buses to the hospital. Fastrack bus B stops in the hospital grounds, close to the main entrance.',
  'Finding the Education Centre',
  'Come in through the hospital main entrance and go one floor down. Follow the corridor, and the Education Centre is on your right. If you are not sure of the way, the information desk is on your left as you come in through the main entrance.',
  '+44 7999 777715');
-- The file itself is uploaded to KV by the release launcher. Its cover names the date and venue, so it belongs to the date.
INSERT OR IGNORE INTO joining_packs (id, kv_key, file_name, bytes) VALUES (1, 'course-pack:core-20261221', 'Wavelength-Core-Emergency-Ultrasound-Pre-Course-Reading-21-Dec-2026.pdf', 4300730);
INSERT OR IGNORE INTO joining_types (id, title, programme, reading, experience, bring, scanning, after) VALUES (1, 'Core Emergency Ultrasound',
  '08:30 Registration and coffee
09:00 Welcome, and a short talk on knobology
09:20 Hands-on: machine controls, probe handling and image optimisation
10:15 eFAST: talk, demonstration and scanning
11:15 Coffee
11:30 Abdominal aortic aneurysm: talk and scanning
12:30 Lunch
13:15 Echo in life support
14:30 Tea
14:45 Vascular access: peripheral and central, on phantoms
15:45 Bonus learning
16:10 Open scanning: practise any application with faculty
16:35 Quiz, then logbooks, governance and the sign-off pathway
17:00 Close',
  'Allow about an hour and a half. If you are short of time, read section 1.',
  'You do not need any ultrasound experience.',
  'Please bring your phone.',
  'Lunch and refreshments are provided. You will scan healthy volunteers, and practise vascular access on phantoms.',
  'At the end of the day we will give you a Wavelength USB drive with the course files.');
INSERT OR IGNORE INTO joining_dates (course_slug, course_date, venue_id, type_id, registration, start, finish, pack_id) VALUES ('core-emergency-ultrasound', '2026-12-21', 1, 1, '08:30', '09:00', '17:00', 1);

-- Delegates 1, 2 and 4 had these instructions by hand and delegate 3 is the owner: recorded as sent, so never sent again.
INSERT OR IGNORE INTO course_mail (delegate_id, kind, status, error)
  SELECT id, 'joining', 'sent', 'Sent by hand' FROM course_delegates
  WHERE id IN (1, 2, 3, 4) AND course_slug = 'core-emergency-ultrasound' AND course_date = '2026-12-21';
