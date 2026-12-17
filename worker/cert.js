// Stamps a learner's details onto the certificate template (worker/cert-template.bin).
// No PDF library at run time: it appends one content stream and an updated page object
// as a standard PDF incremental update, so it costs well under a millisecond.

const ascii = (s) => new TextEncoder().encode(s);

// The glyph for one character, falling back to the plain letter for characters outside the embedded fonts (ł to l).
function glyph(map, ch) {
  const e = map[ch.codePointAt(0)];
  if (e) return e;
  const plain = ch.normalize('NFD').replace(/[̀-ͯ]/g, '').replace('ł', 'l').replace('Ł', 'L');
  return map[plain.codePointAt(0)];
}

// Text is composed (NFC) first, so a letter typed with a separate accent mark keeps its accent.
const nfc = (t) => String(t == null ? '' : t).normalize('NFC');
const missing = (meta, fontKey, text) => [...new Set([...nfc(text)].filter((ch) => !glyph(meta.fonts[fontKey].map, ch)))];
// The font a slot writes this text with: its own font, or (16 Nov 2026) its alt font when only that one can print the
// text. The name's alt font is EB Garamond Italic, for names in Greek or Cyrillic letters; Latin names are unchanged.
export function fontFor(meta, slot, text) {
  const s = meta.slots[slot];
  if (!s.alt || !meta.fonts[s.alt] || !missing(meta, s.font, text).length) return s.font;
  return missing(meta, s.alt, text).length ? s.font : s.alt;
}
// Characters of text that the slot cannot print (they would be left out of the certificate), e.g. Arabic or Chinese
// letters. The Academy asks for the name in Latin, Greek or Cyrillic letters instead (worker/academy.js).
export function unprintable(meta, slot, text) {
  return missing(meta, fontFor(meta, slot, text), text);
}

function encode(meta, fontKey, text) {
  const map = meta.fonts[fontKey].map;
  let hexs = '', width = 0;
  for (const ch of nfc(text)) {
    const e = glyph(map, ch);
    if (!e) continue;
    hexs += e[0];
    width += e[1];
  }
  return { hexs, width: width / 1000 };
}

function place(meta, slot, text) {
  const s = meta.slots[slot];
  const font = fontFor(meta, slot, text);
  const { hexs, width } = encode(meta, font, text);
  let size = s.size;
  while (size > s.min && width * size > s.maxWidth) size -= 0.5;
  const w = width * size;
  const x = s.align === 'center' ? s.x - w / 2 : s.align === 'right' ? s.x - w : s.x;
  return `BT ${meta.fonts[font].res} ${size} Tf ${s.color.join(' ')} rg 1 0 0 1 ${x.toFixed(2)} ${s.y.toFixed(2)} Tm <${hexs}> Tj ET`;
}

// d: { name, module, score, cpdHours, date (YYYY-MM-DD), code, line, box }. box: text for the first box instead of the CPD
// hours (the volunteer certificate prints its role there, worker/course-volunteers.js). line: the text under the module, for a course
// certificate (worker/course-delegates.js); the Academy's is fixed. cpdHours null or 0: a dash.
export function stampCertificate(template, meta, d) {
  const tpl = new Uint8Array(template);
  const hours = Number(d.cpdHours);
  const unit = (n, one, many) => `${n} ${n === 1 ? one : many}`;
  const date = new Date(d.date + 'T12:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
  const stream = [
    place(meta, 'name', d.name),
    place(meta, 'module', d.module),
    place(meta, 'scoreLine', d.line || 'and passed the final assessment.'),
    place(meta, 'cpd', d.box ? d.box : hours ? `${unit(hours, 'hour', 'hours')} · ${unit(hours, 'credit', 'credits')}` : '–'),
    place(meta, 'date', date),
    place(meta, 'code', d.code),
    place(meta, 'codeFooter', `Code ${d.code}`),
  ].join('\n');

  const dyn = meta.size; // new object number
  const parts = [];
  let offset = tpl.length;
  const add = (s) => { const b = ascii(s); parts.push(b); offset += b.length; };
  add('\n');
  const dynAt = offset;
  add(`${dyn} 0 obj\n<< /Length ${ascii(stream).length} >>\nstream\n${stream}\nendstream\nendobj\n`);
  const pageAt = offset;
  add(`${meta.page.num} 0 obj\n${meta.page.dict.replace('__DYN__', `${dyn} 0 R`)}\nendobj\n`);
  const xrefAt = offset;
  const pad = (n) => String(n).padStart(10, '0');
  add(`xref\n0 1\n0000000000 65535 f \n${meta.page.num} 1\n${pad(pageAt)} 00000 n \n${dyn} 1\n${pad(dynAt)} 00000 n \n`);
  add(`trailer\n<< /Size ${dyn + 1} /Root ${meta.root} /Info ${meta.info} /Prev ${meta.startxref} >>\nstartxref\n${xrefAt}\n%%EOF\n`);

  const out = new Uint8Array(offset);
  out.set(tpl, 0);
  let p = tpl.length;
  for (const b of parts) { out.set(b, p); p += b.length; }
  return out;
}
