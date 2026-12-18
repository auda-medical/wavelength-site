// The website makes no promise to name the faculty for a course date (owner, 18 December 2026). The tailored-training
// pages may still say who will teach in a proposal: that is not about a course date.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';

const ROOT = new URL('../', import.meta.url);
const PROMISE = /\b(?:name|tell you|confirm|announce|introduce)\b[^.<]{0,40}\b(?:faculty|instructors?|teachers?)\b[^.<]{0,40}\b(?:your|each|the|a)\s+(?:course\s+)?date\b|faculty for your date|(?:faculty|instructors?)[^.<]{0,40}\bin your joining instructions/i;
const files = (dir, ext) => readdirSync(new URL(dir, ROOT), { withFileTypes: true, recursive: true }).filter((e) => e.isFile() && ext.test(e.name)).map((e) => `${e.parentPath || e.path}/${e.name}`);

test('no page, email or data file promises to name the faculty for a course date', () => {
  assert.match('We name the faculty for your date in your joining instructions.', PROMISE, 'the test recognises the old wording');
  const list = [new URL('build.js', ROOT), ...files('data', /\.json$/), ...files('worker', /\.(js|json)$/), ...files('lib', /\.js$/)];
  if (existsSync(new URL('dist/faculty/index.html', ROOT))) list.push(...files('dist', /\.(html|txt)$/));
  for (const f of list) { const m = readFileSync(f, 'utf8').match(PROMISE); assert.equal(m && m[0], null, String(f)); }
});

test('the Teaching faculty card keeps the ratio', { skip: !existsSync(new URL('dist/faculty/index.html', ROOT)) }, () => {
  const page = readFileSync(new URL('dist/faculty/index.html', ROOT), 'utf8');
  assert.match(page, /<h3>Teaching faculty<\/h3><p>Each course runs with one instructor to every four or five delegates\.(?: We add instructor profiles to this page as each one confirms\.)?<\/p>/);
});
