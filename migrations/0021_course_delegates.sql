-- Course delegates, their emails and their feedback (December 2026). D1 database: wavelength-volunteers.
-- Additive: three new tables, nothing existing changes. Used by worker/course-delegates.js.
-- A delegate's name and email are kept here so the confirmation, the feedback link and the certificate of attendance
-- can be sent automatically. Dietary notes, registration numbers and phone numbers stay in Stripe.

-- status: booked, absent (did not attend: no feedback link, no certificate), cancelled.
-- course_title, venue, cpd_hours: copied at booking, so a certificate still checks after the date leaves the website.
CREATE TABLE IF NOT EXISTS course_delegates (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  course_slug TEXT NOT NULL DEFAULT '',
  course_date TEXT NOT NULL DEFAULT '',
  course_title TEXT NOT NULL DEFAULT '',
  venue TEXT NOT NULL DEFAULT '',
  cpd_hours REAL,
  name TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT 'stripe',
  stripe_session TEXT UNIQUE,
  status TEXT NOT NULL DEFAULT 'booked' CHECK (status IN ('booked', 'absent', 'cancelled')),
  cert_code TEXT UNIQUE,
  cert_name TEXT,
  cert_issued_on TEXT
);
CREATE INDEX IF NOT EXISTS course_delegates_course ON course_delegates (course_date, course_slug);

-- One row per email kind per delegate. kind: confirm, feedback, reminder, certificate.
-- status: queued, sending, sent, failed (refused: retried), unknown (no answer from the provider: not retried), held.
CREATE TABLE IF NOT EXISTS course_mail (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  delegate_id INTEGER NOT NULL,
  kind TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'queued',
  tries INTEGER NOT NULL DEFAULT 0,
  sent_at TEXT,
  error TEXT,
  UNIQUE (delegate_id, kind)
);
CREATE INDEX IF NOT EXISTS course_mail_status ON course_mail (status, updated_at);

-- One feedback form per delegate. Scores 1 to 5; recommend 0 to 10.
CREATE TABLE IF NOT EXISTS course_feedback (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  delegate_id INTEGER NOT NULL UNIQUE,
  course_slug TEXT NOT NULL,
  course_date TEXT NOT NULL,
  overall INTEGER NOT NULL,
  teaching INTEGER NOT NULL,
  hands_on INTEGER NOT NULL,
  organisation INTEGER NOT NULL,
  reading INTEGER,
  confidence_before INTEGER NOT NULL,
  confidence_after INTEGER NOT NULL,
  recommend INTEGER NOT NULL,
  best_session TEXT NOT NULL DEFAULT '',
  went_well TEXT NOT NULL DEFAULT '',
  improve TEXT NOT NULL DEFAULT '',
  quote_ok INTEGER NOT NULL DEFAULT 0
);
