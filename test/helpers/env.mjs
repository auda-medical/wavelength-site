// A test Worker environment: D1 (node:sqlite with every migration applied), a KV stub and the wrangler vars.
import { DatabaseSync } from 'node:sqlite';
import { readdirSync, readFileSync } from 'node:fs';

const MIGRATIONS = new URL('../../migrations/', import.meta.url);

class Stmt {
  constructor(db, sql, args = []) { this.db = db; this.sql = sql; this.args = args; }
  bind(...args) {
    if (args.some((a) => a === undefined)) throw new Error('D1_TYPE_ERROR: undefined bound in ' + this.sql.slice(0, 60));
    return new Stmt(this.db, this.sql, args.map((a) => (typeof a === 'boolean' ? Number(a) : a)));
  }
  async first(col) { const r = this.db.prepare(this.sql).get(...this.args); return r ? (col ? r[col] : { ...r }) : null; }
  async all() { return { results: this.db.prepare(this.sql).all(...this.args).map((r) => ({ ...r })), success: true }; }
  async run() {
    const st = this.db.prepare(this.sql);
    if (/\breturning\b/i.test(this.sql)) return { results: st.all(...this.args), meta: {} };
    const r = st.run(...this.args);
    return { success: true, meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid) } };
  }
  // In a batch, as D1: a SELECT gives its rows, anything else what it changed.
  _sync() { return /^\s*select\b/i.test(this.sql) ? { results: this.db.prepare(this.sql).all(...this.args).map((r) => ({ ...r })) } : this.db.prepare(this.sql).run(...this.args); }
}
class D1 {
  // skip: migration file names to leave out, to test the Worker against a database that has not had them yet.
  // Migrations run in order, so skipping one also leaves out every later one (they may alter its tables).
  constructor(skip = []) {
    this.db = new DatabaseSync(':memory:');
    const first = skip.length ? [...skip].sort()[0] : null;
    for (const f of readdirSync(MIGRATIONS).filter((x) => x.endsWith('.sql') && (!first || x < first)).sort()) this.db.exec(readFileSync(new URL(f, MIGRATIONS), 'utf8'));
  }
  prepare(sql) { return new Stmt(this.db, sql); }
  async batch(stmts) {
    this.db.exec('BEGIN');
    try { const out = stmts.map((s) => s._sync()); this.db.exec('COMMIT'); return out.map((r) => (r.results ? { results: r.results, meta: { changes: 0 } } : { results: [], meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid) } })); }
    catch (e) { this.db.exec('ROLLBACK'); throw e; }
  }
  async exec(sql) { this.db.exec(sql); }
}
class KV {
  constructor() { this.m = new Map(); }
  async get(k, type) { const v = this.m.get(k); if (v == null) return null; return type === 'json' ? JSON.parse(v) : type === 'stream' ? new Response(v).body : v; }
  async put(k, v) { this.m.set(k, v instanceof ReadableStream ? new Uint8Array(await new Response(v).arrayBuffer()) : v); }
  async delete(k) { this.m.delete(k); }
}
// An R2 stand-in (put, get with .body and .arrayBuffer(), delete, list by prefix) for the photo backup (D-118).
export class R2 {
  constructor() { this.m = new Map(); }
  async put(k, v) { this.m.set(k, new Uint8Array(v instanceof ArrayBuffer ? v : await new Response(v).arrayBuffer())); return { key: k }; }
  async get(k) { const v = this.m.get(k); if (!v) return null; return { body: new Blob([v]).stream(), arrayBuffer: async () => v.slice().buffer }; }
  async delete(k) { this.m.delete(k); }
  async list({ prefix = '' } = {}) { return { objects: [...this.m.keys()].filter((k) => k.startsWith(prefix)).map((key) => ({ key })), truncated: false }; }
}
export function makeEnv(extra = {}, { skipMigrations = [] } = {}) {
  const wr = readFileSync(new URL('../../wrangler.jsonc', import.meta.url), 'utf8').replace(/^\s*\/\/.*$/gm, '');
  const vars = JSON.parse(wr).vars;
  return {
    // LOG_SINK keeps the request log (worker/log.js) out of the test output; tests that check it pass their own.
    ...vars, ZEPTOMAIL_TOKEN: '', DB: new D1(skipMigrations), SHARED_IMAGES: new KV(), LOG_SINK: () => {},
    ASSETS: { fetch: async () => new Response('<div id="admin-root"></div>', { headers: { 'Content-Type': 'text/html' } }) },
    ...extra,
  };
}
export const ctx = { waitUntil(p) { Promise.resolve(p).catch(() => {}); } };
export const ORIGIN = 'https://thewavelength.co.uk';

// A tiny cookie-jar client for /api/app/*.
export function client(handler, env) {
  let cookie = '';
  const call = async (path, data, opts = {}) => {
    const headers = { Accept: 'application/json' };
    if (cookie) headers.Cookie = cookie;
    const init = { headers };
    if (data !== undefined) { init.method = 'POST'; headers['Content-Type'] = 'application/json'; headers.Origin = opts.origin || ORIGIN; init.body = JSON.stringify(data); }
    const res = await handler(new Request(ORIGIN + path, init), env, ctx);
    const set = res.headers.get('Set-Cookie');
    if (set) { const v = set.split(';')[0]; cookie = /=$/.test(v) ? '' : v; }
    const body = await res.json().catch(() => ({}));
    return { status: res.status, body };
  };
  return { call, get cookie() { return cookie; }, set cookie(v) { cookie = v; } };
}
