// FUSIC signposting (1 Dec 2026). The Intensive Care Society's FUSIC lead wrote on 30 Nov 2026: FUSIC accepts no
// electronic logbook and endorses no third-party tool; guides should only signpost to the ICS FUSIC pages; no copies
// of or links to ICS documents; no claim that FEEL or BSE courses count automatically; a clear non-endorsement
// statement on the guide, the site footer and the app. Reads the built pages (node build.js first).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import path from 'node:path';

const ROOT = new URL('../', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
const DIST = path.join(ROOT, 'dist');
const read = (p) => readFileSync(path.join(ROOT, p), 'utf8');
const text = (html) => html.replace(/<script[\s\S]*?<\/script>/g, ' ').replace(/<[^>]+>/g, ' ').replace(/&#39;/g, "'").replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/\s+/g, ' ');
const LB = JSON.parse(read('data/logbook.json'));

test('no page or source says FEEL or BSE courses count for FUSIC', () => {
  const srcs = ['build.js', ...readdirSync(path.join(ROOT, 'content/guides')).filter((f) => f.endsWith('.md')).map((f) => 'content/guides/' + f)];
  for (const f of srcs) assert.doesNotMatch(read(f), /(FEEL|BSE)[^.]{0,60}count[^.]{0,40}FUSIC/i, f);
});

test('the FUSIC guide only signposts: official ICS links, no ICS documents, the non-endorsement statement', () => {
  const g = read('content/guides/fusic-accreditation.md');
  assert.doesNotMatch(g, /ics\.ac\.uk\/asset\//, 'no direct links to ICS documents');
  assert.doesNotMatch(g, /\|.*\|.*\|/, 'no requirement tables');
  assert.match(g, /not endorsed or approved by FUSIC or the Intensive Care Society/);
  assert.match(g, /FUSIC does not currently accept any electronic logbook/);
  assert.match(g, /contact the Intensive Care Society/);
  for (const m of ['heart', 'lung', 'abdomen', 'dvt', 'vascular', 'hd']) assert.ok(g.includes(`https://ics.ac.uk/product/fusic-${m}.html`), m);
  const page = text(readFileSync(path.join(DIST, 'guides/fusic-accreditation/index.html'), 'utf8'));
  assert.match(page, /not endorsed or approved by FUSIC or the Intensive Care Society/);
});

test('no guide links to ICS documents, and the FUSIC one-page summary is gone with a redirect', () => {
  for (const f of readdirSync(path.join(ROOT, 'content/guides')).filter((x) => x.endsWith('.md'))) assert.doesNotMatch(read('content/guides/' + f), /ics\.ac\.uk\/asset\//, f);
  assert.ok(!existsSync(path.join(ROOT, 'content/guides/at-a-glance/fusic-accreditation.md')));
  assert.ok(!existsSync(path.join(DIST, 'guides/fusic-accreditation/at-a-glance/index.html')));
  assert.ok(!existsSync(path.join(DIST, 'assets/guides/fusic-accreditation-at-a-glance.pdf')));
  assert.match(readFileSync(path.join(DIST, '_redirects'), 'utf8'), /^\/guides\/fusic-accreditation\/at-a-glance\/ \/guides\/fusic-accreditation\/ 301$/m);
});

test('the comparison and logbook guides give no FUSIC requirements', () => {
  for (const f of ['content/guides/pocus-accreditation.md', 'content/guides/ultrasound-logbook.md']) {
    const s = read(f);
    assert.doesNotMatch(s, /^\|.*\| FUSIC \|$/m, f + ': no FUSIC column in a comparison table');
    assert.doesNotMatch(s, /^\|---\|---\|---\|---\|$/m, f + ': table separators match the columns');
    assert.doesNotMatch(s, /FUSIC[^.\n]{0,80}(12-month|10%|healthy volunteers|minimum of ten)/i, f + ': no FUSIC counting rules');
    assert.match(s, /https:\/\/ics\.ac\.uk\/learning\/fusic\.html/, f + ': signposts the ICS FUSIC pages');
  }
});

test('the site footer names FUSIC and the Intensive Care Society as not endorsing Wavelength, in every language', () => {
  assert.match(text(readFileSync(path.join(DIST, 'index.html'), 'utf8')), /not run or endorsed by the NHS, Dartford and Gravesham NHS Trust, RCEM, FAMUS, FUSIC, the Intensive Care Society or EUSEM/);
  for (const f of readdirSync(path.join(ROOT, 'data/i18n')).filter((x) => /^site\.\w+\.json$/.test(x))) {
    const j = JSON.parse(read('data/i18n/' + f));
    assert.match(j.chrome.independence, /FUSIC/, f);
    assert.match(j.chrome.independence, /Intensive Care Society/, f);
    assert.doesNotMatch(j.home.description + j.app.description, /FUSIC/, f + ': not in search descriptions');
  }
});

test('the app has no FUSIC export layout; the FUSIC tracker says it is personal and not accepted', () => {
  assert.ok(!LB.destinations.some((d) => d.id === 'fusic' || /FUSIC/.test(JSON.stringify(d))), 'no FUSIC destination');
  const pw = LB.pathways.find((p) => p.id === 'fusic');
  assert.match(pw.desc, /not endorsed by FUSIC or the Intensive Care Society/);
  assert.match(pw.desc, /FUSIC does not accept logbook output from this app/);
  for (const f of readdirSync(path.join(ROOT, 'src/app/i18n')).filter((x) => x.endsWith('.json'))) {
    const j = JSON.parse(read('src/app/i18n/' + f));
    assert.ok(typeof j[pw.desc] === 'string' && /FUSIC/.test(j[pw.desc]), f + ': tracker statement translated');
  }
});

test('page titles and search descriptions do not use the FUSIC name to sell', () => {
  for (const p of ['app/index.html', 'app/get/index.html', 'pocus-logbook/index.html', 'guides/index.html']) {
    const h = readFileSync(path.join(DIST, p), 'utf8');
    const title = (h.match(/<title>([^<]*)<\/title>/) || [])[1] || '';
    const desc = (h.match(/<meta name="description" content="([^"]*)"/) || [])[1] || '';
    assert.doesNotMatch(title, /FUSIC/, p + ' title');
    assert.ok(!/FUSIC/.test(desc) || /where to find FUSIC information/.test(desc), p + ' description: ' + desc);
  }
});
