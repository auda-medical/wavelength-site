-- What a delegate tells us for the day (December 2026). D1 database: wavelength-volunteers.
-- Additive and safe to run twice: one new table, nothing existing changes. Used by worker/course-delegates.js.
-- needs: dietary, access or other notes, as typed on the payment page or by an administrator. Kept apart from
-- course_delegates because dietary needs can be sensitive: courseMailSweep deletes the row 30 days after the course.
-- Registration numbers stay in Stripe.
CREATE TABLE IF NOT EXISTS course_delegate_details (
  delegate_id INTEGER PRIMARY KEY,
  needs TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  role TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
