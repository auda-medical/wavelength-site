-- What each volunteer agreed to when they signed up (owner, 18 December 2026). D1 database: wavelength-volunteers.
-- Additive and safe to run twice: one new table, nothing existing changes. Used by worker/volunteer-consent.js.
-- Saved in the same batch as the volunteers row (worker/index.js saveVolunteer), so no sign-up is kept without it.
-- The wording is the Worker's own (worker/volunteer-terms.json), never text sent by the browser.

-- signup_id: the volunteers row. terms_version: the version of /volunteer-terms/ agreed to. statements: JSON list of
-- { name, text }, every box ticked, word for word. course_date: the last course date chosen ('' for "any date" only).
-- Kept when the sign-up is deleted in the console; volunteerSweep deletes it three years after the course (privacy notice).
CREATE TABLE IF NOT EXISTS volunteer_consents (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  signup_id INTEGER NOT NULL UNIQUE,
  email TEXT NOT NULL,
  terms_version TEXT NOT NULL,
  statements TEXT NOT NULL,
  course_date TEXT NOT NULL DEFAULT '',
  agreed_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS volunteer_consents_email ON volunteer_consents (email);
