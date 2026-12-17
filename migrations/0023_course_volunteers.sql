-- Volunteer scanning models on a course date (December 2026). D1 database: wavelength-volunteers.
-- Additive and safe to run twice: five new tables, nothing existing changes. Used by worker/course-volunteers.js.
-- The existing `volunteers` table keeps every sign-up as before (contact details, notes, "any date"); a sign-up that
-- chooses a course date also gets one course_volunteers row per date, which the team confirms, puts on the reserve
-- list or declines in the admin console (/admin/volunteers/). After the course a confirmed volunteer gets a feedback
-- link, and a Certificate of Attendance (Volunteer) when the form comes back. No CPD hours, no health information.

-- status: requested (waiting for the team), confirmed, reserve, declined, absent (did not come: no feedback link,
-- no certificate), cancelled. course_title and venue: copied at sign-up, so a certificate still checks after the
-- date leaves the website. signup_id: the volunteers row of the same sign-up (NULL when added by an administrator).
CREATE TABLE IF NOT EXISTS course_volunteers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  signup_id INTEGER,
  course_slug TEXT NOT NULL,
  course_date TEXT NOT NULL,
  course_title TEXT NOT NULL DEFAULT '',
  venue TEXT NOT NULL DEFAULT '',
  name TEXT NOT NULL DEFAULT '',
  first_name TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL,
  phone TEXT NOT NULL DEFAULT '',
  role TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL DEFAULT 'form',
  notes TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'requested' CHECK (status IN ('requested', 'confirmed', 'reserve', 'declined', 'absent', 'cancelled')),
  decided_at TEXT,
  cert_code TEXT UNIQUE,
  cert_name TEXT,
  cert_issued_on TEXT,
  UNIQUE (course_slug, course_date, email)
);
CREATE INDEX IF NOT EXISTS course_volunteers_course ON course_volunteers (course_date, course_slug, status);

-- How many volunteers a course date needs. No row: the default in worker/course-volunteers.js.
-- first_name: for "Dear Sarah" in the volunteer's emails (from the form; the first word of the name when added by hand).
-- notes: "Anything you would like us to know in advance", copied from the sign-up or typed by an administrator.

-- Dietary and access requirements a volunteer tells us (owner, 17 Dec 2026). Kept apart from course_volunteers because they
-- can be sensitive (a food allergy): volunteerSweep deletes the row 31 days after the course, as courseMailSweep does for
-- delegates (course_delegate_details, migration 0022).
CREATE TABLE IF NOT EXISTS course_volunteer_details (
  volunteer_id INTEGER PRIMARY KEY,
  needs TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS course_volunteer_places (
  course_slug TEXT NOT NULL,
  course_date TEXT NOT NULL,
  places INTEGER NOT NULL,
  PRIMARY KEY (course_slug, course_date)
);

-- One row per email kind per volunteer. kind: received, confirm, reserve, feedback, reminder, certificate.
-- status as course_mail: queued, sending, sent, failed (retried), unknown (not retried), held.
CREATE TABLE IF NOT EXISTS course_volunteer_mail (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  volunteer_id INTEGER NOT NULL,
  kind TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'queued',
  tries INTEGER NOT NULL DEFAULT 0,
  sent_at TEXT,
  error TEXT,
  UNIQUE (volunteer_id, kind)
);
CREATE INDEX IF NOT EXISTS course_volunteer_mail_status ON course_volunteer_mail (status, updated_at);

-- One feedback form per volunteer. Scores 1 to 5. chaperone: offered, not_offered, not_sure. concerns: 0 or 1.
-- again: yes, maybe, no. flagged: 1 when the answers raised a concern (the owner was emailed at once).
CREATE TABLE IF NOT EXISTS course_volunteer_feedback (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  volunteer_id INTEGER NOT NULL UNIQUE,
  course_slug TEXT NOT NULL,
  course_date TEXT NOT NULL,
  overall INTEGER NOT NULL,
  explained INTEGER NOT NULL,
  dignity INTEGER NOT NULL,
  consent INTEGER NOT NULL,
  comfort INTEGER NOT NULL,
  chaperone TEXT NOT NULL DEFAULT '',
  concerns INTEGER NOT NULL DEFAULT 0,
  concerns_text TEXT NOT NULL DEFAULT '',
  again TEXT NOT NULL DEFAULT '',
  comments TEXT NOT NULL DEFAULT '',
  quote_ok INTEGER NOT NULL DEFAULT 0,
  flagged INTEGER NOT NULL DEFAULT 0
);
