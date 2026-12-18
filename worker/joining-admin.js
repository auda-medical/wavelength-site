// The console page for joining instructions, /admin/joining/ (worker/index.js): venues, course types, course dates, the
// preview and the one approval that lets a date's emails go. What is sent and when: worker/joining.js.
import SITE from './site-data.json';
import { LIVE, esc, longDate, plainDate, londonNow, courseInfo } from './course-mail.js';
import { joiningReady, oneStmt, fromStmt, gateOf, problems, warnings, started, sendsFrom, composeJoining, parseProgramme, isClock, queueStmts, datePath, sizeText, SEND_DAYS } from './joining.js';
import { sendNow, packResponse, BY_HAND } from './course-delegates.js';

const line = (v, n) => String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);
const text = (v, n) => String(v == null ? '' : v).replace(/\r\n?/g, '\n').replace(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f]/g, ' ').replace(/ +\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim().slice(0, n);
const people = (n) => `${n} ${n === 1 ? 'delegate' : 'delegates'}`;
const opts = (list, cur) => list.map(([k, l]) => `<option value="${esc(k)}"${String(k) === String(cur ?? '') ? ' selected' : ''}>${esc(l)}</option>`).join('');
const H3 = (t) => `<h3 style="margin:32px 0 10px">${t}</h3>`;
const banner = (bad, html) => `<div style="border-left:4px solid ${bad ? '#9B2C2C' : '#2A7F8A'};background:${bad ? '#FBEAEA' : '#EAF4F5'};padding:14px 18px;margin:0 0 18px">${html}</div>`;

// [column, label, hint, kind, optional]. kind: line, area. The labels are what the owner reads, so they say where the text appears.
const VENUE = [
  ['label', 'Name in this console', 'Only you see this, for example "Darent Valley Hospital".', 'line'],
  ['name', 'Venue name', 'The bold line in the email.', 'line'],
  ['address', 'Address with postcode', '', 'area'],
  ['by_car', 'By car', 'Parking, and what it costs.', 'area'],
  ['by_train', 'By train', 'The nearest station, and how to get from it. If there is none, say so.', 'area'],
  ['finding_title', 'Heading for finding the room', 'For example "Finding the Education Centre".', 'line'],
  ['finding', 'How to find the room', 'From the main entrance to the door.', 'area'],
  ['phone', 'Phone for the day', 'For anyone lost or running late.', 'line'],
];
const TYPE = [
  ['title', 'Course title', 'The heading of the email.', 'line'],
  ['programme', 'Programme', 'One line per session, starting with its time: 08:30 Registration and coffee', 'area'],
  ['reading', 'Reading pack: what to tell delegates', 'How long it takes and what to read first. Leave it empty if this course has no reading pack.', 'area', true],
  ['experience', 'Experience needed', 'For example "You do not need any ultrasound experience."', 'area'],
  ['bring', 'What to bring', 'For example "Please bring your phone."', 'area'],
  ['scanning', 'On the day', 'Food and drink, and what delegates will scan.', 'area'],
  ['after', 'At the end of the day', 'Anything they take home. The feedback form and certificate are mentioned for you.', 'area', true],
];
const field = ([k, label, hint, kind, optional], v) => `<label><span>${esc(label)}${optional ? ' (optional)' : ''}${hint ? `<span class="hint">${esc(hint)}</span>` : ''}</span>${kind === 'line' ? `<input name="${k}" maxlength="200" value="${esc(v)}">` : `<textarea name="${k}" maxlength="4000" rows="${k === 'programme' ? 14 : 3}"${k === 'programme' ? '' : ' class="short"'}>${esc(v)}</textarea>`}</label>`;
const read = (f, fields) => Object.fromEntries(fields.map(([k, , , kind]) => [k, kind === 'line' ? line(f.get(k), 200) : text(f.get(k), 4000)]));

const keyOf = (v) => { const m = /^([a-z0-9-]{1,80})@(\d{4}-\d{2}-\d{2})$/.exec(String(v || '')); return m ? { slug: m[1], date: m[2] } : null; };
// A date on the website, or one that has delegates (a past course stays readable after it leaves the website).
async function knownDate(env, v) {
  const k = keyOf(v);
  if (!k) return null;
  const i = courseInfo(k.slug, k.date);
  if (i) return { ...k, title: i.title, info: i };
  const d = await env.DB.prepare('SELECT course_title FROM course_delegates WHERE course_slug = ? AND course_date = ? LIMIT 1').bind(k.slug, k.date).first();
  return d ? { ...k, title: d.course_title, info: null } : null;
}

const STATE = { approved: 'Approved', unapproved: 'Ready for you to approve', lapsed: 'Changed since you approved it: approve it again', incomplete: 'Not finished' };
const packForm = (target, label) => `<div class="form" data-pack="${esc(target)}" style="margin:10px 0 0"><label><span>${esc(label)}<span class="hint">A PDF of up to 20 MB. It is saved as soon as you press Upload.</span></span><input type="file" accept="application/pdf,.pdf"></label><div><button class="btn btn-ghost small" type="button">Upload</button> <span role="status" class="muted"></span></div></div>`;
// The file goes up as the request body, so it is streamed into storage and never parsed (worker/admin/permissions.js UPLOADS).
const PACK_SCRIPT = `<script>document.querySelectorAll('[data-pack]').forEach(function(b){var i=b.querySelector('input'),t=b.querySelector('button'),s=b.querySelector('[role=status]');t.addEventListener('click',function(){var f=i.files[0];if(!f){s.textContent='Choose a PDF first.';return}if(f.size>20e6){s.textContent='That file is over 20 MB.';return}t.disabled=true;s.textContent='Uploading...';var c=document.querySelector('input[name=_csrf]');fetch('/admin/joining/pack/?'+b.dataset.pack,{method:'POST',headers:{'Content-Type':'application/pdf','X-WL-CSRF':c?c.value:'','X-File-Name':encodeURIComponent(f.name)},body:f}).then(function(r){return r.json()}).then(function(r){if(!r.ok)throw new Error(r.m);var u=new URL(location.href);u.searchParams.set('m',r.m);location.href=u}).catch(function(e){t.disabled=false;s.textContent=e.message||'The upload did not work. Try again.'})})})</script>`;

// ---------- Pages ----------
export async function joiningAdminHtml(env, url, now = Date.now()) {
  const q = url.searchParams, m = line(q.get('m'), 400);
  const head = `<h2 class="display" style="font-size:34px;margin:0 0 8px">Joining instructions</h2>${m ? `<p class="form-note" role="status" style="font-weight:600">${esc(m)}</p>` : ''}`;
  const back = '<p><a class="text-link" href="/admin/joining/">All course dates</a></p>';
  if (!(await joiningReady(env))) return `${head}<p class="admin-summary">Joining instructions need migration 0025. It is not applied to this database yet.</p>`;
  if (q.has('venue')) return head + back + (await itemPage(env, 'venue', q.get('venue')));
  if (q.has('type')) return head + back + (await itemPage(env, 'type', q.get('type')));
  if (q.has('date')) return head + back + (await datePage(env, url, q.get('date'), now));
  return head + (await overview(env, now));
}

async function overview(env, now) {
  const today = londonNow(now).day;
  const [rows, counts, venues, types] = (await env.DB.batch([
    fromStmt(env, today),
    env.DB.prepare(`SELECT d.course_slug, d.course_date, MAX(d.course_title) AS title, COUNT(*) AS n, SUM(CASE WHEN m.status = 'sent' THEN 1 ELSE 0 END) AS sent FROM course_delegates d LEFT JOIN course_mail m ON m.delegate_id = d.id AND m.kind = 'joining' WHERE d.course_date >= ? AND ${LIVE} GROUP BY d.course_slug, d.course_date`).bind(today),
    env.DB.prepare('SELECT id, label FROM joining_venues ORDER BY label'),
    env.DB.prepare('SELECT id, title FROM joining_types ORDER BY title'),
  ])).map((x) => x.results || []);
  const dates = new Map();
  for (const c of SITE.courses || []) for (const d of c.dates || []) if (d.date >= today) dates.set(`${c.slug}@${d.date}`, { slug: c.slug, date: d.date, title: c.title, n: 0, sent: 0 });
  for (const c of counts) dates.set(`${c.course_slug}@${c.course_date}`, { slug: c.course_slug, date: c.course_date, title: c.title, n: c.n, sent: c.sent });
  const trs = [];
  for (const c of [...dates.values()].sort((a, b) => a.date.localeCompare(b.date))) {
    const r = rows.find((x) => x.course_slug === c.slug && x.course_date === c.date) || null, g = await gateOf(r);
    trs.push(`<tr><td><b>${esc(c.title)}</b><br>${esc(longDate(c.date))}</td><td>${r && r.v_label ? esc(r.v_label) : '<span class="muted">Venue not chosen</span>'}<br>${r && r.title ? esc(r.title) : '<span class="muted">Course type not chosen</span>'}</td><td>${g.ready ? STATE.approved : `<b style="color:#9B2C2C">${STATE[g.state]}</b>`}</td><td>${c.sent} of ${c.n} sent</td><td><a class="btn btn-ghost small" style="white-space:nowrap" href="${esc(datePath(c.slug, c.date))}">Open</a></td></tr>`);
  }
  const list = (kind, items, name) => (items.length ? `<ul>${items.map((x) => `<li><a class="text-link" href="/admin/joining/?${kind}=${x.id}">${esc(x[name])}</a></li>`).join('')}</ul>` : '<p class="admin-summary">None yet.</p>');
  return `<p class="admin-summary">Each course date uses one venue and one course type. Open a date, choose them, read the preview and press Approve. From ${SEND_DAYS} days before the course every delegate is then emailed automatically, and anyone who books later gets it straight after their confirmation. Nothing is sent for a date you have not approved.</p>
  ${trs.length ? `<div class="table-wrap" style="position:relative"><table class="table admin-table" style="min-width:720px"><thead><tr><th scope="col">Course date</th><th scope="col">Venue and course type</th><th scope="col">Status</th><th scope="col">Delegates</th><th scope="col"><span class="sr">Open</span></th></tr></thead><tbody>${trs.join('')}</tbody></table></div>` : '<p class="admin-summary">No course dates to come. A new date appears here once it is on the website.</p>'}
  ${H3('Venues')}${list('venue', venues, 'label')}<p><a class="btn btn-ghost small" href="/admin/joining/?venue=new">Add a venue</a></p>
  ${H3('Course types')}${list('type', types, 'title')}<p><a class="btn btn-ghost small" href="/admin/joining/?type=new">Add a course type</a></p>`;
}

const KIND = { venue: { table: 'joining_venues', col: 'venue_id', fields: VENUE, word: 'venue', name: 'label' }, type: { table: 'joining_types', col: 'type_id', fields: TYPE, word: 'course type', name: 'title' } };
async function itemPage(env, kind, idText) {
  const K = KIND[kind], id = Number(idText) || 0;
  const row = id ? await env.DB.prepare(`SELECT * FROM ${K.table} WHERE id = ?`).bind(id).first() : null;
  if (!row && idText !== 'new') return `<p class="admin-summary">That ${K.word} was not found.</p>`;
  const used = row ? (await env.DB.prepare(`SELECT course_slug, course_date FROM joining_dates WHERE ${K.col} = ? ORDER BY course_date`).bind(id).all()).results || [] : [];
  const pack = kind === 'type' && row && row.pack_id ? await env.DB.prepare('SELECT * FROM joining_packs WHERE id = ?').bind(row.pack_id).first() : null;
  return `${H3(row ? esc(row[K.name]) : `Add a ${K.word}`)}
  ${used.length ? `<p class="admin-summary">Used for ${used.map((x) => esc(plainDate(x.course_date))).join(', ')}. If you change the wording, any of these dates still to come needs approving again.</p>` : ''}
  <form class="form" method="post" style="max-width:760px"><input type="hidden" name="action" value="${kind === 'venue' ? 'join_venue' : 'join_type'}"><input type="hidden" name="id" value="${row ? row.id : ''}">${K.fields.map((f) => field(f, row ? row[f[0]] : '')).join('')}<div><button class="btn btn-teal small" type="submit">Save</button></div></form>
  ${kind === 'type' && row ? `${H3('Reading pack for every date')}<p class="admin-summary">${pack ? `<a class="text-link" href="/admin/joining/pack/?id=${pack.id}" target="_blank" rel="noopener">${esc(pack.file_name)}</a> (${sizeText(pack.bytes)}).` : 'None.'} Use this only for a pack that does not mention a date or a venue. Otherwise add the pack on the course date.</p>${packForm(`type=${row.id}`, pack ? 'Replace the pack' : 'Add a pack')}${PACK_SCRIPT}` : ''}
  ${row && !used.length ? `${H3(`Delete this ${K.word}`)}<form method="post"><input type="hidden" name="action" value="join_delete"><input type="hidden" name="what" value="${kind}"><input type="hidden" name="id" value="${row.id}"><button class="btn btn-ghost small" type="submit">Delete</button></form>` : ''}`;
}

async function datePage(env, url, key, now) {
  const c = await knownDate(env, key);
  if (!c) return '<p class="admin-summary">That course date was not found.</p>';
  const [one, vs, ts, ps, ds] = (await env.DB.batch([
    oneStmt(env, c.slug, c.date),
    env.DB.prepare('SELECT id, label FROM joining_venues ORDER BY label'),
    env.DB.prepare('SELECT id, title FROM joining_types ORDER BY title'),
    env.DB.prepare('SELECT id, file_name FROM joining_packs ORDER BY id DESC LIMIT 100'),
    env.DB.prepare(`SELECT d.id, d.name, d.email, d.status, (${LIVE}) AS live, m.status AS mail, m.error, m.sent_at, COALESCE(x.needs, '') AS needs FROM course_delegates d LEFT JOIN course_mail m ON m.delegate_id = d.id AND m.kind = 'joining' LEFT JOIN course_delegate_details x ON x.delegate_id = d.id WHERE d.course_slug = ? AND d.course_date = ? ORDER BY d.id`).bind(c.slug, c.date),
  ])).map((x) => x.results || []);
  const r = one[0] || null, g = await gateOf(r), over = started(r || { course_date: c.date }, now), today = londonNow(now).day;
  const complete = !!r && !problems(r).length;
  const live = ds.filter((d) => d.live), due = live.filter((d) => !d.mail || d.mail === 'held');
  const open = today >= sendsFrom(c.date);
  const course = `<input type="hidden" name="course" value="${esc(`${c.slug}@${c.date}`)}">`;
  const next = open ? (due.length ? `${people(due.length)} will get it within about an hour: ${due.map((d) => esc(d.name || d.email)).join(', ')}. Anyone who books later gets it straight after their confirmation.` : 'Nobody is waiting for it now. Anyone who books later gets it straight after their confirmation.')
    : `It goes out on ${esc(longDate(sendsFrom(c.date)))} from 8am${live.length ? `, to the ${people(live.length)} booked so far and anyone who books by then` : ''}. Later bookings get it straight after their confirmation.`;
  const state = over ? banner(false, '<b>This course has started or finished.</b> Nothing more is sent.')
    : g.ready ? banner(false, `<b>Approved</b>${r.approved_by ? ` by ${esc(r.approved_by)}` : ''} on ${esc(plainDate(String(r.approved_at).slice(0, 10)))}. ${next}<form method="post" style="margin:10px 0 0"><input type="hidden" name="action" value="join_withdraw">${course}<button class="btn btn-ghost small" type="submit">Stop sending</button></form>`)
      : banner(true, `<b>${STATE[g.state]}.</b> Nothing is being sent for this date.${g.problems.length ? `<ul style="margin:8px 0 0">${g.problems.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : ' Read the preview below, then press Approve.'}`);
  const warn = over ? [] : warnings(r);

  const i = c.info, val = (k, d) => (r ? r[k] : d) || '';
  const form = `<form class="form" method="post" style="max-width:760px"><input type="hidden" name="action" value="join_date">${course}
    <label>Venue<select name="venue_id"><option value="">Choose a venue</option>${opts(vs.map((v) => [v.id, v.label]), r && r.venue_id)}</select></label>
    <label>Course type<select name="type_id"><option value="">Choose a course type</option>${opts(ts.map((t) => [t.id, t.title]), r && r.type_id)}</select></label>
    ${[['registration', 'Registration opens', i ? i.start : ''], ['start', 'Teaching starts', ''], ['finish', 'Finish', i ? i.end : '']].map(([k, l, d]) => `<label>${l}<input name="${k}" type="time" value="${esc(val(k, d))}"></label>`).join('')}
    <label><span>Extra note (optional)<span class="hint">Only for this date. It appears under the date and venue.</span></span><textarea name="note" class="short" maxlength="2000" rows="2">${esc(val('note'))}</textarea></label>
    <label><span>Programme for this date (optional)<span class="hint">Leave it empty to use the programme of the course type.</span></span><textarea name="programme" class="short" maxlength="4000" rows="3">${esc(val('programme'))}</textarea></label>
    <label>Reading pack<select name="pack_id"><option value="">${r && r.t_pack_id ? 'The pack of the course type' : 'No pack chosen'}</option>${opts(ps.map((p) => [p.id, p.file_name]), r && r.pack_id)}</select></label>
    <div><button class="btn btn-teal small" type="submit">Save</button></div></form>
    <p><a class="text-link" href="/admin/joining/?venue=${r && r.venue_id ? r.venue_id : 'new'}">${r && r.venue_id ? 'Edit this venue' : 'Add a venue'}</a> · <a class="text-link" href="/admin/joining/?type=${r && r.type_id ? r.type_id : 'new'}">${r && r.type_id ? 'Edit this course type' : 'Add a course type'}</a></p>
    ${r ? packForm(`date=${encodeURIComponent(`${c.slug}@${c.date}`)}`, 'Upload a new reading pack for this date') + PACK_SCRIPT : '<p class="admin-summary">Save this first. Then you can upload a reading pack for this date.</p>'}`;

  const as = ds.find((d) => String(d.id) === url.searchParams.get('as')) || null;
  let preview = '<p class="admin-summary">The preview appears here when everything above is filled in.</p>';
  if (complete) {
    const msg = composeJoining(as || { name: 'Dr Example', needs: '' }, r, { now, packUrl: r.reading && r.p_id ? `${url.origin}/admin/joining/pack/?id=${r.p_id}` : '' });
    preview = `<p class="admin-summary">${as ? `This is the email for <b>${esc(as.name || as.email)}</b>.` : 'This is the email, with an example name. The greeting, the dietary line and the reply-by date are set for each delegate: choose "Preview" beside a name below to see theirs.'}${r.reading ? ' The reading pack button opens your copy here. In the real email it is the delegate\'s own link.' : ''}</p>
    <p class="admin-summary"><b>Subject:</b> ${esc(msg.subject)}</p>
    <iframe title="Preview of the joining instructions" sandbox="allow-popups allow-popups-to-escape-sandbox" srcdoc="${esc(msg.html.replace('<head>', '<head><base target="_blank">'))}" style="width:100%;max-width:700px;height:900px;border:1px solid var(--line);border-radius:10px;background:#EDEAE3"></iframe>
    ${!over && !g.ready ? `<form method="post" style="margin:18px 0 0"><input type="hidden" name="action" value="join_approve">${course}<input type="hidden" name="hash" value="${g.hash}"><p class="admin-summary"><b>When you approve:</b> ${next}</p><button class="btn btn-teal" type="submit">Approve</button></form>` : ''}`;
  }

  const rows = ds.map((d) => {
    const said = !d.mail ? (d.live ? 'Not sent yet' : 'Not coming, so not sent')
      : d.mail === 'sent' ? (d.sent_at ? `Sent ${esc(String(d.sent_at).slice(0, 16))}` : esc(d.error || 'Sent'))
        : d.mail === 'queued' || d.mail === 'sending' ? 'Queued'
          : d.mail === 'held' ? `Waiting: ${esc(d.error)}`
            : `<b style="color:#9B2C2C">${d.mail === 'unknown' ? 'No answer from the email provider: it may have arrived' : 'Failed'}</b>${d.error && d.mail === 'failed' ? `: ${esc(d.error)}` : ''}`;
    const act = (button) => `<form method="post" style="display:inline">${course}<input type="hidden" name="id" value="${d.id}">${button}</form>`;
    const send = d.live && g.ready && !over && d.mail !== 'sending', hand = d.live && !over && d.mail !== 'sending' && !(d.mail === 'sent' && !d.sent_at);
    return `<tr><td><b>${esc(d.name || d.email)}</b><br>${esc(d.email)}</td><td>${said}</td><td><div class="actions">${send ? act(`<input type="hidden" name="action" value="join_send"><button class="btn btn-ghost small" type="submit">${d.mail === 'sent' || d.mail === 'unknown' ? 'Send again' : 'Send now'}</button>`) : ''}${hand ? act('<input type="hidden" name="action" value="join_by_hand"><button class="btn btn-ghost small" type="submit">Mark as sent by hand</button>') : ''}${complete ? `<a class="text-link" href="${esc(datePath(c.slug, c.date))}&amp;as=${d.id}#preview">Preview</a>` : ''}</div></td></tr>`;
  }).join('');
  return `${H3(`${esc(c.title)}, ${esc(longDate(c.date))}`)}${state}
  ${warn.length ? banner(true, `<b>Please check:</b><ul style="margin:8px 0 0">${warn.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>`) : ''}
  ${H3('1. Set up this date')}${form}
  <div id="preview">${H3('2. Read the email and approve it')}${preview}</div>
  ${H3('3. Who has had it')}${rows ? `<div class="table-wrap" style="position:relative"><table class="table admin-table" style="min-width:620px"><thead><tr><th scope="col">Delegate</th><th scope="col">Joining instructions</th><th scope="col"><span class="sr">Actions</span></th></tr></thead><tbody>${rows}</tbody></table></div>` : '<p class="admin-summary">Nobody has booked this date yet.</p>'}`;
}

// ---------- Saving ----------
// Dates still to come whose approval no longer matches after an edit, named so the owner knows what to do next.
async function lapsed(env, now) {
  const out = [];
  for (const r of (await fromStmt(env, londonNow(now).day).all()).results || []) if (r.approved_hash && !(await gateOf(r)).ready) out.push(plainDate(r.course_date));
  return out.length ? ` Approve ${out.join(' and ')} again: nothing is sent until you do.` : '';
}
// Returns { m: message, to: page }.
export async function joiningAdminPost(env, f, by, now = Date.now()) {
  if (!(await joiningReady(env))) return { m: 'Joining instructions need migration 0025.' };
  const action = String(f.get('action') || ''), id = Number(f.get('id')) || 0;

  if (action === 'join_venue' || action === 'join_type') {
    const kind = action === 'join_venue' ? 'venue' : 'type', K = KIND[kind], v = read(f, K.fields), cols = K.fields.map((x) => x[0]);
    const here = `/admin/joining/?${kind}=${id || 'new'}`;
    if (!v[K.name]) return { m: kind === 'venue' ? 'Not saved. Give the venue a name in this console.' : 'Not saved. Give the course type a title.', to: here };
    if (kind === 'type' && v.programme && !parseProgramme(v.programme)) return { m: 'Not saved. Start every programme line with its time, for example: 08:30 Registration and coffee', to: here };
    if (id) {
      const r = await env.DB.prepare(`UPDATE ${K.table} SET ${cols.map((c) => `${c} = ?`).join(', ')}, updated_at = datetime('now') WHERE id = ?`).bind(...cols.map((c) => v[c]), id).run();
      if (!r.meta.changes) return { m: `That ${K.word} was not found.` };
      return { m: `Saved.${await lapsed(env, now)}`, to: here };
    }
    const r = await env.DB.prepare(`INSERT INTO ${K.table} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`).bind(...cols.map((c) => v[c])).run();
    return { m: `Added. Open a course date to use this ${K.word}.`, to: `/admin/joining/?${kind}=${r.meta.last_row_id}` };
  }
  if (action === 'join_delete') {
    const what = String(f.get('what')), K = what === 'venue' || what === 'type' ? KIND[what] : null;
    if (!K || !id) return { m: 'Nothing was deleted.' };
    const r = await env.DB.prepare(`DELETE FROM ${K.table} WHERE id = ? AND NOT EXISTS (SELECT 1 FROM joining_dates WHERE ${K.col} = ?)`).bind(id, id).run();
    return { m: r.meta.changes ? 'Deleted.' : `Not deleted: a course date uses this ${K.word}.` };
  }

  const c = await knownDate(env, f.get('course'));
  if (!c) return { m: 'That course date was not found.' };
  const to = datePath(c.slug, c.date);
  if (action === 'join_date') {
    const has = async (table, n) => (n && (await env.DB.prepare(`SELECT id FROM ${table} WHERE id = ?`).bind(n).first()) ? n : null);
    const programme = text(f.get('programme'), 4000), time = (k) => { const t = line(f.get(k), 5); return isClock(t) ? t : ''; };
    if (programme && !parseProgramme(programme)) return { m: 'Not saved. Start every programme line with its time, for example: 08:30 Registration and coffee', to };
    const v = [await has('joining_venues', Number(f.get('venue_id'))), await has('joining_types', Number(f.get('type_id'))), time('registration'), time('start'), time('finish'), programme, text(f.get('note'), 2000), await has('joining_packs', Number(f.get('pack_id')))];
    await env.DB.prepare("INSERT INTO joining_dates (course_slug, course_date, venue_id, type_id, registration, start, finish, programme, note, pack_id) VALUES (?,?,?,?,?,?,?,?,?,?) ON CONFLICT (course_slug, course_date) DO UPDATE SET venue_id = excluded.venue_id, type_id = excluded.type_id, registration = excluded.registration, start = excluded.start, finish = excluded.finish, programme = excluded.programme, note = excluded.note, pack_id = excluded.pack_id, updated_at = datetime('now')").bind(c.slug, c.date, ...v).run();
    const g = await gateOf(await oneStmt(env, c.slug, c.date).first());
    return { m: `Saved.${g.ready ? '' : g.problems.length ? ' Some things are still missing: see the list below.' : ' Now read the preview and press Approve.'}`, to };
  }
  const r = await oneStmt(env, c.slug, c.date).first();
  const g = await gateOf(r);
  if (action === 'join_withdraw') {
    await env.DB.prepare('UPDATE joining_dates SET approved_hash = NULL, approved_at = NULL, approved_by = NULL WHERE course_slug = ? AND course_date = ?').bind(c.slug, c.date).run();
    return { m: 'Stopped. Nothing more is sent for this date until you approve it again.', to };
  }
  if (started(r || { course_date: c.date }, now)) return { m: 'This course has started, so nothing more is sent.', to };
  if (action === 'join_approve') {
    if (g.problems.length) return { m: 'Not approved. Some things are still missing: see the list below.', to };
    // Approves exactly what was on the screen: if anything changed since the preview was opened, it must be read again.
    if (String(f.get('hash') || '') !== g.hash) return { m: 'Not approved: the wording changed while this page was open. Please read the new preview.', to };
    const pack = r.reading ? r.p_id : null;
    if (pack && !(await packStored(env, r.kv_key))) return { m: 'Not approved: the reading pack file is missing. Upload it again below, then approve.', to };
    const open = londonNow(now).day >= sendsFrom(c.date);
    await env.DB.batch([
      env.DB.prepare('UPDATE joining_dates SET approved_hash = ?, approved_at = ?, approved_by = ?, approved_pack_id = ? WHERE course_slug = ? AND course_date = ?').bind(g.hash, new Date(now).toISOString(), line(by, 120), pack, c.slug, c.date),
      ...(open ? queueStmts(env, c.slug, c.date) : []),
    ]);
    return { m: open ? 'Approved. Delegates who are waiting will get it within about an hour, and later bookings get it straight away.' : `Approved. It goes out on ${longDate(sendsFrom(c.date))}.`, to };
  }
  if (action === 'join_send' || action === 'join_by_hand') {
    const d = await env.DB.prepare(`SELECT d.id, d.name, d.email, (${LIVE}) AS live FROM course_delegates d WHERE d.id = ? AND d.course_slug = ? AND d.course_date = ?`).bind(id, c.slug, c.date).first();
    if (!d) return { m: 'That delegate is not on this course date.', to };
    const who = d.name || d.email;
    if (action === 'join_by_hand') { await env.DB.prepare(BY_HAND).bind(id).run(); return { m: `${who} is marked as sent by hand, and will not be emailed automatically.`, to }; }
    if (!d.live) return { m: `Not sent: ${who} has cancelled, been refunded or is marked absent.`, to };
    if (!g.ready) return { m: 'Not sent: approve this date first.', to };
    return { m: `${who}: ${await sendNow(env, id, 'joining')}`, to };
  }
  return { m: '', to };
}

// ---------- Reading packs (KV) ----------
const MAX_PACK = 20e6;
async function packStored(env, key) {
  const s = env.SHARED_IMAGES ? await env.SHARED_IMAGES.get(key, 'stream') : null;
  if (s) await s.cancel();
  return !!s;
}
export async function packView(env, url) {
  const p = (await joiningReady(env)) ? await env.DB.prepare('SELECT * FROM joining_packs WHERE id = ?').bind(Number(url.searchParams.get('id')) || 0).first() : null;
  return (p && env.SHARED_IMAGES && (await packResponse(env, p))) || new Response('That reading pack was not found.', { status: 404, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
}
// ?date=<slug>@<date> or ?type=<id>. The body is the PDF itself, streamed to KV; each upload is a new file and row.
export async function packUpload(env, req, url) {
  const no = (m) => ({ ok: false, m });
  if (!(await joiningReady(env)) || !env.SHARED_IMAGES) return no('Reading packs need migration 0025 and file storage.');
  const type = Number(url.searchParams.get('type')) || 0, c = type ? null : await knownDate(env, url.searchParams.get('date'));
  const target = type ? await env.DB.prepare('SELECT id FROM joining_types WHERE id = ?').bind(type).first() : c && (await env.DB.prepare('SELECT course_date FROM joining_dates WHERE course_slug = ? AND course_date = ?').bind(c.slug, c.date).first());
  if (!target) return no('Save the course date or the course type first, then upload its pack.');
  if (Number(req.headers.get('Content-Length')) > MAX_PACK) return no('That file is over 20 MB.');
  if (!req.body) return no('Choose a PDF first.');
  const reader = req.body.getReader();
  let first = new Uint8Array(0), ended = false;
  while (first.length < 5 && !ended) {
    const x = await reader.read();
    ended = x.done;
    if (x.value) { const j = new Uint8Array(first.length + x.value.length); j.set(first); j.set(x.value, first.length); first = j; }
  }
  if (new TextDecoder().decode(first.subarray(0, 5)) !== '%PDF-') { await reader.cancel().catch(() => {}); return no('That file is not a PDF.'); }
  let bytes = first.length;
  if (bytes > MAX_PACK) { await reader.cancel().catch(() => {}); return no('That file is over 20 MB.'); }
  const body = new ReadableStream({
    start(ctl) { ctl.enqueue(first); },
    async pull(ctl) {
      const x = await reader.read();
      if (x.done) { ctl.close(); return; }
      bytes += x.value.length;
      if (bytes > MAX_PACK) { await reader.cancel().catch(() => {}); ctl.error(new Error('too large')); return; }
      ctl.enqueue(x.value);
    },
  });
  const key = `course-pack:${crypto.randomUUID()}`;
  try { await env.SHARED_IMAGES.put(key, body); } catch (e) { console.warn('reading pack', e && e.message); return no('The file could not be saved. Check it is under 20 MB and try again.'); }
  let name = '';
  try { name = decodeURIComponent(req.headers.get('X-File-Name') || ''); } catch { name = ''; }
  name = `${line(name, 200).replace(/\.pdf$/i, '').replace(/[^\w .()-]/g, '').trim().slice(0, 110) || 'Wavelength-reading-pack'}.pdf`;
  const r = await env.DB.prepare('INSERT INTO joining_packs (kv_key, file_name, bytes) VALUES (?, ?, ?)').bind(key, name, bytes).run();
  const id = r.meta.last_row_id;
  if (type) await env.DB.prepare("UPDATE joining_types SET pack_id = ?, updated_at = datetime('now') WHERE id = ?").bind(id, type).run();
  else await env.DB.prepare("UPDATE joining_dates SET pack_id = ?, updated_at = datetime('now') WHERE course_slug = ? AND course_date = ?").bind(id, c.slug, c.date).run();
  return { ok: true, id, m: `The reading pack is saved.${await lapsed(env, Date.now())}` };
}
