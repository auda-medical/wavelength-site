// The Volunteer terms and the record of who agreed to them (migration 0024). Owner, 18 December 2026.
// The terms, their version and the sign-up tick boxes live in volunteer-terms.json, shared with build.js.
import TERMS from './volunteer-terms.json';
import { ORIGIN, esc, plainDate, P, A } from './course-mail.js';

export const TERMS_VERSION = TERMS.version;
export const TERMS_URL = ORIGIN + TERMS.path;
const KEEP_YEARS = 3; // privacy notice: three years after the last course date chosen

// Why a form is refused: '1' (a required box is missing), 'terms' (the current terms are not agreed, which is also what
// a page opened before the terms existed or changed sends), or '' when every required box is ticked.
export function consentProblem(form) {
  if (TERMS.required.some((n) => n !== 'confirm_terms' && !form.get(n))) return '1';
  return form.get('confirm_terms') === TERMS.version ? '' : 'terms';
}

// Runs straight after the volunteers INSERT in the same batch. The browser only says which boxes were ticked: the wording is ours.
export function consentStmt(env, form, email, courseDate) {
  const ticked = Object.entries(TERMS.statements).filter(([n]) => form.get(n)).map(([name, text]) => ({ name, text }));
  return env.DB.prepare('INSERT INTO volunteer_consents (signup_id, email, terms_version, statements, course_date) VALUES (last_insert_rowid(), ?, ?, ?, ?)').bind(email, TERMS.version, JSON.stringify(ticked), courseDate || '');
}

// The latest agreement for an email address. By email, so signing up again counts for a place already held. None before 0024.
export async function consentFor(env, email) {
  try { return await env.DB.prepare('SELECT terms_version, agreed_at FROM volunteer_consents WHERE email = ? ORDER BY id DESC LIMIT 1').bind(email).first(); } catch { return null; }
}
// For the console: the latest by email and the one for each sign-up.
export async function consentLists(env) {
  const by = { email: new Map(), signup: new Map() };
  try { for (const c of (await env.DB.prepare('SELECT signup_id, email, terms_version, agreed_at FROM volunteer_consents ORDER BY id').all()).results || []) { by.email.set(c.email, c); by.signup.set(c.signup_id, c); } } catch { /* before 0024 */ }
  return by;
}
export const consentLabel = (c) => (c ? `Terms agreed ${plainDate(String(c.agreed_at).slice(0, 10))} (version ${c.terms_version})` : 'Terms not agreed online');

// Three years after the last course date chosen (or the sign-up, with no date), unless that volunteer has a later course.
export async function sweepConsents(env, today) {
  const cutoff = `${Number(today.slice(0, 4)) - KEEP_YEARS}${today.slice(4)}`;
  try {
    await env.DB.prepare("DELETE FROM volunteer_consents WHERE COALESCE(NULLIF(course_date, ''), substr(agreed_at, 1, 10)) < ? AND NOT EXISTS (SELECT 1 FROM course_volunteers v WHERE (v.signup_id = volunteer_consents.signup_id OR v.email = volunteer_consents.email) AND v.course_date >= ?)").bind(cutoff, cutoff).run();
  } catch (e) { console.warn('volunteer consents', e && e.message); }
}

// ---------- Emails: the receipt says what was agreed and carries the terms in full; the confirmation links to them ----------
const link = `<a href="${TERMS_URL}" style="${A}">Volunteer terms</a>`;
export function termsLine(consent, full = false) {
  if (!consent) return { html: `<div style="${P}">Please read our Volunteer terms before the day: <a href="${TERMS_URL}" style="${A}">${TERMS_URL.replace('https://', '')}</a></div>`, text: `Please read our Volunteer terms before the day: ${TERMS_URL}` };
  const version = `version ${plainDate(consent.terms_version)}`;
  const tail = full && consent.terms_version === TERMS.version ? ' They are at the end of this email in full.' : '';
  return { html: `<div style="${P}">When you signed up, you agreed to our ${link} (${version}).${tail}</div>`, text: `When you signed up, you agreed to our Volunteer terms (${version}): ${TERMS_URL}${tail ? `\n${tail.trim()}` : ''}` };
}
export function termsInFull(consent) {
  if (!consent || consent.terms_version !== TERMS.version) return { html: '', text: '' };
  const head = `Volunteer terms, version ${plainDate(TERMS.version)}`;
  const s = 'margin:0 0 10px 0;font-size:12px;line-height:1.5;color:#5B6878;';
  return {
    html: `<div style="margin:28px 0 0 0;padding-top:20px;border-top:1px solid #DDD8CD;"><div style="margin:0 0 10px 0;font-size:13px;font-weight:bold;color:#0F1E33;">${head}</div>
<div style="${s}">${esc(TERMS.intro)}</div>
${TERMS.clauses.map(([h, t], i) => `<div style="${s}"><b style="color:#0F1E33;">${i + 1}. ${esc(h)}</b> ${esc(t)}</div>`).join('\n')}</div>
`,
    text: `\n\n----------\n${head}\n\n${TERMS.intro}\n\n${TERMS.clauses.map(([h, t], i) => `${i + 1}. ${h} ${t}`).join('\n\n')}`,
  };
}
