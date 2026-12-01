// Wavelength app: ultrasound logbook, progress against accreditation targets, sign-off, assessments, supervisor
// dashboard, exports and backups. Logbook text syncs to the learner's account. Images and clips stay on this device
// (IndexedDB) and in backups the learner makes. Every interface string goes through T() for translation: the
// language files live in src/app/i18n/<lang>.json and the English text is the key.
(function () {
  'use strict';
  var C = window.WL_LOGBOOK;
  var ENG = window.WLProgress.create(C);
  var TYPES = ENG.TYPES, PATHS = ENG.PATHS;
  var DESTS = C.destinations || [], DEST = {}; DESTS.forEach(function (d) { DEST[d.id] = d; });
  var KIND = {}; (C.assessmentKinds || []).forEach(function (k) { KIND[k.id] = k; });
  var OUTCOME = {}; (C.assessmentOutcomes || []).forEach(function (o) { OUTCOME[o.id] = o; });
  var F = window.WLForms;
  // Store apps (mobile/): server address, login token, website links, haptics and app lock. Inert on the website.
  var NAT = window.WLNative || { on: false, origin: location.origin, host: location.host, site: function (p) { return p; }, net: function (p, o) { return fetch(p, o); }, haptic: function () {}, openExternal: function (u) { window.open(u, '_blank'); }, lockOn: function () { return false; }, plugin: function () { return null; } };
  var app = document.getElementById('app');
  var S = { account: null, me: null, entries: [], kv: {}, db: null, online: navigator.onLine, syncing: false, installEvt: null, urls: {}, assessments: [], links: null };

  // ---------- Language ----------
  var LANGS = [['en', 'English'], ['fr', 'Français'], ['es', 'Español'], ['de', 'Deutsch'], ['it', 'Italiano'], ['pl', 'Polski'], ['ar', 'العربية'], ['ru', 'Русский'], ['zh', '中文（简体）'], ['el', 'Ελληνικά']]; // Greek added 16 Nov 2026 (1.0.30)
  var LOCALES = { en: 'en-GB', fr: 'fr-FR', es: 'es-ES', de: 'de-DE', it: 'it-IT', pl: 'pl-PL', ar: 'ar', ru: 'ru-RU', zh: 'zh-CN', el: 'el-GR' };
  var LANG = 'en', L = {}, PR = null;
  function pickLang() {
    var saved = null; try { saved = localStorage.getItem('wl-lang'); } catch (e) { /* storage blocked */ }
    var q = new URLSearchParams(location.search).get('lang');
    var want = q || saved || ((navigator.languages || [navigator.language || 'en'])[0] || 'en').slice(0, 2).toLowerCase();
    return LOCALES[want] ? want : 'en';
  }
  function setLangVars(code) {
    LANG = code; L = window.WL_I18N || {};
    PR = window.Intl && Intl.PluralRules ? new Intl.PluralRules(LOCALES[code]) : null;
    document.documentElement.lang = LOCALES[code]; document.documentElement.dir = code === 'ar' ? 'rtl' : 'ltr';
  }
  function T(s, v) {
    var t = typeof L[s] === 'string' && L[s] ? L[s] : s;
    if (v) t = t.replace(/\{(\w+)\}/g, function (m, k) { return v[k] != null ? v[k] : m; });
    return t;
  }
  // Plurals: the language file may hold { one, few, many, other } under the plural key.
  function N(n, one, other) {
    var tr = L[other];
    if (tr && typeof tr === 'object') { var cat = PR ? PR.select(n) : (n === 1 ? 'one' : 'other'); return (tr[cat] || tr.other || other).replace('{n}', n); }
    return T(n === 1 ? one : other, { n: n });
  }
  function plural(n, a, b) { return N(n, '{n} ' + a, '{n} ' + (b || a + 's')); }
  function setLang(code) {
    try { localStorage.setItem('wl-lang', code); } catch (e) { /* storage blocked */ }
    var done = function () { location.reload(); };
    if (S.account) saveProfile({ lang: code }).then(done, done); else done();
  }
  function langPicker(id) {
    return '<label class="lang-pick" for="' + id + '"><span aria-hidden="true">🌐</span><select id="' + id + '" data-lang aria-label="' + esc(T('Language')) + '">' + LANGS.map(function (l) { return '<option value="' + l[0] + '"' + (l[0] === LANG ? ' selected' : '') + '>' + l[1] + '</option>'; }).join('') + '</select></label>';
  }
  function bindLang(root) { $$('[data-lang]', root).forEach(function (s) { s.onchange = function () { setLang(s.value); }; }); }

  // ---------- Small helpers ----------
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function $(sel, root) { return (root || document).querySelector(sel); }
  function $$(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }
  function uid() { var a = crypto.getRandomValues(new Uint8Array(12)); return Array.prototype.map.call(a, function (b) { return (b % 36).toString(36); }).join(''); }
  function today() { var d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); }
  function fmt(iso, o) { if (!iso) return ''; return new Date(String(iso).slice(0, 10) + 'T12:00:00').toLocaleDateString(LOCALES[LANG], o || { day: 'numeric', month: 'short', year: 'numeric' }); }
  function daysBetween(a, b) { return Math.round((new Date(b + 'T12:00:00') - new Date(a + 'T12:00:00')) / 864e5); }
  function addDays(iso, n) { var d = new Date(iso + 'T12:00:00'); d.setDate(d.getDate() + n); return d.toISOString().slice(0, 10); }
  function val(v) { return Array.isArray(v) ? v.map(function (x) { return T(x); }).join(', ') : typeof v === 'string' ? T(v) : v; } // translate stored English choice values for display
  function pwName(p) { return p.id === 'general' ? T('General logbook') : p.label; }
  var MARK = function (size, ring) { return '<svg class="mark" width="' + size + '" height="' + size + '" viewBox="0 0 64 64" fill="none" aria-hidden="true"><circle cx="32" cy="32" r="30" stroke="' + (ring || 'currentColor') + '" stroke-width="2"/><path d="M12.5 20.5 C14 31 15.5 44 19 44 C24 44 26.5 22.5 32 22.5 C37.5 22.5 40 44 45 44 C48.5 44 50 31 51.5 20.5" stroke="#7FC4CC" stroke-width="3.6" stroke-linecap="round" stroke-linejoin="round"/></svg>'; };
  var ic = function (d, w) { return '<svg width="' + (w || 22) + '" height="' + (w || 22) + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">' + d + '</svg>'; };
  var I = {
    home: ic('<path d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/>', 24),
    book: ic('<path d="M4 4.5A1.5 1.5 0 0 1 5.5 3H20v15H5.5A1.5 1.5 0 0 0 4 19.5z"/><path d="M4 19.5A1.5 1.5 0 0 0 5.5 21H20v-3"/><path d="M8 8h8M8 11.5h5"/>', 24),
    plus: '<svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>',
    chart: ic('<circle cx="12" cy="12" r="9"/><path d="M12 3v9l6.4 6.4"/>', 24),
    user: ic('<circle cx="12" cy="8" r="4"/><path d="M4 21c1.5-4 4.5-6 8-6s6.5 2 8 6"/>', 24),
    gear: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>',
    back: '<svg class="flip" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 5l-7 7 7 7"/></svg>',
    pen: ic('<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="M13.5 6.5l4 4"/>'),
    file: ic('<path d="M14 3H6a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8z"/><path d="M14 3v5h5M9 13h6M9 17h6"/>'),
    cloud: ic('<path d="M7 18a4.5 4.5 0 0 1-.6-8.96A6 6 0 0 1 18 9.5a4 4 0 0 1-.5 8.5z"/><path d="M12 11v6M9.5 13.5 12 11l2.5 2.5"/>'),
    camera: ic('<path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/>'),
    video: ic('<rect x="3" y="6" width="13" height="12" rx="2"/><path d="m16 10 5-3v10l-5-3"/>'),
    lock: ic('<rect x="5" y="10" width="14" height="10" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/>'),
    target: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1.5" fill="currentColor"/></svg>',
    check: ic('<circle cx="12" cy="12" r="9"/><path d="M8 12.3l2.7 2.7L16 9.5"/>'),
    cert: ic('<circle cx="12" cy="9" r="5"/><path d="M9 13.5 7.5 21l4.5-2.5 4.5 2.5-1.5-7.5"/>'),
    share: ic('<path d="M12 3v12M7.5 7.5 12 3l4.5 4.5"/><path d="M5 12v8h14v-8"/>', 20),
    team: ic('<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c1-3.5 3.6-5.5 6.5-5.5s5.5 2 6.5 5.5"/><path d="M16 4.6a3.5 3.5 0 0 1 0 6.8M18 14.8c1.7.7 3 2.5 3.5 5.2"/>'),
    clip: ic('<path d="M9 4h6l1 3H8z"/><rect x="4" y="7" width="16" height="13" rx="2"/><path d="m10.5 11 4 2.5-4 2.5z"/>'),
    star: ic('<path d="m12 3 2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9z"/>'),
    globe: ic('<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/>')
  };
  function toast(msg, ms) {
    var t = document.createElement('div'); t.className = 'toast'; t.setAttribute('role', 'status'); t.textContent = msg;
    document.body.appendChild(t); setTimeout(function () { t.remove(); }, ms || 2600);
  }
  // o.timeout: milliseconds before a call with no answer fails as offline (native.js, default 20 s).
  function api(path, data, o) {
    var opt = { credentials: 'same-origin', headers: { Accept: 'application/json', 'Accept-Language': LANG } };
    if (data !== undefined) { opt.method = 'POST'; opt.headers['Content-Type'] = 'application/json'; opt.body = JSON.stringify(data); }
    if (o && o.timeout) opt.timeout = o.timeout;
    return NAT.net(path, opt).then(function (r) {
      return r.json().catch(function (ex) { if (ex && ex.name === 'AbortError') { ex.network = true; ex.timeout = true; throw ex; } return { _nojson: true }; }).then(function (j) { j._status = r.status; if (j.error) j.error = T(j.error); if (r.status === 401 && j.auth === false && S.account) { authExpired(); } if (r.status === 426 && j.upgrade) { S.update = 'required'; showUpdate(); } return j; });
    }).catch(function (ex) {
      // 1.0.14: no connection, or no answer in time, reads in plain words wherever it is shown. The flags sync and
      // the connection status rely on (network, timeout and the rest) are kept.
      if (!netFail(ex)) throw ex;
      var e = new Error(ex && ex.timeout ? T('Wavelength did not answer in time. Check your connection and try again.') : T('Could not reach Wavelength. Check your connection and try again.'));
      for (var k in ex) if (Object.prototype.hasOwnProperty.call(ex, k)) e[k] = ex[k];
      e.network = true; e.timeout = !!(ex && ex.timeout);
      throw e;
    });
  }
  // A network failure or a call that got no answer, as opposed to an answer from the server.
  function netFail(ex) { return !!(ex && (ex.network || ex.timeout || ex.name === 'TypeError' || ex.name === 'AbortError')); }
  // ---------- Store app updates ----------
  // The server names a minimum and a recommended store version. Recommended: a banner the learner can dismiss.
  // Required (only for a security or data-integrity reason): a banner that stays, and sync pauses, but the logbook
  // stays readable and exportable on this phone so nobody is locked out of their own records.
  function verCmp(a, b) {
    var x = String(a || '').split('.'), y = String(b || '').split('.');
    for (var i = 0; i < Math.max(x.length, y.length); i++) { var d = (parseInt(x[i], 10) || 0) - (parseInt(y[i], 10) || 0); if (d) return d < 0 ? -1 : 1; }
    return 0;
  }
  function updateLevel() {
    if (S.update === 'required') return 'required';
    var me = S.me || {};
    if (me.update === 'required' || me.update === 'recommended') return me.update;
    if (!NAT.on || !NAT.version) return 'none';
    if (me.minVersion && verCmp(NAT.version, me.minVersion) < 0) return 'required';
    if (me.recommendedVersion && verCmp(NAT.version, me.recommendedVersion) < 0) return 'recommended';
    return 'none';
  }
  function storeUrl() { return NAT.platform === 'android' ? 'https://play.google.com/store/apps/details?id=uk.co.thewavelength.app' : NAT.platform === 'ios' ? 'https://apps.apple.com/app/id6822088185' : 'https://thewavelength.co.uk/app/get/'; }
  function updateBanner() {
    var lv = updateLevel(); if (lv === 'none') return '';
    if (lv === 'recommended') { var seen; try { seen = localStorage.getItem('wl-upd-hide'); } catch (e) { seen = null; } if (seen && seen === String((S.me || {}).recommendedVersion || 'r')) return ''; }
    var msg = (S.me && S.me.updateMessage) || (lv === 'required' ? T('Update Wavelength to keep syncing. Your logbook stays on this phone and you can still read and export it.') : T('A new version of Wavelength is ready. Update when you can.'));
    return '<div class="upd ' + lv + '" role="status"><p>' + esc(msg) + '</p><div class="row"><a class="btn sm teal" href="' + esc(storeUrl()) + '" target="_blank" rel="noopener">' + esc(T('Update')) + '</a>' + (lv === 'recommended' ? '<button class="link small" type="button" data-updhide>' + esc(T('Not now')) + '</button>' : '') + '</div></div>';
  }
  function showUpdate() { if (!document.querySelector('.upd') && S.account) { var m = document.querySelector('main'); if (m) { m.insertAdjacentHTML('afterbegin', updateBanner()); bindUpdate(); } } }
  function bindUpdate() {
    var h = $('[data-updhide]'); if (h) h.onclick = function () { try { localStorage.setItem('wl-upd-hide', String((S.me || {}).recommendedVersion || 'r')); } catch (e) { /* storage blocked */ } var b = h.closest('.upd'); if (b) b.remove(); };
    $$('.upd a.btn').forEach(function (a) { a.addEventListener('click', function (ev) { if (NAT.on && NAT.openExternal && !ev.defaultPrevented) { ev.preventDefault(); NAT.openExternal(a.href); } }); });
  }
  function loadScript(src) { return new Promise(function (ok, no) { var s = document.createElement('script'); s.src = src; s.onload = ok; s.onerror = function () { no(new Error(T('Could not load a part of the app. Check your connection.'))); }; document.head.appendChild(s); }); }
  // ---------- New passwords: the same rules as the server (worker/password.js), a live checklist and a confirm box ----------
  var PW_RULES = [
    ['At least 10 characters', function (p) { return p.length >= 10; }],
    ['An uppercase letter', function (p) { return /\p{Lu}/u.test(p); }],
    ['A lowercase letter', function (p) { return /\p{Ll}/u.test(p); }],
    ['A number', function (p) { return /\p{Nd}/u.test(p); }],
    ['A symbol, such as ! ? # or %', function (p) { return /[^\p{L}\p{N}]/u.test(p); }]
  ];
  function pwFields(id, label, name) {
    return '<div class="field"><label for="' + id + '">' + esc(label) + '</label><input id="' + id + '"' + (name ? ' name="' + name + '"' : '') + ' type="password" autocomplete="new-password" required aria-describedby="' + id + '-rules">' +
      '<ul class="pw-rules" id="' + id + '-rules">' + PW_RULES.map(function (r, i) { return '<li data-rule="' + i + '">' + esc(T(r[0])) + '</li>'; }).join('') + '</ul></div>' +
      '<div class="field"><label for="' + id + '-2">' + esc(T('Confirm password')) + '</label><input id="' + id + '-2" type="password" autocomplete="new-password" required><p class="pw-match" id="' + id + '-m" hidden></p></div>';
  }
  function bindPw(root, id) {
    var a = $('#' + id, root), b = $('#' + id + '-2', root), m = $('#' + id + '-m', root);
    var paint = function () {
      var v = a.value;
      $$('#' + id + '-rules li', root).forEach(function (li) { li.classList.toggle('met', PW_RULES[+li.dataset.rule][1](v)); });
      if (b.value) { var same = b.value === v; m.hidden = false; m.className = 'pw-match ' + (same ? 'met' : 'bad'); m.textContent = same ? T('Passwords match.') : T('Passwords do not match.'); } else m.hidden = true;
    };
    a.addEventListener('input', paint); b.addEventListener('input', paint);
  }
  // The problem with the new password, or '' when it meets every rule and both boxes match.
  function pwProblem(root, id) {
    var v = $('#' + id, root).value;
    if (!PW_RULES.every(function (r) { return r[1](v); })) return T('Choose a password of at least 10 characters with an uppercase letter, a lowercase letter, a number and a symbol.');
    if ($('#' + id + '-2', root).value !== v) return T('Passwords do not match.');
    return '';
  }
  function copy(text, done) { return (navigator.clipboard ? navigator.clipboard.writeText(text) : Promise.reject()).then(function () { toast(done || T('Link copied.')); }).catch(function () { prompt(T('Copy this link'), text); }); }

  // ---------- Local database: one per account, so two people on one device never mix logbooks ----------
  var DB_VERSION = 2;
  var IMG_LIMIT = 1572864 - 64; // the Worker's per-image share limit (IMG_MAX), less the encryption overhead
  function openDb(id) {
    return new Promise(function (ok, no) {
      var r = indexedDB.open('wavelength-' + id, DB_VERSION);
      // A ladder: each step runs once, in order, from the version on the phone. Steps only add stores or indexes, or
      // transform records in place. Never delete a store that holds user data in the release that stops using it.
      r.onupgradeneeded = function (ev) {
        var db = r.result, from = ev.oldVersion || 0;
        if (from < 1) {
          db.createObjectStore('entries', { keyPath: 'id' });
          var im = db.createObjectStore('images', { keyPath: 'id' }); im.createIndex('entryId', 'entryId');
          db.createObjectStore('kv', { keyPath: 'k' });
        }
        if (from < 2) db.createObjectStore('shares', { keyPath: 'code' }); // encrypted upload queue for sign-off links
      };
      r.onsuccess = function () {
        var db = r.result;
        // The browser closed the connection itself (an iPhone can do this to an app kept asleep for days): the next
        // use opens it again (tx), instead of every save and sync failing until the app is restarted.
        db.onclose = function () { if (S.db === db) S.dbLost = true; };
        ok(db);
      };
      r.onerror = function () { no(r.error); };
    });
  }
  function txOnce(store, mode, fn) {
    return new Promise(function (ok, no) {
      var t = S.db.transaction(store, mode), st = t.objectStore(store), out;
      var req = fn(st); if (req) req.onsuccess = function () { out = req.result; };
      t.oncomplete = function () { ok(out); }; t.onerror = function () { no(t.error); }; t.onabort = function () { no(t.error); };
    });
  }
  // 1.0.19: the owner's iPhone, left open on Wavelength for days, failed every sync until the app was closed and
  // opened again. WebKit can drop an app's IndexedDB connection while it sleeps ("Connection to Indexed Database
  // server lost", or a connection that is closing), and nothing reopened it. Now a transaction that fails that way
  // reopens the logbook on this phone once and runs again. The failed attempt wrote nothing, so running it again is
  // safe. Any other error is passed on unchanged.
  function dbLost(ex) {
    var n = ex && ex.name, m = String((ex && ex.message) || '');
    return n === 'InvalidStateError' || n === 'UnknownError' || /connection|closing|closed|lost/i.test(m);
  }
  var reopening = null;
  function reopenDb() {
    if (!reopening) {
      var id = S.account.id, old = S.db;
      try { if (old) old.close(); } catch (e) { /* already closed */ }
      reopening = openDb(id).then(function (db) {
        reopening = null;
        if (!S.account || S.account.id !== id) { db.close(); throw new Error('signed out'); }
        S.db = db; S.dbLost = false; S.dbReopened = (S.dbReopened || 0) + 1; S.dbReopenedNew = true;
        return db;
      }, function (e) { reopening = null; throw e; });
    }
    return reopening;
  }
  function tx(store, mode, fn) {
    if (S.dbLost && S.account) return reopenDb().then(function () { return txOnce(store, mode, fn); });
    return txOnce(store, mode, fn).catch(function (ex) {
      if (!S.account || !S.db || !dbLost(ex)) throw ex;
      return reopenDb().then(function () { return txOnce(store, mode, fn); });
    });
  }
  var put = function (store, v) { return tx(store, 'readwrite', function (s) { return s.put(v); }); };
  var del = function (store, k) { return tx(store, 'readwrite', function (s) { return s.delete(k); }); };
  var all = function (store) { return tx(store, 'readonly', function (s) { return s.getAll(); }); };
  var getOne = function (store, k) { return tx(store, 'readonly', function (s) { return s.get(k); }); };
  function setKv(k, v) { S.kv[k] = v; return put('kv', { k: k, v: v }); }
  function imagesFor(entryId) { return tx('images', 'readonly', function (s) { return s.index('entryId').getAll(entryId); }); }
  function imgUrl(rec, thumb) {
    var key = rec.id + (thumb ? 't' : '');
    if (!S.urls[key]) S.urls[key] = URL.createObjectURL(thumb ? rec.thumb : rec.blob);
    return S.urls[key];
  }
  function isClip(rec) { return rec && (rec.kind === 'clip' || /^video\//.test((rec.blob || {}).type || '')); }

  // ---------- Sync ----------
  function live() { return S.entries.filter(function (e) { return !e.deleted; }); }
  // Sign-off status per scan: green signed, amber awaiting a live request, red needs action, none when the learner marks it as not needing sign-off.
  function setPending(list) {
    var m = {}, now = Date.now();
    // 12 Nov 2026 (owner): a request that went to a supervisor's dashboard (dash) is told apart from a link the learner
    // must send on themselves. A dashboard request wins when a scan has both.
    (list || []).forEach(function (s) { if (s.status === 'pending' && s.method !== 'in-person' && s.expires_at > now) (s.entry_ids || []).forEach(function (id) { if (m[id] && m[id].dash && !s.supervisor_id) return; m[id] = { code: s.id, name: s.supervisor_name || '', exp: s.expires_at, dash: !!s.supervisor_id }; if (s.returned) m[id].returned = s.returned; }); });
    return setKv('pending', m);
  }
  function waiting(e) { var p = (S.kv.pending || {})[e.id]; return p && p.exp > Date.now() ? p : null; }
  function signState(e) {
    if (e.signoff && e.signoff.status === 'confirmed') return 'signed';
    var w = waiting(e); if (w) return w.returned ? 'returned' : 'waiting';
    if (e.noSignoff) return 'none';
    if (e.signoff && e.signoff.status === 'query') return 'query';
    if (e.signoffVoid) return 'void';
    return 'todo';
  }
  var STATES = { signed: ['green', 'Signed off'], waiting: ['amber', 'Awaiting sign-off'], none: ['', ''], query: ['red', 'Queried'], void: ['red', 'Edited, re-sign'], todo: ['red', 'Not sent'], returned: ['red', 'Sent back to you'] };
  var TODO = ['todo', 'query', 'void', 'returned'];
  // Awaiting also lists requests that came back (in red), so nothing sent disappears from it.
  function stateMatch(e, f) { var s = signState(e); return !f || (f === 'todo' ? TODO.indexOf(s) >= 0 : f === 'unsigned' ? (s !== 'signed' && s !== 'none') : f === 'waiting' ? (s === 'waiting' || s === 'returned') : s === f); }
  // Requests that came back to the trainee, one per request, with its scans still in the logbook.
  function returnedList() {
    var m = S.kv.pending || {}, by = {}, now = Date.now();
    Object.keys(m).forEach(function (id) { var p = m[id]; if (!p || !p.returned || p.exp < now || !S.entries.some(function (e) { return e.id === id && !e.deleted; })) return; (by[p.code] = by[p.code] || { code: p.code, returned: p.returned, ids: [] }).ids.push(id); });
    return Object.keys(by).map(function (k) { return by[k]; }).sort(function (a, b) { return String(b.returned.at || '').localeCompare(String(a.returned.at || '')); });
  }
  // Send a returned request on: back to the supervisor who asked for more, or (declined, unavailable) to someone else.
  function resendReturned(code) {
    var rq = returnedList().find(function (x) { return x.code === code; }); if (!rq) return;
    if (S.entries.some(function (e) { return rq.ids.indexOf(e.id) >= 0 && e._dirty; })) { toast(T('Your changes are still syncing. Try again in a moment.')); return; }
    if (!navigator.onLine) { toast(T('Sign-off needs an internet connection.')); return; }
    var sup = rq.returned.reason === 'more_info' ? supervisorOf(rq.returned.from) : null;
    if (sup) signByLink(rq.ids, { replaces: code, sup: sup.id, name: sup.name || sup.email }); else returnedSheet('signoff', code, T('This sign-off request'));
  }
  function returnedCard() {
    var list = returnedList(), asb = (S.assessments || []).filter(function (a) { return a.status === 'pending' && a.returned && !(a.expires_at < Date.now()); });
    if (!list.length && asb.length) return '<div class="card" style="border-color:var(--red-line);background:var(--red-bg)"><div class="row"><span style="color:var(--red)">' + I.star + '</span><div class="grow"><h3>' + esc(T('Sent back to you')) + '</h3><p class="small" style="margin:0">' + esc(returnedText(asb[0].returned)) + '</p>' + (asb.length > 1 ? '<p class="small muted" style="margin:4px 0 0">' + esc(T('{n} requests need your attention.', { n: asb.length })) + '</p>' : '') + '</div></div><div class="btns"><a class="btn sm" href="#/assess">' + esc(T('Open assessments')) + '</a></div></div>';
    if (!list.length) return '';
    var rq = list[0], sup = rq.returned.reason === 'more_info' ? supervisorOf(rq.returned.from) : null;
    return '<div class="card" style="border-color:var(--red-line);background:var(--red-bg)"><div class="row"><span style="color:var(--red)">' + I.pen + '</span><div class="grow"><h3>' + esc(T('Sent back to you')) + '</h3><p class="small" style="margin:0">' + esc(returnedText(rq.returned)) + '</p>' + (list.length + asb.length > 1 ? '<p class="small muted" style="margin:4px 0 0">' + esc(T('{n} requests need your attention.', { n: list.length + asb.length })) + '</p>' : '') + '</div></div><div class="btns"><a class="btn sm" href="#/entry/' + esc(rq.ids[0]) + '">' + esc(T('Open the scan')) + '</a>' + (sup ? '<button class="btn ghost sm" type="button" data-resendr="' + esc(rq.code) + '">' + esc(T('Send back to {name}', { name: sup.name || sup.email })) + '</button>' : '') + (list.length > 1 ? '<a class="btn ghost sm" href="#/log?s=waiting">' + esc(T('See all')) + '</a>' : '') + '</div></div>';
  }
  document.addEventListener('click', function (ev) { var b = ev.target.closest && ev.target.closest('[data-resendr]'); if (b) { ev.preventDefault(); resendReturned(b.dataset.resendr); } });
  // New sign-offs from supervisors (link or dashboard), shown until the learner opens the logbook or dismisses them.
  function news() { return S.kv.news || []; }
  function newsText(list) {
    var by = {}; list.forEach(function (n) { var k = n.name + '|' + n.status; by[k] = (by[k] || 0) + 1; });
    return Object.keys(by).map(function (k) { var p = k.split('|'); return p[1] === 'query' ? T('{name} queried {scans}.', { name: p[0], scans: plural(by[k], 'scan') }) : T('{name} signed off {scans}.', { name: p[0], scans: plural(by[k], 'scan') }); }).join(' ');
  }
  function strip(e) { var o = {}; for (var k in e) if (k.charAt(0) !== '_') o[k] = e[k]; return o; }
  function saveLocal(e) { var i = S.entries.findIndex(function (x) { return x.id === e.id; }); if (i >= 0) S.entries[i] = e; else S.entries.push(e); return put('entries', e); }
  // ---------- Sync status ----------
  // The status comes from what the last attempt actually did, combined with what the phone says about its network
  // (netstate.js): never from navigator.onLine alone. "Offline" means this device has no network; "Can't sync" means
  // it has one but the Wavelength server could not be reached (a VPN, firewall or network filter, or the server).
  // Each device shows its own status. Logbook entries only; photos and clips stay on this device and are backed up
  // separately (Back up and restore).
  var NETR = window.WLNet;
  var WLV = window.WLVerified; // supervisor verification for display (src/app/verified.js)
  var SY = { lastOk: 0, lastTry: 0, fail: '', tries: 0, timer: 0, ran: false, err: null };
  var SYNC_GRACE_FROM = Date.now(); // start, then each sign-in (setSyncDot: the first failed attempt waits for its retry)
  S.net = null; // the phone's network (WLNetwork plugin), or null where only navigator.onLine is known
  function deviceNet() { return S.net || { known: false, online: navigator.onLine !== false }; }
  function pendingList() { return S.entries.filter(function (e) { return e._dirty; }); }
  function refused() { return S.entries.filter(function (e) { return e._dirty && e._syncError; }); }
  function syncState() {
    return NETR.state({ account: !!S.account, update: SY.fail === 'update', syncing: S.syncing, auto: !S.syncManual, fail: SY.fail, dev: deviceNet(), pending: pendingList().length, refused: refused().length, ran: SY.ran });
  }
  function syncText(st) {
    var n = pendingList().length;
    if (st === 'offline') return T('You\'re offline. Your entries are saved on this device and will sync when you\'re back online.');
    if (st === 'unreachable') return T('Can\'t connect to Wavelength. Your entries remain saved on this device.');
    if (st === 'pending') return N(n, 'Saved on this device. {n} entry awaiting sync.', 'Saved on this device. {n} entries awaiting sync.');
    if (st === 'syncing') return n ? N(n, 'Synchronising {n} entry…', 'Synchronising {n} entries…') : T('Synchronising…');
    if (st === 'synced') return T('All changes synced.');
    if (st === 'failed') return T('Unable to sync. Your entries remain saved on this device.');
    if (st === 'auth') return T('Sign in again to continue synchronising. Your local entries are safe.');
    if (st === 'update') return T('Update Wavelength to keep syncing. Your logbook stays on this phone and you can still read and export it.');
    return '';
  }
  // Small line icons for the status pill and banners (stroke follows the text colour).
  var SI = {
    check: ic('<path d="M5 12.5l4.2 4.2L19 7"/>', 14),
    clock: ic('<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>', 14),
    sync: ic('<path d="M20 12a8 8 0 0 1-14.3 4.9M4 12a8 8 0 0 1 14.3-4.9"/><path d="M18.5 3.5v3.8h-3.8M5.5 20.5v-3.8h3.8"/>', 14),
    offline: ic('<path d="M3 3l18 18"/><path d="M8.5 16.5a5 5 0 0 1 7 0M5 12.9a10 10 0 0 1 4-2.4M19 12.9a10 10 0 0 0-2.2-1.6M2 9.3a15 15 0 0 1 4.3-2.8M22 9.3A15 15 0 0 0 10.6 5"/><circle cx="12" cy="20" r=".6"/>', 14),
    alert: ic('<path d="M12 3.5 2.8 19.5h18.4z"/><path d="M12 10v4.2M12 17.2v.3"/>', 14),
    lock: ic('<rect x="5" y="10.5" width="14" height="10" rx="2"/><path d="M8 10.5V7.5a4 4 0 0 1 8 0v3"/>', 14),
    chev: '<svg class="chev flip" width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 5l7 7-7 7"/></svg>'
  };
  function pillInner(st) {
    var p = NETR.pill(st);
    return '<span class="sp-ic" aria-hidden="true">' + SI[p.icon] + '</span><span class="sp-tx">' + esc(T(p.label, { n: pendingList().length })) + '</span>' + SI.chev;
  }
  // Banner below the header. Pending and syncing wait a moment before showing, so a save that syncs at once never
  // flashes a warning; "All changes synced." shows briefly after a warning, then goes, leaving the pill.
  var BAN = { st: null, at: 0, shown: false, okUntil: 0, timer: 0 };
  function bannerHtml(b, n) {
    var line = b.wait ? N(n, b.wait[0], b.wait[1]) : b.body ? T(b.body) : b.note ? T(b.note) : '';
    var det = b.details ? '<button type="button" class="link small" data-syncpill>' + esc(T('Connection details')) + '</button>' : '';
    if (b.compact) return '<div class="sb sb-' + b.tone + ' sb-compact"><span class="sb-ic" aria-hidden="true">' + SI[b.icon] + '</span><p class="sb-tx"><b>' + esc(T(b.title)) + '</b> ' + esc(line) + '</p>' + det + '</div>';
    return '<div class="sb sb-' + b.tone + '"><span class="sb-ic" aria-hidden="true">' + SI[b.icon] + '</span><div class="sb-tx"><b>' + esc(T(b.title)) + '</b>' +
      (line ? '<p>' + esc(line) + '</p>' : '') +
      (b.progress ? '<span class="sb-prog" aria-hidden="true"><i></i></span>' : '') +
      (b.retry || b.details ? '<div class="sb-act">' + (b.retry ? retryButton('btn sm', 'data-sbretry') : '') + det + '</div>' : '') +
      '</div></div>';
  }
  // Retry sync. Disabled with "Trying…" (and aria-busy) only while an attempt the learner asked for is running; a
  // quiet automatic retry leaves it as it is, so it does not flicker. Unavailable, with the reason beside it, while
  // the device has no network at all (a retry could not reach anything).
  function userBusy() { return !!(S.syncing && S.syncManual) || !!SY.userWaiting; }
  function retryButton(cls, attr) {
    if (userBusy()) return '<button type="button" class="' + cls + '" ' + attr + ' disabled aria-busy="true">' + esc(T('Trying…')) + '</button>';
    if (!NETR.deviceOnline(deviceNet())) return '<button type="button" class="' + cls + '" ' + attr + ' disabled aria-describedby="rt-why">' + esc(T('Retry sync')) + '</button><span class="small muted" id="rt-why">' + esc(T('Available once this device has a network.')) + '</span>';
    return '<button type="button" class="' + cls + '" ' + attr + '>' + esc(T('Retry sync')) + '</button>';
  }
  function setSyncDot() {
    var st = syncState(), text = syncText(st), n = pendingList().length, now = Date.now();
    // While a retry the learner asked for runs, the warning it came from stays (with Trying…) instead of vanishing.
    var bst = st === 'syncing' && SY.userWaiting && SY.fail ? (SY.fail === 'timeout' ? 'unreachable' : SY.fail) : st;
    // 1.0.18: in the first 20 seconds after the app starts or a learner signs in, one failed attempt to reach the
    // server shows no warning while the automatic retry runs (an iPhone often has no route yet at that moment; the
    // owner saw the amber warning and then a successful retry). A second failure, or a retry the learner asked for,
    // shows it as before. The status pill is unchanged.
    var grace = SYNC_GRACE_FROM + 20000 - now;
    if (bst === 'unreachable' && SY.tries <= 1 && grace > 0 && !SY.userWaiting) {
      bst = 'quiet';
      clearTimeout(SY.graceTimer); SY.graceTimer = setTimeout(setSyncDot, grace + 50);
    }
    if (bst !== BAN.st) { if (bst === 'synced') { if (BAN.shown) BAN.okUntil = now + 3000; BAN.shown = false; } BAN.st = bst; BAN.at = now; }
    var settle = bst === 'pending' ? 3000 : bst === 'syncing' ? 800 : 0, age = now - BAN.at;
    var b = NETR.banner(bst, n, { settled: age >= settle, justSynced: now < BAN.okUntil });
    clearTimeout(BAN.timer);
    if (settle && age < settle) BAN.timer = setTimeout(setSyncDot, settle - age + 20);
    else if (b && bst === 'synced') BAN.timer = setTimeout(setSyncDot, BAN.okUntil - now + 20);
    if (b && bst !== 'synced') BAN.shown = true; // a warning was on screen: confirm briefly once everything has synced
    var cls = NETR.pill(st).cls, inner = pillInner(st);
    $$('button.sync-pill').forEach(function (a) {
      a.className = 'sync-pill p-' + cls;
      if (a.dataset.k !== inner) { a.innerHTML = inner; a.dataset.k = inner; }
      // The accessible name starts with the words on the pill, so voice control ("tap Can't sync") finds it.
      a.setAttribute('aria-label', T(NETR.pill(st).label, { n: n }) + '. ' + (text ? T('Sync status: {status}', { status: text }) : T('Sync status')) + ' ' + T('Open sync details.'));
    });
    $$('[data-syncbanner]').forEach(function (el) {
      var html = b ? bannerHtml(b, n) : '', key = (b ? bst + n + (userBusy() ? 's' : '') + (NETR.deviceOnline(deviceNet()) ? '' : 'o') : '');
      if (el.dataset.k === key) return;
      el.dataset.k = key;
      if (!b) { el.hidden = true; el.innerHTML = ''; return; }
      el.innerHTML = html; el.hidden = false;
      // Fades in only when the status itself changes, not every time a screen is drawn.
      el.classList.toggle('in', BAN.key !== key);
    });
    BAN.key = b ? bst + n + (userBusy() ? 's' : '') + (NETR.deviceOnline(deviceNet()) ? '' : 'o') : '';
    $$('[data-syncpanel]').forEach(fillSyncPanel);
  }
  // Retry Sync from a banner or the details panel: start the back-off again and send entries the server refused.
  function retryNow() {
    SY.tries = 0; if (SY.fail === 'offline') SY.fail = '';
    // Tapped while a quiet automatic attempt is running: this one runs straight after it, and the button says so.
    SY.userWaiting = true; setSyncDot();
    return sync(true).then(function () { SY.userWaiting = false; setSyncDot(); }, function () { SY.userWaiting = false; setSyncDot(); });
  }
  document.addEventListener('click', function (ev) {
    var t = ev.target.closest ? ev.target.closest('[data-syncpill],[data-sbretry]') : null; if (!t) return;
    ev.preventDefault();
    if (t.hasAttribute('data-sbretry')) { if (!t.disabled) retryNow(); return; }
    openSyncSheet();
  });
  function openSyncSheet() {
    if ($('.sheet-bg .sheet [data-syncpanel]')) return;
    sheet('<h2>' + esc(T('Sync on this device')) + '</h2><div data-syncpanel></div><div class="btns"><button class="btn ghost block" type="button" data-close>' + esc(T('Close')) + '</button></div>', function (root) { fillSyncPanel($('[data-syncpanel]', root)); });
  }
  // One timer at most. While the app is in the background (wl:pause, or the web page hidden) no timer runs, so a long
  // disconnection does not keep waking the phone: returning to the app, a network change or Retry sync starts again.
  function scheduleRetry() {
    clearTimeout(SY.timer); SY.timer = 0;
    if (SY.paused) { SY.due = true; return; }
    SY.timer = setTimeout(function () { SY.timer = 0; sync(); }, NETR.retryDelay(SY.tries, Math.random(), SY.fail));
  }
  function pauseRetries() { SY.paused = true; if (S.syncing) SY.slept = true; if (SY.timer) { clearTimeout(SY.timer); SY.timer = 0; SY.due = true; } }
  // Back in the app: read the network afresh, then follow the resume plan (netstate.js): retry at once only when the
  // last attempt is not recent, and start the back-off again only after a longer time away or a network change.
  function resumeSync(away) {
    SY.paused = false;
    var was = S.net;
    return (NAT.netStatus ? NAT.netStatus() : Promise.resolve(null)).then(function (v) {
      if (v) S.net = v;
      if (!S.account) return;
      var now = Date.now(), changed = !!(v && NETR.netChanged(was, v));
      var plan = NETR.resumePlan({ away: away || 0, sinceTry: now - (SY.lastTry || 0), sinceOk: now - (SY.lastOk || 0), failing: !!SY.fail, pending: pendingList().length, netChanged: changed });
      if (changed) setSyncDot();
      if (plan.reset) SY.tries = 0;
      if (plan.sync) { SY.due = false; sync(); } else if (SY.due || SY.fail || pendingList().length) { SY.due = false; scheduleRetry(); }
    });
  }
  // The phone's network changed (Wi-Fi or mobile data back, a VPN connected, reconnected or switched off): try again
  // soon, from the start of the back-off. Changes arrive in bursts while a VPN reconnects, so wait for them to settle.
  function onNet(v) {
    var was = S.net; S.net = v;
    if (!NETR.netChanged(was, v)) return;
    setSyncDot();
    if (!S.account || !NETR.deviceOnline(v)) return;
    netKick();
  }
  // A network that keeps flapping (a VPN in a reconnect loop) must not become a retry storm: the back-off starts
  // again at most once a minute, and network-triggered syncs run at most every 10 seconds.
  function netKick() {
    var now = Date.now();
    if (now - (SY.netResetAt || 0) > 60e3) { SY.tries = 0; SY.netResetAt = now; }
    clearTimeout(SY.netTimer);
    SY.netTimer = setTimeout(function () { SY.netSyncAt = Date.now(); if (SY.fail || pendingList().length) sync(); }, Math.max(1500, (SY.netSyncAt || 0) + 10e3 - now));
  }
  window.addEventListener('wl:net', function (e) { onNet(e.detail); });
  if (NAT.netStatus) NAT.netStatus().then(function (v) { if (v) { S.net = v; setSyncDot(); } });
  // manual: the learner pressed Retry sync. Entries the server refused are only sent again then, or after an edit.
  function sync(manual) {
    if (!S.account) return Promise.resolve();
    if (updateLevel() === 'required') { SY.fail = 'update'; setSyncDot(); return Promise.resolve(); }
    if (SY.fail === 'update') SY.fail = '';
    if (S.syncing) { if (manual) S.againManual = true; S.again = S.again || S.syncP.then(function () { var m = S.againManual; S.again = null; S.againManual = false; return sync(m); }); return S.again; }
    clearTimeout(SY.timer); SY.timer = 0;
    S.syncing = true; S.syncManual = !!manual; setSyncDot();
    S.syncP = doSync(manual);
    return S.syncP;
  }
  // The Worker takes at most 200 entries and 600 KB per call: send smaller batches, one after another.
  var BATCH = 50, BATCH_BYTES = 400000;
  function batches(list) {
    var out = [], cur = [], size = 0;
    list.forEach(function (e) {
      var n = JSON.stringify(strip(e)).length;
      if (cur.length && (cur.length >= BATCH || size + n > BATCH_BYTES)) { out.push(cur); cur = []; size = 0; }
      cur.push(e); size += n;
    });
    if (cur.length) out.push(cur);
    return out;
  }
  // Bumped on every log-out. A sync answer that arrives after a log-out (or a log-in to another account) is
  // dropped, so it can never be written into the next account's logbook.
  var SESSION = 0;
  function stale(gen) { if (gen !== SESSION) { var e = new Error('signed out'); e.stale = true; throw e; } }
  function pushBatch(group, gen) {
    var pushed = {}; group.forEach(function (e) { pushed[e.id] = e; });
    var conflicts = 0;
    return api('/api/app/sync', { entries: group.map(strip) }, { timeout: 30000 }).then(function (res) {
      stale(gen);
      if (!res.ok) { var er = new Error(res.error || 'Sync failed'); er.status = res._status; er.nojson = !!res._nojson; er.auth = res.auth === false; throw er; }
      var answered = {};
      var jobs = (res.saved || []).map(function (s) {
        answered[s.id] = true;
        var local = S.entries.find(function (x) { return x.id === s.id; });
        if (s.conflict) return resolveConflict(local, s.server, typeof res.now === 'number' ? res.now - Date.now() : 0) && ++conflicts;
        // Edited again while this push was in flight: keep the newer local edit and send it next time.
        if (local && local !== pushed[s.id]) { local.updatedAt = s.updatedAt; conflicts++; return put('entries', local); }
        if (s.deleted) { S.entries = S.entries.filter(function (x) { return x.id !== s.id; }); return del('entries', s.id); }
        var merged = Object.assign({}, s); if (local && local._new) delete merged._new;
        return saveLocal(merged);
      });
      // Only the server's answer marks an entry as synced. One it refused, or left out of its answer, stays
      // unsynced on this device with the reason, and is not sent again until it is edited or Retry sync is pressed.
      group.forEach(function (e) {
        if (answered[e.id]) return;
        var why = (res.rejected || []).filter(function (x) { return x.id === e.id; })[0];
        var local = S.entries.find(function (x) { return x.id === e.id; });
        if (local && local === pushed[e.id]) { local._syncError = (why && why.reason) || 'not-accepted'; jobs.push(put('entries', local)); }
      });
      return Promise.all(jobs).then(function () { if (S.conflictToast) { S.conflictToast = false; toast(T('A scan was also changed on another device. The most recent version was kept.'), 6000); } return conflicts; });
    });
  }
  // The last 12 sync attempts on this device, for the details panel: time, result kind, how long it took and the kind
  // of network (Wi-Fi, mobile data, VPN). No entry content, server text, addresses or account details. Capped, so it
  // never grows. 1.0.19: a failure also keeps why, as a code only: the server's HTTP status ("HTTP 403") or the name
  // of the error ("UnknownError"), so a failure seen on a phone can be explained. An attempt the phone slept through
  // keeps no duration (it would count the days the app was asleep).
  var LOG_MAX = 12;
  function attemptLog() { try { var a = JSON.parse(localStorage.getItem('wl-synclog') || '[]'); return Array.isArray(a) ? a.slice(-LOG_MAX) : []; } catch (e) { return []; } }
  function failWhy(ex) {
    if (ex && ex.status) return 'HTTP ' + (parseInt(ex.status, 10) || 0);
    return String((ex && ex.name) || '').replace(/[^A-Za-z]/g, '').slice(0, 30);
  }
  function logAttempt(ok, kind, why) {
    var d = deviceNet(), t = d.known ? (d.transports || []).filter(function (x) { return x !== 'vpn'; }) : [];
    var net = !d.known ? '' : !d.connected ? 'none' : (t[0] || (NETR.vpnOnly(d) ? 'none' : '')) + (d.vpn ? '+vpn' : '');
    var a = attemptLog(); a.push({ at: Date.now(), ok: !!ok, kind: kind || '', why: why || '', ms: SY.lastTry && !SY.slept ? Date.now() - SY.lastTry : 0, net: net, re: S.dbReopenedNew ? 1 : 0 }); S.dbReopenedNew = false;
    try { localStorage.setItem('wl-synclog', JSON.stringify(a.slice(-LOG_MAX))); } catch (e) { /* storage blocked */ }
  }
  function doSync(manual) {
    var dirty = S.entries.filter(function (e) { return e._dirty && (manual || !e._syncError); });
    var conflicts = 0, gen = SESSION;
    SY.lastTry = Date.now(); SY.slept = false;
    var push = batches(dirty).reduce(function (p, group) { return p.then(function () { return pushBatch(group, gen).then(function (c) { conflicts += c; }); }); }, Promise.resolve());
    return push.then(function () { return pullAll(0, gen); }).then(function () {
      return api('/api/app/signoffs').then(function (r) { stale(gen); if (r.ok) return setPending(r.signoffs); });
    }).then(function () { return loadAssessments(gen); }).then(function () {
      SY.fail = ''; SY.ran = true; SY.lastOk = Date.now(); SY.err = null; logAttempt(true, '');
      if (mbState() === 'on') mbRun(); // D-118: photos and clips follow their scans
      window.dispatchEvent(new CustomEvent('wl:synced')); // 1.0.18: the server answers again (guide status retries)
      // Started offline: the account details and supervisor links could not load then, so fetch them now.
      if (!S.me) loadMe();
      // Supervisor links carry each supervisor's verification: refreshed with sync at most every five minutes, so an
      // approval (or a pause) reaches the learner without restarting the app.
      if (!S.links || linksStale(300e3)) loadLinks();
      return setKv('lastSyncOk', SY.lastOk);
    }, function (ex) {
      if (ex && ex.stale) return;
      // Kept on this device either way. Offline or no answer: wait for the connection. Anything else: show it.
      // Which failure it was decides the words shown: no network here, server unreachable from here, no answer in
      // time, the login ended, or a refusal. Only the kind and time are kept, never server text or entry content.
      SY.ran = true;
      SY.fail = !S.account ? '' : NETR.classify(ex, deviceNet());
      SY.err = SY.fail ? { kind: SY.fail, at: Date.now(), status: (ex && ex.status) || 0, vpn: !!(S.net && S.net.vpn) } : null;
      if (SY.fail) { logAttempt(false, SY.fail, failWhy(ex)); rateTrouble(); }
    }).then(function () {
      S.syncing = false; S.syncManual = false;
      if (!S.account || gen !== SESSION) return;
      // The server answered although the phone last said "no network": that reading is stale, so read it again.
      // Likewise a VPN reported with nothing under it: the server answered, so there is a network. Until the phone says
      // otherwise the reading is treated as unknown (never Offline while syncs are succeeding).
      if (!SY.fail && S.net && NETR.vpnOnly(S.net)) S.net = Object.assign({}, S.net, { underlying: null });
      if (!SY.fail && S.net && S.net.known && (!S.net.connected || S.net.underlying === null) && NAT.netStatus) NAT.netStatus().then(function (v) { if (v) { S.net = NETR.vpnOnly(v) ? Object.assign({}, v, { underlying: null }) : v; setSyncDot(); } });
      var left = S.entries.some(function (e) { return e._dirty && !e._syncError; });
      if (SY.fail === 'auth') { /* signed out: nothing to retry until the learner signs in */ }
      else if (SY.fail || left) { SY.tries++; scheduleRetry(); } else SY.tries = 0;
      setSyncDot(); resumeShares();
      // Send rebased edits straight away, at most twice in a row so a misbehaving server cannot loop us.
      if (!conflicts) S.rebases = 0; else if (!S.again && (S.rebases = (S.rebases || 0) + 1) <= 2) sync();
      // 1.0.18: a sync that finishes while a sheet is open (Retry sync in the sync panel) or a form is being typed in
      // leaves the screen as it was; redrawSynced() then draws it when the sheet closes, so scans pulled down show at
      // once instead of after a restart.
      S.syncRedraw = true; redrawSynced();
    });
  }
  function redrawSynced() {
    if (!S.syncRedraw || ['home', 'log', 'progress', 'entry', 'assess'].indexOf(route().name) < 0) return;
    if (document.querySelector('form[data-dirty]') || document.querySelector('.sheet-bg')) return;
    S.syncRedraw = false; render(true);
  }
  // The server had a newer copy than the one this device edited (another device, or a supervisor's sign-off).
  // A restored backup never overwrites a live server copy: the server copy wins. Otherwise the learner's latest
  // edit wins, rebased on the server copy so it saves next time; the server keeps the sign-off only if the
  // signed fields are unchanged. Returns true when the entry needs pushing again.
  // Audit 12 Nov 2026: the same scan changed on two devices. Until now this phone's copy always won, so an older
  // offline edit could overwrite a newer one. Now the more recent edit wins (this phone's edit time, corrected by the
  // server clock), the other version is kept on this phone (kv 'conflicts', last 20) and the learner is told.
  function keepConflict(lost) { var list = (S.kv.conflicts || []).concat([{ at: Date.now(), entry: strip(lost) }]).slice(-20); return setKv('conflicts', list); }
  function resolveConflict(local, server, skew) {
    if (!local || !server) return false;
    if (local._restored && !server.deleted) { saveLocal(server); return false; }
    // A supervisor signing the scan also moves its server time on: that is not an edit from another device, and the
    // learner's edit keeps winning (the server then voids the sign-off with a record of why), as before.
    var bySigning = server.signoff && server.signoff.at && Math.abs(Date.parse(server.signoff.at) - server.updatedAt) < 60000;
    if (!bySigning && local._editedAt && server.updatedAt && server.updatedAt > local._editedAt + (skew || 0) + 5000) {
      keepConflict(local); S.conflictToast = true;
      if (server.deleted) { S.entries = S.entries.filter(function (x) { return x.id !== server.id; }); dropImages(server.id); del('entries', server.id); return false; }
      saveLocal(server); return false;
    }
    if (!server.deleted) keepConflict(server);
    local.updatedAt = server.updatedAt;
    put('entries', local);
    return true;
  }
  // Pull every change since the last sync, a page at a time.
  function pullAll(guard, gen) {
    var q = '/api/app/sync?since=' + (S.kv.lastSync || 0) + (S.kv.lastSyncAfter ? '&after=' + encodeURIComponent(S.kv.lastSyncAfter) : '');
    return api(q).then(function (res) {
      stale(gen);
      if (!res.ok) { var er = new Error(res.error || 'Sync failed'); er.status = res._status; er.nojson = !!res._nojson; er.auth = res.auth === false; throw er; }
      var fresh = [];
      return Promise.all((res.entries || []).map(function (e) {
        var local = S.entries.find(function (x) { return x.id === e.id; });
        if (local && local._dirty) return null;
        var so = e.signoff, old = local && local.signoff;
        if (local && so && so.method !== 'in-person' && (!old || old.code !== so.code || old.status !== so.status)) fresh.push({ id: e.id, code: so.code, status: so.status, name: so.name || T('Your supervisor') });
        if (e.deleted) { S.entries = S.entries.filter(function (x) { return x.id !== e.id; }); dropImages(e.id); return del('entries', e.id); }
        return saveLocal(e);
      })).then(function () {
        if (!fresh.length) return;
        var keep = news().filter(function (n) { return !fresh.some(function (f) { return f.id === n.id; }); });
        toast(newsText(fresh), 4000);
        if (fresh.some(function (f) { return f.status === 'confirmed'; })) rateMoment('signed');
        return setKv('news', keep.concat(fresh).slice(-50));
      }).then(function () { return setKv('lastSyncAfter', res.after || ''); }).then(function () { return setKv('lastSync', res.now); }).then(function () {
        if (res.more && (guard || 0) < 200) return pullAll((guard || 0) + 1, gen);
      });
    });
  }
  // ---------- Automatic photo and clip backup (owner, 19 Nov 2026, D-118) ----------
  // A learner removed the home screen copy of Wavelength and lost the clips of a signed-off scan: the written record
  // synced, the clips never left the phone. Now every photo and clip is encrypted on this phone (mediabackup.js) and
  // uploaded once its scan has synced, and a phone that signs in brings back what it does not hold. The backup key is
  // kept in this account's database on the phone (kv mk) and, on the server, only wrapped with the password, so it is
  // set up whenever the password is in hand: logging in, creating the account, a new password, or the Home card for a
  // phone that was already signed in. Wavelength's servers never hold the key or an unencrypted photo.
  var MB = { busy: false, again: false, left: 0, full: false, pw: '', p: null };
  // Home, including the moments after logging in, when the address still reads #/login.
  function mbHome() { return ['home', 'login', 'signup', 'reset'].indexOf(route().name) >= 0; }
  function mbOn() { return !!(S.me && S.me.mediaBackup && window.WLMB && window.crypto && crypto.subtle); }
  function mbState() { return !mbOn() ? 'off' : S.kv.mk ? 'on' : S.kv.mkLocked ? 'locked' : 'needpw'; }
  function mbSetKey(raw, kid) { return setKv('mk', WLMB.b64(raw)).then(function () { return setKv('mkid', kid); }).then(function () { return setKv('mkLocked', false); }); }
  // Wrap a key with the password and store it; reset replaces a different key (and the server drops what it made).
  function mbStore(raw, pw, reset) {
    return WLMB.wrap(raw, pw).then(function (w) {
      w.password = pw; if (reset) w.reset = true;
      return api('/api/app/media/key', w).then(function (r) { if (!r.ok) throw new Error(r.error || T('Something went wrong.')); return mbSetKey(raw, w.kid); });
    });
  }
  // pw is known to be this account's password (it was just used to log in, sign up, reset or change it).
  function mbWithPassword(pw) {
    if (!mbOn() || !pw) return Promise.resolve(mbState());
    return api('/api/app/media/key').then(function (res) {
      if (!res.ok) return mbState();
      var local = S.kv.mk ? WLMB.unb64(S.kv.mk) : null;
      if (!res.key) return mbStore(local || WLMB.newKey(), pw).then(mbState);
      return WLMB.unwrap(res.key, pw).then(function (raw) { return mbSetKey(raw, res.key.kid); }, function () {
        // Wrapped with another password: it was reset. The same key on this phone is wrapped again with the new one;
        // otherwise the backup waits for the previous password (Unlock your photo backup, on Home).
        if (local && S.kv.mkid === res.key.kid) return mbStore(local, pw);
        return setKv('mk', null).then(function () { return setKv('mkLocked', true); });
      }).then(mbState);
    }).then(function (st) { if (st === 'on') mbRun(); return st; }, function () { return mbState(); });
  }
  // A photo or clip saved again (edited): back it up again.
  function mbForget(ids) { if (!ids.length || !S.kv.mbDone) return Promise.resolve(); var d = Object.assign({}, S.kv.mbDone); ids.forEach(function (id) { delete d[id]; }); return setKv('mbDone', d); }
  function mbUp(r, e, srv, raw, kid) {
    var known = (e.media || []).filter(function (m) { return m && m.id === r.id && m.sha256; })[0];
    return (known ? Promise.resolve(known.sha256) : WLMB.sha(r.blob)).then(function (h) {
      if (srv && srv.sha === h) return { sha: h };
      return WLMB.seal(raw, r).then(function (buf) {
        return NAT.net('/api/app/media?id=' + encodeURIComponent(r.id) + '&entry=' + encodeURIComponent(r.entryId) + '&sha=' + h + '&kid=' + encodeURIComponent(kid), { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/octet-stream' }, body: buf, timeout: 180000 });
      }).then(function (res) {
        if (res.ok) return { sha: h };
        return res.json().catch(function () { return {}; }).then(function (j) { return j.full ? 'full' : j.rekey ? 'rekey' : null; });
      });
    }).catch(function () { return null; }); // offline or refused: tried again on the next sync
  }
  function mbDown(id, raw) {
    return NAT.net('/api/app/media?id=' + encodeURIComponent(id), { credentials: 'same-origin', timeout: 180000 })
      .then(function (r) { if (!r.ok) throw new Error('not backed up'); return r.arrayBuffer(); })
      .then(function (buf) { return WLMB.open(raw, buf, id); })
      .then(function (rec) { return getOne('images', id).then(function (have) { return have ? null : put('images', rec); }); });
  }
  // Upload what the backup lacks, then bring back what this phone lacks. One run at a time; asked again while running,
  // it runs once more after.
  function mbRun() {
    if (mbState() !== 'on' || !S.account || !S.db) return Promise.resolve();
    if (MB.busy) { MB.again = true; return MB.p; }
    MB.busy = true;
    var gen = SESSION, raw = WLMB.unb64(S.kv.mk), kid = S.kv.mkid, done = Object.assign({}, S.kv.mbDone || {}), bad = Object.assign({}, S.kv.mbBad || {}), got = 0, rekey = false;
    MB.p = api('/api/app/media/list').then(function (res) {
      stale(gen);
      if (!res.ok) throw new Error(res.error || 'list');
      var srv = {}; (res.items || []).forEach(function (x) { srv[x.id] = x; });
      var live = {}; S.entries.forEach(function (e) { if (!e.deleted) (e.images || []).forEach(function (im) { live[im.id] = e; }); });
      return all('images').then(function (recs) {
        var have = {}; recs.forEach(function (r) { have[r.id] = 1; });
        var up = recs.filter(function (r) { var e = live[r.id]; return e && e.id === r.entryId && !e._dirty && !(srv[r.id] && done[r.id] === srv[r.id].sha); });
        var down = Object.keys(srv).filter(function (id) { return !have[id] && live[id] && !bad[id]; });
        MB.left = up.length + down.length; MB.full = false; mbPaint();
        var chain = Promise.resolve(), stop = false;
        up.forEach(function (r) {
          chain = chain.then(function () {
            if (stop) return; stale(gen);
            return mbUp(r, live[r.id], srv[r.id], raw, kid).then(function (st) {
              if (st && st.sha) done[r.id] = st.sha;
              if (st === 'full') { MB.full = true; stop = true; }
              if (st === 'rekey') { rekey = true; stop = true; }
              MB.left = Math.max(0, MB.left - 1); mbPaint();
            });
          });
        });
        down.forEach(function (id) {
          chain = chain.then(function () {
            if (stop) return; stale(gen);
            return mbDown(id, raw).then(function (r) { if (r !== null) got++; done[id] = srv[id].sha; }, function (ex) { if (!netFail(ex)) bad[id] = 1; })
              .then(function () { MB.left = Math.max(0, MB.left - 1); mbPaint(); });
          });
        });
        return chain;
      });
    }).then(function () {
      return setKv('mbDone', done).then(function () { return setKv('mbBad', bad); }).then(function () {
        // Another phone started a new backup: this phone's key is out of date, so it asks for the password again.
        if (rekey) return setKv('mk', null).then(function () { return setKv('mkLocked', false); });
      });
    }).catch(function () { /* offline, signed out or the list failed: the next sync tries again */ }).then(function () {
      MB.busy = false; mbPaint();
      if (got && gen === SESSION && (mbHome() || ['entry', 'log'].indexOf(route().name) >= 0) && !$('.sheet')) render(true);
      if (rekey && mbHome()) render(true);
      if (MB.again) { MB.again = false; mbRun(); }
    });
    return MB.p;
  }
  function mbText() { return T('Automatic backup is on. Photos and clips are encrypted on this phone before they are uploaded, and only you can open them.') + (MB.left ? ' ' + T('Still to back up: {n}.', { n: MB.left }) : ''); }
  function mbPaint() { var el = $('#mbstat'); if (el) el.textContent = mbText(); }
  // Home and the Back up page: turn it on (a phone signed in before backup existed), unlock it (the password was
  // reset since the backup was made), or say the space is full.
  function mbCard() {
    var st = mbState();
    var pwField = function (id, label, ac) { return '<div class="field"><label for="' + id + '">' + esc(label) + '</label><input id="' + id + '" type="password" autocomplete="' + ac + '" required></div>'; };
    if (st === 'needpw') return '<form class="card" id="mbon" novalidate><div class="row"><span class="muted">' + I.cloud + '</span><div class="grow"><h3>' + esc(T('Turn on automatic photo backup')) + '</h3><p class="small muted" style="margin:0">' + esc(T('Your photos and clips are encrypted on this phone and backed up as you save them, so a new phone gets them back when you sign in. Only you can open them. Enter your Wavelength password once to turn it on.')) + '</p></div></div>' + pwField('mbpw', T('Password'), 'current-password') + '<div class="btns"><button class="btn teal sm" type="submit">' + esc(T('Turn on backup')) + '</button></div></form>';
    if (st === 'locked') return '<form class="card" id="mbunlock" novalidate><h3>' + esc(T('Unlock your photo backup')) + '</h3><p class="small muted">' + esc(T('Your password was changed since your photos were backed up. Enter your previous password to unlock them on this phone.')) + '</p>' + pwField('mbold', T('Previous password'), 'off') + pwField('mbcur', T('Current password'), 'current-password') + '<div class="btns"><button class="btn teal sm" type="submit">' + esc(T('Unlock')) + '</button><button class="btn ghost sm" type="button" id="mbnew">' + esc(T('Start a new backup instead')) + '</button></div></form>';
    if (st === 'on' && MB.full) return '<div class="card"><p class="small" style="margin:0">' + esc(T('Your photo backup space is full. Export older scans with their images, then delete them from Wavelength to make room.')) + '</p></div>';
    return '';
  }
  document.addEventListener('submit', function (ev) {
    var f = ev.target; if (!f || (f.id !== 'mbon' && f.id !== 'mbunlock')) return;
    ev.preventDefault(); var b = $('button[type=submit]', f); busy(b, true);
    var fail = function (ex) { busy(b, false); toast((ex && ex.message) || T('Something went wrong.'), 5000); };
    if (f.id === 'mbon') {
      var pw = $('#mbpw', f).value;
      api('/api/app/media/check', { password: pw }).then(function (r) { if (!r.ok) throw new Error(r.error); return mbWithPassword(pw); }).then(function (st) {
        if (st === 'on') toast(T('Photo backup is on.')); render(true);
      }).catch(fail);
      return;
    }
    var old = $('#mbold', f).value, cur = $('#mbcur', f).value;
    api('/api/app/media/check', { password: cur }).then(function (r) { if (!r.ok) throw new Error(r.error); return api('/api/app/media/key'); }).then(function (res) {
      if (!res.ok || !res.key) throw new Error(T('Something went wrong.'));
      var nope = function () { throw new Error(T('That previous password did not unlock the backup.')); };
      return WLMB.unwrap(res.key, old).catch(function () { return res.prev ? WLMB.unwrap(res.prev, old) : nope(); }).catch(nope).then(function (raw) {
        return WLMB.kid(raw).then(function (k) { if (k !== res.key.kid) nope(); return mbStore(raw, cur); });
      });
    }).then(function () { toast(T('Unlocked. Your photos are coming back.')); render(true); mbRun(); }).catch(fail);
  });
  document.addEventListener('click', function (ev) {
    var b = ev.target && ev.target.closest ? ev.target.closest('#mbnew') : null; if (!b) return;
    var f = b.form, cur = $('#mbcur', f).value;
    if (!cur) { toast(T('Enter your current password first.'), 5000); $('#mbcur', f).focus(); return; }
    sheet('<h2>' + esc(T('Start a new backup instead')) + '</h2><p class="small">' + esc(T('Photos and clips backed up with your previous password will be removed from the backup. Everything on this phone is then backed up again.')) + '</p><div class="btns"><button class="btn teal block" data-ok>' + esc(T('Start a new backup')) + '</button><button class="btn ghost block" data-no>' + esc(T('Cancel')) + '</button></div>', function (root) {
      $('[data-no]', root).onclick = function () { closeSheet(); };
      $('[data-ok]', root).onclick = function () {
        busy(this, true);
        api('/api/app/media/check', { password: cur }).then(function (r) { if (!r.ok) throw new Error(r.error); return mbStore(WLMB.newKey(), cur, true); })
          .then(function () { return setKv('mbDone', {}); }).then(function () { closeSheet(); toast(T('Photo backup is on.')); render(true); mbRun(); })
          .catch(function (ex) { closeSheet(); toast((ex && ex.message) || T('Something went wrong.'), 5000); });
      };
    });
  });
  function dropImages(entryId) { return imagesFor(entryId).then(function (list) { return Promise.all(list.map(function (r) { return del('images', r.id); })); }).catch(function () {}); }
  function loadAssessments(gen) {
    if (gen === undefined) gen = SESSION;
    return api('/api/app/assessments').then(function (res) { stale(gen); if (res.ok) { S.assessments = res.assessments || []; setKv('assessments', S.assessments); } });
  }
  function signedAssessments() { return S.assessments.filter(function (a) { return a.status === 'signed'; }); }

  // ---------- Progress against targets (shared engine in progress.js) ----------
  function profile() { return (S.account && S.account.profile) || {}; }
  function myPaths() { var p = (profile().pathways || []).filter(function (x) { return PATHS[x]; }); return p.length ? p : ['general']; }
  function pathwayStats(pid) { return ENG.pathway(pid, live(), profile(), signedAssessments(), today()); }
  function moduleStats(pw, mod, entries) { return ENG.moduleStats(mod, entries, profile().targets, signedAssessments()); }
  function ring(frac, colour, label) {
    var r = 27, c = 2 * Math.PI * r, col = 'var(--' + ({ red: 'red', amber: 'amber', green: 'green' }[colour] || 'red') + ')';
    return '<div class="ring"><svg width="64" height="64" viewBox="0 0 64 64"><circle cx="32" cy="32" r="' + r + '" fill="none" style="stroke:var(--sand)" stroke-width="6"/><circle cx="32" cy="32" r="' + r + '" fill="none" style="stroke:' + col + '" stroke-width="6" stroke-linecap="round" stroke-dasharray="' + (c * Math.max(0.02, frac)).toFixed(1) + ' ' + c.toFixed(1) + '" transform="rotate(-90 32 32)"/></svg><b>' + label + '</b></div>';
  }
  function barRow(label, n, target, kind) {
    if (kind === 'max') {
      var bad = n > target;
      return '<div class="bar-row"><div class="lbl"><span>' + esc(label) + '</span><b>' + esc(T('{n} of {m} allowed', { n: n, m: target })) + '</b></div><div class="bar ' + (bad ? 'over' : 'green') + '"><i style="width:' + Math.min(100, target ? 100 * n / target : 0) + '%"></i></div></div>';
    }
    var f = target ? Math.min(1, n / target) : 1, col = f >= 1 ? 'green' : f >= 1 / 3 ? 'amber' : '';
    return '<div class="bar-row"><div class="lbl"><span>' + esc(label) + '</span><b>' + n + ' / ' + target + (f >= 1 ? ' ✓' : '') + '</b></div><div class="bar ' + col + '"><i style="width:' + (100 * f) + '%"></i></div></div>';
  }
  function gapText(g) {
    if (g.k === 'scans') return plural(g.n, 'more scan');
    if (g.k === 'supervised') return T('{n} more supervised', { n: g.n });
    if (g.k === 'reflections') return plural(g.n, 'more reflection');
    return T('{n} more: {what}', { n: g.n, what: T(g.label) });
  }
  function needText(s) {
    if (!s.total && !s.sup && !s.gaps.length) return plural(s.list.length, 'scan') + ' ' + T('logged');
    if (s.met) return T('Target met');
    var bits = s.gaps.map(gapText);
    return T('Still needed: {list}', { list: bits.slice(0, 2).join(', ') + (bits.length > 2 ? ' …' : '') });
  }
  // 1.0.12: outstanding requirements, replacing "Focus next". 1.0.11 picked the unmet module with the highest share
  // done, keeping the first on a tie. Every RCEM module needs a DOPS judged competent, so until one was signed every
  // module scored 0 and the first in the curriculum (AAA) was always shown. Now every open requirement of the chosen
  // pathway is listed, in the pathway's own (curriculum) order, with nothing ranked by clinical importance, and the
  // carousel reopens where the learner last left it. Uses the one progress engine, so counts match Progress.
  function outstanding(pid) {
    var ps = pathwayStats(pid), items = [];
    ps.stats.forEach(function (s, i) {
      if (s.met || !(s.gaps || []).length) return;
      items.push({ pid: pid, s: s, order: i, left: s.gaps.reduce(function (a, g) { return a + g.n; }, 0) });
    });
    // A minimum training period still running (FUSIC) is a requirement too, though no scan meets it.
    var win = ps.win, waits = win ? ps.stats.filter(function (s) { return s.mod.minDays && win.day < s.mod.minDays; }) : [];
    return { pw: ps.pw, items: items, tracked: ps.stats.some(function (s) { return s.total || s.sup || s.assessments.length || s.rules.length || s.mod.reflections; }), metAll: !items.length && ps.stats.length > 0, waits: waits, win: win };
  }
  // Pathways with something to track: 'general' only once the learner has set a target of their own.
  function focusPaths() { return myPaths().filter(function (p) { return p !== 'general' || ENG.modulesFor('general', live(), profile().targets).some(function (m) { var t = (profile().targets || {})[m.id]; return t && t.total; }); }); }
  function focusPid() { var mine = focusPaths(), want = S.kv.focusPw; return mine.indexOf(want) >= 0 ? want : mine[0] || null; }
  function reqCard(it, n, of) {
    var s = it.s, pw = PATHS[it.pid], label = T(s.mod.label);
    var bars = (s.total ? barRow(T('Scans'), s.counted, s.total) : '') + (s.sup ? barRow(T('Directly supervised'), s.supervised, s.sup) : '') + s.assessments.filter(function (a) { return a.n < a.min; }).map(function (a) { return barRow(T(a.label), a.n, a.min); }).join('');
    var asm = s.gaps.some(function (g) { return g.k === 'assessment'; });
    return '<article class="req" role="group" aria-roledescription="' + esc(T('requirement')) + '" aria-label="' + esc(T('{n} of {m}: {label}', { n: n, m: of, label: label })) + '"' + (of > 1 ? ' data-req-i="' + (n - 1) + '"' : '') + ' data-mod="' + esc(s.mod.id) + '">' +
      '<p class="eyebrow">' + esc(pwName(pw)) + (of > 1 ? ' · ' + esc(T('{n} of {m}', { n: n, m: of })) : '') + '</p><h3>' + esc(label) + '</h3>' +
      '<p class="small req-need">' + esc(T('Still needed: {list}', { list: s.gaps.map(gapText).join(', ') })) + '</p>' + (bars ? '<div class="mini">' + bars + '</div>' : '') +
      '<p class="small muted req-why">' + esc(s.ownTarget ? T('Shown because it is still open against the targets you set for this module.') : T('Shown because it is still open on your {pathway} pathway.', { pathway: pwName(pw) })) + '</p>' +
      '<div class="btns"><a class="btn teal sm" href="#/new?type=' + esc(s.mod.types[0]) + '">' + esc(T('Log one')) + '</a>' + (asm ? '<a class="btn ghost sm" href="#/assess?p=' + it.pid + '&m=' + s.mod.id + '">' + esc(T('Request assessment')) + '</a>' : '') + '<a class="btn ghost sm" href="#/progress/' + it.pid + '">' + esc(T('Details')) + '</a></div></article>';
  }
  function reqDone(o, pid) {
    if (!o.tracked) return '<div class="card"><h3>' + esc(pwName(PATHS[pid])) + '</h3><p class="small muted">' + esc(T('This pathway has no fixed targets. Set your own under Progress, Targets, and what is still open appears here.')) + '</p><div class="btns"><a class="btn ghost sm" href="#/targets/' + pid + '">' + esc(T('Set targets')) + '</a></div></div>';
    return '<div class="card req-done"><h3>' + esc(T('Every tracked requirement is met')) + '</h3><p class="small">' + esc(T('All the targets Wavelength tracks for {pathway} are met in your logbook.', { pathway: pwName(PATHS[pid]) })) + (o.waits.length ? ' ' + esc(T('Minimum training period: {n} days to go.', { n: Math.max.apply(null, o.waits.map(function (s) { return s.mod.minDays; })) - o.win.day })) : '') + '</p><p class="small muted">' + esc(T('Your programme decides whether you are signed off. Check its current requirements with your supervisor.')) + '</p><div class="btns"><a class="btn teal sm" href="#/export">' + esc(T('Export your evidence')) + '</a></div></div>';
  }
  function focusHtmlFor() {
    var pid = focusPid(); if (!pid) return '';
    var o = outstanding(pid), mine = focusPaths();
    var pick = mine.length > 1 ? '<div class="pw-pick" role="tablist" aria-label="' + esc(T('Pathway')) + '">' + mine.map(function (p) { return '<button type="button" role="tab" data-fpw="' + p + '" aria-selected="' + (p === pid) + '">' + esc(pwName(PATHS[p])) + '</button>'; }).join('') + '</div>' : '';
    var head = '<h2 class="sec">' + esc(T('Still to do')) + (o.items.length ? ' <a href="#/outstanding/' + pid + '">' + esc(T('View all ({n})', { n: o.items.length })) + '</a>' : '') + '</h2>' + pick;
    if (!o.items.length) return head + reqDone(o, pid);
    var n = o.items.length;
    return head + '<section class="reqs" aria-roledescription="' + esc(T('carousel')) + '" aria-label="' + esc(T('Outstanding requirements for {pathway}', { pathway: pwName(PATHS[pid]) })) + '" data-reqs="' + pid + '">' +
      '<div class="req-track" tabindex="0">' + o.items.map(function (it, i) { return reqCard(it, i + 1, n); }).join('') + '</div>' +
      (n > 1 ? '<div class="req-nav"><button type="button" class="req-btn" data-reqstep="-1" aria-label="' + esc(T('Previous requirement')) + '">' + SI.chev.replace('class="chev flip"', 'class="chev"').replace('class="chev"', 'class="chev back"') + '</button><div class="req-dots">' + o.items.map(function (it, i) { return '<button type="button" data-reqdot="' + i + '" aria-label="' + esc(T('Requirement {n} of {m}: {label}', { n: i + 1, m: n, label: T(it.s.mod.label) })) + '"></button>'; }).join('') + '</div><button type="button" class="req-btn" data-reqstep="1" aria-label="' + esc(T('Next requirement')) + '">' + SI.chev.replace('class="chev flip"', 'class="chev"') + '</button></div>' : '') +
      '<p class="small muted req-order">' + esc(T('In the order of your pathway\'s curriculum, opening where you left off. Nothing here is ranked by clinical importance.')) + '</p></section>';
  }
  // Swipe (native scrolling with snap points), the arrows, the dots or the keyboard move it. It never moves on its
  // own. The card in view is found by IntersectionObserver (no scroll handler), and remembered per pathway.
  var focusIO = null;
  function bindFocus() {
    $$('[data-fpw]').forEach(function (b) { b.onclick = function () { setKv('focusPw', b.dataset.fpw).then(function () { render(true); }); }; });
    var box = $('[data-reqs]'); if (!box) return;
    var pid = box.dataset.reqs, track = $('.req-track', box), cards = $$('.req', track), dots = $$('[data-reqdot]', box), cur = 0;
    var mark = function (i) {
      cur = i;
      dots.forEach(function (d, j) { d.setAttribute('aria-current', j === i ? 'true' : 'false'); });
      cards.forEach(function (c, j) { c.setAttribute('aria-hidden', j === i ? 'false' : 'true'); c.inert = j !== i && cards.length > 1; });
      var at = Object.assign({}, S.kv.focusAt || {}); if (cards[i] && at[pid] !== cards[i].dataset.mod) { at[pid] = cards[i].dataset.mod; setKv('focusAt', at); }
    };
    var show = function (i, smooth) {
      i = Math.max(0, Math.min(cards.length - 1, i));
      var c = cards[i]; if (!c) return;
      // Only the track scrolls (never the page): the distance from the card's leading edge to the track's, which
      // works the same way in right-to-left layouts.
      var tr = track.getBoundingClientRect(), cr = c.getBoundingClientRect(), rtl = getComputedStyle(track).direction === 'rtl';
      var dx = rtl ? cr.right - tr.right : cr.left - tr.left;
      if (Math.abs(dx) > 1) track.scrollBy({ left: dx, behavior: smooth && !reducedMotion() ? 'smooth' : 'auto' });
      mark(i);
    };
    if (window.IntersectionObserver && cards.length > 1) {
      // One observer at a time: Home is redrawn on every sync, and the old cards are gone.
      if (focusIO) focusIO.disconnect();
      var io = focusIO = new IntersectionObserver(function (es) { es.forEach(function (e) { if (e.isIntersecting && e.intersectionRatio > 0.6) mark(cards.indexOf(e.target)); }); }, { root: track, threshold: [0.6] });
      cards.forEach(function (c) { io.observe(c); });
    }
    $$('[data-reqstep]', box).forEach(function (b) { b.onclick = function () { show(cur + Number(b.dataset.reqstep), true); }; });
    dots.forEach(function (d) { d.onclick = function () { show(Number(d.dataset.reqdot), true); }; });
    track.addEventListener('keydown', function (e) { if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') { e.preventDefault(); var dir = (e.key === 'ArrowRight' ? 1 : -1) * (getComputedStyle(track).direction === 'rtl' ? -1 : 1); show(cur + dir, true); } });
    // Where it opens: the card the learner last looked at, if still open; otherwise the open requirement they most
    // recently logged a scan for; otherwise the first in curriculum order.
    var start = cards.findIndex(function (c) { return c.dataset.mod === (S.kv.focusAt || {})[pid]; });
    if (start < 0) {
      var latest = live().slice().sort(sortEntries)[0];
      if (latest) start = cards.findIndex(function (c) { var m = PATHS[pid].modules.find(function (x) { return x.id === c.dataset.mod; }); return m && m.types.indexOf(latest.type) >= 0; });
    }
    show(start < 0 ? 0 : start, false);
  }
  // Every open requirement for one pathway, with a choice of order. Curriculum order is the default.
  function viewOutstanding(r) {
    var pid = r.arg && Object.prototype.hasOwnProperty.call(PATHS, r.arg) ? r.arg : focusPid() || myPaths()[0];
    var o = outstanding(pid), sort = r.q.get('sort') || 'curriculum';
    var items = o.items.slice();
    if (sort === 'most') items.sort(function (a, b) { return b.left - a.left || a.order - b.order; });
    if (sort === 'least') items.sort(function (a, b) { return a.left - b.left || a.order - b.order; });
    var opts = [['curriculum', T('Curriculum order')], ['least', T('Fewest still needed')], ['most', T('Most still needed')]];
    mount(shell({ title: T('Still to do'), back: '' },
      '<p class="small muted">' + esc(T('{n} open requirements on your {pathway} pathway, from your logbook and the targets in force.', { n: o.items.length, pathway: pwName(PATHS[pid]) })) + '</p>' +
      (o.items.length ? '<div class="seg" role="radiogroup" aria-label="' + esc(T('Order')) + '" style="margin:0 0 10px">' + opts.map(function (x) { return '<input type="radio" name="osort" id="os' + x[0] + '" value="' + x[0] + '"' + (x[0] === sort ? ' checked' : '') + '><label for="os' + x[0] + '">' + esc(x[1]) + '</label>'; }).join('') + '</div>' + items.map(function (it) { return '<div class="card">' + reqCard(it, 0, 1) + '</div>'; }).join('') : reqDone(o, pid)) +
      '<p class="small muted" style="margin-top:14px">' + esc(T('"Fewest" and "Most" count every scan, supervised scan, reflection, rule and assessment still needed. Neither is a clinical priority.')) + '</p>'));
    $$('input[name=osort]').forEach(function (i) { i.onchange = function () { history.replaceState(null, '', '#/outstanding/' + pid + '?sort=' + i.value); viewOutstanding(route()); }; });
  }
  function learnLink(mod) { var t = TYPES[mod.types[0]]; return t && t.learn ? t.learn : '/learn/'; }

  // ---------- Install ("Download the app") ----------
  // Store shells: Android's WebView has no Web Share, so text and link shares use the native Share plugin.
  if (NAT.on && NAT.plugin('Share') && !navigator.share) {
    try { navigator.share = function (d) { if (d && d.files) return Promise.reject(new Error('files')); return NAT.plugin('Share').share({ title: d.title, text: d.text, url: d.url }); }; } catch (e) {}
  }
  var standalone = window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true || /WavelengthApp/.test(navigator.userAgent) || NAT.on;
  var isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  window.addEventListener('beforeinstallprompt', function (e) { e.preventDefault(); S.installEvt = e; $$('[data-install]').forEach(function (b) { b.hidden = false; }); });
  window.addEventListener('appinstalled', function () { S.installEvt = null; toast(T('Wavelength is on your home screen.')); $$('[data-install]').forEach(function (b) { b.hidden = true; }); });
  function canInstall() { return !standalone && (S.installEvt || isIOS || /android/i.test(navigator.userAgent)); }
  function installButton(label) {
    return '<button class="get-app" type="button" data-install' + (canInstall() ? '' : ' hidden') + '><span class="ico">' + MARK(30, '#7FC4CC') + '</span><span><small>' + esc(isIOS ? T('Add to your iPhone') : T('Get it for your phone')) + '</small><b>' + esc(label || T('Download the Wavelength app')) + '</b></span></button>';
  }
  function doInstall() {
    if (S.installEvt) { S.installEvt.prompt(); S.installEvt.userChoice.then(function () { S.installEvt = null; }); return; }
    sheet('<h2>' + esc(T('Install Wavelength')) + '</h2><p class="muted">' + esc(isIOS ? T('Two taps put Wavelength on your home screen. It then opens full screen like any app and keeps your photos safe from Safari clearing its storage.') : T('Open your browser menu and choose Install app or Add to Home screen.')) + '</p>' +
      (isIOS ? '<ol class="ios-steps"><li><span>' + T('Tap the <b>Share</b> button {icon} in Safari\'s toolbar.', { icon: I.share }) + '</span></li><li><span>' + T('Scroll and tap <b>Add to Home Screen</b>.') + '</span></li><li><span>' + T('Tap <b>Add</b>. Open Wavelength from your home screen from now on.') + '</span></li></ol><p class="small muted" style="margin-top:12px">' + esc(T('Using Chrome on iPhone? Open thewavelength.co.uk/app in Safari first.')) + '</p>' : '<ol class="ios-steps"><li><span>' + T('Tap the <b>⋮</b> menu in Chrome.') + '</span></li><li><span>' + T('Tap <b>Install app</b> or <b>Add to Home screen</b>.') + '</span></li><li><span>' + esc(T('Open Wavelength from your home screen.')) + '</span></li></ol>') +
      '<div class="btns"><button class="btn block" data-close>' + esc(T('Done')) + '</button></div>');
  }

  // ---------- Router ----------
  function route() {
    var h = location.hash.replace(/^#\/?/, '').split('?')[0];
    var parts = h.split('/');
    return { name: parts[0] || 'home', arg: parts[1] || null, arg2: parts[2] || null, q: new URLSearchParams(location.hash.split('?')[1] || '') };
  }
  // Scrolls a field into view just below the sticky header (and above the sticky Save bar), so nothing the
  // learner still has to fill in sits hidden under either.
  // 1.0.11: a guided glide rather than a jump. One programmatic scroll at a time, eased over 260 to 460 ms depending
  // on the distance (Android WebView's own smooth scrolling is instant on some phones). The learner's own touch,
  // wheel or key stops it at once, and ordinary swiping is untouched: this only runs when the app moves the form on
  // purpose (Log one, a new application, a missing required field). With reduced motion it jumps. Returns a promise
  // that settles when the glide ends.
  // glide.timer: a glide waiting to start (the pause after Log one). The learner's input, or any newer glide (a
  // missing required field), cancels it, so a late "go to the date" never pulls the form away from what they are doing.
  var glide = { id: 0, timer: 0 };
  function stopGlide() { glide.id++; clearTimeout(glide.timer); glide.timer = 0; }
  ['touchstart', 'wheel', 'keydown', 'pointerdown'].forEach(function (t) { window.addEventListener(t, stopGlide, { passive: true, capture: true }); });
  function reducedMotion() { return !!(window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches); }
  function scrollToField(el, smooth) {
    if (!el) return Promise.resolve();
    var top = $('.top'), head = top ? top.getBoundingClientRect().bottom : 0;
    var to = Math.max(0, Math.min(el.getBoundingClientRect().top + window.pageYOffset - Math.max(0, head) - 14, document.documentElement.scrollHeight - window.innerHeight));
    clearTimeout(glide.timer); glide.timer = 0;
    var from = window.pageYOffset, dist = to - from, id = ++glide.id;
    if (!smooth || reducedMotion() || Math.abs(dist) < 4) { window.scrollTo(0, to); return Promise.resolve(); }
    var ms = Math.max(260, Math.min(460, 180 + Math.abs(dist) * 0.25)), t0 = 0;
    var ease = function (x) { return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2; };
    return new Promise(function (done) {
      var step = function (now) {
        if (id !== glide.id) return done();
        if (!t0) t0 = now;
        var k = Math.min(1, (now - t0) / ms);
        window.scrollTo(0, Math.round(from + dist * ease(k)));
        if (k < 1) requestAnimationFrame(step); else done();
      };
      requestAnimationFrame(step);
    });
  }
  function go(h) { if (location.hash === '#/' + h) render(); else location.hash = '#/' + h; }
  // A scan form with unsaved changes asks before any navigation (header back, tabs, links, the Android back button).
  // hashchange cannot be cancelled, so the previous address is put back without a render while the learner decides.
  var lastHash = location.hash, leaving = false;
  window.addEventListener('hashchange', function (ev) {
    var dirty = document.querySelector('form[data-dirty]');
    if (dirty && !leaving && location.hash !== lastHash) {
      var target = location.hash;
      history.replaceState(null, '', lastHash || '#/');
      sheet('<h2>' + esc(T('Discard changes?')) + '</h2><p class="muted">' + esc(T('This scan has changes you have not saved.')) + '</p><div class="btns"><button class="btn block" data-close>' + esc(T('Keep editing')) + '</button><button class="btn ghost block danger-text" style="color:var(--red)" data-discard>' + esc(T('Discard changes')) + '</button></div>', function (root) {
        $('[data-discard]', root).onclick = function () { closeSheet(); draftImages = []; if (dirty.dataset.draft) { DRAFT.leaveForm(dirty.dataset.draft); DRAFT.dropFormDraft(dirty.dataset.draft); } delete dirty.dataset.dirty; leaving = true; location.hash = target; };
      });
      return;
    }
    leaving = false;
    var from = ev && ev.oldURL && ev.oldURL.indexOf('#') >= 0 ? ev.oldURL.slice(ev.oldURL.indexOf('#')) : lastHash;
    var back = navArrive(from || '#/', location.hash || '#/');
    lastHash = location.hash;
    navReturning = back;
    render();
    navReturning = false;
    if (navRestore) applyRestore(); else if (!back || !navMem[navKey(location.hash)]) window.scrollTo(0, 0);
  });

  // ---------- 1.0.13: going back returns to the screen as it was left ----------
  // Going back (the header's back arrow, the Android back button or gesture, the browser's back) to a screen in the
  // trail that led here brings it back as the learner left it: its filters and search (which live in its address),
  // the sections that were open, and the scroll position. The position is applied as soon as the screen's content is
  // in the page (screens that load their content, like Guides, call mount() again when it arrives), before the browser
  // paints, so the screen never shows its top first. Going forward to a screen (a tab, a link) starts it at the top.
  var navTrail = [location.hash || '#/'], navMem = {}, navBack = '', navRestore = null, navReturning = false;
  try { history.scrollRestoration = 'manual'; } catch (e) { /* older browsers restore nothing anyway */ }
  function navKey(h) { return String(h || '').replace(/^#\/?/, '').split('?')[0].replace(/\/+$/, ''); }
  // Called on every address change, before the new screen is drawn: the page still shows the screen being left.
  function navArrive(from, to) {
    var m = $('main', app);
    if (m) navMem[navKey(from)] = { hash: from, y: window.pageYOffset, at: navAnchor(m), open: $$('details', m).map(function (d) { return d.open; }) };
    navTrail[navTrail.length - 1] = from; // its own address may have changed in place (a filter, a search)
    var key = navKey(to), i = -1, j;
    for (j = navTrail.length - 2; j >= 0; j--) if (navKey(navTrail[j]) === key) { i = j; break; }
    var asked = navBack && navKey(navBack) === key; navBack = '';
    // Back: asked for (back arrow, Android back), or the browser stepped to the previous address in the trail.
    var back = i >= 0 && (asked || (i === navTrail.length - 2 && navTrail[i] === to));
    navRestore = null;
    if (!back) { navTrail.push(to); if (navTrail.length > 60) navTrail.splice(0, navTrail.length - 60); return false; }
    navTrail.length = i + 1;
    var mem = navMem[key];
    // The back arrow names the bare screen; the filters and search it was left with come back with it.
    if (mem && mem.hash !== to && to.indexOf('?') < 0 && mem.hash.indexOf('?') >= 0) history.replaceState(null, '', mem.hash);
    navTrail[i] = location.hash;
    if (mem) navRestore = { key: key, y: mem.y, at: mem.at, open: mem.open, until: Date.now() + 2000 };
    return true;
  }
  // The element at the top of the visible screen (just under the header), as its place in the screen's markup, and
  // how far down the screen it is. Restoring puts that element back at that height, so a banner shown above the
  // list on one visit and not the other (the connection banner appears a moment after a screen is drawn) does not
  // move the list. Never a banner itself: the next point down is tried.
  function navAnchor(m) {
    var head = $('header.top'), hb = head ? head.getBoundingClientRect().bottom : 0;
    for (var dy = 12; dy < 260; dy += 60) {
      var el = document.elementFromPoint(window.innerWidth / 2, Math.min(window.innerHeight - 1, hb + dy));
      if (!el || !m.contains(el) || el === m || el.closest('[data-syncbanner], .upd')) continue;
      var path = [];
      for (var n = el; n && n !== m; n = n.parentElement) path.unshift(Array.prototype.indexOf.call(n.parentElement.children, n));
      return { path: path, kind: navKind(el), top: el.getBoundingClientRect().top };
    }
    return null;
  }
  // The same element on the redrawn screen (same place in the markup, same kind), or null while it is not there yet.
  function navFind(m, at) { var n = m; for (var i = 0; n && i < at.path.length; i++) n = n.children[at.path[i]]; return n && n !== m && navKind(n) === at.kind ? n : null; }
  // An element's tag and classes, without the passing classes of the reveal animation.
  function navKind(el) { return el.tagName + '.' + String(el.getAttribute('class') || '').replace(/\b(rv|in)\b/g, '').replace(/\s+/g, ' ').trim(); }
  // Puts back open sections and the scroll position. If the content is not all there yet (still loading), it scrolls as
  // far as it can and finishes when the content arrives; the learner's own touch, wheel or key cancels it.
  function applyRestore() {
    var r = navRestore; if (!r) return;
    if (navKey(location.hash) !== r.key || Date.now() > r.until) { navRestore = null; return; }
    var m = $('main', app); if (!m) return;
    var ds = $$('details', m);
    (r.open || []).forEach(function (o, i) { if (o && ds[i] && !ds[i].open) ds[i].open = true; });
    var max = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
    var el = r.at ? navFind(m, r.at) : null, y = el ? Math.round(window.pageYOffset + el.getBoundingClientRect().top - r.at.top) : r.y;
    window.scrollTo(0, Math.max(0, Math.min(y, max)));
    if (max >= y - 1) navRestore = null;
  }
  ['touchstart', 'wheel', 'keydown'].forEach(function (t) { window.addEventListener(t, function () { navRestore = null; }, { passive: true, capture: true }); });
  // The header's back arrow is a back step, not a new visit.
  document.addEventListener('click', function (e) { var a = e.target && e.target.closest && e.target.closest('header.top a.back'); if (a) navBack = a.getAttribute('href') || ''; }, true);
  window.addEventListener('online', function () { S.online = true; if (SY.fail === 'offline') SY.fail = ''; setSyncDot(); if (S.account) netKick(); });
  window.addEventListener('offline', function () { S.online = false; setSyncDot(); });
  // In the store apps, returning to the app arrives as wl:resume (below), which also reads the network first.
  var hiddenAt = 0;
  document.addEventListener('visibilitychange', function () {
    if (NAT.on) return;
    if (document.visibilityState === 'hidden') { hiddenAt = Date.now(); pauseRetries(); return; }
    var away = hiddenAt ? Date.now() - hiddenAt : 0; hiddenAt = 0;
    resumeSync(away);
  });

  // The sync status pill in the header: icon, short label and chevron; opens the sync details for this device.
  function syncInd() { var st = syncState(); return '<button type="button" class="sync-pill p-' + NETR.pill(st).cls + '" data-syncpill>' + pillInner(st) + '</button>'; }
  // The connection banner under the header. Left out of the scan form (the pill still shows the status), so a change
  // of status never moves the fields while someone is typing, and out of Settings, which shows the full panel.
  function syncBanner() { return ['new', 'edit', 'settings'].indexOf(route().name) >= 0 ? '' : '<div class="sync-banner" data-syncbanner role="status" aria-live="polite" hidden></div>'; }
  function shell(opts, body) {
    var r = route().name;
    var tab = function (name, href, icon, label, dot) { return '<a href="#/' + href + '"' + (r === name || (opts.tab === name) ? ' aria-current="page"' : '') + '>' + icon + '<span>' + esc(label) + '</span>' + (dot ? '<i class="nd" aria-label="' + esc(T('New sign-off')) + '"></i>' : '') + '</a>'; };
    var top = opts.hero ? '' : '<header class="top">' + (opts.back != null ? '<a class="back" href="#/' + opts.back + '" aria-label="' + esc(T('Back')) + '">' + I.back + '</a>' : MARK(34, 'rgba(247,245,240,.5)')) + '<h1>' + esc(opts.title) + '</h1>' + (opts.action || '') + syncInd() + '</header>';
    return top + (opts.hero || '') + '<main class="' + (opts.hero ? 'flush' : '') + '">' + updateBanner() + syncBanner() + body + '</main>' +
      '<nav class="tabs" aria-label="App">' + tab('home', '', I.home, T('Home')) + tab('log', 'log', I.book, T('Logbook'), news().length) + '<a class="plus" href="#/new" aria-label="' + esc(T('Log a scan')) + '">' + I.plus + '<span>' + esc(T('Log')) + '</span></a>' + tab('progress', 'progress', I.chart, T('Progress')) + tab('me', 'me', I.user, T('Me')) + '</nav>';
  }

  var keepScroll = 0;
  function render(soft) {
    var r = route();
    S.syncRedraw = false; // this draw shows whatever the last sync brought
    if (soft) keepScroll = window.scrollY;
    if (r.name === 'verify-email') return viewVerifyEmail(r);
    if (!S.account) {
      var authViews = { signup: viewSignup, login: viewLogin, reset: viewReset };
      return (authViews[r.name] || viewWelcome)(r);
    }
    if (!S.account.declarationAt || !(profile().onboarded)) return viewOnboard(r);
    var views = { home: viewHome, log: viewLog, new: viewEdit, edit: viewEdit, entry: viewEntry, progress: viewProgress, me: viewMe, settings: viewSettings, signoff: viewSignoff, export: viewExport, evidence: viewEvidence, backup: viewBackup, targets: viewTargets, declaration: viewDeclaration, assess: viewAssess, supervisors: viewSupervisors, supervise: viewSupervise, professional: viewProfessional, supervisor: viewSupervisorRoute, guides: viewGuides, outstanding: viewOutstanding, kept: viewKept };
    (views[r.name] || viewHome)(r);
    setSyncDot();
    // A new screen fades in once (CSS, 180 ms, none with reduced motion). A redraw of the same screen does not.
    if (!soft && !navReturning) { var mn = $('main', app); if (mn) mn.classList.add('enter'); }
    if (soft) window.scrollTo(0, keepScroll);
    revealIn(soft);
    if (!soft) announce();
  }
  // 1.0.12: sections rise and fade in once as they first scroll into view, a restrained version of the website's
  // (14 px and 260 ms here, 28 px and 1 s there). Only what starts below the visible screen is held back, so nothing
  // already on screen is delayed; nothing in the scan form or the logbook list animates; once shown it stays shown,
  // so scrolling back never replays it. One IntersectionObserver, no scroll handler; opacity and transform only.
  // Off with reduced motion, without IntersectionObserver, and on soft redraws (sync updates do not replay it).
  var REVEAL_VIEWS = { home: 1, progress: 1, supervise: 1, supervisors: 1, guides: 1, outstanding: 1, supervisor: 1, me: 1, assess: 1, evidence: 1 };
  var REVEAL_SEL = 'main > .card, main > h2.sec, main > .reqs, main > .mod, main > .entry, main > details.card, main > .guide-sec, main > .btns, main > section.card, main > .legend, main > a.card';
  // revealSeen: how far down this screen (page y) has already been shown. A redraw of the same screen (a sync, the
  // account arriving) holds back only what lies below that line and below the visible screen, so content already seen
  // never animates twice. A new screen starts again at the bottom of what is visible.
  var revealIO = null, revealSeen = 0;
  function revealIn(soft) {
    if (revealIO) { revealIO.disconnect(); revealIO = null; }
    var y0 = window.pageYOffset, vh = window.innerHeight;
    if (!soft) revealSeen = y0 + vh;
    if (!window.IntersectionObserver || reducedMotion() || !REVEAL_VIEWS[route().name]) return;
    var line = Math.max(revealSeen, y0 + vh) - 8, els = $$(REVEAL_SEL, app);
    // Read every position first, then write: one layout pass.
    var below = els.filter(function (el) { return el.getBoundingClientRect().top + y0 > line; });
    if (!below.length) return;
    below.forEach(function (el) { el.classList.add('rv'); });
    revealIO = new IntersectionObserver(function (es) {
      var k = 0, py = window.pageYOffset;
      es.forEach(function (e) {
        if (!e.isIntersecting) return;
        revealIO.unobserve(e.target);
        revealSeen = Math.max(revealSeen, e.boundingClientRect.bottom + py);
        e.target.style.setProperty('--rv-d', Math.min(k++, 3) * 55 + 'ms');
        e.target.classList.add('in');
        // Afterwards the element carries no transform at all, so later layout and stacking are unchanged.
        setTimeout(function () { e.target.classList.remove('rv', 'in'); e.target.style.removeProperty('--rv-d'); }, 520);
      });
    }, { rootMargin: '0px 0px -6% 0px', threshold: 0.01 });
    below.forEach(function (el) { revealIO.observe(el); });
  }
  // A small live region announces each new screen by its title; the screen itself is not a live region.
  function announce(text) {
    var sr = document.getElementById('sr'); if (!sr) return;
    var h = text || ($('header.top h1') || $('h1', app) || {}).textContent || '';
    sr.textContent = ''; setTimeout(function () { sr.textContent = h; }, 60);
  }
  // ---------- Suggestions under typed fields (15 Nov 2026) ----------
  // Owner: every field where people type something that already exists in a list should drop down matching entries
  // as soon as they type the first letter. Any input carrying sugAttrs() gets an ARIA combobox listbox (sugList()) right
  // under it. Matching: every word typed must start a word of the entry (accents and case ignored); entries that start
  // with the whole text come first. The text stays free: picking an entry only fills the field. Sources are on this
  // device (the lists below, the learner's own logbook, their linked supervisors), so typing sends nothing anywhere.
  var SUG_LISTS = {
    grade: ['FY1', 'FY2', 'CT1', 'CT2', 'CT3', 'ACCS CT1', 'ACCS CT2', 'ACCS CT3', 'ST1', 'ST2', 'ST3', 'ST4', 'ST5', 'ST6', 'ST7', 'ST8', 'Specialty registrar', 'Registrar', 'Senior registrar', 'Clinical fellow', 'Ultrasound fellow', 'Locally employed doctor', 'Specialty doctor', 'Specialist', 'Associate specialist', 'Staff grade', 'Consultant', 'GP', 'GP trainee', 'Advanced clinical practitioner (ACP)', 'Trainee advanced clinical practitioner', 'Advanced nurse practitioner', 'Emergency nurse practitioner', 'Advanced critical care practitioner', 'Physician associate', 'Sonographer', 'Paramedic', 'Specialist paramedic', 'Nurse', 'Physiotherapist', 'Medical student', 'Resident', 'Attending physician', 'Fellow'],
    specialty: ['Emergency medicine', 'Paediatric emergency medicine', 'Pre-hospital emergency medicine', 'Acute internal medicine', 'General internal medicine', 'Intensive care medicine', 'Critical care', 'Anaesthesia', 'Pain medicine', 'Respiratory medicine', 'Cardiology', 'Renal medicine', 'Gastroenterology', 'Hepatology', 'Geriatric medicine', 'Palliative medicine', 'Rheumatology', 'Musculoskeletal medicine', 'Sport and exercise medicine', 'Endocrinology and diabetes', 'Infectious diseases', 'Haematology', 'Oncology', 'General practice', 'Rural and remote medicine', 'Military medicine', 'Paediatrics', 'Neonatology', 'Obstetrics and gynaecology', 'General surgery', 'Trauma and orthopaedics', 'Vascular surgery', 'Urology', 'Radiology', 'Interventional radiology'],
    region: ['London', 'South East', 'South West', 'East of England', 'East Midlands', 'West Midlands', 'North West', 'North East', 'Yorkshire and the Humber', 'Scotland', 'Wales', 'Northern Ireland', 'Ireland', 'Bedfordshire', 'Berkshire', 'Bristol', 'Buckinghamshire', 'Cambridgeshire', 'Cheshire', 'Cornwall', 'Cumbria', 'Derbyshire', 'Devon', 'Dorset', 'Durham', 'East Riding of Yorkshire', 'East Sussex', 'Essex', 'Gloucestershire', 'Greater Manchester', 'Hampshire', 'Herefordshire', 'Hertfordshire', 'Isle of Wight', 'Kent', 'Lancashire', 'Leicestershire', 'Lincolnshire', 'Merseyside', 'Norfolk', 'North Yorkshire', 'Northamptonshire', 'Northumberland', 'Nottinghamshire', 'Oxfordshire', 'Rutland', 'Shropshire', 'Somerset', 'South Yorkshire', 'Staffordshire', 'Suffolk', 'Surrey', 'Tyne and Wear', 'Warwickshire', 'West Sussex', 'West Yorkshire', 'Wiltshire', 'Worcestershire'],
    country: [['GB', 'United Kingdom'], ['IE', 'Ireland'], ['AU', 'Australia'], ['NZ', 'New Zealand'], ['CA', 'Canada'], ['US', 'United States'], ['ZA', 'South Africa'], ['IN', 'India'], ['PK', 'Pakistan'], ['NG', 'Nigeria'], ['EG', 'Egypt'], ['SA', 'Saudi Arabia'], ['AE', 'United Arab Emirates'], ['QA', 'Qatar'], ['KW', 'Kuwait'], ['IQ', 'Iraq'], ['JO', 'Jordan'], ['SG', 'Singapore'], ['MY', 'Malaysia'], ['HK', 'Hong Kong'], ['CN', 'China'], ['FR', 'France'], ['BE', 'Belgium'], ['NL', 'Netherlands'], ['DE', 'Germany'], ['AT', 'Austria'], ['CH', 'Switzerland'], ['ES', 'Spain'], ['PT', 'Portugal'], ['IT', 'Italy'], ['PL', 'Poland'], ['DK', 'Denmark'], ['SE', 'Sweden'], ['NO', 'Norway'], ['FI', 'Finland'], ['GR', 'Greece'], ['TR', 'Turkey'], ['RU', 'Russia'], ['UA', 'Ukraine'], ['MX', 'Mexico'], ['BR', 'Brazil'], ['AR', 'Argentina']],
    deptRole: ['Ultrasound lead', 'POCUS lead', 'Deputy ultrasound lead', 'Ultrasound faculty', 'Ultrasound fellow', 'FUSIC lead', 'FAMUS lead', 'Regional anaesthesia lead', 'Clinical lead', 'Educational supervisor', 'Clinical supervisor', 'College tutor', 'Training programme director', 'Simulation lead', 'Governance lead'],
    'f:complication': ['None', 'Vascular puncture', 'Paraesthesia', 'Failed or partial block', 'Haematoma', 'Pneumothorax', 'Local anaesthetic toxicity', 'Infection', 'Patient discomfort', 'Procedure abandoned'],
    'f:agent': ['Levobupivacaine 0.25%', 'Levobupivacaine 0.5%', 'Bupivacaine 0.25%', 'Bupivacaine 0.5%', 'Ropivacaine 0.2%', 'Ropivacaine 0.375%', 'Ropivacaine 0.5%', 'Lidocaine 1%', 'Lidocaine 2%', 'Prilocaine 1%', 'Chloroprocaine 1%']
  };
  SUG_LISTS.role = SUG_LISTS.grade;
  var SUG_MAX = 12;
  function sugNorm(s) { return String(s == null ? '' : s).normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/['\u2019]/g, '').replace(/[^\p{L}\p{N}%.]+/gu, ' ').trim(); }
  // 0: the entry starts with the whole text; 1: every typed word starts a word of the entry; -1: no match.
  function sugScore(text, q) {
    var t = sugNorm(text), n = sugNorm(q); if (!n) return -1;
    if (t.indexOf(n) === 0) return 0;
    var words = (' ' + t).split(' ');
    return n.split(' ').every(function (w) { return words.some(function (x) { return x.indexOf(w) === 0; }); }) ? 1 : -1;
  }
  // The learner's own earlier answers, newest first, without repeats.
  function sugHistory(get) {
    var seen = {}, out = [];
    (S.entries || []).slice().sort(function (a, b) { return String(b.updated_at || b.date || '').localeCompare(String(a.updated_at || a.date || '')); }).forEach(function (e) {
      if (e.deleted) return; var v = String(get(e) || '').trim(); var k = sugNorm(v);
      if (v && k && !seen[k] && v.length <= 120) { seen[k] = 1; out.push(v); }
    });
    return out;
  }
  function sugSource(kind) {
    if (kind === 'supervisor') return (((S.links || {}).supervisors || []).map(function (s) { return s.name; }).filter(Boolean)).concat(sugHistory(function (e) { return e.supervisor; }));
    if (kind === 'indication') return sugHistory(function (e) { return e.indication; });
    if (kind.indexOf('f:') === 0) { var id = kind.slice(2); return sugHistory(function (e) { var f = e.findings || {}; return typeof f[id] === 'string' ? f[id] : ''; }).concat(SUG_LISTS[kind] || []); }
    return SUG_LISTS[kind] || [];
  }
  function sugItems(kind, q) {
    var seen = {}, hits = [];
    sugSource(kind).forEach(function (o, i) {
      var v = Array.isArray(o) ? o[0] : o, label = Array.isArray(o) ? o[0] + ' \u00b7 ' + o[1] : o, k = sugNorm(v);
      if (seen[k]) return; seen[k] = 1;
      var s = Array.isArray(o) ? [sugScore(o[0], q), sugScore(o[1], q)].filter(function (x) { return x >= 0; }).sort()[0] : sugScore(o, q);
      if (s >= 0) hits.push({ v: v, label: label, s: s, i: i });
    });
    // An entry identical to what is typed already is no suggestion.
    return hits.filter(function (h) { return sugNorm(h.v) !== sugNorm(q); }).sort(function (a, b) { return a.s - b.s || a.i - b.i; }).slice(0, SUG_MAX);
  }
  function sugAttrs(kind, id) { return ' data-suggest="' + kind + '" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="' + id + '-sug" autocomplete="off"'; }
  function sugList(id) { return '<ul class="listing-list" id="' + id + '-sug" role="listbox" hidden></ul>'; }
  (function () {
    var cur = null;
    var listOf = function (inp) { return document.getElementById(inp.getAttribute('aria-controls')); };
    var close = function () {
      if (!cur) return; var l = listOf(cur.inp); if (l) { l.hidden = true; l.innerHTML = ''; }
      cur.inp.setAttribute('aria-expanded', 'false'); cur.inp.removeAttribute('aria-activedescendant'); cur = null;
    };
    var mark = function (i) {
      if (!cur) return; cur.active = i; var l = listOf(cur.inp);
      $$('li', l).forEach(function (li, k) { li.setAttribute('aria-selected', k === i ? 'true' : 'false'); });
      if (i >= 0) { cur.inp.setAttribute('aria-activedescendant', l.id + '-o' + i); var li = document.getElementById(l.id + '-o' + i); if (li && li.scrollIntoView) li.scrollIntoView({ block: 'nearest' }); } else cur.inp.removeAttribute('aria-activedescendant');
    };
    var pick = function (i) {
      if (!cur || !cur.items[i]) return; var inp = cur.inp; inp.value = cur.items[i].v; close();
      inp.dispatchEvent(new Event('change', { bubbles: true }));
    };
    var draw = function (inp) {
      var l = listOf(inp); if (!l) return;
      var q = inp.value.trim(), items = q ? sugItems(inp.dataset.suggest, q) : [];
      if (!items.length) { if (cur && cur.inp === inp) close(); else { l.hidden = true; l.innerHTML = ''; } return; }
      if (cur && cur.inp !== inp) close();
      cur = { inp: inp, items: items, active: -1 };
      l.innerHTML = items.map(function (h, i) { return '<li role="option" id="' + l.id + '-o' + i + '" aria-selected="false" data-i="' + i + '"><b>' + esc(h.label) + '</b></li>'; }).join('');
      l.hidden = false; inp.setAttribute('aria-expanded', 'true'); mark(-1);
    };
    app.addEventListener('input', function (e) { var t = e.target; if (t && t.dataset && t.dataset.suggest) draw(t); });
    app.addEventListener('keydown', function (e) {
      if (!cur || e.target !== cur.inp) return;
      if (e.key === 'ArrowDown') { e.preventDefault(); mark(Math.min(cur.items.length - 1, cur.active + 1)); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); mark(Math.max(0, cur.active - 1)); }
      else if (e.key === 'Enter' && cur.active >= 0) { e.preventDefault(); pick(cur.active); }
      else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
    });
    app.addEventListener('mousedown', function (e) { if (e.target.closest && e.target.closest('[role=listbox] li[data-i]') && cur) e.preventDefault(); });
    app.addEventListener('click', function (e) { var li = e.target.closest && e.target.closest('li[data-i]'); if (li && cur && li.parentNode === listOf(cur.inp)) pick(Number(li.dataset.i)); });
    app.addEventListener('focusout', function (e) { if (cur && e.target === cur.inp) { var was = cur; setTimeout(function () { if (cur === was) close(); }, 150); } });
  })();
  function mount(html) { app.innerHTML = html; bindUpdate(); $$('[data-install]', app).forEach(function (b) { b.addEventListener('click', doInstall); }); bindLang(app); if (navRestore) applyRestore(); }

  // ---------- Auth views ----------
  function authFrame(title, lede, body) {
    app.innerHTML = '<div class="auth"><div class="auth-head"><div class="auth-lang">' + langPicker('lang-a') + '</div><a class="home-link" href="/">' + MARK(64, 'rgba(247,245,240,.6)') + '<div class="wm">WAVELENGTH</div><div class="tag">TUNE IN · GAIN CLARITY</div></a>' + (title ? '<h1>' + esc(title) + '</h1>' : '') + (lede ? '<p>' + esc(lede) + '</p>' : '') + '</div><div class="auth-body"><div class="inner">' + body + '</div></div></div>';
    bindLang(app);
  }
  function viewWelcome() {
    var f = function (icon, t, d) { return '<div class="feature"><span class="fi">' + icon + '</span><div><b>' + esc(t) + '</b><span>' + esc(d) + '</span></div></div>'; };
    authFrame(T('Your ultrasound logbook.'), T('Log every scan, watch your accreditation targets fill up, and get signed off and assessed. Built by consultant ultrasound supervisors.'),
      '<div class="features">' + f(I.globe, T('Pathways from around the world'), T('The verified UK pathways, RCEM, FAMUS and FUSIC, plus editable trackers for international pathways and frameworks. One scan can count towards several trackers when it meets their criteria.')) + f(I.camera, T('Photos and clips stay on your phone'), T('Crop and redact identifiers before you save, and annotate them if you wish. If you share images with a supervisor, they are encrypted on your phone first, sent only to the supervisor you choose, and deleted after sign-off or within 14 days.')) + f(I.pen, T('Sign-off and assessments in seconds'), T('Your supervisor signs on your phone, from a link or from their own dashboard, with a code anyone can verify.')) + f(I.file, T('Your portfolio, tailored to your accrediting body'), T('Choose your accrediting body and Wavelength arranges your scans, assessments and sign-offs to match that body\'s portfolio requirements, ready to submit. Export as PDF, Excel or CSV with a QR-verified summary.')) + '</div>' +
      '<a class="btn teal block" href="#/signup">' + esc(T('Create your free account')) + '</a><div class="btns" style="justify-content:center"><a class="link" href="#/login">' + esc(T('I already have an account')) + '</a></div>' +
      '<div style="margin-top:22px">' + installButton() + '</div>');
    $$('[data-install]', app).forEach(function (b) { b.addEventListener('click', doInstall); });
  }
  function formData(form) { var o = {}; new FormData(form).forEach(function (v, k) { o[k] = v; }); return o; }
  function busy(btn, on, label) { btn.disabled = on; if (on) { btn.dataset.l = btn.textContent; btn.textContent = label || T('Please wait…'); } else btn.textContent = btn.dataset.l || btn.textContent; }
  // ---------- Organisation field: an ARIA combobox over the Wavelength organisation directory ----------
  // Picking a suggestion stores its id beside the text, so everyone at one hospital matches; typing something else
  // clears the id and the text is kept as typed. Before migration 0013 the field is plain text.
  function orgField(id, label, value, orgId, required) {
    return '<div class="field org-field"><label for="' + id + '">' + esc(label) + '</label><input id="' + id + '" name="organisation" type="text" autocomplete="off"' + (required ? ' required' : '') + ' value="' + esc(value || '') + '" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="' + id + '-list"><input type="hidden" name="organisationId" value="' + esc(orgId || '') + '"><ul class="org-list" id="' + id + '-list" role="listbox" hidden></ul><p class="hint" id="' + id + '-hint" hidden></p></div>';
  }
  function bindOrg(root, id) {
    var inp = $('#' + id, root); if (!inp) return;
    var box = inp.closest('.field'), hid = $('input[name=organisationId]', box), list = $('#' + id + '-list', box), hint = $('#' + id + '-hint', box);
    var items = [], active = -1, timer = 0, seq = 0, picked = inp.value;
    var close = function () { list.hidden = true; inp.setAttribute('aria-expanded', 'false'); inp.removeAttribute('aria-activedescendant'); active = -1; };
    var mark = function (i) {
      active = i; $$('li', list).forEach(function (li, k) { li.setAttribute('aria-selected', k === i ? 'true' : 'false'); });
      if (i >= 0) inp.setAttribute('aria-activedescendant', id + '-o' + i); else inp.removeAttribute('aria-activedescendant');
    };
    var pick = function (i) { var o = items[i]; if (!o) return; inp.value = o.name; hid.value = o.id; picked = o.name; close(); hint.hidden = true; inp.dispatchEvent(new Event('change', { bubbles: true })); };
    var draw = function (rs) {
      items = rs; list.innerHTML = rs.map(function (o, i) { return '<li role="option" id="' + id + '-o' + i + '" aria-selected="false" data-i="' + i + '"><b>' + esc(o.name) + '</b>' + (o.matched || o.kindLabel || (o.parent && o.parent.name) ? '<span>' + esc([o.matched ? T('also known as {name}', { name: o.matched }) : '', o.kindLabel ? T(o.kindLabel) : '', o.parent ? o.parent.name : ''].filter(Boolean).join(' · ')) + '</span>' : '') + '</li>'; }).join('');
      list.hidden = !rs.length; inp.setAttribute('aria-expanded', rs.length ? 'true' : 'false'); mark(-1);
      announce(rs.length ? plural(rs.length, 'suggestion') : T('No suggestions. Your text is kept as you typed it.'));
    };
    inp.addEventListener('input', function () {
      if (inp.value !== picked) hid.value = '';
      clearTimeout(timer); var q = inp.value.trim();
      if (!q.length || !navigator.onLine) { close(); return; } // 15 Nov 2026: from the first letter
      timer = setTimeout(function () {
        var my = ++seq;
        api('/api/app/organisations?q=' + encodeURIComponent(q)).then(function (res) {
          if (my !== seq) return;
          if (!res.ok || res.available === false) { close(); return; }
          draw(res.results || []);
          if (!(res.results || []).length && q.length >= 4) { hint.textContent = T('Not in the list? Keep what you typed; the Wavelength team adds organisations people use.'); hint.hidden = false; } else hint.hidden = true;
        }).catch(close);
      }, 220);
    });
    inp.addEventListener('keydown', function (e) {
      if (list.hidden) return;
      if (e.key === 'ArrowDown') { e.preventDefault(); mark(Math.min(items.length - 1, active + 1)); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); mark(Math.max(0, active - 1)); }
      else if (e.key === 'Enter' && active >= 0) { e.preventDefault(); pick(active); }
      else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
    });
    list.addEventListener('mousedown', function (e) { e.preventDefault(); });
    list.addEventListener('click', function (e) { var li = e.target.closest('li[data-i]'); if (li) pick(Number(li.dataset.i)); });
    inp.addEventListener('blur', function () { setTimeout(close, 120); });
  }
  function viewSignup() {
    authFrame(T('Create your account.'), T('Free. Your ultrasound logbook, signed off and portfolio-ready.'),
      '<form id="f" novalidate><div class="err" hidden></div>' +
      '<div class="field"><label for="title">' + esc(T('Title')) + '</label><select id="title" name="title"><option value="">' + esc(T('None')) + '</option><option>Dr</option><option>Prof</option><option>Mr</option><option>Mrs</option><option>Ms</option><option>Miss</option><option>Mx</option></select></div>' +
      '<div class="two"><div class="field"><label for="fn">' + esc(T('First name')) + '</label><input id="fn" name="firstName" type="text" autocomplete="given-name" required></div><div class="field"><label for="ln">' + esc(T('Last name')) + '</label><input id="ln" name="lastName" type="text" autocomplete="family-name" required></div></div>' +
      '<div class="field"><label for="em">' + esc(T('Email')) + '</label><input id="em" name="email" type="email" autocomplete="email" required></div>' +
      pwFields('pw', T('Password'), 'password') +
      '<div class="field"><label for="role">' + esc(T('Role')) + '</label><input id="role" name="role" type="text" placeholder="' + esc(T('For example ST4 emergency medicine, ACP, consultant')) + '"' + sugAttrs('role', 'role') + '>' + sugList('role') + '</div>' +
      orgField('org', T('Hospital or organisation'), '', '') +
      '<input type="text" name="wl_trap" tabindex="-1" autocomplete="off" style="position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);opacity:0" aria-hidden="true">' +
      '<div class="field"><label class="check"><input type="checkbox" name="newsletter" value="1"><span>' + esc(T('Send me the Wavelength newsletter (optional).')) + '</span></label></div>' +
      '<div class="field"><label class="check"><input type="checkbox" name="terms" value="1" required><span>' + T('I accept the <a href="/app-terms/" target="_blank" rel="noopener">logbook terms of use</a> and the <a href="/privacy/" target="_blank" rel="noopener">privacy notice</a>.') + '</span></label></div>' +
      '<button class="btn teal block" type="submit">' + esc(T('Create account')) + '</button><div class="btns" style="justify-content:center"><a class="link" href="#/login">' + esc(T('Log in instead')) + '</a></div></form>');
    var f = $('#f'), err = $('.err', f);
    bindOrg(f, 'org');
    bindPw(f, 'pw');
    f.addEventListener('submit', function (e) {
      e.preventDefault(); err.hidden = true;
      var d = formData(f); var b = $('button[type=submit]', f);
      var pwBad = pwProblem(f, 'pw');
      if (!f.checkValidity() || pwBad) { err.textContent = !(d.firstName && d.lastName && d.email) ? T('Complete your name and email.') : pwBad || (!d.terms ? T('Tick the box to accept the terms and privacy notice.') : T('Complete your name and email.')); err.hidden = false; return; }
      if (f.dataset.sending) return; // one account request at a time, however many taps
      f.dataset.sending = '1';
      busy(b, true, T('Creating your account…'));
      // An invited supervisor's token goes with the sign-up, so the server skips the separate confirmation email (Q12).
      try { var inv = sessionStorage.getItem('wl-invite'); if (inv) d.invite = inv; } catch (e2) { /* storage blocked */ }
      api('/api/app/signup', d).then(function (res) {
        delete f.dataset.sending;
        if (!res.ok) throw new Error(res.error);
        if (!res.account && !res.checkEmail) throw new Error(T('Something went wrong. Please try again.'));
        if (d.newsletter && !NAT.on) joinNewsletter(d); // the store apps subscribe through the server (worker/app.js signup)
        // This email already has Academy certificates: the account is finished from a link sent to that address.
        if (res.checkEmail) { authFrame(T('Check your email.'), T('We have sent a message to {email}. Open it to finish setting up your account, or to log in if you already have one. Check your junk folder too.', { email: d.email }), '<a class="btn block" href="#/login">' + esc(T('Back to log in')) + '</a>'); return; }
        MB.pw = d.password;
        return saveLangAfter(res.account);
      }).catch(function (ex) { delete f.dataset.sending; busy(b, false); err.textContent = netFail(ex) ? T('Could not reach Wavelength. Check your connection and try again.') : ex.message || T('Something went wrong. Please try again.'); err.hidden = false; });
    });
  }
  function saveLangAfter(acc) { S.account = acc; if (LANG !== 'en' && (acc.profile || {}).lang !== LANG) return saveProfile({ lang: LANG }).then(function () { return signedIn(S.account); }, function () { return signedIn(acc); }); return signedIn(acc); }
  function joinNewsletter(d) {
    var n = C.newsletter; if (!n || !n.action) return;
    var fr = document.createElement('iframe'); fr.name = 'zc-app'; fr.hidden = true; document.body.appendChild(fr);
    var f = document.createElement('form'); f.method = 'post'; f.action = n.action; f.target = 'zc-app'; f.hidden = true;
    var add = function (k, v) { var i = document.createElement('input'); i.type = 'hidden'; i.name = k; i.value = v; f.appendChild(i); };
    Object.keys(n.hidden || {}).forEach(function (k) { add(k, n.hidden[k]); });
    add(n.emailField, d.email); add(n.firstNameField, d.firstName); if (n.roleField) add(n.roleField, d.role || '');
    document.body.appendChild(f); f.submit();
  }
  function viewLogin(r) {
    var pre = r.q.get('email') || new URLSearchParams(location.search).get('login') || '';
    authFrame(T('Welcome back.'), '', authNoteHtml() + '<form id="f" novalidate><div class="err" hidden></div>' +
      '<div class="field"><label for="em">' + esc(T('Email')) + '</label><input id="em" name="email" type="email" autocomplete="email" value="' + esc(pre) + '" required></div>' +
      '<div class="field"><label for="pw">' + esc(T('Password')) + '</label><input id="pw" name="password" type="password" autocomplete="current-password" required></div>' +
      '<button class="btn teal block" type="submit">' + esc(T('Log in')) + '</button><div class="btns" style="justify-content:space-between"><a class="link" href="#/reset">' + esc(T('Forgotten your password?')) + '</a><a class="link" href="#/signup">' + esc(T('Create an account')) + '</a></div><p class="small muted" style="margin-top:14px">' + esc(T('First time in the app after a Wavelength Academy module? Create your account with the same email.')) + '</p></form>');
    var f = $('#f'), err = $('.err', f);
    f.addEventListener('submit', function (e) {
      e.preventDefault(); err.hidden = true; var b = $('button', f); busy(b, true, T('Logging in…'));
      var pw0 = $('#pw', f).value;
      api('/api/app/login', formData(f)).then(function (res) {
        if (!res.ok) { var ex = new Error(res.error); ex.noPassword = res.noPassword; throw ex; }
        MB.pw = pw0; // D-118: unlocks (or sets up) the photo backup once the account has loaded
        return signedIn(res.account);
      }).catch(function (ex) { busy(b, false); err.innerHTML = esc(netFail(ex) ? T('Could not reach Wavelength. Check your connection and try again.') : (ex.message || T('Something went wrong.'))) + (ex.noPassword ? ' <a href="#/signup">' + esc(T('Create your account')) + '</a>' : ''); err.hidden = false; });
    });
  }
  function viewReset() {
    var t = new URLSearchParams(location.search).get('reset');
    if (t) {
      authFrame(T('Choose a new password.'), '', '<form id="f" novalidate><div class="err" hidden></div>' + pwFields('pw', T('New password'), 'password') + '<button class="btn teal block">' + esc(T('Save and log in')) + '</button></form>');
      var f = $('#f'), err = $('.err', f);
      bindPw(f, 'pw');
      f.addEventListener('submit', function (e) {
        e.preventDefault(); var bad = pwProblem(f, 'pw'); if (bad) { err.textContent = bad; err.hidden = false; return; }
        var b = $('button', f); busy(b, true);
        api('/api/app/reset/complete', { token: t, password: $('#pw').value }).then(function (res) {
          if (!res.ok) throw new Error(res.error); history.replaceState(null, '', '/app/#/'); MB.pw = $('#pw').value; return signedIn(res.account);
        }).catch(function (ex) { busy(b, false); err.textContent = ex.message; err.hidden = false; });
      });
      return;
    }
    authFrame(T('Reset your password.'), T('Enter your email and we will send you a link.'), '<form id="f"><div class="ok" hidden></div><div class="field"><label for="em">' + esc(T('Email')) + '</label><input id="em" name="email" type="email" autocomplete="email" required></div><button class="btn teal block">' + esc(T('Send reset link')) + '</button><div class="btns" style="justify-content:center"><a class="link" href="#/login">' + esc(T('Back to log in')) + '</a></div></form>');
    var f2 = $('#f');
    f2.addEventListener('submit', function (e) {
      e.preventDefault(); var b = $('button', f2); busy(b, true);
      api('/api/app/reset/request', { email: $('#em').value }).then(function (res) {
        busy(b, false); var ok = $('.ok', f2); ok.hidden = false;
        ok.textContent = res.emailOn === false ? T('Password reset by email is not switched on yet. Email hello@thewavelength.co.uk from the address you registered with and we will help.') : T('If that email has an account, a reset link is on its way. Check your junk folder too.');
      });
    });
  }
  // The account is cached on this device so the logbook opens offline (a hospital basement, a flight).
  function cacheAccount(acc) { try { if (acc) localStorage.setItem('wl-acc', JSON.stringify(acc)); else localStorage.removeItem('wl-acc'); } catch (e) { /* storage blocked */ } }
  function cachedAccount() { try { return JSON.parse(localStorage.getItem('wl-acc') || 'null'); } catch (e) { return null; } }
  function signedIn(acc) {
    keptLast = null; // never show another account's kept card, even for a moment
    SYNC_GRACE_FROM = Date.now();
    S.account = acc; cacheAccount(acc);
    var pl = (acc.profile || {}).lang;
    var stored = null; try { stored = localStorage.getItem('wl-lang'); } catch (e) { /* blocked */ }
    if (pl && pl !== LANG && !stored && LOCALES[pl]) { setLang(pl); return Promise.resolve(); }
    return openDb(acc.id).then(function (db) { S.db = db; return Promise.all([all('entries'), all('kv')]); }).then(function (r) {
      S.entries = r[0] || []; S.kv = {}; (r[1] || []).forEach(function (x) { S.kv[x.k] = x.v; });
      S.assessments = S.kv.assessments || [];
      clearTimeout(SY.timer); clearTimeout(SY.netTimer); clearTimeout(SY.graceTimer); SY = { lastOk: S.kv.lastSyncOk || 0, fail: '', tries: 0, timer: 0, ran: false, paused: !!SY.paused };
      var was = authNote(); if (was && was.id === acc.id) authNote(null);
      var next = new URLSearchParams(location.search).get('next');
      if (next && /^\/elearning\//.test(next)) { location.href = next; return; }
      if (location.search) history.replaceState(null, '', '/app/' + location.hash);
      var opened = NAT.takeOpen ? NAT.takeOpen() : ''; if (opened) location.hash = opened;
      render(); sync(); loadMe(); loadLinks(); acceptPendingInvite(); offerPush();
    });
  }
  // A supervisor invitation link carries a one-time token (#/supervise?invite=...). It is kept for this tab until
  // the person has logged in or created their account, then used once. Accepting with it also confirms the email.
  function acceptPendingInvite() {
    var t = null; try { t = sessionStorage.getItem('wl-invite'); } catch (e) { /* storage blocked */ }
    if (!t) return;
    api('/api/app/supervisors/accept-invite', { token: t }).then(function (res) {
      if (res.ok || res._status === 404) { try { sessionStorage.removeItem('wl-invite'); } catch (e) { /* blocked */ } }
      if (res.ok) { S.account.emailStatus = 'verified'; S.account.emailVerified = true; loadLinks(); if (res.next === 'apply') { toast(T('Your email is confirmed. Next, apply to be a Wavelength supervisor.'), 5000); go('supervisor/apply'); } else { toast(T('Invitation accepted. Your email is confirmed.'), 4000); go('supervise'); } }
      else if (res.error) toast(res.error, 5000);
    }).catch(function () { /* offline: try again next time */ });
  }
  // Logging out, or a login the server no longer accepts, never deletes this device's logbook: it stays in this
  // account's local database and syncs when the same account logs in here again.
  // ---------- Phone notifications and app links (1.0.20) ----------
  // The store apps can show a notification when a request arrives or a supervisor decides (worker/push.js). Asked once,
  // after sign-in, and switched in Settings; a token moves with the account signed in on the phone and is removed at
  // sign-out. A tap on a notification, or an email link to the logbook, opens that screen (native.js: wl:open).
  // Audit 12 Nov 2026: this phone's notification token, so logging out other devices keeps this one registered.
  function myPushToken() { return NAT.push && pushIsOn() ? NAT.push.token().then(function (x) { return x && x.token ? x.token : ''; }, function () { return ''; }) : Promise.resolve(''); }
  function pushIsOn() { try { return localStorage.getItem('wl-push') === '1'; } catch (e) { return false; } }
  function pushRegister(t) {
    if (!t) return Promise.resolve(false);
    return api('/api/app/push/register', { token: t.token, platform: t.platform, version: NAT.version || '' }).then(function (r) { if (r.ok) { try { localStorage.setItem('wl-push', '1'); } catch (e) { /* storage blocked */ } } return !!r.ok; }, function () { return false; });
  }
  function pushEnable() {
    return NAT.push.enable().then(function (t) {
      if (!t) { toast(T('Notifications are off for Wavelength in your phone\'s settings. Turn them on there, then try again.'), 6000); return false; }
      return pushRegister(t).then(function (ok) { toast(ok ? T('Phone notifications on.') : T('Could not save. Check your connection.')); return ok; });
    }, function () { toast(T('Could not save. Check your connection.')); return false; });
  }
  function pushDisable() {
    try { localStorage.removeItem('wl-push'); } catch (e) { /* storage blocked */ }
    return NAT.push.token().then(function (t) { return t ? api('/api/app/push/unregister', { token: t.token }) : null; }).then(function () { return NAT.push.disable(); }).then(function () { toast(T('Phone notifications off.')); }, function () {});
  }
  function logoutNow() {
    var off = NAT.push && pushIsOn() ? NAT.push.token().then(function (t) { return t ? api('/api/app/push/unregister', { token: t.token }, { timeout: 5000 }) : null; }).then(function () { return NAT.push.disable(); }, function () {}) : Promise.resolve();
    return off.then(function () { try { localStorage.removeItem('wl-push'); } catch (e) { /* storage blocked */ } return api('/api/app/logout', {}, { timeout: 8000 }); });
  }
  // Once, a little after sign-in: offer notifications (the phone's own question follows only if they say yes).
  function offerPush() {
    if (!NAT.push || pushIsOn()) return;
    try { if (localStorage.getItem('wl-push-asked')) return; } catch (e) { return; }
    NAT.push.permission().then(function (st) {
      if (st === 'granted') return NAT.push.token().then(pushRegister);
      if (st !== 'prompt') return;
      setTimeout(function () {
        if (!S.account || document.querySelector('.sheet-bg') || document.querySelector('.app-lock')) return;
        try { localStorage.setItem('wl-push-asked', String(Date.now())); } catch (e) { /* storage blocked */ }
        sheet('<h2>' + esc(T('Get notified on this phone?')) + '</h2><p class="muted">' + esc(T('Wavelength can tell you when someone sends you scans or an assessment to sign, and when a supervisor signs off your scans, queries them or asks for more.')) + '</p><p class="small muted">' + esc(T('A notification shows names only, never anything about a patient. You can turn this off at any time in Me, Settings.')) + '</p><div class="btns"><button class="btn teal block" data-pushyes>' + esc(T('Turn on notifications')) + '</button><button class="btn ghost block" data-close>' + esc(T('Not now')) + '</button></div>', function (root) {
          $('[data-pushyes]', root).onclick = function () { closeSheet(); pushEnable(); };
        });
      }, 5000);
    });
  }
  if (NAT.push) NAT.push.onToken(function (t) { if (S.account && pushIsOn()) pushRegister(t); });
  // 1.0.29: store ratings. After a good moment the store app may ask the phone for its official rating prompt; the
  // rules (how long the app has been in use, how often, never after an error) are in rating.js. The phone decides
  // whether a prompt appears. No question of our own first, nothing offered for a rating, nothing on the website.
  var RATE = (function () {
    if (!NAT.on || !NAT.review || !window.WLRating) return null;
    var earliest = 0;
    try { (JSON.parse(localStorage.getItem('wl-diag') || '[]') || []).forEach(function (d) { if (d && d.at > 0 && (!earliest || d.at < earliest)) earliest = d.at; }); } catch (e) { earliest = 0; }
    var store = null; try { store = window.localStorage; } catch (e) { store = null; }
    return WLRating.create({ storage: store, earliest: earliest });
  })();
  function rateTrouble() { if (RATE) RATE.trouble(); }
  // kind: 'signed' (the learner sees new sign-offs), 'supervised' (a supervisor finished one), 'scan' (5th scan).
  // Waits until no sheet, lock or manual sync is on screen (up to a minute), then checks the rules once more.
  function rateMoment(kind) {
    if (!RATE) return;
    var tries = 0;
    var ctx = function () {
      var ents = live();
      return { native: true, moment: kind, scans: ents.length, signoffs: ents.filter(function (e) { return signState(e) === 'signed'; }).length, troubleNow: !!SY.fail || refused().length > 0 };
    };
    if (!RATE.check(ctx()).ok) return;
    (function later() {
      setTimeout(function () {
        if (!S.account) return;
        if (document.querySelector('.sheet-bg') || document.querySelector('.app-lock') || userBusy()) { if (++tries < 20) later(); return; }
        if (!RATE.check(ctx()).ok) return;
        RATE.asked();
        NAT.review();
      }, 3000);
    })();
  }
  window.addEventListener('wl:open', function (e) { if (S.account && e.detail && e.detail.hash) { NAT.takeOpen(); location.hash = e.detail.hash; } });
  window.addEventListener('wl:notice', function (e) { var d = e.detail || {}; toast((d.title ? d.title + ': ' : '') + (d.body || ''), 6000); if (S.account) { S.sv = null; loadLinks(); } });
  function signedOut(to) { SESSION++; keptLast = null; clearTimeout(SY.timer); cacheAccount(null); if (NAT.clearToken) NAT.clearToken(); hideLock(true); S.account = null; S.db = null; S.entries = []; S.me = null; S.sv = null; S.assessments = []; S.links = null; location.hash = to || '#/welcome'; render(); }
  // The server says this login has ended (expired, password changed, logged out from another device).
  function authExpired() {
    var acc = S.account; if (!acc) return;
    authNote({ id: acc.id, email: acc.email || '', pending: pendingList().length });
    signedOut('#/login?email=' + encodeURIComponent(acc.email || ''));
  }
  function authNote(v) {
    try { if (v === undefined) return JSON.parse(localStorage.getItem('wl-auth') || 'null'); if (v) localStorage.setItem('wl-auth', JSON.stringify(v)); else localStorage.removeItem('wl-auth'); } catch (e) { /* storage blocked */ }
    return null;
  }
  function authNoteHtml() {
    var a = authNote(); if (!a) return '';
    return '<div class="warn" role="status"><p style="margin:0">' + esc(T('Sign in again to continue synchronising. Your local entries are safe.')) + '</p>' + (a.pending ? '<p class="small" style="margin:6px 0 0">' + esc(N(a.pending, '{n} entry is waiting on this device.', '{n} entries are waiting on this device.')) + '</p>' : '') + '</div>';
  }
  // 1.0.30 (owner, 15 Nov 2026): when the store has a newer Wavelength than this phone, a pop-up on opening the app says
  // so, once per new version, and Update now opens the store listing. iPhone: the version Apple serves now
  // (GET /api/app/store-version, from Apple's public lookup, so nobody is sent to a store that has not published it
  // yet). Android: Google Play's own check (NAT.checkUpdate). Asked at most once a day; shown only on the home or Me
  // screens, never during a scan, a sign-off or with another sheet open. A required update keeps its banner instead.
  var UPD_SAFE = { home: 1, me: 1, logbook: 1 };
  function updatePrompt() {
    if (!NAT.on || !NAT.version || !S.account || updateLevel() === 'required') return;
    var day = new Date().toISOString().slice(0, 10), last = null;
    try { last = localStorage.getItem('wl-upd-day'); } catch (e) { /* storage blocked */ }
    if (last === day) return;
    try { localStorage.setItem('wl-upd-day', day); } catch (e) { /* storage blocked */ }
    var ask = NAT.platform === 'android' ? NAT.checkUpdate().then(function (r) { return r && r.available ? { key: 'a' + (r.versionCode || '') } : null; })
      : NAT.platform === 'ios' ? api('/api/app/store-version').then(function (r) { return r && r.ok && r.ios && verCmp(NAT.version, r.ios) < 0 ? { key: 'i' + r.ios } : null; })
      : Promise.resolve(null);
    ask.then(function (u) {
      if (!u) return;
      var seen = null; try { seen = localStorage.getItem('wl-upd-pop'); } catch (e) { /* storage blocked */ }
      if (seen === u.key) return;
      var shown = false;
      var show = function () {
        if (shown || !S.account || !UPD_SAFE[route().name] || document.querySelector('.sheet-bg')) return;
        shown = true; window.removeEventListener('hashchange', later);
        var remember = function () { try { localStorage.setItem('wl-upd-pop', u.key); } catch (e) { /* storage blocked */ } };
        sheet('<h2>' + esc(T('New version available')) + '</h2><p>' + esc(NAT.platform === 'ios' ? T('A new version of Wavelength is ready in the App Store.') : T('A new version of Wavelength is ready in Google Play.')) + ' ' + esc(T('Update now to get the latest improvements. Your logbook stays on this phone.')) + '</p>' +
          '<div class="btns"><button class="btn teal block" type="button" data-updnow>' + esc(T('Update now')) + '</button><button class="btn ghost block" type="button" data-close>' + esc(T('Not now')) + '</button></div>',
        function (r2) {
          remember();
          $('[data-updnow]', r2).onclick = function () { closeSheet(); NAT.openListing(); };
        });
      };
      var later = function () { setTimeout(show, 400); };
      if (UPD_SAFE[route().name]) setTimeout(show, 1500); else window.addEventListener('hashchange', later);
    }).catch(function () { /* offline or no store: say nothing */ });
  }
  function loadMe() { var t0 = Date.now(); return api('/api/app/me', undefined, { timeout: 15000 }).then(function (res) { if (!DIAG.me) { diag('me', String(res._status)); diag('meMs', Date.now() - t0); } if (res.ok) { S.me = res; S.account = res.account; cacheAccount(res.account); if (route().name === 'home' || route().name === 'me') render(true); updatePrompt(); if (MB.pw) { var pw = MB.pw; MB.pw = ''; mbWithPassword(pw).then(function () { if (mbHome()) render(true); }); } else if (mbState() === 'on') mbRun(); } }).catch(function (ex) { if (!DIAG.me) diag('me', ex && ex.timeout ? 'timeout' : 'offline'); /* offline: the cached account stays */ }); }
  function linksStale(ms) { return !S.linksAt || Date.now() - S.linksAt > ms; }
  function loadLinks() { return api('/api/app/supervisors').then(function (res) { if (res.ok) { S.links = res; S.linksAt = Date.now(); if (['home', 'me', 'supervise', 'supervisors'].indexOf(route().name) >= 0 && !document.querySelector('.sheet-bg')) render(true); } }).catch(function () { /* offline: try again on the next sync */ }); }

  // ---------- Onboarding ----------
  // Road to #1, 13 Nov 2026 (first-use audit Q10): UK pathways and the general logbook first; the international
  // frameworks fold under "Training outside the UK" (open when one is already chosen).
  function pathwayPicker(chosen) {
    var groups = {}; C.pathways.forEach(function (p) { var g = p.region || ''; (groups[g] = groups[g] || []).push(p); });
    var card = function (p) { return '<label class="pathcard"><input type="checkbox" name="p" value="' + p.id + '"' + (chosen.indexOf(p.id) >= 0 ? ' checked' : '') + '><div><b>' + esc(pwName(p)) + '</b><span>' + esc(T(p.desc || '')) + '</span></div></label>'; };
    var block = function (g) { return groups[g] ? '<p class="eyebrow" style="margin:16px 2px 8px">' + esc(g ? T(g) : T('Anywhere')) + '</p>' + groups[g].map(card).join('') : ''; };
    var abroad = ['Europe', 'Australia and New Zealand', 'Canada', 'United States'].filter(function (g) { return groups[g]; });
    var open = abroad.some(function (g) { return groups[g].some(function (p) { return chosen.indexOf(p.id) >= 0; }); });
    return block('UK') + block('') + '<p class="small muted" style="margin:8px 2px 0">' + esc(T('Not sure? Choose General logbook and change it later.')) + '</p>' +
      (abroad.length ? '<details class="paths-abroad"' + (open ? ' open' : '') + '><summary class="eyebrow" style="margin:16px 2px 8px;cursor:pointer">' + esc(T('Training outside the UK')) + '</summary>' + abroad.map(block).join('') + '</details>' : '');
  }
  // The likely UK pathway from the role typed at sign-up, ticked to start with (the learner can change it).
  function likelyPathways(role) {
    var r = String(role || ''), out = [];
    if (/emergency|\bEM\b|\bED\b|ACCS|A&E/i.test(r)) out.push('rcem');
    if (/acute (internal )?medicine|\bAMU\b|\bAIM\b|acute medical/i.test(r)) out.push('famus');
    if (/intensive|\bICM\b|\bICU\b|critical care|anaesth/i.test(r)) out.push('fusic');
    return out.filter(function (p) { return PATHS[p]; });
  }
  function viewOnboard() {
    if (!profile().onboarded) {
      authFrame(T('Which pathways are you working towards?'), T('Choose one or more. A scan can count towards several pathways when it meets their criteria. Change this any time.'),
        '<form id="f">' + pathwayPicker((profile().pathways || []).length ? profile().pathways : likelyPathways(profile().grade || S.account.role)) +
        '<div class="field" style="margin-top:16px"><label for="grade">' + esc(T('Grade or role (optional)')) + '</label><input id="grade" name="grade" type="text" placeholder="' + esc(T('For example ST4, ACP, consultant')) + '" value="' + esc(profile().grade || S.account.role || '') + '"' + sugAttrs('grade', 'grade') + '>' + sugList('grade') + '</div>' +
        '<div class="field"><label class="check"><input type="checkbox" id="supv" value="1"' + (profile().supervisor ? ' checked' : '') + '><span>' + esc(T('I also supervise or assess other clinicians\' scanning.')) + '</span></label></div>' +
        '<div class="err" hidden></div><button class="btn teal block">' + esc(T('Continue')) + '</button></form>');
      var f = $('#f');
      f.addEventListener('submit', function (e) {
        e.preventDefault();
        var ps = $$('input[name=p]:checked', f).map(function (i) { return i.value; });
        if (!ps.length) { var er = $('.err', f); er.textContent = T('Choose at least one, or General logbook.'); er.hidden = false; return; }
        saveProfile({ pathways: ps, grade: $('#grade').value, onboarded: true, supervisor: $('#supv').checked, lang: LANG }).then(render);
      });
      return;
    }
    authFrame(T('Before you log a scan.'), '', declarationHtml() + '<form id="f" style="margin-top:16px"><label class="check"><input type="checkbox" required id="ag"><span>' + esc(T('I understand and accept responsibility for everything I store in my logbook.')) + '</span></label><div class="btns"><button class="btn teal block" disabled>' + esc(T('Agree and start')) + '</button></div></form>');
    var ag = $('#ag'), b = $('#f button');
    ag.addEventListener('change', function () { b.disabled = !ag.checked; });
    $('#f').addEventListener('submit', function (e) { e.preventDefault(); busy(b, true); api('/api/app/profile', { declaration: true, profile: {} }).then(function (res) { if (res.ok) { S.account = res.account; go(''); render(); } else { busy(b, false); toast(T('Could not save. Check your connection.')); } }); });
  }
  function declarationHtml() {
    return '<div class="decl"><p class="eyebrow">' + esc(T('Your responsibility')) + '</p><p><b>' + esc(T('You are the data controller for what you put in your logbook.')) + '</b> ' + esc(T('Wavelength does not need, and must never receive, patient-identifiable information.')) + '</p><ul>' +
      '<li>' + esc(T('Never type names, dates of birth, NHS or hospital numbers, addresses or other identifiers into any field.')) + '</li>' +
      '<li>' + esc(T('Before you save a photo or clip, crop or cover every identifier on the screen, including names, numbers, dates and the hospital name. The app strips hidden data when it saves.')) + '</li>' +
      '<li>' + esc(T('Photos and clips stay on this device and in backups you choose to make. They are never uploaded to Wavelength, except encrypted copies you choose to share with a supervisor.')) + '</li>' +
      '<li>' + esc(T('Follow your hospital\'s policies on clinical photography, removable media and personal devices. Some need patient consent or do not allow photos of screens. If unsure, log the scan without a photo.')) + '</li>' +
      '<li>' + esc(T('Wavelength accepts no responsibility for identifiable information you store, photograph or share. Anything found must be deleted by you at once.')) + '</li></ul>' +
      '<p class="small muted">' + T('Full details in the <a href="/app-terms/" target="_blank" rel="noopener">logbook terms of use</a>.') + '</p></div>';
  }
  function saveProfile(p, extra) {
    var prof = Object.assign({}, profile(), p);
    return api('/api/app/profile', Object.assign({ profile: prof }, extra || {})).then(function (res) { if (res.ok) S.account = res.account; else throw new Error(res.error || T('Could not save. Check your connection.')); return res; });
  }

  // ---------- Home ----------
  function viewHome() {
    var ents = live(), month = today().slice(0, 7);
    var signed = ents.filter(function (e) { return e.signoff && e.signoff.status === 'confirmed'; }).length;
    var pending = ents.length - signed;
    var name = S.account.firstName;
    var hour = new Date().getHours(), hi = hour < 12 ? T('Good morning, {name}.', { name: name }) : hour < 18 ? T('Good afternoon, {name}.', { name: name }) : T('Good evening, {name}.', { name: name });
    var hero = '<header class="top" style="padding-bottom:4px"><a class="brand-link" href="/">' + MARK(34, 'rgba(247,245,240,.5)') + '<h1 style="font:600 13px var(--sans);letter-spacing:.38em">WAVELENGTH</h1></a>' + syncInd() + '</header>' +
      '<section class="hero"><p class="hi">' + esc(hi) + '</p><p class="sub">' + esc(ents.length ? T('{scans} in your logbook.', { scans: plural(ents.length, 'scan') }) : T('Log your first scan to start tracking your targets.')) + '</p>' +
      // Each count opens the records it counts: the same filters, so the numbers match (homeCounts).
      '<div class="stats">' + homeCounts(ents, month).map(function (c) { return '<a class="stat" href="#/' + c.href + '" aria-label="' + esc(T('{label}: {n}. Show these records.', { label: c.label, n: c.n })) + '"><b>' + c.n + '</b><span>' + esc(c.label) + '</span>' + SI.chev.replace('class="chev flip"', 'class="stat-go flip"') + '</a>'; }).join('') + '</div></section>';
    var quick = '<div class="card" style="margin-top:16px;padding:10px"><div class="quick">' +
      [['new', I.plus, T('Log a scan')], ['signoff', I.pen, T('Sign-off')], ['assess', I.star, T('Assessment')], ['export', I.file, T('Export')]].map(function (q) { return '<a href="#/' + q[0] + '"><span>' + q[1] + '</span>' + esc(q[2]) + '</a>'; }).join('') + '</div></div>';
    var install = canInstall() ? '<div style="margin:0 0 12px">' + installButton() + '</div>' : '';
    var nw = news(), nq = nw.some(function (n) { return n.status === 'query'; });
    var newsCard = nw.length ? '<div class="card" style="border-color:var(--green-line);background:var(--green-bg)"><div class="row"><span style="color:var(--green)">' + I.pen + '</span><div class="grow"><h3>' + esc(T('New sign-off')) + '</h3><p class="small" style="margin:0">' + esc(newsText(nw)) + '</p></div></div><div class="btns"><a class="btn sm" href="#/log' + (nq ? '?s=todo' : '?s=signed') + '">' + esc(T('See scans')) + '</a><button class="btn ghost sm" type="button" id="nwx">' + esc(T('Dismiss')) + '</button></div></div>' : '';
    var sup = returnedCard() + newsCard + emailCard() + superviseCard();
    var focusHtml = focusHtmlFor();
    var paths = myPaths().map(function (pid) {
      var ps = pathwayStats(pid);
      var rows = ps.stats.filter(function (s) { return s.total || s.list.length; }).sort(function (a, b) { return b.list.length - a.list.length; }).slice(0, 4);
      if (!rows.length) return '<a class="card" href="#/progress/' + pid + '" style="display:block;text-decoration:none;color:inherit"><h3>' + esc(pwName(ps.pw)) + '</h3><p class="muted small">' + esc(T('No scans yet. Your targets appear here as you log.')) + '</p></a>';
      return '<a class="card" href="#/progress/' + pid + '" style="display:block;text-decoration:none;color:inherit"><div class="row" style="margin-bottom:10px"><h3 class="grow">' + esc(pwName(ps.pw)) + '</h3><span class="small" style="color:var(--link);font-weight:600">' + esc(T('Details')) + '</span></div><div class="mini">' +
        rows.map(function (s) { return s.total ? barRow(T(s.mod.label), s.counted, s.total) : '<div class="bar-row"><div class="lbl"><span>' + esc(T(s.mod.label)) + '</span><b>' + s.list.length + '</b></div></div>'; }).join('') + '</div></a>';
    }).join('');
    var recent = ents.slice().sort(sortEntries).slice(0, 4);
    var course = (C.courses || [])[0];
    mount(shell({ hero: hero }, quick + install + backupNudge() + sup + focusHtml +
      '<h2 class="sec">' + esc(T('Your progress')) + ' <a href="#/progress">' + esc(T('All targets')) + '</a></h2>' + paths +
      '<h2 class="sec">' + esc(T('Recent scans')) + ' <a href="#/log">' + esc(T('Logbook')) + '</a></h2>' + (recent.length ? recent.map(entryRow).join('') : '<div class="card"><p class="muted">' + esc(T('Nothing logged yet.')) + '</p><a class="btn teal" href="#/new">' + esc(T('Log your first scan')) + '</a></div>') +
      academyCard() +
      (course ? '<h2 class="sec">' + esc(T('Next course')) + '</h2><a class="card teal" href="/courses/' + esc(course.slug) + '/" style="display:block;text-decoration:none"><p class="eyebrow" style="color:var(--teal-l)">' + esc(fmt(course.date, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })) + '</p><h3>' + esc(course.title) + '</h3><p class="muted" style="color:#cfe3e6">' + esc([course.venue, course.city].filter(Boolean).join(', ')) + '</p><span class="btn light sm">' + esc(T('See the course')) + '</span></a>' : '')));
    var nx = $('#nwx'); if (nx) nx.onclick = function () { setKv('news', []).then(function () { render(true); }); };
    bindFocus();
    loadThumbs();
    keptHomeCard();
    recoverCaptures();
  }
  // 1.0.14 (Android): camera captures left in Wavelength's private folder, because Android closed Wavelength while the
  // camera was open, come back as kept photos and clips (offered, never added by themselves). Photos that versions
  // before 1.0.14 left in the app's shared-storage folder are offered to review or delete. Nothing goes without the
  // learner's choice. Once a run.
  var capsChecked = false;
  function recoverCaptures() {
    if (capsChecked || !NAT.captures || !S.account) return;
    capsChecked = true;
    NAT.captures().then(function (files) {
      var fresh = files.filter(function (f) { return !f.legacy; }), legacy = files.filter(function (f) { return f.legacy; });
      return importCaptures(fresh, false).then(function (n) {
        if (n) refreshKeptCard();
        if (legacy.length) legacySheet(legacy);
      });
    });
  }
  // One at a time (clips are large): each file is removed only after the app holds its own copy.
  function importCaptures(list, legacy) {
    return list.reduce(function (p, f) {
      return p.then(function (n) {
        // 1.0.16: into the recovery tray (no scan form), each on its own; legacy marks a photo an earlier version left.
        // 1.0.16: the copy must be the whole file (the size the phone reports) before the original may go; otherwise
        // neither is touched and the file is offered again next time.
        return NAT.captureFile(f).then(function (file) { if (f.size && file.size !== f.size) throw new Error('incomplete copy'); return DRAFT.recovered({ id: uid(), formKey: 'tray', inst: null, legacy: !!legacy, kind: f.kind, file: file, name: f.name, captured: true, created: f.modified || Date.now() }); })
          .then(function () { return NAT.captureRemove([f.name], legacy).then(function () { return n + 1; }); }, function () { return n; });
      });
    }, Promise.resolve(0));
  }
  function refreshKeptCard() { var c = $('[data-kepthome]'); if (c) c.remove(); keptHomeCard(); }
  function legacySheet(list) {
    var size = (list.reduce(function (a, f) { return a + (f.size || 0); }, 0) / 1048576).toFixed(1) + ' MB';
    sheet('<h2>' + esc(T('Photos left by earlier versions')) + '</h2><p class="muted">' + esc(N(list.length, 'Wavelength found {n} photo taken with Take photo in an earlier version. It is stored as taken, before any crop or redaction, in the Wavelength folder on this phone.', 'Wavelength found {n} photos taken with Take photo in earlier versions. They are stored as taken, before any crop or redaction, in the Wavelength folder on this phone.')) + ' (' + esc(size) + ')</p><p class="muted small">' + esc(T('Your scans kept their own copies when you saved them, so these are leftovers. They are not in your gallery, but a computer connected by cable may be able to see that folder.')) + '</p>' +
      '<div class="btns"><button class="btn teal block" data-lgdel>' + esc(T('Delete the leftover copies')) + '</button><button class="btn ghost block" data-lgrev>' + esc(T('Review them first')) + '</button><button class="btn ghost block" data-close>' + esc(T('Not now')) + '</button></div>', function (root) {
      $('[data-lgdel]', root).onclick = function () { closeSheet(); NAT.captureRemove(list.map(function (f) { return f.name; }), true).then(function (n) { toast(N(n, '{n} leftover photo deleted.', '{n} leftover photos deleted.')); }); };
      // 1.0.16: straight to the recovery tray, where each photo is shown on its own.
      $('[data-lgrev]', root).onclick = function () { closeSheet(); importCaptures(list, true).then(function (n) { refreshKeptCard(); if (n && route().name === 'home') go('kept'); }); };
    });
  }
  // The camera app ignored Wavelength's private file and kept its own copy, usually in the phone's gallery.
  window.addEventListener('wl:capture-elsewhere', function (ev) {
    var clip = ev.detail && ev.detail.kind === 'clip';
    sheet('<h2>' + esc(T('Your camera app kept a copy')) + '</h2><p class="muted">' + esc(clip ? T('Your camera app saved its own copy of this clip, usually in your phone\'s gallery. Wavelength cannot remove it. If it could identify a patient, delete it from your gallery.') : T('Your camera app saved its own copy of this photo, usually in your phone\'s gallery. Wavelength cannot remove it. If it could identify a patient, delete it from your gallery.')) + '</p><div class="btns"><button class="btn teal block" data-close>' + esc(T('OK')) + '</button></div>');
  });
  // 1.0.14: photos and clips kept on this phone but not part of a scan (Keep for later, or Wavelength closed while
  // they were being prepared) are shown on Home until they are finished or discarded, so none is forgotten.
  // Typed scan forms kept the same way are listed first (Review continues the form). Nothing is deleted by itself:
  // the card says how long items have been kept and how much space they take, so the learner can finish or discard them.
  // Home is drawn under #/ and, straight after logging in, under #/login: the card belongs to the Home screen that asked.
  // 1.0.18: the card is drawn at once from the last one shown (inert until the stores are read), then replaced by the
  // real one or removed. Before, every redraw of Home (each sync) took the card away and added it back a moment later,
  // so it flickered two or three times.
  var keptLast = null;
  function keptPlace(main, el) { var a = $('.quick', main); a = a && a.closest('.card'); if (a && a.nextSibling) main.insertBefore(el, a.nextSibling); else main.insertBefore(el, main.firstChild); }
  function keptHomeCard() {
    var home = $('main', app);
    if (keptLast && home && !$('[data-kepthome]', home) && !$('[data-keptghost]', home)) {
      var ghost = document.createElement('div'); ghost.className = 'card kept-home'; ghost.setAttribute('data-keptghost', ''); ghost.inert = true; ghost.innerHTML = keptLast; keptPlace(home, ghost);
    }
    var dropGhost = function () { var g = home && $('[data-keptghost]', home); if (g) g.remove(); };
    Promise.all([DRAFT.list(), DRAFT.forms()]).then(function (r) {
      // 1.0.16: every kept photo and clip counts (none is hidden); those belonging to an unfinished scan form come back
      // with it (Review), the rest are reviewed one by one in the recovery tray (Review photos and clips).
      var list = r[0].filter(function (x) { return x.media.file || x.media.result; });
      var forms = r[1].filter(function (d) { if (d.formKey === 'new' && S.entries.some(function (x) { return x.id === d.entryId; })) { DRAFT.dropFormDraft(d.id); return false; } return true; });
      var liveForm = {}; forms.forEach(function (d) { liveForm[d.id] = 1; });
      var tray = list.filter(function (x) { return !(x.media.inst && liveForm[x.media.inst]); });
      if (!list.length && !forms.length) { keptLast = null; dropGhost(); return; }
      var main = $('main', app); if (!main || main !== home || $('[data-kepthome]', main)) { dropGhost(); return; }
      var fd = forms[0], fdEnt = fd && fd.formKey !== 'new' && S.entries.find(function (x) { return x.id === fd.entryId && !x.deleted; });
      var href = fd ? (fd.formKey === 'new' ? 'new' : fdEnt ? 'edit/' + fdEnt.id : '') : '';
      var bytes = 0, oldest = Date.now();
      list.forEach(function (x) { var m = x.media, res = m.result || {}; bytes += (m.file ? m.file.size : 0) + (res.blob ? res.blob.size : 0) + (res.thumb ? res.thumb.size : 0) + (res.base ? res.base.size : 0); oldest = Math.min(oldest, m.created || Date.now()); });
      forms.forEach(function (d) { oldest = Math.min(oldest, d.created || d.updated || Date.now()); });
      var what = [forms.length ? plural(forms.length, 'unfinished scan') : '', list.length ? draftWords(list) : ''].filter(Boolean).join(T(' and '));
      var old = Date.now() - oldest > 14 * 864e5;
      var card = document.createElement('div'); card.className = 'card kept-home'; card.setAttribute('data-kepthome', '');
      card.innerHTML = '<div class="row"><span class="kept-ic" aria-hidden="true">' + (forms.length ? I.pen : I.camera) + '</span><div class="grow"><h3>' + esc(T('Kept on this phone')) + '</h3><p class="small muted" style="margin:0">' + esc(T('{what}, not saved in your logbook yet.', { what: what })) + '</p>' +
        '<p class="small muted kept-meta">' + esc(T('Kept since {date}', { date: fmt(new Date(oldest).toISOString()) })) + (bytes ? ' · ' + esc(bytes < 104858 ? T('under 0.1 MB') : (bytes / 1048576).toFixed(1) + ' MB') : '') + (old ? '. ' + esc(T('Finish or discard them when you can: nothing is deleted by itself.')) : '') + '</p></div></div>' +
        '<div class="btns">' + (fd ? '<a class="btn teal sm" data-kfform href="#/' + esc(href) + '">' + esc(T('Review')) + '</a>' : '') +
        (tray.length ? '<a class="btn ' + (fd ? 'ghost' : 'teal') + ' sm" data-kftray href="#/kept">' + esc(T('Review photos and clips')) + '</a>' : '') + '</div>';
      var fl = $('[data-kfform]', card);
      if (fl) fl.onclick = function (ev) {
        if (!href) { ev.preventDefault(); draftTextSheet(fd, T('The scan these changes were for has been deleted, so they cannot be applied.'), function () { card.remove(); keptHomeCard(); }); return; }
        S.resumeForm = fd.id;
      };
      keptLast = card.innerHTML;
      var g = $('[data-keptghost]', main);
      if (g) main.replaceChild(card, g); else keptPlace(main, card);
    }).catch(dropGhost);
  }
  // ---------- 1.0.16: the recovery tray ----------
  // Kept photos and clips that belong to no scan, each on its own: a preview, when it was taken or kept, its size and
  // where it came from. Nothing is selected to start with. The learner opens each one to check it, selects only the
  // ones that belong to one scan and adds those to the scan form (or starts a scan with them from Home); the rest stay
  // here. Discarding selected ones asks first, and deleting all of them is a separate choice with its own confirmation.
  var trayThumbs = {}, trayViewClose = null;
  // A small preview, made one at a time: photos from a phone camera are large, and 17 decoded at full size at once
  // could exhaust the WebView's memory.
  function trayThumb(m) {
    if (trayThumbs[m.id]) return Promise.resolve(trayThumbs[m.id]);
    var src = m.result && m.result.thumb ? m.result.thumb : m.kind !== 'clip' ? m.file : null;
    if (!src) return Promise.resolve('');
    var keep = function (u) { trayThumbs[m.id] = u; return u; };
    if (src !== m.file || !window.createImageBitmap) return Promise.resolve(keep(URL.createObjectURL(src)));
    return createImageBitmap(src, { resizeWidth: 240, resizeQuality: 'medium' }).then(function (b) {
      var c = document.createElement('canvas'); c.width = b.width; c.height = b.height; c.getContext('2d').drawImage(b, 0, 0); if (b.close) b.close();
      return new Promise(function (ok) { c.toBlob(function (bl) { ok(keep(URL.createObjectURL(bl || src))); }, 'image/jpeg', 0.8); });
    }, function () { return keep(URL.createObjectURL(src)); });
  }
  function trayOrigin(x) {
    var m = x.media;
    // Earlier versions named their photos JPEG_...; 1.0.14 onwards names the camera's files WL_. Photos 1.0.15 imported
    // carry no legacy mark (records are never migrated), so the name says where they came from.
    if (m.legacy || (m.captured && /^JPEG_.*\.jpe?g$/i.test(m.name || ''))) return T('Left by an earlier version');
    if (x.state.stage === 'ready' && m.result) return T('Prepared, not saved in a scan');
    if (x.state.session === 'recovered') return T('Kept when Wavelength closed');
    return T('Kept for later');
  }
  function traySize(x) { var m = x.media, r = m.result || {}, b = (m.file ? m.file.size : 0) || (r.blob ? r.blob.size : 0); return b < 104858 ? T('under 0.1 MB') : (b / 1048576).toFixed(1) + ' MB'; }
  // Named by what it is and when it was taken or kept (never by its place in the list, which changes as items leave).
  function trayName(x) { return (x.media.kind === 'clip' ? T('Clip') : T('Photo')) + ', ' + when(x.media.created); }
  function trayHtml(items, mode) {
    return '<div class="tray" data-tray>' +
      '<p class="tray-warn" role="note"><b>' + esc(T('Check each one.')) + '</b> ' + esc(T('They were found together, but they may come from different patients and scans. Wavelength never adds them to a scan by itself, and none is selected until you select it.')) + '</p>' +
      '<p class="small muted">' + esc(mode === 'form' ? T('Open each one to check it, then select only the ones that belong to this scan.') : T('Open each one to check it, then select only the ones that belong to the same scan.')) + '</p>' +
      '<ul class="tray-list">' + items.map(function (x, i) {
        var m = x.media, clip = m.kind === 'clip', name = trayName(x);
        return '<li class="tray-it" data-trit="' + esc(m.id) + '"><input type="checkbox" id="trs' + i + '" data-trsel="' + esc(m.id) + '" aria-describedby="trd' + i + '">' +
          '<button type="button" class="tray-th" data-trview="' + esc(m.id) + '" aria-label="' + esc(T('Open {name}', { name: name })) + '">' + (clip ? '<span class="tray-clip" aria-hidden="true">' + I.video + '</span>' : '<img alt="" data-trimg="' + esc(m.id) + '">') + '</button>' +
          '<label class="tray-tx" for="trs' + i + '"><b>' + esc(name) + '</b><span id="trd' + i + '">' + esc([traySize(x), trayOrigin(x)].join(' · ')) + '</span></label></li>';
      }).join('') + '</ul>' +
      '<p class="tray-count" data-trcount aria-live="polite"></p>' +
      '<div class="btns tray-bar"><button type="button" class="btn teal block" data-tradd disabled></button><button type="button" class="btn ghost block" data-trdrop disabled></button></div>' +
      '<p class="tray-all"><button type="button" class="link small" data-trall>' + esc(N(items.length, 'Delete the kept photo or clip', 'Delete all {n} kept photos and clips')) + '</button></p></div>';
  }
  // opts: { mode: 'form' or 'home', add(selected), changed() after a discard, kept() when a discard is cancelled }.
  function bindTray(root, items, opts) {
    var sel = {};
    var chosen = function () { return items.filter(function (x) { return sel[x.media.id]; }); };
    var update = function () {
      var n = chosen().length, add = $('[data-tradd]', root), drop = $('[data-trdrop]', root);
      $('[data-trcount]', root).textContent = n ? N(n, '{n} selected', '{n} selected') : T('None selected');
      add.textContent = opts.mode === 'form' ? T('Add selected to this scan ({n})', { n: n }) : T('Start a scan with the selected ({n})', { n: n });
      drop.textContent = T('Discard selected ({n})', { n: n });
      add.disabled = drop.disabled = !n;
    };
    $$('[data-trsel]', root).forEach(function (c) { c.checked = false; c.onchange = function () { sel[c.dataset.trsel] = c.checked; c.closest('.tray-it').classList.toggle('on', c.checked); update(); }; });
    $$('[data-trview]', root).forEach(function (b) { b.onclick = function () { var i = items.findIndex(function (x) { return x.media.id === b.dataset.trview; }); if (i >= 0) trayViewer(items[i], trayName(items[i])); }; });
    $('[data-tradd]', root).onclick = function () { var c = chosen(); if (c.length) opts.add(c); };
    $('[data-trdrop]', root).onclick = function () { var c = chosen(); if (c.length) discardKept(c, opts.changed, opts.kept); };
    $('[data-trall]', root).onclick = function () { deleteAllKept(items, opts.changed, opts.kept); };
    items.reduce(function (p, x) {
      return p.then(function () { var im = root.querySelector('[data-trimg="' + x.media.id + '"]'); if (!im || !im.isConnected) return; return trayThumb(x.media).then(function (u) { if (u && im.isConnected) im.src = u; }); });
    }, Promise.resolve());
    update();
  }
  // One kept photo or clip, full screen, to check it before choosing. Back or Close returns to the list.
  function trayViewer(x, name) {
    var m = x.media, clip = m.kind === 'clip', src = clip ? m.file || (m.result && m.result.blob) : (m.result && m.result.blob) || m.file;
    if (!src) return;
    var url = URL.createObjectURL(src), prev = document.activeElement;
    var v = document.createElement('div'); v.className = 'tray-view'; v.setAttribute('role', 'dialog'); v.setAttribute('aria-modal', 'true'); v.setAttribute('aria-label', name);
    v.innerHTML = '<div class="tray-view-m">' + (clip ? '<video src="' + url + '" controls muted playsinline></video>' : '<img alt="' + esc(name) + '" src="' + url + '">') + '</div>' +
      '<p class="tray-view-tx"><b>' + esc(name) + '</b> · ' + esc(trayOrigin(x)) + '</p><div class="btns"><button type="button" class="btn light block" data-trclose>' + esc(T('Close')) + '</button></div>';
    var key = function (e) { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); } };
    var close = function () { trayViewClose = null; v.remove(); URL.revokeObjectURL(url); document.removeEventListener('keydown', key, true); if (prev && prev.isConnected && prev.focus) try { prev.focus({ preventScroll: true }); } catch (e) { /* not focusable */ } };
    trayViewClose = close;
    document.addEventListener('keydown', key, true);
    document.body.appendChild(v);
    $('[data-trclose]', v).onclick = close;
    $('[data-trclose]', v).focus();
  }
  // Discarding kept photos or clips always asks: one taken in Wavelength exists nowhere else.
  function discardKept(list, after, cancelled) {
    var only = list.some(function (x) { return x.media.captured; });
    sheet('<h2>' + esc(T('Discard {what}?', { what: draftWords(list) })) + '</h2><p class="muted">' + esc(only ? T('At least one was taken in Wavelength and is not saved anywhere else on your phone.') : T('The originals stay in your phone\'s gallery.')) + ' ' + esc(T('This cannot be undone.')) + '</p><div class="btns"><button class="btn block" data-close data-keepk>' + esc(T('Keep them')) + '</button><button class="btn ghost block" style="color:var(--red)" data-gone>' + esc(T('Discard')) + '</button></div>', function (root) {
      if (cancelled) $('[data-keepk]', root).addEventListener('click', function () { setTimeout(cancelled, 0); });
      $('[data-gone]', root).onclick = function () { closeSheet(); list.forEach(function (x) { if (trayThumbs[x.media.id]) { URL.revokeObjectURL(trayThumbs[x.media.id]); delete trayThumbs[x.media.id]; } }); Promise.all(list.map(function (x) { return DRAFT.drop(x.media.id); })).then(function () { toast(T('{what} discarded.', { what: draftWords(list) })); if (after) after(); }); };
    });
  }
  // Deleting every kept photo and clip: a separate choice, confirmed on its own (a tick, then Delete all).
  function deleteAllKept(list, after, cancelled) {
    sheet('<h2>' + esc(T('Delete all kept photos and clips?')) + '</h2><p class="muted">' + esc(T('This deletes all {n} from this phone, including any that may belong to a scan you have not logged yet. It cannot be undone.', { n: list.length })) + '</p>' +
      '<label class="check"><input type="checkbox" data-allok><span>' + esc(T('I have checked them: none is needed for a scan')) + '</span></label>' +
      '<div class="btns"><button class="btn block" data-close data-keepk>' + esc(T('Keep them')) + '</button><button class="btn ghost block" style="color:var(--red)" data-allgo disabled>' + esc(T('Delete all')) + '</button></div>', function (root) {
      if (cancelled) $('[data-keepk]', root).addEventListener('click', function () { setTimeout(cancelled, 0); });
      $('[data-allok]', root).onchange = function () { $('[data-allgo]', root).disabled = !this.checked; };
      $('[data-allgo]', root).onclick = function () { if (!$('[data-allok]', root).checked) return; closeSheet(); Promise.all(list.map(function (x) { return DRAFT.drop(x.media.id); })).then(function () { toast(T('{what} deleted.', { what: draftWords(list) })); if (after) after(); }); };
    });
  }
  // #/kept: the recovery tray from Home. Selected items start a new scan, assigned to it (still to be finished there).
  function viewKept() {
    mount(shell({ title: T('Kept photos and clips'), back: '' }, '<div data-traybox><p class="muted">' + esc(T('Loading…')) + '</p></div>'));
    var box = $('[data-traybox]', app);
    DRAFT.tray(null).then(function (items) {
      if (!box.isConnected) return;
      if (!items.length) { box.innerHTML = '<div class="card"><p class="muted">' + esc(T('Nothing is kept on this phone.')) + '</p><a class="btn teal" href="#/">' + esc(T('Home')) + '</a></div>'; return; }
      box.innerHTML = trayHtml(items, 'home');
      bindTray(box, items, { mode: 'home', changed: function () { if (route().name === 'kept') viewKept(); },
        add: function (c) { S.trayAssign = c.map(function (x) { return x.media.id; }); go('new'); } });
    });
  }
  // The four Home counts and where each opens. Own logbook only (supervised learners' scans are never in S.entries).
  function homeCounts(ents, month) {
    return [
      { n: ents.length, label: T('Scans'), href: 'log' },
      { n: ents.filter(function (e) { return (e.date || '').slice(0, 7) === month; }).length, label: T('This month'), href: 'log?m=' + month },
      { n: ents.filter(function (e) { return stateMatch(e, 'signed'); }).length, label: T('Signed off'), href: 'log?s=signed' },
      { n: signedAssessments().length, label: T('Assessments'), href: 'assess?view=signed' }
    ];
  }
  function superviseCard() {
    var L2 = S.links; if (!L2) return '';
    var inv = (L2.invites || []).length, lrn = (L2.learners || []).length;
    if (!inv && !lrn) return '';
    var pend = (L2.learners || []).reduce(function (a, x) { return a + (x.pending || 0); }, 0);
    return '<a class="card dark" href="#/supervise" style="display:block;text-decoration:none"><div class="row"><span style="color:var(--teal-l)">' + I.team + '</span><div class="grow"><h3>' + esc(T('Supervising')) + '</h3><p class="muted small" style="margin:0">' + esc([lrn ? plural(lrn, 'learner') : '', inv ? plural(inv, 'new invitation') : '', pend ? plural(pend, 'request waiting', 'requests waiting') : ''].filter(Boolean).join(' · ')) + '</p></div></div></a>';
  }
  function academyCard() {
    if (!S.me) return '';
    var certs = S.me.certificates || [], mods = S.me.modules || [];
    var hours = certs.reduce(function (s, c) { return s + Number(c.cpd_hours || 0); }, 0);
    return '<h2 class="sec">' + esc(T('Wavelength Academy')) + ' <a href="/elearning/">' + esc(T('All modules')) + '</a></h2><div class="card dark"><div class="row"><span style="color:var(--teal-l)">' + I.cert + '</span><div class="grow"><h3>' + esc(plural(certs.length, 'certificate') + ' · ' + plural(hours, 'CPD hour')) + '</h3><p class="muted small" style="margin:0">' + esc(T('{n} of {m} modules passed. Every certificate carries a code anyone can verify.', { n: certs.length, m: mods.length })) + '</p></div></div>' +
      (certs.length ? '<div style="margin-top:12px;display:grid;gap:6px">' + certs.slice(0, 3).map(function (c) { return '<a href="/elearning/certificate/' + esc(c.code) + '/" style="color:var(--cream);text-decoration:none;display:flex;justify-content:space-between;gap:10px;font-size:14px;border-top:1px solid rgba(247,245,240,.1);padding-top:8px"><span>' + esc(c.module_title) + '</span><span style="color:var(--teal-l)">' + esc(T('View')) + '</span></a>'; }).join('') + '</div>' : '') +
      '<div class="btns"><a class="btn light sm" href="/elearning/">' + esc(certs.length ? T('Continue learning') : T('Start a free module')) + '</a></div></div>';
  }
  // Home: a calm reminder (not a warning) while photos or clips exist and no backup file was made in 14 days.
  // 19 Nov 2026: a learner removed the home screen copy, installed the App Store app and lost the clips of a scan that was
  // then signed off (the sign-off and the written record synced; clips never leave the device). The web copy on a phone
  // now says, every time it has photos or clips, that removing it deletes them and how to carry them across.
  function movingNudge() {
    if (NAT.on || !/iphone|ipad|ipod|android/i.test(navigator.userAgent) && !(navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)) return '';
    var android = /android/i.test(navigator.userAgent);
    var store = android ? 'https://play.google.com/store/apps/details?id=uk.co.thewavelength.app' : 'https://apps.apple.com/app/id6822088185';
    return '<div class="card" id="moving"><div class="row"><span class="muted">' + I.cloud + '</span><div class="grow"><h3>' + esc(T('Moving to the Wavelength app?')) + '</h3><p class="small muted" style="margin:0">' + esc(T('Your photos and clips are saved only in this copy of Wavelength. Removing it from your home screen deletes them, and Wavelength cannot bring them back. Make a backup file first, then restore it in the new app.')) + '</p></div></div><div class="btns"><a class="btn sm ghost" href="#/backup">' + esc(T('Back up')) + '</a><a class="btn sm ghost" href="' + store + '" target="_blank" rel="noopener">' + esc(android ? T('Get it on Google Play') : T('Get it on the App Store')) + '</a></div></div>';
  }
  function backupNudge() {
    if (mbState() !== 'off') return mbCard();
    var withImg = live().filter(function (e) { return (e.images || []).length; }).length;
    if (!withImg) return '';
    var mv = movingNudge(); if (mv) return mv;
    var last = S.kv.lastBackup, days = last ? daysBetween(last.slice(0, 10), today()) : null;
    if (last && days < 14) return '';
    return '<div class="card"><div class="row"><span class="muted">' + I.cloud + '</span><div class="grow"><h3>' + esc(T('Photos and clips are only on this phone')) + '</h3><p class="small muted" style="margin:0">' + esc((last ? T('Last backup file created {days} ago.', { days: plural(days, 'day') }) : T('No backup file has been created on this device yet.')) + ' ' + T('An encrypted backup keeps a copy wherever you choose.')) + '</p></div></div><div class="btns"><a class="btn sm ghost" href="#/backup">' + esc(T('Back up')) + '</a></div></div>';
  }

  // ---------- Logbook list ----------
  function sortEntries(a, b) { return (b.date || '').localeCompare(a.date || '') || (b.createdAt || 0) - (a.createdAt || 0); }
  function summary(e) {
    var t = TYPES[e.type]; if (!t) return '';
    var f = e.findings || {};
    var bits = t.fields.filter(function (fd) { var v = f[fd.id]; return v != null && v !== '' && !(Array.isArray(v) && !v.length); }).slice(0, 3).map(function (fd) { var v = f[fd.id]; return T(fd.label) + ': ' + val(v) + (fd.unit ? ' ' + fd.unit : ''); });
    return (e.overall ? T(e.overall) + '. ' : '') + bits.join('; ');
  }
  function ratingDots(r) { if (!r) return ''; return '<span class="tl-dots" title="' + esc(T('Supervisor rating')) + '">' + ['image', 'accuracy'].map(function (k) { return r[k] ? '<i class="tl-' + r[k] + '"></i>' : ''; }).join('') + '</span>'; }
  function statusChip(e) {
    var st = STATES[signState(e)], wl = signState(e) === 'waiting' ? waiting(e) : null;
    if (wl && !wl.dash && !wl.returned) st = ['amber', 'Link not sent by Wavelength'];
    return st[1] ? '<span class="chip ' + st[0] + '">' + esc(T(st[1])) + (st[0] === 'green' ? ratingDots(e.signoff.rating) : '') + '</span>' : '';
  }
  var SUP = {}; C.supervision.forEach(function (s) { SUP[s.id] = s.label; });
  function supLabel(id) { return SUP[id] ? T(SUP[id]) : ''; }
  function entryRow(e) {
    var t = TYPES[e.type] || { label: e.type, short: e.type };
    var clips = (e.images || []).filter(function (x) { return x.kind === 'clip'; }).length;
    var col = STATES[signState(e)][0], isNew = news().some(function (n) { return n.id === e.id; });
    return '<a class="entry' + (col ? ' s-' + col : '') + '" href="#/entry/' + esc(e.id) + '"><span class="thumb" data-thumb="' + esc(e.id) + '">' + esc(T(t.short)) + '</span><div class="grow"><h3>' + esc(T(t.label)) + '</h3><p>' + esc(fmt(e.date)) + (e.setting ? ' · ' + esc(T(e.setting)) : '') + '</p><div class="meta">' + (isNew ? '<span class="chip teal">' + esc(T('New')) + '</span>' : '') + statusChip(e) + (e.supervision === 'direct' ? '<span class="chip teal">' + esc(T('Supervised')) + '</span>' : '') + (clips ? '<span class="chip">' + I.video.replace(/22/g, '14') + ' ' + clips + '</span>' : '') + (e._dirty ? '<span class="chip' + (e._syncError ? ' red' : '') + '">' + esc(T('Not synced')) + '</span>' : '') + '</div></div></a>';
  }
  function loadThumbs() {
    $$('[data-thumb]').forEach(function (el) {
      var e = S.entries.find(function (x) { return x.id === el.dataset.thumb; });
      if (!e || !(e.images || []).length) return;
      getOne('images', e.images[0].id).then(function (rec) { if (rec) el.innerHTML = '<img alt="" src="' + imgUrl(rec, true) + '">' + (isClip(rec) ? '<span class="play">▶</span>' : ''); });
    });
  }
  function viewLog(r) {
    var f = r.q.get('type') || 'all', q = (r.q.get('q') || '').toLowerCase(), st = r.q.get('s') || '';
    var m = /^\d{4}-\d{2}$/.test(r.q.get('m') || '') ? r.q.get('m') : '';
    // A month (from Home's "This month") narrows everything on the page, counts included, by the scan's date.
    var ents = live().filter(function (e) { return !m || (e.date || '').slice(0, 7) === m; }).sort(sortEntries);
    var used = {}; ents.forEach(function (e) { used[e.type] = (used[e.type] || 0) + 1; });
    var list = ents.filter(function (e) {
      if (f !== 'all' && e.type !== f) return false;
      if (!stateMatch(e, st)) return false;
      if (q && JSON.stringify(e).toLowerCase().indexOf(q) < 0 && T((TYPES[e.type] || {}).label || '').toLowerCase().indexOf(q) < 0) return false;
      return true;
    });
    var groups = {}; list.forEach(function (e) { var m = e.date.slice(0, 7); (groups[m] = groups[m] || []).push(e); });
    var filt = function (k, label, n) { return '<button type="button" data-f="' + k + '" aria-pressed="' + (f === k) + '">' + esc(label) + (n != null ? ' · ' + n : '') + '</button>'; };
    mount(shell({ title: T('Logbook'), action: '<a class="act" href="#/signoff" style="text-decoration:none">' + esc(T('Sign-off')) + '</a>' },
      '<div class="search"><input type="search" id="q" placeholder="' + esc(T('Search your logbook')) + '" value="' + esc(q) + '" aria-label="' + esc(T('Search')) + '"><a class="btn ghost sm" href="#/export" style="flex:none">' + esc(T('Export')) + '</a></div>' +
      activeFilters(m, f, st, q) +
      '<div class="filters">' + filt('all', T('All'), ents.length) + Object.keys(used).map(function (t) { return filt(t, T((TYPES[t] || {}).short || t), used[t]); }).join('') + '</div>' +
      '<div class="seg" style="margin:0 0 6px">' + [['', T('All')], ['todo', T('Not sent')], ['waiting', T('Awaiting')], ['signed', T('Signed off')], ['none', T('No sign-off')]].map(function (o) { var n = o[0] ? ents.filter(function (e) { return stateMatch(e, o[0]); }).length : ents.length; return (o[0] === 'none' && !n && st !== 'none') ? '' : '<input type="radio" name="st" id="st' + o[0] + '" value="' + o[0] + '"' + (st === o[0] ? ' checked' : '') + '><label for="st' + o[0] + '">' + esc(o[1]) + ' · ' + n + '</label>'; }).join('') + '</div>' +
      (list.length ? Object.keys(groups).map(function (m) { return '<p class="month">' + esc(fmt(m + '-15', { month: 'long', year: 'numeric' })) + ' · ' + groups[m].length + '</p>' + groups[m].map(entryRow).join(''); }).join('') + '<p class="small muted log-guides"><a class="link" href="#/guides/' + guideFor(myPaths()[0]) + '">' + esc(T('What evidence does my pathway need?')) + '</a></p>' :
        '<div class="empty">' + I.book.replace('width="24" height="24"', 'width="48" height="48"') + '<p>' + esc(m && !ents.length ? T('No scans logged in {month}.', { month: fmt(m + '-15', { month: 'long', year: 'numeric' }) }) : ents.length ? T('No scans match.') : T('Your logbook is empty.')) + '</p>' + (m || f !== 'all' || st || q ? '<a class="btn ghost" href="#/log">' + esc(T('Clear filters')) + '</a> ' : '') + '<a class="btn teal" href="#/new">' + esc(T('Log a scan')) + '</a></div>')));
    var upd = function (k, v) { var p = route().q; if (v) p.set(k, v); else p.delete(k); history.replaceState(null, '', '#/log?' + p.toString()); viewLog(route()); };
    $$('[data-f]').forEach(function (b) { b.addEventListener('click', function () { upd('type', b.dataset.f === 'all' ? '' : b.dataset.f); }); });
    $$('input[name=st]').forEach(function (i) { i.addEventListener('change', function () { upd('s', i.value); }); });
    if (news().some(function (n) { return n.status === 'confirmed'; })) rateMoment('signed');
    if (news().length) setKv('news', []).then(function () { var d = $('.tabs .nd'); if (d) d.remove(); });
    var qi = $('#q'), tmr; qi.addEventListener('input', function () { clearTimeout(tmr); tmr = setTimeout(function () { upd('q', qi.value); var n = $('#q'); n.focus(); n.setSelectionRange(n.value.length, n.value.length); }, 350); });
    loadThumbs();
  }

  // The filters in force, in words, with one way to clear them all.
  function activeFilters(m, f, st, q) {
    var bits = [];
    if (m) bits.push(fmt(m + '-15', { month: 'long', year: 'numeric' }));
    if (f !== 'all') bits.push(T((TYPES[f] || {}).short || f));
    var stl = { todo: 'Not sent', waiting: 'Awaiting', signed: 'Signed off', none: 'No sign-off', unsigned: 'Not signed off' }[st]; if (stl) bits.push(T(stl));
    if (q) bits.push('“' + q + '”');
    if (!bits.length) return '';
    return '<div class="active-f" role="status"><span class="muted small">' + esc(T('Showing')) + '</span>' + bits.map(function (b) { return '<span class="chip teal">' + esc(b) + '</span>'; }).join('') + '<a class="link small" href="#/log">' + esc(bits.length > 1 ? T('Clear filters') : T('Clear filter')) + '</a></div>';
  }

  // ---------- Entry form ----------
  var GUARD = [
    [/\b\d{3}[ -]?\d{3}[ -]?\d{4}\b/, 'a 10-digit number (NHS number?)'],
    [/\b\d{1,2}[\/.]\d{1,2}[\/.](19|20)\d{2}\b/, 'a date (date of birth?)'],
    [/\b[A-Z]{1,4}\d{5,9}\b/i, 'a hospital number'],
    [/\b(Mr|Mrs|Ms|Miss|Master)\.?\s+[A-Z][a-z]+/, 'a patient name'],
    [/\b[A-Z]{1,2}\d[A-Z\d]?\s*\d[A-Z]{2}\b/, 'a postcode'],
    [/(\+44\s?7\d{3}|\b07\d{3})\s?\d{3}\s?\d{3}\b|(\+44\s?|\b0)(1|2)\d{2,3}\s?\d{3}\s?\d{3,4}\b/, 'a phone number'],
    [/\b\d{1,2}(st|nd|rd|th)?\s+(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z]*\.?,?\s+(19|20)\d{2}\b/i, 'a date (date of birth?)'],
    [/\b(DOB|D\.O\.B\.?|date of birth|born on)\b/i, 'a date of birth']
  ];
  function guard(e) {
    var texts = [e.indication, e.interpretation, e.impact, e.reflection, e.supervisor].concat(Object.keys(e.findings || {}).map(function (k) { return typeof e.findings[k] === 'string' ? e.findings[k] : ''; }));
    var hits = [];
    texts.forEach(function (t) { GUARD.forEach(function (g) { if (t && g[0].test(t) && hits.indexOf(g[1]) < 0) hits.push(g[1]); }); });
    return hits.map(function (h) { return T(h); });
  }
  // labId: the id of the question's label, so screen readers announce the answers as one labelled group.
  function seg(name, opts, v, cls, labId) {
    return '<div class="seg ' + (cls || '') + '"' + (labId ? ' role="radiogroup" aria-labelledby="' + labId + '"' : '') + '>' + opts.map(function (o, i) {
      var id2 = typeof o === 'string' ? o : o.id, l = typeof o === 'string' ? o : o.label, id = name.replace(/\W/g, '') + i;
      return '<input type="radio" name="' + name + '" id="' + id + '" value="' + esc(id2) + '"' + (v === id2 ? ' checked' : '') + '><label for="' + id + '">' + esc(T(l)) + '</label>';
    }).join('') + '</div>';
  }
  function fieldHtml(fd, v) {
    var n = 'f.' + fd.id, id = 'f_' + fd.id;
    // 29 Oct 2026: a long list in groups (the nerve blocks) is a dropdown; it saves the same text as a choice.
    if (fd.type === 'choice' && fd.groups) return '<div class="field"><label for="' + id + '">' + esc(T(fd.label)) + '</label><select id="' + id + '" name="' + n + '"><option value="">' + esc(T('Choose')) + '</option>' + fd.groups.map(function (g) { return '<optgroup label="' + esc(T(g.label)) + '">' + g.options.map(function (o) { return '<option value="' + esc(o) + '"' + (v === o ? ' selected' : '') + '>' + esc(T(o)) + '</option>'; }).join('') + '</optgroup>'; }).join('') + '</select></div>';
    if (fd.type === 'choice') return '<div class="field"><span class="lab" id="q-' + fd.id + '">' + esc(T(fd.label)) + '</span>' + seg(n, fd.options, v, '', 'q-' + fd.id) + '</div>';
    if (fd.type === 'multi') return '<div class="field"><span class="lab" id="q-' + fd.id + '">' + esc(T(fd.label)) + '<span class="lab-note">' + esc(T('Choose all that apply')) + '</span></span><div class="seg multi" role="group" aria-labelledby="q-' + fd.id + '">' + fd.options.map(function (o, i) { return '<input type="checkbox" name="' + n + '" id="' + id + i + '" value="' + esc(o) + '"' + ((v || []).indexOf(o) >= 0 ? ' checked' : '') + '><label for="' + id + i + '">' + esc(T(o)) + '</label>'; }).join('') + '</div></div>';
    if (fd.type === 'number') return '<div class="field"><label for="' + id + '">' + esc(T(fd.label)) + (fd.unit ? ' (' + fd.unit + ')' : '') + '</label><input id="' + id + '" name="' + n + '" type="number" inputmode="decimal" step="any" value="' + esc(v == null ? '' : v) + '"></div>';
    return '<div class="field"><label for="' + id + '">' + esc(T(fd.label)) + '</label><input id="' + id + '" name="' + n + '" type="text" value="' + esc(v || '') + '"' + sugAttrs('f:' + fd.id, id) + '>' + sugList(id) + '</div>';
  }
  function modulesForType(type) {
    var out = [];
    myPaths().forEach(function (pid) { PATHS[pid].modules.forEach(function (m) { if (m.types.indexOf(type) >= 0) out.push({ id: m.id, label: PATHS[pid].label + ' ' + T(m.label) }); }); });
    return out;
  }
  // Required scan fields: is this one filled in?
  function fieldOk(form, k) {
    if (k === 'type' || k === 'supervision') return !!form.querySelector('input[name=' + k + ']:checked');
    if (k === 'date') { var v = (form.querySelector('#date') || {}).value; return !!v && v <= today(); }
    return true;
  }
  // Marks a field as missing (msg) or clears it (''): red border, a short line of help tied to the controls.
  function markField(fl, msg) {
    if (!fl) return;
    var id = 'err-' + fl.dataset.req, p = $('#' + id, fl);
    fl.classList.toggle('invalid', !!msg);
    // The error joins any description the control already has (the supervision levels' explanations), and leaves it.
    $$('input,select,textarea', fl).forEach(function (c) {
      var ds = (c.getAttribute('aria-describedby') || '').split(/\s+/).filter(function (x) { return x && x !== id; });
      if (msg) { c.setAttribute('aria-invalid', 'true'); ds.unshift(id); } else c.removeAttribute('aria-invalid');
      if (ds.length) c.setAttribute('aria-describedby', ds.join(' ')); else c.removeAttribute('aria-describedby');
    });
    if (!msg) { if (p) p.remove(); ['tabindex', 'role', 'aria-describedby', 'aria-labelledby'].forEach(function (a) { fl.removeAttribute(a); }); return; }
    if (!p) { p = document.createElement('p'); p.className = 'ferr'; p.id = id; fl.appendChild(p); }
    p.innerHTML = '<span aria-hidden="true">' + SI.alert + '</span>' + esc(msg);
    // The field itself takes focus (not a control), so no keyboard or picker opens, and screen readers read the help.
    fl.setAttribute('tabindex', '-1'); fl.setAttribute('role', 'group'); fl.setAttribute('aria-describedby', id);
    var lab = $('.lab,label', fl); if (lab) { if (!lab.id) lab.id = 'lab-' + fl.dataset.req; fl.setAttribute('aria-labelledby', lab.id); }
  }
  // The note after saving a scan: what is true now, then (after the sync that follows) whether the server has it.
  function savedNote(id, isNew) {
    var t = document.createElement('div'); t.className = 'toast act'; t.setAttribute('role', 'status');
    var words = function () {
      var e = S.entries.find(function (x) { return x.id === id; });
      if (e && !e._dirty) return isNew ? T('Scan saved and synced.') : T('Changes saved and synced.');
      var off = !NETR.deviceOnline(deviceNet()) || ['offline', 'unreachable', 'timeout'].indexOf(SY.fail) >= 0;
      return off ? T('Saved on this device. Awaiting sync.') : isNew ? T('Scan saved.') : T('Changes saved.');
    };
    t.innerHTML = '<span data-msg></span>' + (isNew ? '<a href="#/entry/' + esc(id) + '">' + esc(T('View scan')) + '</a><a href="#/new?copy=' + esc(id) + '">' + esc(T('Same patient')) + '</a>' : '');
    $('[data-msg]', t).textContent = words();
    $$('a', t).forEach(function (a) { a.addEventListener('click', function () { t.remove(); }); });
    $$('.toast.act').forEach(function (x) { x.remove(); });
    document.body.appendChild(t);
    var timer = setTimeout(function () { t.classList.add('out'); setTimeout(function () { t.remove(); }, 200); }, 6000);
    return { update: function () { if (!document.body.contains(t)) return; var w = words(); if (w !== $('[data-msg]', t).textContent) { $('[data-msg]', t).textContent = w; clearTimeout(timer); timer = setTimeout(function () { t.classList.add('out'); setTimeout(function () { t.remove(); }, 200); }, 4000); } } };
  }
  var draftImages = []; // images and clips added in the form but not yet saved: { id, blob, thumb, w, h, kind }

  // ---------- 1.0.14: photos and clips are never lost to Back, an interruption or a closed app ----------
  // Kept on this phone only, in its own database (wavelength-<account>-drafts): never synced, shared or put in a
  // backup, and deleted with the account. Two kinds of record, by scan form (formKey 'new' or 'edit:<entry id>'):
  //   editing  a new photo or clip with its original file and the edits so far (open in the editor, or Keep for later)
  //   ready    a prepared photo or clip added to the scan but not yet saved with it
  // Records from an earlier run of the app (another RUN) are never added to a scan by themselves: the scan form
  // and Home offer them back, to add to this scan or discard, so nothing lands on the wrong patient's scan unnoticed.
  // 1.0.16 (owner's Fold7 finding, ChatGPT 12 Oct 10:48): offered one by one, never as a group. Each record belongs
  // to the scan form it was taken or chosen in (inst) or to none; those belonging to none wait in the recovery tray
  // (Home, and Choose from them in a scan form), where each can be opened, and only the ones the learner selects are
  // assigned to a scan. An assigned photo is part of the scan only once it is finished in the editor.
  // A third store, forms, keeps what has been typed into a scan form that is not yet saved (one record per open form).
  // Nothing here is deleted by itself: a record goes when its scan is saved, when the learner discards it, or with the
  // account. (RUN, not SESSION: SESSION is the sign-out counter that sync checks.)
  var RUN = uid();
  var DRAFT = (function () {
    var db = null, dbId = null, warned = false;
    function name() { return 'wavelength-' + S.account.id + '-drafts'; }
    function open() {
      if (db && dbId === S.account.id) return Promise.resolve(db);
      if (db) { db.close(); db = null; } // another account's drafts are never left open
      return new Promise(function (ok, no) {
        var r = indexedDB.open(name(), 2);
        r.onupgradeneeded = function () { var d = r.result; ['media', 'state', 'forms'].forEach(function (n) { if (!d.objectStoreNames.contains(n)) d.createObjectStore(n, { keyPath: 'id' }); }); };
        r.onsuccess = function () { db = r.result; dbId = S.account.id; db.onversionchange = function () { db.close(); db = null; }; ok(db); };
        r.onerror = function () { no(r.error); };
      });
    }
    function tx(store, mode, fn) {
      return open().then(function (d) { return new Promise(function (ok, no) { var t = d.transaction(store, mode), out = fn(t.objectStore(store)), res; if (out) out.onsuccess = function (e) { res = e.target.result; }; t.oncomplete = function () { ok(res); }; t.onerror = function () { no(t.error); }; t.onabort = function () { no(t.error); }; }); });
    }
    function fail(ex) { if (!warned) { warned = true; toast(T('Wavelength could not keep a safety copy on this phone. The phone may be short of storage.'), 5000); } throw ex; }
    var api = {
      // An editing record: the original file is written once; the edits go in the small state record as they change.
      start: function (rec) { return tx('media', 'readwrite', function (s) { return s.put(rec); }).then(function () { return api.state(rec.id, { stage: 'editing' }); }).catch(fail); },
      state: function (id, o) { o = Object.assign({}, o, { id: id, session: RUN, updated: Date.now() }); return tx('state', 'readwrite', function (s) { return s.put(o); }).catch(fail); },
      ready: function (formKey, res, inst) { var rec = { id: res.id, formKey: formKey, inst: inst || null, fromTray: !!res.fromTray, kind: res.kind || 'image', created: Date.now(), result: res }; return tx('media', 'readwrite', function (s) { return s.put(rec); }).then(function () { return api.state(res.id, { stage: 'ready' }); }).catch(fail); },
      drop: function (id) { return tx('media', 'readwrite', function (s) { return s.delete(id); }).then(function () { return tx('state', 'readwrite', function (s) { return s.delete(id); }); }).catch(function () { /* nothing to remove */ }); },
      // Every record with its state: { media, state, earlier (from another run of the app) }.
      list: function (formKey) {
        if (!S.account) return Promise.resolve([]);
        return Promise.all([tx('media', 'readonly', function (s) { return s.getAll(); }), tx('state', 'readonly', function (s) { return s.getAll(); })]).then(function (r) {
          var st = {}; (r[1] || []).forEach(function (x) { st[x.id] = x; });
          return (r[0] || []).filter(function (m) { return !formKey || m.formKey === formKey; }).map(function (m) { var s = st[m.id] || {}; return { media: m, state: s, earlier: s.session !== RUN }; }).sort(function (a, b) { return a.media.created - b.media.created; });
        }).catch(function () { return []; });
      },
      // This run's records for a scan form (after the scan is saved or its changes discarded).
      // 1.0.16: dropForm is no longer called: a saved scan drops exactly the prepared copies it saved (by id), and a form
      // left with Discard changes uses leaveForm.
      dropForm: function (formKey, stages) { return api.list(formKey).then(function (l) { return Promise.all(l.filter(function (x) { return !x.earlier && (!stages || stages.indexOf(x.state.stage) >= 0); }).map(function (x) { return api.drop(x.media.id); })); }); },
      // A camera capture found after Wavelength closed: kept, from an earlier run, so it is offered and never added.
      recovered: function (rec) { return tx('media', 'readwrite', function (s) { return s.put(rec); }).then(function () { return tx('state', 'readwrite', function (s) { return s.put({ id: rec.id, stage: 'later', session: 'recovered', updated: Date.now() }); }); }).catch(fail); },
      // Typed scan forms: { id (the open form), formKey, entryId (the scan it saves as), base (the saved scan's stamp
      // when an edit began), type, data { pairs, names }, removed, patient, created, updated, session }.
      saveForm: function (rec) { rec = Object.assign({}, rec, { session: RUN, updated: Date.now() }); return tx('forms', 'readwrite', function (s) { return s.put(rec); }).catch(fail); },
      forms: function () { if (!S.account) return Promise.resolve([]); return tx('forms', 'readonly', function (s) { return s.getAll(); }).then(function (l) { return (l || []).sort(function (a, b) { return b.updated - a.updated; }); }).catch(function () { return []; }); },
      // A scan form left with Discard changes: photos and clips chosen for it from the recovery tray go back there as
      // they were; its own prepared new photos go with the changes (as before); unfinished ones stay kept (tray).
      leaveForm: function (inst) { if (!inst) return Promise.resolve(); return api.list().then(function (l) { return Promise.all(l.filter(function (x) { return x.media.inst === inst; }).map(function (x) { return x.media.fromTray ? api.release(x) : x.state.stage === 'ready' ? api.drop(x.media.id) : null; })); }); },
      dropFormDraft: function (id) { return tx('forms', 'readwrite', function (s) { return s.delete(id); }).catch(function () { /* nothing to remove */ }); },
      rekey: function (m, formKey) { var c = Object.assign({}, m, { formKey: formKey }); return tx('media', 'readwrite', function (s) { return s.put(c); }).catch(function () { /* left where it was */ }); },
      // 1.0.16: a kept photo or clip belongs to one open scan form (inst, that form's id), or to none: then it waits in
      // the recovery tray. assign() gives it to a form the learner chose it for; release() returns it to the tray as
      // it is (its edits kept), from no run of the app, so no form ever takes it by itself.
      assign: function (x, formKey, inst, stage, fromTray) { var c = Object.assign({}, x.media, { formKey: formKey, inst: inst, fromTray: !!fromTray }); return tx('media', 'readwrite', function (s) { return s.put(c); }).then(function () { return api.state(c.id, Object.assign({}, x.state, { stage: stage })); }).catch(fail); },
      release: function (x) { var c = Object.assign({}, x.media, { formKey: 'tray', inst: null, fromTray: false }); return tx('media', 'readwrite', function (s) { return s.put(c); }).then(function () { return tx('state', 'readwrite', function (s) { return s.put(Object.assign({}, x.state, { id: c.id, stage: x.state.stage === 'ready' && c.result ? 'ready' : 'later', session: 'tray', updated: Date.now() })); }); }).catch(fail); },
      // The recovery tray: every kept photo or clip that belongs to no form open now (exceptInst) and to no unfinished
      // scan form kept on this phone. Left by earlier versions, kept when Wavelength closed, or kept for later from a
      // scan that has since been saved: all wait here, each on its own, until the learner chooses.
      tray: function (exceptInst) {
        return Promise.all([api.list(), api.forms()]).then(function (r) {
          var live = {}; r[1].forEach(function (d) { live[d.id] = 1; });
          return r[0].filter(function (x) { var m = x.media; return (m.file || m.result) && !(m.inst && (m.inst === exceptInst || live[m.inst])); });
        });
      },
      destroy: function (id) { if (db) { db.close(); db = null; } try { indexedDB.deleteDatabase('wavelength-' + id + '-drafts'); } catch (e) { /* nothing to delete */ } }
    };
    return api;
  })();
  // What a list of kept records holds, in words.
  function draftWords(list) {
    var im = list.filter(function (x) { return x.media.kind !== 'clip'; }).length, cl = list.length - im;
    return [im ? plural(im, 'photo') : '', cl ? plural(cl, 'clip') : ''].filter(Boolean).join(T(' and '));
  }
  // A saved scan's content stamp, independent of key order and of sync bookkeeping (updatedAt changes when the server
  // acknowledges a save, which is not a change of content). An unfinished edit is applied only to the version it began
  // from: if the scan has changed since (another device, a sign-off, a later save), the edit is shown, never applied.
  var STAMP_KEYS = ['type', 'date', 'setting', 'age', 'sex', 'indication', 'overall', 'quality', 'interpretation', 'confirmation', 'concordant', 'impact', 'supervision', 'supervisor', 'reflection', 'findings', 'noSignoff', 'exclude', 'images', 'media', 'signoff', 'deleted', 'patient'];
  function stable(v) { if (Array.isArray(v)) return '[' + v.map(stable).join(',') + ']'; if (v && typeof v === 'object') return '{' + Object.keys(v).sort().map(function (k) { return JSON.stringify(k) + ':' + stable(v[k]); }).join(',') + '}'; return JSON.stringify(v === undefined ? null : v); }
  function entryStamp(e) { var o = {}; STAMP_KEYS.forEach(function (k) { if (e[k] != null && e[k] !== '') o[k] = e[k]; }); var s = stable(o), h = 2166136261; for (var i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; } return h.toString(36) + '.' + s.length; }
  // An unfinished scan form in words: "Cardiac, 10 Oct 2026, 14:02".
  function formDraftWords(d) { return [d.type && TYPES[d.type] ? T(TYPES[d.type].label) : T('Scan not chosen'), when(d.updated)].join(', '); }
  // What was typed into an unfinished form that cannot be applied (its scan changed or was deleted): shown to read and
  // copy, kept until the learner discards it.
  function draftTextSheet(d, why, after) {
    var by = {}; ((d.data && d.data.pairs) || []).forEach(function (p) { if (by[p[0]] == null) by[p[0]] = p[1]; });
    var rows = [['indication', T('Indication')], ['interpretation', T('Your interpretation')], ['impact', T('Impact on management')], ['supervisor', T('Supervisor or mentor')], ['reflection', T('Your reflection')]].filter(function (x) { return by[x[0]]; });
    sheet('<h2>' + esc(T('Unfinished changes')) + '</h2><p class="muted small">' + esc(why) + '</p>' +
      (rows.length ? '<dl class="draft-text">' + rows.map(function (x) { return '<dt>' + esc(x[1]) + '</dt><dd>' + esc(by[x[0]]) + '</dd>'; }).join('') + '</dl>' : '<p class="small">' + esc(T('No typed text was kept, only choices.')) + '</p>') +
      '<div class="btns"><button class="btn block" data-close>' + esc(T('Keep it for now')) + '</button><button class="btn ghost block" style="color:var(--red)" data-dropfd>' + esc(T('Discard it')) + '</button></div>', function (root) {
      $('[data-dropfd]', root).onclick = function () { closeSheet(); DRAFT.dropFormDraft(d.id).then(after || function () {}); };
    });
  }
  var curForm = null; // the open scan form, so leaving the app keeps what has been typed at once
  function viewEdit(r) {
    var editing = r.name === 'edit' ? S.entries.find(function (x) { return x.id === r.arg; }) : null;
    var formKey = editing ? 'edit:' + editing.id : 'new', kept = [], keptUrls = {}; // 1.0.14: this form's kept photos and clips
    var copyFrom = r.q.get('copy') ? S.entries.find(function (x) { return x.id === r.q.get('copy'); }) : null;
    var e = editing ? JSON.parse(JSON.stringify(strip(editing))) : { date: today(), supervision: '', setting: (copyFrom || {}).setting || S.kv.lastSetting || '', age: (copyFrom || {}).age || '', sex: (copyFrom || {}).sex || '', type: r.q.get('type') || '' };
    if (copyFrom) { e.date = copyFrom.date; e.indication = copyFrom.indication; e.supervisor = copyFrom.supervisor; e.supervision = copyFrom.supervision; e.noSignoff = copyFrom.noSignoff; e.patient = copyFrom.patient || copyFrom.id; }
    // 1.0.14: what is typed is kept on this phone as it changes (DRAFT forms). inst names this open form's record;
    // newId is the id a new scan is saved under, fixed now, so a form continued after Wavelength closed saves as the
    // same scan and never as a second one. baseStamp is the version of the scan an edit began from.
    var inst = uid(), newId = editing ? editing.id : uid(), baseStamp = editing ? entryStamp(editing) : '', fdCreated = Date.now(), patientLink = copyFrom ? e.patient : '';
    if (!editing) draftImages = [];
    var mine = {}; myPaths().forEach(function (pid) { PATHS[pid].modules.forEach(function (m) { m.types.forEach(function (t) { mine[t] = 1; }); }); });
    var ordered = C.types.slice().sort(function (a, b) { return (mine[b.id] || 0) - (mine[a.id] || 0); });
    var supNames = []; live().forEach(function (x) { if (x.supervisor && supNames.indexOf(x.supervisor) < 0) supNames.push(x.supervisor); });
    // 1.0.21 (owner): the supervisor as cards, linked supervisors first (they can sign in their app), then earlier names.
    var picks = activeSupervisors().map(function (x) { return { name: x.name || x.email, link: x.id }; });
    supNames.forEach(function (n) { if (!picks.some(function (p) { return p.name === n; })) picks.push({ name: n, link: '' }); });
    picks = picks.slice(0, 8);
    var pickedAt = picks.findIndex(function (p) { return p.name === (e.supervisor || ''); });
    var supField = !picks.length ? '<div class="field"><label for="supv">' + esc(T('Supervisor or mentor')) + '</label><input id="supv" name="supervisor" type="text" placeholder="' + esc(T('Name')) + '" value="' + esc(e.supervisor || '') + '"' + sugAttrs('supervisor', 'supv') + '>' + sugList('supv') + '</div>'
      : '<div class="field"><p class="hint" id="lab-supv" style="margin:0 0 8px">' + esc(T('Optional. Tap a selected name again to clear it.')) + '</p><div class="seg col sup" role="radiogroup" aria-labelledby="fsh-supmentor lab-supv">' + picks.map(function (p, i) { return '<input type="radio" name="suppick" id="sp' + i + '" value="' + i + '"' + (pickedAt === i ? ' checked' : '') + '><label for="sp' + i + '"><b>' + esc(p.name) + '</b><span>' + esc(p.link ? T('Linked supervisor: signs in their app') : T('From your earlier scans')) + '</span></label>'; }).join('') +
        '<input type="radio" name="suppick" id="spx" value="other"' + (pickedAt < 0 && e.supervisor ? ' checked' : '') + '><label for="spx"><b>' + esc(T('Someone else')) + '</b><span>' + esc(T('Type their name')) + '</span></label></div>' +
        '<input id="supv" name="supervisor" type="text" aria-labelledby="lab-supv" placeholder="' + esc(T('Name')) + '" value="' + esc(e.supervisor || '') + '" style="margin-top:8px"' + (pickedAt < 0 && e.supervisor ? '' : ' hidden') + '></div>';
    // 1.0.11: the form in clearly marked sections (presentation only: every field, value and name is unchanged).
    // Level 1, a section with a numbered header; level 2, each question's label; level 3, its answers and hints.
    var secN = 0;
    var section = function (key, title, inner, sub) { secN++; return '<section class="fs" id="fs-' + key + '" aria-labelledby="fsh-' + key + '"><header class="fs-h"><span class="fs-n" aria-hidden="true">' + secN + '</span><div class="fs-t"><h2 id="fsh-' + key + '">' + esc(title) + '</h2>' + (sub ? '<p class="fs-sub" id="fss-' + key + '">' + esc(sub) + '</p>' : '') + '</div></header><div class="fs-b">' + inner + '</div></section>'; };
    var req = '<span class="req">' + esc(T('Required')) + '</span>';
    var supOpts = '<div class="seg col sup" role="radiogroup" aria-labelledby="lab-supervision">' + C.supervision.map(function (o, i) { return '<input type="radio" name="supervision" id="supervision' + i + '" value="' + esc(o.id) + '"' + (e.supervision === o.id ? ' checked' : '') + ' aria-describedby="suph' + i + '"><label for="supervision' + i + '"><b>' + esc(T(o.label)) + '</b>' + (o.help ? '<span id="suph' + i + '">' + esc(T(o.help)) + '</span>' : '') + '</label>'; }).join('') + '</div>';
    var body = '<form id="ef" class="scanform" novalidate><div data-formdraft></div><div data-earlier></div>' +
      (copyFrom ? '<div class="ok">' + esc(T('Same patient as your {type} scan. Choose the next scan.', { type: T((TYPES[copyFrom.type] || {}).label || '') })) + '</div>' : '') +
      section('type', T('Scan'), '<div class="field" data-req="type"><span class="lab" id="lab-type">' + esc(T('Which scan did you do?')) + req + '</span><div class="seg types" role="radiogroup" aria-labelledby="lab-type">' + ordered.map(function (t, i) { return '<input type="radio" name="type" id="t' + i + '" value="' + t.id + '"' + (e.type === t.id ? ' checked' : '') + '><label for="t' + i + '">' + esc(T(t.label)) + '</label>'; }).join('') + '</div></div>') +
      '<div id="rest"' + (e.type ? '' : ' hidden') + '>' +
      '<p class="type-ok" id="typeok" aria-live="polite"></p>' +
      section('details', T('Scan details'),
        '<div class="two"><div class="field" data-req="date"><label for="date">' + esc(T('Date')) + req + '</label><input id="date" name="date" type="date" max="' + today() + '" value="' + esc(e.date) + '" required></div>' +
        '<div class="field"><label for="setting">' + esc(T('Setting')) + '</label><select id="setting" name="setting"><option value="">' + esc(T('Choose')) + '</option>' + C.settings.map(function (s) { return '<option value="' + esc(s) + '"' + (e.setting === s ? ' selected' : '') + '>' + esc(T(s)) + '</option>'; }).join('') + '</select></div></div>' +
        '<div class="two"><div class="field"><label for="age">' + esc(T('Age band')) + '</label><select id="age" name="age"><option value="">' + esc(T('Not recorded')) + '</option>' + C.ageBands.map(function (s) { return '<option value="' + esc(s) + '"' + (e.age === s ? ' selected' : '') + '>' + esc(T(s)) + '</option>'; }).join('') + '</select></div>' +
        '<div class="field"><label for="sex">' + esc(T('Sex')) + '</label><select id="sex" name="sex"><option value="">' + esc(T('Not recorded')) + '</option>' + ['Female', 'Male'].map(function (s) { return '<option value="' + s + '"' + (e.sex === s ? ' selected' : '') + '>' + esc(T(s)) + '</option>'; }).join('') + '</select></div></div>' +
        '<div class="field"><label for="ind">' + esc(T('Indication')) + '</label><input id="ind" name="indication" type="text" placeholder="' + esc(T('Clinical question, no identifiers')) + '" value="' + esc(e.indication || '') + '"' + sugAttrs('indication', 'ind') + '>' + sugList('ind') + '</div>') +
      section('findings', T('Examination findings'), '<div id="findings"></div>', ' ') +
      section('interp', T('Interpretation and quality'),
        '<div class="field"><span class="lab" id="q-overall">' + esc(T('Overall')) + '</span>' + seg('overall', ['Normal', 'Abnormal', 'Indeterminate'], e.overall, '', 'q-overall') + '</div>' +
        '<div class="field"><span class="lab" id="q-quality">' + esc(T('Image quality (your rating)')) + '</span>' + seg('quality', ['Good', 'Adequate', 'Limited', 'Inadequate'], e.quality, 'q4', 'q-quality') + '</div>' +
        '<div class="field"><label for="interp">' + esc(T('Your interpretation')) + '</label><textarea id="interp" name="interpretation" placeholder="' + esc(T('What you saw and what it means')) + '">' + esc(e.interpretation || '') + '</textarea></div>') +
      section('confirm', T('Confirmation and clinical impact'),
        '<div class="two"><div class="field"><label for="conf">' + esc(T('Confirmed by')) + '</label><select id="conf" name="confirmation"><option value="">' + esc(T('Not yet')) + '</option>' + C.confirmation.map(function (s) { return '<option value="' + esc(s) + '"' + (e.confirmation === s ? ' selected' : '') + '>' + esc(T(s)) + '</option>'; }).join('') + '</select></div>' +
        '<div class="field"><label for="conc">' + esc(T('Agreement')) + '</label><select id="conc" name="concordant"><option value="">' + esc(T('Not applicable')) + '</option>' + ['Agreed', 'Partly agreed', 'Disagreed'].map(function (s) { return '<option value="' + s + '"' + (e.concordant === s ? ' selected' : '') + '>' + esc(T(s)) + '</option>'; }).join('') + '</select></div></div>' +
        '<div class="field"><label for="impact">' + esc(T('Impact on management')) + '</label><input id="impact" name="impact" type="text" placeholder="' + esc(T('For example, changed fluid plan, avoided CT')) + '" value="' + esc(e.impact || '') + '"></div>') +
      section('supervision', T('Level of supervision'),
        '<div class="field" data-req="supervision"><span class="lab" id="lab-supervision">' + esc(T('How were you supervised?')) + req + '</span>' + supOpts + '</div>') +
      section('supmentor', T('Supervisor or mentor'),
        supField +
        '<div class="field"><label class="check"><input type="checkbox" name="noSignoff" value="1"' + (e.noSignoff ? ' checked' : '') + '><span>' + esc(T('No sign-off needed for this scan')) + '</span></label></div>') +
      section('media', T('Images and clips'),
        '<div class="field"><p class="hint" id="media-hint">' + esc(T('Kept on this phone unless you send them for sign-off. Crop and redact identifiers before you save, and annotate if you wish. Clips up to 10 seconds, without sound.')) + '</p><div class="gallery" id="gal"></div>' +
        '<input type="file" accept="image/*" capture="environment" id="cam" hidden><input type="file" accept="image/*" id="pick" hidden multiple><input type="file" accept="video/*" capture="environment" id="vcam" hidden><input type="file" accept="video/*" id="vpick" hidden></div>') +
      section('reflection', T('Reflection'),
        '<div class="field"><label for="refl">' + esc(T('Your reflection')) + '</label><p class="hint">' + esc(T('What you learned and what you will do differently. Counts as a reflective note.')) + '</p><textarea id="refl" name="reflection">' + esc(e.reflection || '') + '</textarea></div>') +
      '<div id="counts"></div>' +
      (editing ? '' : '<div class="field" id="senddeclf" data-req="senddecl" hidden><label class="check"><input type="checkbox" id="senddecl"><span id="senddecltx"></span></label></div>') +
      '<div class="err" hidden></div><div class="btns savebar"><button class="btn teal block" type="submit" data-after="" id="sv1">' + esc(editing ? T('Save changes') : T('Save scan')) + '</button>' + (editing ? '' : '<button class="btn ghost block" type="submit" data-after="draft" id="sv2" hidden>' + esc(T('Save, sign later')) + '</button>') + '</div>' + (editing ? '' : '<p class="hint" id="savehint" aria-live="polite"></p>') +
      '</div></form>';
    // Audit 12 Nov 2026: a scan waiting for sign-off says that changing it means that request no longer applies.
    var wEd = editing && !(editing.signoff && editing.signoff.status === 'confirmed') ? waiting(editing) : null;
    if (wEd && !wEd.returned) body = '<div class="warn" role="note" style="margin-bottom:12px">' + esc(T('This scan is waiting for sign-off. If you change it, that request no longer applies to it and you will need to send it again.')) + '</div>' + body;
    mount(shell({ title: editing ? T('Edit scan') : copyFrom ? T('Another scan') : T('Log a scan'), back: editing ? 'entry/' + editing.id : '', tab: 'new' }, body));
    var form = $('#ef'); form.dataset.formkey = formKey; form.dataset.draft = inst;
    // 1.0.21: the supervisor cards fill the name; the save buttons follow the level of supervision.
    var afterAct = '';
    var pickedSup = function () { var c = form.querySelector('input[name=suppick]:checked'); return c && c.value !== 'other' ? picks[Number(c.value)] : null; };
    form.addEventListener('click', function (ev) {
      var lab = ev.target.closest && ev.target.closest('label[for^="sp"]'), inp = lab && form.querySelector('#' + lab.htmlFor);
      if (!inp || inp.name !== 'suppick' || !inp.checked) return;
      ev.preventDefault(); inp.checked = false;
      var box = $('#supv', form); if (box) { box.value = ''; box.hidden = true; }
      syncSave(); form.dispatchEvent(new Event('input', { bubbles: true }));
    });
    var syncSup = function () {
      var c = form.querySelector('input[name=suppick]:checked'), box = $('#supv', form); if (!box) return;
      if (!c) { if (form.querySelector('input[name=suppick]')) { box.hidden = true; if (picks.some(function (p) { return p.name === box.value; })) box.value = ''; } return; }
      if (c.value === 'other') { box.hidden = false; if (picks.some(function (p) { return p.name === box.value; })) box.value = ''; }
      else { box.hidden = true; box.value = picks[Number(c.value)].name; }
    };
    var syncSave = function () {
      var b1 = $('#sv1', form), b2 = $('#sv2', form), hint = $('#savehint', form); if (!b2) return;
      var lvl = (form.querySelector('input[name=supervision]:checked') || {}).value || '', none = !!(form.querySelector('input[name=noSignoff]') || {}).checked, ps = pickedSup();
      var set = function (t1, a1, t2, a2, h) { b1.textContent = t1; b1.dataset.after = a1; b2.hidden = !t2; if (t2) { b2.textContent = t2; b2.dataset.after = a2; } hint.textContent = h || ''; };
      var dbox = $('#senddeclf', form), direct = (lvl === 'mentored' || lvl === 'independent') && !none && ps && ps.link;
      if (dbox) { dbox.hidden = !direct; if (direct) $('#senddecltx', form).textContent = T('Only if you added images or clips: I have checked every one. No patient name, number, date of birth, hospital name or other identifier remains, and sharing them with {name} follows my hospital\'s information governance policy.', { name: ps.name }); }
      if (!lvl) set(T('Save scan'), '', '', '', '');
      else if (none) set(T('Save to my logbook'), '', '', '', T('No sign-off needed for this scan.'));
      else if (lvl === 'direct') set(T('Save and sign now: supervisor is with me'), 'person', T('Save, sign later'), 'draft', T('Sign now: hand your phone to your supervisor straight after saving. Or save it to your logbook and send it for sign-off later from your Logbook.'));
      else if (direct) set(T('Save and send to {name}', { name: ps.name }), 'send', T('Save, sign later'), 'draft', T('{name} sees it in their app, with the images you include, and gets a notification.', { name: ps.name }));
      else if (lvl === 'mentored') set(ps && ps.link ? T('Save and send to {name}', { name: ps.name }) : T('Save and send for sign-off'), 'send', T('Save, sign later'), 'draft', ps && ps.link ? T('{name} sees it in their app, with the images you include, and gets a notification.', { name: ps.name }) : T('After saving, choose who to send it to.'));
      else set(T('Save to my logbook'), '', T('Save and request sign-off'), 'send', T('An independent scan needs no sign-off, but you can ask for one.'));
    };
    form.addEventListener('change', function (ev) { if (ev.target && ev.target.name === 'suppick') syncSup(); syncSave(); });
    $$('button[data-after]', form).forEach(function (b) { b.addEventListener('click', function () { afterAct = b.dataset.after || ''; }); });
    setTimeout(function () { syncSup(); syncSave(); }, 0);
    // After a new scan is saved and synced: sign now, or send the request (the scan must be on the server first).
    var runAfter = function (id, act, ps) {
      if (!act || act === 'draft') { if (act === 'draft') toast(T('Saved. Send it for sign-off from your Logbook when you are ready.'), 4000); return; }
      var en = S.entries.find(function (x) { return x.id === id; });
      if (!en || en._dirty || !navigator.onLine) { toast(T('Saved on this device. Send it for sign-off from your Logbook once it has synced.'), 5000); return; }
      // Road to #1, 13 Nov 2026 (first-use audit Q7): the sheet that opens now replaces the saved note, which would cover its fields.
      $$('.toast.act').forEach(function (x) { x.remove(); });
      if (act === 'person') { signInPerson([id]); return; }
      var linked = ps && ps.link ? activeSupervisors().find(function (x) { return String(x.id) === String(ps.link); }) : null;
      // Q6: the name typed on the scan form starts the request sheet's supervisor name.
      if (linked) sendDirect(id, linked); else signByLink([id], { sup: null, prefillName: en.supervisor || '' });
    };
    var drawFindings = function () {
      var t = TYPES[(form.querySelector('input[name=type]:checked') || {}).value];
      $('#rest').hidden = !t;
      if (!t) return;
      $('#typeok').innerHTML = '<span class="ok-ic" aria-hidden="true">' + SI.check + '</span><span>' + esc(T('{type} selected', { type: T(t.label) })) + '</span><button type="button" class="link small" data-chgtype>' + esc(T('Change')) + '</button>';
      $('[data-chgtype]', form).onclick = function () { var c = form.querySelector('input[name=type]:checked') || form.querySelector('input[name=type]'); scrollToField(c.closest('.field'), true); c.focus({ preventScroll: true }); };
      var cur = readFindings();
      $('#fss-findings').textContent = T(t.label);
      $('#findings').innerHTML = t.fields.map(function (fd) { return fieldHtml(fd, cur[fd.id] != null ? cur[fd.id] : (e.type === t.id ? (e.findings || {})[fd.id] : null)); }).join('');
      // A fascia iliaca block picked from the nerve block list is logged as the Fascia iliaca block type (which RCEM
      // counts), with its approach set; side, agent, spread and complication carry over.
      var nv = $('#f_nerve');
      if (nv) nv.onchange = function () {
        var fib = form.querySelector('input[name=type][value=fib]');
        if (!fib || nv.value.indexOf('Fascia iliaca') !== 0) return;
        var ap = nv.value.indexOf('supra') > 0 ? 'Supra-inguinal' : 'Infra-inguinal';
        fib.checked = true; drawFindings();
        var r = form.querySelector('input[name="f.approach"][value="' + ap + '"]'); if (r) r.checked = true;
        toast(T('Recorded as a fascia iliaca block, so it counts towards your fascia iliaca targets.'), 5000);
      };
      var mods = modulesForType(t.id), ex = e.exclude || [];
      $('#counts').innerHTML = mods.length ? '<section class="fs" id="fs-counts" aria-labelledby="fsh-counts"><header class="fs-h"><span class="fs-n" aria-hidden="true">' + (secN + 1) + '</span><div class="fs-t"><h2 id="fsh-counts">' + esc(T('Accreditation pathways')) + '</h2></div></header><div class="fs-b"><div class="field"><span class="lab" id="q-counts">' + esc(T('Counts towards')) + '</span><p class="hint">' + esc(T('Untick any target this scan should not count towards.')) + '</p><div class="seg multi" role="group" aria-labelledby="q-counts">' + mods.map(function (m, i) { return '<input type="checkbox" name="count" id="cm' + i + '" value="' + m.id + '"' + (ex.indexOf(m.id) < 0 ? ' checked' : '') + '><label for="cm' + i + '">' + esc(m.label) + '</label>'; }).join('') + '</div></div></div></section>' : '';
    };
    var readFindings = function () {
      var out = {}, fd = new FormData(form);
      fd.forEach(function (v, k) { if (k.indexOf('f.') !== 0) return; var id = k.slice(2); var t = TYPES[(form.querySelector('input[name=type]:checked') || {}).value]; var def = t && t.fields.find(function (x) { return x.id === id; }); if (def && def.type === 'multi') (out[id] = out[id] || []).push(v); else if (v !== '') out[id] = def && def.type === 'number' ? Number(v) : v; });
      return out;
    };
    // After the application, the next thing to fill in is the date: bring the Date and Setting row up just below the
    // header and mark it briefly. Nothing is focused, so no keyboard or date picker opens by itself.
    // 1.0.11: guided, not abrupt. The chosen application is marked first, held for a moment so it can be seen, then
    // the form glides to the confirmation and the date. A later change of state never restarts it (one timer, one
    // glide); nothing is focused, so no keyboard or date picker opens.
    var toDate = function (hold) {
      clearTimeout(glide.timer);
      var picked = form.querySelector('input[name=type]:checked + label');
      if (picked) { picked.classList.remove('picked'); void picked.offsetWidth; picked.classList.add('picked'); }
      glide.timer = setTimeout(function () {
        glide.timer = 0;
        if (!document.body.contains(form)) return;
        var row = $('#date').closest('.two');
        scrollToField($('#typeok') && $('#typeok').textContent ? $('#typeok') : row, true).then(function () {
          row.classList.remove('next-up'); void row.offsetWidth; row.classList.add('next-up');
          setTimeout(function () { row.classList.remove('next-up'); }, 1600);
        });
      }, reducedMotion() ? 0 : hold);
    };
    $$('input[name=type]', form).forEach(function (i) { i.addEventListener('change', function () { drawFindings(); form.dataset.dirty = '1'; toDate(260); if (kept.length) drawTray(); }); });
    form.addEventListener('input', function () { form.dataset.dirty = '1'; });
    // Kept on this phone 0.6 s after the last change, and at once when the app is left (curForm).
    form.addEventListener('input', function () { keepForm(); });
    form.addEventListener('change', function () { keepForm(); });
    curForm = { form: form, keep: function () { keepForm(true); } };
    // A required field marked as missing clears as soon as it is filled in.
    var clearInvalid = function (ev) { var fl = ev.target.closest && ev.target.closest('.field.invalid'); if (fl && fieldOk(form, fl.dataset.req)) markField(fl, ''); };
    form.addEventListener('change', clearInvalid); form.addEventListener('input', clearInvalid);
    drawFindings();
    // "Log one" from a pathway (#/new?type=...): the application is already chosen, so go straight on to the date,
    // after the screen has settled at the top (the router scrolls to the top after drawing).
    if (!editing && !copyFrom && e.type && TYPES[e.type]) {
      setTimeout(function () { if (document.body.contains(form)) { toDate(420); announce(T('{type} selected. Next: the date of the scan.', { type: T(TYPES[e.type].label) })); } }, 80);
    }
    // Images and clips
    var existing = editing ? (editing.images || []).slice() : [];
    var removed = [];
    var count = function () { return existing.length - removed.length + draftImages.length; };
    var drawGallery = function () {
      var g = $('#gal');
      if (syncSave) setTimeout(syncSave, 0); // 1.0.21: the image declaration appears once the scan has images
      // 1.0.12: a photo can be opened again to change its annotations, crop, orientation or add redactions. It
      // opens from its redacted copy, so redactions already made stay; clips cannot be edited after preparing.
      var edBtn = function (attr, id) { return '<span class="ed" ' + attr + '="' + id + '" role="button" tabindex="0" aria-label="' + esc(T('Edit image')) + '">' + ET.annotate + '</span>'; };
      var items = existing.filter(function (x) { return removed.indexOf(x.id) < 0; }).map(function (x) { return '<button type="button" data-old="' + x.id + '"><img alt="' + esc(T('Scan image')) + '" data-img="' + x.id + '">' + (x.kind === 'clip' ? '<span class="play">▶</span>' : edBtn('data-edold', x.id)) + '<span class="x" data-rm="' + x.id + '" aria-label="' + esc(T('Remove')) + '">×</span></button>'; })
        .concat(draftImages.map(function (x) { return '<button type="button"><img alt="' + esc(T('Scan image')) + '" src="' + URL.createObjectURL(x.thumb) + '">' + (x.kind === 'clip' ? '<span class="play">▶</span>' : edBtn('data-eddr', x.id)) + '<span class="x" data-rmd="' + x.id + '" aria-label="' + esc(T('Remove')) + '">×</span></button>'; }))
        // 1.0.14: kept for later (not yet part of the scan): tap to finish, or discard.
        .concat(kept.map(function (x) { var m = x.media, clipK = m.kind === 'clip'; return '<button type="button" class="kept" data-kept="' + esc(m.id) + '" aria-label="' + esc(clipK ? T('Unfinished clip: tap to finish it') : T('Unfinished photo: tap to finish it')) + '">' + (clipK ? '<span class="kept-ic" aria-hidden="true">' + I.video + '</span>' : '<img alt="" src="' + keptUrl(m) + '">') + '<span class="kept-l">' + esc(T('Unfinished')) + '</span><span class="x" data-rmk="' + esc(m.id) + '" aria-label="' + esc(T('Discard')) + '">×</span></button>'; }));
      g.innerHTML = items.join('') + '<button type="button" class="add" id="addcam">' + I.camera + esc(T('Take photo')) + '</button><button type="button" class="add" id="addpick">' + I.file + esc(T('Choose')) + '</button><button type="button" class="add" id="addclip">' + I.video + esc(T('Clip')) + '</button>';
      $$('[data-img]', g).forEach(function (im) { getOne('images', im.dataset.img).then(function (rec) { if (rec) im.src = imgUrl(rec, true); }); });
      $('#addcam').onclick = function () { $('#cam').click(); };
      $('#addpick').onclick = function () { $('#pick').click(); };
      $('#addclip').onclick = function () {
        if (!clipSupported()) { toast(T('This phone cannot prepare clips. Save a still image instead.'), 4000); return; }
        sheet('<h2>' + esc(T('Add a clip')) + '</h2><p class="muted small">' + esc(T('Record the ultrasound screen for up to 10 seconds, or choose a clip from your phone. You then crop it, redact any identifiers and annotate it if you wish. Sound is removed.')) + '</p><div class="btns"><button class="btn teal block" data-v="vcam">' + esc(T('Record a clip')) + '</button><button class="btn ghost block" data-v="vpick">' + esc(T('Choose a clip')) + '</button></div>', function (root) { $$('[data-v]', root).forEach(function (b) { b.onclick = function () { closeSheet(); $('#' + b.dataset.v).click(); }; }); });
      };
      $$('[data-rm]', g).forEach(function (x) { x.onclick = function (ev) { ev.stopPropagation(); removed.push(x.dataset.rm); form.dataset.dirty = '1'; drawGallery(); keepForm(); }; });
      $$('[data-rmd]', g).forEach(function (x) { x.onclick = function (ev) { ev.stopPropagation(); var id = x.dataset.rmd, di = draftImages.find(function (d) { return d.id === id; }); draftImages = draftImages.filter(function (d) { return d.id !== id; }); if (di && di.fromTray) DRAFT.list().then(function (l) { var y = l.find(function (z) { return z.media.id === id; }); if (y) return DRAFT.release(y); }).then(loadKept); else { DRAFT.drop(id); drawGallery(); } }; });
      $$('[data-kept]', g).forEach(function (x) { x.onclick = function () { var k = kept.find(function (y) { return y.media.id === x.dataset.kept; }); if (k) openNew(k.media.file, k.media.kind === 'clip', k.media.captured, k); }; });
      $$('[data-rmk]', g).forEach(function (x) { x.onclick = function (ev) { ev.stopPropagation(); var k = kept.find(function (y) { return y.media.id === x.dataset.rmk; }); if (k) removeKept(k); }; });
      var bindEd = function (x, go2) { x.onclick = function (ev) { ev.stopPropagation(); go2(); }; x.onkeydown = function (ev) { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); ev.stopPropagation(); go2(); } }; };
      $$('[data-edold]', g).forEach(function (x) { bindEd(x, function () { var id = x.dataset.edold; getOne('images', id).then(function (rec) { if (!rec) return; reEdit(rec, function (res) { res.id = uid(); draftImages.push(res); DRAFT.ready(formKey, res, inst); removed.push(id); form.dataset.dirty = '1'; drawGallery(); }); }); }); });
      $$('[data-eddr]', g).forEach(function (x) { bindEd(x, function () { var i = draftImages.findIndex(function (d) { return d.id === x.dataset.eddr; }); if (i < 0) return; reEdit(draftImages[i], function (res) { res.id = uid(); res.fromTray = !!draftImages[i].fromTray; DRAFT.drop(draftImages[i].id); draftImages[i] = res; DRAFT.ready(formKey, res, inst); form.dataset.dirty = '1'; drawGallery(); }); }); });
    };
    var scanType = function () { var c = form.querySelector('input[name=type]:checked'); return c ? c.value : ''; };
    // Re-editing starts from the unannotated base when there is one. Without it (no annotations, or a backup that lost the
    // base file) the saved picture is the starting point and any annotations are already in its pixels, so none are
    // offered again. The earlier turns are carried forward, so the orientation stated is the change from the original.
    var reEdit = function (rec, done) { editImage(rec.base || rec.blob, { type: scanType(), annot: rec.base && rec.annot ? rec.annot : { ann: [] }, prov: rec.prov, prior: rec.edits || { r: 0, m: false } }).then(function (res) { if (res) done(res); }); };
    drawGallery();
    var onFiles = function (inp, clip) {
      var files = Array.prototype.slice.call(inp.files || []); inp.value = '';
      var nextFile = function () {
        var f = files.shift(); if (!f) return;
        if (count() >= 12) { toast(T('Up to 12 images or clips per scan.')); return; }
        openNew(f, clip, inp.id === 'cam' || inp.id === 'vcam').then(nextFile);
      };
      nextFile();
    };
    // 1.0.14: a new photo or clip, or one kept earlier (k), opened in the editor with its safety copy. The copy is
    // written as the editor opens and follows every change; it goes when the photo is used or discarded, and stays
    // (Keep for later, or Wavelength closing) otherwise.
    function openNew(file, clip, captured, k) {
      // Android: the camera wrote this into Wavelength's private folder. The app takes its own copy first; the camera's
      // file is removed once the safety copy holds it (if that fails, it stays and is offered at the next start).
      if (!k && captured && NAT.captures && file._wlCopy == null) {
        var cname = file.name || '';
        return file.arrayBuffer().then(function (buf) { var c = new File([buf], cname || (clip ? 'clip.mp4' : 'photo.jpg'), { type: file.type || (clip ? 'video/mp4' : 'image/jpeg'), lastModified: Date.now() }); c._wlCopy = cname; return openNew(c, clip, captured, k); },
          function () { file._wlCopy = ''; return openNew(file, clip, captured, k); });
      }
      var m = k ? k.media : { id: uid(), formKey: formKey, inst: inst, kind: clip ? 'clip' : 'image', file: file, name: file.name || '', captured: !!captured, created: Date.now() };
      if (!k) { var started = DRAFT.start(m); if (file._wlCopy) started.then(function () { NAT.captureRemove([file._wlCopy]); }, function () { /* kept in the camera folder */ }); }
      else DRAFT.state(m.id, Object.assign({}, k.state, { stage: 'editing' }));
      var s0 = k && k.state || {};
      var opts = { type: scanType(), isNew: true, captured: m.captured, start: s0.st, sel: s0.clip,
        keep: function (st, sel) { DRAFT.state(m.id, { stage: 'editing', st: st, clip: sel }); },
        later: function () { DRAFT.list().then(function (l) { var x = l.find(function (y) { return y.media.id === m.id; }); DRAFT.state(m.id, Object.assign({}, x && x.state, { stage: 'later' })).then(loadKept); }); toast(clip ? T('Clip kept on this phone. Finish it from this scan.') : T('Photo kept on this phone. Finish it from this scan.'), 3500); },
        discard: function () { DRAFT.drop(m.id).then(loadKept); } };
      return (clip ? editClip(file, opts) : editImage(file, opts)).then(function (res) {
        // 1.0.16: the scan form is kept at once with its new photo, so if Wavelength closes now the photo comes back
        // with its scan (Review), not on its own.
        if (res) { res.id = uid(); res.fromTray = !!m.fromTray; draftImages.push(res); form.dataset.dirty = '1'; DRAFT.drop(m.id); DRAFT.ready(formKey, res, inst); keepForm(true); }
        loadKept();
        return res;
      });
    }
    // 1.0.16: this form's own photos and clips are the ones that belong to it (inst): taken or kept for later here, or
    // chosen for it one by one from the recovery tray. They are its Unfinished tiles until finished; prepared ones of a
    // form continued after Wavelength closed go back into it. Everything else waits in the recovery tray, offered
    // here with Choose from them, never added by itself.
    function keptUrl(m) { return keptUrls[m.id] || (keptUrls[m.id] = URL.createObjectURL(m.file)); }
    function loadKept() {
      return DRAFT.list().then(function (l) {
        if (!form.isConnected) return;
        var mine = l.filter(function (x) { return x.media.inst && x.media.inst === inst; });
        mine.forEach(function (x) { if (x.state.stage === 'ready' && x.media.result && !draftImages.some(function (d) { return d.id === x.media.id; })) draftImages.push(Object.assign({}, x.media.result, { id: x.media.id, fromTray: !!x.media.fromTray })); });
        kept = mine.filter(function (x) { return x.state.stage !== 'ready' && x.media.file; });
        drawGallery(); return drawTray();
      });
    }
    // Above the form: this form's unfinished photos in words (they are not part of the scan), and the recovery tray.
    function drawTray() {
      var box = $('[data-earlier]', form); if (!box) return Promise.resolve();
      return DRAFT.tray(inst).then(function (l) {
        if (!form.isConnected) return;
        var hidden = $('#rest', form).hidden;
        box.innerHTML = (kept.length ? '<div class="kept-note" role="status" data-unfinished><p><b>' + esc(T('Not finished yet: {what}.', { what: draftWords(kept) })) + '</b> ' + esc(T('Each one becomes part of this scan only when you finish it under Images and clips: open it, crop and redact it, then choose Use this image.')) + (hidden ? ' ' + esc(T('Choose the scan above to see Images and clips.')) : '') + '</p></div>' : '') +
          (l.length ? '<div class="kept-note" role="status" data-traynote><p><b>' + esc(T('Kept on this phone, not part of any scan:')) + '</b> ' + esc(draftWords(l)) + '. ' + esc(T('They may come from different patients and scans. Choose only the ones that belong to this scan, one by one.')) + '</p><div class="btns"><button type="button" class="btn teal sm" data-opentray>' + esc(T('Choose from them')) + '</button></div></div>' : '');
        var b = $('[data-opentray]', box); if (b) b.onclick = function () { openTray(); };
      });
    }
    // The recovery tray over the form. Selected ones are chosen for this scan; the rest stay in the tray.
    function openTray() {
      return DRAFT.tray(inst).then(function (items) {
        if (!form.isConnected) return;
        if (!items.length) { closeSheet(); return drawTray(); }
        sheet('<h2>' + esc(T('Kept photos and clips')) + '</h2>' + trayHtml(items, 'form'), function (root) {
          bindTray(root, items, { mode: 'form', changed: function () { drawTray(); openTray(); }, kept: openTray, add: function (c) { closeSheet(); assignToForm(c); } });
        });
      });
    }
    // Chosen for this scan, one by one: an unfinished one becomes an Unfinished tile (part of the scan only once it is
    // finished in the editor); one prepared in an earlier run (cropped and redacted) goes into the scan's images, where
    // it can be checked, edited or removed. Nothing is said to be added that is not.
    function assignToForm(c) {
      if (c.length > 12 - count() - kept.length) {
        sheet('<h2>' + esc(T('Too many for one scan')) + '</h2><p class="muted">' + esc(T('A scan holds up to 12 images or clips. Select fewer.')) + '</p><div class="btns"><button class="btn teal block" data-close>' + esc(T('OK')) + '</button></div>');
        return Promise.resolve();
      }
      var ready = c.filter(function (x) { return x.state.stage === 'ready' && x.media.result; }), rest = c.filter(function (x) { return ready.indexOf(x) < 0; });
      return Promise.all(c.map(function (x) { return DRAFT.assign(x, formKey, inst, ready.indexOf(x) >= 0 ? 'ready' : 'later', true); })).then(function () {
        form.dataset.dirty = '1'; keepForm(true);
        return loadKept();
      }).then(function () {
        var said = [];
        if (rest.length) said.push(T('{what} chosen for this scan, not part of it yet: finish each one to add it.', { what: draftWords(rest) }));
        if (ready.length) said.push(T('{what} prepared earlier added to this scan: check them under Images and clips.', { what: draftWords(ready) }));
        toast(said.join(' '), 6000); announce(said.join(' '));
      });
    }
    // An Unfinished tile's x: it is not part of the scan, so it can go back with the other kept ones, or be discarded.
    function removeKept(k) {
      sheet('<h2>' + esc(T('Take it out of this scan?')) + '</h2><p class="muted">' + esc(T('It is not part of the scan yet. Put it back with the other kept photos and clips, or discard it.')) + '</p><div class="btns"><button class="btn teal block" data-putback>' + esc(T('Put it back with the kept ones')) + '</button><button class="btn ghost block" style="color:var(--red)" data-disc>' + esc(T('Discard it')) + '</button><button class="btn ghost block" data-close>' + esc(T('Cancel')) + '</button></div>', function (root) {
        $('[data-putback]', root).onclick = function () { closeSheet(); DRAFT.release(k).then(loadKept); };
        $('[data-disc]', root).onclick = function () { discardKept([k], function () { if (keptUrls[k.media.id]) { URL.revokeObjectURL(keptUrls[k.media.id]); delete keptUrls[k.media.id]; } loadKept(); }); };
      });
    }
    loadKept().then(function () {
      if (!S.trayAssign) return;
      var ids = S.trayAssign; S.trayAssign = null;
      return DRAFT.tray(inst).then(function (l) { var c = l.filter(function (x) { return ids.indexOf(x.media.id) >= 0; }); if (c.length && form.isConnected) return assignToForm(c); });
    });
    // 1.0.14: the typed form, kept on this phone. Every named control except the file inputs, as [name, value] pairs
    // (ticked boxes and chosen radios only), with the list of names so unticked boxes come back unticked.
    function snapForm() {
      var pairs = [], names = {};
      Array.prototype.forEach.call(form.elements, function (el) {
        if (!el.name || el.type === 'file') return;
        names[el.name] = 1;
        if ((el.type === 'radio' || el.type === 'checkbox') && !el.checked) return;
        pairs.push([el.name, el.value]);
      });
      return { pairs: pairs, names: Object.keys(names) };
    }
    function fillForm(data) {
      var by = {}; (data.pairs || []).forEach(function (p) { (by[p[0]] = by[p[0]] || []).push(p[1]); });
      var t = (by.type || [])[0], tr = t && $$('input[name=type]', form).find(function (i) { return i.value === t; });
      if (tr) { tr.checked = true; drawFindings(); } // the application first: it draws its findings and pathways
      Array.prototype.forEach.call(form.elements, function (el) {
        if (!el.name || el.type === 'file' || el.name === 'type' || (data.names || []).indexOf(el.name) < 0) return;
        var v = by[el.name] || [];
        if (el.type === 'radio' || el.type === 'checkbox') el.checked = v.indexOf(el.value) >= 0; else el.value = v.length ? v[0] : '';
      });
    }
    function keepForm(now) {
      clearTimeout(keepForm.t);
      var put2 = function () { if (!form.isConnected || !form.dataset.dirty) return; DRAFT.saveForm({ id: inst, formKey: formKey, entryId: newId, base: baseStamp, type: scanType(), data: snapForm(), removed: removed.slice(), patient: patientLink, created: fdCreated }); };
      if (now) put2(); else keepForm.t = setTimeout(put2, 600);
    }
    // Unfinished forms for this scan (an edit) or for a new scan, other than this one. A new scan's form whose scan
    // has since been saved is removed: the saved scan holds everything it had.
    function formDrafts() {
      return DRAFT.forms().then(function (l) {
        var mine = [];
        l.forEach(function (d) {
          if (d.id === inst) return;
          if (d.formKey === 'new' && S.entries.some(function (x) { return x.id === d.entryId; })) { DRAFT.dropFormDraft(d.id); return; }
          if (editing ? d.entryId === editing.id : d.formKey === 'new') mine.push(d);
        });
        return mine;
      });
    }
    // Offered, never applied by itself. An edit is offered to continue only if the scan is still the version it began
    // from; otherwise what was typed can be read and copied, and is kept until discarded.
    function drawFormDrafts() {
      var box = $('[data-formdraft]', form); if (!box) return Promise.resolve();
      return formDrafts().then(function (l) {
        if (!form.isConnected) return;
        if (!l.length) { box.innerHTML = ''; return; }
        var d = l[0], more = l.length - 1, fresh = !editing || d.base === baseStamp;
        var msg = !editing ? T('An unfinished scan was kept on this phone: {what}.', { what: formDraftWords(d) })
          : fresh ? T('Unfinished changes to this scan were kept on this phone ({when}).', { when: when(d.updated) })
            : T('Unfinished changes from {when} were kept, but this scan has changed since, so they were not applied.', { when: when(d.updated) });
        box.innerHTML = '<div class="kept-note" role="status"><p>' + esc(msg) + (more ? ' ' + esc(N(more, '{n} more is kept.', '{n} more are kept.')) : '') + '</p><div class="btns">' +
          (fresh ? '<button type="button" class="btn teal sm" data-fdgo>' + esc(editing ? T('Continue the changes') : T('Continue it')) + '</button>' : '<button type="button" class="btn teal sm" data-fdsee>' + esc(T('See what was typed')) + '</button>') +
          '<button type="button" class="btn ghost sm" data-fddrop>' + esc(T('Discard')) + '</button></div></div>';
        if (fresh) $('[data-fdgo]', box).onclick = function () { continueDraft(d); };
        else $('[data-fdsee]', box).onclick = function () { draftTextSheet(d, T('This scan has changed since these changes were typed, so they cannot be applied safely. Copy anything you still need into the scan.'), drawFormDrafts); };
        $('[data-fddrop]', box).onclick = function () {
          sheet('<h2>' + esc(editing ? T('Discard the unfinished changes?') : T('Discard the unfinished scan?')) + '</h2><p class="muted">' + esc(T('What was typed will be deleted from this phone.')) + '</p><div class="btns"><button class="btn block" data-close>' + esc(T('Keep it')) + '</button><button class="btn ghost block" style="color:var(--red)" data-gone>' + esc(T('Discard')) + '</button></div>', function (root) {
            $('[data-gone]', root).onclick = function () { closeSheet(); DRAFT.dropFormDraft(d.id).then(drawFormDrafts); };
          });
        };
      });
    }
    // Continuing into a form already typed in: what was typed here is kept as another unfinished scan first.
    function continueDraft(d) {
      if (!form.dataset.dirty) return applyDraft(d);
      sheet('<h2>' + esc(T('Switch to the unfinished scan?')) + '</h2><p class="muted">' + esc(T('What you have entered here stays kept on this phone as another unfinished scan.')) + '</p><div class="btns"><button class="btn teal block" data-sw>' + esc(T('Switch')) + '</button><button class="btn ghost block" data-close>' + esc(T('Stay here')) + '</button></div>', function (root) {
        $('[data-sw]', root).onclick = function () { closeSheet(); keepForm(true); delete form.dataset.dirty; S.resumeForm = d.id; render(); };
      });
    }
    // This form becomes the kept one: same record, same scan id, so saving it can only make one scan.
    function applyDraft(d) {
      var was = inst;
      inst = d.id; newId = d.entryId; fdCreated = d.created || Date.now(); patientLink = d.patient || ''; form.dataset.draft = inst;
      DRAFT.list().then(function (l) { return Promise.all(l.filter(function (x) { return x.media.inst === was; }).map(function (x) { return DRAFT.assign(x, formKey, inst, x.state.stage || 'later', x.media.fromTray); })); }).then(loadKept);
      if (editing) removed = (d.removed || []).filter(function (id) { return existing.some(function (x) { return x.id === id; }); });
      fillForm(d.data || {});
      form.dataset.dirty = '1'; drawGallery();
      var box = $('[data-formdraft]', form); if (box) box.innerHTML = '<div class="kept-note" role="status"><p>' + esc(T('Continued from {when}. Check it, then save.', { when: when(d.updated) })) + '</p></div>';
    }
    if (S.resumeForm) {
      var rf = S.resumeForm; S.resumeForm = null;
      formDrafts().then(function (l) { var d = l.find(function (x) { return x.id === rf; }); if (d && form.isConnected && (!editing || d.base === baseStamp)) applyDraft(d); else drawFormDrafts(); });
    } else drawFormDrafts();
    // From Home: open the kept photo or clip straight away.
    if (S.resumeDraft) { var rid = S.resumeDraft; S.resumeDraft = null; DRAFT.list(formKey).then(function (l) { var k = l.find(function (x) { return x.media.id === rid && x.media.file; }); if (k && form.isConnected) openNew(k.media.file, k.media.kind === 'clip', k.media.captured, k); }); }
    $('#cam').addEventListener('change', function () { onFiles(this); });
    $('#pick').addEventListener('change', function () { onFiles(this); });
    $('#vcam').addEventListener('change', function () { onFiles(this, true); });
    $('#vpick').addEventListener('change', function () { onFiles(this, true); });
    // Save
    var saving = false, keptAsked = false;
    form.addEventListener('submit', function (ev) {
      ev.preventDefault();
      if (saving) return; // a second tap while the first save is still running
      // 1.0.14: a photo or clip kept for later is not part of the scan: say so before saving without it.
      // 1.0.16: plainly: they will not be saved in this scan. Finish them now, save and keep them for later (back in the
      // recovery tray, not in any scan), or go back.
      if (kept.length && !keptAsked) {
        sheet('<h2>' + esc(T('Not finished: {what}', { what: draftWords(kept) })) + '</h2><p class="muted">' + esc(T('Unfinished photos and clips are not part of the scan. If you save now, they will not be saved in this scan.')) + '</p><div class="btns"><button class="btn teal block" data-finish>' + esc(T('Finish them now')) + '</button><button class="btn ghost block" data-anyway>' + esc(T('Save, and keep them for later')) + '</button><button class="btn ghost block" data-close>' + esc(T('Go back')) + '</button></div>', function (root) {
          $('[data-finish]', root).onclick = function () { closeSheet(); var k = kept[0]; openNew(k.media.file, k.media.kind === 'clip', k.media.captured, k); };
          $('[data-anyway]', root).onclick = function () { closeSheet(); keptAsked = true; form.requestSubmit ? form.requestSubmit() : form.dispatchEvent(new Event('submit', { cancelable: true })); };
        });
        return;
      }
      keptAsked = false;
      var unfinished = kept.slice(); // not saved in this scan: back to the recovery tray once it is saved
      var err = $('.err', form); err.hidden = true;
      var d = formData(form);
      var out = editing ? Object.assign({}, strip(editing)) : { id: newId, createdAt: Date.now() };
      ['type', 'date', 'setting', 'age', 'sex', 'indication', 'overall', 'quality', 'interpretation', 'confirmation', 'concordant', 'impact', 'supervision', 'supervisor', 'reflection'].forEach(function (k) { out[k] = (d[k] || '').trim ? (d[k] || '').trim() : d[k]; });
      out.findings = readFindings();
      out.noSignoff = !!$('input[name=noSignoff]', form).checked; if (!out.noSignoff) delete out.noSignoff;
      if (patientLink) out.patient = patientLink;
      var mods = modulesForType(out.type).map(function (m) { return m.id; });
      var ticked = $$('input[name=count]:checked', form).map(function (i) { return i.value; });
      out.exclude = mods.filter(function (m) { return ticked.indexOf(m) < 0; });
      // Required fields (unchanged from 1.0.9: application, a date not in the future, supervision): each one missing is
      // marked where it is, and the first is brought into view and focused for screen readers. Nothing is cleared.
      var missing = [['type', T('Choose which scan you did.')], ['date', out.date > today() ? T('The date cannot be in the future.') : T('Enter the date of the scan.')], ['supervision', T('Choose the level of supervision.')]].filter(function (x) { return !fieldOk(form, x[0]); });
      $$('.field.invalid', form).forEach(function (fl) { markField(fl, ''); });
      if (missing.length) {
        missing.forEach(function (x) { markField($('[data-req="' + x[0] + '"]', form), x[1]); });
        var first = $('[data-req="' + missing[0][0] + '"]', form);
        scrollToField(first.closest('section.fs') || first, true); // 1.0.24: the top of the question, its title in view
        first.focus({ preventScroll: true });
        NAT.haptic('warning');
        return;
      }
      // The server refuses an entry over 20,000 characters, so say so here rather than keep one that cannot sync.
      if (JSON.stringify(strip(out)).length > 19000) { err.textContent = T('This scan has too much text to sync. Shorten the reflection or other notes.'); err.hidden = false; return; }
      var psNow = editing ? null : pickedSup();
      if (!editing && afterAct === 'send' && psNow && psNow.link && count() > 0 && !$('#senddecl', form).checked) {
        markField($('#senddeclf', form), T('Tick the declaration about your images to send them, or choose Save, sign later.'));
        scrollToField($('#senddeclf', form), true); $('#senddecl', form).focus({ preventScroll: true }); NAT.haptic('warning');
        return;
      }
      var hits = guard(out);
      var finish = function () {
        var btn = $('button[type=submit]', form);
        saving = true; busy(btn, true, T('Saving…'));
        var keepImgs = existing.filter(function (x) { return removed.indexOf(x.id) < 0; }), savedIds = draftImages.map(function (x) { return x.id; });
        out.images = keepImgs.concat(draftImages.map(function (x) { var o = { id: x.id, w: x.w, h: x.h, declared: true }; if (x.kind === 'clip') { o.kind = 'clip'; o.dur = x.dur; } return o; }));
        out._dirty = true; out._editedAt = Date.now(); if (!editing) out._new = true; // _editedAt: this phone's clock, for conflicts
        out.updatedAt = editing ? editing.updatedAt : 0;
        if (draftImages.length && navigator.storage && navigator.storage.persist) navigator.storage.persist();
        fingerprints(out.images, draftImages, editing && editing.media).then(function (media) {
          if (media.length) out.media = media; else delete out.media;
          var jobs = draftImages.map(function (x) { var rec = { id: x.id, entryId: out.id, blob: x.blob, thumb: x.thumb, w: x.w, h: x.h, kind: x.kind || 'image', dur: x.dur, sha256: x.sha256, edits: x.edits, created: Date.now() }; if (x.base) rec.base = x.base; if (x.annot) rec.annot = x.annot; if (x.prov) rec.prov = x.prov; return put('images', rec); })
            .concat(removed.map(function (id) { return del('images', id); }));
          jobs.push(mbForget(savedIds));
          return Promise.all(jobs);
        }).then(function () { return saveLocal(out); }).then(function () {
          // Saved on this device. Nothing after this point may report the save as failed (a second Save would then
          // make a duplicate), so the screen change runs on its own.
          delete form.dataset.dirty; draftImages = [];
          // 1.0.16: exactly the prepared copies now saved in the scan go (by id, from any run of the app, so none is
          // offered again as a duplicate); unfinished ones go back to the recovery tray, kept and not in this scan.
          savedIds.forEach(function (id) { DRAFT.drop(id); });
          unfinished.forEach(function (x) { DRAFT.release(x); });
          clearTimeout(keepForm.t); DRAFT.dropFormDraft(inst); // the typed form is the saved scan now
          try { setKv('lastSetting', out.setting); NAT.haptic('success'); } catch (e) { /* not essential */ }
          setTimeout(function () {
            // A new scan goes back Home; an edit goes back to the scan. A short note says what actually happened,
            // and changes to "synced" only once the server has acknowledged this scan.
            var note = savedNote(out.id, !editing), act = editing ? '' : afterAct, ps = pickedSup(), nScans = live().length;
            go(editing ? 'entry/' + out.id : '');
            sync().then(function () { note.update(); runAfter(out.id, act, ps); if (!editing && RATE && RATE.scanMilestone(nScans)) rateMoment('scan'); }, function () { runAfter(out.id, act, ps); });
          }, 0);
        }, function (ex) {
          // Not saved: stay on the form with everything as entered.
          saving = false; busy(btn, false); rateTrouble();
          err.textContent = T('Could not save on this device: {why}', { why: (ex && ex.message) || ex }); err.hidden = false;
          scrollToField(err, true);
        });
      };
      if (hits.length) {
        sheet('<h2>' + esc(T('Check for identifiers')) + '</h2><p>' + esc(T('Your text looks like it includes {what}. Your logbook must never hold patient-identifiable information.', { what: hits.join(', ') })) + '</p><div class="btns"><button class="btn block" data-close>' + esc(T('Go back and edit')) + '</button><button class="btn ghost block" data-ok>' + esc(T('It is not an identifier, save')) + '</button></div>', function (root) { $('[data-ok]', root).onclick = function () { closeSheet(); finish(); }; });
        return;
      }
      finish();
    });
  }
  // A SHA-256 of each image and clip, computed on this phone when the scan is saved. Only the fingerprints sync, so a
  // sign-off covers the media the supervisor saw: changing an image after sign-off voids a newer sign-off. It detects
  // accidental or casual changes, not a determined learner who controls the phone.
  function blobSha(b) {
    if (!(b && window.crypto && crypto.subtle)) return Promise.resolve(null);
    return b.arrayBuffer().then(function (buf) { return crypto.subtle.digest('SHA-256', buf); })
      .then(function (h) { return Array.prototype.map.call(new Uint8Array(h), function (x) { return ('0' + x.toString(16)).slice(-2); }).join(''); })
      .catch(function () { return null; });
  }
  function fingerprints(images, drafts, prev) {
    return Promise.all((images || []).map(function (im) {
      var d = (drafts || []).find(function (x) { return x.id === im.id; });
      if (d) return blobSha(d.blob).then(function (h) { d.sha256 = h; return h; });
      return getOne('images', im.id).then(function (rec) {
        if (rec && rec.sha256) return rec.sha256;
        if (rec) return blobSha(rec.blob).then(function (h) { if (h) { rec.sha256 = h; put('images', rec); } return h; });
        var old = (prev || []).find(function (m) { return m.id === im.id; }); // on another device: keep its fingerprint
        return old ? old.sha256 : null;
      });
    })).then(function (hs) {
      return (images || []).map(function (im, i) { return hs[i] ? { id: im.id, sha256: hs[i], kind: im.kind === 'clip' ? 'clip' : 'image' } : null; }).filter(Boolean);
    });
  }
  // ---------- Media editor (1.0.12): Annotate | Adjust | Redact, for photos and clips ----------
  // The model, drawing and geometry live in editor.js (window.WLEditor), shared by both editors and tested in Node.
  // Every change is held as state (crop, orientation, redactions, annotations) and drawn by one function into the
  // preview, the saved photo and every recorded clip frame, so what is saved is what was shown. Redaction is a solid
  // black or grey fill in the pixels, placed in source coordinates so it stays on the identifier through any crop,
  // turn or flip; a label, crop or turn is never taken to have removed an identifier, and the declaration stays
  // mandatory. Annotations are drawn over the redacted picture and kept as data, so a photo's annotations can be
  // changed later from a copy that is already redacted: no unredacted original is ever stored. The original file
  // stays where it was on the phone. Nothing measures anything: there are no calibrated distance or area tools.
  var EDT = window.WLEditor;
  var ET = {
    crop: ic('<path d="M6 2v14a2 2 0 0 0 2 2h14"/><path d="M18 22V8a2 2 0 0 0-2-2H2"/>', 20),
    redact: ic('<rect x="3" y="5" width="18" height="14" rx="2"/><rect x="6" y="8" width="8" height="4" fill="currentColor" stroke="none"/>', 20),
    annotate: ic('<path d="M4 20h4L18.5 9.5a2.1 2.1 0 0 0-3-3L5 17v3z"/><path d="M14 8l3 3"/>', 20),
    trim: ic('<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h18" stroke-dasharray="2 2"/><path d="M12 13v5M9.5 15.5 12 13l2.5 2.5"/>', 20),
    rotate: ic('<path d="M20 11a8 8 0 1 0-2.3 5.7"/><path d="M20 4v7h-7"/>', 20),
    fliph: ic('<path d="M12 3v18" stroke-dasharray="2 2"/><path d="M9 7 3 17h6zM15 7l6 10h-6z"/>', 20),
    flipv: ic('<path d="M3 12h18" stroke-dasharray="2 2"/><path d="M7 9 17 3v6zM7 15l10 6v-6z"/>', 20),
    text: ic('<path d="M5 6V4h14v2M12 4v16M9 20h6"/>', 20),
    label: ic('<path d="M3 12V5a2 2 0 0 1 2-2h7l9 9-9 9-9-9z"/><circle cx="7.5" cy="7.5" r="1.5"/>', 20),
    arrow: ic('<path d="M5 19 19 5M10 5h9v9"/>', 20),
    dot: '<svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="5" fill="currentColor"/></svg>',
    circle: ic('<circle cx="12" cy="12" r="8"/>', 20),
    box: ic('<rect x="4" y="6" width="16" height="12" rx="1"/>', 20),
    picto: ic('<circle cx="12" cy="5" r="2"/><path d="M8 10h8l-1 5h-2l-1 6-1-6H9z"/>', 20),
    play: '<svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.5v13l11-6.5z" fill="currentColor"/></svg>',
    pause: '<svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 5h3.5v14H7zM13.5 5H17v14h-3.5z" fill="currentColor"/></svg>',
    zin: ic('<circle cx="10.5" cy="10.5" r="6.5"/><path d="M15.5 15.5 21 21M10.5 7.5v6M7.5 10.5h6"/>', 18),
    zout: ic('<circle cx="10.5" cy="10.5" r="6.5"/><path d="M15.5 15.5 21 21M7.5 10.5h6"/>', 18)
  };
  var orientAfter = EDT.orientAfter;
  function orientWords(o) {
    if (!o.m) return ['', 'Rotated 90° clockwise', 'Rotated 180°', 'Rotated 90° anticlockwise'][o.r] ? T(['', 'Rotated 90° clockwise', 'Rotated 180°', 'Rotated 90° anticlockwise'][o.r]) : '';
    return T(['Flipped horizontally', 'Flipped horizontally, then rotated 90° clockwise', 'Flipped vertically', 'Flipped horizontally, then rotated 90° anticlockwise'][o.r]);
  }
  // 1.0.14: the default annotation colour is kept on this phone (Set as default colour); the three colours used last
  // are offered again in the colour picker. Mode, text background and redaction fill are remembered while the app is open.
  function edPref(k, d) { try { var v = localStorage.getItem(k); return v == null ? d : v; } catch (e) { return d; } }
  function edPrefSet(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* storage blocked: kept for this session only */ } }
  var EDP = { mode: 'adjust', color: EDT.hexOf(edPref('wl-ann-colour', '')) || EDT.COLOURS.yellow, bg: 'outline', bgc: null, redact: 'black' };
  function recentColours() { try { return (JSON.parse(edPref('wl-ann-recent', '[]')) || []).map(EDT.hexOf).filter(Boolean).slice(0, 3); } catch (e) { return []; } }
  function useColour(hex) { var r = recentColours().filter(function (c) { return c !== hex; }); r.unshift(hex); edPrefSet('wl-ann-recent', JSON.stringify(r.slice(0, 3))); }
  var curEditor = null; // the open photo or clip editor, for the Android back button and app pauses
  // 1.0.14: is the on-screen keyboard showing? Android shrinks the app's viewport when it opens (measured on a real
  // WebView: 796 to 508 px). Android itself closes the keyboard on the first Back, and the field stays focused after,
  // so a focused field alone does not mean the keyboard is up: Back only closes a keyboard that is really there.
  var vpBase = { w: 0, h: 0 };
  function vpNow() { var v = window.visualViewport; return { w: window.innerWidth, h: v ? v.height : window.innerHeight }; }
  function trackVp() { var n = vpNow(); if (Math.abs(n.w - vpBase.w) > 1) vpBase = n; else if (n.h > vpBase.h) vpBase.h = n.h; }
  window.addEventListener('resize', trackVp); if (window.visualViewport) window.visualViewport.addEventListener('resize', trackVp); trackVp();
  function isTextField(el) { return !!el && (el.tagName === 'TEXTAREA' || el.isContentEditable || (el.tagName === 'INPUT' && /^(text|search|email|url|tel|number|password|date)$/.test(el.type))); }
  function keyboardUp() { var n = vpNow(); return isTextField(document.activeElement) && Math.abs(n.w - vpBase.w) <= 1 && vpBase.h - n.h > 120; }
  // cfg: kind ('image' | 'clip'), title, declText, saveLabel, media (clip controls), type (scan type), w and h (source
  // size), state (initial crop, orient, redact, ann), source() (what to draw), time() (clip seconds into the kept
  // selection, or null), locked() (true while a clip is being prepared), onState(), save(state, el), close(value).
  function mediaEditor(cfg) {
    $$('.toast').forEach(function (t) { t.remove(); }); // nothing may sit over the declaration or the tools
    var st = JSON.parse(JSON.stringify(cfg.start || cfg.state)), st0 = JSON.stringify(cfg.state), undo = [], redo = [], sel = -1, tool = '', pending = null;
    var clip = cfg.kind === 'clip';
    var tb = function (k, label, full, attrs) { return '<button type="button" class="tool et" ' + attrs + ' aria-label="' + esc(full || label) + '">' + ET[k] + '<span>' + esc(label) + '</span></button>'; };
    // 1.0.17: Size and Rotation together, one compact group. Side by side when the group is wide enough for both
    // (CSS, by its own width and text size), stacked otherwise; Rotation only for what can turn.
    var ctlsHtml = '<div class="ed-ctls" data-ctls role="group" aria-label="' + esc(T('Annotation controls')) + '"><span class="ed-ctlem" aria-hidden="true">M</span><div class="ed-ctlgrid">' +
      '<div class="ed-size ed-ctl"><div class="ed-szhead"><label for="edsz">' + esc(T('Size')) + '</label><span class="ed-szfor" id="edszfor" data-szfor></span></div>' +
      '<div class="ed-szrow"><span class="sz-end" aria-hidden="true">' + esc(T('Smaller')) + '</span><span class="ed-sztrack"><input type="range" id="edsz" data-szr min="' + EDT.POS.min + '" max="' + EDT.POS.max + '" step="1" value="0" aria-describedby="edszfor"></span><span class="sz-end" aria-hidden="true">' + esc(T('Larger')) + '</span></div></div>' +
      '<div class="ed-rot ed-ctl" data-rotctl><div class="ed-szhead"><label for="edrot">' + esc(T('Rotation')) + '</label><span class="ed-szfor ed-rotval" id="edrotval" data-rotval aria-hidden="true"></span></div>' +
      '<div class="ed-szrow"><span class="sz-end" aria-hidden="true">' + esc(T('Left')) + '</span><span class="ed-sztrack"><input type="range" id="edrot" data-rotr min="' + EDT.ROT.min + '" max="' + EDT.ROT.max + '" step="1" value="0"></span><span class="sz-end" aria-hidden="true">' + esc(T('Right')) + '</span></div></div>' +
      '</div></div>';
    var el = document.createElement('div'); el.className = 'editor' + (clip ? ' clip' : ''); el.setAttribute('role', 'dialog'); el.setAttribute('aria-modal', 'true'); el.setAttribute('aria-label', cfg.title);
    el.innerHTML = '<div class="bar-top"><button type="button" class="tool" data-a="cancel">' + esc(T('Cancel')) + '</button><b class="ed-title">' + esc(cfg.title) + '</b><button type="button" class="tool" data-a="undo" disabled>' + esc(T('Undo')) + '</button><button type="button" class="tool" data-a="redo" disabled>' + esc(T('Redo')) + '</button></div>' +
      '<div class="stage"><canvas tabindex="0" aria-label="' + esc(T('Picture being edited')) + '"></canvas><div class="sel" hidden></div><div class="ann-sel" hidden><span class="h" data-h="a"></span><span class="h" data-h="b"></span></div>' +
        '<div class="ed-zoom" role="group" aria-label="' + esc(T('Zoom')) + '"><button type="button" data-z="out" aria-label="' + esc(T('Zoom out')) + '">' + ET.zout + '</button><button type="button" class="ed-zval" data-z="fit"></button><button type="button" data-z="in" aria-label="' + esc(T('Zoom in')) + '">' + ET.zin + '</button></div></div>' +
      (cfg.media || '') +
      '<div class="ed-ctlslot" data-ctlslot></div>' +
      '<div class="bar-bot">' +
      '<div class="ed-modes" role="tablist" aria-label="' + esc(T('Editing mode')) + '">' +
        '<button type="button" role="tab" class="ed-mode" data-tab="annotate" aria-selected="false">' + ET.annotate + '<span>' + esc(T('Annotate')) + '</span></button>' +
        '<button type="button" role="tab" class="ed-mode" data-tab="adjust" data-m="crop" aria-selected="false" aria-label="' + esc(T('Adjust: crop, trim, rotate and flip')) + '">' + ET.crop + '<span>' + esc(T('Adjust')) + '</span></button>' +
        '<button type="button" role="tab" class="ed-mode" data-tab="redact" data-m="cover" aria-selected="false" aria-label="' + esc(T('Redact: cover patient identifiers')) + '">' + ET.redact + '<span>' + esc(T('Redact')) + '</span></button></div>' +
      '<p class="tip" data-tip aria-live="polite"></p>' +
      '<div class="ed-panel" data-panel="adjust" hidden><div class="ed-tools" role="toolbar" aria-label="' + esc(T('Adjust tools')) + '">' + tb('trim', T('Trim top'), T('Trim the top strip'), 'data-a="trim"') + tb('rotate', T('Rotate'), T('Rotate 90° clockwise'), 'data-a="rotate"') + tb('fliph', T('Flip H'), T('Flip horizontally'), 'data-a="fliph"') + tb('flipv', T('Flip V'), T('Flip vertically'), 'data-a="flipv"') + '</div>' +
        '<div class="ed-row"><p class="ed-applied" data-applied aria-live="polite"></p><button type="button" class="tool" data-a="reset" hidden>' + esc(T('Reset')) + '</button><button type="button" class="tool apply" data-a="apply" hidden>' + esc(T('Apply crop')) + '</button></div></div>' +
      '<div class="ed-panel" data-panel="redact" hidden><div class="ed-row"><span class="ed-lab">' + esc(T('Fill')) + '</span><div class="ed-seg" role="radiogroup" aria-label="' + esc(T('Redaction colour')) + '"><button type="button" role="radio" data-rc="black">' + esc(T('Black')) + '</button><button type="button" role="radio" data-rc="grey">' + esc(T('Grey')) + '</button></div><p class="ed-applied" data-rcount aria-live="polite"></p></div>' +
        '<p class="ed-note2">' + esc(T('Redaction is solid and is saved in the picture itself. Blurring is not offered, because it can leave identifiers readable.')) + '</p></div>' +
      '<div class="ed-panel" data-panel="annotate" hidden><div class="ed-tools ann-tools" role="toolbar" aria-label="' + esc(T('Annotation tools')) + '">' + tb('text', T('Text'), T('Add your own text'), 'data-at="text"') + tb('label', T('Label'), T('Add a clinical label'), 'data-at="label"') + tb('arrow', T('Arrow'), T('Draw an arrow'), 'data-at="arrow"') + tb('dot', T('Dot'), T('Place a pointer dot'), 'data-at="dot"') + tb('circle', T('Circle'), T('Draw a circle'), 'data-at="circle"') + tb('box', T('Box'), T('Draw a box'), 'data-at="rect"') + tb('picto', T('Pictogram'), T('Add a pictogram'), 'data-at="picto"') + '</div>' +
        '<div class="ed-row ed-opts"><div class="ed-colour"><button type="button" class="ed-colpick" data-colpick aria-haspopup="dialog" aria-label="' + esc(T('Choose a colour')) + '"></button><span class="ed-colnow" data-colnow role="img"></span></div>' +
          '</div><div class="ed-ctlhome" data-ctlhome>' + ctlsHtml + '</div>' +
        '<div class="ed-selbar" hidden><p class="ed-applied" data-selname aria-live="polite"></p><div class="ed-selacts"><button type="button" class="tool" data-sa="edit">' + esc(T('Edit text')) + '</button><button type="button" class="tool" data-sa="bg">' + esc(T('Background')) + '</button><button type="button" class="tool" data-sa="flip">' + esc(T('Mirror')) + '</button><button type="button" class="tool" data-sa="del">' + esc(T('Delete')) + '</button><button type="button" class="tool apply" data-sa="done">' + esc(T('Done')) + '</button></div>' +
        (clip ? '<div class="ed-seg ed-when" role="radiogroup" aria-label="' + esc(T('When it shows')) + '"><button type="button" role="radio" data-when="all">' + esc(T('Whole clip')) + '</button><button type="button" role="radio" data-when="from">' + esc(T('From here')) + '</button><button type="button" role="radio" data-when="until">' + esc(T('Until here')) + '</button></div><p class="ed-note2" data-whentext></p>' : '') + '</div>' +
        '<div class="ann-list" data-annlist></div></div>' +
      '<p class="ed-err" data-err role="alert" hidden></p>' +
      '<label class="check ed-decl"><input type="checkbox" data-decl><span>' + esc(cfg.declText) + '</span></label>' +
      '<button type="button" class="btn teal block" data-a="save" disabled>' + esc(cfg.saveLabel) + '</button>' +
      '<p class="ed-note">' + esc(T('Your original stays where it is on your phone. Wavelength keeps only this edited copy.')) + '</p></div>' +
      '<div class="ed-pop" hidden role="dialog" aria-modal="true"></div>' +
      '<div class="ed-confirm" hidden role="alertdialog" aria-modal="true" aria-labelledby="edcft" aria-describedby="edcfb"></div>';
    document.body.appendChild(el);
    var cv = $('canvas', el), stage = $('.stage', el), box = $('.sel', el), asel = $('.ann-sel', el), pop = $('.ed-pop', el);
    var undoBtn = $('[data-a=undo]', el), redoBtn = $('[data-a=redo]', el), resetBtn = $('[data-a=reset]', el), applyBtn = $('[data-a=apply]', el), save = $('[data-a=save]', el), decl = $('[data-decl]', el);
    var mctx = document.createElement('canvas').getContext('2d'); // for measuring text
    var snap = function () { return JSON.stringify(st); };
    var change = function () { undo.push(snap()); if (undo.length > 60) undo.shift(); redo = []; };
    var size = function () { return EDT.outSize(st.crop, st.orient, 1); };
    var paint = function () { var w0 = cv.width, h0 = cv.height; cfg.paint(cv, st); if (cv.width !== w0 || cv.height !== h0) fitView(); drawSel(); };
    // While a finger drags, the picture is redrawn at most once a frame (a full 2048 px repaint per pointer event is wasted).
    var paintRaf = 0;
    var paintSoon = function () { if (paintRaf) return; paintRaf = requestAnimationFrame(function () { paintRaf = 0; paint(); }); };
    var tip = function (s) { $('[data-tip]', el).textContent = s; };
    // ---- state helpers ----
    var setFrame = function (crop, orient) {
      var r = EDT.mapAnnotations(st.ann, { crop: st.crop, orient: st.orient }, { crop: crop, orient: orient });
      st.crop = crop; st.orient = orient; st.ann = r.ann; sel = -1;
      if (r.dropped) toastIn(T('{n} annotations were outside the new crop and were removed. Undo brings them back.', { n: r.dropped }));
    };
    var toastIn = function (msg) { var t = document.createElement('div'); t.className = 'toast'; t.setAttribute('role', 'status'); t.textContent = msg; el.appendChild(t); setTimeout(function () { t.remove(); }, 3600); };
    var state = function () {
      $('[data-applied]', el).textContent = orientWords(EDT.composeOrient(cfg.prior, st.orient));
      undoBtn.disabled = !undo.length; redoBtn.disabled = !redo.length; resetBtn.hidden = snap() === st0;
      var nr = st.redact.length;
      $('[data-rcount]', el).textContent = nr ? T('{n} areas redacted', { n: nr }) : '';
      $$('[data-rc]', el).forEach(function (b) { b.setAttribute('aria-checked', String(b.dataset.rc === EDP.redact)); });
      var cnow = (st.ann[sel] && EDT.hexOf(st.ann[sel].color)) || EDP.color, cn = $('[data-colnow]', el);
      cn.style.setProperty('--c', cnow); cn.setAttribute('aria-label', T('Colour in use: {c}', { c: cnow }));
      showSize(); showRot();
      $$('[data-at]', el).forEach(function (b) { b.setAttribute('aria-pressed', String(b.dataset.at === tool)); });
      var a = st.ann[sel], sb = $('.ed-selbar', el);
      sb.hidden = !a;
      if (a) {
        $('[data-selname]', el).textContent = T('Selected: {what}', { what: EDT.describe(a, T) });
        $('[data-sa=edit]', el).hidden = a.type !== 'text'; $('[data-sa=bg]', el).hidden = a.type !== 'text';
        $('[data-sa=flip]', el).hidden = a.type !== 'picto';
        if (clip) {
          var w = a.t0 == null && a.t1 == null ? 'all' : a.t0 != null && a.t1 == null ? 'from' : a.t1 != null && a.t0 == null ? 'until' : 'range';
          $$('[data-when]', el).forEach(function (b) { b.setAttribute('aria-checked', String(b.dataset.when === w)); });
          $('[data-whentext]', el).textContent = a.t0 == null && a.t1 == null ? T('Shows for the whole clip.') : a.t1 == null ? T('Shows from {a} s to the end of the kept clip.', { a: (a.t0 || 0).toFixed(1) }) : T('Shows from {a} s to {b} s of the kept clip.', { a: (a.t0 || 0).toFixed(1), b: a.t1.toFixed(1) });
        }
      }
      $('[data-annlist]', el).innerHTML = st.ann.length ? '<span class="ed-lab">' + esc(T('On the picture')) + '</span>' + st.ann.map(function (x, i) { return '<button type="button" class="chipb" data-pick="' + i + '" aria-pressed="' + (i === sel) + '">' + esc(EDT.describe(x, T)) + '</button>'; }).join('') : '';
      if (cfg.onState) cfg.onState(st);
      keepSoon();
    };
    // 1.0.14: the work so far is kept on this phone as it changes (crop, redactions, annotations, a clip's selection),
    // so an interruption that closes Wavelength does not lose it. Only for new photos and clips (cfg.keep).
    var keepT = 0;
    function keepNow() { clearTimeout(keepT); keepT = 0; if (cfg.keep) cfg.keep(JSON.parse(snap())); }
    function keepSoon() { if (!cfg.keep) return; clearTimeout(keepT); keepT = setTimeout(keepNow, 600); }
    var redraw = function () { paint(); state(); };
    // ---- modes ----
    var TIPS = { adjust: T('Drag to choose the area to keep, then tap Apply crop. Most machines show patient details along the top: Trim top removes that strip.'), redact: clip ? T('Drag over any name, number, date or label. The redaction stays on every frame.') : T('Drag over any name, number, date or label to cover it.'), annotate: T('Choose a tool, then tap or drag on the picture. Tap an annotation to move, change or delete it.') };
    var setMode = function (m) {
      EDP.mode = m; tool = ''; sel = -1; pending = null; box.hidden = true; applyBtn.hidden = true; el.dataset.mode = m;
      $$('[data-tab]', el).forEach(function (b) { b.setAttribute('aria-selected', String(b.dataset.tab === m)); b.setAttribute('aria-pressed', String(b.dataset.tab === m)); });
      $$('[data-panel]', el).forEach(function (p) { p.hidden = p.dataset.panel !== m; });
      tip(TIPS[m]); redraw();
    };
    // ---- pointer: crop and redaction boxes, drawing and moving annotations ----
    var at = function (ev) { var r = cv.getBoundingClientRect(); return { x: Math.max(0, Math.min(cv.width, (ev.clientX - r.left) * cv.width / r.width)), y: Math.max(0, Math.min(cv.height, (ev.clientY - r.top) * cv.height / r.height)) }; };
    var showBox = function (s) {
      if (!s) { box.hidden = true; return; }
      var r = cv.getBoundingClientRect(), sr = stage.getBoundingClientRect(), k = r.width / cv.width;
      box.hidden = false; box.className = 'sel' + (EDP.mode === 'redact' ? ' box' + (EDP.redact === 'grey' ? ' grey' : '') : '');
      box.style.left = (r.left - sr.left + s.x * k) + 'px'; box.style.top = (r.top - sr.top + s.y * k) + 'px'; box.style.width = s.w * k + 'px'; box.style.height = s.h * k + 'px';
    };
    var k0 = function () { return cv.width / size().w; }; // preview pixels per output pixel
    var drag = null, cropSel = null;
    cv.addEventListener('pointerdown', function (ev) {
      if (cfg.locked()) return;
      ev.preventDefault(); try { cv.setPointerCapture(ev.pointerId); } catch (e) { /* not capturable */ }
      var p = at(ev), W = cv.width, H = cv.height;
      if (EDP.mode === 'adjust' || EDP.mode === 'redact') { cropSel = null; drag = { kind: 'box', start: p, s: { x: p.x, y: p.y, w: 0, h: 0 } }; showBox(drag.s); applyBtn.hidden = true; return; }
      var t = cfg.time(), i = EDT.hit(mctx, st.ann, W, H, p.x, p.y, t);
      if (i >= 0 && (!tool || tool === 'text' || tool === 'label' || tool === 'picto')) { sel = i; drag = { kind: 'move', start: p, orig: JSON.stringify(st.ann[i]), before: snap() }; redraw(); return; }
      var nx = p.x / W, ny = p.y / H;
      if (tool === 'dot') { drag = { kind: 'dot', before: snap() }; st.ann.push(newAnn({ type: 'dot', x: nx, y: ny })); sel = st.ann.length - 1; redraw(); return; }
      if (tool === 'arrow' || tool === 'circle' || tool === 'rect') { drag = { kind: 'draw', start: p, before: snap() }; st.ann.push(newAnn(tool === 'arrow' ? { type: 'arrow', x: nx, y: ny, x2: nx, y2: ny } : { type: tool, x: nx, y: ny, w: 0, h: 0 })); sel = st.ann.length - 1; redraw(); return; }
      if (sel >= 0) { sel = -1; redraw(); }
    });
    cv.addEventListener('pointermove', function (ev) {
      if (!drag) return;
      var p = at(ev), W = cv.width, H = cv.height;
      if (drag.kind === 'box') { var s0 = drag.start; drag.s = { x: Math.min(s0.x, p.x), y: Math.min(s0.y, p.y), w: Math.abs(p.x - s0.x), h: Math.abs(p.y - s0.y) }; showBox(drag.s); if (EDP.mode === 'adjust') applyBtn.hidden = !(drag.s.w >= 20 && drag.s.h >= 20); return; }
      var a = st.ann[sel]; if (!a) return;
      var dx = (p.x - drag.start.x) / W, dy = (p.y - drag.start.y) / H, o = JSON.parse(drag.orig || '{}');
      if (drag.kind === 'move') {
        var cl = function (v) { return Math.max(0, Math.min(1, v)); };
        a.x = cl(o.x + dx); a.y = cl(o.y + dy);
        if (a.type === 'arrow') { a.x2 = cl(o.x2 + dx); a.y2 = cl(o.y2 + dy); }
        if (a.type === 'circle' || a.type === 'rect') { a.x = Math.max(0, Math.min(1 - a.w, o.x + dx)); a.y = Math.max(0, Math.min(1 - a.h, o.y + dy)); }
      } else if (drag.kind === 'draw') {
        if (a.type === 'arrow') { a.x2 = p.x / W; a.y2 = p.y / H; }
        else { var sx = drag.start.x / W, sy = drag.start.y / H; a.x = Math.min(sx, p.x / W); a.y = Math.min(sy, p.y / H); a.w = Math.abs(p.x / W - sx); a.h = Math.abs(p.y / H - sy); }
      }
      paintSoon();
    });
    var endDrag = function () {
      if (!drag) return;
      var d = drag; drag = null;
      if (d.kind === 'box') {
        var s = d.s;
        if (EDP.mode === 'redact' && s && s.w > 4 && s.h > 4) { change(); var k = k0(); st.redact.push(Object.assign(EDT.rectToSrc({ x: s.x / k, y: s.y / k, w: s.w / k, h: s.h / k }, st.crop, st.orient), { c: EDP.redact })); box.hidden = true; NAT.haptic(); redraw(); }
        else if (EDP.mode === 'redact') box.hidden = true;
        else { cropSel = s && s.w >= 20 && s.h >= 20 ? s : null; applyBtn.hidden = !cropSel; if (!cropSel) box.hidden = true; }
        return;
      }
      var a = st.ann[sel];
      if (d.kind === 'dot') { undo.push(d.before); if (undo.length > 60) undo.shift(); redo = []; }
      if (d.kind === 'draw') {
        var small = !a || (a.type === 'arrow' ? Math.hypot((a.x2 - a.x) * cv.width, (a.y2 - a.y) * cv.height) < 12 : a.w * cv.width < 10 || a.h * cv.height < 10);
        if (small) { st.ann.pop(); sel = -1; } else { undo.push(d.before); redo = []; }
      } else if (d.kind === 'move' && a && JSON.stringify(a) !== d.orig) { undo.push(d.before); redo = []; }
      redraw();
    };
    cv.addEventListener('pointerup', endDrag); cv.addEventListener('pointercancel', endDrag);
    // Handles on the selected annotation: resize (or move an arrow's ends).
    var drawSel = function () {
      var a = st.ann[sel];
      if (!a || EDP.mode !== 'annotate' || !EDT.annAt(a, cfg.time())) { asel.hidden = true; return; }
      var r = cv.getBoundingClientRect(), sr = stage.getBoundingClientRect(), k = r.width / cv.width, b = EDT.annBounds(mctx, a, cv.width, cv.height);
      asel.hidden = false;
      asel.style.left = (r.left - sr.left + b.x * k) + 'px'; asel.style.top = (r.top - sr.top + b.y * k) + 'px'; asel.style.width = b.w * k + 'px'; asel.style.height = b.h * k + 'px';
      var rr = EDT.rotOf(a); asel.style.transform = rr ? 'rotate(' + rr + 'deg)' : ''; // 1.0.17: turned with it, about its centre
      var ha = $('[data-h=a]', asel), hb = $('[data-h=b]', asel);
      if (a.type === 'arrow') {
        ha.hidden = false; hb.hidden = false;
        ha.style.left = (a.x * cv.width - b.x) * k + 'px'; ha.style.top = (a.y * cv.height - b.y) * k + 'px';
        hb.style.left = (a.x2 * cv.width - b.x) * k + 'px'; hb.style.top = (a.y2 * cv.height - b.y) * k + 'px';
      } else if (a.type === 'circle' || a.type === 'rect') { ha.hidden = true; hb.hidden = false; hb.style.left = b.w * k + 'px'; hb.style.top = b.h * k + 'px'; }
      else { ha.hidden = true; hb.hidden = true; } // text, labels, dots, pictograms: Annotation size, not a handle on the picture
    };
    $$('.h', asel).forEach(function (h) {
      h.addEventListener('pointerdown', function (ev) {
        ev.preventDefault(); ev.stopPropagation(); try { h.setPointerCapture(ev.pointerId); } catch (e) { /* not capturable */ }
        var a = st.ann[sel]; if (!a) return;
        var before = snap(), orig = JSON.parse(JSON.stringify(a)), which = h.dataset.h;
        // A pinch that starts while a handle is held puts the annotation back as it was.
        handleAbort = function () { Object.assign(a, orig); h.removeEventListener('pointermove', move); h.removeEventListener('pointerup', up); h.removeEventListener('pointercancel', up); handleAbort = null; };
        var move = function (e2) {
          var p = at(e2), W = cv.width, H = cv.height;
          if (a.type === 'arrow') { if (which === 'a') { a.x = p.x / W; a.y = p.y / H; } else { a.x2 = p.x / W; a.y2 = p.y / H; } }
          else if (a.type === 'rect' && EDT.rotOf(a)) {
            // 1.0.17: a turned box grows and shrinks about its centre, in its own frame, so it stays where it was and keeps its angle.
            var ox = (orig.x + orig.w / 2) * W, oy = (orig.y + orig.h / 2) * H, th = -EDT.rotOf(a) * Math.PI / 180, ddx = p.x - ox, ddy = p.y - oy;
            var lx = ddx * Math.cos(th) - ddy * Math.sin(th), ly = ddx * Math.sin(th) + ddy * Math.cos(th);
            var nw = Math.max(0.02, Math.min(1, 2 * Math.abs(lx) / W)), nh = Math.max(0.02, Math.min(1, 2 * Math.abs(ly) / H));
            a.w = nw; a.h = nh; a.x = orig.x + orig.w / 2 - nw / 2; a.y = orig.y + orig.h / 2 - nh / 2;
          }
          else if (a.type === 'circle' || a.type === 'rect') { a.w = Math.max(0.02, Math.min(1 - a.x, p.x / W - a.x)); a.h = Math.max(0.02, Math.min(1 - a.y, p.y / H - a.y)); }
          paintSoon();
        };
        var up = function () { handleAbort = null; h.removeEventListener('pointermove', move); h.removeEventListener('pointerup', up); h.removeEventListener('pointercancel', up); if (JSON.stringify(a) !== JSON.stringify(orig)) { undo.push(before); redo = []; } redraw(); };
        h.addEventListener('pointermove', move); h.addEventListener('pointerup', up); h.addEventListener('pointercancel', up);
      });
    });
    // Keyboard: arrows move the selected annotation, Delete removes it, Escape lets go of it.
    cv.addEventListener('keydown', function (e) {
      if (!e.ctrlKey && !e.metaKey && !e.altKey && (e.key === '+' || e.key === '=' || e.key === '-' || e.key === '0')) { e.preventDefault(); return e.key === '0' ? fitView(true) : zoomBy(e.key === '-' ? 1 / ZSTEP : ZSTEP); }
      var a = st.ann[sel]; if (!a || cfg.locked()) return;
      var step = e.shiftKey ? 0.05 : 0.01, d = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
      if (d) { e.preventDefault(); change(); a.x = Math.max(0, Math.min(1, a.x + d[0])); a.y = Math.max(0, Math.min(1, a.y + d[1])); if (a.type === 'arrow') { a.x2 += d[0]; a.y2 += d[1]; } redraw(); }
      if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); change(); st.ann.splice(sel, 1); sel = -1; redraw(); }
    });
    var newAnn = function (o) {
      var a = Object.assign({ color: EDP.color, size: EDT.sizeBase(o.type) }, o);
      if (a.type === 'text') { a.bg = a.bg || EDP.bg; if (a.bg === 'box' && EDP.bgc) a.bgc = EDP.bgc; }
      return a;
    };
    // ---- the small panels for text, labels and pictograms (inside the editor, above everything in it) ----
    var popFocusT = 0; // the panel's first field takes focus just after it opens; Back or closing cancels that
    var closePop = function () { clearTimeout(popFocusT); pop.hidden = true; pop.innerHTML = ''; var f = pending === 'colpick' ? $('[data-colpick]', el) : $('[data-at=' + (pending || 'text') + ']', el); pending = null; if (f) f.focus({ preventScroll: true }); };
    var openPop = function (html, bind) { delete pop.dataset.ok; pop.innerHTML = '<div class="ed-popin">' + html + '</div>'; pop.hidden = false; bind(pop); var f = $('input,button', pop); clearTimeout(popFocusT); if (f) popFocusT = setTimeout(function () { if (!pop.hidden && pop.contains(f)) f.focus(); }, 30); };
    var placeText = function (text) {
      text = String(text || '').trim().slice(0, 80); if (!text) return;
      change();
      var a = st.ann[sel];
      if (pending === 'edit' && a && a.type === 'text') a.text = text;
      else { st.ann.push(newAnn({ type: 'text', text: text, x: 0.5, y: 0.5 })); sel = st.ann.length - 1; }
      closePop(); redraw();
      tip(T('Drag the label where you want it. Size makes it smaller or larger; Rotation turns it.'));
    };
    var textPop = function (initial) {
      openPop('<form data-tf><label class="ed-lab" for="edtx">' + esc(T('Your text')) + '</label><input id="edtx" type="text" maxlength="80" autocomplete="off" value="' + esc(initial || '') + '"><p class="ed-note2">' + esc(T('Never type a patient name, number or date of birth.')) + '</p><div class="ed-popbtns"><button type="button" class="tool" data-x>' + esc(T('Cancel')) + '</button><button class="tool apply">' + esc(initial ? T('Change') : T('Add')) + '</button></div></form>', function (p) {
        $('[data-x]', p).onclick = closePop;
        $('[data-tf]', p).addEventListener('submit', function (e) {
          e.preventDefault(); var v = $('#edtx', p).value;
          // The same identifier check as the scan's own text fields.
          var hits = guard({ indication: v });
          if (hits.length && p.dataset.ok !== v) { var w = $('.ed-note2', p); w.textContent = T('This looks like it includes {what}. Change it, or tap Add again if it is not an identifier.', { what: hits.join(', ') }); w.className = 'ed-err'; p.dataset.ok = v; return; }
          placeText(v);
        });
      });
    };
    var labelPop = function () {
      var groups = EDT.groupsFor(cfg.type), all = Object.keys(EDT.PRESETS).filter(function (g) { return groups.indexOf(g) < 0; });
      var chips = function (g) { return '<p class="ed-lab">' + esc(T(EDT.GROUP_LABEL[g])) + '</p><div class="ed-chips">' + EDT.PRESETS[g].map(function (x) { return '<button type="button" class="chipb" data-lbl="' + esc(x) + '">' + esc(x) + '</button>'; }).join('') + '</div>'; };
      openPop('<form data-tf><label class="ed-lab" for="edtx">' + esc(T('Type your own')) + '</label><div class="ed-inrow"><input id="edtx" type="text" maxlength="80" autocomplete="off"><button class="tool apply">' + esc(T('Add')) + '</button></div></form>' + groups.map(chips).join('') +
        '<details class="ed-more"><summary>' + esc(T('Other label sets')) + '</summary>' + all.map(chips).join('') + '</details><p class="ed-note2">' + esc(T('Labels are added as text you can move, resize and change.')) + '</p><div class="ed-popbtns"><button type="button" class="tool" data-x>' + esc(T('Cancel')) + '</button></div>', function (p) {
        $('[data-x]', p).onclick = closePop;
        $('[data-tf]', p).addEventListener('submit', function (e) { e.preventDefault(); var v = $('#edtx', p).value; var hits = guard({ indication: v }); if (hits.length) { toastIn(T('This looks like it includes {what}.', { what: hits.join(', ') })); return; } placeText(v); });
        $$('[data-lbl]', p).forEach(function (b) { b.onclick = function () { placeText(b.dataset.lbl); }; });
      });
    };
    var pictoPop = function () {
      var ids = EDT.pictosFor(cfg.type);
      openPop('<p class="ed-lab">' + esc(T('Pictograms')) + '</p><div class="ed-pictos">' + ids.map(function (id) { return '<button type="button" class="pic" data-pic="' + id + '"><canvas width="96" height="96" aria-hidden="true"></canvas><span>' + esc(T(EDT.PICTO[id].label)) + '</span></button>'; }).join('') + '</div><p class="ed-note2">' + esc(T('A pictogram is a marker you add. It does not record how the scan was actually done: place it to match your scan, and check left and right.')) + '</p><div class="ed-popbtns"><button type="button" class="tool" data-x>' + esc(T('Cancel')) + '</button></div>', function (p) {
        $('[data-x]', p).onclick = closePop;
        $$('[data-pic]', p).forEach(function (b) {
          var c = $('canvas', b), g = c.getContext('2d'); EDT.drawAnn(g, { type: 'picto', picto: b.dataset.pic, x: 0.5, y: 0.5, size: 1, color: 'white' }, 96, 96);
          b.onclick = function () { change(); st.ann.push(newAnn({ type: 'picto', picto: b.dataset.pic, x: 0.8, y: 0.2 })); sel = st.ann.length - 1; closePop(); redraw(); tip(T('Drag the pictogram where you want it. Size makes it smaller or larger; Rotation turns it.')); };
        });
      });
    };
    pop.addEventListener('keydown', function (e) { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); back(); } });
    // ---- buttons ----
    decl.addEventListener('change', function () { save.disabled = !decl.checked || cfg.locked(); });
    el.addEventListener('click', function (ev) {
      var t = ev.target.closest('button'); if (!t || t.disabled || pop.contains(t)) return;
      var d = t.dataset;
      if (d.a === 'cancel') return leave();
      if (d.z) return d.z === 'fit' ? fitView(true) : zoomBy(d.z === 'in' ? ZSTEP : 1 / ZSTEP);
      if (cfg.locked()) return; // the tools wait while a clip is being prepared or a photo saved
      if (d.tab) return setMode(d.tab);
      // Undo, redo and reset can bring back a covered or cropped-out area: the declaration is asked for again.
      if ((d.a === 'undo' && undo.length) || (d.a === 'redo' && redo.length) || d.a === 'reset') { decl.checked = false; save.disabled = true; }
      if (d.a === 'undo' && undo.length) { redo.push(snap()); st = JSON.parse(undo.pop()); sel = -1; return redraw(); }
      if (d.a === 'redo' && redo.length) { undo.push(snap()); st = JSON.parse(redo.pop()); sel = -1; return redraw(); }
      if (d.a === 'reset') { change(); st = JSON.parse(st0); sel = -1; return redraw(); }
      if (d.a === 'apply' && drag === null) { var s = cropSel; cropSel = null; if (s) { change(); var k = k0(); setFrame(EDT.rectToSrc({ x: s.x / k, y: s.y / k, w: s.w / k, h: s.h / k }, st.crop, st.orient), st.orient); box.hidden = true; applyBtn.hidden = true; } return redraw(); }
      if (d.a === 'trim') { var o = size(), cut = o.h * 0.12; change(); setFrame(EDT.rectToSrc({ x: 0, y: cut, w: o.w, h: o.h - cut }, st.crop, st.orient), st.orient); return redraw(); }
      if (d.a === 'rotate' || d.a === 'fliph' || d.a === 'flipv') { change(); setFrame(st.crop, orientAfter(st.orient, d.a)); NAT.haptic(); fitView(); return redraw(); }
      if (d.a === 'save') return cfg.save(st, el);
      if (d.rc) { EDP.redact = d.rc; return state(); }
      if (d.at) {
        tool = tool === d.at ? '' : d.at; sel = -1;
        if (d.at === 'text') { tool = ''; pending = 'text'; textPop(''); }
        else if (d.at === 'label') { tool = ''; pending = 'label'; labelPop(); }
        else if (d.at === 'picto') { tool = ''; pending = 'picto'; pictoPop(); }
        else tip(tool === 'arrow' ? T('Drag from the tail to the point of the arrow.') : tool === 'dot' ? T('Tap where the dot should go.') : tool ? T('Drag to draw it.') : TIPS.annotate);
        return redraw();
      }
      if (d.colpick != null) return colourPop();
      if (d.pick != null) { sel = Number(d.pick); return redraw(); }
      var a = st.ann[sel];
      if (d.sa && a) {
        if (d.sa === 'done') { sel = -1; return redraw(); }
        if (d.sa === 'del') { change(); st.ann.splice(sel, 1); sel = -1; return redraw(); }
        if (d.sa === 'edit') { pending = 'edit'; return textPop(a.text); }
        if (d.sa === 'bg') { change(); a.bg = a.bg === 'box' ? 'outline' : 'box'; if (a.bg === 'box' && EDP.bgc) a.bgc = EDP.bgc; else delete a.bgc; EDP.bg = a.bg; return redraw(); }
        if (d.sa === 'flip') { change(); a.flip = !a.flip; return redraw(); }
      }
      if (d.when && a) {
        var now = cfg.time() || 0; change();
        if (d.when === 'all') { delete a.t0; delete a.t1; }
        if (d.when === 'from') { a.t0 = now; if (a.t1 != null && a.t1 <= now) delete a.t1; }
        if (d.when === 'until') { a.t1 = now; if (a.t0 != null && a.t0 >= now) delete a.t0; }
        return redraw();
      }
    });
    // ---- Annotation size (1.0.14): Smaller to Larger, the usual size in the exact middle ----
    // The slider sizes the selected annotation: text and labels, dots, a line's thickness (arrows, circles, boxes) and
    // pictograms, each on its own range, on a curve that is fine near the middle. With nothing selected it rests in the
    // middle and waits: every new annotation starts at the usual size. One drag of the slider is one step of Undo.
    var szIn = $('[data-szr]', el), szBefore = null;
    var SZFOR = { text: T('Selected label: text size'), dot: T('Selected dot: size'), arrow: T('Selected arrow: line thickness'), circle: T('Selected circle: line thickness'), rect: T('Selected box: line thickness'), picto: T('Selected pictogram: size') };
    var posWords = function (p) { return p === 0 ? T('Usual size') : p < 0 ? T('Smaller, {n} of 100', { n: -p }) : T('Larger, {n} of 100', { n: p }); };
    function showSize() {
      var a = st.ann[sel], p = a ? EDT.posOf(a) : 0;
      if (szBefore === null) szIn.value = p;
      szIn.disabled = !a || cfg.locked();
      szIn.setAttribute('aria-valuetext', posWords(Number(szIn.value)));
      szIn.style.setProperty('--fill', (Number(szIn.value) - EDT.POS.min) / (EDT.POS.max - EDT.POS.min) * 100 + '%');
      $('.ed-size', el).classList.toggle('off', !a);
      $('[data-szfor]', el).textContent = a ? SZFOR[a.type] : T('Select or add an annotation');
    }
    function setSize(v) {
      var a = st.ann[sel]; if (!a) return;
      // 1.0.17: the snap to the middle helps a finger or the mouse; arrow keys move one step at a time (before, a key
      // press next to the middle was pulled straight back to it, so the slider could not be moved by keys at all).
      var p = szDrag ? EDT.snapPos(v) : Math.round(Number(v) || 0);
      if (szBefore === null) szBefore = snap();
      a.size = EDT.sizeAt(a.type, p); paintSoon();
      showSize();
    }
    function commitSize() {
      if (szBefore !== null && szBefore !== snap()) { undo.push(szBefore); if (undo.length > 60) undo.shift(); redo = []; }
      szBefore = null; redraw();
    }
    var szDrag = false;
    szIn.addEventListener('pointerdown', function () { szDrag = true; });
    szIn.addEventListener('keydown', function () { szDrag = false; });
    szIn.addEventListener('input', function () { if (!cfg.locked()) setSize(szIn.value); });
    szIn.addEventListener('change', function () { if (!cfg.locked()) { setSize(szIn.value); commitSize(); } });
    // ---- Rotation (1.0.17): text and labels, pictograms and boxes, from 180° left to 180° right, Straight in the
    // middle. The selected annotation turns as the slider moves, on a photo or a clip; one drag is one step of Undo.
    // Arrows (their ends set the angle), dots and circles have no Rotation. Nothing selected: shown, not usable. ----
    var rotIn = $('[data-rotr]', el), rotBefore = null, rotWasStraight = true;
    var rotWords = function (n) { return n === 0 ? T('Straight') : n < 0 ? T('{n}° left', { n: -n }) : T('{n}° right', { n: n }); };
    function showRot() {
      var a = st.ann[sel], can = !a || EDT.canRotate(a);
      $('[data-rotctl]', el).hidden = !can;
      $('.ed-ctlgrid', el).classList.toggle('one', !can);
      if (!can) return;
      if (rotBefore === null) rotIn.value = a ? EDT.rotOf(a) : 0;
      var n = rotDrag ? EDT.snapRot(rotIn.value) : EDT.normRot(rotIn.value);
      rotIn.disabled = !a || cfg.locked();
      rotIn.setAttribute('aria-valuetext', rotWords(n));
      rotIn.style.setProperty('--fill', (Number(rotIn.value) - EDT.ROT.min) / (EDT.ROT.max - EDT.ROT.min) * 100 + '%');
      // 1.0.18: Straight also shows a green tick (the owner looked for one; the light haptic tick alone was missed).
      $('[data-rotval]', el).innerHTML = a ? (n === 0 ? '<span class="rot-ok" aria-hidden="true">✓</span> ' : '') + esc(rotWords(n)) : esc(T('Select text, a label, a pictogram or a box'));
      $('.ed-rot', el).classList.toggle('off', !a);
    }
    function setRot(v) {
      var a = st.ann[sel]; if (!a || !EDT.canRotate(a)) return;
      if (rotBefore === null) rotBefore = snap();
      var n = rotDrag ? EDT.snapRot(v) : EDT.normRot(v); // keys: exact degrees; a finger or the mouse: Straight snaps
      if (n) a.rot = n; else delete a.rot; // straight is no turn at all, as for annotations made before 1.0.17
      if (!n && !rotWasStraight) NAT.haptic(); // a light tick on reaching Straight
      rotWasStraight = !n;
      paintSoon(); showRot();
    }
    function commitRot() {
      if (rotBefore !== null && rotBefore !== snap()) { undo.push(rotBefore); if (undo.length > 60) undo.shift(); redo = []; }
      rotBefore = null; redraw();
    }
    rotIn.addEventListener('input', function () { if (!cfg.locked()) setRot(rotIn.value); });
    rotIn.addEventListener('change', function () { if (!cfg.locked()) { setRot(rotIn.value); commitRot(); } });
    var rotDrag = false;
    rotIn.addEventListener('pointerdown', function () { var a = st.ann[sel]; rotWasStraight = !EDT.rotOf(a); rotDrag = true; });
    rotIn.addEventListener('keydown', function () { rotDrag = false; });
    // Where the controls sit: under the picture when the editor shows the picture beside the tools (unfolded,
    // landscape, a tablet), so the annotation can be watched as it turns; in the Annotate panel otherwise.
    var ctls = $('[data-ctls]', el), ctlHome = $('[data-ctlhome]', el), ctlSlot = $('[data-ctlslot]', el);
    var SIDE = window.matchMedia ? window.matchMedia('(min-width: 700px) and (min-aspect-ratio: 4/5)') : null;
    // Side by side only when both fit at the text size actually shown (Android's font size enlarges text without
    // changing CSS em, so this is measured here rather than in a container query).
    function fitCtls() { var w = ctls.getBoundingClientRect().width, f = parseFloat(getComputedStyle(ctls).fontSize) || 16; ctls.classList.toggle('wide', w >= 30 * f); }
    function placeCtls() { var want = SIDE && SIDE.matches ? ctlSlot : ctlHome; if (ctls.parentNode !== want) want.appendChild(ctls); fitCtls(); }
    var ctlRO = window.ResizeObserver ? new ResizeObserver(fitCtls) : null;
    if (ctlRO) { ctlRO.observe(ctls); ctlRO.observe($('.ed-ctlem', ctls)); } // a hidden letter: its size follows the text size
    placeCtls();

    // ---- Colour (1.0.14): one control. The square opens a continuous spectrum, with greys, the three colours used
    // last and Set as default colour; the circle beside it shows the colour in use. A selected annotation changes at
    // once (one step of Undo per pick); otherwise the colour is for the next annotation. Text in a box has its own
    // background colour. ----
    function colourPop() {
      var a = st.ann[sel], target = 'fg', before = null;
      var hasBox = function () { var x = st.ann[sel]; return x && x.type === 'text'; };
      var cur = function () { var x = st.ann[sel]; return target === 'bg' ? (x && EDT.hexOf(x.bgc)) || EDP.bgc || EDT.BOX : (x && EDT.hexOf(x.color)) || EDP.color; };
      openPop('<div class="ed-picker"><p class="ed-lab" id="cpt">' + esc(T('Colour')) + '</p>' +
        (hasBox() ? '<div class="ed-seg" role="radiogroup" aria-label="' + esc(T('What to colour')) + '"><button type="button" role="radio" data-ct="fg">' + esc(T('Text')) + '</button><button type="button" role="radio" data-ct="bg">' + esc(T('Background box')) + '</button></div>' : '') +
        '<div class="cp-spec" data-spec tabindex="0" role="slider" aria-labelledby="cpt" aria-valuemin="0" aria-valuemax="360"><canvas width="360" height="120"></canvas><span class="cp-knob" aria-hidden="true"></span></div>' +
        '<div class="cp-grey" data-grey tabindex="0" role="slider" aria-label="' + esc(T('White, grey or black')) + '" aria-valuemin="0" aria-valuemax="100"><canvas width="360" height="28"></canvas></div>' +
        '<div class="cp-row"><span class="ed-lab">' + esc(T('Recent')) + '</span><span class="cp-recent" data-recent></span><span class="cp-now" data-cpnow aria-hidden="true"></span></div>' +
        '<p class="ed-note2" data-cpwarn aria-live="polite"></p>' +
        '<div class="ed-popbtns"><button type="button" class="tool" data-cpdef>' + esc(T('Set as default colour')) + '</button><button type="button" class="tool apply" data-x>' + esc(T('Done')) + '</button></div></div>', function (p) {
        var spec = $('[data-spec]', p), grey = $('[data-grey]', p), knob = $('.cp-knob', p);
        var sg = $('canvas', spec).getContext('2d'), gg = $('canvas', grey).getContext('2d');
        for (var x = 0; x < 360; x++) for (var y = 0; y < 120; y++) { if (y % 4 && x % 2) continue; sg.fillStyle = EDT.hslHex(x, 100, 92 - y * 0.62); sg.fillRect(x, y, 2, 4); }
        for (var g = 0; g < 360; g++) { gg.fillStyle = EDT.hslHex(0, 0, 100 - g / 3.6); gg.fillRect(g, 0, 1, 28); }
        var show = function () {
          var c = cur(), x = st.ann[sel];
          $('[data-cpnow]', p).style.setProperty('--c', c);
          $$('[data-ct]', p).forEach(function (bt) { bt.setAttribute('aria-checked', String(bt.dataset.ct === target)); });
          $('[data-recent]', p).innerHTML = recentColours().map(function (h) { return '<button type="button" class="cp-sw" data-rc2="' + h + '" style="--c:' + h + '" aria-label="' + esc(T('Use {c}', { c: h })) + '"></button>'; }).join('');
          $$('[data-rc2]', p).forEach(function (bt) { bt.onclick = function () { pick(bt.dataset.rc2); finish(); }; });
          // Text in a box: say when the text and its box are too close to read easily.
          var w = x && x.type === 'text' && x.bg === 'box' && EDT.contrast(EDT.hexOf(x.color) || '#FFFFFF', EDT.hexOf(x.bgc) || EDT.BOX) < 3;
          $('[data-cpwarn]', p).textContent = w ? T('Low contrast: the text may be hard to read on its box.') : '';
          $('[data-cpdef]', p).textContent = target === 'bg' ? T('Set as default box colour') : T('Set as default colour');
        };
        var pick = function (hex) {
          var x = st.ann[sel];
          if (x) { if (before === null) before = snap(); if (target === 'bg') { x.bg = 'box'; x.bgc = hex; } else x.color = hex; paintSoon(); }
          if (target === 'bg') EDP.bgc = hex; else EDP.color = hex;
          var cn = $('[data-colnow]', el); cn.style.setProperty('--c', target === 'bg' ? EDP.color : hex);
          show();
        };
        var finish = function () { if (before !== null && before !== snap()) { undo.push(before); if (undo.length > 60) undo.shift(); redo = []; } before = null; useColour(cur()); show(); redraw(); };
        var drag = function (box, fn) {
          box.addEventListener('pointerdown', function (ev) { ev.preventDefault(); try { box.setPointerCapture(ev.pointerId); } catch (e) { /* not capturable */ } fn(ev); box.onpointermove = fn; });
          var up = function () { if (box.onpointermove) { box.onpointermove = null; finish(); } };
          box.addEventListener('pointerup', up); box.addEventListener('pointercancel', up);
        };
        var hsAt = function (ev) { var r = spec.getBoundingClientRect(), h = Math.max(0, Math.min(359, (ev.clientX - r.left) / r.width * 360)), l = Math.max(18, Math.min(92, 92 - (ev.clientY - r.top) / r.height * 74)); knob.style.left = (h / 360 * 100) + '%'; knob.style.top = ((92 - l) / 74 * 100) + '%'; spec.setAttribute('aria-valuenow', Math.round(h)); return EDT.hslHex(h, 100, l); };
        drag(spec, function (ev) { pick(hsAt(ev)); });
        drag(grey, function (ev) { var r = grey.getBoundingClientRect(), k = Math.max(0, Math.min(1, (ev.clientX - r.left) / r.width)); grey.setAttribute('aria-valuenow', Math.round(k * 100)); pick(EDT.hslHex(0, 0, 100 - k * 100)); });
        // Keys: left and right walk the spectrum, up and down change lightness.
        var kh = 50, kl = 55;
        spec.addEventListener('keydown', function (e) { var d = { ArrowLeft: [-6, 0], ArrowRight: [6, 0], ArrowUp: [0, 4], ArrowDown: [0, -4] }[e.key]; if (!d) return; e.preventDefault(); kh = (kh + d[0] + 360) % 360; kl = Math.max(18, Math.min(92, kl + d[1])); pick(EDT.hslHex(kh, 100, kl)); finish(); });
        grey.addEventListener('keydown', function (e) { var d = { ArrowLeft: -10, ArrowRight: 10 }[e.key]; if (!d) return; e.preventDefault(); kl = Math.max(0, Math.min(100, kl - d)); pick(EDT.hslHex(0, 0, kl)); finish(); });
        $$('[data-ct]', p).forEach(function (bt) { bt.onclick = function () { target = bt.dataset.ct; show(); }; });
        $('[data-cpdef]', p).onclick = function () {
          if (target === 'bg') edPrefSet('wl-ann-box', cur()); else { edPrefSet('wl-ann-colour', cur()); EDP.color = cur(); }
          toastIn(T('Default colour set. New annotations start in it.'));
        };
        $('[data-x]', p).onclick = function () { finish(); closePop(); };
        show();
      });
      pending = 'colpick';
    }

    // ---- Leaving (1.0.14) ----
    // Cancel, Back and the back gesture never throw work away silently. A new photo or clip that was changed, or one
    // taken in Wavelength (so it exists nowhere else), asks first: Keep editing, Keep for later (kept on this phone,
    // ready to finish from the scan) or Discard. Re-editing a saved photo asks before discarding the changes; the
    // saved photo itself is never touched by leaving.
    var conf = $('.ed-confirm', el);
    var changed = function () { return snap() !== st0 || undo.length > 0 || !!(cfg.changed && cfg.changed()); };
    function leave() {
      if (!conf.hidden) return hideConfirm();
      if (!changed() && !(cfg.isNew && cfg.captured)) { if (cfg.discard) cfg.discard(); return cfg.close(null); }
      if (cfg.stopPlay) cfg.stopPlay();
      var lines = [];
      if (changed()) lines.push(cfg.isNew ? T('Your crop, redactions and annotations are not saved yet.') : T('Your changes are not saved yet.'));
      if (cfg.isNew) lines.push(cfg.captured ? (clip ? T('This clip was recorded in Wavelength and is not saved anywhere else on your phone.') : T('This photo was taken in Wavelength and is not saved anywhere else on your phone.')) : T('The original stays in your phone\'s gallery.'));
      else lines.push(T('The photo already saved in this scan stays as it was.'));
      conf.innerHTML = '<div class="ed-cfin"><h2 id="edcft">' + esc(clip ? T('Leave this clip?') : T('Leave this photo?')) + '</h2><p id="edcfb">' + lines.map(esc).join(' ') + '</p>' +
        '<div class="ed-cfbtns"><button type="button" class="btn teal block" data-cf="keep">' + esc(T('Keep editing')) + '</button>' +
        (cfg.isNew && cfg.later ? '<button type="button" class="btn ghost block" data-cf="later">' + esc(T('Keep for later')) + '</button><p class="ed-note2">' + esc(T('Kept on this phone only, with your changes, until you finish it from the scan or discard it.')) + '</p>' : '') +
        '<button type="button" class="btn ghost block danger" data-cf="discard">' + esc(cfg.isNew ? (clip ? T('Discard clip') : T('Discard photo')) : T('Discard changes')) + '</button></div></div>';
      conf.hidden = false;
      $$('[data-cf]', conf).forEach(function (bt) { bt.onclick = function () {
        var w = bt.dataset.cf;
        if (w === 'keep') return hideConfirm();
        if (w === 'later') { keepNow(); conf.hidden = true; return cfg.later(); }
        conf.hidden = true; if (cfg.discard) cfg.discard(); cfg.close(null);
      }; });
      setTimeout(function () { var k = $('[data-cf=keep]', conf); if (k) k.focus(); }, 30);
    }
    function hideConfirm() { conf.hidden = true; conf.innerHTML = ''; var c = $('[data-a=cancel]', el); if (c) c.focus({ preventScroll: true }); }
    // The Android back button and gesture, and Escape: the keyboard first (the editor stays as it is), then an open
    // panel, then the question above.
    function back() {
      clearTimeout(popFocusT);
      var ae = document.activeElement;
      if (el.contains(ae) && keyboardUp()) { ae.blur(); return; } // the keyboard was up: only it goes
      if (!conf.hidden) return hideConfirm();
      if (!pop.hidden) { if (pending === 'colpick') { var x = $('[data-x]', pop); if (x) return x.click(); } return closePop(); }
      leave();
    }

    // ---- Magnification (1.0.13): pinch, the wheel, + and -, and the zoom buttons ----
    // Screen only. Pointer positions are read back through the enlarged canvas (at() above) and nothing in st depends
    // on the view, so annotations and redactions keep their place and size in the picture and in the saved file.
    var ZSTEP = 1.5, view = { z: 1, tx: 0, ty: 0 }, pts = {}, pinch = null, handleAbort = null, viewRaf = 0;
    var vbox = function () { return { L: cv.offsetLeft, T: cv.offsetTop, w: cv.offsetWidth, h: cv.offsetHeight, SW: stage.clientWidth, SH: stage.clientHeight }; };
    var spt = function (ev) { var r = stage.getBoundingClientRect(); return { x: ev.clientX - r.left, y: ev.clientY - r.top }; };
    var vcopy = function () { return { z: view.z, tx: view.tx, ty: view.ty }; };
    function applyView() {
      viewRaf = 0;
      var on = view.z > 1.001, n = Math.round(view.z * 10) / 10, zv = $('[data-z=fit]', el), was = el.classList.contains('zoomed');
      cv.style.transform = on ? 'translate(' + view.tx.toFixed(1) + 'px,' + view.ty.toFixed(1) + 'px) scale(' + view.z.toFixed(4) + ')' : '';
      el.classList.toggle('zoomed', on);
      // Said once on the way in and out, in the tip line: magnification is not annotation size.
      if (on && !was) tip(T('Zoomed in. Zoom changes only your view: annotations keep their size and place in the picture.'));
      else if (!on && was) tip(TIPS[EDP.mode]);
      zv.textContent = (n % 1 ? n.toFixed(1) : String(n)) + '×';
      zv.setAttribute('aria-label', on ? T('Zoom {n} times. Tap to show the whole picture.', { n: n }) : T('Zoom: the whole picture is shown'));
      $('[data-z=out]', el).disabled = !on; $('[data-z=in]', el).disabled = view.z >= EDT.ZOOM.max - 0.001;
      drawSel(); if (cropSel) showBox(cropSel);
    }
    function setView(v) { view = EDT.clampView(v, vbox()); if (!viewRaf) viewRaf = requestAnimationFrame(applyView); }
    function fitView(now) { view = { z: 1, tx: 0, ty: 0 }; if (now) { if (viewRaf) cancelAnimationFrame(viewRaf); applyView(); } else if (!viewRaf) viewRaf = requestAnimationFrame(applyView); }
    function zoomBy(k, p) { p = p || { x: stage.clientWidth / 2, y: stage.clientHeight / 2 }; setView(EDT.pinchView(view, p, p, view.z * k, vbox())); }
    // A second finger takes back whatever the first one started (a box, a line, a dot, a move, a resize).
    function abortGesture() {
      if (handleAbort) handleAbort();
      var d = drag; drag = null;
      if (d) {
        if (d.kind === 'box') { box.hidden = true; applyBtn.hidden = !cropSel; if (cropSel) showBox(cropSel); }
        else if (d.kind === 'draw' || d.kind === 'dot') { st = JSON.parse(d.before); sel = -1; }
        else if (d.kind === 'move' && st.ann[sel]) st.ann[sel] = JSON.parse(d.orig);
      }
      redraw();
    }
    var fingers = function () { return Object.keys(pts).map(function (k) { return pts[k]; }); };
    var startPinch = function () {
      var f = fingers();
      if (f.length >= 2) pinch = { v0: vcopy(), m0: { x: (f[0].x + f[1].x) / 2, y: (f[0].y + f[1].y) / 2 }, d0: Math.max(12, Math.hypot(f[0].x - f[1].x, f[0].y - f[1].y)) };
      else if (f.length === 1) pinch = { pan: true, v0: vcopy(), p0: f[0] }; // the last finger of a pinch moves the picture
      else pinch = null;
    };
    // Capture phase on the stage, so a second finger is taken before the canvas sees it. Once two fingers are down,
    // every finger belongs to the gesture until all are lifted: the last one off the glass never draws.
    stage.addEventListener('pointerdown', function (ev) {
      if (ev.pointerType === 'mouse' || ev.target.closest('.ed-zoom')) return;
      pts[ev.pointerId] = spt(ev);
      if (!pinch && fingers().length < 2) return;
      ev.stopPropagation(); ev.preventDefault();
      if (!pinch) abortGesture();
      startPinch();
    }, true);
    stage.addEventListener('pointermove', function (ev) {
      if (!pts[ev.pointerId]) return;
      pts[ev.pointerId] = spt(ev);
      if (!pinch) return;
      ev.stopPropagation();
      var f = fingers();
      if (pinch.pan) { if (f[0]) setView({ z: pinch.v0.z, tx: pinch.v0.tx + f[0].x - pinch.p0.x, ty: pinch.v0.ty + f[0].y - pinch.p0.y }); return; }
      if (f.length < 2) return;
      setView(EDT.pinchView(pinch.v0, pinch.m0, { x: (f[0].x + f[1].x) / 2, y: (f[0].y + f[1].y) / 2 }, pinch.v0.z * Math.hypot(f[0].x - f[1].x, f[0].y - f[1].y) / pinch.d0, vbox()));
    }, true);
    var lift = function (ev) {
      if (!pts[ev.pointerId]) return;
      delete pts[ev.pointerId];
      if (pinch) { ev.stopPropagation(); startPinch(); }
    };
    stage.addEventListener('pointerup', lift, true); stage.addEventListener('pointercancel', lift, true);
    // A mouse or trackpad: the wheel (or a trackpad pinch, which arrives as a wheel with Ctrl) zooms about the pointer.
    stage.addEventListener('wheel', function (ev) {
      ev.preventDefault();
      zoomBy(Math.exp(-ev.deltaY * (ev.deltaMode ? 0.05 : ev.ctrlKey ? 0.01 : 0.0018)), spt(ev));
    }, { passive: false });
    var onResize = function () { placeCtls(); setView(view); };
    // The zoom buttons step aside while a finger or the mouse is on the picture, so they never hide what is being
    // drawn or covered near the corner.
    var held = {};
    stage.addEventListener('pointerdown', function (ev) { if (!ev.target.closest('.ed-zoom')) { held[ev.pointerId] = 1; el.classList.add('touching'); } }, true);
    var unhold = function (ev) { delete held[ev.pointerId]; if (!Object.keys(held).length) el.classList.remove('touching'); };
    window.addEventListener('pointerup', unhold, true); window.addEventListener('pointercancel', unhold, true);
    applyView();

    // Escape works as Back does (back() above).
    el.addEventListener('keydown', function (e) {
      if (e.key !== 'Escape') return;
      e.preventDefault(); e.stopPropagation();
      back();
    });
    window.addEventListener('resize', onResize);
    setTimeout(function () { var f = $('[data-a=cancel]', el); if (f && el.isConnected) f.focus({ preventScroll: true }); }, 30);
    if (document.fonts && document.fonts.load) document.fonts.load('600 40px "DM Sans"').then(function () { if (el.isConnected) paint(); }, function () {});
    setMode('adjust');
    var api0 = {
      el: el, paint: paint, state: function () { return st; }, refresh: redraw, back: back, keep: keepNow,
      fail: function (msg) { var er = $('[data-err]', el); er.textContent = msg; er.hidden = false; el.classList.remove('working'); save.textContent = cfg.saveLabel; save.disabled = !decl.checked; },
      busy: function (on, label) { el.classList.toggle('working', !!on); save.disabled = !!on || !decl.checked; if (label) save.textContent = label; $('[data-err]', el).hidden = true; },
      remove: function () { clearTimeout(keepT); if (curEditor === api0) curEditor = null; if (paintRaf) cancelAnimationFrame(paintRaf); if (viewRaf) cancelAnimationFrame(viewRaf); paintRaf = 0; viewRaf = 0; window.removeEventListener('resize', onResize); if (ctlRO) ctlRO.disconnect(); window.removeEventListener('pointerup', unhold, true); window.removeEventListener('pointercancel', unhold, true); el.remove(); cv.width = 0; cv.height = 0; }
    };
    curEditor = api0;
    return api0;
  }
  // Encodes a canvas as JPEG: 2048 px at quality 0.9 keeps fine text and speckle, stepping down only past the 1.5 MB
  // limit for encrypted sharing.
  function canvasOf(w, h) { var c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h)); return c; }
  function jpegOf(c, q) { return new Promise(function (ok) { c.toBlob(function (b) { ok(b); }, 'image/jpeg', q); }); }
  function renderOut(source, st, maxSide, withAnn) {
    var o = EDT.outSize(st.crop, st.orient, 1), k = Math.min(1, maxSide / Math.max(o.w, o.h)), c = canvasOf(o.w * k, o.h * k);
    EDT.drawFrame(c.getContext('2d'), source, st, k, null, withAnn);
    return c;
  }
  function encodeBest(c) { var qs = [0.9, 0.85, 0.8, 0.72]; var tryQ = function (i) { return jpegOf(c, qs[i]).then(function (b) { return b && b.size > IMG_LIMIT && i < qs.length - 1 ? tryQ(i + 1) : b; }); }; return tryQ(0); }
  function freeCanvas(c) { if (c) { c.width = 0; c.height = 0; } }

  // ---------- Photo editor ----------
  // file: a new photo; opts.annot and opts.type: re-editing a saved photo from its redacted copy (opts.file is that
  // copy) with its annotations, and the scan type for the label sets.
  // 1.0.14, new photos (opts.isNew): opts.captured (taken in Wavelength, so nowhere else), opts.keep(state) to keep the
  // work as it changes, opts.later() and opts.discard() for the leave question, opts.start to resume a kept draft.
  function editImage(file, opts) {
    opts = opts || {};
    return new Promise(function (resolve) {
      var url = URL.createObjectURL(file), img = new Image();
      img.onerror = function () { URL.revokeObjectURL(url); toast(T('That file is not an image this phone can open.')); resolve(null); };
      img.onload = function () {
        URL.revokeObjectURL(url);
        // The browser applies the photo's own orientation tag when it decodes it, so the preview starts the way the
        // phone's gallery shows the photo. Up to 2200 px: the working copy, in memory only.
        var max = 2200, sc = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
        var work = canvasOf(img.naturalWidth * sc, img.naturalHeight * sc);
        work.getContext('2d').drawImage(img, 0, 0, work.width, work.height);
        // Let go of the decoded original (its error handler first: clearing src would otherwise fire it).
        img.onerror = null; img.onload = null; img.removeAttribute('src');
        var st0 = { crop: { x: 0, y: 0, w: work.width, h: work.height }, orient: { r: 0, m: false }, redact: [], ann: EDT.cleanAnn((opts.annot || {}).ann) };
        var start = resumeState(opts.start, st0);
        var saving = false, ed;
        var close = function (v) { ed.remove(); freeCanvas(work); resolve(v); };
        ed = mediaEditor({
          kind: 'image', prior: opts.prior || null, title: opts.annot || opts.prior ? T('Edit image') : T('Prepare image'), declText: T('I have removed or covered every patient identifier in this image.'), saveLabel: T('Use this image'), type: opts.type, state: st0, start: start,
          isNew: !!opts.isNew, captured: !!opts.captured, keep: opts.keep ? function (s) { opts.keep(s, null); } : null,
          later: opts.later ? function () { opts.later(); close(null); } : null, discard: opts.discard || null,
          paint: function (cv, st) { var o = EDT.outSize(st.crop, st.orient, 1); if (cv.width !== Math.round(o.w) || cv.height !== Math.round(o.h)) { cv.width = Math.round(o.w); cv.height = Math.round(o.h); } EDT.drawFrame(cv.getContext('2d'), work, st, 1, null, true); },
          time: function () { return null; }, locked: function () { return saving; },
          close: close,
          save: function (st) {
            // The picture as it is now is what is saved: the tools are locked until saving ends, so an Undo during
            // encoding can never save an unredacted image under the ticked declaration.
            saving = true; ed.busy(true, T('Saving…'));
            var fin = JSON.parse(JSON.stringify(st)), hasAnn = fin.ann.length > 0;
            var outC = renderOut(work, fin, 2048, true), baseC = hasAnn ? renderOut(work, fin, 2048, false) : null;
            var thumbC = canvasOf(outC.width * Math.min(1, 360 / Math.max(outC.width, outC.height)), outC.height * Math.min(1, 360 / Math.max(outC.width, outC.height)));
            thumbC.getContext('2d').drawImage(outC, 0, 0, thumbC.width, thumbC.height);
            Promise.all([encodeBest(outC), jpegOf(thumbC, 0.72), baseC ? jpegOf(baseC, 0.9) : null]).then(function (r) {
              if (!r[0] || !r[1] || (baseC && !r[2])) throw new Error('encode');
              var w = outC.width, h = outC.height;
              [outC, baseC, thumbC].forEach(freeCanvas);
              var prov = (opts.prov || []).concat([{ on: today(), crop: JSON.stringify(fin.crop) !== JSON.stringify(st0.crop), r: fin.orient.r, m: fin.orient.m, redact: fin.redact.length, ann: fin.ann.length }]).slice(-10);
              // The orientation change made here is kept with the image on this phone (turns and a mirror only).
              close({ blob: r[0], thumb: r[1], w: w, h: h, declared: true, kind: 'image', edits: EDT.composeOrient(opts.prior, fin.orient), base: r[2] || null, annot: hasAnn ? { v: 1, ann: EDT.cleanAnn(fin.ann) } : null, prov: prov });
            }).catch(function () { saving = false; ed.fail(T('Could not prepare the image. Try again.')); });
          }
        });
      };
      img.src = url;
    });
  }

  // ---------- Clip editor: choose up to 10 seconds, play it back, adjust, redact and annotate ----------
  // The clip is re-recorded from a canvas, which drops sound and every piece of hidden file data. The same drawing
  // function makes the preview and every recorded frame, so redactions and annotations are burnt into every frame
  // they apply to, in the right place after each change. Annotations can show for the whole clip or from or until a
  // moment; they do not follow anatomy as it moves (no tracking). A saved clip keeps its annotations as data for the
  // record, but they cannot be changed later: there is no unannotated copy of a clip.
  var CLIP_MAX = 10, CLIP_MIN = 1;
  function clipMime() {
    if (!window.MediaRecorder) return null;
    var list = ['video/mp4;codecs=avc1', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'];
    for (var i = 0; i < list.length; i++) if (MediaRecorder.isTypeSupported && MediaRecorder.isTypeSupported(list[i])) return list[i];
    return null;
  }
  function clipSupported() { var c = document.createElement('canvas'); return !!(clipMime() && c.captureStream); }
  // Many recorded clips (MediaRecorder WebM files among them) carry no duration, so the player reports Infinity.
  // Seeking far past the end makes the browser find the real length. Resolves with seconds, or 0 if it cannot tell.
  function clipDuration(vid) {
    var d = vid.duration;
    if (isFinite(d) && d > 0) return Promise.resolve(d);
    return new Promise(function (ok) {
      var done = false, finish = function () {
        if (done) return; done = true; vid.removeEventListener('durationchange', check); clearTimeout(t);
        var v = vid.duration, back = function () { clearTimeout(t2); vid.removeEventListener('seeked', back); ok(isFinite(v) && v > 0 ? v : 0); }, t2 = setTimeout(back, 3000);
        // Back to the start, and wait until the first frame is there, so the first preview is not blank.
        vid.addEventListener('seeked', back); vid.currentTime = 0;
      };
      var check = function () { if (isFinite(vid.duration) && vid.duration > 0) finish(); };
      var t = setTimeout(finish, 4000);
      vid.addEventListener('durationchange', check);
      try { vid.currentTime = 1e7; } catch (e) { finish(); }
    });
  }
  // opts as for editImage (1.0.14): isNew, captured, keep, later, discard, start; opts.sel resumes a kept selection.
  function editClip(file, opts) {
    opts = opts || {};
    return new Promise(function (resolve) {
      if (file.size > 200 * 1048576) { toast(T('That clip is too large. Choose a shorter one.')); resolve(null); return; }
      var url = URL.createObjectURL(file), vid = document.createElement('video');
      vid.muted = true; vid.playsInline = true; vid.preload = 'auto'; vid.src = url; vid.setAttribute('playsinline', '');
      var opened = false;
      vid.onerror = function () { if (opened) return; URL.revokeObjectURL(url); toast(T('That file is not a clip this phone can open.')); resolve(null); };
      vid.onloadedmetadata = function () {
        var W = vid.videoWidth, H = vid.videoHeight;
        if (!W || !H) { vid.onerror(); return; }
        opened = true;
        clipDuration(vid).then(function (dur) { open(W, H, dur); });
      };
      function open(W, H, dur) {
        // dur 0: the phone could not tell the length. The selection still stops at the end of the clip.
        var known = dur > 0, total = known ? dur : CLIP_MAX;
        var startAt = 0, len = Math.min(CLIP_MAX, total), playing = false, raf = 0, busyRec = null, ed, el;
        var len0 = len, sel0 = opts.sel && isFinite(opts.sel.start) && isFinite(opts.sel.len) ? opts.sel : null;
        if (sel0) { startAt = Math.max(0, Math.min(Math.max(0, total - CLIP_MIN), sel0.start)); len = Math.max(CLIP_MIN, Math.min(CLIP_MAX, total - startAt, sel0.len)); }
        var f1 = function (n) { return (Math.round(n * 10) / 10).toFixed(1); };
        var media = '<div class="clipbar">' +
          '<div class="cb-row"><button type="button" class="tool play" data-a="play" aria-label="' + esc(T('Play the selection')) + '">' + ET.play + '</button>' +
          '<input type="range" data-scrub min="0" max="' + f1(total) + '" step="0.05" value="0" aria-label="' + esc(T('Position in the clip')) + '"><span class="cb-pos"><span data-pos>0.0</span> / <span data-total>' + (known ? f1(total) : '?') + '</span> s</span></div>' +
          '<div class="cb-sel"><label>' + esc(T('Start')) + ' <b><span data-st>' + f1(startAt) + '</span> s</b><input type="range" data-start min="0" max="' + f1(Math.max(0, total - CLIP_MIN)) + '" step="0.1" value="' + f1(startAt) + '"></label>' +
          '<label>' + esc(T('Length')) + ' <b><span data-ln>' + f1(len) + '</span> s</b><input type="range" data-len min="' + CLIP_MIN + '" max="' + f1(Math.min(CLIP_MAX, total - startAt)) + '" step="0.1" value="' + f1(len) + '"></label></div>' +
          '<p class="cb-ends">' + esc(T('Selected')) + ' <b><span data-st2>0.0</span> – <span data-en>' + f1(len) + '</span> s</b></p>' +
          '<p class="cb-sum" data-sum></p></div>';
        var st0 = { crop: { x: 0, y: 0, w: W, h: H }, orient: { r: 0, m: false }, redact: [], ann: [] }, start = resumeState(opts.start, st0);
        // Seconds into the kept selection: annotation times are stored this way, so they match the saved clip.
        var rel = function () { return Math.max(0, vid.currentTime - startAt); };
        var summary = function () {
          var end = Math.min(total, startAt + len);
          $('[data-st2]', el).textContent = f1(startAt); $('[data-en]', el).textContent = f1(end);
          $('[data-sum]', el).textContent = (known ? T('Keeps {a} s to {b} s ({n} s) of a {t} s clip.', { a: f1(startAt), b: f1(end), n: f1(end - startAt), t: f1(total) }) : T('Keeps {n} s from {a} s. This phone could not read the clip\'s full length.', { a: f1(startAt), n: f1(len) })) + (known && total > CLIP_MAX + 0.05 ? ' ' + T('Clips can be up to {m} seconds: nothing outside the selection is saved.', { m: CLIP_MAX }) : '');
        };
        var close = function (v) { stopPlay(); if (busyRec) busyRec.abort(); vid.removeAttribute('src'); vid.load(); URL.revokeObjectURL(url); ed.remove(); resolve(v); };
        ed = mediaEditor({
          kind: 'clip', title: T('Prepare clip'), declText: T('I have removed or covered every patient identifier in this clip, in every frame.'), saveLabel: T('Use this clip'), media: media, type: opts.type, state: st0, start: start,
          isNew: !!opts.isNew, captured: !!opts.captured, keep: opts.keep ? function (s) { opts.keep(s, { start: startAt, len: len }); } : null,
          later: opts.later ? function () { opts.later(); close(null); } : null, discard: opts.discard || null,
          changed: function () { return Math.abs(startAt) > 0.01 || Math.abs(len - len0) > 0.01; }, stopPlay: function () { stopPlay(); if (ed) ed.refresh(); },
          paint: function (cv, st) { var o = EDT.outSize(st.crop, st.orient, 1); if (cv.width !== Math.round(o.w) || cv.height !== Math.round(o.h)) { cv.width = Math.round(o.w); cv.height = Math.round(o.h); } EDT.drawFrame(cv.getContext('2d'), vid, st, 1, rel(), true); },
          time: rel, locked: function () { return !!busyRec; },
          onState: function () { if (el) summary(); },
          close: function (v) { close(v); },
          save: function (st) { record(JSON.parse(JSON.stringify(st))); }
        });
        el = ed.el;
        var scrub = $('[data-scrub]', el), sIn = $('[data-start]', el), lIn = $('[data-len]', el), playBtn = $('[data-a=play]', el);
        // Seeks and waits for the frame (at most 3 s, so a clip that never answers cannot hang the editor).
        var seek = function (t) { return new Promise(function (ok) { var target = Math.min(Math.max(0, t), Math.max(0, total - 0.05)); if (!vid.seeking && vid.readyState >= 2 && Math.abs(vid.currentTime - target) < 0.01) return ok(); var tm, done = function () { clearTimeout(tm); vid.removeEventListener('seeked', done); ok(); }; tm = setTimeout(done, 3000); vid.addEventListener('seeked', done); vid.currentTime = target; }); };
        var showPos = function () { scrub.value = vid.currentTime; $('[data-pos]', el).textContent = f1(vid.currentTime); };
        var stopPlay = function () { if (!playing) return; playing = false; vid.pause(); cancelAnimationFrame(raf); playBtn.innerHTML = ET.play; playBtn.setAttribute('aria-label', T('Play the selection')); };
        var playLoop = function () { ed.paint(); showPos(); if (vid.currentTime >= startAt + len - 0.02 || vid.ended) { stopPlay(); ed.refresh(); return; } raf = requestAnimationFrame(playLoop); };
        var startPlay = function () {
          var from = vid.currentTime >= startAt && vid.currentTime < startAt + len - 0.1 ? vid.currentTime : startAt;
          seek(from).then(function () { playing = true; playBtn.innerHTML = ET.pause; playBtn.setAttribute('aria-label', T('Pause')); return vid.play(); }).then(function () { raf = requestAnimationFrame(playLoop); }, function () { stopPlay(); });
        };
        playBtn.addEventListener('click', function (e) { e.stopPropagation(); if (busyRec) return; if (playing) { stopPlay(); ed.refresh(); } else startPlay(); });
        sIn.oninput = function () {
          stopPlay(); startAt = Number(sIn.value); $('[data-st]', el).textContent = f1(startAt);
          var mx = Math.max(CLIP_MIN, Math.min(CLIP_MAX, total - startAt)); lIn.max = f1(mx);
          if (len > mx) { len = mx; lIn.value = f1(mx); $('[data-ln]', el).textContent = f1(mx); }
          seek(startAt).then(function () { ed.refresh(); showPos(); });
        };
        lIn.oninput = function () { stopPlay(); len = Math.min(Number(lIn.value), Math.max(CLIP_MIN, total - startAt)); $('[data-ln]', el).textContent = f1(len); seek(Math.min(total, startAt + len) - 0.05).then(function () { ed.refresh(); showPos(); }); };
        scrub.oninput = function () { stopPlay(); seek(Number(scrub.value)).then(function () { ed.refresh(); showPos(); }); };
        function record(st) {
          stopPlay();
          var mime = clipMime();
          if (!mime) return ed.fail(T('This phone cannot prepare clips. Save a still image instead.'));
          var o1 = EDT.outSize(st.crop, st.orient, 1), k = Math.min(1, 1280 / Math.max(o1.w, o1.h)), o = EDT.outSize(st.crop, st.orient, k);
          var out = canvasOf(Math.round(o.w / 2) * 2, Math.round(o.h / 2) * 2);
          var og = out.getContext('2d');
          ed.busy(true, T('Preparing clip… {p}%', { p: 0 }));
          var save = $('[data-a=save]', el);
          var stopAt = Math.min(total, startAt + len), aborted = false, rec = null, stream = null, chunks = [], rafR = 0, lastT = -1, stallAt = 0;
          var release = function () { if (stream) stream.getTracks().forEach(function (tr) { tr.stop(); }); stream = null; };
          busyRec = { abort: function () { aborted = true; cancelAnimationFrame(rafR); try { vid.pause(); if (rec && rec.state !== 'inactive') rec.stop(); } catch (e) { /* already stopped */ } } };
          seek(startAt).then(function () {
            EDT.drawFrame(og, vid, st, k, 0, true);
            var thumbP = new Promise(function (ok) { var s = Math.min(1, 360 / Math.max(out.width, out.height)); var c = canvasOf(out.width * s, out.height * s); c.getContext('2d').drawImage(out, 0, 0, c.width, c.height); c.toBlob(ok, 'image/jpeg', 0.72); });
            stream = out.captureStream(30);
            rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 4000000 });
            rec.ondataavailable = function (e) { if (e.data && e.data.size) chunks.push(e.data); };
            var done = new Promise(function (ok, no) {
              rec.onstop = function () {
                cancelAnimationFrame(rafR);
                if (aborted) return no(new Error('cancelled'));
                var blob = new Blob(chunks, { type: mime.split(';')[0] });
                if (!blob.size) no(new Error(T('Could not prepare the clip.')));
                else if (blob.size > 12 * 1048576) no(new Error(T('The clip came out larger than 12 MB. Choose a shorter length or crop tighter.')));
                else ok(blob);
              };
              rec.onerror = function () { aborted = true; cancelAnimationFrame(rafR); try { vid.pause(); if (rec.state !== 'inactive') rec.stop(); } catch (e) { /* already stopped */ } no(new Error(T('Could not prepare the clip.'))); };
            });
            var tick = function (now) {
              if (aborted) return;
              EDT.drawFrame(og, vid, st, k, Math.max(0, vid.currentTime - startAt), true);
              var t = vid.currentTime;
              save.textContent = T('Preparing clip… {p}%', { p: Math.max(0, Math.min(99, Math.round(100 * (t - startAt) / Math.max(0.1, stopAt - startAt)))) });
              // A clip that stops advancing for 8 seconds (a decoding problem) fails rather than hanging.
              if (t !== lastT) { lastT = t; stallAt = now; } else if (stallAt && now - stallAt > 8000) { aborted = true; vid.pause(); rec.stop(); return; }
              if (t >= stopAt - 0.01 || vid.ended) { vid.pause(); rec.stop(); return; }
              rafR = requestAnimationFrame(tick);
            };
            rec.start(250);
            return vid.play().then(function () { rafR = requestAnimationFrame(tick); return Promise.all([done, thumbP]); }, function () {
              if (busyRec) busyRec.abort();
              throw new Error(T('Could not prepare the clip.'));
            });
          }).then(function (r) {
            busyRec = null; release();
            // The length actually recorded, from the clip's own clock (not the slider), so what is stored is true.
            var got = Math.max(0, Math.min(stopAt, vid.currentTime) - startAt);
            if (got < 0.5) { chunks = []; ed.fail(T('Could not prepare the clip.')); seek(startAt).then(ed.refresh); return; }
            var w = out.width, h = out.height; freeCanvas(out);
            var ann = EDT.cleanAnn(st.ann);
            close({ blob: r[0], thumb: r[1], w: w, h: h, kind: 'clip', dur: Math.round(got * 10) / 10, declared: true, edits: { r: st.orient.r, m: st.orient.m }, annot: ann.length ? { v: 1, ann: ann, burnt: true } : null, prov: [{ on: today(), crop: JSON.stringify(st.crop) !== JSON.stringify(st0.crop), r: st.orient.r, m: st.orient.m, redact: st.redact.length, ann: ann.length, from: Math.round(startAt * 10) / 10, len: Math.round(got * 10) / 10 }] });
          }, function (ex) {
            busyRec = null; chunks = []; release();
            if (ex && ex.message === 'cancelled' && !el.isConnected) return;
            // Nothing is kept from a failed or stopped preparation: the clip is not added to the scan.
            ed.fail(ex && ex.message && ex.message !== 'cancelled' ? ex.message : T('Could not prepare the clip.'));
            seek(startAt).then(ed.refresh);
          });
        }
        seek(startAt).then(function () { ed.refresh(); showPos(); summary(); });
      }
    });
  }
  // A kept draft's editor state, if it still fits this picture (the same file opens at the same size); otherwise none.
  function resumeState(s, st0) {
    if (!s || !s.crop || !s.orient) return null;
    var c = s.crop, b = st0.crop;
    if (!(c.x >= 0 && c.y >= 0 && c.w > 0 && c.h > 0 && c.x + c.w <= b.w + 0.5 && c.y + c.h <= b.h + 0.5)) return null;
    return { crop: c, orient: { r: ((Number(s.orient.r) || 0) % 4 + 4) % 4, m: !!s.orient.m }, redact: Array.isArray(s.redact) ? s.redact : [], ann: EDT.cleanAnn(s.ann) };
  }

  // ---------- Entry detail ----------
  function viewEntry(r) {
    var e = S.entries.find(function (x) { return x.id === r.arg && !x.deleted; });
    if (!e) { mount(shell({ title: T('Scan'), back: 'log' }, '<div class="empty"><p>' + esc(T('This scan is not in your logbook.')) + '</p></div>')); return; }
    var t = TYPES[e.type] || { label: e.type, fields: [] };
    var row = function (k, v) { return v == null || v === '' || (Array.isArray(v) && !v.length) ? '' : '<dt>' + esc(k) + '</dt><dd>' + esc(val(v)) + '</dd>'; };
    var f = e.findings || {};
    var so = e.signoff;
    var basis = { witnessed: T('witnessed the scan'), reviewed: T('reviewed the images'), both: T('witnessed and reviewed') };
    var rt = so && so.rating ? '<div class="rated">' + ['image', 'accuracy'].filter(function (k) { return so.rating[k]; }).map(function (k) { var q = C.qualityScale.find(function (x) { return x.id === so.rating[k]; }) || {}; return '<span class="tl-tag tl-' + so.rating[k] + '"><i></i>' + esc(T(k === 'image' ? 'Image quality' : 'Diagnostic accuracy')) + ': ' + esc(T(q.label || '')) + '</span>'; }).join('') + '</div>' : '';
    var signHtml = so ? '<div class="signbox ' + (so.status === 'confirmed' ? 'ok' : 'warn') + '"><b>' + esc(so.status === 'confirmed' ? T('Signed off') : T('Queried')) + '</b> · ' + esc(so.name) + (so.role ? ', ' + esc(so.role) : '') + (so.reg ? ' (' + esc(so.reg) + ')' : '') + ' · ' + esc(fmt(so.at)) + ' · ' + esc(so.method === 'in-person' ? T('in person') : so.method === 'dashboard' ? T('from their dashboard') : T('by link')) + (so.basis ? ' (' + esc(basis[so.basis]) + ')' : '') + (so.signatureKind === 'typed' ? ' · ' + esc(T('Typed signature')) : '') + '. ' + esc(T('Code {code}.', { code: so.code })) + (entrySigner(so) ? '<br><span class="small">' + esc(entrySigner(so)) + '</span>' : '') + rt + '</div>'
      : e.signoffVoid ? '<div class="warn">' + esc(T('Signed by {name}, then edited. Ask for sign-off again.', { name: e.signoffVoid.name })) + '</div>' : '';
    var wt = !(so && so.status === 'confirmed') && waiting(e), state = signState(e);
    if (wt && wt.returned) { var rsup = wt.returned.reason === 'more_info' ? supervisorOf(wt.returned.from) : null; signHtml = '<div class="signbox" style="border-color:var(--red-line);background:var(--red-bg)"><b style="color:var(--red)">' + esc(T('Sent back to you')) + '</b> · ' + esc(returnedText(wt.returned)) + '</div><p class="hint" style="margin:8px 0 0">' + esc(rsup ? T('Edit the scan or add images if needed, then send it back.') : T('Send it to another supervisor.')) + '</p><div class="btns" style="margin-top:8px"><button class="btn teal sm" type="button" data-resendr="' + esc(wt.code) + '">' + esc(rsup ? T('Send back to {name}', { name: rsup.name || rsup.email }) : T('Send on')) + '</button></div>'; }
    // 12 Nov 2026 (owner): a learner saw "Request sent" for a link nobody received. A link-only request says plainly that
    // Wavelength did not deliver it, and offers a linked supervisor's dashboard instead.
    else if (wt && !wt.dash) { var lsup = ((S.links || {}).supervisors || []).filter(function (s) { return s.status === 'active' && s.supervisorId; })[0]; signHtml = '<div class="signbox warn"><b>' + esc(T('Sign-off link created, not sent by Wavelength')) + '</b>. ' + esc(T('Only you can send this link, by email, WhatsApp or Teams. Wavelength cannot tell whether you sent it, and your supervisor gets nothing from Wavelength. Valid until {date}.', { date: fmt(new Date(wt.exp).toISOString()) })) + '</div>' + (lsup ? '<div class="btns" style="margin-top:10px"><button class="btn teal block" data-todash>' + esc(T('Send to {name} in the app instead', { name: lsup.name || lsup.email })) + '</button></div>' : '<p class="small" style="margin:8px 0 0"><a href="#/supervisors">' + esc(T('Link your supervisor so requests go straight to their app')) + '</a></p>'); if (lsup) setTimeout(function () { var bt = $('[data-todash]'); if (bt) bt.onclick = function () { busy(bt, true); sendDirect(e.id, lsup); }; }, 0); }
    else if (wt) signHtml = '<div class="signbox warn"><b>' + esc(T('Awaiting sign-off')) + '</b>' + (wt.name ? ' · ' + esc(wt.name) : '') + '. ' + esc(T('Request sent, valid until {date}.', { date: fmt(new Date(wt.exp).toISOString()) })) + '</div>' + (so ? '<p class="small muted" style="margin:8px 0 0">' + esc(so.status === 'query' ? T('Earlier: queried by {name}.', { name: so.name }) : T('Earlier: signed by {name}.', { name: so.name })) + '</p>' : '');
    else if (state === 'none') signHtml = '<p class="muted small" style="margin:0">' + esc(T('No sign-off needed for this scan.')) + '</p>';
    else if (!signHtml) signHtml = '<div class="signbox" style="border-color:var(--red-line);background:var(--red-bg)"><b style="color:var(--red)">' + esc(T('Not sent')) + '</b> ' + esc(T('for sign-off yet.')) + '</div>';
    var canToggle = !(so && so.status === 'confirmed') && !wt;
    signHtml += canToggle ? '<div class="btns" style="margin-top:10px">' + (state === 'none' ? '<button class="btn ghost sm" type="button" id="nsb">' + esc(T('Needs sign-off')) + '</button>' : '<a class="btn sm" href="#/signoff?e=' + esc(e.id) + '">' + esc(T('Request sign-off')) + '</a><button class="btn ghost sm" type="button" id="nsb">' + esc(T('No sign-off needed')) + '</button>') + '</div>' : '';
    var mods = [];
    myPaths().forEach(function (pid) { PATHS[pid].modules.forEach(function (m) { if (m.types.indexOf(e.type) >= 0 && (!m.filter || ENG.hit(e, m.filter))) mods.push('<span class="chip ' + ((e.exclude || []).indexOf(m.id) < 0 ? 'teal' : '') + '">' + esc(PATHS[pid].label + ' ' + T(m.label)) + ((e.exclude || []).indexOf(m.id) < 0 ? '' : ', ' + esc(T('not counted'))) + '</span>'); }); });
    var asm = S.assessments.filter(function (a) { return (a.entry_ids || []).indexOf(e.id) >= 0 && a.status === 'signed'; });
    mount(shell({ title: T(t.label), back: 'log', action: '<a class="act" href="#/edit/' + esc(e.id) + '" style="text-decoration:none">' + esc(T('Edit')) + '</a>' },
      '<div class="detail"><p class="eyebrow">' + esc(fmt(e.date, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })) + '</p>' +
      ((e.images || []).length ? '<div class="gallery" id="gal">' + e.images.map(function (im) { return '<button type="button" data-view="' + esc(im.id) + '"><img alt="' + esc(T('Scan image')) + '" data-img="' + esc(im.id) + '">' + (im.kind === 'clip' ? '<span class="play">▶</span>' : '') + '</button>'; }).join('') + '</div><div class="mstate" id="mstate"></div><p class="small muted" id="gal-away" hidden>' + esc(T('Some photos or clips of this scan are not on this device. They stay on the phone or app copy where they were added, and Wavelength cannot bring them back. If you made a backup file there, restore it here.')) + ' <a href="#/backup">' + esc(T('Back up and restore')) + '</a></p>' : '') +
      '<div class="card">' + signHtml + '</div>' +
      '<div class="card"><h3 style="margin-bottom:10px">' + esc(T('Findings')) + '</h3><dl>' + t.fields.map(function (fd) { return row(T(fd.label), f[fd.id] != null ? (typeof f[fd.id] === 'number' ? f[fd.id] + (fd.unit ? ' ' + fd.unit : '') : f[fd.id]) : null); }).join('') + row(T('Overall'), e.overall) + row(T('Image quality (your rating)'), e.quality) + '</dl></div>' +
      '<div class="card"><h3 style="margin-bottom:10px">' + esc(T('Context')) + '</h3><dl>' + row(T('Setting'), e.setting) + row(T('Age band'), e.age) + row(T('Sex'), e.sex) + '<dt>' + esc(T('Indication')) + '</dt><dd>' + esc(e.indication || '') + '</dd>' + row(T('Supervision'), supLabel(e.supervision)) + '<dt>' + esc(T('Supervisor')) + '</dt><dd>' + esc(e.supervisor || '') + '</dd></dl></div>' +
      ((e.interpretation || e.confirmation || e.impact) ? '<div class="card"><h3 style="margin-bottom:10px">' + esc(T('Interpretation and outcome')) + '</h3><dl><dt>' + esc(T('Interpretation')) + '</dt><dd>' + esc(e.interpretation || '') + '</dd>' + row(T('Confirmed by'), e.confirmation) + row(T('Agreement'), e.concordant) + '<dt>' + esc(T('Impact')) + '</dt><dd>' + esc(e.impact || '') + '</dd></dl></div>' : '') +
      (e.reflection ? '<div class="card"><h3>' + esc(T('Reflection')) + '</h3><p style="white-space:pre-wrap">' + esc(e.reflection) + '</p></div>' : '') +
      (asm.length ? '<div class="card"><h3 style="margin-bottom:8px">' + esc(T('Assessments')) + '</h3>' + asm.map(asmRow).join('') + '</div>' : '') +
      (mods.length ? '<div class="card"><h3 style="margin-bottom:8px">' + esc(T('Counts towards')) + '</h3><div class="meta" style="display:flex;flex-wrap:wrap;gap:6px">' + mods.join('') + '</div></div>' : '') +
      ((TYPES[e.type] || {}).learn ? '<a class="card dark" style="display:block;text-decoration:none" href="' + esc(TYPES[e.type].learn) + '"><p class="eyebrow" style="color:var(--teal-l)">' + esc(T('Learn more')) + '</p><h3>' + esc(T('{type} on Wavelength', { type: T(t.label) })) + '</h3><p class="muted small">' + esc(T('Free Pearls and certified Academy modules.')) + '</p></a>' : '') +
      '<div class="btns"><a class="btn teal" href="#/new?copy=' + esc(e.id) + '">' + esc(T('Another scan, same patient')) + '</a>' + '<a class="btn ghost" href="#/assess?e=' + esc(e.id) + '">' + esc(T('Use for an assessment')) + '</a><button class="btn ghost" id="shb">' + I.share + ' ' + esc(T('Share case')) + '</button><button class="btn ghost danger-text" id="delb" style="color:var(--red)">' + esc(T('Delete')) + '</button></div></div>'));
    var ms = $('#mstate');
    if (ms) shareFor(e.id).then(function (q) {
      var st = shareState(q, e);
      ms.innerHTML = '<span class="chip ' + (st.cls || '') + '">' + esc(st.label) + '</span>' + (st.retry ? ' <button class="link small" type="button" data-retryq>' + esc(T('Retry')) + '</button>' : '') + (st.link && q.link ? ' <button class="link small" type="button" data-showq>' + esc(T('Show link')) + '</button>' : '');
      var rb = $('[data-retryq]', ms); if (rb) rb.onclick = function () { busy(rb, true); runShare(q).then(function (k) { linkReady({ link: (q.link ? q.link + '.' + k : ''), images: q.files.length, dash: q.dash }, T('Please sign off {scans} in my Wavelength logbook: {link}', { scans: plural(q.scans || 1, 'ultrasound scan'), link: (q.link ? q.link + '.' + k : '') }), T('Ultrasound logbook sign-off')); }).catch(function (ex) { if (ex.share) shareFailed(q, ex, function (k) { linkReady({ link: (q.link ? q.link + '.' + k : ''), images: q.files.length, dash: q.dash }, T('Please sign off {scans} in my Wavelength logbook: {link}', { scans: plural(q.scans || 1, 'ultrasound scan'), link: (q.link ? q.link + '.' + k : '') }), T('Ultrasound logbook sign-off')); }); else { busy(rb, false); toast(ex.message, 4000); } }); };
      var sb = $('[data-showq]', ms); if (sb) sb.onclick = function () { linkReady({ link: shareLink(q), images: q.files.length, dash: q.dash }, T('Please sign off {scans} in my Wavelength logbook: {link}', { scans: plural(q.scans || 1, 'ultrasound scan'), link: shareLink(q) }), T('Ultrasound logbook sign-off')); };
    });
    var nsb = $('#nsb');
    if (nsb) nsb.onclick = function () { var d = strip(e); if (d.noSignoff) delete d.noSignoff; else d.noSignoff = true; d._dirty = true; d.updatedAt = e.updatedAt || 0; saveLocal(d).then(function () { toast(d.noSignoff ? T('Marked as no sign-off needed.') : T('Marked as needing sign-off.')); render(true); sync(); }); };
    $$('[data-img]').forEach(function (im) { getOne('images', im.dataset.img).then(function (rec) { if (rec) im.src = imgUrl(rec, true); else { im.parentNode.innerHTML = '<span class="small" style="color:#B9C4D0;padding:6px">' + esc(T('Image on another device or backup')) + '</span>'; var ga = $('#gal-away'); if (ga) ga.hidden = false; } }); });
    $$('[data-view]').forEach(function (b) { b.onclick = function () { getOne('images', b.dataset.view).then(function (rec) { if (!rec) return; var v = document.createElement('div'); v.className = 'viewer'; v.innerHTML = (isClip(rec) ? '<video src="' + imgUrl(rec) + '" controls autoplay loop muted playsinline></video>' : '<img alt="' + esc(T('Scan image')) + '" src="' + imgUrl(rec) + '">') + '<button class="btn sm light">' + esc(T('Close')) + '</button>'; v.onclick = function (ev) { if (ev.target.tagName !== 'VIDEO') v.remove(); }; document.body.appendChild(v); }); }; });
    $('#shb').onclick = function () {
      sheet('<h2>' + esc(T('Share this case')) + '</h2><p class="muted small">' + esc(T('Builds a one-page PDF of this scan for teaching, a colleague or your portfolio. Check every image and line is free of identifiers before you send it, and follow your hospital\'s policy on sharing clinical images.')) + '</p><form id="scf">' + ((e.images || []).length ? '<label class="check"><input type="checkbox" name="images" value="1" checked><span>' + esc(T('Include images (clips show their first frame)')) + '</span></label>' : '') + '<label class="check" style="margin-top:10px"><input type="checkbox" name="reflections" value="1"><span>' + esc(T('Include my reflection')) + '</span></label><label class="check" style="margin-top:10px"><input type="checkbox" required name="ok"><span>' + esc(T('I have checked this case holds no patient identifiers.')) + '</span></label><div class="btns"><button class="btn teal block">' + esc(T('Create PDF')) + '</button></div></form>', function (root) {
        $('#scf', root).addEventListener('submit', function (ev) { ev.preventDefault(); var d = formData(this); d.single = true; var b = $('button', this); busy(b, true, T('Building…')); exportPdf([e], d, []).then(function (out) { closeSheet(); deliver(out.blob, 'Wavelength-case-' + e.date + '-' + (TYPES[e.type] || {}).short + '.pdf'); }).catch(function (ex) { busy(b, false); toast(ex.message); }); });
      });
    };
    $('#delb').onclick = function () {
      sheet('<h2>' + esc(T('Delete this scan?')) + '</h2><p class="muted">' + esc(T('It leaves your logbook on every device, with its images on this phone. A sign-off on it is lost.')) + '</p><div class="btns"><button class="btn danger block" data-ok>' + esc(T('Delete scan')) + '</button><button class="btn ghost block" data-close>' + esc(T('Keep it')) + '</button></div>', function (root) {
        $('[data-ok]', root).onclick = function () { var d = { id: e.id, deleted: true, _dirty: true, updatedAt: e.updatedAt || 0 }; dropImages(e.id); saveLocal(d).then(function () { closeSheet(); toast(T('Scan deleted.')); go('log'); sync(); }); };
      });
    };
  }

  // ---------- Progress ----------
  function viewProgress(r) {
    var mine = myPaths(), pid = r.arg && PATHS[r.arg] ? r.arg : mine[0];
    var ps = pathwayStats(pid);
    var mods = ps.stats.map(function (s) {
      var tracked = s.total || s.sup || s.assessments.length || s.rules.length;
      var label = s.total ? Math.round(100 * s.main) + '%' : tracked ? s.percent + '%' : s.list.length;
      var asmBars = s.assessments.map(function (a) { return barRow(T(a.label), a.n, a.min); }).join('');
      var topics = (s.mod.topics || []).length ? '<details class="topics"><summary>' + esc(T('Curriculum topics ({n})', { n: s.mod.topics.length })) + '</summary><ul>' + s.mod.topics.map(function (t) { return '<li>' + esc(T(t)) + '</li>'; }).join('') + '</ul></details>' : '';
      return '<div class="mod ' + (tracked ? s.colour : '') + '"><div class="mod-head">' + ring(tracked ? s.frac : 1, tracked ? s.colour : 'green', label) + '<div class="grow"><h3>' + esc(T(s.mod.label)) + '</h3><p class="need">' + esc(needText(s)) + '</p></div></div>' +
        '<div class="bars">' + (s.total ? barRow(T('Scans'), s.counted, s.total) : '<div class="bar-row"><div class="lbl"><span>' + esc(T('Scans logged')) + '</span><b>' + s.list.length + '</b></div></div>') + (s.sup ? barRow(T('Directly supervised'), s.supervised, s.sup) : '') + (s.mod.reflections ? barRow(T('Reflective notes'), s.reflections, s.mod.reflections) : '') +
        s.rules.map(function (rl) { return rl.min ? barRow(T(rl.label), rl.n, rl.min) : barRow(T(rl.label), rl.n, rl.max, 'max'); }).join('') + asmBars +
        (s.list.length ? '<div class="bar-row"><div class="lbl"><span>' + esc(T('Signed off')) + '</span><b>' + esc(T('{n} of {m}', { n: s.signed, m: s.list.length })) + '</b></div></div>' : '') + '</div>' +
        (s.mod.minDays && ps.win ? '<p class="window">' + esc(T('Minimum training period {days}: {state}', { days: plural(s.mod.minDays, 'day'), state: ps.win.day >= s.mod.minDays ? T('met.') : T('{n} days to go.', { n: s.mod.minDays - ps.win.day }) })) + '</p>' : '') + topics +
        '<div class="btns" style="margin-top:10px"><a class="btn ghost sm" href="#/log?type=' + s.mod.types[0] + '">' + esc(T('See scans')) + '</a><a class="btn ghost sm" href="#/new?type=' + s.mod.types[0] + '">' + esc(T('Log one')) + '</a>' + (s.assessments.length ? '<a class="btn ghost sm" href="#/assess?p=' + pid + '&m=' + s.mod.id + '">' + esc(T('Assessment')) + '</a>' : '') + (!s.met ? '<a class="btn ghost sm" href="' + esc(learnLink(s.mod)) + '">' + esc(T('Learn')) + '</a>' : '') + (GUIDE_FOR[pid] ? '<a class="btn ghost sm" href="#/guides/' + GUIDE_FOR[pid] + '">' + esc(T('Guide')) + '</a>' : '') + '</div></div>';
    }).join('');
    var win = ps.win ? '<div class="card"><h3>' + esc(ps.pw.windowFrom === 'firstSupervised' ? T('Training window') : T('Logbook window')) + '</h3><p class="small" style="margin:0">' + esc(T('Started {start}. Complete by {end}.', { start: fmt(ps.win.start), end: fmt(ps.win.end) })) + ' ' + (ps.win.day > ps.win.days ? '<b style="color:var(--red)">' + esc(T('Window passed.')) + '</b>' : esc(T('{days} left.', { days: plural(Math.max(0, ps.win.days - ps.win.day), 'day') }))) + '</p><div class="bar ' + (ps.win.day / ps.win.days > 0.8 ? '' : 'green') + '" style="margin-top:10px"><i style="width:' + Math.min(100, 100 * ps.win.day / ps.win.days) + '%"></i></div></div>' : '';
    mount(shell({ title: T('Progress'), action: '<a class="act" href="#/targets/' + pid + '" style="text-decoration:none">' + esc(T('Targets')) + '</a>' },
      '<nav class="pw-tabs">' + mine.map(function (p) { return '<a href="#/progress/' + p + '"' + (p === pid ? ' aria-current="page"' : '') + '>' + esc(pwName(PATHS[p])) + '</a>'; }).join('') + '<a href="#/me?edit=pathways">+ ' + esc(T('Pathway')) + '</a></nav>' +
      (pid !== 'general' ? '<div class="legend"><span>' + esc(T('Under a third')) + '</span><span class="a">' + esc(T('On the way')) + '</span><span class="g">' + esc(T('Target met')) + '</span></div>' : '') + win +
      // 1.0.12: the guide for this pathway, and the whole library, one tap from Progress.
      // 1.0.14: "Guides and accreditation" is always the catalogue, whatever the primary pathway; the learner's own
      // pathway guide (sign-off and evidence requirements) is its own, separately named destination.
      '<div class="card guide-links"><a class="sv-link guide-link" data-guides="all" href="#/guides"><div class="row"><span class="gl-ic" aria-hidden="true">' + I.book + '</span><div class="grow"><h3>' + esc(T('Guides and accreditation')) + '</h3><p class="small muted" style="margin:0">' + esc(T('All of Wavelength\'s guides to accreditation and evidence, with the official sources.')) + '</p></div>' + SI.chev.replace('class="chev flip"', 'class="chev"') + '</div></a>' +
        (pid !== 'general' ? '<a class="sv-link guide-link" data-guides="mine" href="#/guides/' + guideFor(pid) + '"><div class="row"><span class="gl-ic" aria-hidden="true">' + I.target + '</span><div class="grow"><h3>' + esc(T('My accreditation pathway')) + '</h3><p class="small muted" style="margin:0">' + esc(GUIDE_FOR[pid] ? T('What {pathway} asks for, step by step: sign-off and evidence, with the official sources.', { pathway: pwName(ps.pw) }) : T('How {pathway} compares with other pathways, and its official pages.', { pathway: pwName(ps.pw) })) + '</p></div>' + SI.chev.replace('class="chev flip"', 'class="chev"') + '</div></a>' : '') + '</div>' +
      (mods || '<div class="empty"><p>' + esc(pid === 'general' ? T('Log any scan and it appears here. Tap Targets to set your own.') : T('No modules.')) + '</p><a class="btn teal" href="#/new">' + esc(T('Log a scan')) + '</a></div>') +
      '<p class="small muted" style="margin-top:18px">' + esc(ps.pw.source) + ' ' + esc(T('Targets checked {date}. Always confirm requirements with your supervisor and the current curriculum. You can adjust any target.', { date: fmt(ps.pw.checked) })) + '</p>'));
  }
  function viewTargets(r) {
    var pid = PATHS[r.arg] ? r.arg : myPaths()[0], pw = PATHS[pid], tg = profile().targets || {};
    var mods = pid === 'general' ? C.types.map(function (t) { return { id: 'gen-' + t.id, label: t.label, total: 0 }; }) : pw.modules;
    mount(shell({ title: pid === 'general' ? T('Your targets') : T('{p} targets', { p: pw.label }), back: 'progress/' + pid },
      '<p class="muted small">' + esc(pid === 'general' || !pw.modules.some(function (m) { return m.total; }) ? T('Set a target for any module. Leave blank for none.') : T('Defaults follow {p} guidance. Change one only if your supervisor or a newer curriculum sets a different number.', { p: pw.label })) + '</p><form id="tf">' +
      mods.map(function (m) { var t = tg[m.id] || {}; return '<div class="card"><h3>' + esc(T(m.label)) + '</h3><div class="two" style="margin-top:8px"><div class="field" style="margin:0"><label for="t_' + m.id + '">' + esc(T('Scans')) + (m.total ? ' (' + esc(T('default {n}', { n: m.total })) + ')' : '') + '</label><input id="t_' + m.id + '" data-m="' + m.id + '" data-k="total" type="number" min="0" inputmode="numeric" value="' + (t.total != null ? t.total : '') + '" placeholder="' + (m.total || '') + '"></div>' + (pid !== 'general' ? '<div class="field" style="margin:0"><label for="s_' + m.id + '">' + esc(T('Supervised')) + (m.supervised ? ' (' + esc(T('default {n}', { n: m.supervised })) + ')' : '') + '</label><input id="s_' + m.id + '" data-m="' + m.id + '" data-k="supervised" type="number" min="0" inputmode="numeric" value="' + (t.supervised != null ? t.supervised : '') + '" placeholder="' + (m.supervised || '') + '"></div>' : '') + '</div></div>'; }).join('') +
      (pw.windowFrom ? '<div class="card"><h3>' + esc(T('Window start')) + '</h3><p class="small muted">' + esc(pw.windowFrom === 'firstSupervised' ? T('By default your first directly supervised scan. Set it if your training started earlier.') : T('By default your first scan. Set it if your training started earlier.')) + '</p><input type="date" id="ws" value="' + esc((profile().windowStart || {})[pid] || '') + '"></div>' : '') +
      '<div class="btns"><button class="btn teal block">' + esc(T('Save targets')) + '</button><button type="button" class="btn ghost block" id="rs">' + esc(T('Reset to defaults')) + '</button></div></form>'));
    var save = function (reset) {
      var t = Object.assign({}, profile().targets || {});
      mods.forEach(function (m) { delete t[m.id]; });
      if (!reset) $$('[data-m]').forEach(function (i) { if (i.value === '') return; t[i.dataset.m] = t[i.dataset.m] || {}; t[i.dataset.m][i.dataset.k] = Number(i.value); });
      var ws = Object.assign({}, profile().windowStart || {}); if ($('#ws')) { if ($('#ws').value && !reset) ws[pid] = $('#ws').value; else delete ws[pid]; }
      saveProfile({ targets: t, windowStart: ws }).then(function () { toast(T('Targets saved.')); go('progress/' + pid); }).catch(function (ex) { toast(ex.message); });
    };
    $('#tf').addEventListener('submit', function (e) { e.preventDefault(); save(false); });
    $('#rs').onclick = function () { save(true); };
  }

  // ---------- Sign-off ----------
  function activeSupervisors() { return ((S.links || {}).supervisors || []).filter(function (s) { return s.status === 'active' && (!s.state || s.state === 'active' || s.state === 'not_verified'); }); }
  function viewSignoff(r) {
    var pre = r.q.get('e');
    var todo = live().filter(function (e) { return !(e.signoff && e.signoff.status === 'confirmed') && (!e.noSignoff || e.id === pre); }).sort(sortEntries);
    mount(shell({ title: T('Sign-off'), back: 'log' },
      '<div class="card dark"><h3>' + esc(T('Three ways to get signed off')) + '</h3><p class="muted small">' + esc(T('In person: hand your phone to your supervisor, who signs with a finger. By link: send a secure link your supervisor opens on any device. Dashboard: a supervisor linked to your account sees the request in their own app. Every sign-off gets a code anyone can verify at thewavelength.co.uk/verify.')) + '</p></div>' +
      (todo.length ? '<h2 class="sec">' + esc(T('Choose scans')) + ' <button class="link" id="selall" type="button">' + esc(T('Select all')) + '</button></h2><form id="sf">' + todo.map(function (e) {
        var t = TYPES[e.type] || { label: e.type };
        return '<label class="pathcard"><input type="checkbox" name="e" value="' + esc(e.id) + '"' + (pre === e.id ? ' checked' : '') + (e._dirty ? ' disabled' : '') + '><div class="grow"><b>' + esc(T(t.label)) + '</b><span>' + esc(fmt(e.date)) + ' · ' + esc(supLabel(e.supervision)) + (e.supervisor ? ' · ' + esc(e.supervisor) : '') + (e._dirty ? ' · ' + esc(T('syncing, try again shortly')) : '') + '</span><div style="margin-top:4px">' + statusChip(e) + '</div></div></label>';
      }).join('') + '<div class="btns" style="position:sticky;bottom:calc(var(--tab) + var(--safe-b) + 8px);background:var(--bg);padding:8px 0"><button class="btn teal" style="flex:1" type="button" data-m="person">' + esc(T('Supervisor is with me')) + '</button><button class="btn" style="flex:1" type="button" data-m="link">' + esc(T('Send a request')) + '</button></div></form>'
        : '<div class="empty"><p>' + esc(T('Nothing left to send. Every scan needing sign-off is signed off.')) + '</p></div>') +
      '<h2 class="sec">' + esc(T('Requests and history')) + '</h2><div id="hist"><p class="muted small">' + esc(T('Loading…')) + '</p></div>'));
    var sel = function () { return $$('input[name=e]:checked').map(function (i) { return i.value; }); };
    var sa = $('#selall'); if (sa) sa.onclick = function () { var boxes = $$('input[name=e]:not(:disabled)'); var on = boxes.some(function (b) { return !b.checked; }); boxes.forEach(function (b) { b.checked = on; }); };
    $$('[data-m]').forEach(function (b) { b.onclick = function () { var ids = sel(); if (!ids.length) { toast(T('Choose at least one scan.')); return; } if (!navigator.onLine) { toast(T('Sign-off needs an internet connection.')); return; } (b.dataset.m === 'person' ? signInPerson : signByLink)(ids); }; });
    api('/api/app/signoffs').then(function (res) {
      var h = $('#hist'); if (!h) return;
      var list = (res.signoffs || []); if (res.ok) setPending(list);
      h.innerHTML = list.length ? list.map(function (s) {
        var n = s.entry_ids.length, conf = Object.values(s.decisions || {}).filter(function (x) { return x === 'confirmed'; }).length;
        var st = s.status === 'signed' ? '<span class="chip green">' + esc(T('Signed')) + '</span>' : s.status === 'pending' ? (s.expires_at < Date.now() ? '<span class="chip">' + esc(T('Expired')) + '</span>' : s.returned ? '<span class="chip red">' + esc(T('Sent back to you')) + '</span>' : '<span class="chip amber">' + esc(T('Waiting')) + '</span>') : '<span class="chip">' + esc(T('Cancelled')) + '</span>';
        var how = s.method === 'in-person' ? T('In person') : s.method === 'dashboard' ? T('Dashboard') : s.supervisor_id ? T('Dashboard and link') : T('By link');
        return '<div class="card"><div class="row"><div class="grow"><b>' + esc(s.id) + '</b><p class="small muted" style="margin:2px 0 0">' + esc([plural(n, 'scan'), how, fmt(s.signed_at || s.created_at), s.supervisor_name || '', s.status === 'signed' ? T('{n} confirmed', { n: conf }) : ''].filter(Boolean).join(' · ')) + '</p></div>' + st + '</div>' + (s.status === 'signed' && s.signer ? '<p class="small muted" style="margin:6px 0 0">' + esc(signerText(s.signer)) + '</p>' : '') + (s.issuedInError ? '<div class="warn" style="margin-top:8px">' + esc(T('Marked as issued in error by Wavelength.')) + '</div>' : '') + (s.comment ? '<p class="small" style="margin:8px 0 0">“' + esc(s.comment) + '”</p>' : '') + (s.status === 'pending' && !s.returned && s.reviewState === 'under_review' ? '<p class="small" style="margin:8px 0 0">' + esc(T('Under review: your supervisor has opened this request.')) + '</p>' : '') + (s.status === 'pending' && s.returned ? '<p class="small" style="margin:8px 0 0">' + esc(returnedText(s.returned)) + '</p>' + (s.returned.reason === 'more_info' && supervisorOf(s.returned.from) ? '<p class="hint" style="margin:4px 0 0">' + esc(T('Update the scan first if they asked for changes. You can include images when you send it back.')) + '</p><div class="btns"><button class="btn teal sm" data-resend="' + esc(s.id) + '">' + esc(T('Send back to {name}', { name: supervisorOf(s.returned.from).name || supervisorOf(s.returned.from).email })) + '</button><button class="btn ghost sm" data-back="' + esc(s.id) + '">' + esc(T('Send to someone else')) + '</button></div>' : '<div class="btns"><button class="btn teal sm" data-back="' + esc(s.id) + '">' + esc(T('Send on')) + '</button></div>') : '') + (s.status === 'pending' && s.expires_at > Date.now() && !s.returned ? '<div class="btns"><button class="btn ghost sm" data-cancel="' + esc(s.id) + '">' + esc(T('Cancel request')) + '</button></div>' : '') + '</div>';
      }).join('') : '<p class="muted small">' + esc(T('No sign-offs yet.')) + '</p>';
      $$('[data-cancel]', h).forEach(function (b) { b.onclick = function () { api('/api/app/signoff/cancel', { code: b.dataset.cancel }).then(function (res) { toast(res && res.ok === false ? res.error : T('Request cancelled.')); viewSignoff(route()); }).catch(function (ex) { toast(netFail(ex) ? T('You are offline. Nothing has changed.') : ex.message, 5000); }); }; });
      $$('[data-back]', h).forEach(function (b) { b.onclick = function () { returnedSheet('signoff', b.dataset.back, T('This sign-off request')); }; });
      $$('[data-resend]', h).forEach(function (b) { b.onclick = function () {
        var so = list.find(function (x) { return x.id === b.dataset.resend; }); if (!so) return;
        var sup = supervisorOf(so.returned.from), ids = so.entry_ids.filter(function (id) { return S.entries.some(function (e) { return e.id === id && !e.deleted; }); });
        if (!ids.length) { toast(T('These scans are no longer in your logbook.')); return; }
        if (S.entries.some(function (e) { return ids.indexOf(e.id) >= 0 && e._dirty; })) { toast(T('Your changes are still syncing. Try again in a moment.')); return; }
        if (!navigator.onLine) { toast(T('Sign-off needs an internet connection.')); return; }
        signByLink(ids, { replaces: so.id, sup: sup ? sup.id : null, name: sup ? (sup.name || sup.email) : '' });
      }; });
    }).catch(function () { var bx = $('#hist'); if (bx) bx.innerHTML = '<p class="muted small">' + esc(T('Connect to the internet to see your sign-off requests.')) + '</p>'; }); // audit 12 Nov 2026: offline, say so instead of loading forever
  }
  // media (1.0.21): the scan's images, shown under its title and before the ratings, so they are seen before rating.
  // 19 Nov 2026 (owner): a supervisor signing on the dashboard or on the learner's phone saw only the type, date and a
  // short findings line, never the indication, interpretation or outcome. Both now show what the sign-off link page shows.
  function scanDetail(e) {
    var t = TYPES[e.type] || { fields: [] }, f = e.findings || {};
    var r = function (k, v, raw) { return v ? '<dt>' + esc(T(k)) + '</dt><dd>' + esc(raw ? v : val(v)) + '</dd>' : ''; };
    var findings = (t.fields || []).filter(function (fd) { var v = f[fd.id]; return v != null && v !== '' && !(Array.isArray(v) && !v.length); }).map(function (fd) { return '<dt>' + esc(T(fd.label)) + '</dt><dd>' + esc(val(f[fd.id])) + (fd.unit ? ' ' + esc(fd.unit) : '') + '</dd>'; }).join('');
    return '<div class="detail" style="margin-top:8px"><dl>' + r('Setting', e.setting) + r('Indication', e.indication, true) + findings + r('Overall', e.overall) + r('Image quality', e.quality) + r('Interpretation', e.interpretation, true) + r('Confirmed by', e.confirmation) + r('Impact', e.impact, true) + '</dl></div>';
  }
  function entryCard(e, decide, media) {
    var t = TYPES[e.type] || {};
    return '<div class="card" style="padding:12px"><div class="row"><div class="grow"><b>' + esc(T(t.label || e.type)) + '</b><p class="small muted" style="margin:2px 0 0">' + esc(fmt(e.date)) + ' · ' + esc(supLabel(e.supervision)) + '</p></div>' + (decide ? '<select aria-label="' + esc(T('Decision for {scan}', { scan: (T(t.label || e.type)) + ', ' + fmt(e.date) })) + '" data-dec="' + esc(e.id) + '" style="width:auto;min-height:40px;font-size:14px"><option value="confirmed">' + esc(T('Confirm')) + '</option><option value="query">' + esc(T('Query')) + '</option></select>' : '') + '</div>' + scanDetail(e) + (media || '') + (decide ? F.ratingHtml(C, T, e.id) : '') + '</div>';
  }
  function signoffFormHtml(pre) {
    return '<form id="pf">' + F.assessorHtml(T, pre) +
      '<div class="field"><span class="lab">' + esc(T('How you know')) + '</span><div class="seg"><input type="radio" name="basis" id="bw" value="witnessed" checked><label for="bw">' + esc(T('I watched the scan')) + '</label><input type="radio" name="basis" id="br" value="reviewed"><label for="br">' + esc(T('I reviewed the images')) + '</label><input type="radio" name="basis" id="bb" value="both"><label for="bb">' + esc(T('Both')) + '</label></div></div>' +
      (pre && pre.noEmail ? '' : '<div class="field"><label for="se">' + esc(T('Email (optional)')) + '</label><input id="se" name="email" type="email"></div>') +
      '<div class="field"><label for="sc">' + esc(T('Comment (optional)')) + '</label><textarea id="sc" name="comment" style="min-height:70px"></textarea></div>' +
      '<div class="field"><span class="lab">' + esc(T('Signature')) + '</span><canvas class="sigpad" data-sig></canvas><button type="button" class="link small" data-sigclr>' + esc(T('Clear')) + '</button></div>' +
      '<label class="check"><input type="checkbox" name="confirm" value="1" required><span>' + esc(T('I witnessed or reviewed these scans as stated, and the record above is accurate.')) + '</span></label>' +
      '<div class="err" hidden style="margin-top:12px"></div><div class="btns"><button class="btn teal block">' + esc(T('Sign off')) + '</button><button type="button" class="btn ghost block" data-close>' + esc(T('Cancel')) + '</button></div></form>';
  }
  function collectSignoff(root, f, pad) {
    var d = formData(f), err = $('.err', f);
    if (!d.name || !d.role || !d.confirm) { err.textContent = T('Enter your name and role and tick the confirmation.'); err.hidden = false; return null; }
    if (pad.empty()) { err.textContent = pad.emptyError(); err.hidden = false; return null; }
    d.signature = pad.data(); d.signatureKind = pad.kind(); d.decisions = {}; $$('[data-dec]', root).forEach(function (s) { d.decisions[s.dataset.dec] = s.value; });
    d.ratings = F.readRatings(root);
    return d;
  }
  function signInPerson(ids) {
    sheet('<h2>' + esc(T('Hand your phone to your supervisor')) + '</h2><p class="muted small">' + esc(T('{name} is asking you to confirm {scans}. Check each one, rate it if you wish, then sign below.', { name: S.account.name, scans: plural(ids.length, 'scan') })) + '</p>' + ids.map(function (id) { return entryCard(S.entries.find(function (x) { return x.id === id; }), true); }).join('') + signoffFormHtml(), function (root) {
      var f = $('#pf', root), pad = F.bindSig(root, T);
      f.addEventListener('submit', function (ev) {
        ev.preventDefault(); var d = collectSignoff(root, f, pad); if (!d) return; d.entryIds = ids;
        var b = $('button.teal', f); busy(b, true, T('Signing…'));
        api('/api/app/signoff/inperson', d).then(function (res) {
          if (!res.ok) throw new Error(res.error); closeSheet();
          return sync().then(function () { NAT.haptic('success'); sheet('<h2>' + esc(T('Signed off')) + '</h2><p>' + T('Code <b>{code}</b>. Anyone can verify it at thewavelength.co.uk/verify.', { code: esc(res.code) }) + '</p><div class="btns"><button class="btn teal block" data-close>' + esc(T('Done')) + '</button></div>'); viewSignoff(route()); rateMoment('signed'); });
        }).catch(function (ex) { busy(b, false); rateTrouble(); var err = $('.err', f); err.textContent = ex.message || T('Could not sign. Check the connection.'); err.hidden = false; });
      });
    });
  }
  // Encrypted image sharing: AES-GCM 256 on this phone, key only in the link's #fragment. The server stores ciphertext.
  function b64u(buf) { var b = new Uint8Array(buf), s = ''; for (var i = 0; i < b.length; i++) s += String.fromCharCode(b[i]); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); }
  // Encrypted uploads for a sign-off link go through a queue kept on this phone (IndexedDB 'shares'). Each file
  // retries three times with back-off; the manifest is posted only when every file is up, or when the learner chooses
  // to send without the ones that failed; an unfinished queue resumes on the next launch or reconnect. The key lives
  // only in the queue on this phone and in the link fragment, never on the server.
  function shareImages(code, sets, onStep, meta) {
    var files = [];
    sets.forEach(function (st) { st.images.forEach(function (rec, n) { files.push({ entry: st.entry, n: n, img: rec.id, w: rec.w || 0, h: rec.h || 0, kind: isClip(rec) ? 'clip' : 'image', type: isClip(rec) ? rec.blob.type : 'image/jpeg', state: 'queued' }); }); });
    var q = Object.assign({ code: code, raw: crypto.getRandomValues(new Uint8Array(32)), files: files, created: Date.now() }, meta || {});
    return put('shares', q).then(function () { return runShare(q, onStep); });
  }
  var wait = function (ms) { return new Promise(function (ok) { setTimeout(ok, ms); }); };
  function uploadOne(q, key, f, rec, tries) {
    var iv = crypto.getRandomValues(new Uint8Array(12));
    return rec.blob.arrayBuffer().then(function (buf) {
      return crypto.subtle.encrypt({ name: 'AES-GCM', iv: iv, additionalData: new TextEncoder().encode(q.code + ':' + f.entry + ':' + f.n) }, key, buf);
    }).then(function (ct) {
      var out = new Uint8Array(12 + ct.byteLength); out.set(iv, 0); out.set(new Uint8Array(ct), 12);
      return NAT.net('/api/app/signoff/image?code=' + encodeURIComponent(q.code) + '&entry=' + encodeURIComponent(f.entry) + '&n=' + f.n + (f.kind === 'clip' ? '&kind=clip' : ''), { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/octet-stream' }, body: out });
    }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (j) {
        if (r.ok && j.ok) return;
        var ex = new Error(T(j.error || 'Could not upload an image.'));
        ex.final = r.status >= 400 && r.status < 500; ex.status = r.status; throw ex;
      });
    }).catch(function (ex) {
      // Network errors and server errors retry with back-off; a refusal (too large, request closed, logged out) does not.
      if (ex.final || tries >= 3) throw ex;
      return wait(tries * tries * 1000).then(function () { return uploadOne(q, key, f, rec, tries + 1); });
    });
  }
  function runShare(q, onStep) {
    if (S.sharing && S.sharing[q.code]) return S.sharing[q.code];
    S.sharing = S.sharing || {};
    var total = q.files.length;
    var p = crypto.subtle.importKey('raw', q.raw, 'AES-GCM', false, ['encrypt']).then(function (key) {
      var chain = Promise.resolve();
      q.files.forEach(function (f) {
        if (f.state === 'done' || f.state === 'shared') return;
        chain = chain.then(function () {
          if (q.stop) return;
          if (onStep) onStep(q.files.filter(function (x) { return x.state === 'done'; }).length + 1, total);
          f.state = 'uploading'; delete f.why;
          return getOne('images', f.img).then(function (rec) {
            if (!rec) { var ex = new Error(T('The image is no longer on this phone.')); ex.final = true; throw ex; }
            return uploadOne(q, key, f, rec, 1);
          }).then(function () { f.state = 'done'; }, function (ex) {
            f.state = 'failed'; f.why = ex.message;
            if (ex.status === 401 || ex.status === 410) q.stop = ex.status; // logged out or the request closed: stop here
          }).then(function () { return put('shares', q); });
        });
      });
      return chain;
    }).then(function () {
      var failed = q.files.filter(function (f) { return f.state === 'failed' || f.state === 'uploading'; }).length;
      if (q.stop === 410) { var gone = new Error(T('This sign-off request is no longer open.')); gone.closed = true; throw gone; }
      if (failed) { var ex = new Error(T('{n} could not be uploaded.', { n: plural(failed, 'image') })); ex.share = q; ex.failed = failed; throw ex; }
      return finishShare(q);
    });
    S.sharing[q.code] = p;
    var clear = function () { delete S.sharing[q.code]; delete q.stop; };
    p.then(clear, clear);
    return p;
  }
  // Posts the manifest for every file that is up, then returns the key for the link fragment.
  function finishShare(q) {
    var list = q.files.filter(function (f) { return f.state === 'done' || f.state === 'shared'; }).map(function (f) { return { entry: f.entry, n: f.n, w: f.w, h: f.h, kind: f.kind, type: f.type }; });
    // 1.0.21: a request sent to a linked supervisor's dashboard also sends the key, so they see the images in the app.
    return api('/api/app/signoff/images', { code: q.code, images: list, declared: true, key: q.dash ? b64u(q.raw) : undefined }).then(function (j) {
      if (!j.ok) throw new Error(j.error || T('Could not share the images.'));
      q.posted = Date.now(); q.files = q.files.filter(function (f) { return f.state === 'done' || f.state === 'shared'; });
      q.files.forEach(function (f) { f.state = 'shared'; });
      return put('shares', q).then(function () { return b64u(q.raw); });
    });
  }
  function shareLink(q) { return q.link ? q.link + '.' + b64u(q.raw) : ''; }
  // After a launch, a reconnect or a sync: resume unfinished queues, and forget ones whose request has closed.
  function resumeShares() {
    if (!S.db || !S.account || !navigator.onLine || !(window.crypto && crypto.subtle)) return;
    all('shares').then(function (qs) {
      var pend = S.kv.pending || {}, open = {};
      Object.keys(pend).forEach(function (id) { open[pend[id].code] = pend[id]; });
      qs.forEach(function (q) {
        var live = open[q.code] && (!q.expires || q.expires > Date.now());
        if (!live) { if (q.posted || Date.now() - q.created > 864e5) { if (!q.closed) { q.closed = Date.now(); put('shares', q); } if (Date.now() - (q.closed || q.created) > 30 * 864e5) del('shares', q.code); } return; }
        // 13 Nov 2026: a link request that is now on a supervisor's dashboard (they opened it in the app, or it was
        // sent on to them) gets the key too, as a dashboard request does, so they see the images in the app. Without
        // it the images reached the server but the supervisor saw none.
        if (q.posted && !q.dash && open[q.code].dash && !(S.sharing && S.sharing[q.code])) {
          q.dash = true;
          finishShare(q).then(function () { toast(T('Your supervisor can now see the images in your sign-off request.'), 3500); }, function () { q.dash = false; });
          return;
        }
        if (q.posted || S.sharing && S.sharing[q.code]) return;
        if (q.files.some(function (f) { return f.state === 'failed'; })) return; // waits for the learner: retry, send without, or cancel
        runShare(q).then(function () {
          toast(T('Images for your sign-off request are uploaded.'), 3500);
          if (!document.querySelector('.sheet-bg') && !document.querySelector('form[data-dirty]')) linkReady({ link: shareLink(q), images: q.files.length, dash: q.dash }, T('Please sign off {scans} in my Wavelength logbook: {link}', { scans: plural(q.scans || 1, 'ultrasound scan'), link: shareLink(q) }), T('Ultrasound logbook sign-off'));
        }).catch(function () { /* stays queued; the scan shows what failed */ });
      });
    });
  }
  // The state of a scan's images, for the learner: on this phone only, queued, uploading, shared, failed, removed.
  function shareFor(entryId) {
    return all('shares').then(function (qs) {
      var mine = qs.filter(function (q) { return q.files.some(function (f) { return f.entry === entryId; }) || (q.entries || []).indexOf(entryId) >= 0; });
      return mine.sort(function (a, b) { return b.created - a.created; })[0] || null;
    }).catch(function () { return null; });
  }
  function shareState(q, e) {
    if (!q) return { label: T('On this phone only') };
    var pend = (S.kv.pending || {})[e.id];
    var open = pend && pend.code === q.code;
    if (q.closed || !open && q.posted) return { label: e.signoff && e.signoff.code === q.code ? T('Removed after sign-off') : T('Removed when the request closed'), cls: '' };
    var fs = q.files.filter(function (f) { return f.entry === e.id; });
    if (q.posted) return { label: T('Shared with your supervisor (encrypted, until {date})', { date: fmt(new Date(q.expires || pend.exp).toISOString()) }), cls: 'teal', link: true };
    if (fs.some(function (f) { return f.state === 'failed'; })) return { label: T('Failed: tap to retry'), cls: 'red', retry: true };
    if (S.sharing && S.sharing[q.code]) return { label: T('Uploading'), cls: 'amber' };
    return { label: T('Queued'), cls: 'amber' };
  }
  // Some files failed: try again, send without them, or cancel the request.
  function shareFailed(q, ex, done) {
    sheet('<h2>' + esc(T('Some images did not upload')) + '</h2><p>' + esc(ex.message) + '</p><p class="muted small">' + esc(T('{done} of {total} are uploaded and encrypted. Your supervisor sees nothing until you send the link.', { done: q.files.filter(function (f) { return f.state === 'done'; }).length, total: q.files.length })) + '</p><div class="err" hidden></div><div class="btns"><button class="btn teal block" data-retry>' + esc(T('Try again')) + '</button>' + (q.files.some(function (f) { return f.state === 'done'; }) ? '<button class="btn block" data-without>' + esc(T('Send without the {n} that failed', { n: ex.failed })) + '</button>' : '') + '<button class="btn ghost block" data-cancelq>' + esc(T('Cancel the request')) + '</button></div>', function (root) {
      var err = $('.err', root), btns = $$('.btns button', root);
      var run = function (b, p) { btns.forEach(function (x) { x.disabled = true; }); busy(b, true); p.then(function (k) { closeSheet(); done(k); }).catch(function (e2) { btns.forEach(function (x) { x.disabled = false; }); busy(b, false); if (e2.share) { shareFailed(e2.share, e2, done); return; } err.textContent = e2.message; err.hidden = false; }); };
      $('[data-retry]', root).onclick = function () { run(this, runShare(q, function (i, n) { $('[data-retry]', root).textContent = T('Uploading {i} of {n}…', { i: i, n: n }); })); };
      var w = $('[data-without]', root); if (w) w.onclick = function () { run(this, finishShare(q)); };
      $('[data-cancelq]', root).onclick = function () { api('/api/app/signoff/cancel', { code: q.code }).then(function (res) { return (res && res.ok === false ? Promise.resolve() : del('shares', q.code)).then(function () { return res; }); }).then(function (res) { closeSheet(); toast(res && res.ok === false ? res.error : T('Request cancelled.')); sync(); }).catch(function (ex) { toast(netFail(ex) ? T('You are offline. Nothing has changed.') : ex.message, 5000); }); };
    });
  }
  function signByLink(ids, opts) {
    opts = opts || {};
    var canShare = !!(S.me && S.me.imageShare && window.crypto && crypto.subtle);
    var clipsOk = !!(S.me && S.me.clipShare);
    var sups = activeSupervisors();
    Promise.all(ids.map(function (id) { return canShare ? imagesFor(id).then(function (im) { return { entry: id, images: im.filter(function (x) { return clipsOk || !isClip(x); }).slice(0, 12) }; }) : { entry: id, images: [] }; })).then(function (sets) {
      sets = sets.filter(function (st) { return st.images.length; });
      var count = sets.reduce(function (a, st) { return a + st.images.length; }, 0);
      var imgPart = count ? '<div class="field"><label class="check"><input type="checkbox" id="incl" checked><span>' + esc(T('Include {n} for your supervisor to review', { n: plural(count, 'image') })) + '</span></label>' +
        '<div id="inclbox"><div class="gallery" style="margin-top:8px">' + sets.map(function (st) { return st.images.map(function (rec) { return '<button type="button" disabled><img alt="" src="' + imgUrl(rec, true) + '">' + (isClip(rec) ? '<span class="play">▶</span>' : '') + '</button>'; }).join(''); }).join('') + '</div>' +
        '<p class="hint">' + esc(T('Images are encrypted before they leave this phone and only the supervisor you send them to can open them. They delete when your supervisor signs, when you cancel the request, or after 14 days.')) + '</p>' +
        '<label class="check"><input type="checkbox" id="decl"><span>' + esc(T('I have checked every image above. No patient name, number, date of birth, hospital name or other identifier remains, and sharing them follows my hospital\'s information governance policy.')) + '</span></label></div></div>' : '';
      // 29 Oct 2026 (owner): the linked supervisor first and chosen, so the request reaches their app with its images
      // and a notification (it comes with a link too). A request sent back is not pre-addressed to anyone.
      var pick = function (s, i) { return opts.sup ? String(opts.sup) === String(s.id) : !opts.replaces && i === 0; };
      var supPart = sups.length ? '<div class="field"><label for="tosup">' + esc(T('Send to')) + '</label><select id="tosup">' + sups.map(function (s, i) { return '<option value="' + s.id + '" data-uid="' + esc(s.id) + '"' + (pick(s, i) ? ' selected' : '') + '>' + esc(T('{name}\'s dashboard (and a link)', { name: s.name || s.email })) + '</option>'; }).join('') + '<option value=""' + (sups.some(pick) ? '' : ' selected') + '>' + esc(T('Only a link I send myself')) + '</option></select><p class="hint">' + esc(T('A linked supervisor sees the request in their app, with any images you include, and gets a notification.')) + '</p><p class="hint" id="linkonly" hidden>' + esc(T('With a link only, your supervisor sees the images through the link, not in their Wavelength app, and gets no notification.')) + '</p></div>' : '';
      var pendingSups = ((S.links || {}).supervisors || []).length - sups.length;
      if (pendingSups > 0) supPart += '<p class="hint">' + esc(T('Supervisors who have not yet accepted, or whose verification is still pending, do not appear here.')) + ' ' + guideLink() + '</p>';
      sheet('<h2>' + esc(opts.replaces ? T('Send back to {name}', { name: opts.name || T('your supervisor') }) : T('Request sign-off')) + '</h2><p class="muted small">' + esc(T('Your supervisor sees the record of {scans}. The link works for 14 days. Anyone with the link sees what it holds, so send it only to your supervisor.', { scans: plural(ids.length, 'scan') })) + '</p><form id="lf">' + supPart + '<div class="field"><label for="ln2">' + esc(T('Supervisor name (optional)')) + '</label><input id="ln2" name="supervisorName" type="text" value="' + esc(opts.prefillName || '') + '"></div>' + imgPart + '<div class="err" hidden></div><div class="btns"><button class="btn teal block">' + esc(T('Create request')) + '</button></div></form>', function (root) {
        var incl = $('#incl', root);
        if (incl) incl.onchange = function () { $('#inclbox', root).hidden = !incl.checked; };
        var tos = $('#tosup', root), lo = $('#linkonly', root);
        if (tos && lo) { tos.onchange = function () { lo.hidden = tos.value !== ''; }; tos.onchange(); }
        $('#lf', root).addEventListener('submit', function (ev) {
          ev.preventDefault(); var b = $('button.teal', root), err = $('.err', root); err.hidden = true;
          var withImages = !!(incl && incl.checked);
          if (withImages && !$('#decl', root).checked) { err.textContent = T('Tick the declaration, or untick Include images.'); err.hidden = false; return; }
          busy(b, true);
          var code = null, supSel = $('#tosup', root), supId = supSel ? supSel.value : '';
          var ready = function (out) { closeSheet(); linkReady(out, T('Please sign off {scans} in my Wavelength logbook: {link}', { scans: plural(ids.length, 'ultrasound scan'), link: out.link }), T('Ultrasound logbook sign-off')); viewSignoff(route()); };
          var supLink = supId ? sups.find(function (s) { return String(s.id) === supId; }) : null, t0 = Date.now();
          api('/api/app/signoff/request', { entryIds: ids, supervisorName: $('#ln2', root).value, supervisorId: supLink ? supLink.supervisorId || null : null, supervisorLink: supId || null, replaces: opts.replaces || undefined }, { timeout: 45000 }).catch(function (ex) {
            // 1.0.21 (owner, 19 Oct): the request had arrived although the answer came too late. Look before saying it failed.
            if (!ex || !ex.timeout) throw ex;
            b.textContent = T('Checking…');
            return api('/api/app/signoffs').then(function (r) {
              var hit = (r.signoffs || []).find(function (x) { return x.status === 'pending' && x.expires_at >= t0 + 14 * 864e5 - 120000 && ids.every(function (id) { return x.entry_ids.indexOf(id) >= 0; }); });
              if (!hit) throw ex;
              if (supId) return { ok: true, code: hit.id, link: '', toDashboard: true };
              return api('/api/app/signoff/cancel', { code: hit.id }).then(function () { throw ex; }); // a link we never received cannot be sent
            }, function () { throw ex; });
          }).then(function (res) {
            if (!res.ok) throw new Error(res.error);
            code = res.code;
            if (!withImages) return { link: res.link, images: 0, dash: res.toDashboard };
            return shareImages(res.code, sets, function (i, n) { b.textContent = T('Uploading {i} of {n}…', { i: i, n: n }); }, { link: res.link, dash: res.toDashboard, scans: ids.length, entries: ids, expires: Date.now() + 14 * 864e5 }).then(function (k) { return { link: res.link ? res.link + '.' + k : '', images: count, dash: res.toDashboard }; });
          }).then(ready)
            .catch(function (ex) {
              if (ex.share) { shareFailed(ex.share, ex, function (k) { ready({ link: ex.share.link ? ex.share.link + '.' + k : '', images: ex.share.files.length, dash: ex.share.dash }); }); return; }
              if (code) api('/api/app/signoff/cancel', { code: code }).then(function () { del('shares', code); });
              busy(b, false); b.textContent = T('Create request'); err.textContent = ex.message || T('Could not create the request. Check the connection.'); if (supId && ex.message) err.insertAdjacentHTML('beforeend', ' ' + guideLink()); err.hidden = false;
            });
        });
      });
    });
  }
  // 1.0.21 (owner, 20 Oct): Save and send to <name> sends at once; the declaration was ticked on the scan form.
  function sendDirect(id, sup) {
    var canShare = !!(S.me && S.me.imageShare && window.crypto && crypto.subtle), clipsOk = !!(S.me && S.me.clipShare), code = null, t0 = Date.now();
    var name = sup.name || sup.email, msg = function (out) { return T('Please sign off {scans} in my Wavelength logbook: {link}', { scans: plural(1, 'ultrasound scan'), link: out.link }); };
    toast(T('Sending to {name}…', { name: name }), 6000);
    (canShare ? imagesFor(id) : Promise.resolve([])).then(function (im) {
      var set = { entry: id, images: im.filter(function (x) { return clipsOk || !isClip(x); }).slice(0, 12) }, sets = set.images.length ? [set] : [], n = set.images.length;
      return api('/api/app/signoff/request', { entryIds: [id], supervisorName: name, supervisorId: sup.supervisorId || null, supervisorLink: sup.id }, { timeout: 45000 }).catch(function (ex) {
        if (!ex || !ex.timeout) throw ex;
        return api('/api/app/signoffs').then(function (r) {
          var hit = (r.signoffs || []).find(function (x) { return x.status === 'pending' && x.expires_at >= t0 + 14 * 864e5 - 120000 && x.entry_ids.indexOf(id) >= 0; });
          if (!hit) throw ex;
          return { ok: true, code: hit.id, link: '', toDashboard: true };
        }, function () { throw ex; });
      }).then(function (res) {
        if (!res.ok) throw new Error(res.error);
        code = res.code;
        if (!n) return { link: res.link, images: 0, dash: res.toDashboard };
        return shareImages(res.code, sets, null, { link: res.link, dash: res.toDashboard, scans: 1, entries: [id], expires: Date.now() + 14 * 864e5 }).then(function (k) { return { link: res.link ? res.link + '.' + k : '', images: n, dash: res.toDashboard }; });
      });
    }).then(function (out) { NAT.haptic('success'); linkReady(out, msg(out), T('Ultrasound logbook sign-off')); sync(); })
      .catch(function (ex) {
        if (ex && ex.share) { shareFailed(ex.share, ex, function (k) { linkReady({ link: ex.share.link ? ex.share.link + '.' + k : '', images: ex.share.files.length, dash: ex.share.dash }, msg({ link: ex.share.link ? ex.share.link + '.' + k : '' }), T('Ultrasound logbook sign-off')); }); return; }
        if (code) api('/api/app/signoff/cancel', { code: code }).then(function () { del('shares', code); });
        toast(T('Could not send it: {why}', { why: (ex && ex.message) || T('Check the connection.') }), 6000);
        signByLink([id], { sup: sup.id });
      });
  }
  function linkReady(out, msg, subject) {
    // 1.0.21: sent to a linked supervisor's dashboard: it is there now, with the images; the link is optional.
    if (out.dash) {
      var dh = '<h2>' + esc(T('Request sent')) + '</h2><div class="ok">' + esc(out.images ? T('Your supervisor sees it in their app now, with {n}. You get a notification when they reply.', { n: plural(out.images, 'image') }) : T('Your supervisor sees it in their app now. You get a notification when they reply.')) + '</div>' +
        '<div class="btns"><button class="btn teal block" data-close>' + esc(T('Done')) + '</button></div>' +
        (out.link ? '<details class="small muted" style="margin-top:12px"><summary>' + esc(T('Also send a link (optional)')) + '</summary><p>' + esc(T('Only if your supervisor prefers to open it from an email or message. Anyone with the link can sign, so send it only to your supervisor.')) + '</p><div class="btns">' + (navigator.share ? '<button class="btn block" data-share>' + esc(T('Share link')) + '</button>' : '') + '<button class="btn ghost block" data-copy>' + esc(T('Copy link')) + '</button></div></details>' : '');
      sheet(dh, function (r2) {
        var sh2 = $('[data-share]', r2); if (sh2) sh2.onclick = function () { navigator.share({ title: subject, text: msg }).catch(function () {}); };
        var cp2 = $('[data-copy]', r2); if (cp2) cp2.onclick = function () { copy(out.link); };
      });
      return;
    }
    var html = '<h2>' + esc(T('Link ready: not sent yet')) + '</h2><div class="warn">' + esc(T('Nothing has gone to your supervisor. Send them this link now. Wavelength does not send it for you.')) + '</div><p class="small muted">' + esc(T('Send the link by email, WhatsApp or Teams.')) + ' ' + esc(out.images ? T('It holds the key to {n}, so send it only to your supervisor.', { n: plural(out.images, 'encrypted image') }) : T('Anyone with the link can sign, so send it only to your supervisor.')) + '</p><div class="card" style="word-break:break-all;font-size:13px">' + esc(out.link) + '</div><div class="btns">' + (navigator.share ? '<button class="btn teal block" data-share>' + esc(T('Share link')) + '</button>' : '') + '<button class="btn block" data-copy>' + esc(T('Copy link')) + '</button><a class="btn ghost block" href="mailto:?subject=' + encodeURIComponent(subject) + '&body=' + encodeURIComponent(msg) + '">' + esc(T('Email it')) + '</a><button class="btn ghost block" data-close>' + esc(T('Done')) + '</button></div>';
    sheet(html, function (r2) {
      var sh = $('[data-share]', r2); if (sh) sh.onclick = function () { navigator.share({ title: subject, text: msg }).catch(function () {}); };
      $('[data-copy]', r2).onclick = function () { copy(out.link); };
    });
  }

  // ---------- Assessments ----------
  function kindLabel(k) { return T((KIND[k] || {}).label || k); }
  function asmRow(a) {
    var m = (PATHS[a.pathway] || { modules: [] }).modules.find(function (x) { return x.id === a.module; });
    var oc = OUTCOME[a.outcome];
    var back = a.status === 'pending' && a.returned;
    var cls = back ? 'red' : a.status !== 'signed' ? '' : a.outcome === 'competent' ? 'green' : a.outcome === 'feedback' ? 'teal' : 'amber';
    return '<div class="entry asm" data-asm="' + esc(a.id) + '"><span class="thumb">' + I.star + '</span><div class="grow"><h3>' + esc((PATHS[a.pathway] || {}).label || '') + ' · ' + esc(m ? T(m.label) : a.module) + '</h3><p>' + esc(kindLabel(a.kind)) + ' · ' + esc(fmt(a.assessed_on || a.created_at)) + (a.supervisor_name ? ' · ' + esc(a.supervisor_name) : '') + '</p><div class="meta"><span class="chip ' + cls + '">' + esc(back ? T('Sent back to you') : a.status === 'superseded' ? T('Amended') : a.status === 'signed' ? T(oc ? oc.label : a.outcome) : a.expires_at < Date.now() ? T('Expired') : T('Waiting')) + '</span></div></div></div>';
  }
  function asmDetail(a) {
    if (a.status === 'superseded') a = Object.assign({}, a, { status: 'signed' }); // shown in full, marked as amended
    var m = (PATHS[a.pathway] || { modules: [] }).modules.find(function (x) { return x.id === a.module; });
    var d = a.data || {};
    var dom = C.assessmentDomains.filter(function (x) { return (d.domains || {})[x.id]; }).map(function (x) { return '<dt>' + esc(T(x.label)) + '</dt><dd>' + esc(T(d.domains[x.id])) + '</dd>'; }).join('');
    var txt = function (k, label) { return d[k] ? '<h3 style="margin:12px 0 4px">' + esc(T(label)) + '</h3><p style="white-space:pre-wrap;margin:0">' + esc(d[k]) + '</p>' : ''; };
    sheet('<h2>' + esc(kindLabel(a.kind)) + '</h2><p class="muted small">' + esc((PATHS[a.pathway] || {}).name || '') + ' · ' + esc(m ? T(m.label) : '') + '</p>' +
      (a.status === 'signed' ? '<div class="ok"><b>' + esc(T((OUTCOME[a.outcome] || {}).label || '')) + '</b><br>' + esc(T('Assessed by {name}{role} on {date}. Code {code}.', { name: a.supervisor_name, role: a.supervisor_role ? ', ' + a.supervisor_role : '', date: fmt(a.assessed_on), code: a.id })) + '</div><div class="detail"><dl>' + (d.topic ? '<dt>' + esc(T('Focus')) + '</dt><dd>' + esc(T(d.topic)) + '</dd>' : '') + dom + '</dl></div>' + txt('strengths', 'What went well') + txt('development', 'What to develop') + txt('actions', 'Agreed actions') + (a.signature ? '<img alt="' + esc(T('Signature')) + '" src="' + a.signature + '" style="max-width:220px;background:#fff;border-radius:8px;margin-top:12px">'  + (a.signatureKind === 'typed' ? '<p class="small muted" style="margin:4px 0 0">' + esc(T('Typed signature')) + '</p>' : '') : '') + '<div class="btns"><button class="btn ghost block" data-copyas>' + esc(T('Copy verification link')) + '</button></div>'
        : a.returned ? '<p>' + esc(returnedText(a.returned)) + '</p><div class="btns">' + (a.returned.reason === 'more_info' && supervisorOf(a.returned.from) ? '<button class="btn teal block" data-resendas>' + esc(T('Send back to {name}', { name: supervisorOf(a.returned.from).name || supervisorOf(a.returned.from).email })) + '</button><button class="btn ghost block" data-backas>' + esc(T('Send to someone else')) + '</button>' : '<button class="btn teal block" data-backas>' + esc(T('Send on')) + '</button>') + '</div>'
        : '<p>' + esc(T('Waiting for your assessor.')) + '</p><div class="btns"><button class="btn ghost block" data-cancelas>' + esc(T('Cancel request')) + '</button></div>') +
      '<div class="btns"><button class="btn block" data-close>' + esc(T('Close')) + '</button></div>', function (root) {
      var c = $('[data-copyas]', root); if (c) c.onclick = function () { copy(NAT.origin + '/app/verify/?code=' + a.id); };
      asmNotes(a, root);
      var bk = $('[data-backas]', root); if (bk) bk.onclick = function () { returnedSheet('assessment', a.id, T('This assessment request')); };
      var rs = $('[data-resendas]', root); if (rs) rs.onclick = function () { busy(rs, true); api('/api/app/assessment/resend', { code: a.id }).then(function (res) { busy(rs, false); if (!res.ok) { toast(res.error || T('Something went wrong.')); return; } closeSheet(); toast(T('Sent back to their dashboard.')); loadAssessments().then(function () { render(true); }); }).catch(function () { busy(rs, false); toast(T('Could not save. Check your connection.')); }); };
      var x = $('[data-cancelas]', root); if (x) x.onclick = function () { api('/api/app/assessment/cancel', { code: a.id }).catch(function (ex) { return { ok: false, error: netFail(ex) ? T('You are offline. Nothing has changed.') : ex.message }; }).then(function (res) { closeSheet(); toast(res && res.ok === false ? res.error : T('Request cancelled.')); loadAssessments().then(function () { render(true); }); }); };
    });
  }
  // Who signed (approved supervisor, account not approved, or self-declared), and any amendment history. A supervisor
  // can amend their own dashboard assessment within 30 days: a new signed version with a reason, never an overwrite.
  var SIGNER_TEXT = { approved: 'Wavelength Verified Supervisor', account_not_approved: 'Wavelength account, not approved as a supervisor at the time of signing', self_declared: 'Self-declared (not verified by Wavelength)' };
  function signerText(sg) { return sg && SIGNER_TEXT[sg.kind] ? T(SIGNER_TEXT[sg.kind]) : ''; }
  function entrySigner(so) {
    var v = so && so.verification; if (!v) return '';
    return T(SIGNER_TEXT[v.identity !== 'wavelength_account' ? 'self_declared' : (v.approvedFor || []).length ? 'approved' : 'account_not_approved']);
  }
  var AMEND_DAYS = 30;
  function canAmend(a) {
    return a.status === 'signed' && a.method === 'dashboard' && !a.superseded_by && S.account && a.supervisor_id === S.account.id && a.learner_id !== S.account.id &&
      a.signed_at && Date.now() - Date.parse(String(a.signed_at).replace(' ', 'T') + (/Z|[+-]\d\d:?\d\d$/.test(a.signed_at) ? '' : 'Z')) < AMEND_DAYS * 864e5;
  }
  function asmNotes(a, root) {
    var ok = $('.ok', root); if (!ok || a.status !== 'signed') return;
    var bits = [];
    if (a.signer) bits.push('<p class="small" style="margin:8px 0 0"><b>' + esc(T('Signer')) + ':</b> ' + esc(signerText(a.signer)) + '</p>');
    if (a.amends) bits.push('<p class="small" style="margin:8px 0 0">' + esc(T('This corrects {code}.', { code: a.amends })) + (a.amend_reason ? ' ' + esc(T('Reason: {why}', { why: a.amend_reason })) : '') + '</p>');
    if (a.superseded_by) bits.push('<div class="warn" style="margin-top:8px">' + esc(T('Amended: see {code}.', { code: a.superseded_by })) + '</div>');
    if (a.error_note) bits.push('<div class="warn" style="margin-top:8px">' + esc(T('Marked as issued in error by Wavelength.')) + '</div>');
    ok.insertAdjacentHTML('afterend', bits.join(''));
    if (a._learner && canAmend(a)) {
      var box = document.createElement('div'); box.className = 'btns';
      box.innerHTML = '<button class="btn ghost block" type="button" data-amend>' + esc(T('Amend this assessment')) + '</button>';
      var close = $$('.btns', root).pop(); close.parentNode.insertBefore(box, close);
      $('[data-amend]', box).onclick = function () { amendAssessment(a, a._learner); };
    }
  }
  function amendAssessment(a, learnerId) {
    var m = (PATHS[a.pathway] || { modules: [] }).modules.find(function (x) { return x.id === a.module; });
    var pick = '<div class="field"><label for="amr">' + esc(T('Why are you amending it?')) + '</label><textarea id="amr" rows="3" maxlength="1000" required></textarea><p class="hint">' + esc(T('The original stays in the record, marked as amended, and its verification page points to the new one.')) + '</p></div>';
    dashAssessSheet(T('Amend {kind}', { kind: kindLabel(a.kind) }), T('Record the corrected assessment in full. {module}.', { module: ((PATHS[a.pathway] || {}).label || '') + ' ' + (m ? T(m.label) : '') }), { kind: a.kind, pick: pick },
      function (d, root) {
        var why = $('#amr', root).value.trim();
        if (why.length < 5) return Promise.resolve({ ok: false, error: T('Say why you are amending this assessment.') });
        d.code = a.id; d.reason = why; return api('/api/app/supervise/assessment/amend', d);
      }, learnerId);
  }
  function moduleOptions(sel) {
    return myPaths().filter(function (p) { return PATHS[p].modules.length; }).map(function (pid) {
      return '<optgroup label="' + esc(PATHS[pid].label) + '">' + PATHS[pid].modules.map(function (m) { var v = pid + '|' + m.id; return '<option value="' + v + '"' + (v === sel ? ' selected' : '') + '>' + esc(T(m.label)) + '</option>'; }).join('') + '</optgroup>';
    }).join('');
  }
  function defaultKind(pid, mid) { var m = PATHS[pid] && PATHS[pid].modules.find(function (x) { return x.id === mid; }); var a = m && (m.assessments || []).find(function (x) { return x.kind !== 'formative'; }); return (m && m.assessments && m.assessments[0] && m.assessments[0].kind === 'formative' ? 'formative' : a ? a.kind : 'formative'); }
  function viewAssess(r) {
    var pre = r.q.get('p') && r.q.get('m') ? r.q.get('p') + '|' + r.q.get('m') : '';
    var preE = r.q.get('e');
    var only = r.q.get('view') === 'signed';
    var list = (only ? signedAssessments() : S.assessments).slice().sort(function (a, b) { return (b.assessed_on || b.created_at || '').localeCompare(a.assessed_on || a.created_at || ''); });
    var hasMods = myPaths().some(function (p) { return PATHS[p].modules.length; });
    // From Home's Assessments count: the signed assessments it counts, first, with the filter shown.
    var hist = '<h2 class="sec" id="ahist">' + esc(T('Your assessments')) + '</h2>' + (only ? '<div class="active-f" role="status"><span class="muted small">' + esc(T('Showing')) + '</span><span class="chip teal">' + esc(T('Signed')) + ' · ' + list.length + '</span><a class="link small" href="#/assess">' + esc(T('Clear filter')) + '</a></div>' : '') + (list.length ? list.map(asmRow).join('') : '<p class="muted small">' + esc(only ? T('No signed assessments yet.') : T('None yet.')) + '</p>');
    mount(shell({ title: T('Assessments'), back: '' }, (only ? hist : '') +
      '<div class="card dark"><h3>' + esc(T('Structured assessments')) + '</h3><p class="muted small">' + esc(T('Your assessor rates preparation, image acquisition, optimisation, interpretation, clinical integration and documentation, then records an outcome and feedback. Formative assessments guide your learning. Summative, DOPS and final assessments count towards your targets when judged competent. Each one gets a code anyone can verify.')) + '</p></div>' +
      (hasMods ? '<form id="af" class="card"><h3>' + esc(T('New assessment')) + '</h3>' +
        '<div class="field"><label for="am">' + esc(T('Pathway module')) + '</label><select id="am" name="mod">' + moduleOptions(pre) + '</select></div>' +
        '<div class="field"><label for="ak">' + esc(T('Type')) + '</label><select id="ak" name="kind">' + C.assessmentKinds.map(function (k) { return '<option value="' + k.id + '">' + esc(T(k.label)) + '</option>'; }).join('') + '</select><p class="hint" id="akh"></p></div>' +
        '<div class="field"><span class="lab">' + esc(T('Scans to attach (optional)')) + '</span><div id="ascans" class="mini-list"></div></div>' +
        '<div class="field"><label for="arf">' + esc(T('Note for your assessor (optional)')) + '</label><textarea id="arf" name="learnerReflection" style="min-height:70px" placeholder="' + esc(T('What you want feedback on')) + '"></textarea></div>' +
        '<div class="btns"><button class="btn teal" type="button" data-m="person" style="flex:1">' + esc(T('Assessor is with me')) + '</button><button class="btn" type="button" data-m="link" style="flex:1">' + esc(T('Send a request')) + '</button></div></form>'
        : '<div class="card"><p class="muted small">' + esc(T('Choose a pathway with modules in Me to record assessments against it.')) + '</p><a class="btn sm" href="#/me?edit=pathways">' + esc(T('Choose pathways')) + '</a></div>') +
      (only ? '' : hist)));
    $$('[data-asm]').forEach(function (el) { el.onclick = function () { var a = S.assessments.find(function (x) { return x.id === el.dataset.asm; }); if (a) asmDetail(a); }; });
    var f = $('#af'); if (!f) return;
    var drawScans = function () {
      var v = $('#am').value.split('|'), m = PATHS[v[0]].modules.find(function (x) { return x.id === v[1]; });
      var ents = live().filter(function (e) { return m.types.indexOf(e.type) >= 0; }).sort(sortEntries).slice(0, 30);
      $('#ascans').innerHTML = ents.length ? ents.map(function (e) { return '<label class="check"><input type="checkbox" name="e" value="' + esc(e.id) + '"' + (preE === e.id ? ' checked' : '') + '><span>' + esc(T((TYPES[e.type] || {}).label || '')) + ', ' + esc(fmt(e.date)) + (e.indication ? ' · ' + esc(e.indication) : '') + '</span></label>'; }).join('') : '<p class="small muted">' + esc(T('No scans for this module yet.')) + '</p>';
      $('#ak').value = defaultKind(v[0], v[1]); kHelp();
    };
    var kHelp = function () { $('#akh').textContent = T((KIND[$('#ak').value] || {}).help || ''); };
    if (preE && !pre) { var pe = S.entries.find(function (x) { return x.id === preE; }); if (pe) { var opt = $$('#am option').find(function (o) { var v = o.value.split('|'); return PATHS[v[0]].modules.find(function (x) { return x.id === v[1]; }).types.indexOf(pe.type) >= 0; }); if (opt) $('#am').value = opt.value; } }
    $('#am').onchange = drawScans; $('#ak').onchange = kHelp; drawScans();
    $$('[data-m]', f).forEach(function (b) {
      b.onclick = function () {
        var v = $('#am').value.split('|');
        var req = { pathway: v[0], module: v[1], kind: $('#ak').value, entryIds: $$('input[name=e]:checked', f).map(function (i) { return i.value; }), learnerReflection: $('#arf').value };
        if (!navigator.onLine) { toast(T('Assessments need an internet connection.')); return; }
        if (b.dataset.m === 'person') assessInPerson(req); else assessByLink(req);
      };
    });
  }
  function assessInPerson(req) {
    var m = PATHS[req.pathway].modules.find(function (x) { return x.id === req.module; });
    sheet('<h2>' + esc(T('Hand your phone to your assessor')) + '</h2><p class="muted small">' + esc(T('{name}: {kind} for {module}.', { name: S.account.name, kind: kindLabel(req.kind), module: PATHS[req.pathway].label + ' ' + T(m.label) })) + '</p>' + req.entryIds.map(function (id) { return entryCard(S.entries.find(function (x) { return x.id === id; }), false); }).join('') +
      '<form id="asf">' + F.assessmentHtml(C, T, { kind: req.kind, topics: m.topics, learnerReflection: req.learnerReflection }) + '<div class="err" hidden style="margin-top:12px"></div><div class="btns"><button class="btn teal block">' + esc(T('Record assessment')) + '</button><button type="button" class="btn ghost block" data-close>' + esc(T('Cancel')) + '</button></div></form>', function (root) {
      var f = $('#asf', root), pad = F.bindSig(root, T);
      f.addEventListener('submit', function (ev) {
        ev.preventDefault(); var d = F.readAssessment(C, f), err = $('.err', f); err.hidden = true;
        if (!d.name || !d.role || !d.confirm) { err.textContent = T('Enter your name and role and tick the confirmation.'); err.hidden = false; return; }
        if (!d.outcome) { err.textContent = T('Choose the outcome of the assessment.'); err.hidden = false; return; }
        if (pad.empty()) { err.textContent = pad.emptyError(); err.hidden = false; return; }
        d.signature = pad.data(); d.signatureKind = pad.kind(); Object.assign(d, req);
        var b = $('button.teal', f); busy(b, true, T('Saving…'));
        api('/api/app/assessment/inperson', d).then(function (res) {
          if (!res.ok) throw new Error(res.error);
          closeSheet(); return loadAssessments().then(function () { sheet('<h2>' + esc(T('Assessment recorded')) + '</h2><p>' + T('Code <b>{code}</b>. Anyone can verify it at thewavelength.co.uk/verify.', { code: esc(res.code) }) + '</p><div class="btns"><button class="btn teal block" data-close>' + esc(T('Done')) + '</button></div>'); render(true); });
        }).catch(function (ex) { busy(b, false); err.textContent = ex.message || T('Could not save. Check the connection.'); err.hidden = false; });
      });
    });
  }
  function assessByLink(req) {
    var sups = activeSupervisors();
    sheet('<h2>' + esc(T('Request an assessment')) + '</h2><p class="muted small">' + esc(T('Your assessor completes the form from a secure link on any device, or from their dashboard if they supervise you on Wavelength. The link works for 14 days.')) + '</p><form id="rlf">' +
      (sups.length ? '<div class="field"><label for="tos">' + esc(T('Send to')) + '</label><select id="tos"><option value="">' + esc(T('A link I send myself')) + '</option>' + sups.map(function (s) { return '<option value="' + s.id + '">' + esc(T('{name}\'s dashboard (and a link)', { name: s.name || s.email })) + '</option>'; }).join('') + '</select></div>' : '') +
      '<div class="field"><label for="asn">' + esc(T('Assessor name (optional)')) + '</label><input id="asn" type="text"></div><div class="err" hidden></div><div class="btns"><button class="btn teal block">' + esc(T('Create request')) + '</button></div></form>', function (root) {
      $('#rlf', root).addEventListener('submit', function (ev) {
        ev.preventDefault(); var b = $('button', this), err = $('.err', root); busy(b, true);
        var tos = $('#tos', root);
        api('/api/app/assessment/request', Object.assign({ supervisorName: $('#asn', root).value, supervisorLink: tos ? tos.value : '' }, req)).then(function (res) {
          if (!res.ok) throw new Error(res.error);
          closeSheet(); loadAssessments().then(function () { render(true); });
          linkReady({ link: res.link, dash: res.toDashboard }, T('Please complete my ultrasound assessment on Wavelength: {link}', { link: res.link }), T('Ultrasound assessment'));
        }).catch(function (ex) { busy(b, false); err.textContent = ex.message; if (tos && tos.value && ex.message) err.insertAdjacentHTML('beforeend', ' ' + guideLink()); err.hidden = false; });
      });
    });
  }

  // ---------- Supervisors (learner side) ----------
  // ---------- Supervision relationships (1.0.12) ----------
  // The stage of each relationship comes from the server (worker/supervisor-lifecycle.js relationshipStage). Against
  // an older Worker without stages, the 1.0.11 state is mapped onto the nearest stage, so nothing claims more than
  // the server said. Each stage has a label, a plain explanation and, where there is one, what happens next.
  var STAGE = {
    awaiting_acceptance: ['amber', 'Invitation sent', 'Waiting for them to accept. They log in to Wavelength, or create a free account, with the email address you invited. A pending invitation is normal while they do this: it does not mean the invitation failed.', 'If they cannot find the email, resend it or share the message yourself.'],
    verification_not_submitted: ['amber', 'Accepted, verification not yet submitted', 'They have accepted. Before they can supervise you through Wavelength, they complete supervisor verification in their own app.', 'Nothing for you to do. Wavelength cannot say how long this takes.'],
    awaiting_professional_verification: ['amber', 'Awaiting professional verification', 'They have applied to be a Wavelength supervisor. The Wavelength team is checking their professional registration.', 'Nothing for you to do. You can keep logging scans while you wait.'],
    awaiting_approval: ['amber', 'Awaiting Wavelength approval', 'They have applied. The Wavelength team is reviewing their application and the areas they asked to supervise.', 'Nothing for you to do. You can keep logging scans while you wait.'],
    verifying: ['amber', 'Supervisor verification in progress', 'They have accepted and their supervisor verification is in progress.', 'Nothing for you to do. You can keep logging scans while you wait.'],
    approved: ['green', 'Verified Supervisor', 'Credentials and approved scope confirmed by Wavelength.', ''],
    not_verified: ['', 'Not yet verified by Wavelength', 'They can see your written records and receive your requests. A sign-off from them is recorded as from a Wavelength account not approved as a supervisor. Whether that counts is decided by your programme and its rules, not by Wavelength.', 'They can apply to become a Wavelength Verified Supervisor in their own app.'],
    paused: ['amber', 'Approval paused', 'Their Wavelength approval is not current at present, so they cannot complete verified supervision through Wavelength. Records they signed earlier keep the status they had when signed.', 'Choose another supervisor for anything urgent.'],
    unavailable: ['red', 'Not available for supervision through Wavelength at present', 'They cannot supervise through Wavelength at present. Open requests to them come back to you.', 'Please arrange another suitable supervisor.'],
    ended: ['', 'Supervision ended', 'This supervision relationship has ended.', '']
  };
  function stageOf(s) {
    if (s.stage && STAGE[s.stage]) return s.stage;
    var st = s.state || (s.status === 'active' ? 'not_verified' : 'invited');
    return { invited: 'awaiting_acceptance', verifying: 'verifying', active: 'approved', not_verified: 'not_verified', unavailable: 'unavailable', ended: 'ended' }[st] || 'not_verified';
  }
  function stageChip(stage) { var g = STAGE[stage]; return '<span class="chip ' + g[0] + '" style="white-space:normal;text-align:right;max-width:52%">' + esc(T(g[1])) + '</span>'; }
  function guideLink(label) { return '<a class="link small" href="#/guides/supervisor-verification">' + esc(label || T('How supervisor verification works')) + '</a>'; }
  // Before an invitation goes: what happens next, from the verification workflow as it is (worker/supervise.js).
  function inviteExplain() {
    return '<details class="card wv-explain"><summary>' + esc(T('What happens after I invite someone?')) + '</summary><ol class="small steps-list"><li>' + esc(T('They get an email and accept in their own Wavelength app.')) + '</li><li>' + esc(T('To become a Wavelength Verified Supervisor, they apply in the app. Wavelength checks their professional registration where it applies, and their ultrasound credentials or evidence.')) + '</li><li>' + esc(T('The Wavelength team approves them for specific areas only.')) + '</li></ol><p class="small">' + esc(T('While this happens their status shows as pending. That is expected and does not mean the invitation failed. Wavelength cannot promise how long a review takes.')) + '</p><p class="small">' + esc(T('Wavelength approval is not accreditation by RCEM, FAMUS, FUSIC or a regulator, and your programme may have its own rules about who can supervise or assess you.')) + '</p>' + guideLink() + '</details>';
  }
  function viewSupervisors(r) {
    if (r && r.arg) return viewSupervisorDetail(r.arg);
    var L2 = S.links || { supervisors: [] };
    var ended = ((S.links || {}).ended || []).filter(function (x) { return x.role === 'learner'; });
    mount(shell({ title: T('Your supervisors'), back: 'me' },
      '<div class="card dark"><h3>' + esc(T('Link your supervisors')) + '</h3><p class="muted small">' + esc(T('A linked supervisor sees your progress and your written scan records in their own Wavelength app. Images go only with a sign-off request you choose to send, encrypted, and are deleted when the request is closed, or after 14 days at most. Send sign-off and assessment requests straight to their dashboard. Remove a supervisor at any time.')) + '</p></div>' +
      (S.me && S.me.supervisor && S.me.supervisor.search ? '<form id="svsf" class="card" role="search"><div class="field listing"><label for="svq">' + esc(T('Find a Wavelength Verified Supervisor')) + '</label><input id="svq" type="search" autocomplete="off" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="svq-list" placeholder="' + esc(T('Start typing their name')) + '" aria-describedby="svq-h"><ul class="listing-list" id="svq-list" role="listbox" aria-label="' + esc(T('Find a Wavelength Verified Supervisor')) + '" hidden></ul><p class="hint" id="svq-h">' + esc(T('Shows only supervisors approved by Wavelength. Supervisors can opt out.')) + '</p></div><p class="small muted" id="svnote" aria-live="polite"></p><div id="svres"></div></form><p class="small muted" style="margin:-4px 0 12px">' + esc(T('Can\'t find them? Invite a supervisor by email.')) + '</p>' : '') +
      '<form id="addf" class="card">' + listingBox('svfind2', T('Find your supervisor in an official directory (optional)'), T('Search by name. Then enter their email to invite them: Wavelength never shows directory contact details.')) + '<div id="svpicked"></div><div class="field"><label for="se2">' + esc(T('Supervisor\'s email')) + '</label><input id="se2" type="email" required autocomplete="off" aria-describedby="se2-h"><p class="hint" id="se2-h">' + esc(svRequired() ? T('They may need checks and Wavelength approval before they can provide verified supervision. Their status shows as pending until then.') : T('They can review and sign your scans as soon as they accept. Becoming a Wavelength Verified Supervisor is optional for them.')) + '</p></div><div class="err" hidden></div><button class="btn teal sm">' + esc(T('Send invitation')) + '</button></form>' +
      inviteExplain() +
      (!S.links ? '<p class="muted small" role="status">' + esc(T('Checking…')) + '</p>' : (L2.supervisors || []).length ? '<h2 class="sec">' + esc(T('Linked and invited')) + '</h2>' + L2.supervisors.map(function (s) {
        // A verified supervisor shows the compact status only; what they are approved for is in their details.
        var stage = stageOf(s), g = STAGE[stage], vv = WLV.fromLink(s);
        if (vv.verified) return '<a class="card sv-link" href="#/supervisors/' + s.id + '" aria-label="' + esc((s.name || s.email || T('Supervisor')) + ': ' + T('Verified Supervisor') + '. ' + T('Open details')) + '"><div class="row"><div class="grow"><b>' + esc(s.name || s.email || T('Supervisor')) + '</b><p class="small muted" style="margin:2px 0 0">' + esc([s.name ? s.email : '', s.role].filter(Boolean).join(' · ')) + '</p></div></div>' + verifiedLine() + '<span class="small link-more">' + esc(T('Details and options')) + ' ' + SI.chev.replace('class="chev flip"', 'class="chev"') + '</span></a>';
        return '<a class="card sv-link" href="#/supervisors/' + s.id + '" aria-label="' + esc((s.name || s.email || T('Supervisor')) + ': ' + T(g[1]) + '. ' + T('Open details')) + '"><div class="row"><div class="grow"><b>' + esc(s.name || s.email || T('Supervisor')) + '</b><p class="small muted" style="margin:2px 0 0">' + esc([s.name ? s.email : '', s.role].filter(Boolean).join(' · ')) + '</p></div>' + stageChip(stage) + '</div><p class="small" style="margin:6px 0 0">' + esc(T(g[2])) + '</p><span class="small link-more">' + esc(T('Details and options')) + ' ' + SI.chev.replace('class="chev flip"', 'class="chev"') + '</span></a>';
      }).join('') : '<p class="muted small">' + esc(T('No supervisors linked yet.')) + '</p>') +
      (ended.length ? '<h2 class="sec">' + esc(T('Ended recently')) + '</h2><div class="card">' + ended.map(function (x) { return '<p class="small" style="margin:0 0 6px">' + esc(T('{name}: supervision ended on {date} ({who}).', { name: x.name || T('Supervisor'), date: fmt(x.endedAt), who: x.endedBy === 'you' ? T('ended by you') : x.endedBy === 'them' ? T('ended by the supervisor') : T('ended by Wavelength') })) + '</p>'; }).join('') + '<p class="small muted" style="margin:0">' + esc(T('Your scans and completed sign-offs and assessments are kept. To work with them again, send a new invitation.')) + '</p></div>' : '') +
      wvExplain() + '<div class="btns">' + guideLink() + '</div><div id="backreqs"></div>'));
    // Opening the list reads the server again if the copy is more than 30 seconds old (it re-renders once loaded).
    if (!S.links || linksStale(30e3)) loadLinks();
    returnedRequests();
    bindSupSearch();
    // Picking a listed supervisor fills in who they are; the invitation still goes to the email the learner types.
    bindListing('svfind2', function (r) {
      $('#svpicked').innerHTML = '<p class="small" role="status">' + esc(T('Selected: {name}', { name: [r.name, r.organisation].filter(Boolean).join(', ') })) + (r.onWavelength ? ' · ' + esc(T('On Wavelength')) : '') + '<br>' + esc(listingRoles(r.roles)) + '<br><span class="muted">' + esc(T('Being listed is not Wavelength approval. Enter their email below to invite them.')) + '</span></p>';
      $('#se2').focus();
    });
    // 12 Nov 2026 (owner): a learner typed "nhs.ner" and the invitation reached no one. The address the invitation goes
    // to is shown as it is typed, and a likely slip in the domain is offered back to correct, or to keep as typed.
    var keep = null, se2 = $('#se2'), to2 = document.createElement('p');
    to2.className = 'small'; to2.id = 'se2-to'; to2.setAttribute('aria-live', 'polite'); to2.hidden = true;
    var h2 = $('#se2-h'); (h2 || se2).insertAdjacentElement('afterend', to2);
    function previewTo() { var v = se2.value.trim().toLowerCase(); to2.hidden = !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v); to2.innerHTML = esc(T('The invitation goes to:')) + ' <b style="word-break:break-all">' + esc(v) + '</b>'; }
    se2.addEventListener('input', function () { keep = null; previewTo(); });
    $('#addf').addEventListener('submit', function (ev) {
      ev.preventDefault(); var form = this, b = $('button.btn.teal.sm', form) || $('button', form), err = $('.err', form); busy(b, true);
      var addr = se2.value.trim().toLowerCase();
      api('/api/app/supervisors/add', { email: addr, confirmed: keep === addr }).then(function (res) {
        if (!res.ok && res.suggest) {
          busy(b, false);
          err.innerHTML = esc(res.error) + '<div class="btns"><button type="button" class="btn teal block" data-use>' + esc(T('Use {email}', { email: res.suggest })) + '</button><button type="button" class="btn ghost block" data-keep>' + esc(T('Keep {email}', { email: addr })) + '</button></div>';
          err.hidden = false;
          $('[data-use]', err).onclick = function () { se2.value = res.suggest; keep = null; err.hidden = true; previewTo(); se2.focus(); };
          $('[data-keep]', err).onclick = function () { keep = addr; err.hidden = true; form.dispatchEvent(new Event('submit', { cancelable: true })); };
          return;
        }
        if (!res.ok) throw new Error(res.error);
        return loadLinks().then(function () { viewSupervisors(); inviteSent(addr, res); });
      }).catch(function (ex) { busy(b, false); err.textContent = netFail(ex) ? T('Could not send. Check your connection.') : ex.message; err.hidden = false; });
    });
  }
  // One supervisor, from the learner's side: status in words, what it means, dates, and the options.
  function viewSupervisorDetail(id) {
    var s = ((S.links || {}).supervisors || []).find(function (x) { return String(x.id) === String(id); });
    if (!s) {
      mount(shell({ title: T('Supervisor'), back: 'supervisors' }, '<p class="muted" role="status">' + esc(S.links ? T('This supervisor is no longer linked to you.') : T('Loading…')) + '</p>' + (S.links ? '<div class="btns"><a class="btn" href="#/supervisors">' + esc(T('Your supervisors')) + '</a></div>' : '')));
      if (!S.links) loadLinks().then(function () { if (route().name === 'supervisors' && route().arg === String(id)) viewSupervisorDetail(id); });
      return;
    }
    var stage = stageOf(s), g = STAGE[stage], vv = WLV.fromLink(s), dl = function (k, v) { return v ? '<dt>' + esc(T(k)) + '</dt><dd>' + esc(v) + '</dd>' : ''; };
    mount(shell({ title: s.name || s.email || T('Supervisor'), back: 'supervisors' },
      (vv.verified ? verifiedCard({ key: 'link' }) : '') +
      '<div class="card"><div class="row"><div class="grow"><h3>' + esc(s.name || s.email || T('Supervisor')) + '</h3><p class="small muted" style="margin:2px 0 0">' + esc([s.name ? s.email : '', s.role].filter(Boolean).join(' · ')) + '</p></div>' + (vv.verified ? '' : stageChip(stage)) + '</div>' +
      (vv.verified ? '' : '<div class="sv-stage"><p class="small"><b>' + esc(T('What this means')) + '</b><br>' + esc(T(g[2])) + '</p>' + (g[3] ? '<p class="small"><b>' + esc(T('Next')) + '</b><br>' + esc(T(g[3])) + '</p>' : '') + '</div>') +
      '<div class="detail" style="margin-top:12px"><dl>' + dl('Invited', fmt(s.invitedAt || s.since)) + dl('Accepted', s.acceptedAt ? fmt(s.acceptedAt) : s.status === 'active' ? fmt(s.since) : '') + dl('Requests waiting with them', s.pending ? String(s.pending) : '') + '</dl></div>' +
      '<div class="btns">' + (s.status === 'active' || !s.email ? '' : '<button class="btn ghost sm" data-resend="' + esc(s.email) + '">' + esc(T('Resend or share')) + '</button>') + guideLink() + '</div></div>' +
      '<h2 class="sec">' + esc(T('Supervision')) + '</h2><div class="card"><p class="small">' + esc(s.status === 'active' ? T('Removing this supervisor ends your supervision relationship with them through Wavelength.') : T('Removing this supervisor cancels the invitation.')) + '</p><div class="btns"><button class="btn ghost block danger-text" style="color:var(--red)" data-end>' + esc(s.status === 'active' ? T('Remove supervisor') : T('Cancel invitation')) + '</button></div></div>'));
    bindVerifiedInfo(document, function () { return vv; }, false);
    var rs = $('[data-resend]'); if (rs) rs.onclick = function () { var to = rs.dataset.resend; busy(rs, true); api('/api/app/supervisors/add', { email: to }).then(function (res) { busy(rs, false); if (!res.ok) { toast(res.error, 5000); return; } inviteSent(to, res); }).catch(function (ex) { busy(rs, false); toast(netFail(ex) ? T('Could not send. Check your connection.') : ex.message); }); };
    $('[data-end]').onclick = function () { endSupervision({ linkId: s.id, side: 'learner', name: s.name || s.email || T('this supervisor'), active: s.status === 'active', pending: s.pending || 0 }); };
  }
  // Ending a relationship from either side. Nothing is said to have ended until the server confirms it: offline, or
  // with no answer, the relationship is unchanged and the person is told so. The request is never queued.
  function endSupervision(o) {
    var learner = o.side === 'learner';
    var title = learner ? (o.active ? T('Remove {name}?', { name: o.name }) : T('Cancel the invitation to {name}?', { name: o.name })) : o.active ? T('End supervision of {name}?', { name: o.name }) : T('Decline the invitation from {name}?', { name: o.name });
    var points = o.active ? [
      learner ? T('Your supervision relationship with them ends, and they stop seeing your progress and written records.') : T('Your supervision relationship ends, and you stop seeing their progress and written records.'),
      T('No scan records are deleted.'),
      T('Completed sign-offs and assessments stay recorded, with the details they had when they were signed.'),
      learner ? T('They can no longer supervise you through this relationship.') : T('You can no longer supervise them through this relationship.'),
      learner ? (o.pending ? T('{n} open requests waiting with them come back to you, to send to someone else or cancel.', { n: o.pending }) : T('Any open requests waiting with them come back to you, to send to someone else or cancel.')) : T('Open requests from them come back to them, to send to someone else or cancel.'),
      T('To work together again, the learner sends a new invitation, which needs accepting again (and any approval Wavelength requires).')
    ] : [learner ? T('They will not be able to accept this invitation.') : T('The learner sees that the invitation was declined. Nothing else changes.'), T('A new invitation can be sent later.')];
    var confirmLabel = learner ? (o.active ? T('Remove supervisor') : T('Cancel invitation')) : o.active ? T('End supervision') : T('Decline invitation');
    sheet('<h2>' + esc(title) + '</h2><ul class="small end-points">' + points.map(function (x) { return '<li>' + esc(x) + '</li>'; }).join('') + '</ul><div class="err" hidden role="alert"></div><div class="btns"><button class="btn danger block" data-go>' + esc(confirmLabel) + '</button><button class="btn ghost block" data-close>' + esc(T('Keep supervision')) + '</button></div>', function (root) {
      var go2 = $('[data-go]', root), err = $('.err', root);
      if (!o.active) $('[data-close]', root).textContent = T('Go back');
      go2.onclick = function () {
        err.hidden = true;
        if (!NETR.deviceOnline(deviceNet())) { err.textContent = T('You are offline. Nothing has changed: supervision continues until you try again with a connection.'); err.hidden = false; return; }
        busy(go2, true, T('Ending…'));
        api('/api/app/supervisors/remove', { id: Number(o.linkId) }).then(function (res) {
          if (!res.ok) { busy(go2, false); err.textContent = res.notFound ? T('This supervision link was not found. It may already have ended.') : (res.error || T('Something went wrong.')); err.hidden = false; return; }
          // An older Worker answers { ok: true } only: the link list, read again, is the server's confirmation.
          return loadLinks().then(function () {
            var L3 = S.links || {}, still = (L3.supervisors || []).some(function (x) { return String(x.id) === String(o.linkId); }) || (L3.learners || []).some(function (x) { return String(x.linkId) === String(o.linkId); }) || (L3.invites || []).some(function (x) { return String(x.id) === String(o.linkId); });
            if (res.ended === false || (res.ended === undefined && still)) { busy(go2, false); err.textContent = T('Wavelength could not confirm the change. Supervision has not been ended. Try again.'); err.hidden = false; return; }
            NAT.haptic('success');
            S.sv = null;
            var when = res.link && res.link.endedAt ? fmt(res.link.endedAt) : fmt(today());
            var msg = o.active ? T('Supervision ended on {date}. Wavelength has recorded the change.', { date: when }) : learner ? T('Invitation cancelled.') : T('Invitation declined.');
            var back = learner && res.returned ? '<p class="small">' + esc(T('{n} open requests came back to you. Send them to another supervisor or cancel them under Your supervisors.', { n: res.returned })) + '</p>' : '';
            sheet('<h2>' + esc(o.active ? T('Supervision ended') : msg) + '</h2>' + (o.active ? '<div class="ok" role="status">' + esc(msg) + '</div>' : '') + back +
              (learner && o.active ? '<p class="small">' + esc(T('You can invite another supervisor at any time.')) + '</p>' : '') +
              '<div class="btns">' + (learner ? '<a class="btn teal block" href="#/supervisors" data-close>' + esc(T('Invite or choose another supervisor')) + '</a>' : '<a class="btn teal block" href="#/supervise" data-close>' + esc(T('Back to your learners')) + '</a>') + '<button class="btn ghost block" data-close>' + esc(T('Done')) + '</button></div>');
            if (learner) go('supervisors'); else go('supervise');
          });
        }).catch(function (ex) {
          busy(go2, false);
          err.textContent = netFail(ex) ? T('Could not reach Wavelength. Nothing has changed: supervision continues until you try again.') : T('Something went wrong. Supervision has not been ended.');
          err.hidden = false;
        });
      };
    });
  }

  // "How supervisor verification works": a permanent guide, written from the workflow as built (worker/supervise.js,
  // supervisor-lifecycle.js, supervisor-apply.js). The sign-off paragraph follows the live switch the server reports
  // (SUPERVISOR_APPROVAL_REQUIRED), so the guide never describes rules that are not in force.
  // Whether Wavelength approval is required before dashboard supervision (SUPERVISOR_APPROVAL_REQUIRED, as the server reports it).
  function svRequired() { return !!((S.me && S.me.supervisor && S.me.supervisor.required) || (S.links && S.links.me && S.links.me.enforced)); }
  function supervisionGuideHtml() {
    var req = svRequired();
    var sec = function (id, h, ps) { return '<section class="card guide-sec" id="g-' + id + '"><h3>' + esc(T(h)) + '</h3>' + ps.map(function (p) { return '<p class="small">' + esc(T(p)) + '</p>'; }).join('') + '</section>'; };
    return '<div class="card dark"><h3>' + esc(T('How supervisor verification works')) + '</h3><p class="muted small">' + esc(T('Five separate things: the invitation, the supervisor\'s professional registration, Wavelength\'s approval, your programme\'s own rules, and the supervision relationship itself.')) + '</p></div>' +
      sec('invite', 'Invitations', ['You invite a supervisor by email from Me, Your supervisors. They get an email from Wavelength with your name on it. The invitation link works for 30 days, and you can resend it or share a message yourself.', 'Hospital and NHS email often files a first message from a new sender as junk, so ask them to check.']) +
      sec('accept', 'Acceptance', ['Your supervisor accepts in their own Wavelength app, logged in with the email address you invited. Wavelength checks they own that address, through the invitation link or a confirmation email.', 'Until they accept, they show as "Invitation sent". That is normal.']) +
      sec('review', 'Professional credential review', ['To become a Wavelength Verified Supervisor, your supervisor applies in their app: their role, professional registration, ultrasound experience, evidence or an explanation, and the areas they want to supervise.', 'The Wavelength team checks the professional registration where one applies, and the ultrasound credentials or evidence. Holding a professional registration does not on its own make someone eligible to supervise or assess under a particular programme.']) +
      sec('approval', 'Wavelength approval', ['A Wavelength administrator decides each application. Approval covers specific pathway modules only, lasts up to 12 months, and is reviewed at every renewal. An administrator who approves their own supervisor status must record the independent evidence for it, and another administrator is asked to review it.', 'Wavelength approval is Wavelength\'s own verification. It is not accreditation or endorsement by RCEM, FAMUS, FUSIC, the GMC or any other professional body or regulator.']) +
      sec('pending', 'Pending status', ['While an invitation, an application or a check is under way, your supervisor\'s status shows what stage it has reached, such as "Awaiting professional verification" or "Awaiting Wavelength approval". Pending does not mean anything failed. Wavelength cannot promise how long a review takes.']) +
      sec('signoff', 'Sign-off eligibility', [req ? 'Sign-off and assessment requests can go to a supervisor\'s dashboard only when they are approved by Wavelength, now, for the scans or module in the request. Otherwise the app explains why and offers another supervisor or a one-off link.' : 'At present a supervisor who has accepted can receive requests on their dashboard before Wavelength approves them. Their sign-offs are recorded as from "a Wavelength account, not approved as a supervisor at the time of signing", and you see them labelled "Not yet verified by Wavelength".', 'You can always send a one-off link to someone outside Wavelength. Those records are marked as self-declared, not verified by Wavelength.', 'Whether a sign-off counts towards your accreditation is decided by your programme and its rules.']) +
      sec('scans', 'Scans you log while verification is pending', ['Keep logging. Your scans stay in your logbook, on your phone and synced, whatever happens to a supervisor\'s application.', 'You can ask for sign-off later from a supervisor who is then eligible. Wavelength does not promise that earlier scans will count retrospectively: that depends on your programme\'s rules and on your supervisor.']) +
      sec('paused', 'Rejection, pause or suspension', ['An approval pauses if the supervisor\'s registration, a required credential or their email stops being current, and ends at its review date unless renewed. A supervisor can stop by choice, and Wavelength can end an approval.', 'You are not told the supervisor\'s private reasons: you see that they are not available for supervision through Wavelength at present, and any open requests to them come back to you to send on.']) +
      sec('end', 'Ending supervision', ['Either of you can end the relationship: you from the supervisor\'s details under Your supervisors, your supervisor from your page on their dashboard. The change happens on Wavelength\'s server and the app says so only once the server confirms it. It cannot be done offline.', 'Ending supervision deletes no scans. Completed sign-offs and assessments stay recorded. Open requests come back to you.']) +
      sec('reinvite', 'Reinviting a supervisor', ['To work together again, send a new invitation. Your supervisor accepts again, and any Wavelength approval the rules require applies again. An ended relationship is never restored without both of you.']) +
      sec('history', 'Historical evidence', ['Each sign-off and assessment keeps the supervisor\'s Wavelength status as it was when they signed. Ending a relationship does not change that.', 'This is separate from a record found to be wrong: Wavelength can mark a sign-off or assessment as issued in error, and then it no longer counts as evidence. The verify page says so.']) +
      '<p class="small muted">' + esc(T('Last updated for Wavelength 1.0.12.')) + '</p>';
  }
  function viewGuideSupervision() {
    mount(shell({ title: T('Supervisor verification'), back: 'guides' }, supervisionGuideHtml()));
  }
  // ---------- Guides and accreditation (1.0.12) ----------
  // The website's guides (content/guides), bundled by build.js into guides.js and loaded only when Guides opens; kept
  // offline with the app. Each shows when it was last checked against its official sources and links to them, says
  // that it is Wavelength's guide and not an official document, and flags itself for review a year after its check.
  // The learner's own pathway comes first. Guides are in English, like the website's.
  var GUIDE_FOR = { rcem: 'rcem-ultrasound-sign-off', famus: 'famus-accreditation', fusic: 'fusic-accreditation' };
  var REVIEW_DAYS = 365;
  function guidesReady() { return window.WL_GUIDES ? Promise.resolve(window.WL_GUIDES) : loadScript('/app/guides.js?v=' + (window.WL_BUILD || '')).then(function () { return window.WL_GUIDES; }); }
  function guideOrder(list) {
    var mine = myPaths(), first = mine.map(function (p) { return GUIDE_FOR[p]; }).filter(Boolean), intl = mine.some(function (p) { return !GUIDE_FOR[p] && p !== 'general'; });
    var rank = function (g) { var i = first.indexOf(g.slug); if (i >= 0) return i; if (g.slug === 'pocus-accreditation') return intl || !first.length ? -1 : 10; if (g.slug === 'ultrasound-logbook') return 11; return 20 + (g.order || 0); };
    return list.slice().sort(function (a, b) { return rank(a) - rank(b); });
  }
  function guideFor(pid) { return GUIDE_FOR[pid] || 'pocus-accreditation'; }
  function guideCard(g, lead) {
    return '<a class="card sv-link guide-card' + (lead ? ' lead' : '') + '" href="#/guides/' + esc(g.slug) + '">' + (g.eyebrow ? '<p class="eyebrow" lang="en" dir="ltr">' + esc(g.eyebrow) + '</p>' : '') + '<h3 lang="en" dir="ltr">' + esc(g.title) + '</h3><p class="small muted" lang="en" dir="ltr">' + esc(g.summary) + '</p><p class="small guide-date">' + esc(g.reviewed ? T('Last clinically reviewed: {date}', { date: fmt(g.reviewed) }) : T('Not dated: check each organisation\'s own page')) + '</p></a>';
  }
  function viewGuides(r) {
    if (r.arg === 'supervisor-verification') return viewGuideSupervision();
    if (r.arg) return viewGuide(r.arg, r.arg2 === 'glance');
    mount(shell({ title: T('Guides'), back: 'progress' }, '<p class="muted" role="status">' + esc(T('Loading…')) + '</p>'));
    guidesReady().then(function (G) {
      if (route().name !== 'guides' || route().arg) return;
      var list = guideOrder(G.guides), lead = list[0];
      mount(shell({ title: T('Guides and accreditation'), back: 'progress' },
        '<p class="small muted">' + esc(T('Wavelength\'s guides to accreditation and evidence, with links to each body\'s own documents.')) + (LANG !== 'en' ? ' ' + esc(T('Guides are in English.')) : '') + '</p>' +
        (lead ? '<h2 class="sec">' + esc(T('For your pathway')) + '</h2>' + guideCard(lead, true) : '') +
        '<h2 class="sec">' + esc(T('All guides')) + '</h2>' + list.slice(1).map(function (g) { return guideCard(g); }).join('') +
        '<a class="card sv-link guide-card" href="#/guides/supervisor-verification"><p class="eyebrow">' + esc(T('Wavelength app')) + '</p><h3>' + esc(T('How supervisor verification works')) + '</h3><p class="small muted">' + esc(T('Invitations, checks, approval, ending supervision and what happens to your records.')) + '</p></a>' +
        '<p class="small muted">' + esc(T('This copy of the guides came with the app on {date}. Official requirements can change: each guide links to the current official documents.', { date: fmt(G.built) })) + '</p>'));
    }).catch(function (ex) { mount(shell({ title: T('Guides'), back: 'progress' }, '<div class="card"><p class="small">' + esc(ex.message) + '</p></div>')); });
  }
  // A guide's own HTML (built from the repository's Markdown) with its links made safe for the app: other guides open
  // in the app, the website opens outside the logbook, official sources open in a new window.
  function guideLinks(root, G) {
    $$('a[href]', root).forEach(function (a) {
      var h = a.getAttribute('href'), m = h.match(/^\/guides\/([a-z0-9-]+)\/(at-a-glance\/)?(#[a-z0-9-]+)?$/);
      if (m && G.guides.some(function (g) { return g.slug === m[1]; })) { a.setAttribute('href', '#/guides/' + m[1] + (m[2] ? '/glance' : '')); return; }
      if (/^https?:/i.test(h) || h.charAt(0) === '/') { a.setAttribute('target', '_blank'); a.setAttribute('rel', 'noopener noreferrer'); if (h.charAt(0) === '/') a.setAttribute('href', NAT.on ? h : NAT.origin + h); }
    });
  }
  function viewGuide(slug, glance) {
    mount(shell({ title: T('Guide'), back: 'guides' }, '<p class="muted" role="status">' + esc(T('Loading…')) + '</p>'));
    guidesReady().then(function (G) {
      var here = route(); if (here.name !== 'guides' || here.arg !== slug) return;
      var g = G.guides.find(function (x) { return x.slug === slug; });
      if (!g) { mount(shell({ title: T('Guide'), back: 'guides' }, '<div class="card"><p class="small">' + esc(T('This guide is not in this version of the app.')) + '</p><div class="btns"><a class="btn" href="#/guides">' + esc(T('All guides')) + '</a></div></div>')); return; }
      var age = g.reviewed ? daysBetween(g.reviewed, today()) : null;
      var notice = '<aside class="guide-note" role="note"><p><b>' + esc(T('Wavelength\'s guide, not an official document.')) + '</b> ' + esc(T('Requirements are set by the bodies named, and can change after this copy was made. Check the current official guidance before you rely on it, and follow your supervisor and local rules.')) + '</p>' +
        // Three dates that mean three things (October 2026): the two this copy carries, and "Source checked" only from
        // the server (guideSourceStatus), never from this device's clock.
        (g.reviewed ? '<p>' + esc(T('Last clinically reviewed: {date}', { date: fmt(g.reviewed) })) + ' · ' + esc(T('Guidance last updated: {date}', { date: fmt(g.updated && g.updated > g.reviewed ? g.updated : g.reviewed) })) + '</p>' : '<p>' + esc(T('This guide is not dated against official sources. Check each organisation\'s own page.')) + '</p>') +
        '<p data-srcline hidden></p><p data-srcnewer hidden>' + esc(T('The website has a newer version of this guide than the copy in this app. Open it on the Wavelength website, or update the app.')) + '</p>' +
        (age != null && age > REVIEW_DAYS ? '<p class="guide-due">' + esc(T('Due for review: last checked more than a year ago.')) + '</p>' : '') + (LANG !== 'en' ? '<p>' + esc(T('Guides are in English.')) + '</p>' : '') + '</aside>';
      if (glance && g.glance) {
        mount(shell({ title: g.short, back: 'guides/' + slug }, notice + '<article class="guide-body card glance" lang="en" dir="ltr">' + g.glance.html + '</article><div class="btns"><a class="btn" href="#/guides/' + esc(slug) + '">' + esc(T('Read the full guide')) + '</a></div>'));
        guideLinks($('main', app), G); guideSourceStatus(slug, g, $('main', app)); return;
      }
      var toc = (g.toc || []).length ? '<details class="card guide-toc"><summary>' + esc(T('Contents')) + '</summary><ol>' + g.toc.map(function (t) { return '<li><button type="button" class="link" data-goto="' + esc(t.id) + '">' + esc(t.label) + '</button></li>'; }).join('') + '</ol></details>' : '';
      var src = (g.sources || []).length ? '<section class="card guide-src"><h3>' + esc(T('Official sources')) + '</h3><p class="small muted">' + esc(T('Open the current version from the organisation itself:')) + '</p><ul lang="en" dir="ltr">' + g.sources.map(function (x) { return '<li><a href="' + esc(x.url) + '">' + esc(x.label) + '</a></li>'; }).join('') + '</ul></section>' : '';
      mount(shell({ title: g.short, back: 'guides' },
        '<header class="guide-head" lang="en" dir="ltr">' + (g.eyebrow ? '<p class="eyebrow">' + esc(g.eyebrow) + '</p>' : '') + '<h2 class="guide-title">' + esc(g.title) + '</h2><p class="small muted">' + esc(g.summary) + '</p>' + (g.author ? '<p class="small muted">' + esc(g.author) + '</p>' : '') + '</header>' + notice +
        (g.glance ? '<div class="btns"><a class="btn ghost sm" href="#/guides/' + esc(slug) + '/glance">' + esc(T('At a glance: one-page summary')) + '</a></div>' : '') + toc +
        '<article class="guide-body" lang="en" dir="ltr">' + g.html + '</article>' + src +
        '<div class="btns"><a class="btn ghost block" href="/guides/' + esc(slug) + '/">' + esc(T('Open on the Wavelength website')) + '</a></div>'));
      var main = $('main', app);
      guideLinks(main, G);
      guideSourceStatus(slug, g, main);
      $$('[data-goto]', main).forEach(function (b) { b.onclick = function () { var t = document.getElementById(b.dataset.goto); if (t) { scrollToField(t, true); t.setAttribute('tabindex', '-1'); t.focus({ preventScroll: true }); } }; });
    }).catch(function (ex) { mount(shell({ title: T('Guide'), back: 'guides' }, '<div class="card"><p class="small">' + esc(ex.message) + '</p></div>')); });
  }


  // Guide source status (source monitoring, October 2026). The server's dates (GET /api/app/sources/guide/<slug>),
  // shown at once from this device's last answer when there is one, labelled with the day it arrived, then replaced by
  // the live answer. Offline, or against a server without source monitoring, the stored answer (or nothing) stays:
  // the guide never waits for it. Rules in src/app/sourcestatus.js.
  function guideSourceStatus(slug, g, root) {
    var SRC = window.WLSources, line = $('[data-srcline]', root), newer = $('[data-srcnewer]', root);
    if (!SRC || !line) return;
    var box = $('[data-srcnotice]', root);
    if (!box) { box = document.createElement('div'); box.className = 'guide-note guide-src-note'; box.setAttribute('role', 'status'); box.setAttribute('data-srcnotice', ''); box.hidden = true; line.parentNode.parentNode.insertBefore(box, line.parentNode.nextSibling); }
    var paint = function (d) {
      if (!d) return;
      // One date for the guide only when every source's latest check succeeded; otherwise the date covers the sources
      // that were, and each one that failed is named with its own last successful check (sourcestatus.js).
      var text = d.checkedOn ? T('Source checked: {date}', { date: fmt(d.checkedOn) }) + (d.noChange ? ' ' + T('No changes detected during the latest check.') : '')
        : d.partial ? T('Source checked: {date} for {ok} of {total} sources.', { date: fmt(d.partial.checkedOn), ok: d.partial.ok, total: d.partial.total }) + (d.notYet ? ' ' + T('Not yet checked: {n}.', { n: d.notYet }) : '')
        : d.notChecked ? T('Official sources not yet checked automatically.') : '';
      if (text && d.cached) text += ' ' + T('Shown from this device\'s last connection, {date}.', { date: fmt(d.receivedOn) });
      line.textContent = text; line.hidden = !text;
      var bad = $('[data-srcbad]', root);
      if (!bad) { bad = document.createElement('p'); bad.setAttribute('data-srcbad', ''); bad.className = 'small'; line.parentNode.insertBefore(bad, line.nextSibling); }
      bad.innerHTML = d.unavailable.length ? esc(T('Could not be checked at the latest attempt:')) + ' ' + d.unavailable.slice(0, 3).map(function (u) { return '<a href="' + esc(u.url) + '" target="_blank" rel="noopener noreferrer" lang="en" dir="ltr">' + esc(u.name) + '</a> (' + esc(u.lastCheckedOn ? T('last checked {date}', { date: fmt(u.lastCheckedOn) }) : T('not yet checked successfully')) + ')'; }).join('; ') + (d.unavailable.length > 3 ? '; +' + (d.unavailable.length - 3) : '') : '';
      bad.hidden = !d.unavailable.length;
      if (d.pending.length) {
        var p = d.pending[0];
        box.innerHTML = '<p>' + esc(T('An official source for this guide changed on {date}. This Wavelength summary is being reviewed. Until then, check the original guidance:', { date: fmt(p.detectedOn) })) + ' <a href="' + esc(p.url) + '" target="_blank" rel="noopener noreferrer" lang="en" dir="ltr">' + esc(p.source || T('Official sources')) + '</a></p>';
        box.hidden = false;
      } else { box.hidden = true; box.innerHTML = ''; }
      if (newer) newer.hidden = !d.newer;
    };
    var stored = SRC.load(slug);
    if (stored) paint(SRC.describe(stored.guide, g, { cached: true, receivedOn: stored.receivedOn }));
    var here = function () { var r = route(); return r.name === 'guides' && r.arg === slug && line.isConnected; };
    var ask = function () {
      api('/api/app/sources/guide/' + encodeURIComponent(slug)).then(function (res) {
        if (!res || !res.ok || !res.guide) return;
        SRC.save(slug, res.guide, res.today);
        if (here()) paint(SRC.describe(res.guide, g, { cached: false }));
      }).catch(function () {
        // Offline: the stored answer stays, labelled with its day. 1.0.18: asked again, once, when the connection
        // comes back while this guide is still open (before, the live date showed only after leaving and returning).
        var again = function () { window.removeEventListener('online', again); window.removeEventListener('wl:synced', again); if (here()) ask(); };
        window.addEventListener('online', again); window.addEventListener('wl:synced', again);
      });
    };
    ask();
  }

  // Supervisor search: results come only from current approvals whose holder opted in (worker/search.js). The ref is
  // opaque; a request creates an invitation the supervisor accepts on their dashboard.
  // 15 Nov 2026 (owner): a dropdown of matching supervisors opens from the first letter typed (first or last name
  // starting with it); choosing one shows them below with More info and Ask to link. Answers are kept per query while
  // the screen is open, so typing back and forth does not search again.
  function bindSupSearch() {
    var f = $('#svsf'); if (!f) return;
    var q = $('#svq', f), list = $('#svq-list', f), note = $('#svnote', f), out = $('#svres', f), timer = 0, seq = 0, items = [], active = -1, cache = {};
    var close = function () { list.hidden = true; q.setAttribute('aria-expanded', 'false'); q.removeAttribute('aria-activedescendant'); active = -1; };
    var mark = function (i) { active = i; $$('li', list).forEach(function (li, j) { li.setAttribute('aria-selected', j === i ? 'true' : 'false'); }); if (i >= 0) { q.setAttribute('aria-activedescendant', 'svq-o' + i); var li = $('#svq-o' + i, list); if (li && li.scrollIntoView) li.scrollIntoView({ block: 'nearest' }); } else q.removeAttribute('aria-activedescendant'); };
    var meta = function (r) { return [r.role, r.specialty, r.organisation].filter(Boolean).join(' · '); };
    // The chosen supervisor: the compact status, with what they are approved for behind More info (worker/search.js).
    var pick = function (i) {
      var r = items[i]; if (!r) return;
      close(); q.value = r.name; note.textContent = '';
      out.innerHTML = '<div class="sv-result" style="padding:10px 0;border-top:1px solid var(--line)"><div class="grow"><b>' + esc(r.name) + '</b><p class="small muted" style="margin:2px 0 0">' + esc(meta(r)) + '</p>' + verifiedLine() + ' <button type="button" class="vs-more" data-vinfo="0" aria-haspopup="dialog">' + esc(T('More info')) + '</button></div><button class="btn teal sm" type="button" data-svreq="0">' + esc(T('Ask to link')) + '</button></div>';
      bindVerifiedInfo(out, function () { return { state: 'verified', verified: true, approved: r.verification && r.verification.approved ? r.verification.approved : WLV.groupsFromAreas(r.areas), reviewOn: null, pending: [], credentials: [] }; }, false);
      var b = $('[data-svreq]', out);
      b.onclick = function () {
        busy(b, true);
        api('/api/app/supervisors/request', { ref: r.ref }).then(function (j) {
          if (!j.ok) { busy(b, false); toast(j.duplicate ? T('You have already asked this supervisor.') : j.error, 5000); return; }
          toast(T('Request sent to {name}. They accept it in their Wavelength app.', { name: r.name }), 4000);
          loadLinks().then(viewSupervisors);
        }).catch(function () { busy(b, false); toast(T('Could not send. Check your connection.')); });
      };
      b.focus();
    };
    var show = function (rs) {
      items = rs;
      list.innerHTML = rs.map(function (r, i) { return '<li role="option" id="svq-o' + i + '" aria-selected="false" data-i="' + i + '"><b>' + esc(r.name) + '</b>' + (meta(r) ? '<span class="small muted">' + esc(meta(r)) + '</span>' : '') + verifiedLine() + '</li>'; }).join('');
      list.hidden = !rs.length; q.setAttribute('aria-expanded', rs.length ? 'true' : 'false'); mark(-1);
      note.textContent = rs.length ? '' : T('No approved supervisor found. Check the spelling, or invite them by email.');
      $$('li', list).forEach(function (li) { li.onmousedown = function (e) { e.preventDefault(); }; li.onclick = function () { pick(Number(li.dataset.i)); }; });
    };
    var run = function () {
      var text = q.value.trim().toLowerCase();
      if (!text) { seq++; items = []; close(); note.textContent = ''; return; }
      if (cache[text]) { show(cache[text]); return; }
      var my = ++seq;
      api('/api/app/supervisors/search?q=' + encodeURIComponent(text)).then(function (res) {
        if (my !== seq) return;
        if (!res.ok) { items = []; close(); note.textContent = res.needVerify ? T('Confirm your email address to search for supervisors.') : res.error ? T(res.error) : T('Search is not available right now.'); return; }
        cache[text] = res.results || [];
        show(cache[text]);
      }).catch(function () { if (my === seq) { items = []; close(); note.textContent = T('Could not search. Check your connection.'); } });
    };
    q.addEventListener('input', function () { clearTimeout(timer); out.innerHTML = ''; if (!q.value.trim()) { run(); return; } timer = setTimeout(run, 200); });
    q.addEventListener('keydown', function (e) {
      if (list.hidden) return;
      if (e.key === 'ArrowDown') { e.preventDefault(); mark(Math.min(items.length - 1, active + 1)); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); mark(Math.max(0, active - 1)); }
      else if (e.key === 'Enter' && active >= 0) { e.preventDefault(); pick(active); }
      else if (e.key === 'Escape') { e.preventDefault(); close(); }
    });
    q.addEventListener('focus', function () { if (items.length && q.value.trim() && !out.innerHTML) { list.hidden = false; q.setAttribute('aria-expanded', 'true'); } });
    q.addEventListener('blur', function () { setTimeout(close, 150); });
    f.addEventListener('submit', function (e) { e.preventDefault(); clearTimeout(timer); run(); });
  }
  // Sign-off and assessment requests that came back because a supervisor became unavailable.
  function returnedRequests() {
    if (!navigator.onLine) return;
    Promise.all([api('/api/app/signoffs'), loadAssessments().then(function () { return S.assessments; }, function () { return S.assessments; })]).then(function (r) {
      var box = $('#backreqs'); if (!box) return;
      var so = ((r[0] || {}).signoffs || []).filter(function (x) { return x.status === 'pending' && x.returned; });
      var as = (r[1] || []).filter(function (x) { return x.status === 'pending' && x.returned; });
      if (!so.length && !as.length) { box.innerHTML = ''; return; }
      box.innerHTML = '<h2 class="sec">' + esc(T('Requests that came back to you')) + '</h2>' +
        so.map(function (x) { return '<div class="card"><div class="row"><div class="grow"><b>' + esc(T('Sign-off request')) + '</b><p class="small muted" style="margin:2px 0 0">' + esc(plural(x.entry_ids.length, 'scan') + ' · ' + fmt(x.created_at)) + '</p></div><button class="btn teal sm" data-back="signoff:' + esc(x.id) + '">' + esc(T('Send on')) + '</button></div></div>'; }).join('') +
        as.map(function (x) { return '<div class="card"><div class="row"><div class="grow"><b>' + esc(kindLabel(x.kind)) + '</b><p class="small muted" style="margin:2px 0 0">' + esc(((PATHS[x.pathway] || {}).label || '') + ' · ' + fmt(x.created_at)) + '</p></div><button class="btn teal sm" data-back="assessment:' + esc(x.id) + '">' + esc(T('Send on')) + '</button></div></div>'; }).join('');
      $$('[data-back]', box).forEach(function (b) { b.onclick = function () { var v = b.dataset.back.split(':'); returnedSheet(v[0], v[1], v[0] === 'assessment' ? T('This assessment request') : T('This sign-off request')); }; });
    }).catch(function () { /* offline */ });
  }

  // After an invitation: hospital email (NHSmail and others) often files a first message from a new sender as junk, so
  // say so, and give the learner a message to send themselves by WhatsApp, Teams or text. That link carries no token:
  // the supervisor signs in with the invited email and finds the invitation waiting on their dashboard.
  function inviteSent(to, res) {
    var me = S.account || {};
    var link = NAT.origin + '/app/#/supervise';
    var msg = T('Hello, I use the free Wavelength ultrasound logbook and have added you as my supervisor. Open {link} and log in, or create a free account, with {email}. My invitation is waiting there. Thank you, {name}', { link: link, email: to, name: me.name || '' });
    var head = res.emailed ? T('Invitation sent to {email}.', { email: to }) : T('Invitation saved for {email}, but the email did not go out. Send the message below instead.', { email: to });
    // 13 Nov 2026 (first-use audit Q15): the same words whether or not an account uses the address, so the sheet never
    // reveals who has an account. A typing slip is still the usual reason an invitation goes missing.
    head += ' ' + T('It reaches only that exact address. If your supervisor does not receive it, check the spelling, and remove and re-add them if it is wrong.');
    sheet('<h2>' + esc(T('Invitation sent')) + '</h2><div class="' + (res.emailed ? 'ok' : 'warn') + '">' + esc(head) + '</div>' +
      '<p class="small">' + esc(svRequired() ? T('Their status shows as pending until they accept, and while any checks and Wavelength approval are under way. That is expected.') : T('Their status shows as pending until they accept. That is expected.')) + ' ' + guideLink() + '</p>' +
      '<p class="small">' + esc(T('Hospital and NHS email often puts a first message from a new sender in junk. Ask your supervisor to check their junk folder and mark the email as Not junk, so later sign-off requests reach their inbox.')) + '</p>' +
      '<p class="small muted">' + esc(T('Or send them this message yourself by WhatsApp, Teams or text:')) + '</p><div class="card small" style="white-space:pre-wrap">' + esc(msg) + '</div>' +
      '<div class="btns">' + (navigator.share ? '<button class="btn teal block" data-share>' + esc(T('Share message')) + '</button>' : '') + '<button class="btn block" data-copy>' + esc(T('Copy message')) + '</button><button class="btn ghost block" data-close>' + esc(T('Done')) + '</button></div>',
    function (r2) {
      var sh = $('[data-share]', r2); if (sh) sh.onclick = function () { navigator.share({ title: T('Wavelength supervision request'), text: msg }).catch(function () {}); };
      $('[data-copy]', r2).onclick = function () { copy(msg, T('Message copied.')); };
    });
  }

  // ---------- Supervisor dashboard ----------
  function viewSupervise(r) {
    if (r.arg) return viewSupervisedLearner(r.arg, r);
    var L2 = S.links;
    if (!L2) { mount(shell({ title: T('Supervising'), back: '' }, '<p class="muted">' + esc(T('Loading…')) + '</p>')); loadLinks(); return; }
    var me = L2.me || {}, cur = me.standing === 'active' || me.standing === 'renewal_review';
    var banner = me.enforced && !cur ? '<div class="card"><h3>' + esc(T('Wavelength supervisor status')) + ': ' + esc(T(SV_STANDING[me.standing] || me.standing || '')) + '</h3><p class="muted small">' + esc(me.standing === 'applying' ? T('Your application is being reviewed. Your learners can send you requests once you are approved.') : T('You need a current Wavelength supervisor approval to sign off and assess through your dashboard.')) + '</p>' + (me.apply ? '<div class="btns"><a class="btn teal sm" href="#/supervisor">' + esc(me.standing === 'none' ? T('Become a Wavelength supervisor') : T('See your status')) + '</a></div>' : '') + '</div>'
      : '';
    // Road to #1, 13 Nov 2026 (first-use audit Q2): with approval optional, say first that they can sign today; the offer
    // to apply sits below the learner list, and the honest "Not yet verified" label on records is unchanged.
    var optional = !me.enforced && me.apply && me.standing === 'none' ? '<div class="card"><p class="small"><b>' + esc(T('You can review and sign straight away.')) + '</b> ' + esc(T('Becoming a Wavelength Verified Supervisor is optional: it adds the Verified label to your sign-offs. Until then, learners see you labelled "Not yet verified by Wavelength".')) + '</p><div class="btns"><a class="btn sm" href="#/supervisor">' + esc(T('Become a Wavelength supervisor')) + '</a></div></div>' : '';
    mount(shell({ title: T('Supervising'), back: '' },
      banner +
      ((L2.invites || []).length ? '<h2 class="sec">' + esc(T('Invitations')) + '</h2>' + L2.invites.map(function (v) { return '<div class="card"><b>' + esc(v.learner) + '</b><p class="small muted" style="margin:2px 0 8px">' + esc([v.role, v.organisation].filter(Boolean).join(' · ')) + '</p><p class="small">' + esc(v.claimed ? T('Waiting for your Wavelength supervisor approval. Their supervision starts when you are approved.') : T('Asks you to supervise their ultrasound logbook. You will see their progress and written scan records. Images reach you only with a sign-off request they choose to send, encrypted, and are deleted when the request is closed, or after 14 days at most.')) + '</p><div class="btns">' + (v.claimed ? '<a class="btn teal sm" href="#/supervisor">' + esc(T('Continue to supervisor verification')) + '</a>' : '<button class="btn teal sm" data-acc="' + v.id + '">' + esc(T('Accept')) + '</button>') + '<button class="btn ghost sm" data-dec="' + v.id + '">' + esc(T('Decline')) + '</button></div></div>'; }).join('') : '') +
      '<h2 class="sec">' + esc(T('Your learners')) + '</h2>' +
      ((L2.learners || []).length ? L2.learners.map(function (x) { return '<a class="entry sv-learner" href="#/supervise/' + x.id + '"><span class="thumb">' + esc((x.name.split(' ').slice(-2).map(function (w) { return w.charAt(0); }).join(''))) + '</span><div class="grow"><h3>' + esc(x.name) + '</h3><p>' + esc([x.role, x.organisation].filter(Boolean).join(' · ')) + '</p><div class="meta">' + x.pathways.map(function (p) { return '<span class="chip">' + esc((PATHS[p] || {}).label || p) + '</span>'; }).join('') + (x.pending ? '<span class="chip amber">' + esc(plural(x.pending, 'request waiting', 'requests waiting')) + '</span>' : '') + (x.available === false ? '<span class="chip red">' + esc(T('Paused')) + '</span>' : '') + '</div></div></a>'; }).join('')
        : '<div class="card"><p class="muted small">' + esc(T('No learners yet. Ask your trainees to add your email under Me, Your supervisors.')) + '</p></div>') +
      optional +
      (function () { var ended = ((L2.ended || []).filter(function (x) { return x.role === 'supervisor'; })); return ended.length ? '<h2 class="sec">' + esc(T('Ended recently')) + '</h2><div class="card">' + ended.map(function (x) { return '<p class="small" style="margin:0 0 6px">' + esc(T('{name}: supervision ended on {date} ({who}).', { name: x.name || T('Learner'), date: fmt(x.endedAt), who: x.endedBy === 'you' ? T('ended by you') : x.endedBy === 'them' ? T('ended by the learner') : T('ended by Wavelength') })) + '</p>'; }).join('') + '</div>' : ''; })() +
      '<div class="btns">' + guideLink() + '</div>'));
    $$('[data-acc]').forEach(function (b) { b.onclick = function () { busy(b, true); api('/api/app/supervisors/accept', { id: Number(b.dataset.acc) }).then(function (res) { busy(b, false); if (!res.ok) { toast(res.error, 5000); return; } loadLinks(); if (res.next === 'apply') { toast(T('Next, apply to be a Wavelength supervisor. Their supervision starts when you are approved.'), 5000); go('supervisor/apply'); } }); }; });
    $$('[data-dec]').forEach(function (b) { b.onclick = function () { var v = (L2.invites || []).find(function (x) { return String(x.id) === b.dataset.dec; }) || {}; endSupervision({ linkId: b.dataset.dec, side: 'supervisor', name: v.learner || T('this learner'), active: false }); }; });
  }
  // 1.0.12: one supervised learner. Every summary tile opens exactly the records it counts, for this learner only
  // (#/supervise/<id>/scans?f=, /assessments, /requests), fetched from the server each time: other people's records
  // are never kept on this device, so offline the dashboard says so rather than showing old copies.
  var SVF = { all: 'All scans', supervised: 'Supervised scans', signed: 'Signed-off scans', unsigned: 'Not signed off', waiting: 'Waiting for you' };
  function svFetch(id) {
    // A short cache for moving between a learner's tiles, tied to this login: never shown to another account.
    var me = S.account && S.account.id;
    if (S.sv && me && S.sv._acc === me && S.sv.learner && String(S.sv.learner.id) === String(id) && Date.now() - (S.sv._at || 0) < 15000) return Promise.resolve(S.sv);
    return api('/api/app/supervise/learner?id=' + encodeURIComponent(id)).then(function (res) { if (res.ok) { res._at = Date.now(); res._acc = me; S.sv = res; } else if (S.sv && String((S.sv.learner || {}).id) === String(id)) S.sv = null; return res; });
  }
  function svFail(title, back, ex) {
    mount(shell({ title: title, back: back }, '<div class="card"><p class="small" role="status">' + esc(netFail(ex) ? T('You are offline. Your learners\' records are only shown while you are connected, and are not kept on this phone.') : (ex && ex.message) || T('Could not load.')) + '</p><div class="btns"><a class="btn" href="#/supervise">' + esc(T('Your learners')) + '</a></div></div>'));
  }
  function viewSupervisedLearner(id, r) {
    if (r && r.arg2 === 'scans') return viewSupervisedScans(id, r);
    if (r && (r.arg2 === 'assessments' || r.arg2 === 'requests')) return viewSupervisedList(id, r.arg2);
    mount(shell({ title: T('Learner'), back: 'supervise' }, '<p class="muted" role="status">' + esc(T('Loading…')) + '</p>'));
    svFetch(id).then(function (res) {
      if (route().name !== 'supervise' || route().arg !== String(id) || route().arg2) return;
      if (!res.ok) { mount(shell({ title: T('Learner'), back: 'supervise' }, '<div class="err">' + esc(res.error || T('Could not load.')) + '</div>')); return; }
      var sm = res.summary;
      // An older Worker sends no counts and has no scans list: the scan tiles and module rows are then not links.
      var drill = !!res.counts;
      var cn = res.counts || { scans: sm.scans, supervised: sm.supervised, signed: sm.signed, assessments: (res.assessments || []).length, requests: (res.signoffRequests || []).length + (res.assessmentRequests || []).length };
      var paths = sm.pathways.map(function (p) {
        return '<div class="card"><h3>' + esc(p.label) + '</h3>' + p.modules.map(function (m) { var tracked = m.total || m.supTarget || (m.assessments || []).length; return (drill ? '<a class="evmod" href="#/supervise/' + esc(id) + '/scans?module=' + encodeURIComponent(p.id + ':' + m.id) + '" aria-label="' + esc(T('{label}: show the scans that count', { label: T(m.label) })) + '">' : '<div class="evmod">') + '<div class="row"><b class="grow">' + esc(T(m.label)) + '</b>' + (m.met ? '<span class="chip green">' + esc(T('Met')) + '</span>' : tracked ? '<span class="chip amber">' + m.percent + '%</span>' : '<span class="chip">' + m.logged + '</span>') + '</div><p class="small muted" style="margin:2px 0 0">' + esc(T('Scans {a} · Supervised {b} · Signed off {c}', { a: m.counted + (m.total ? ' / ' + m.total : ''), b: m.supervised + (m.supTarget ? ' / ' + m.supTarget : ''), c: m.signed })) + ((m.gaps || []).length ? '<br>' + esc(T('Still needed: {list}', { list: m.gaps.slice(0, 3).map(gapText).join(', ') })) : '') + '</p>' + (drill ? '</a>' : '</div>'); }).join('') + '</div>';
      }).join('');
      var reqs = (res.signoffRequests || []).map(function (s) { return '<div class="card"><div class="row"><div class="grow"><b>' + esc(T('Sign-off request')) + '</b><p class="small muted" style="margin:0">' + esc(plural(s.count, 'scan') + ' · ' + fmt(s.at)) + '</p></div><button class="btn teal sm" data-sv-so="' + esc(s.code) + '">' + esc(T('Review and sign')) + '</button></div></div>'; }).join('') +
        (res.assessmentRequests || []).map(function (a, i) { return '<div class="card"><div class="row"><div class="grow"><b>' + esc(kindLabel(a.kind)) + '</b><p class="small muted" style="margin:0">' + esc(a.pathwayLabel + ' · ' + T(a.moduleLabel)) + '</p></div><button class="btn teal sm" data-sv-as="' + i + '">' + esc(T('Assess')) + '</button></div></div>'; }).join('');
      var recent = res.recent.slice(0, 20).map(svScanCard).join('');
      var tile = function (n, label, href) { if (!drill && href.indexOf('scans') === 0) return '<div class="stat"><b>' + n + '</b><span>' + esc(label) + '</span></div>'; return '<a class="stat" href="#/supervise/' + esc(id) + '/' + href + '" aria-label="' + esc(T('{label}: {n}. Show these records.', { label: label, n: n })) + '"><b>' + n + '</b><span>' + esc(label) + '</span>' + SI.chev.replace('class="chev flip"', 'class="stat-go flip"') + '</a>'; };
      var linkId = (res.link && res.link.id) || (((S.links || {}).learners || []).find(function (x) { return String(x.id) === String(id); }) || {}).linkId;
      var since = (res.link && res.link.since) || (((S.links || {}).learners || []).find(function (x) { return String(x.id) === String(id); }) || {}).since;
      mount(shell({ title: res.learner.name, back: 'supervise' },
        '<div class="card dark"><div class="row"><span style="color:var(--teal-l)">' + I.team + '</span><div class="grow"><h3>' + esc(res.learner.name) + '</h3><p class="muted small" style="margin:0">' + esc([res.learner.role, res.learner.organisation].filter(Boolean).join(' · ')) + '</p></div></div><div class="stats" style="margin-top:12px">' +
        tile(cn.scans, T('Scans'), 'scans?f=all') + tile(cn.supervised, T('Supervised'), 'scans?f=supervised') + tile(cn.signed, T('Signed off'), 'scans?f=signed') + tile(cn.assessments, T('Assessments'), 'assessments') + '</div>' +
        (cn.requests ? '<a class="sv-waiting" href="#/supervise/' + esc(id) + '/requests">' + esc(plural(cn.requests, 'request waiting for you', 'requests waiting for you')) + ' ' + SI.chev.replace('class="chev flip"', 'class="chev"') + '</a>' : '') + '</div>' +
        (reqs ? '<h2 class="sec" id="waiting">' + esc(T('Waiting for you')) + '</h2>' + reqs : '') +
        '<div class="btns"><button class="btn teal block" id="newas">' + esc(T('Record an assessment')) + '</button></div>' +
        '<h2 class="sec">' + esc(T('Progress')) + '</h2>' + paths +
        ((res.assessments || []).length ? '<h2 class="sec">' + esc(T('Assessments')) + ' <a href="#/supervise/' + esc(id) + '/assessments">' + esc(T('All')) + '</a></h2>' + res.assessments.slice(0, 5).map(asmRow).join('') : '') +
        '<h2 class="sec">' + esc(T('Recent scans')) + (drill ? ' <a href="#/supervise/' + esc(id) + '/scans?f=all">' + esc(T('All scans')) + '</a>' : '') + '</h2>' + (recent || '<p class="muted small">' + esc(T('No scans yet.')) + '</p>') +
        '<p class="small muted" style="margin-top:14px">' + esc(T('You see written records. Images reach you only with a sign-off request they choose to send, encrypted, and are deleted when the request is closed, or after 14 days at most.')) + '</p>' +
        (linkId ? '<h2 class="sec">' + esc(T('Supervision')) + '</h2><div class="card"><p class="small">' + esc(since ? T('You have supervised {name} through Wavelength since {date}.', { name: res.learner.name, date: fmt(since) }) : T('You supervise {name} through Wavelength.', { name: res.learner.name })) + '</p><p class="small muted">' + esc(T('Ending supervision stops your access to their records. Nothing you have signed is deleted.')) + '</p><div class="btns"><button class="btn ghost block" style="color:var(--red)" data-end>' + esc(T('End supervision')) + '</button>' + guideLink() + '</div></div>' : '')));
      $$('[data-asm]').forEach(function (el) { el.onclick = function () { var a = res.assessments.find(function (x) { return x.id === el.dataset.asm; }); if (a) asmDetail(Object.assign({}, a, { _learner: id })); }; });
      $$('[data-sv-so]').forEach(function (b) { b.onclick = function () { dashSignoff(b.dataset.svSo, id); }; });
      $$('[data-sv-as]').forEach(function (b) { b.onclick = function () { dashAssess(res.assessmentRequests[Number(b.dataset.svAs)], id); }; });
      $('#newas').onclick = function () { dashAssessNew(res, id); };
      var en = $('[data-end]'); if (en) en.onclick = function () { endSupervision({ linkId: linkId, side: 'supervisor', name: res.learner.name, active: true }); };
      revealIn(true);
    }).catch(function (ex) { svFail(T('Learner'), 'supervise', ex); });
  }
  function svScanCard(e) { return '<div class="card" style="padding:12px"><div class="row"><div class="grow"><b>' + esc(T((TYPES[e.type] || {}).label || e.type)) + '</b><p class="small muted" style="margin:2px 0 0">' + esc(fmt(e.date)) + ' · ' + esc(supLabel(e.supervision)) + (e.images ? ' · ' + esc(plural(e.images, 'image')) : '') + '</p><p class="small" style="margin:4px 0 0">' + esc(summary(e)) + '</p></div>' + (e.signoff && e.signoff.status === 'confirmed' ? '<span class="chip green">' + esc(T('Signed off')) + ratingDots(e.signoff.rating) + '</span>' : e.waiting ? '<span class="chip amber">' + esc(T('Waiting for your sign-off')) + '</span>' : '<span class="chip">' + esc(T('Not signed')) + '</span>') + '</div>' + '<details class="sv-more"><summary class="small" style="margin-top:6px;cursor:pointer">' + esc(T('Scan details')) + '</summary>' + scanDetail(e) + '</details>' + (e.waiting && !(e.signoff && e.signoff.status === 'confirmed') ? '<div class="btns" style="margin-top:8px"><button class="btn teal sm" type="button" data-sv-so="' + esc(e.waiting) + '">' + esc(T('Review and sign')) + '</button></div>' : '') + '</div>'; }
  // The records behind a tile: filter in words, a way to clear it, and back to this learner.
  function viewSupervisedScans(id, r) {
    var f = SVF[r.q.get('f')] ? r.q.get('f') : 'all', type = r.q.get('type') || '', mod = r.q.get('module') || '', back = 'supervise/' + id;
    var name = S.sv && String((S.sv.learner || {}).id) === String(id) ? S.sv.learner.name : T('Learner');
    mount(shell({ title: name, back: back }, '<p class="muted" role="status">' + esc(T('Loading…')) + '</p>'));
    var q = '/api/app/supervise/learner/scans?id=' + encodeURIComponent(id) + '&filter=' + f + (type ? '&type=' + encodeURIComponent(type) : '') + (mod ? '&module=' + encodeURIComponent(mod) : '');
    var shown = [], total = 0;
    var draw = function (res) {
      var here = route(); if (here.name !== 'supervise' || here.arg !== String(id) || here.arg2 !== 'scans') return;
      name = res.learner.name; shown = shown.concat(res.entries); total = res.total;
      var bits = [T(SVF[f])]; if (res.module) bits.push(T(res.module.label)); if (type) bits.push(T((TYPES[type] || {}).short || type));
      var filtered = f !== 'all' || type || mod;
      var seg = '<div class="seg" style="margin:0 0 10px" role="radiogroup" aria-label="' + esc(T('Show')) + '">' + ['all', 'supervised', 'signed', 'unsigned', 'waiting'].map(function (k) { return '<input type="radio" name="svf" id="svf' + k + '" value="' + k + '"' + (k === f ? ' checked' : '') + '><label for="svf' + k + '">' + esc(T(SVF[k])) + '</label>'; }).join('') + '</div>';
      mount(shell({ title: name, back: back },
        '<div class="active-f" role="status"><span class="muted small">' + esc(T('{name}: {n} shown', { name: name, n: plural(total, 'scan') })) + '</span>' + bits.map(function (b) { return '<span class="chip teal">' + esc(b) + '</span>'; }).join('') + (filtered ? '<a class="link small" href="#/supervise/' + esc(id) + '/scans?f=all">' + esc(T('Clear filters')) + '</a>' : '') + '</div>' + seg +
        (shown.length ? shown.map(svScanCard).join('') + (res.more ? '<div class="btns"><button class="btn ghost block" data-more>' + esc(T('Show more')) + '</button></div>' : '') :
          '<div class="empty">' + I.book.replace('width="24" height="24"', 'width="48" height="48"') + '<p>' + esc(f === 'signed' ? T('{name} has no signed-off scans yet.', { name: name }) : f === 'supervised' ? T('{name} has no supervised scans logged yet.', { name: name }) : filtered ? T('No scans match.') : T('{name} has not logged any scans yet, or they have not synced.', { name: name })) + '</p>' + (filtered ? '<a class="btn ghost" href="#/supervise/' + esc(id) + '/scans?f=all">' + esc(T('Clear filters')) + '</a> ' : '') + '</div>') +
        '<div class="btns"><a class="btn ghost block" href="#/' + back + '">' + esc(T('Back to {name}', { name: name })) + '</a></div>'));
      $$('[data-sv-so]').forEach(function (b) { b.onclick = function () { dashSignoff(b.dataset.svSo, id); }; });
      $$('input[name=svf]').forEach(function (i) { i.onchange = function () { location.hash = '#/supervise/' + id + '/scans?f=' + i.value + (mod ? '&module=' + encodeURIComponent(mod) : '') + (type ? '&type=' + encodeURIComponent(type) : ''); }; });
      var mo = $('[data-more]'); if (mo) mo.onclick = function () { busy(mo, true); api(q + '&offset=' + shown.length).then(function (r2) { if (!r2.ok) throw new Error(r2.error); draw(r2); }).catch(function (ex) { busy(mo, false); toast(netFail(ex) ? T('Could not load. Check your connection.') : ex.message); }); };
    };
    api(q).then(function (res) {
      if (res._status === 404 && !res.error) { svFail(name, back, new Error(T('Update needed on the server for this view.'))); return; }
      if (!res.ok) { svFail(name, back, new Error(res.error || T('Could not load.'))); return; }
      draw(res);
    }).catch(function (ex) { svFail(name, back, ex); });
  }
  function viewSupervisedList(id, kind) {
    var back = 'supervise/' + id;
    mount(shell({ title: T('Learner'), back: back }, '<p class="muted" role="status">' + esc(T('Loading…')) + '</p>'));
    svFetch(id).then(function (res) {
      if (route().name !== 'supervise' || route().arg !== String(id) || route().arg2 !== kind) return;
      if (!res.ok) { svFail(T('Learner'), back, new Error(res.error)); return; }
      var name = res.learner.name, body;
      if (kind === 'assessments') {
        var as = res.assessments || [];
        body = '<div class="active-f" role="status"><span class="muted small">' + esc(T('{name}: {n} shown', { name: name, n: plural(as.length, 'assessment') })) + '</span><span class="chip teal">' + esc(T('Signed assessments')) + '</span></div>' + (as.length ? as.map(asmRow).join('') : '<div class="empty"><p>' + esc(T('{name} has no signed assessments yet.', { name: name })) + '</p></div>');
      } else {
        var so = res.signoffRequests || [], ar = res.assessmentRequests || [];
        body = '<div class="active-f" role="status"><span class="muted small">' + esc(T('{name}: {n} shown', { name: name, n: plural(so.length + ar.length, 'request') })) + '</span><span class="chip teal">' + esc(T('Waiting for you')) + '</span></div>' +
          (so.length + ar.length ? so.map(function (s) { return '<div class="card"><div class="row"><div class="grow"><b>' + esc(T('Sign-off request')) + '</b><p class="small muted" style="margin:0">' + esc(plural(s.count, 'scan') + ' · ' + fmt(s.at)) + '</p></div><button class="btn teal sm" data-sv-so="' + esc(s.code) + '">' + esc(T('Review and sign')) + '</button></div></div>'; }).join('') + ar.map(function (a, i) { return '<div class="card"><div class="row"><div class="grow"><b>' + esc(kindLabel(a.kind)) + '</b><p class="small muted" style="margin:0">' + esc(a.pathwayLabel + ' · ' + T(a.moduleLabel)) + '</p></div><button class="btn teal sm" data-sv-as="' + i + '">' + esc(T('Assess')) + '</button></div></div>'; }).join('') : '<div class="empty"><p>' + esc(T('Nothing is waiting for you from {name}.', { name: name })) + '</p></div>');
      }
      mount(shell({ title: name, back: back }, body + '<div class="btns"><a class="btn ghost block" href="#/' + back + '">' + esc(T('Back to {name}', { name: name })) + '</a></div>'));
      $$('[data-asm]').forEach(function (el) { el.onclick = function () { var a = (res.assessments || []).find(function (x) { return x.id === el.dataset.asm; }); if (a) asmDetail(Object.assign({}, a, { _learner: id })); }; });
      $$('[data-sv-so]').forEach(function (b) { b.onclick = function () { dashSignoff(b.dataset.svSo, id); }; });
      $$('[data-sv-as]').forEach(function (b) { b.onclick = function () { dashAssess(res.assessmentRequests[Number(b.dataset.svAs)], id); }; });
    }).catch(function (ex) { svFail(T('Learner'), back, ex); });
  }
  // 1.0.21: the images of a dashboard request, decrypted on this device with the key the learner's app sent, with the
  // same "Review copy" marking as the link page (sign.js).
  function unb64u(str) { str = str.replace(/-/g, '+').replace(/_/g, '/'); while (str.length % 4) str += '='; var bin = atob(str), u = new Uint8Array(bin.length); for (var i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return u; }
  function dashImages(root, res, byEntry) {
    var stamp = T('Review copy') + ' · ' + res.learner + ' · ' + new Date().toLocaleDateString(LOCALES[LANG], { day: 'numeric', month: 'short', year: 'numeric' });
    var fail = function (box) { box.innerHTML = '<p class="small err">' + esc(T('These images could not be opened. Ask the learner to send them again.')) + '</p>'; };
    crypto.subtle.importKey('raw', unb64u(res.imageKey), 'AES-GCM', false, ['decrypt']).then(function (key) {
      Object.keys(byEntry).forEach(function (entry) {
        var box = root.querySelector('[data-simgs="' + entry + '"]'); if (!box) return;
        Promise.all(byEntry[entry].map(function (im) {
          return NAT.net('/api/app/supervise/signoff/image?code=' + encodeURIComponent(res.code) + '&entry=' + encodeURIComponent(entry) + '&n=' + im.n, { credentials: 'same-origin', timeout: 60000 }).then(function (r) { if (!r.ok) throw new Error('gone'); return r.arrayBuffer(); }).then(function (buf) {
            var u = new Uint8Array(buf);
            return crypto.subtle.decrypt({ name: 'AES-GCM', iv: u.slice(0, 12), additionalData: new TextEncoder().encode(res.code + ':' + entry + ':' + im.n) }, key, u.slice(12));
          }).then(function (plain) {
            if (im.kind === 'clip') {
              var wrap = document.createElement('div'); wrap.className = 'review-clip';
              var v = document.createElement('video'); v.src = URL.createObjectURL(new Blob([plain], { type: im.type || 'video/mp4' })); v.muted = true; v.loop = true; v.autoplay = true; v.playsInline = true; v.controls = true; v.setAttribute('playsinline', ''); v.setAttribute('controlsList', 'nodownload noremoteplayback'); v.disablePictureInPicture = true; v.oncontextmenu = function (ev) { ev.preventDefault(); };
              var mark = document.createElement('span'); mark.className = 'review-mark'; mark.textContent = stamp;
              wrap.appendChild(v); wrap.appendChild(mark);
              return wrap;
            }
            return createImageBitmap(new Blob([plain], { type: 'image/jpeg' })).then(function (bmp) {
              var cv = document.createElement('canvas'); cv.width = bmp.width; cv.height = bmp.height; cv.className = 'review-img';
              var g = cv.getContext('2d'); g.drawImage(bmp, 0, 0);
              var fs = Math.max(14, Math.round(cv.width / 40)); g.font = '600 ' + fs + 'px DM Sans, system-ui, sans-serif'; g.textBaseline = 'bottom';
              var w = g.measureText(stamp).width; g.fillStyle = 'rgba(15,30,51,.7)'; g.fillRect(0, cv.height - fs * 1.8, w + fs, fs * 1.8); g.fillStyle = '#fff'; g.fillText(stamp, fs / 2, cv.height - fs * 0.4);
              g.save(); g.globalAlpha = 0.14; g.translate(cv.width / 2, cv.height / 2); g.rotate(-Math.PI / 7); g.font = '600 ' + fs * 2 + 'px DM Sans, system-ui, sans-serif'; g.textAlign = 'center'; g.fillStyle = '#fff'; g.fillText(T('REVIEW COPY'), 0, 0); g.restore();
              cv.oncontextmenu = function (ev) { ev.preventDefault(); };
              return window.WLZoom ? WLZoom.bind(cv) : cv; // 1.0.24: pinch (phone) or scroll (computer) to zoom, drag to move
            });
          });
        })).then(function (els) { box.innerHTML = ''; els.forEach(function (c) { box.appendChild(c); }); }).catch(function () { fail(box); });
      });
    }).catch(function () { $$('[data-simgs]', root).forEach(fail); });
  }
  function myPre() { var a = S.account || {}; return { name: a.name, role: profile().grade || a.role || '', registration: profile().registration || '', noEmail: true }; }
  // Opening a request marks it "Under review" for the learner; Decline sends it back with a reason (worker/review.js).
  function markOpened(kind, code) { api('/api/app/supervise/request/accept', { kind: kind, code: code }).catch(function () { /* older servers: nothing to mark */ }); }
  // 19 Oct 2026 (owner): a supervisor who cannot sign yet (no images, a detail missing) asks for more without signing or
  // ticking anything; the request goes back to the learner, who adds it and sends it back to them.
  function declineButton(kind, code) { return '<p class="small muted" style="margin:14px 0 0">' + esc(T('Not ready to sign?')) + '</p><div class="btns" style="margin:4px 0 14px"><button type="button" class="btn ghost sm" data-more="' + kind + ':' + esc(code) + '">' + esc(T('Ask for more information')) + '</button><button type="button" class="btn ghost sm" data-decline="' + kind + ':' + esc(code) + '">' + esc(T('Decline this request')) + '</button></div>'; }
  // reopen: what Cancel goes back to (the request being reviewed), 1.0.21.
  function bindDecline(root, reopen) {
    var back = function (r2) { var c = $('[data-close]', r2); if (c && reopen) { c.removeAttribute('data-close'); c.onclick = function () { reopen(); }; } };
    $$('[data-more]', root).forEach(function (b) { b.onclick = function () {
      var v = b.dataset.more.split(':');
      sheet('<h2>' + esc(T('Ask for more information')) + '</h2><p class="muted small">' + esc(T('Nothing is signed. The request goes back to the learner with your note; they add what you need and send it back to you.')) + '</p><form id="mif"><div class="field"><label for="mir">' + esc(T('What do you need?')) + '</label><textarea id="mir" maxlength="500" rows="3" required placeholder="' + esc(T('For example: please add the images of each view.')) + '"></textarea></div><div class="err" hidden></div><div class="btns"><button class="btn teal block">' + esc(T('Send back for more information')) + '</button><button type="button" class="btn ghost block" data-close>' + esc(T('Cancel')) + '</button></div></form>', function (r2) {
        back(r2);
        $('#mif', r2).addEventListener('submit', function (ev) {
          ev.preventDefault(); var err = $('.err', r2); err.hidden = true; var bb = $('button.teal', r2); busy(bb, true);
          api('/api/app/supervise/request/more', { kind: v[0], code: v[1], note: $('#mir', r2).value }).then(function (r3) { if (!r3.ok) throw new Error(r3.error); closeSheet(); toast(T('Sent back. The learner will add what you asked for and send it back to you.'), 4000); loadLinks(); S.sv = null; render(true); })
            .catch(function (ex) { busy(bb, false); err.textContent = ex.message; err.hidden = false; });
        });
      });
    }; });
    $$('[data-decline]', root).forEach(function (b) { b.onclick = function () {
      var v = b.dataset.decline.split(':');
      sheet('<h2>' + esc(T('Decline this request')) + '</h2><p class="muted small">' + esc(T('It goes back to the learner, who can send it to someone else. Nothing in their logbook changes.')) + '</p><form id="dcf"><div class="field"><label for="dcr">' + esc(T('Reason')) + '</label><textarea id="dcr" maxlength="500" rows="3" required></textarea></div><div class="err" hidden></div><div class="btns"><button class="btn teal block">' + esc(T('Decline')) + '</button><button type="button" class="btn ghost block" data-close>' + esc(T('Cancel')) + '</button></div></form>', function (r2) {
        back(r2);
        $('#dcf', r2).addEventListener('submit', function (ev) {
          ev.preventDefault(); var err = $('.err', r2); err.hidden = true;
          api('/api/app/supervise/request/decline', { kind: v[0], code: v[1], reason: $('#dcr', r2).value }).then(function (r3) { if (!r3.ok) throw new Error(r3.error); closeSheet(); toast(T('Declined. The request has gone back to the learner.'), 3500); loadLinks(); S.sv = null; render(true); })
            .catch(function (ex) { err.textContent = ex.message; err.hidden = false; });
        });
      });
    }; });
  }
  function dashSignoff(code, learnerId) {
    api('/api/app/supervise/signoff?code=' + encodeURIComponent(code)).then(function (res) {
      if (!res.ok) { toast(res.error || T('Could not load.'), 5000); return; }
      markOpened('signoff', code);
      var imgs = res.images || [], byEntry = {};
      imgs.forEach(function (im) { (byEntry[im.entry] = byEntry[im.entry] || []).push(im); });
      var imgNote = !imgs.length ? T('No images were attached to this request. If you need them, tap Ask for more information.') : res.imageKey ? '' : T('{name} shared {n} by link, so they are still locked on their phone. They reach you here automatically the next time {name} opens Wavelength: open this request again then. If you need them sooner, ask {name} to send you the link.', { name: res.learner, n: plural(imgs.length, 'image') });
      sheet('<h2>' + esc(T('Sign off for {name}', { name: res.learner })) + '</h2><p class="muted small">' + esc(T('Confirm or query each scan, and rate image quality and diagnostic accuracy if you wish.')) + '</p>' + (imgNote ? '<div class="warn small">' + esc(imgNote) + '</div>' : '') + res.entries.map(function (e) { return entryCard(e, true, res.imageKey && byEntry[e.id] ? (window.WLZoom ? '<p class="small muted" style="margin:8px 0 0">' + esc(WLZoom.hint(T)) + '</p>' : '') + '<div class="review-imgs" data-simgs="' + esc(e.id) + '" style="margin-top:6px"><p class="small muted">' + esc(T('Opening {n}…', { n: plural(byEntry[e.id].length, 'image') })) + '</p></div>' : ''); }).join('') + declineButton('signoff', code) + signoffFormHtml(myPre()), function (root) {
        bindDecline(root, function () { dashSignoff(code, learnerId); });
        if (res.imageKey) dashImages(root, res, byEntry);
        var f = $('#pf', root), pad = F.bindSig(root, T);
        f.addEventListener('submit', function (ev) {
          ev.preventDefault(); var d = collectSignoff(root, f, pad); if (!d) return; d.code = code;
          var b = $('button.teal', f); busy(b, true, T('Signing…'));
          api('/api/app/supervise/signoff', d).then(function (r2) { if (!r2.ok) throw new Error(r2.error); closeSheet(); toast(r2.skipped ? T('Signed off. Code {code}.', { code: r2.code }) + ' ' + T('{n} of these scans had been changed by the learner after they asked, so your decision was not applied to them. Ask the learner to send those again.', { n: r2.skipped }) : T('Signed off. Code {code}.', { code: r2.code }), r2.skipped ? 8000 : 4000); loadLinks(); S.sv = null; render(true); if (RATE) { RATE.signedOff(); if (!r2.skipped) rateMoment('supervised'); } })
            .catch(function (ex) { busy(b, false); rateTrouble(); var err = $('.err', f); err.textContent = ex.message; err.hidden = false; });
        });
      });
    }).catch(function (ex) { toast(netFail(ex) ? T('Could not load. Check your connection.') : T('Could not load.'), 5000); });
  }
  function dashAssessSheet(title, intro, opts, send, learnerId) {
    sheet('<h2>' + esc(title) + '</h2><p class="muted small">' + esc(intro) + '</p>' + (opts.pick || '') + '<form id="asf">' + F.assessmentHtml(C, T, Object.assign({ pre: myPre() }, opts)) + (opts.after || '') + '<div class="err" hidden style="margin-top:12px"></div><div class="btns"><button class="btn teal block">' + esc(T('Record assessment')) + '</button><button type="button" class="btn ghost block" data-close>' + esc(T('Cancel')) + '</button></div></form>', function (root) {
      var f = $('#asf', root), pad = F.bindSig(root, T);
      if (opts.bind) opts.bind(root);
      f.addEventListener('submit', function (ev) {
        ev.preventDefault(); var d = F.readAssessment(C, f), err = $('.err', f); err.hidden = true;
        if (!d.name || !d.role || !d.confirm) { err.textContent = T('Enter your name and role and tick the confirmation.'); err.hidden = false; return; }
        if (!d.outcome) { err.textContent = T('Choose the outcome of the assessment.'); err.hidden = false; return; }
        if (pad.empty()) { err.textContent = pad.emptyError(); err.hidden = false; return; }
        d.signature = pad.data(); d.signatureKind = pad.kind();
        var b = $('button.teal', f); busy(b, true, T('Saving…'));
        send(d, root).then(function (r2) { if (!r2.ok) throw new Error(r2.error); closeSheet(); toast(T('Assessment recorded. Code {code}.', { code: r2.code }), 4000); loadLinks(); S.sv = null; render(true); })
          .catch(function (ex) { busy(b, false); err.textContent = ex.message; err.hidden = false; });
      });
    });
  }
  function dashAssess(a, learnerId) {
    markOpened('assessment', a.code);
    dashAssessSheet(kindLabel(a.kind), T('{name}: {module}.', { name: a.learner, module: a.pathwayLabel + ' ' + T(a.moduleLabel) }), { kind: a.kind, topics: a.topics, learnerReflection: (a.data || {}).learnerReflection, after: declineButton('assessment', a.code), bind: function (root) { bindDecline(root, function () { dashAssess(a, learnerId); }); } },
      function (d) { d.code = a.code; return api('/api/app/supervise/assessment', d); }, learnerId);
  }
  function dashAssessNew(res, learnerId) {
    var opts = res.learner.pathways.filter(function (p) { return PATHS[p] && PATHS[p].modules.length; }).map(function (pid) { return '<optgroup label="' + esc(PATHS[pid].label) + '">' + PATHS[pid].modules.map(function (m) { return '<option value="' + pid + '|' + m.id + '">' + esc(T(m.label)) + '</option>'; }).join('') + '</optgroup>'; }).join('');
    if (!opts) { toast(T('This learner has no pathway with modules yet.')); return; }
    var pick = '<div class="field"><label for="dm">' + esc(T('Pathway module')) + '</label><select id="dm">' + opts + '</select></div><div class="field"><label for="dk">' + esc(T('Type')) + '</label><select id="dk">' + C.assessmentKinds.map(function (k) { return '<option value="' + k.id + '">' + esc(T(k.label)) + '</option>'; }).join('') + '</select></div>';
    dashAssessSheet(T('Record an assessment'), T('For {name}. Their scans stay on their phone: assess what you observed.', { name: res.learner.name }), { kind: 'formative', pick: pick, bind: function (root) {
      var redraw = function () { var k = $('#dk', root).value; var seg = $('.seg.col', root); if (seg) { var fb = $('input[value=feedback]', seg); if (fb) { fb.disabled = k !== 'formative'; fb.nextSibling.style.opacity = k !== 'formative' ? .4 : 1; if (k !== 'formative' && fb.checked) fb.checked = false; } } };
      $('#dk', root).onchange = redraw;
    } }, function (d, root) { var v = $('#dm', root).value.split('|'); d.learnerId = Number(learnerId); d.pathway = v[0]; d.module = v[1]; d.kind = $('#dk', root).value; return api('/api/app/supervise/assessment/new', d); }, learnerId);
  }

  // ---------- Becoming a Wavelength supervisor (plan section 8): status, application wizard, renewal, stopping ----------
  // The server owns every state: this screen shows what GET /api/app/supervisor returns and saves each step as a draft.
  var SV_STEPS = ['about', 'registration', 'experience', 'evidence', 'areas', 'changes', 'submit'];
  var SV_STEP_LABEL = { about: 'About you', registration: 'Professional registration', experience: 'Ultrasound experience', evidence: 'Evidence or explanation', areas: 'Areas you supervise', changes: 'What has changed', submit: 'Check and send' };
  var SV_STANDING = { none: 'Not a Wavelength supervisor', applying: 'Application being reviewed', active: 'Wavelength Verified Supervisor', renewal_review: 'Renewal under review', paused: 'Paused', expired: 'Expired', withdrawn: 'Ended at your request', revoked: 'Ended by Wavelength' };
  var SV_LAPSE = { email: 'Your email address is not confirmed.', registration: 'Your professional registration is no longer verified as current.', credential: 'A credential your approval relies on has expired or been withdrawn.', review: 'Your review date has passed.' };
  var SV_REASONS = { no_longer_supervising: 'No longer supervising ultrasound', role_change: 'Change of clinical role', organisation_change: 'Changed organisation', no_longer_practising: 'No longer practising in the relevant ultrasound area', 'break': 'Taking a break from supervision', no_longer_wavelength: 'No longer wish to use Wavelength as a supervisor', other: 'Other', prefer_not_to_say: 'Prefer not to say' };
  // "Approved to supervise:" with the supervisor's CURRENT Wavelength-approved scopes, as the server sends them (never
  // requested areas or suggested scopes). dark: on the dark status card.
  function approvedList(areas, style, dark) { return '<p class="small' + (dark ? ' muted' : '') + '" style="' + (style || '') + ';margin-bottom:0"><b>' + esc(T('Approved to supervise:')) + '</b></p><ul class="small sv-scopes' + (dark ? ' muted' : '') + '">' + areas.map(function (x) { return '<li>' + esc(T(x)) + '</li>'; }).join('') + '</ul>'; }
  // ---------- Verified Supervisor (October 2026 supervisor QA) ----------
  // One compact status wherever a verified supervisor is shown: a small green check, "Verified Supervisor", one line,
  // and More info. Pathways, modules, roles and dates live only in More info. The state comes from the server
  // (worker/verification/status.js) through src/app/verified.js; nothing here decides who is verified.
  var VS_CHECK = '<svg class="vs-ic" viewBox="0 0 20 20" width="18" height="18" aria-hidden="true" focusable="false"><circle cx="10" cy="10" r="8.4" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M6.4 10.2l2.4 2.4 4.9-5.1" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  var VS_STATE = { pending: 'Application being reviewed', more_info: 'More information needed', paused: 'Paused', expired: 'Expired', withdrawn: 'Ended at your request', revoked: 'Ended by Wavelength', rejected: 'Not a Wavelength supervisor', none: 'Not a Wavelength supervisor' };
  function verifiedCard(o) {
    return '<div class="card vs"><div class="vs-row">' + VS_CHECK + '<div class="grow"><h3 class="vs-t">' + esc(T('Verified Supervisor')) + '</h3><p class="vs-s">' + esc(T('Credentials and approved scope confirmed by Wavelength.')) + '</p><button type="button" class="vs-more" data-vinfo="' + esc(o && o.key || '') + '" aria-haspopup="dialog">' + esc(T('More info')) + '</button></div></div></div>';
  }
  // The same status on one line, for places that are themselves a link (a supervisor in a list).
  function verifiedLine() { return '<span class="vs-line">' + VS_CHECK + '<span>' + esc(T('Verified Supervisor')) + '</span></span>'; }
  // Not verified: the same quiet card, without the check, saying where things stand.
  function statusCard(v) {
    var tone = v.state === 'paused' || v.state === 'revoked' ? 'red' : v.state === 'none' || v.state === 'rejected' || v.state === 'withdrawn' || v.state === 'expired' ? '' : 'amber';
    return '<div class="card vs vs-off"><div class="vs-row"><span class="vs-dot ' + tone + '" aria-hidden="true"></span><div class="grow"><h3 class="vs-t">' + esc(T(VS_STATE[v.state] || 'Not a Wavelength supervisor')) + '</h3></div></div></div>';
  }
  function vsGroup(g) {
    var dl = function (k, val) { return val ? '<dt>' + esc(k) + '</dt><dd>' + val + '</dd>' : ''; };
    var mods = g.allModules ? esc(T('All modules')) : '<ul class="vi-mods">' + g.modules.map(function (m) { return '<li>' + esc(T(m.label)) + '</li>'; }).join('') + '</ul>';
    return '<section class="vi-g"><h3>' + esc(T('{pathway} pathway', { pathway: T(g.pathwayLabel || g.pathway) })) + '</h3><dl class="vi-dl">' +
      dl(T('Verified role'), g.roleLabel ? esc(T(g.roleLabel)) : '') + dl(T('Approved modules'), mods) + dl(T('Verified on'), g.verifiedOn ? esc(fmt(g.verifiedOn)) : '') + dl(T('Approved until'), g.reviewOn ? esc(fmt(g.reviewOn)) : '') + '</dl></section>';
  }
  // More info. self: the supervisor's own view, which adds the credentials the approval relies on and anything still
  // in progress (kept apart from what is approved). A learner sees only what is approved, for what and until when.
  function verifiedInfoHtml(v, self) {
    var pend = self ? WLV.pendingShown(v) : [];
    var PEND = { renewal: 'Renewal under review', application: 'Further application under review', draft: 'Unsent application draft' };
    return '<h2>' + esc(T('Verified Supervisor')) + '</h2><p class="small muted vi-lead">' + esc(T('Credentials and approved scope confirmed by Wavelength.')) + '</p>' +
      v.approved.map(vsGroup).join('') +
      (self && v.credentials.length ? '<section class="vi-g"><h3>' + esc(T('Credentials relied on')) + '</h3><ul class="vi-mods">' + v.credentials.map(function (c) { return '<li>' + esc(T(c.label)) + (c.issuer ? ' <span class="muted">(' + esc(c.issuer) + ')</span>' : '') + '<br><span class="small muted">' + esc(c.expiresOn ? T('Expires {date}', { date: fmt(c.expiresOn) }) : T('No expiry recorded')) + '</span></li>'; }).join('') + '</ul></section>' : '') +
      (pend.length ? '<section class="vi-g vi-pend"><h3>' + esc(T('Also in progress')) + '</h3><ul class="vi-mods">' + pend.map(function (p) { return '<li>' + esc(p.kind === 'credential' ? T('Credential being checked: {label}', { label: T(p.label || '') }) : T(PEND[p.kind] || 'Further application under review')) + (p.since && p.kind !== 'draft' ? ' <span class="small muted">' + esc(T('Sent {date}.', { date: fmt(p.since) })) + '</span>' : '') + '</li>'; }).join('') + '</ul><p class="small muted">' + esc(T('Your current approval is not affected.')) + '</p></section>' : '') +
      '<p class="small muted vi-foot">' + esc(T('This is Wavelength’s own verification. It is not accreditation or endorsement by RCEM, FAMUS, FUSIC, the GMC or any other body.')) + '</p>' +
      '<div class="btns"><button type="button" class="btn ghost block" data-close>' + esc(T('Close')) + '</button></div>';
  }
  // Opens More info beside its button where there is room (desktop, an unfolded Fold), as a bottom sheet otherwise.
  function openVerifiedInfo(btn, v, self) {
    var html = verifiedInfoHtml(v, self);
    if (WLV.placement(window.innerWidth, window.innerHeight) === 'sheet') return sheet(html);
    sheet(html, null, { anchor: btn });
  }
  function bindVerifiedInfo(root, find, self) {
    $$('[data-vinfo]', root).forEach(function (b) { b.onclick = function () { var v = find(b.dataset.vinfo); if (v) openVerifiedInfo(b, v, self); }; });
  }
  // What the status means, one tap away wherever supervisor status is shown.
  function wvExplain() { return '<details class="card wv-explain"><summary>' + esc(T('What does Wavelength Verified mean?')) + '</summary><p class="small">' + esc(T('A Wavelength Verified Supervisor has completed our verification process. We check professional registration where applicable, review relevant qualifications and ultrasound credentials, and approve the supervisor only for the areas of practice supported by that information.')) + '</p><p class="small">' + esc(T('Verification is performed by Wavelength and does not mean that the supervisor has been accredited or endorsed by GMC, RCEM, FAMUS, FUSIC or another professional body.')) + '</p></details>'; }
  // Before someone applies: what Wavelength looks at, and what approval does and does not mean.
  function svHow() { return '<div class="card sv-how"><h3>' + esc(T('How supervisor verification works')) + '</h3><p class="small">' + esc(T('We look at your professional registration where applicable, your relevant ultrasound qualifications, credentials or supporting evidence, and the specific areas you want to supervise.')) + '</p><ul class="small"><li>' + esc(T('Approval is scope-specific: holding one credential does not approve every ultrasound area.')) + '</li><li>' + esc(T('We may ask for further evidence.')) + '</li><li>' + esc(T('Supervisor status is reviewed periodically.')) + '</li><li>' + esc(T('Wavelength verification is not accreditation or endorsement by an external professional body.')) + '</li></ul>' + guideLink(T('Read the full guide')) + '</div>'; }
  function svLoad() { return api('/api/app/supervisor').then(function (res) { if (res.ok) S.sup = res; return res; }); }
  function svSteps(a) { return SV_STEPS.filter(function (s) { return s !== 'changes' || (a && a.kind === 'renewal'); }); }
  function svShell(title, back, body) { return shell({ title: title, back: back }, body); }
  function svOffline(title, back) { mount(svShell(title, back, '<p class="muted">' + esc(navigator.onLine ? T('Loading…') : T('You are offline. Connect to the internet to see your supervisor status. Your logbook works as normal.')) + '</p>')); return navigator.onLine; }
  function viewSupervisorRoute(r) {
    if (r.arg === 'apply') return viewSupervisorApply(r);
    if (r.arg === 'stop') return viewSupervisorStop();
    return viewSupervisorStatus();
  }
  function viewSupervisorStatus() {
    if (!svOffline(T('Wavelength supervisor'), 'me')) return;
    svLoad().then(function (P) {
      if (route().name !== 'supervisor' || route().arg) return;
      if (!P.ok) { mount(svShell(T('Wavelength supervisor'), 'me', '<div class="card"><p class="small">' + esc(P.error || T('Supervisor applications are not available yet.')) + '</p></div>')); return; }
      // One reading of the records (src/app/verified.js over the server's `verification`): the card, the notes and
      // the application card below all follow it, so "Verified" and "under review" never describe the same thing.
      var v = WLV.fromSupervisor(P);
      var a = P.application, st = P.standing, cur = v.verified;
      var status = cur ? verifiedCard({ key: 'self' }) : statusCard(v);
      var notes = '';
      if (v.state === 'renewal_review') { var g = v.graceUntil || (P.approvals.filter(function (x) { return x.grace; })[0] || {}).graceUntil; notes += '<div class="card"><p class="small">' + esc(T('Your renewal is with the Wavelength team. Your status continues while it is reviewed, up to {date}, as long as nothing else changes.', { date: fmt(g) })) + '</p></div>'; }
      if (st === 'paused') notes += '<div class="warn">' + esc(T(SV_LAPSE[P.lapse] || 'Something your approval relies on is not current.')) + ' ' + esc(T('While your status is paused you cannot complete supervisor sign-offs or assessments through Wavelength. It resumes on its own once this is put right.')) + '</div>';
      if (P.blocked) notes += '<div class="warn">' + esc(T("This can't be completed through Wavelength. Contact hello@thewavelength.co.uk.")) + '</div>';
      if (P.waiting.length) notes += '<div class="card"><p class="small">' + esc(T('{names} asked you to supervise their logbook. Their supervision starts when the Wavelength team approves you.', { names: P.waiting.join(', ') })) + '</p></div>';
      if (P.previous && P.previous.status === 'rejected' && !a) notes += '<div class="card"><p class="small">' + esc(T('Your last application was not approved.')) + (P.previous.message ? ' ' + esc(P.previous.message) : '') + '</p></div>';
      var app = '';
      // A verified supervisor's open application is a separate, genuine item (a renewal, or a further application):
      // it says so, and that the current approval is not affected. It is never "your application is being reviewed".
      if (a && cur) {
        if (a.status === 'submitted') app = '<div class="card"><h3>' + esc(a.kind === 'renewal' ? T('Renewal under review') : T('Further application under review')) + '</h3><p class="small muted">' + esc(T('Sent {date}.', { date: fmt(a.submittedAt) })) + ' ' + esc(T('Your current approval is not affected.')) + '</p><div class="btns"><button class="btn ghost sm" data-svcancel>' + esc((a.kind === 'renewal' ? T('Withdraw renewal') : T('Withdraw application'))) + '</button></div></div>';
        else app = '<div class="card"><h3>' + esc(a.status === 'more_info' ? T('More information needed') : a.kind === 'renewal' ? T('Renewal in progress') : T('Unsent application draft')) + '</h3>' + (a.moreInfo ? '<p class="small">' + esc(a.moreInfo) + '</p>' : '<p class="small muted">' + esc(T('Your current approval is not affected.')) + '</p>') + '<div class="btns"><a class="btn teal sm" href="#/supervisor/apply">' + esc(a.status === 'more_info' ? T('Update and send again') : T('Continue')) + '</a><button class="btn ghost sm" data-svcancel>' + esc(T('Discard')) + '</button></div></div>';
      } else if (a) {
        if (a.status === 'submitted') app = '<div class="card"><h3>' + esc(T('Your supervisor application is being reviewed.')) + '</h3><p class="small muted">' + esc(T('Sent {date}.', { date: fmt(a.submittedAt) })) + '</p><p class="small">' + esc(T(P.config.reviewTime)) + '</p><div class="btns"><button class="btn ghost sm" data-svcancel>' + esc((a.kind === 'renewal' ? T('Withdraw renewal') : T('Withdraw application'))) + '</button></div></div>';
        else app = '<div class="card"><h3>' + esc(a.status === 'more_info' ? T('More information needed') : (a.kind === 'renewal' ? T('Renewal in progress') : T('Supervisor application in progress'))) + '</h3>' + (a.moreInfo ? '<p class="small">' + esc(a.moreInfo) + '</p>' : '<p class="small muted">' + esc(T('Your answers are saved as you go.')) + '</p>') + '<div class="btns"><a class="btn teal sm" href="#/supervisor/apply">' + esc(a.status === 'more_info' ? T('Update and send again') : T('Continue')) + '</a><button class="btn ghost sm" data-svcancel>' + esc(T('Discard')) + '</button></div></div>';
      }
      var acts = '';
      if (!P.available) acts += '<div class="card"><p class="small muted">' + esc(T('Supervisor applications are not open yet.')) + '</p></div>';
      else if (!P.emailVerified) acts += emailCardFor();
      else {
        if (!a && st === 'none' && P.canApplyAgain) acts += svHow() + '<div class="card"><p class="small">' + esc(T('Wavelength Verified Supervisors can sign off scans and record assessments from their own dashboard.')) + '</p><div class="btns"><a class="btn teal block" href="#/supervisor/apply" data-svnew>' + esc(T('Become a Wavelength supervisor')) + '</a></div></div>';
        else if (!a && P.canApplyAgain) acts += '<div class="btns"><button class="btn teal block" data-svstart="apply-again">' + esc(T('Apply again as a supervisor')) + '</button></div>';
        if (P.canRenew) acts += '<div class="btns"><button class="btn teal block" data-svstart="renew">' + esc(T('Renew')) + '</button></div><p class="small muted">' + esc(T('Renewing takes a few minutes: check your details, confirm what has not changed and make a fresh declaration.')) + '</p>';
      }
      var find = cur && P.searchAvailable ? '<h2 class="sec">' + esc(T('Being found')) + '</h2><div class="card"><label class="check"><input type="checkbox" id="svfind"' + (P.searchableAt ? ' checked' : '') + '><span>' + esc(T('Let learners find me in Wavelength supervisor search')) + '</span></label><p class="small muted" style="margin:8px 0 0">' + esc(T('Approved supervisors are listed by default. Logged-in learners see your name, role, organisation and the areas Wavelength approved you for, never your email. They can then ask to link, and you choose whether to accept. Untick to leave the search at any time.')) + '</p><div id="svprev"></div></div>' : '';
      var stop = cur || st === 'paused' || (a && a.status !== 'draft') ? '<h2 class="sec">' + esc(T('Stop supervising')) + '</h2><div class="card"><a href="#/supervisor/stop">' + esc(T('Stop being a Wavelength supervisor')) + '</a></div>' : '';
      // Approved pathways and modules live in More info. Only a paused approval keeps its list here, so the person
      // can see which scopes are waiting for the lapse to be put right.
      mount(svShell(T('Wavelength supervisor'), 'me', status + notes + app + acts +
        (!cur && P.approvals.length ? '<h2 class="sec">' + esc(T('Approved scopes')) + '</h2><div class="card">' + P.approvals.map(function (x) { return '<span class="chip ' + (x.current ? 'teal' : 'amber') + '" style="margin:0 6px 6px 0">' + esc(x.label) + '</span>'; }).join('') + '<p class="small muted" style="margin:6px 0 0">' + esc(T('This approval is given by Wavelength. It is not an accreditation by RCEM, FAMUS, FUSIC or any other body.')) + '</p></div>' : '') +
        find + stop + wvExplain() + '<div class="btns">' + guideLink() + '</div><p class="small muted" style="margin-top:14px">' + esc(T('Questions: hello@thewavelength.co.uk.')) + '</p>'));
      bindEmailResend();
      bindVerifiedInfo(document, function () { return v; }, true);
      var fb = $('#svfind'); if (fb) fb.onchange = function () {
        var on = fb.checked; fb.disabled = true;
        api('/api/app/supervisor/searchable', { on: on }).then(function (res) {
          fb.disabled = false;
          if (!res.ok) { fb.checked = !on; toast(res.error, 5000); return; }
          var pv = res.preview, box = $('#svprev');
          box.innerHTML = on && pv ? '<div class="card" style="margin:10px 0 0;background:var(--bg)"><p class="small muted" style="margin:0 0 4px">' + esc(T('What learners see')) + '</p><b>' + esc(pv.name) + '</b><p class="small muted" style="margin:2px 0 0">' + esc([pv.role, pv.specialty, pv.organisation].filter(Boolean).join(' · ')) + '</p><span class="sv-badge">' + esc(T(pv.badge || 'Wavelength Verified Supervisor')) + '</span>' + ((pv.areas || []).length ? '<p class="small" style="margin:0">' + esc(pv.areas.map(T).join(', ')) + '</p>' : '') + '</div>' : '';
          toast(on ? T('Learners can now find you.') : T('You no longer appear in search.'));
        }).catch(function () { fb.disabled = false; fb.checked = !on; toast(T('Could not save. Check your connection.')); });
      };
      $$('[data-svcancel]').forEach(function (b) { b.onclick = function () { if (!confirm(T('Withdraw this application? Your answers and documents are deleted. You can start again later.'))) return; busy(b, true); api('/api/app/supervisor/application/cancel', {}).then(function (res) { if (res && res.ok === false) throw new Error(res.error || T('Something went wrong.')); toast(T('Application withdrawn.')); viewSupervisorStatus(); }).catch(function (ex) { busy(b, false); toast(netFail(ex) ? T('You are offline. Nothing has changed.') : ex.message, 5000); }); }; });
      $$('[data-svstart]').forEach(function (b) { b.onclick = function () { busy(b, true); api('/api/app/supervisor/' + b.dataset.svstart, {}).then(function (res) { busy(b, false); if (!res.ok) { toast(res.error, 5000); return; } go('supervisor/apply'); }); }; });
    }).catch(function () { toast(T('Could not load. Check your connection.')); });
  }

  function viewSupervisorApply(r) {
    if (!svOffline(T('Supervisor application'), 'supervisor')) return;
    svLoad().then(function (P) {
      if (route().name !== 'supervisor' || route().arg !== 'apply') return;
      if (!P.ok || !P.available) { mount(svShell(T('Supervisor application'), 'supervisor', '<div class="card"><p class="small">' + esc(P.error || T('Supervisor applications are not open yet.')) + '</p></div>')); return; }
      if (!P.emailVerified) { mount(svShell(T('Supervisor application'), 'supervisor', emailCardFor())); bindEmailResend(); return; }
      var a = P.application || { kind: 'initial', status: 'draft', experience: {}, areas: [], pathways: [], credentialIds: [], evidence: [] };
      if (a.status === 'submitted') { go('supervisor'); return; }
      var steps = svSteps(a), step = steps.indexOf(r.arg2) >= 0 ? r.arg2 : steps[0], i = steps.indexOf(step);
      var cfg = P.config, acc = S.account;
      var next = function () { return i < steps.length - 1 ? 'supervisor/apply/' + steps[i + 1] : 'supervisor'; };
      var prev = i ? 'supervisor/apply/' + steps[i - 1] : 'supervisor';
      var head = '<p class="eyebrow" style="margin:0 2px 6px">' + esc(T('Step {i} of {n}', { i: i + 1, n: steps.length })) + '</p><div class="progress" aria-hidden="true" style="height:6px;border-radius:99px;background:var(--line);margin:0 0 14px"><div style="height:6px;border-radius:99px;background:var(--teal);width:' + Math.round((i + 1) / steps.length * 100) + '%"></div></div>' +
        (a.kind === 'renewal' && step !== 'submit' ? '<p class="small muted">' + esc(T('Your previous answers are filled in. Change only what is different.')) + '</p>' : '') +
        (a.moreInfo ? '<div class="warn">' + esc(T('The Wavelength team asked: {note}', { note: a.moreInfo })) + '</div>' : '');
      var foot = '<div class="err" hidden role="alert"></div><div class="btns"><button class="btn teal" style="flex:1">' + esc(step === 'submit' ? T('Send application') : T('Save and continue')) + '</button><a class="btn ghost" href="#/' + prev + '">' + esc(T('Back')) + '</a></div>';
      var body = '';
      if (step === 'about') {
        body = (a.kind === 'renewal' ? '' : svHow()) + '<div class="field"><label for="sa0">' + esc(T('Title')) + '</label><select id="sa0" name="title"><option value="">' + esc(T('None')) + '</option>' + ['Dr', 'Prof', 'Mr', 'Mrs', 'Ms', 'Miss', 'Mx'].map(function (t) { return '<option' + (acc.title === t ? ' selected' : '') + '>' + t + '</option>'; }).join('') + '</select></div>' +
          '<div class="two"><div class="field"><label for="sa1">' + esc(T('First name')) + '</label><input id="sa1" name="firstName" type="text" required value="' + esc(acc.firstName || '') + '" autocomplete="given-name"></div><div class="field"><label for="sa2">' + esc(T('Last name')) + '</label><input id="sa2" name="lastName" type="text" required value="' + esc(acc.lastName || '') + '" autocomplete="family-name"></div></div>' +
          '<p class="hint">' + esc(T('Changing your name here changes it on your account too.')) + '</p>' +
          '<div class="field"><label for="sa3">' + esc(T('Role or grade')) + '</label><input id="sa3" name="role" type="text" required value="' + esc(a.role || profile().grade || acc.role || '') + '" placeholder="' + esc(T('For example consultant in emergency medicine')) + '"' + sugAttrs('role', 'sa3') + '>' + sugList('sa3') + '</div>' +
          orgField('sa4', T('Organisation'), a.organisation || acc.organisation, a.organisationId || (a.organisation ? '' : acc.organisationId), true);
      }
      if (step === 'registration') {
        var regs = P.registrations || [];
        var own = regs.map(function (g) { return '<label class="pathcard"><input type="radio" name="regpick" value="' + g.id + '"' + (a.registrationId === g.id && !a.noRegistration ? ' checked' : '') + '><div><b>' + esc(g.regulatorShort + ' ' + g.number) + '</b><span>' + verifyChip(g.status) + '</span></div></label>'; }).join('');
        body = '<p class="small">' + esc(T('Who regulates you?')) + '</p>' + own +
          '<label class="pathcard"><input type="radio" name="regpick" value="new"' + (!regs.length && !a.noRegistration ? ' checked' : '') + '><div><b>' + esc(T('Add a registration')) + '</b></div></label>' +
          '<div id="regnew" class="card" hidden><div class="field"><label for="sr1">' + esc(T('Regulator')) + '</label><select id="sr1">' + cfg.regulators.map(function (g) { return '<option value="' + esc(g.id) + '">' + esc(g.short + ' · ' + g.name) + '</option>'; }).join('') + '</select></div><div class="field"><label for="sr2">' + esc(T('Profession')) + '</label><select id="sr2"></select></div><div class="field"><label for="sr3" id="sr3l">' + esc(T('Registration number')) + '</label><p class="hint" id="sr3h"></p><input id="sr3" type="text" autocomplete="off" autocapitalize="characters"></div></div>' +
          '<label class="pathcard"><input type="radio" name="regpick" value="none"' + (a.noRegistration ? ' checked' : '') + '><div><b>' + esc(T('I am not on a statutory register')) + '</b></div></label>' +
          '<div id="regnone" class="card" hidden><div class="field"><label for="sn1">' + esc(T('Why not?')) + '</label><textarea id="sn1" rows="3" placeholder="' + esc(T('For example: sonographer not registered with the HCPC, or an overseas regulator not listed here')) + '">' + esc(a.noRegistrationReason || '') + '</textarea></div><div class="field"><label for="sn2">' + esc(T('Overseas or other regulator and number (if any)')) + '</label><input id="sn2" type="text" value="' + esc(a.otherRegulator || '') + '"></div></div>' +
          '<p class="small muted">' + esc(T('The Wavelength team checks the official public register by hand. We never ask for a passport or driving licence.')) + '</p>';
      }
      if (step === 'experience') {
        var held = P.credentials || [];
        body = listingBox('svlst', T('Find your listing in an official directory (optional)'), T('FAMUS and FUSIC directories, where Wavelength may use them. Not listed, or no directory for your pathway (for example RCEM)? Tick your credentials below or describe your experience.')) + '<div id="svclaim"></div>' +
          '<p class="small">' + esc(T('Ultrasound credentials you hold (optional). They are issued by the named bodies, not by Wavelength, and listing them does not imply their endorsement.')) + '</p>' +
          held.map(function (c) {
            var t = svEditable(cfg, c), on = a.credentialIds.indexOf(c.id) >= 0 ? ' checked' : '';
            if (!t) return '<label class="pathcard"><input type="checkbox" name="credId" value="' + c.id + '"' + on + '><div><b>' + esc(T(c.label)) + '</b><span>' + esc(c.issuer + ((c.moduleLabels || []).length ? ' · ' + c.moduleLabels.map(T).join(', ') : '')) + '</span> ' + verifyChip(c.status) + '</div></label>';
            // Modules of a credential already held stay editable: ticked as held, a change sends it to be checked again.
            return '<div class="pathcard" style="display:block"><label class="check"><input type="checkbox" name="credId" value="' + c.id + '"' + on + '><span><b>' + esc(T(c.label)) + '</b> · ' + esc(c.issuer) + '</span></label> ' + verifyChip(c.status) +
              '<div class="mods" data-held="' + c.id + '" style="margin:6px 0 0 30px">' + t.modules.map(function (m) { return '<label class="check"><input type="checkbox" name="hmod-' + c.id + '" value="' + esc(m.id) + '"' + (c.modules.indexOf(m.id) >= 0 ? ' checked' : '') + '><span>' + esc(T(m.label)) + '</span></label>'; }).join('') +
              '<p class="small muted" style="margin:6px 0 0">' + esc(T('Changing the modules sends this credential to be checked again. Your reference, dates and evidence stay.')) + '</p></div></div>';
          }).join('') +
          cfg.credentialTypes.filter(function (t) { return !held.some(function (c) { return c.type === t.id; }); }).map(function (t) { return '<div class="pathcard" style="display:block"><label class="check"><input type="checkbox" name="credType" value="' + esc(t.id) + '"><span><b>' + esc(T(t.label)) + '</b> · ' + esc(t.issuer) + '</span></label><div class="mods" data-for="' + esc(t.id) + '" hidden style="margin:6px 0 0 30px">' + t.modules.map(function (m) { return '<label class="check"><input type="checkbox" name="mod-' + esc(t.id) + '" value="' + esc(m.id) + '"' + (t.modules.length === 1 ? ' checked' : '') + '><span>' + esc(T(m.label)) + '</span></label>'; }).join('') + '</div></div>'; }).join('') +
          '<h3 style="margin:16px 0 8px">' + esc(T('Your experience')) + '</h3>' +
          '<div class="field"><label for="se1">' + esc(T('Years of ultrasound practice')) + '</label><select id="se1" name="years"><option value="">' + esc(T('Choose')) + '</option>' + cfg.bands.years.map(function (b) { return '<option value="' + esc(b) + '"' + (a.experience.years === b ? ' selected' : '') + '>' + esc(T(b)) + '</option>'; }).join('') + '</select></div>' +
          '<div class="field"><label for="se2b">' + esc(T('Approximate number of scans you have performed')) + '</label><select id="se2b" name="scans"><option value="">' + esc(T('Choose')) + '</option>' + cfg.bands.scans.map(function (b) { return '<option value="' + esc(b) + '"' + (a.experience.scans === b ? ' selected' : '') + '>' + esc(T(b)) + '</option>'; }).join('') + '</select></div>' +
          svYesNo('teaching', T('Do you teach ultrasound?'), a.experience.teaching) + svYesNo('supervision', T('Have you supervised trainees\' scanning before?'), a.experience.supervision) +
          '<div class="field"><label for="se5">' + esc(T('Departmental ultrasound role (optional)')) + '</label><input id="se5" name="deptRole" type="text" value="' + esc(a.experience.deptRole || '') + '" placeholder="' + esc(T('For example ultrasound lead')) + '"' + sugAttrs('deptRole', 'se5') + '>' + sugList('se5') + '</div>';
      }
      if (step === 'evidence') {
        body = '<p class="small">' + esc(T('Choose either route. Both can be sent.')) + '</p>' +
          '<div class="card"><h3>' + esc(T('Upload supporting documents (recommended)')) + '</h3><p class="small muted">' + esc(T('A certificate, FAMUS, FUSIC or RCEM evidence, a course or trainer certificate, a letter from your employer or clinical ultrasound lead, or local credentialing. Up to five files, PDF, JPEG or PNG, 1 MB each.')) + '</p>' +
          '<ul class="small" id="evlist" style="padding-left:18px">' + a.evidence.map(function (e) { return '<li>' + esc(e.fileName || e.description || T(e.kind)) + (e.purged ? ' (' + esc(T('deleted after the decision')) + ')' : '') + ' <button type="button" class="link" data-evrm="' + e.id + '">' + esc(T('Remove')) + '</button></li>'; }).join('') + '</ul>' +
          (a.evidence.length < 5 ? '<div class="field"><label for="ev9">' + esc(T('Add a file')) + '</label><input id="ev9" type="file" accept="application/pdf,image/jpeg,image/png"></div><div class="field"><label for="ev8">' + esc(T('What is it?')) + '</label><select id="ev8"><option value="certificate">' + esc(T('Certificate')) + '</option><option value="letter">' + esc(T('Letter or email confirming the role')) + '</option><option value="institution">' + esc(T('NHS or institutional confirmation')) + '</option><option value="body_correspondence">' + esc(T('Correspondence from the awarding body')) + '</option><option value="other">' + esc(T('Other')) + '</option></select></div><div class="btns"><button type="button" class="btn sm" id="evup">' + esc(T('Upload')) + '</button></div>' : '') +
          '<p class="hint">' + esc(T('Only the Wavelength verification team sees your documents. Cover anything not needed, such as your date of birth or home address. Files are deleted 30 days after the decision.')) + '</p></div>' +
          '<div class="card"><h3>' + esc(T('Explain your experience and basis for supervising')) + '</h3><p class="small muted">' + esc(T('If you do not have documents available, tell us about your years of practice, current role, teaching, previous supervision, approximate scan numbers, leadership, courses taught and any local credentialing. Optional if you upload documents.')) + '</p><textarea id="sj" name="justification" rows="8" maxlength="6000">' + esc(a.justification || '') + '</textarea><p class="hint" id="sjc"></p></div>';
      }
      if (step === 'areas') {
        body = '<p class="small">' + esc(T('Which areas do you supervise? The Wavelength team matches these to pathway modules.')) + '</p>' +
          cfg.areas.map(function (x) { return '<label class="check"><input type="checkbox" name="area" value="' + esc(x.id) + '"' + (a.areas.indexOf(x.id) >= 0 ? ' checked' : '') + '><span>' + esc(T(x.label)) + '</span></label>'; }).join('') +
          '<h3 style="margin:16px 0 8px">' + esc(T('Which pathways do your trainees follow?')) + '</h3>' +
          cfg.pathways.map(function (x) { return '<label class="check"><input type="checkbox" name="pw" value="' + esc(x.id) + '"' + (a.pathways.indexOf(x.id) >= 0 ? ' checked' : '') + '><span>' + esc(T(x.label)) + '</span></label>'; }).join('');
      }
      if (step === 'changes') {
        body = '<p class="small">' + esc(T('Has anything changed in your professional circumstances since your last approval: your registration, role, organisation, credentials or the areas you supervise?')) + '</p>' +
          '<label class="check"><input type="checkbox" id="nc" name="nothingChanged" value="1"' + (a.nothingChanged ? ' checked' : '') + '><span>' + esc(T('Nothing material has changed')) + '</span></label>' +
          '<div class="field"><label for="cn">' + esc(T('What has changed')) + '</label><textarea id="cn" rows="4" maxlength="3000">' + esc(a.changesNote || '') + '</textarea></div>' +
          '<p class="small muted">' + esc(T('Anything that has expired or changed since your last approval needs updated information or evidence. Unchanged items need nothing new.')) + '</p>';
      }
      if (step === 'submit') {
        var dl = function (k, v) { return v ? '<dt>' + esc(T(k)) + '</dt><dd>' + esc(v) + '</dd>' : ''; };
        var reg = (P.registrations || []).filter(function (g) { return g.id === a.registrationId; })[0];
        body = '<div class="detail"><dl>' + dl('Name', acc.name) + dl('Role or grade', a.role) + dl('Organisation', a.organisation) +
          dl('Registration', a.noRegistration ? T('Not on a statutory register') : reg ? reg.regulatorShort + ' ' + reg.number : '') +
          dl('Years of ultrasound practice', a.experience.years ? T(a.experience.years) : '') + dl('Approximate number of scans', a.experience.scans ? T(a.experience.scans) : '') +
          dl('Documents', a.evidence.length ? String(a.evidence.length) : T('None')) + dl('Written explanation', a.justification ? T('{n} characters', { n: a.justification.length }) : '') +
          dl('Areas', a.areas.map(function (id) { return T((cfg.areas.filter(function (x) { return x.id === id; })[0] || { label: id }).label); }).join(', ')) +
          (a.kind === 'renewal' ? dl('What has changed', a.nothingChanged ? T('Nothing material has changed') : a.changesNote) : '') + '</dl></div>' +
          '<div class="card"><label class="check"><input type="checkbox" id="decl" name="declaration" value="1"><span>' + esc(T(cfg.declaration)) + '</span></label></div>' +
          // 12 Nov 2026 (owner): approved supervisors are listed in supervisor search unless they opt out here.
          '<div class="card"><label class="check"><input type="checkbox" id="svoptout"' + (P.searchable === false ? ' checked' : '') + '><span>' + esc(T('Do not list me in Wavelength supervisor search')) + '</span></label><p class="small muted" style="margin:8px 0 0">' + esc(T('Once approved, logged-in learners can find you by name and ask to link: they see your name, role, organisation and approved areas, never your email. You can change this at any time.')) + '</p></div>';
      }
      mount(svShell(T(SV_STEP_LABEL[step]), prev, head + '<form id="svf" novalidate>' + body + foot + '</form>'));
      svBindStep(step, a, P);
      var f = $('#svf'), err = $('.err', f);
      var fail = function (msg) { busy($('button.teal', f), false); err.textContent = msg; err.hidden = false; scrollToField(err, true); };
      f.addEventListener('submit', function (ev) {
        ev.preventDefault(); err.hidden = true;
        var d = svCollect(step, f, a, P);
        if (typeof d === 'string') return fail(d);
        var b = $('button.teal', f); busy(b, true, step === 'submit' ? T('Sending…') : T('Saving…'));
        var oo = $('#svoptout', f);
        var send = step === 'submit' ? api('/api/app/supervisor/submit', { declaration: true, searchOptOut: !!(oo && oo.checked) }) : api('/api/app/supervisor/application', d);
        send.then(function (res) {
          if (!res.ok) { if (res.step && res.step !== step && step === 'submit') { toast(res.error, 5000); go('supervisor/apply/' + res.step); return; } return fail(res.error || T('Something went wrong.')); }
          if (res.application) { S.sup = S.sup || P; S.sup.application = res.application; }
          if (step === 'submit') { S.sup = null; svSent(res); return; }
          go(next());
        }).catch(function () { fail(T('Could not save. Check your connection.')); });
      });
    }).catch(function () { toast(T('Could not load. Check your connection.')); });
  }
  // ---------- Official directory search (name autocomplete, October 2026) ----------
  // Searches the official supervisor directories Wavelength may use (worker/monitor/api.js), from three letters, as
  // a labelled combobox: arrows move, Enter picks, Escape closes, every option is a 44 px target. Results show name,
  // organisation, directory and listed roles, never contact details. When directory search is off the box is not
  // shown and manual entry stays the route.
  var ROLE_WORD = { supervisor: 'Supervisor', trainer: 'Trainer', mentor: 'Mentor' };
  function listingRoles(roles) {
    var by = {};
    // Module names as the logbook names them ("Lung", "DVT"), translated; the raw id only if a module is unknown.
    (roles || []).forEach(function (r) { var pw = PATHS[String(r.module).split('-')[0]], mod = pw && (pw.modules || []).filter(function (x) { return x.id === r.module; })[0]; (by[r.role] = by[r.role] || []).push(mod ? T(mod.label) : r.module); });
    return Object.keys(by).map(function (k) { return T(ROLE_WORD[k] || k) + ': ' + by[k].join(', '); }).join(' · ');
  }
  function listingBox(id, label, hint) {
    return '<div class="field listing" data-listing="' + id + '" hidden><label for="' + id + '">' + esc(label) + '</label><input id="' + id + '" type="search" autocomplete="off" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="' + id + '-list" aria-describedby="' + id + '-h" placeholder="' + esc(T('Start typing their name')) + '"><p class="hint" id="' + id + '-h">' + esc(hint) + '</p><ul class="listing-list" id="' + id + '-list" role="listbox" hidden></ul><p class="small muted" data-listing-note aria-live="polite"></p></div>';
  }
  function bindListing(id, onPick, opts) {
    var wrap = $('[data-listing="' + id + '"]'); if (!wrap) return;
    var input = $('#' + id), list = $('#' + id + '-list'), note = $('[data-listing-note]', wrap), timer = 0, items = [], active = -1, seq = 0;
    var close = function () { list.hidden = true; input.setAttribute('aria-expanded', 'false'); input.removeAttribute('aria-activedescendant'); active = -1; };
    var mark = function (i) { active = i; $$('li', list).forEach(function (li, j) { li.setAttribute('aria-selected', j === i ? 'true' : 'false'); }); if (i >= 0) input.setAttribute('aria-activedescendant', id + '-o' + i); };
    var pick = function (i) { var it = items[i]; if (!it) return; close(); input.value = it.name; onPick(it); };
    var show = function (res) {
      items = res.results || [];
      note.textContent = items.length ? T(res.note || '') : input.value.trim().length >= 1 ? T('No listing found. Check the spelling, or enter the details by hand.') : '';
      list.innerHTML = items.map(function (r, i) { return '<li role="option" id="' + id + '-o' + i + '" aria-selected="false" data-i="' + i + '"><b>' + esc(r.name) + '</b>' + (r.onWavelength ? ' <span class="chip green">' + esc(T('On Wavelength')) + '</span>' : '') + '<span class="small muted">' + esc([r.organisation, r.source].filter(Boolean).join(' · ')) + '</span><span class="small">' + esc(listingRoles(r.roles)) + '</span></li>'; }).join('');
      list.hidden = !items.length; input.setAttribute('aria-expanded', items.length ? 'true' : 'false'); mark(-1);
      $$('li', list).forEach(function (li) { li.onmousedown = function (e) { e.preventDefault(); }; li.onclick = function () { pick(Number(li.dataset.i)); }; });
    };
    input.addEventListener('input', function () {
      clearTimeout(timer);
      var q = input.value.trim();
      if (!q.replace(/\s/g, '').length) { close(); note.textContent = ''; return; } // 15 Nov 2026: from the first letter
      timer = setTimeout(function () { var my = ++seq; api('/api/app/listings/search?q=' + encodeURIComponent(q) + (opts && opts.pathway ? '&pathway=' + encodeURIComponent(opts.pathway) : '')).then(function (res) { if (my === seq && res.ok) show(res); }).catch(function () { note.textContent = T('Could not search. Check your connection, or enter the details by hand.'); }); }, 250);
    });
    input.addEventListener('keydown', function (e) {
      if (list.hidden) return;
      if (e.key === 'ArrowDown') { e.preventDefault(); mark(Math.min(items.length - 1, active + 1)); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); mark(Math.max(0, active - 1)); }
      else if (e.key === 'Enter' && active >= 0) { e.preventDefault(); pick(active); }
      else if (e.key === 'Escape') { e.preventDefault(); close(); }
    });
    input.addEventListener('blur', function () { setTimeout(close, 150); });
    // Shown only when the server says directory search is available.
    api('/api/app/listings/search?q=').then(function (res) { if (res.ok && res.available) wrap.hidden = false; }).catch(function () { /* stays hidden: manual entry */ });
  }
  function svYesNo(name, label, v) {
    return '<div class="field"><span class="lab">' + esc(label) + '</span><div class="seg"><input type="radio" name="' + name + '" id="' + name + 'y" value="yes"' + (v === true ? ' checked' : '') + '><label for="' + name + 'y">' + esc(T('Yes')) + '</label><input type="radio" name="' + name + '" id="' + name + 'n" value="no"' + (v === false ? ' checked' : '') + '><label for="' + name + 'n">' + esc(T('No')) + '</label></div></div>';
  }
  function svBindStep(step, a, P) {
    if (step === 'about') bindOrg(app, 'sa4');
    if (step === 'registration') {
      var show = function () { var v = ($('input[name=regpick]:checked') || {}).value; $('#regnew').hidden = v !== 'new'; $('#regnone').hidden = v !== 'none'; };
      $$('input[name=regpick]').forEach(function (x) { x.onchange = show; }); show();
      var rg = $('#sr1'), setReg = function () { var g = P.config.regulators.filter(function (x) { return x.id === rg.value; })[0] || P.config.regulators[0]; $('#sr2').innerHTML = g.professions.map(function (x) { return '<option value="' + esc(x) + '">' + esc(T(x)) + '</option>'; }).join(''); $('#sr3l').textContent = T(g.numberLabel); $('#sr3h').textContent = T(g.numberHint); };
      rg.onchange = setReg; setReg();
    }
    if (step === 'experience') $$('input[name=credType]').forEach(function (x) { x.onchange = function () { $('.mods[data-for="' + x.value + '"]').hidden = !x.checked; }; });
    // "This listing is me": a claim the Wavelength team confirms before it counts. The credentials the listing shows
    // are ticked for the applicant, who can still change them.
    if (step === 'experience') bindListing('svlst', function (r) {
      var box = $('#svclaim');
      box.innerHTML = '<div class="card"><p class="small"><b>' + esc(T('Is this you?')) + '</b> ' + esc([r.name, r.organisation, r.source].filter(Boolean).join(' · ')) + '<br>' + esc(listingRoles(r.roles)) + '</p><div class="btns"><button type="button" class="btn teal sm" data-claim>' + esc(T('This is me')) + '</button><button type="button" class="btn ghost sm" data-noclaim>' + esc(T('Not me')) + '</button></div></div>';
      $('[data-noclaim]', box).onclick = function () { box.innerHTML = ''; $('#svlst').value = ''; $('#svlst').focus(); };
      $('[data-claim]', box).onclick = function () {
        var b = $('[data-claim]', box); busy(b, true);
        api('/api/app/listings/claim', { ref: r.ref }).then(function (res) {
          if (!res.ok) { busy(b, false); toast(res.error, 5000); return; }
          (res.credentials || []).forEach(function (c) {
            var t = $('input[name=credType][value="' + c.type + '"]');
            if (t && !t.checked) { t.checked = true; $('.mods[data-for="' + c.type + '"]').hidden = false; }
            c.modules.forEach(function (m) { var x = $('input[name="mod-' + c.type + '"][value="' + m + '"]'); if (x) x.checked = true; });
          });
          box.innerHTML = '<div class="ok" role="status">' + esc(T(res.message)) + '</div>';
        }).catch(function () { busy(b, false); toast(T('Could not save. Check your connection.')); });
      };
    });
    if (step === 'experience') $$('.mods[data-held] input').forEach(function (x) { x.addEventListener('change', function () { var id = x.closest('.mods').dataset.held, box = $('input[name=credId][value="' + id + '"]'); if (box) box.checked = true; }); });
    if (step === 'evidence') {
      var sj = $('#sj'), cnt = function () { $('#sjc').textContent = T('{n} characters', { n: sj.value.length }) + (a.evidence.length ? '' : ' · ' + T('at least 80 without documents')); };
      sj.oninput = cnt; cnt();
      $$('[data-evrm]').forEach(function (b) { b.onclick = function () { api('/api/app/supervisor/evidence/remove', { id: Number(b.dataset.evrm) }).then(function (res) { if (res.ok) { a.evidence = res.evidence; viewSupervisorApply(route()); } else toast(res.error); }); }; });
      var up = $('#evup'); if (up) up.onclick = function () {
        var file = $('#ev9').files[0]; if (!file) { toast(T('Choose a file first.')); return; }
        // Save the explanation typed so far, so the screen can redraw after the upload without losing it.
        var keep = sj.value;
        svShrink(file).then(function (blob) {
          if (blob.size > 1048576) { toast(T('Files can be up to 1 MB. Save a smaller PDF or photo.'), 4000); return; }
          busy(up, true, T('Uploading…'));
          var uid = 'u' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
          var q = 'subject=application&id=' + a.id + '&kind=' + encodeURIComponent($('#ev8').value) + '&description=&name=' + encodeURIComponent(file.name) + '&uploadId=' + uid;
          return api('/api/app/supervisor/application', { justification: keep }).then(function (s1) {
            if (s1.application) a.id = s1.application.id;
            q = q.replace(/&id=[^&]*/, '&id=' + a.id);
            return NAT.net('/api/app/supervisor/evidence?' + q, { method: 'POST', credentials: 'same-origin', headers: { Accept: 'application/json', 'Content-Type': blob.type || 'application/octet-stream' }, body: blob }).then(function (r) { return r.json(); });
          }).then(function (res) { busy(up, false); if (!res.ok) { toast(T(res.error || 'Something went wrong.'), 5000); return; } toast(T('Uploaded.')); S.sup = null; viewSupervisorApply(route()); });
        }).catch(function () { busy(up, false); toast(T('Could not upload. Check your connection.')); });
      };
    }
  }
  // Photos of certificates are shrunk on the phone (longest side 2000 px, JPEG) so they fit under 1 MB.
  function svShrink(file) {
    if (!/^image\/(jpeg|png)$/.test(file.type) || file.size <= 900000) return Promise.resolve(file);
    return new Promise(function (ok) {
      var img = new Image(), u = URL.createObjectURL(file);
      img.onload = function () { var k = Math.min(1, 2000 / Math.max(img.width, img.height)); var c = document.createElement('canvas'); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k); c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(u); c.toBlob(function (b) { ok(b || file); }, 'image/jpeg', 0.85); };
      img.onerror = function () { URL.revokeObjectURL(u); ok(file); };
      img.src = u;
    });
  }
  // The credential type of a held credential when its modules can be changed here (more than one to choose from).
  function svEditable(cfg, c) {
    var t = ((cfg && cfg.credentialTypes) || []).filter(function (x) { return x.id === c.type; })[0];
    return t && t.modules.length > 1 && ['revoked', 'withdrawn'].indexOf(c.status) < 0 ? t : null;
  }
  // Reads one step into the fields saveDraft expects, or returns a message for the learner.
  function svCollect(step, f, a, P) {
    var v = function (id) { var el = $('#' + id, f); return el ? el.value.trim() : ''; };
    if (step === 'about') {
      if (!v('sa1') || !v('sa2')) return T('Enter your first and last name.');
      if (!v('sa3')) return T('Enter your role or grade.');
      if (!v('sa4')) return T('Enter your organisation.');
      var oid = $('input[name=organisationId]', f);
      return { title: v('sa0'), firstName: v('sa1'), lastName: v('sa2'), role: v('sa3'), organisation: v('sa4'), organisationId: oid && oid.value || null };
    }
    if (step === 'registration') {
      var pick = ($('input[name=regpick]:checked', f) || {}).value;
      if (!pick) return T('Choose your registration, add one, or tell us you are not on a statutory register.');
      if (pick === 'none') { if (v('sn1').length < 10) return T('Tell us briefly why you are not on a statutory register.'); return { noRegistration: { reason: v('sn1'), otherRegulator: v('sn2') } }; }
      if (pick === 'new') { if (!v('sr3')) return T('Enter your registration number.'); return { registration: { regulator: v('sr1'), profession: v('sr2'), number: v('sr3'), organisation: a.organisation || S.account.organisation || '', role: a.role || '' } }; }
      return { useRegistration: Number(pick) };
    }
    if (step === 'experience') {
      var creds = [], bad = '';
      $$('input[name=credType]:checked', f).forEach(function (x) { var mods = $$('input[name="mod-' + x.value + '"]:checked', f).map(function (m) { return m.value; }); if (!mods.length) bad = T('Choose at least one module for each credential you ticked.'); creds.push({ type: x.value, modules: mods }); });
      var amend = [];
      (P.credentials || []).forEach(function (c) {
        if (!svEditable(P.config, c) || !$('.mods[data-held="' + c.id + '"]', f)) return;
        var now = $$('input[name="hmod-' + c.id + '"]:checked', f).map(function (m) { return m.value; });
        if (!now.length) bad = T('Keep at least one module for each credential you hold.');
        var add = now.filter(function (m) { return c.modules.indexOf(m) < 0; }), remove = c.modules.filter(function (m) { return now.indexOf(m) < 0; });
        if (add.length || remove.length) amend.push({ id: c.id, add: add, remove: remove });
      });
      if (bad) return bad;
      var yn = function (n) { var c = $('input[name=' + n + ']:checked', f); return c ? c.value === 'yes' : null; };
      if (!v('se1') || !v('se2b')) return T('Answer how long you have practised ultrasound and roughly how many scans you have done.');
      var d = { credentialIds: $$('input[name=credId]:checked', f).map(function (x) { return Number(x.value); }), experience: { years: v('se1'), scans: v('se2b'), teaching: yn('teaching'), supervision: yn('supervision'), deptRole: v('se5') } };
      if (creds.length) d.credentials = creds;
      if (amend.length) d.credentialModules = amend;
      return d;
    }
    if (step === 'evidence') {
      var j = v('sj');
      if (!a.evidence.length && j.length < 80) return T('Upload a supporting document, or explain your experience and basis for supervising (at least 80 characters).');
      return { justification: j, evidenceMode: a.evidence.length && j ? 'both' : a.evidence.length ? 'documents' : 'explanation' };
    }
    if (step === 'areas') {
      var areas = $$('input[name=area]:checked', f).map(function (x) { return x.value; });
      if (!areas.length) return T('Choose at least one area you supervise.');
      return { areas: areas, pathways: $$('input[name=pw]:checked', f).map(function (x) { return x.value; }) };
    }
    if (step === 'changes') {
      var nc = $('#nc', f).checked, note = v('cn');
      if (!nc && !note) return T('Tell us what has changed, or confirm that nothing material has changed.');
      return { nothingChanged: nc, changesNote: note };
    }
    if (step === 'submit') { if (!$('#decl', f).checked) return T('Tick the declaration to send your application.'); return {}; }
    return {};
  }
  function svSent(res) {
    mount(svShell(T('Application sent'), 'supervisor', '<div class="card dark"><h3>' + esc(T(res.message || 'Your supervisor application is being reviewed.')) + '</h3><p class="muted small">' + esc(T(res.reviewTime || '')) + '</p></div><p class="small">' + esc(T('We have emailed you a copy. We will contact you if we need more information.')) + '</p><div class="btns"><a class="btn teal block" href="#/supervisor">' + esc(T('Done')) + '</a></div>'));
  }
  function viewSupervisorStop() {
    var cons = ['Your Wavelength supervisor status will end.', 'You will not be able to complete new supervisor sign-offs or assessments.', 'Existing valid sign-offs and assessments remain part of your trainees\' historical portfolios.', 'Your current trainees will need to arrange ongoing supervision. Wavelength will tell them, without giving a reason.', 'Outstanding supervision requests will no longer be actionable by you. They go back to your trainees.', 'You may apply again as a supervisor in the future.'];
    mount(svShell(T('Stop being a Wavelength supervisor'), 'supervisor',
      '<div class="card"><p class="small"><b>' + esc(T('Before you confirm:')) + '</b></p><ul class="small" style="padding-left:18px;margin:0">' + cons.map(function (c) { return '<li style="margin:4px 0">' + esc(T(c)) + '</li>'; }).join('') + '</ul></div>' +
      '<form id="stf" class="card"><div class="field"><label for="st1">' + esc(T('Reason (optional)')) + '</label><select id="st1">' + Object.keys(SV_REASONS).map(function (k) { return '<option value="' + k + '"' + (k === 'prefer_not_to_say' ? ' selected' : '') + '>' + esc(T(SV_REASONS[k])) + '</option>'; }).join('') + '</select><p class="hint">' + esc(T('Kept for Wavelength\'s records only. It is never shown to your trainees.')) + '</p></div>' +
      '<div class="field" id="st2w" hidden><label for="st2">' + esc(T('Tell us more (optional)')) + '</label><input id="st2" type="text" maxlength="500"></div>' +
      '<label class="check"><input type="checkbox" id="st3"><span>' + esc(T('I understand. Stop my Wavelength supervisor status now.')) + '</span></label><div class="err" hidden role="alert"></div>' +
      '<div class="btns"><button class="btn danger block">' + esc(T('Stop being a Wavelength supervisor')) + '</button><a class="btn ghost block" href="#/supervisor">' + esc(T('Keep my supervisor status')) + '</a></div><p class="small muted">' + esc(T('Your account and logbook are not affected.')) + '</p></form>'));
    $('#st1').onchange = function () { $('#st2w').hidden = this.value !== 'other'; };
    $('#stf').addEventListener('submit', function (ev) {
      ev.preventDefault(); var err = $('.err', this), b = $('button.danger', this); err.hidden = true;
      if (!$('#st3').checked) { err.textContent = T('Tick the box to confirm.'); err.hidden = false; return; }
      busy(b, true);
      api('/api/app/supervisor/stop', { confirm: true, reason: $('#st1').value, note: $('#st2').value }).then(function (res) {
        busy(b, false);
        if (!res.ok) { err.textContent = res.error || T('Something went wrong.'); err.hidden = false; return; }
        S.sup = null; loadLinks(); loadMe(); toast(T('Your Wavelength supervisor status has ended. We have emailed you a confirmation.'), 5000); go('supervisor');
      }).catch(function () { busy(b, false); err.textContent = T('Could not save. Check your connection.'); err.hidden = false; });
    });
  }

  // ---------- Requests that came back (decision 3): reassign, send to a one-off assessor, or cancel ----------
  function approvedLinks() { return activeSupervisors().filter(function (s) { return s.state === 'active' || s.state === 'not_verified' || !s.state; }); }
  // Why a request came back: declined by the supervisor (with their reason) or the supervisor is no longer available.
  function supervisorOf(uid) { var s = ((S.links || {}).supervisors || []).find(function (x) { return x.supervisorId === uid; }); return s || null; }
  function returnedText(r) { if (r && r.reason === 'more_info') { var who = supervisorOf(r.from); return T('{name} asked for more information: {note}', { name: who ? (who.name || who.email) : T('Your supervisor'), note: r.note || '' }); } return r && r.reason === 'declined' ? (r.note ? T('Declined by the supervisor: {note}', { note: r.note }) : T('Declined by the supervisor.')) : T('Came back to you: the supervisor is no longer available.'); }
  function returnedSheet(kind, code, label) {
    var sups = approvedLinks();
    var path = kind === 'assessment' ? '/api/app/assessment/' : '/api/app/signoff/';
    sheet('<h2>' + esc(T('Send this request on')) + '</h2><p class="muted small">' + esc(T('{what} came back to you because supervision with that supervisor ended or they are no longer available. Nothing needs re-entering.', { what: label })) + '</p>' +
      (sups.length ? '<div class="field"><label for="rs1">' + esc(T('Another supervisor')) + '</label><select id="rs1">' + sups.map(function (s) { return '<option value="' + s.id + '">' + esc(s.name || s.email || '') + '</option>'; }).join('') + '</select></div><div class="btns"><button class="btn teal block" data-rs="reassign">' + esc(T('Send to their dashboard')) + '</button></div>' : '<p class="small muted">' + esc(T('You have no other approved supervisor linked. Invite one under Me, Your supervisors, or send a one-off link.')) + '</p>') +
      '<div class="field" style="margin-top:12px"><label for="rs2">' + esc(T('One-off assessor name (optional)')) + '</label><input id="rs2" type="text"></div><div class="btns"><button class="btn block" data-rs="relink">' + esc(T('Create a one-off link')) + '</button><button class="btn ghost block" data-rs="cancel">' + esc(T('Cancel request')) + '</button></div><div class="err" hidden role="alert"></div>', function (root) {
      $$('[data-rs]', root).forEach(function (b) { b.onclick = function () {
        var act = b.dataset.rs, err = $('.err', root); err.hidden = true;
        var body = act === 'reassign' ? { code: code, supervisorLink: Number($('#rs1', root).value) } : act === 'relink' ? { code: code, supervisorName: $('#rs2', root).value } : { code: code };
        busy(b, true);
        api(path + act, body).then(function (res) {
          busy(b, false);
          if (!res.ok) { err.textContent = res.error || T('Something went wrong.'); err.hidden = false; return; }
          closeSheet();
          if (act === 'relink') linkReady({ link: res.link }, kind === 'assessment' ? T('Please complete my ultrasound assessment on Wavelength: {link}', { link: res.link }) : T('Please sign off my ultrasound scans in my Wavelength logbook: {link}', { link: res.link }), kind === 'assessment' ? T('Ultrasound assessment') : T('Ultrasound logbook sign-off'));
          else toast(act === 'reassign' ? T('Sent to their dashboard.') : T('Request cancelled.'));
          if (kind === 'assessment') loadAssessments().then(function () { render(true); }); else if (route().name === 'signoff') viewSignoff(route());
        }).catch(function () { busy(b, false); toast(T('Could not save. Check your connection.')); });
      }; });
    });
  }

  // ---------- Sheets ----------
  // Sheets are modal dialogs: focus stays inside until they close, Escape closes them, and focus returns to the
  // control that opened them.
  var sheetOpener = null;
  var FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]):not([type=hidden]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
  // opts.anchor: open as a pop-up anchored to that element (More info on a wide screen) instead of a bottom sheet.
  // Same dialog, focus trap, Escape, outside tap and Android back behaviour either way.
  function sheet(html, bind, opts) {
    var opener = document.querySelector('.sheet-bg') ? sheetOpener : document.activeElement;
    closeSheet(true);
    sheetOpener = opener;
    var pop = opts && opts.anchor;
    var bg = document.createElement('div'); bg.className = 'sheet-bg' + (pop ? ' pop' : ''); bg.innerHTML = '<div class="sheet' + (pop ? ' pop' : '') + '" role="dialog" aria-modal="true" tabindex="-1">' + (pop ? '' : '<div class="grab"></div>') + html + '</div>';
    var dlg = bg.firstChild, h2 = dlg.querySelector('h2');
    if (h2) { h2.id = h2.id || 'sh-' + Date.now().toString(36); dlg.setAttribute('aria-labelledby', h2.id); }
    bg.addEventListener('click', function (e) { if (e.target === bg || e.target.closest('[data-close]')) { if (e.target.closest('[data-fresh]')) draftImages = []; closeSheet(); } });
    bg.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') { e.preventDefault(); closeSheet(); return; }
      if (e.key !== 'Tab') return;
      var f = $$(FOCUSABLE, dlg).filter(function (x) { return x.offsetParent !== null; });
      if (!f.length) { e.preventDefault(); dlg.focus(); return; }
      var a = f[0], z = f[f.length - 1];
      if (e.shiftKey && (document.activeElement === a || document.activeElement === dlg)) { e.preventDefault(); z.focus(); }
      else if (!e.shiftKey && document.activeElement === z) { e.preventDefault(); a.focus(); }
    });
    document.body.appendChild(bg);
    if (pop) { popAnchor = pop; placePop(); }
    var first = bg.querySelector('input, button, a');
    setTimeout(function () { if (first && first.tagName === 'INPUT' && first.type !== 'checkbox' && first.type !== 'radio') first.focus(); else if (bg.isConnected && !dlg.contains(document.activeElement)) dlg.focus(); }, 50);
    if (bind) bind(bg);
  }
  // The pop-up follows its button when the window changes (rotation, folding or unfolding a Fold): it moves, or,
  // when there is no longer room beside the button, the same content reopens as a bottom sheet.
  var popAnchor = null;
  function placePop() {
    var d = document.querySelector('.sheet.pop');
    if (!d || !popAnchor || !popAnchor.isConnected) return;
    if (WLV.placement(window.innerWidth, window.innerHeight) === 'sheet') { var inner = d.innerHTML; popAnchor = null; sheet(inner); return; }
    var r = popAnchor.getBoundingClientRect(), at = WLV.popoverAt({ left: r.left, top: r.top, bottom: r.bottom, right: r.right }, { w: d.offsetWidth, h: d.offsetHeight }, { w: window.innerWidth, h: window.innerHeight });
    d.style.left = at.left + 'px'; d.style.top = at.top + 'px'; d.dataset.side = at.side;
  }
  window.addEventListener('resize', function () { if (document.querySelector('.sheet.pop')) placePop(); });
  // Escape closes the open sheet even before focus has moved into it (the sheet takes focus just after it opens).
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && !e.defaultPrevented && document.querySelector('.sheet-bg') && !document.querySelector('.editor')) { e.preventDefault(); closeSheet(); } });
  function closeSheet(keepOpener) {
    // 1.0.11: a closing sheet fades and slides away (160 ms). It stops being a sheet at once (renamed, inert), so
    // nothing that checks for an open sheet sees it, and a new sheet can open straight away.
    var had = $$('.sheet-bg'), still = reducedMotion();
    had.forEach(function (s) { if (still || keepOpener || s.classList.contains('pop')) { s.remove(); return; } s.className = 'sheet-gone'; s.setAttribute('aria-hidden', 'true'); s.inert = true; var d = s.firstChild; if (d) { d.className = 'sheet-was'; $$('[id]', s).forEach(function (x) { x.removeAttribute('id'); }); } setTimeout(function () { s.remove(); }, 170); });
    if (keepOpener || !had.length) return;
    setTimeout(redrawSynced, 0); // after any sheet opened in its place
    var o = sheetOpener; sheetOpener = null;
    if (o && o.isConnected && o.focus) try { o.focus({ preventScroll: true }); } catch (e) { /* not focusable */ }
  }

  // ---------- Export ----------
  // Files are built in English, whatever the app language, so any assessor or portfolio can read them and the PDF
  // fonts carry every character. The screens around them follow the app language.
  function scansIn(pid) { var pw = PATHS[pid]; if (!pw || pid === 'general') return live().length; return live().filter(function (e) { return pw.modules.some(function (m) { return m.types.indexOf(e.type) >= 0; }); }).length; }
  function defaultDest() {
    var best = null, n = 0, p = myPaths();
    DESTS.forEach(function (x) { if (x.pathway && p.indexOf(x.pathway) >= 0) { var c = scansIn(x.pathway); if (c > n) { n = c; best = x.id; } } });
    return best || 'other';
  }
  function viewExport(r) {
    var ents = live(), first = ents.map(function (e) { return e.date; }).sort()[0] || today();
    var dest = (r && r.q.get('to')) || defaultDest();
    mount(shell({ title: T('Export'), back: 'log' },
      '<p class="muted small">' + esc(T('Exports build on this phone, in English so any assessor can read them. A verified summary sends only counts and dates to your account, never images or findings.')) + '</p><form id="xf">' +
      '<div class="field"><label for="ds">' + esc(T('Where is it going?')) + '</label><select id="ds" name="destination">' + DESTS.map(function (x) { return '<option value="' + x.id + '"' + (x.id === dest ? ' selected' : '') + '>' + esc(T(x.label)) + '</option>'; }).join('') + '</select></div>' +
      '<div class="field"><span class="lab">' + esc(T('Format')) + '</span>' + seg('fmt', [{ id: 'pdf', label: 'PDF for your portfolio' }, { id: 'xlsx', label: 'Excel' }, { id: 'csv', label: 'CSV' }, { id: 'layout', label: 'Logbook layout' }], 'pdf') + '<p class="hint" id="layhint" hidden></p></div>' +
      '<div class="two"><div class="field"><label for="from">' + esc(T('From')) + '</label><input type="date" id="from" name="from" value="' + first + '"></div><div class="field"><label for="to">' + esc(T('To')) + '</label><input type="date" id="to" name="to" value="' + today() + '"></div></div>' +
      '<div class="field"><label for="pw">' + esc(T('Pathway')) + '</label><select id="pw" name="pathway"><option value="">' + esc(T('All scans')) + '</option>' + myPaths().map(function (p) { return '<option value="' + p + '">' + esc(T('{p} scans only', { p: pwName(PATHS[p]) })) + '</option>'; }).join('') + '</select></div>' +
      '<div class="field"><label for="st">' + esc(T('Status')) + '</label><select id="st" name="status"><option value="">' + esc(T('All')) + '</option><option value="signed">' + esc(T('Signed off only')) + '</option></select></div>' +
      '<div class="field" id="evopt"><label class="check"><input type="checkbox" name="verified" value="1" checked><span>' + T('<b>Add a verified summary with a QR code.</b> Your supervisor, ARCP panel or accrediting body scans it to see your progress, sign-offs and assessments as Wavelength holds them. Needs internet.') + '</span></label></div>' +
      '<div class="field"><label class="check"><input type="checkbox" name="reflections" value="1" checked><span>' + esc(T('Include reflections')) + '</span></label></div>' +
      '<div class="field"><label class="check"><input type="checkbox" name="assessments" value="1" checked><span>' + esc(T('Include assessments')) + '</span></label></div>' +
      '<div class="field" id="imgopt" data-req="imgmode"><span class="lab" id="lab-img">' + esc(T('Images')) + '</span>' + seg('imgmode', [{ id: 'none', label: 'No images' }, { id: 'all', label: 'All images' }, { id: 'pick', label: 'Choose scans' }], 'all', '', 'lab-img') + '<p class="hint">' + esc(T('PDF only. Images come from this phone; a clip shows its first frame.')) + '</p><div id="imgpick" hidden></div></div>' +
      // 19 Nov 2026 (owner): exports carry the images by default; spreadsheets say where the images go.
      '<p class="hint" id="imgxls" hidden>' + esc(T('Images and clips go into PDF exports. Excel and CSV list how many each scan has.')) + '</p>' +
      '<div class="field" id="imgdeclf" data-req="imgdecl" hidden><label class="check"><input type="checkbox" id="imgdecl"><span>' + esc(T('I have checked every image and clip I am exporting. No patient name, hospital number, date of birth, face or other image of a person, voice or any other identifier remains, and sharing this file follows my hospital\'s information governance policy.')) + '</span></label></div>' +
      '<p class="hint" id="xcount" aria-live="polite"></p><div class="err" hidden></div><button class="btn teal block">' + esc(T('Create export')) + '</button></form>'));
    var f = $('#xf');
    // The scans in range that have images, for "Choose scans"; ticks are kept as the range changes.
    var inRange = function (d) { return live().filter(function (e) { if (e.date < d.from || e.date > d.to) return false; if (d.status === 'signed' && !(e.signoff && e.signoff.status === 'confirmed')) return false; if (d.pathway && d.pathway !== 'general' && !PATHS[d.pathway].modules.some(function (m) { return m.types.indexOf(e.type) >= 0; })) return false; return true; }).sort(function (a, b2) { return a.date.localeCompare(b2.date); }); };
    var picked = {};
    var drawPick = function () {
      var box = $('#imgpick'), d = formData(f); $$('input[name=imgpick]', box).forEach(function (i) { picked[i.value] = i.checked; });
      var withImg = inRange(d).filter(function (e) { return (e.images || []).length; });
      box.innerHTML = withImg.length ? '<p class="small" style="margin:8px 0 4px">' + esc(T('Tick the scans to export with their images:')) + '</p>' + withImg.map(function (e) { return '<label class="check" style="margin:4px 0"><input type="checkbox" name="imgpick" value="' + esc(e.id) + '"' + (picked[e.id] ? ' checked' : '') + '><span>' + esc(T((TYPES[e.type] || {}).label || e.type)) + ', ' + esc(fmt(e.date)) + ' · ' + esc(plural((e.images || []).length, 'image')) + '</span></label>'; }).join('') : '<p class="small muted" style="margin:8px 0 0">' + esc(T('No scans in this range have images.')) + '</p>';
    };
    var tog = function () {
      var d = formData(f), v = d.fmt, mode = v === 'pdf' ? d.imgmode : 'none';
      $('#imgopt').hidden = v !== 'pdf'; $('#imgxls').hidden = v === 'pdf'; $('#evopt').hidden = v === 'csv';
      var lay = (DEST[$('#ds').value] || {}).layout, lb = $('input[name=fmt][value=layout]', f);
      if (lb) { lb.hidden = !lay; $('label[for="' + lb.id + '"]', f).hidden = !lay; if (!lay && lb.checked) { $('input[name=fmt][value=pdf]', f).checked = true; return tog(); } }
      var lh = $('#layhint'); lh.hidden = !(lay && v === 'layout'); if (lay) lh.textContent = T('Excel in the {name}. It is not an official form: check what your body asks for.', { name: T(lay.name) });
      $('#imgpick').hidden = mode !== 'pick'; if (mode === 'pick') drawPick();
      $('#imgdeclf').hidden = mode === 'none' || !mode;
    };
    $$('input[name=imgmode]', f).forEach(function (i) { i.onchange = tog; });
    // Road to #1, 13 Nov 2026 (first-use audit Q13): say how many scans the export holds, so a filter never leaves scans out unseen.
    var drawCount = function () { var n = inRange(formData(f)).length, all = live().length, el = $('#xcount'); if (el) el.textContent = n === all ? T('All {n} of your scans are in this export.', { n: all }) : T('{n} of your {all} scans are in this export. Change the dates, pathway or status to include more.', { n: n, all: all }); };
    ['from', 'to', 'pw', 'st'].forEach(function (id) { var el = $('#' + id); if (el) el.addEventListener('change', function () { if (formData(f).imgmode === 'pick') drawPick(); drawCount(); }); });
    var pickPath = function () { var x = DEST[$('#ds').value]; $('#pw').value = x && x.pathway && myPaths().indexOf(x.pathway) >= 0 && scansIn(x.pathway) ? x.pathway : ''; };
    $$('input[name=fmt]', f).forEach(function (i) { i.onchange = tog; });
    $('#ds').onchange = function () { pickPath(); tog(); drawCount(); }; pickPath(); tog(); drawCount();
    f.addEventListener('submit', function (ev) {
      ev.preventDefault(); var d = formData(f), b = $('button.teal', f), err = $('.err', f); err.hidden = true;
      var list = live().filter(function (e) {
        if (e.date < d.from || e.date > d.to) return false;
        if (d.status === 'signed' && !(e.signoff && e.signoff.status === 'confirmed')) return false;
        if (d.pathway && d.pathway !== 'general' && !PATHS[d.pathway].modules.some(function (m) { return m.types.indexOf(e.type) >= 0; })) return false;
        return true;
      }).sort(function (a, b2) { return a.date.localeCompare(b2.date); });
      if (!list.length) { err.textContent = T('No scans match those choices.'); err.hidden = false; return; }
      var mode = d.fmt === 'pdf' ? d.imgmode || 'none' : 'none';
      d.images = mode !== 'none';
      d.imageIds = mode === 'pick' ? $$('input[name=imgpick]:checked', f).map(function (i) { return i.value; }) : null;
      $$('.field.invalid', f).forEach(function (fl) { markField(fl, ''); });
      if (mode === 'pick' && !d.imageIds.length) { markField($('#imgopt'), T('Tick at least one scan for images, or choose No images.')); scrollToField($('#imgopt'), true); return; }
      if (d.images && !$('#imgdecl').checked) { markField($('#imgdeclf'), T('Tick the declaration to export images, or choose No images.')); scrollToField($('#imgdeclf'), true); $('#imgdecl').focus({ preventScroll: true }); return; }
      busy(b, true, d.verified && d.fmt !== 'csv' ? T('Creating your verified summary…') : T('Building your file…'));
      var evJob = d.verified && d.fmt !== 'csv' ? makeEvidence(d) : Promise.resolve(null);
      evJob.then(function (evd) {
        if (evd) b.textContent = T('Building your file…');
        var job = d.fmt === 'csv' ? Promise.resolve(exportCsv(list, d)) : d.fmt === 'layout' ? fetchSignoffs().then(function () { return exportLayout(list, d, evd); }) : d.fmt === 'xlsx' ? fetchSignoffs().then(function (so) { return exportXlsx(list, d, so, evd); }) : fetchSignoffs().then(function (so) { return exportPdf(list, d, so, evd); });
        return job.then(function (out) { return { out: out, ev: evd }; });
      }).then(function (res) { busy(b, false); deliver(res.out.blob, res.out.name, portfolioSteps(d.destination, res.ev)); })
        .catch(function (ex) { busy(b, false); err.textContent = ex.message || T('Could not build the file.'); err.hidden = false; });
    });
  }
  function makeEvidence(d) {
    if (!navigator.onLine) return Promise.reject(new Error(T('You are offline. Connect to the internet for a verified summary, or untick it.')));
    return sync().then(function () { return api('/api/app/evidence', { from: d.from, to: d.to, pathway: d.pathway || '', signedOnly: d.status === 'signed', destination: d.destination }); }).then(function (res) {
      if (!res.ok) throw new Error(res.error || T('Could not create the verified summary. Try again, or untick it.'));
      return res;
    });
  }
  function portfolioSteps(destId, evd) {
    var x = DEST[destId] || DEST.other; if (!x) return null;
    var html = '<div class="card" style="margin-top:16px;text-align:start"><h3>' + esc(x.id === 'other' ? T('Add it to your portfolio') : T('Add it to {dest}', { dest: T(x.label).replace(/ \(.*\)$/, '') })) + '</h3><ol class="steps">' + x.steps.map(function (t) { return '<li>' + esc(T(t)) + '</li>'; }).join('') + '</ol>' +
      (evd ? '<p class="small muted" style="margin-top:10px">' + T('Verification code <b>{code}</b>', { code: esc(evd.code) }) + '</p><div class="btns"><button class="btn sm" type="button" data-copyev>' + esc(T('Copy verification link')) + '</button><a class="btn sm ghost" target="_blank" rel="noopener" href="' + esc(evd.link) + '">' + esc(T('Open it')) + '</a></div>' : '') + '</div>';
    return { html: html, bind: function (root) { var c = $('[data-copyev]', root); if (c) c.onclick = function () { copy(evd.link); }; } };
  }
  function viewEvidence() {
    mount(shell({ title: T('Verified summaries'), back: 'me' }, '<p class="muted small">' + esc(T('Each verified summary has a code a reviewer checks online. Withdraw one you no longer want people to see. The code then shows as withdrawn.')) + '</p><div id="evl"><div class="card"><p class="muted small">' + esc(T('Loading…')) + '</p></div></div><a class="btn teal block" href="#/export">' + esc(T('Create a new export')) + '</a>'));
    api('/api/app/evidence').then(function (res) {
      var box = $('#evl'); if (!box) return;
      var rows = res.evidence || [];
      if (!res.ok) { box.innerHTML = '<div class="card"><p class="muted small">' + esc(T('Connect to the internet to see your verified summaries.')) + '</p></div>'; return; }
      if (!rows.length) { box.innerHTML = '<div class="card"><p class="muted small">' + esc(T('None yet. Tick "Add a verified summary" when you export your logbook.')) + '</p></div>'; return; }
      box.innerHTML = rows.map(function (x) {
        return '<div class="card"><div class="row"><div class="grow"><b>' + esc(x.id) + '</b><p class="small muted" style="margin:2px 0 0">' + esc(T((DEST[x.destination] || {}).label || 'Portfolio')) + '<br>' + esc(T('{from} to {to} · created {at}', { from: fmt(x.period_from), to: fmt(x.period_to), at: fmt(x.created_at) })) + '</p></div><span class="chip ' + (x.withdrawn ? 'amber' : 'green') + '">' + esc(x.withdrawn ? T('Withdrawn') : T('Live')) + '</span></div>' +
          (x.withdrawn ? '' : '<div class="btns"><button class="btn sm" data-copy="' + esc(x.id) + '">' + esc(T('Copy link')) + '</button><button class="btn sm ghost" data-wd="' + esc(x.id) + '">' + esc(T('Withdraw')) + '</button></div>') + '</div>';
      }).join('');
      $$('[data-copy]', box).forEach(function (bt) { bt.onclick = function () { copy(NAT.origin + '/app/verify/?code=' + bt.dataset.copy); }; });
      $$('[data-wd]', box).forEach(function (bt) { bt.onclick = function () { if (!confirm(T('Withdraw {code}? Anyone who checks this code will see it is withdrawn.', { code: bt.dataset.wd }))) return; api('/api/app/evidence/withdraw', { code: bt.dataset.wd }).then(function (res) { if (res && res.ok === false) throw new Error(res.error || T('Something went wrong.')); toast(T('Withdrawn.')); viewEvidence(); }).catch(function (ex) { toast(netFail(ex) ? T('You are offline. Nothing has changed.') : ex.message, 5000); }); }; });
    }).catch(function () { var bx = $('#evl'); if (bx) bx.innerHTML = '<p class="muted small">' + esc(T('Connect to the internet to see your verified summaries.')) + '</p>'; }); // audit 12 Nov 2026: offline, say so instead of loading forever
  }
  function fetchSignoffs() { return navigator.onLine ? api('/api/app/signoffs').then(function (r) { return r.signoffs || []; }).catch(function () { return []; }) : Promise.resolve([]); }
  // In the App Store and Google Play shells, web downloads and Web Share do not work inside the WebView,
  // so files go through the native Filesystem and Share plugins (mobile/), saved to the app cache first.
  var NATIVE = NAT.on ? { Filesystem: NAT.plugin('Filesystem'), Share: NAT.plugin('Share') } : null;
  function nativeShare(blob, name) {
    return new Promise(function (ok, fail) { var r = new FileReader(); r.onload = function () { ok(String(r.result).split(',')[1]); }; r.onerror = fail; r.readAsDataURL(blob); })
      .then(function (data) { return NATIVE.Filesystem.writeFile({ path: name.replace(/[^\w.-]+/g, '-'), data: data, directory: 'CACHE' }); })
      .then(function (w) { return NATIVE.Share.share({ title: name, files: [w.uri] }); })
      .catch(function (e) { if (!/cancel/i.test(String(e && e.message))) toast(T('Could not share the file.')); });
  }
  function deliver(blob, name, extra) {
    if (NATIVE && NATIVE.Share && NATIVE.Filesystem) {
      return sheet('<h2>' + esc(T('Your file is ready')) + '</h2><p class="muted small">' + esc(name) + ' · ' + Math.max(1, Math.round(blob.size / 1024)) + ' KB</p><div class="btns"><button class="btn teal block" data-share>' + I.share + ' ' + esc(T('Share or save')) + '</button><button class="btn ghost block" data-close>' + esc(T('Close')) + '</button></div>' + (extra ? extra.html : ''), function (root) {
        if (extra && extra.bind) extra.bind(root);
        $('[data-share]', root).onclick = function () { nativeShare(blob, name); };
      });
    }
    var file; try { file = new File([blob], name, { type: blob.type }); } catch (e) { file = null; }
    var url = URL.createObjectURL(blob);
    var canShare = file && navigator.canShare && navigator.canShare({ files: [file] });
    sheet('<h2>' + esc(T('Your file is ready')) + '</h2><p class="muted small">' + esc(name) + ' · ' + Math.max(1, Math.round(blob.size / 1024)) + ' KB</p><div class="btns">' + (canShare ? '<button class="btn teal block" data-share>' + I.share + ' ' + esc(T('Share or save')) + '</button>' : '') + '<a class="btn ' + (canShare ? 'ghost' : 'teal') + ' block" href="' + url + '" download="' + esc(name) + '">' + esc(T('Download')) + '</a><button class="btn ghost block" data-close>' + esc(T('Close')) + '</button></div>' + (extra ? extra.html : ''), function (root) {
      if (extra && extra.bind) extra.bind(root);
      var sh = $('[data-share]', root); if (sh) sh.onclick = function () { navigator.share({ files: [file], title: name }).catch(function () {}); };
    });
  }
  function dateStamp() { return today(); }
  function fmtEn(iso, o) { if (!iso) return ''; return new Date(String(iso).slice(0, 10) + 'T12:00:00').toLocaleDateString('en-GB', o || { day: 'numeric', month: 'short', year: 'numeric' }); }
  function pl(n, a, b) { return n + ' ' + (n === 1 ? a : (b || a + 's')); }
  function rowsFor(list, d) {
    var head = ['Date', 'Application', 'Setting', 'Age band', 'Sex', 'Indication', 'Findings', 'Overall', 'Image quality', 'Interpretation', 'Confirmed by', 'Agreement', 'Impact', 'Supervision', 'Supervisor', 'Images and clips', 'Sign-off', 'Signed by', 'Sign-off date', 'Sign-off code', 'Supervisor rating'];
    if (d.reflections) head.push('Reflection');
    var Q = { g: 'Good', a: 'Acceptable', r: 'Not acceptable' };
    var rows = list.map(function (e) {
      var so = e.signoff || {};
      var f = e.findings || {}, t = TYPES[e.type] || { fields: [] };
      var findings = t.fields.filter(function (fd) { return f[fd.id] != null && f[fd.id] !== ''; }).map(function (fd) { return fd.label + ': ' + (Array.isArray(f[fd.id]) ? f[fd.id].join(', ') : f[fd.id]) + (fd.unit ? ' ' + fd.unit : ''); }).join('; ');
      var rt = so.rating ? [so.rating.image ? 'Image ' + Q[so.rating.image] : '', so.rating.accuracy ? 'Accuracy ' + Q[so.rating.accuracy] : ''].filter(Boolean).join(', ') : '';
      var r = [e.date, t.label || e.type, e.setting, e.age, e.sex, e.indication, findings, e.overall, e.quality, e.interpretation, e.confirmation, e.concordant, e.impact, SUP[e.supervision] || '', e.supervisor, (e.images || []).length, so.status === 'confirmed' ? 'Signed off' : waiting(e) ? 'Awaiting' : e.noSignoff ? 'Not needed' : so.status === 'query' ? 'Queried' : 'Not sent', so.name ? so.name + (so.role ? ', ' + so.role : '') : '', so.at ? so.at.slice(0, 10) : '', so.code || '', rt];
      if (d.reflections) r.push(e.reflection || '');
      return r.map(function (x) { return x == null ? '' : x; });
    });
    return { head: head, rows: rows };
  }
  function asmRows(from, to) {
    return signedAssessments().filter(function (a) { return (a.assessed_on || '') >= from && (a.assessed_on || '') <= to; }).map(function (a) {
      var m = (PATHS[a.pathway] || { modules: [] }).modules.find(function (x) { return x.id === a.module; });
      return [a.id, a.assessed_on, (PATHS[a.pathway] || {}).label || a.pathway, m ? m.label : a.module, (KIND[a.kind] || {}).label || a.kind, (OUTCOME[a.outcome] || {}).label || a.outcome, a.supervisor_name + (a.supervisor_role ? ', ' + a.supervisor_role : ''), a.method === 'in-person' ? 'In person' : a.method === 'dashboard' ? 'Dashboard' : 'By link'];
    });
  }
  function exportCsv(list, d) {
    var t = rowsFor(list, d);
    var cell = function (v) { var s = String(v); if (/^[=+\-@]/.test(s)) s = "'" + s; return '"' + s.replace(/"/g, '""') + '"'; };
    var csv = '﻿' + [t.head].concat(t.rows).map(function (r) { return r.map(cell).join(','); }).join('\r\n');
    return { blob: new Blob([csv], { type: 'text/csv' }), name: 'Wavelength-logbook-' + dateStamp() + '.csv' };
  }
  function needEn(s) { return s.met ? 'Target met' : s.needs.length ? s.needs.join(', ') + ' needed' : ''; }
  function summaryRows(list) {
    var rows = [['Pathway', 'Module', 'Scan target', 'Counted', 'Supervised target', 'Directly supervised', 'Signed off', 'Still needed', 'Status']];
    myPaths().forEach(function (pid) {
      var pw = PATHS[pid];
      ENG.modulesFor(pid, list, profile().targets).forEach(function (m) { var s = moduleStats(pw, m, list); rows.push([pw.label, m.label, s.total || '', s.counted, s.sup || '', s.supervised, s.signed, needEn(s), s.met ? 'Met' : (s.total || s.gaps.length) ? s.percent + '%' : '']); });
    });
    return rows;
  }
  function exportXlsx(list, d, signoffs, evd) {
    var t = rowsFor(list, d);
    var acc = S.account;
    var sheets = [
      { name: 'Progress', rows: evd ? [['Pathway', 'Module', 'Scan target', 'Counted', 'Supervised target', 'Directly supervised', 'Signed off', 'Status']].concat(evRows(evd)) : summaryRows(list), widths: [12, 34, 12, 10, 16, 18, 12, 44, 10] },
      { name: 'Scans', rows: [t.head].concat(t.rows), widths: [11, 24, 18, 10, 8, 26, 50, 12, 12, 40, 18, 12, 30, 22, 20, 7, 12, 28, 12, 16, 24, 50] },
      { name: 'Sign-offs', rows: [['Code', 'Date', 'Supervisor', 'Role', 'Registration', 'Accreditation', 'Method', 'Scans', 'Confirmed', 'Comment']].concat(signoffs.filter(function (s) { return s.status === 'signed'; }).map(function (s) { return [s.id, (s.signed_at || '').slice(0, 10), s.supervisor_name, s.supervisor_role, s.supervisor_reg || '', s.accreditation || '', s.method, s.entry_ids.length, Object.values(s.decisions || {}).filter(function (x) { return x === 'confirmed'; }).length, s.comment || '']; })), widths: [16, 11, 24, 30, 14, 30, 10, 7, 9, 50] }
    ];
    if (d.assessments) sheets.push({ name: 'Assessments', rows: [['Code', 'Date', 'Pathway', 'Module', 'Type', 'Outcome', 'Assessor', 'Method']].concat(asmRows(d.from, d.to)), widths: [16, 11, 10, 30, 30, 40, 30, 12] });
    sheets.push({ name: 'About', rows: [['Wavelength ultrasound logbook', ''], ['Name', acc.name], ['Email', acc.email], ['Grade or role', profile().grade || acc.role || ''], ['Registration', profile().registration || ''], ['Period', fmtEn(d.from) + ' to ' + fmtEn(d.to)], ['Scans', list.length], ['Generated', fmtEn(today())], ['Verified summary', evd ? evd.code : 'Not created'], ['Check it at', evd ? evd.link : NAT.host + '/verify'], ['Patient data', 'This record holds no patient identifiers.']], widths: [22, 60] });
    return { blob: WLZip.xlsx(sheets), name: 'Wavelength-logbook-' + dateStamp() + '.xlsx' };
  }
  // Logbook layouts (src/app/formats.js, data/logbook.json destinations[].layout): Excel arranged like a body's own logbook.
  function soState(e) {
    var so = e.signoff || {};
    return { label: so.status === 'confirmed' ? 'Signed off' : waiting(e) ? 'Awaiting' : e.noSignoff ? 'Not needed' : so.status === 'query' ? 'Queried' : 'Not sent', by: so.name ? so.name + (so.role ? ', ' + so.role : '') : '', on: so.at ? so.at.slice(0, 10) : '', code: so.code || '', rating: so.rating || null };
  }
  function exportLayout(list, d, evd) {
    var dest = DEST[d.destination]; if (!dest || !dest.layout) throw new Error(T('This destination has no logbook layout yet. Choose Excel instead.'));
    var pid = d.pathway || dest.pathway;
    var asm = d.assessments ? signedAssessments().filter(function (a) { return a.pathway === pid && (a.assessed_on || '') >= d.from && (a.assessed_on || '') <= d.to; }).map(function (a) {
      var m = (PATHS[a.pathway] || { modules: [] }).modules.find(function (x) { return x.id === a.module; });
      return { code: a.id, date: a.assessed_on, module: m ? m.label : a.module, kind: (KIND[a.kind] || {}).label || a.kind, outcome: (OUTCOME[a.outcome] || {}).label || a.outcome, assessor: a.supervisor_name + (a.supervisor_role ? ', ' + a.supervisor_role : '') };
    }) : [];
    var out = window.WLFormats.build(dest, pid, list, {
      PATHS: PATHS, TYPES: TYPES, supLabel: function (id) { return SUP[id] || ''; }, signoffState: soState,
      modulesFor: function (p, l) { return ENG.modulesFor(p, l, profile().targets); }, moduleStats: moduleStats,
      assessments: asm, account: S.account, profile: profile(), from: fmtEn(d.from), to: fmtEn(d.to), generated: dateStamp(), evidence: evd, reflections: !!d.reflections
    });
    return { blob: WLZip.xlsx(out.sheets), name: out.name };
  }
  function blobToDataUrl(b) { return new Promise(function (ok) { var r = new FileReader(); r.onload = function () { ok(r.result); }; r.readAsDataURL(b); }); }
  function qrPng(text, px) {
    var q = window.qrcode(0, 'M'); q.addData(text); q.make();
    var n = q.getModuleCount(), m = 4, sz = Math.max(3, Math.floor((px || 360) / (n + 2 * m)));
    var c = document.createElement('canvas'); c.width = c.height = (n + 2 * m) * sz;
    var g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.fillStyle = '#0F1E33';
    for (var r = 0; r < n; r++) for (var k = 0; k < n; k++) if (q.isDark(r, k)) g.fillRect((k + m) * sz, (r + m) * sz, sz, sz);
    return c.toDataURL('image/png');
  }
  function verifyUrl(code) { return NAT.origin + '/app/verify/?code=' + code; }
  function evRows(evd) {
    var rows = [];
    evd.summary.pathways.forEach(function (p) {
      p.modules.forEach(function (m) {
        rows.push([p.label, m.label + (m.ownTarget ? ' *' : ''), m.total || '', m.counted, m.supTarget || '', m.supervised, m.signed, m.met ? 'Target met' : (m.needs || []).length ? m.needs.join(', ') + ' needed' : pl(m.logged, 'scan') + ' logged']);
      });
    });
    return rows;
  }
  // Images for PDFs: stills as they are, clips as their first frame.
  function pdfImage(r) { return blobToDataUrl(isClip(r) ? r.thumb : r.blob).then(function (u) { return { u: u, w: r.w, h: r.h, clip: isClip(r) }; }); }
  function exportPdf(list, d, signoffs, evd) {
    var load = (window.jspdf ? Promise.resolve() : loadScript('/app/vendor/jspdf.umd.min.js').then(function () { return loadScript('/app/vendor/jspdf.plugin.autotable.min.js'); })).then(function () { return window.qrcode ? null : loadScript('/app/vendor/qrcode.js'); });
    return load.then(function () { return fetch('/assets/logo-192.png').then(function (r) { return r.blob(); }).then(blobToDataUrl).catch(function () { return null; }); }).then(function (logo) {
      var doc = new window.jspdf.jsPDF({ unit: 'mm', format: 'a4' });
      var W = 210, navy = [15, 30, 51], teal = [42, 127, 138], acc = S.account;
      if (d.single) return singleCase(doc, list[0], d, logo);
      doc.setFillColor.apply(doc, navy); doc.rect(0, 0, W, 62, 'F');
      if (logo) doc.addImage(logo, 'PNG', 16, 14, 20, 20);
      doc.setTextColor(247, 245, 240); doc.setFont('helvetica', 'bold'); doc.setFontSize(12); doc.text('W A V E L E N G T H', 42, 24);
      doc.setFont('helvetica', 'normal'); doc.setFontSize(7.5); doc.text('TUNE IN  ·  GAIN CLARITY', 42, 30);
      doc.setFontSize(24); doc.text('Ultrasound logbook', 16, 50);
      doc.setTextColor(15, 30, 51); doc.setFontSize(11);
      var info = [['Name', acc.name], ['Grade or role', profile().grade || acc.role || ''], ['Organisation', acc.organisation || ''], ['Pathways', myPaths().map(function (p) { return PATHS[p].label; }).join(', ')], ['Period', fmtEn(d.from) + ' to ' + fmtEn(d.to)], ['Scans in this export', String(list.length)], ['Generated', fmtEn(today(), { day: 'numeric', month: 'long', year: 'numeric' })]];
      doc.autoTable({ startY: 72, body: info, theme: 'plain', styles: { fontSize: 10.5, cellPadding: 1.6 }, columnStyles: { 0: { fontStyle: 'bold', cellWidth: 48, textColor: teal } } });
      var y = doc.lastAutoTable.finalY + 8;
      if (evd) {
        doc.setFillColor(237, 234, 227); doc.roundedRect(16, y, W - 32, 44, 2, 2, 'F');
        doc.addImage(qrPng(evd.link, 360), 'PNG', W - 56, y + 3, 38, 38);
        doc.setTextColor.apply(doc, teal); doc.setFont('helvetica', 'bold'); doc.setFontSize(8); doc.text('VERIFIED SUMMARY', 22, y + 9);
        doc.setTextColor.apply(doc, navy); doc.setFontSize(16); doc.text(evd.code, 22, y + 18);
        doc.setFont('helvetica', 'normal'); doc.setFontSize(8.5);
        doc.text(doc.splitTextToSize('Scan the QR code, or enter the code at ' + NAT.host + '/verify, to see this summary as Wavelength holds it. The progress figures, sign-offs and assessments come from the learner\'s synced logbook on the Wavelength server, not from this file. Created ' + fmtEn(evd.createdAt, { day: 'numeric', month: 'long', year: 'numeric' }) + '.', W - 32 - 54), 22, y + 25);
        y += 52;
      }
      doc.setFontSize(14); doc.setFont('helvetica', 'bold'); doc.setTextColor.apply(doc, navy); doc.text('Summary of training', 16, y);
      var sum = evd ? [['Pathway', 'Module', 'Scan target', 'Counted', 'Supervised target', 'Directly supervised', 'Signed off', 'Still needed']].concat(evRows(evd)) : summaryRows(list);
      var own = evd && evd.summary.pathways.some(function (p) { return p.modules.some(function (m) { return m.ownTarget; }); });
      doc.autoTable({ startY: y + 4, head: [sum[0].slice(0, 8)], body: sum.slice(1).map(function (r) { return r.slice(0, 8); }), styles: { fontSize: 8.5, cellPadding: 1.8 }, headStyles: { fillColor: navy }, didParseCell: function (h) { if (h.section === 'body' && h.column.index === 7) { var met = /met/i.test(h.cell.raw); h.cell.styles.textColor = met ? [46, 125, 91] : [180, 69, 58]; } } });
      if (own) { doc.setFont('helvetica', 'normal'); doc.setFontSize(8); doc.setTextColor(91, 104, 120); doc.text('* The learner set their own target for this module, which differs from the curriculum figure.', 16, doc.lastAutoTable.finalY + 5); }
      doc.addPage(); doc.setTextColor.apply(doc, navy);
      doc.setFontSize(14); doc.text('Scan log', 16, 18);
      var t = rowsFor(list, d);
      var body = list.map(function (e, i) { var r = t.rows[i]; return [r[0], r[1], [r[2], r[3], r[4]].filter(Boolean).join(', '), r[5], r[6] + (r[7] ? '\nOverall: ' + r[7] : '') + (r[9] ? '\n' + r[9] : ''), r[13] + (r[14] ? '\n' + r[14] : ''), r[16] + (r[17] ? '\n' + r[17] + '\n' + r[18] + '\n' + r[19] : '') + (r[20] ? '\n' + r[20] : '')]; });
      doc.autoTable({ startY: 22, head: [['Date', 'Application', 'Setting, age, sex', 'Indication', 'Findings and interpretation', 'Supervision', 'Sign-off']], body: body, styles: { fontSize: 7.5, cellPadding: 1.5, overflow: 'linebreak', valign: 'top' }, headStyles: { fillColor: navy }, columnStyles: { 0: { cellWidth: 17 }, 1: { cellWidth: 22 }, 2: { cellWidth: 22 }, 3: { cellWidth: 24 }, 4: { cellWidth: 55 }, 5: { cellWidth: 20 }, 6: { cellWidth: 22 } } });
      if (d.reflections && list.some(function (e) { return e.reflection; })) {
        doc.addPage(); doc.setFontSize(14); doc.text('Reflective notes', 16, 18);
        doc.autoTable({ startY: 22, head: [['Date', 'Application', 'Reflection']], body: list.filter(function (e) { return e.reflection; }).map(function (e) { return [e.date, (TYPES[e.type] || {}).label, e.reflection]; }), styles: { fontSize: 8.5, cellPadding: 2, valign: 'top' }, headStyles: { fillColor: navy }, columnStyles: { 0: { cellWidth: 20 }, 1: { cellWidth: 34 } } });
      }
      var ar = d.assessments ? asmRows(d.from, d.to) : [];
      if (ar.length) {
        doc.addPage(); doc.setFontSize(14); doc.setFont('helvetica', 'bold'); doc.text('Assessment register', 16, 18);
        doc.setFontSize(9); doc.setFont('helvetica', 'normal'); doc.text('Verify any code at ' + NAT.host + '/verify, or scan its QR code', 16, 24);
        var aq = ar.map(function (r) { return qrPng(verifyUrl(r[0]), 200); });
        doc.autoTable({ startY: 28, head: [['Code', 'Date', 'Pathway and module', 'Type', 'Outcome', 'Assessor', 'Verify']], body: ar.map(function (r) { return [r[0], r[1], r[2] + '\n' + r[3], r[4], r[5], r[6] + '\n' + r[7], '']; }), styles: { fontSize: 7.5, cellPadding: 1.6, valign: 'middle', minCellHeight: 18 }, headStyles: { fillColor: navy }, columnStyles: { 6: { cellWidth: 18 } },
          didDrawCell: function (h) { if (h.section === 'body' && h.column.index === 6) { try { doc.addImage(aq[h.row.index], 'PNG', h.cell.x + 1.5, h.cell.y + 1.5, 15, 15); } catch (e) { /* skip */ } } } });
      }
      var ids = {}; list.forEach(function (e) { if (e.signoff && e.signoff.code) ids[e.signoff.code] = 1; });
      var sos = signoffs.filter(function (s) { return s.status === 'signed' && ids[s.id]; });
      if (sos.length) {
        doc.addPage(); doc.setFontSize(14); doc.setFont('helvetica', 'bold'); doc.text('Sign-off register', 16, 18);
        doc.setFontSize(9); doc.setFont('helvetica', 'normal'); doc.text('Verify any code at ' + NAT.host + '/verify, or scan its QR code', 16, 24);
        var qrs = sos.map(function (s) { return qrPng(verifyUrl(s.id), 200); });
        doc.autoTable({ startY: 28, head: [['Code', 'Date', 'Supervisor', 'Registration', 'Accreditation', 'Method', 'Scans', 'Signature', 'Verify']], body: sos.map(function (s) { return [s.id, (s.signed_at || '').slice(0, 10), s.supervisor_name + (s.supervisor_role ? '\n' + s.supervisor_role : ''), s.supervisor_reg || '', s.accreditation || '', (s.method === 'in-person' ? 'In person' : s.method === 'dashboard' ? 'Dashboard' : 'By link') + (s.basis ? '\n' + ({ witnessed: 'Witnessed', reviewed: 'Reviewed images', both: 'Witnessed and reviewed' })[s.basis] : ''), String(s.entry_ids.length), '', '']; }), styles: { fontSize: 8, cellPadding: 1.8, valign: 'middle', minCellHeight: 18 }, headStyles: { fillColor: navy }, columnStyles: { 0: { cellWidth: 26 }, 7: { cellWidth: 30 }, 8: { cellWidth: 18 } },
          didDrawCell: function (h) { if (h.section === 'body' && h.column.index === 8) { try { doc.addImage(qrs[h.row.index], 'PNG', h.cell.x + 1.5, h.cell.y + 1.5, 15, 15); } catch (e) { /* skip */ } } if (h.section === 'body' && h.column.index === 7) { var s = sos[h.row.index]; if (s && s.signature) { try { doc.addImage(s.signature, 'PNG', h.cell.x + 1, h.cell.y + 1, 28, Math.min(h.cell.height - 2, 12)); } catch (e) { /* skip */ } if (s.signatureKind === 'typed') { doc.setFontSize(6.5); doc.setTextColor(91, 104, 120); doc.text('Typed signature', h.cell.x + 1, h.cell.y + h.cell.height - 1.5); } } } } });
      }
      var withImg = d.images ? list.filter(function (e) { return (e.images || []).length && (!d.imageIds || d.imageIds.indexOf(e.id) >= 0); }) : [];
      var addImages = withImg.reduce(function (p, e) {
        return p.then(function () { return imagesFor(e.id); }).then(function (recs) {
          if (!recs.length) return;
          return Promise.all(recs.map(pdfImage)).then(function (imgs) {
            doc.addPage(); doc.setFontSize(12); doc.setFont('helvetica', 'bold'); doc.text(((TYPES[e.type] || {}).label || e.type) + ', ' + fmtEn(e.date), 16, 18);
            var x = 16, yy = 24, colW = 86;
            imgs.forEach(function (im, i) { var h = colW * im.h / im.w; if (h > 110) h = 110; var w = h * im.w / im.h; if (yy + h > 282) { doc.addPage(); yy = 18; } doc.addImage(im.u, 'JPEG', x, yy, w, h); if (im.clip) { doc.setFontSize(7); doc.setFont('helvetica', 'normal'); doc.text('Clip, first frame', x, yy + h + 3); } if (i % 2 === 0) { x = 16 + colW + 6; } else { x = 16; yy += 116; } });
          });
        });
      }, Promise.resolve());
      return addImages.then(function () {
        var n = doc.getNumberOfPages();
        for (var i = 1; i <= n; i++) { doc.setPage(i); doc.setFont('helvetica', 'normal'); doc.setFontSize(7.5); doc.setTextColor(120, 130, 145); doc.text('Wavelength ultrasound logbook · ' + acc.name + ' · Page ' + i + ' of ' + n, 16, 290); doc.text('This record holds no patient identifiers. ' + (evd ? 'Verified summary ' + evd.code + '. ' : '') + 'Codes verify at ' + NAT.host + '/verify', 16, 294); }
        return { blob: doc.output('blob'), name: 'Wavelength-logbook-' + dateStamp() + '.pdf' };
      });
    });
  }
  function singleCase(doc, e, d, logo) {
    var navy = [15, 30, 51], teal = [42, 127, 138], t = TYPES[e.type] || { label: e.type, fields: [] }, f = e.findings || {};
    doc.setFillColor.apply(doc, navy); doc.rect(0, 0, 210, 30, 'F');
    if (logo) doc.addImage(logo, 'PNG', 14, 7, 16, 16);
    doc.setTextColor(247, 245, 240); doc.setFont('helvetica', 'bold'); doc.setFontSize(10); doc.text('W A V E L E N G T H', 34, 14); doc.setFont('helvetica', 'normal'); doc.setFontSize(7); doc.text('ULTRASOUND CASE', 34, 20);
    doc.setTextColor(15, 30, 51); doc.setFontSize(20); doc.text(t.label, 14, 44);
    doc.setFontSize(10); doc.setTextColor(91, 104, 120); doc.text([fmtEn(e.date, { day: 'numeric', month: 'long', year: 'numeric' }), e.setting, e.age, e.sex].filter(Boolean).join('  ·  '), 14, 51);
    var rows = [['Indication', e.indication || '']].concat(t.fields.filter(function (fd) { return f[fd.id] != null && f[fd.id] !== ''; }).map(function (fd) { return [fd.label, (Array.isArray(f[fd.id]) ? f[fd.id].join(', ') : f[fd.id]) + (fd.unit ? ' ' + fd.unit : '')]; }))
      .concat([['Overall', e.overall || ''], ['Image quality', e.quality || ''], ['Interpretation', e.interpretation || ''], ['Confirmed by', [e.confirmation, e.concordant].filter(Boolean).join(', ')], ['Impact', e.impact || '']]);
    if (d.reflections && e.reflection) rows.push(['Reflection', e.reflection]);
    var so = e.signoff && e.signoff.status === 'confirmed' && e.signoff.code ? e.signoff : null;
    if (so) { rows.push(['Signed off', so.name + (so.role ? ', ' + so.role : '') + ', ' + fmtEn(so.at) + '. Code ' + so.code + '. Scan the QR code to verify.']); try { doc.addImage(qrPng(verifyUrl(so.code), 240), 'PNG', 176, 3, 24, 24); } catch (x) { /* skip */ } }
    doc.autoTable({ startY: 58, body: rows.filter(function (r) { return r[1]; }), theme: 'grid', styles: { fontSize: 9.5, cellPadding: 2.2, valign: 'top' }, columnStyles: { 0: { fontStyle: 'bold', textColor: teal, cellWidth: 46 } } });
    var y = doc.lastAutoTable.finalY + 8;
    var done = function () { doc.setFontSize(7.5); doc.setTextColor(120, 130, 145); doc.text('Shared from the Wavelength ultrasound logbook. Holds no patient identifiers. thewavelength.co.uk', 14, 290); return { blob: doc.output('blob'), name: 'case.pdf' }; };
    if (!d.images) return done();
    return imagesFor(e.id).then(function (recs) { return Promise.all(recs.map(pdfImage)); }).then(function (imgs) {
      var x = 14, colW = 88;
      imgs.forEach(function (im, i) { var h = Math.min(100, colW * im.h / im.w), w = h * im.w / im.h; if (y + h > 282) { doc.addPage(); y = 16; } doc.addImage(im.u, 'JPEG', x, y, w, h); if (i % 2 === 0) x = 14 + colW + 6; else { x = 14; y += h + 6; } });
      return done();
    });
  }

  // ---------- Backup to the learner's own cloud ----------
  // ---------- Back up and restore (encrypted, src/app/backup.js) ----------
  // A backup holds this device's logbook entries, photos and clips in one file encrypted with a passphrase the
  // learner chooses. Wavelength never receives the file or the passphrase, and cannot recover a forgotten one.
  var BK_MIN = 10;
  function viewBackup() {
    all('images').then(function (imgs) {
      var size = imgs.reduce(function (s, r) { return s + (r.blob ? r.blob.size : 0) + (r.thumb ? r.thumb.size : 0); }, 0);
      var clips = imgs.filter(isClip).length, n = pendingList().length;
      var last = S.kv.lastBackup;
      mount(shell({ title: T('Back up and restore'), back: 'me', tab: 'me' },
        (mbState() === 'on' ? '<div class="card"><p class="small" style="margin:0" id="mbstat">' + esc(mbText()) + '</p></div>' : mbCard()) + // D-118
        '<div class="card"><h3>' + esc(T('What a backup holds')) + '</h3><p class="small muted">' + esc(T('Your logbook entries, photos and clips from this device, in one file encrypted with a passphrase you choose. Photos and clips are kept only on this device, so a backup is their only copy anywhere else.')) + '</p>' +
        '<p class="small muted">' + esc(n ? N(n, '{n} entry has not synced to your Wavelength account yet. It is included in the backup.', '{n} entries have not synced to your Wavelength account yet. They are included in the backup.') : T('Logbook entries also sync to your Wavelength account. Photos and clips do not.')) + ' ' + esc(T('Wavelength never receives the backup file or your passphrase.')) + '</p>' +
        '<p class="small" style="margin:0"><b>' + esc(plural(imgs.length - clips, 'image') + (clips ? ' · ' + plural(clips, 'clip') : '')) + '</b> · ' + (size / 1048576).toFixed(1) + ' MB · ' + esc(last ? T('Last backup file created {date}', { date: fmt(last) }) : T('No backup file created on this device yet')) + '</p></div>' +
        '<h2 class="sec">' + esc(T('Create an encrypted backup')) + '</h2><form class="card" id="bkf" novalidate>' +
        '<div class="field"><label for="bkp">' + esc(T('Backup passphrase')) + '</label><p class="hint">' + esc(T('At least {n} characters. A few unrelated words are easy to remember and hard to guess.', { n: BK_MIN })) + '</p><input id="bkp" type="password" autocomplete="new-password" minlength="' + BK_MIN + '" required></div>' +
        '<div class="field"><label for="bkp2">' + esc(T('Type the passphrase again')) + '</label><input id="bkp2" type="password" autocomplete="new-password" required></div>' +
        '<label class="check"><input type="checkbox" id="bkok"><span>' + esc(T('I understand that Wavelength cannot recover a forgotten passphrase, and without it the backup cannot be opened.')) + '</span></label>' +
        '<div class="err" hidden style="margin-top:12px"></div><p class="small muted bk-progress" role="status" hidden></p>' +
        '<div class="btns"><button class="btn teal block" id="bk"' + (imgs.length || live().length ? '' : ' disabled') + '>' + I.cloud + ' ' + esc(T('Create encrypted backup')) + '</button></div>' +
        '<p class="small muted" style="margin-top:10px">' + esc(T('You choose where to save the file: Files or iCloud Drive on iPhone, Google Drive or OneDrive on Android, or your computer. The file stays encrypted wherever you keep it, and whoever can open that storage can copy the file but not read it without the passphrase.')) + '</p></form>' +
        '<h2 class="sec">' + esc(T('Restore from a backup')) + '</h2><div class="card"><p class="small muted">' + esc(T('Choose a Wavelength backup file. Entries and media already on this device are kept as they are; only missing ones are added. Older unencrypted backups (.zip) can still be restored.')) + '</p><input type="file" id="rf" hidden><button class="btn ghost" id="rb" type="button">' + esc(T('Choose backup file')) + '</button><p class="small muted bk-rprogress" role="status" hidden></p></div>' +
        (standalone ? '' : '<div class="card"><h3>' + esc(T('Keep photos safe on this phone')) + '</h3><p class="small muted">' + esc(T('Add Wavelength to your home screen. On iPhone, Safari clears storage for websites you have not opened for a while; home screen apps are exempt.')) + '</p>' + installButton(T('Add to home screen')) + '</div>')));
      var f = $('#bkf'), err = $('.err', f), prog = $('.bk-progress', f);
      f.addEventListener('submit', function (ev) {
        ev.preventDefault(); err.hidden = true;
        var p1 = $('#bkp').value, p2 = $('#bkp2').value;
        var bad = p1.length < BK_MIN ? T('Use at least {n} characters.', { n: BK_MIN }) : p1 !== p2 ? T('The passphrases do not match.') : !$('#bkok').checked ? T('Tick the box to confirm you understand the passphrase cannot be recovered.') : '';
        if (bad) { err.textContent = bad; err.hidden = false; return; }
        var b = $('#bk'); busy(b, true, T('Creating backup…')); prog.hidden = false;
        makeBackup(p1, function (msg) { prog.textContent = msg; }).then(function (out) {
          // 1.0.14: every new backup asks for the acknowledgement again, so it is cleared with the passphrases.
          $('#bkp').value = ''; $('#bkp2').value = ''; $('#bkok').checked = false; busy(b, false); prog.hidden = true;
          return setKv('lastBackup', new Date().toISOString()).then(function () {
            backupReady(out);
            if (route().name === 'backup') viewBackup(); // the summary shows the new backup date, the form starts afresh
          });
        }).catch(function (ex) { busy(b, false); prog.hidden = true; err.textContent = T('The backup was not created: {why}', { why: (ex && ex.message) || ex }); err.hidden = false; });
      });
      $('#rb').onclick = function () { $('#rf').click(); };
      $('#rf').onchange = function () { var file = this.files[0]; this.value = ''; if (file) restore(file); };
    });
  }
  // The finished file: share or save it. Only creation is claimed, never that it was saved somewhere.
  function backupReady(out) {
    var body = '<h2>' + esc(T('Encrypted backup created')) + '</h2><p class="muted small">' + esc(out.name) + ' · ' + (out.size / 1048576).toFixed(1) + ' MB</p><p class="small">' + esc(T('Now save it somewhere safe. Wavelength does not keep a copy.')) + '</p>';
    if (out.uri) return sheet(body + '<div class="btns"><button class="btn teal block" data-share>' + I.share + ' ' + esc(T('Share or save')) + '</button><button class="btn ghost block" data-close>' + esc(T('Done')) + '</button></div>', function (root) {
      $('[data-share]', root).onclick = function () { NATIVE.Share.share({ title: out.name, files: [out.uri] }).catch(function (e) { if (!/cancel/i.test(String(e && e.message))) toast(T('Could not share the file.')); }); };
    });
    deliver(out.blob, out.name);
  }
  function b64(u8) { var s = ''; for (var i = 0; i < u8.length; i += 32768) s += String.fromCharCode.apply(null, u8.subarray(i, i + 32768)); return btoa(s); }
  // Where the encrypted bytes go as they are made. In the app: appended to a file in the app's cache, so a large
  // backup never sits in memory whole (only encrypted bytes are ever written). On the website: a Blob.
  function backupSink(name) {
    if (NATIVE && NATIVE.Filesystem && NATIVE.Filesystem.appendFile) {
      var FS = NATIVE.Filesystem, path = 'backup/' + name, first = true, size = 0;
      var ready = FS.rmdir({ path: 'backup', directory: 'CACHE', recursive: true }).catch(function () {});
      return {
        write: function (u8) { size += u8.length; var data = b64(u8); ready = ready.then(function () { var o = { path: path, data: data, directory: 'CACHE', recursive: true }; var go = first ? FS.writeFile(o) : FS.appendFile(o); first = false; return go; }); return ready; },
        done: function () { return ready.then(function () { return FS.getUri({ path: path, directory: 'CACHE' }); }).then(function (r) { return { name: name, size: size, uri: r.uri }; }); }
      };
    }
    var parts = [], total = 0;
    return { write: function (u8) { parts.push(u8); total += u8.length; }, done: function () { return { name: name, size: total, blob: new Blob(parts, { type: 'application/octet-stream' }) }; } };
  }
  function extOf(r) { var t = (r.blob && r.blob.type) || ''; return /mp4/.test(t) ? 'mp4' : /webm/.test(t) ? 'webm' : 'jpg'; }
  function makeBackup(passphrase, progress) {
    var name = 'Wavelength-backup-' + dateStamp() + '.wlbackup';
    var out = backupSink(name);
    progress(T('Preparing the encryption key. This takes a few seconds…'));
    var enc = WLBackup.encryptor(passphrase, function (u8) { return out.write(u8); }, { onKdfProgress: function (f) { progress(T('Preparing the encryption key… {pct}%', { pct: Math.round(f * 100) })); } });
    var zw = WLZip.zipWriter(function (u8) { return enc.write(u8); });
    return Promise.all([all('images'), enc.ready]).then(function (r) {
      var imgs = r[0], done = 0;
      // Image records only (blobs are read one at a time below), so the manifest is small.
      var manifest = { app: 'wavelength-logbook', version: 3, created: new Date().toISOString(), account: S.account.email, entries: live().map(strip), images: imgs.map(function (x) { return { id: x.id, entryId: x.entryId, w: x.w, h: x.h, kind: isClip(x) ? 'clip' : 'image', type: (x.blob && x.blob.type) || 'image/jpeg', dur: x.dur, sha256: x.sha256 || undefined, file: 'images/' + x.id + '.' + extOf(x), thumb: isClip(x) && x.thumb && x.thumb.size ? 'images/' + x.id + '-thumb.jpg' : null, base: !isClip(x) && x.base && x.base.size ? 'images/' + x.id + '-base.jpg' : undefined, annot: x.annot || undefined, prov: x.prov || undefined }; }) };
      var chain = zw.add('wavelength-backup.json', JSON.stringify(manifest));
      imgs.forEach(function (x, i) {
        var m = manifest.images[i];
        chain = chain.then(function () {
          progress(T('Encrypting photos and clips: {done} of {total}', { done: ++done, total: imgs.length }));
          // A clip's poster frame goes first, so a restore has it when the clip arrives.
          var th = m.thumb ? x.thumb.arrayBuffer().then(function (b) { return zw.add(m.thumb, new Uint8Array(b)); }) : Promise.resolve();
          // 1.0.12: a photo's redacted, unannotated copy (kept so its annotations can be changed) goes before it too.
          if (m.base) th = th.then(function () { return x.base.arrayBuffer(); }).then(function (b) { return zw.add(m.base, new Uint8Array(b)); });
          return th.then(function () { return x.blob.arrayBuffer(); }).then(function (b) { return zw.add(m.file, new Uint8Array(b)); });
        });
      });
      return chain;
    }).then(function () { return zw.finish(); }).then(function () { return enc.finish(); }).then(function () { return out.done(); });
  }
  function thumbOf(blob) {
    return new Promise(function (ok) { var u = URL.createObjectURL(blob), im = new Image(); im.onload = function () { var s = Math.min(1, 360 / Math.max(im.width, im.height)); var c = document.createElement('canvas'); c.width = Math.round(im.width * s); c.height = Math.round(im.height * s); c.getContext('2d').drawImage(im, 0, 0, c.width, c.height); URL.revokeObjectURL(u); c.toBlob(ok, 'image/jpeg', 0.72); }; im.onerror = function () { ok(blob); }; im.src = u; });
  }
  // Restore: an encrypted backup (WLBACKUP) streamed and checked chunk by chunk, or an older unencrypted ZIP.
  // Entries and media already on this device are never overwritten; restored entries sync as restored copies, so a
  // newer copy on the server wins.
  function restore(file) {
    file.slice(0, 8).arrayBuffer().then(function (b) {
      var head = new Uint8Array(b);
      if (WLBackup.isBackup(head)) return askPassphrase(file);
      if (head[0] === 0x50 && head[1] === 0x4b) {
        return sheet('<h2>' + esc(T('This backup is not encrypted')) + '</h2><p class="small">' + esc(T('It was made by an earlier version of Wavelength. You can still restore it. Afterwards, create an encrypted backup and delete this old file from wherever you saved it, because anyone who can open that storage can read it.')) + '</p><div class="btns"><button class="btn teal block" data-ok>' + esc(T('Restore it')) + '</button><button class="btn ghost block" data-close>' + esc(T('Cancel')) + '</button></div>', function (root) { $('[data-ok]', root).onclick = function () { closeSheet(); restoreLegacy(file); }; });
      }
      toast(T('This is not a Wavelength backup file.'), 4000);
    }).catch(function () { toast(T('Could not read that file.'), 4000); });
  }
  function askPassphrase(file) {
    sheet('<h2>' + esc(T('Enter the backup passphrase')) + '</h2><form id="rpf" novalidate><div class="field"><label for="rpp">' + esc(T('Backup passphrase')) + '</label><input id="rpp" type="password" autocomplete="current-password" required></div><div class="err" hidden></div><p class="small muted" role="status" data-rprog hidden></p><div class="btns"><button class="btn teal block">' + esc(T('Restore')) + '</button><button type="button" class="btn ghost block" data-close>' + esc(T('Cancel')) + '</button></div></form>', function (root) {
      var f = $('#rpf', root), err = $('.err', f);
      // Progress shows on whichever sheet is open (the account question can replace this one).
      var progress = function (msg) { var el = document.querySelector('[data-rprog]'); if (el) { el.hidden = false; el.textContent = msg; } };
      f.addEventListener('submit', function (ev) {
        ev.preventDefault(); err.hidden = true;
        var b = $('button', f); busy(b, true, T('Restoring…'));
        restoreEncrypted(file, $('#rpp', f).value, progress).then(function (res) {
          closeSheet(); restored(res);
        }).catch(function (ex) {
          if (ex && ex.code === 'cancel') { closeSheet(); return; }
          var msg = ex && ex.code === 'auth' ? T('Wrong passphrase, or the file has been changed or damaged. Nothing was restored from the damaged part.') : ((ex && ex.message) ? T(ex.message) : T('Could not read that file.'));
          if (!document.contains(err)) { closeSheet(); toast(msg, 6000); }
          else { busy(b, false); var pg = $('[data-rprog]', f); if (pg) pg.hidden = true; err.textContent = msg; err.hidden = false; }
          if (ex && ex.partial) render(true);
        });
      });
    });
  }
  // Adds what the backup holds and this device lacks. Returns counts.
  function restoreInto(man) {
    var known = {}; S.entries.forEach(function (e) { known[e.id] = 1; });
    var fresh = (man.entries || []).filter(function (e) { return e && e.id && !known[e.id] && !e.deleted; });
    return Promise.all(fresh.map(function (e) { e._dirty = true; e._restored = true; e.updatedAt = 0; return saveLocal(e); })).then(function () { return { entries: fresh.length, media: 0, kept: (man.entries || []).length - fresh.length, damaged: 0 }; });
  }
  function sha256hex(u8) { return crypto.subtle.digest('SHA-256', u8).then(function (h) { return Array.prototype.map.call(new Uint8Array(h), function (x) { return ('0' + x.toString(16)).slice(-2); }).join(''); }); }
  function putMedia(im, data, thumbs, res) {
    return getOne('images', im.id).then(function (have) {
      if (have) { res.kept++; return; }
      var check = im.sha256 ? sha256hex(data).then(function (h) { return h === im.sha256; }) : Promise.resolve(true);
      return check.then(function (ok) {
        if (!ok) { res.damaged++; return; }
        var clip = im.kind === 'clip', blob = new Blob([data], { type: im.type || 'image/jpeg' });
        var th = clip ? Promise.resolve(thumbs[im.id] || new Blob([], { type: 'image/jpeg' })) : thumbOf(blob);
        return th.then(function (t) {
          delete thumbs[im.id]; res.media++;
          var rec = { id: im.id, entryId: im.entryId, blob: blob, thumb: t, w: im.w, h: im.h, kind: clip ? 'clip' : 'image', dur: im.dur, sha256: im.sha256, created: Date.now() };
          // 1.0.12 fields, when the backup has them: annotation data (cleaned again on the way in) and the redacted copy.
          var base = thumbs['base:' + im.id]; delete thumbs['base:' + im.id];
          if (im.annot && Array.isArray(im.annot.ann)) rec.annot = { v: 1, ann: EDT.cleanAnn(im.annot.ann), burnt: !!im.annot.burnt };
          if (base && !clip && rec.annot) rec.base = base;
          if (Array.isArray(im.prov)) rec.prov = im.prov.slice(-10).map(function (p) { return { on: String(p.on || '').slice(0, 10), crop: !!p.crop, r: Number(p.r) % 4 || 0, m: !!p.m, redact: Number(p.redact) || 0, ann: Number(p.ann) || 0 }; });
          return put('images', rec);
        });
      });
    });
  }
  function confirmAccount(man) {
    if (!man.account || man.account === S.account.email) return Promise.resolve(true);
    return new Promise(function (answer) {
      var done = false, ok = function (v) { if (!done) { done = true; answer(v); } };
      sheet('<h2>' + esc(T('Restore into this account?')) + '</h2><p class="small">' + esc(T('This backup belongs to {email}. Restore it into this account anyway?', { email: man.account })) + '</p><div class="btns"><button class="btn teal block" data-ok>' + esc(T('Restore')) + '</button><button class="btn ghost block" data-no>' + esc(T('Cancel')) + '</button></div>', function (root) {
        $('[data-ok]', root).onclick = function () { sheet('<h2>' + esc(T('Restoring…')) + '</h2><p class="small muted" role="status" data-rprog></p>'); ok(true); };
        $('[data-no]', root).onclick = function () { closeSheet(); ok(false); };
        // Closed with Back, Escape or a tap outside: the same as Cancel.
        var watch = new MutationObserver(function () { if (!root.isConnected) { watch.disconnect(); ok(false); } });
        watch.observe(document.body, { childList: true });
      });
    });
  }
  function restoreEncrypted(file, passphrase, progress) {
    var man = null, byFile = {}, thumbs = {}, res = null, stop = false;
    progress(T('Checking the passphrase. This takes a few seconds…'));
    var zr = WLZip.unzipReader(function (name, data) {
      if (stop) return;
      if (!man) {
        if (name !== 'wavelength-backup.json') throw new Error('This is not a Wavelength backup file.');
        man = JSON.parse(new TextDecoder().decode(data));
        (man.images || []).forEach(function (im) { byFile[im.file] = im; if (im.thumb) byFile[im.thumb] = { thumbOf: im.id }; if (im.base) byFile[im.base] = { baseOf: im.id }; });
        return confirmAccount(man).then(function (go) {
          if (!go) { stop = true; var c = new Error('cancelled'); c.code = 'cancel'; throw c; }
          return restoreInto(man).then(function (r) { res = r; });
        });
      }
      var im = byFile[name]; if (!im) return;
      if (im.thumbOf) { thumbs[im.thumbOf] = new Blob([data], { type: 'image/jpeg' }); return; }
      if (im.baseOf) { thumbs['base:' + im.baseOf] = new Blob([data], { type: 'image/jpeg' }); return; }
      return putMedia(im, data, thumbs, res);
    });
    return WLBackup.decrypt(passphrase, WLBackup.blobReader(file), file.size, function (plain, frac) {
      progress(T('Restoring… {pct}%', { pct: Math.round(frac * 100) }));
      return zr.push(plain);
    }).then(function () { return zr.end(); }).then(function () {
      if (stop) return { cancelled: true };
      if (!res) throw new Error('The backup file is incomplete.');
      return res;
    }, function (ex) { if (res) ex.partial = true; throw ex; });
  }
  function restoreLegacy(file) {
    file.arrayBuffer().then(function (buf) {
      var files = WLZip.unzip(buf), m = files['wavelength-backup.json'];
      if (!m) throw new Error(T('This is not a Wavelength backup file.'));
      var man = JSON.parse(new TextDecoder().decode(m)), thumbs = {}, res;
      return confirmAccount(man).then(function (go) {
        if (!go) return null;
        closeSheet();
        return restoreInto(man).then(function (r) {
          res = r;
          (man.images || []).forEach(function (im) { if (im.thumb && files[im.thumb]) thumbs[im.id] = new Blob([files[im.thumb]], { type: 'image/jpeg' }); if (im.base && files[im.base]) thumbs['base:' + im.id] = new Blob([files[im.base]], { type: 'image/jpeg' }); });
          return (man.images || []).reduce(function (p, im) { return p.then(function () { return files[im.file] ? putMedia(im, files[im.file], thumbs, res) : null; }); }, Promise.resolve());
        }).then(function () { restored(res); });
      });
    }).catch(function (ex) { toast((ex && ex.message) || T('Could not read that file.'), 4000); });
  }
  function restored(res) {
    if (!res || res.cancelled) return;
    var bits = [T('Restored {entries} and {media}.', { entries: plural(res.entries, 'entry', 'entries'), media: plural(res.media, 'photo or clip', 'photos or clips') })];
    if (res.kept) bits.push(T('{n} already on this device were kept as they are.', { n: res.kept }));
    if (res.damaged) bits.push(T('{n} could not be restored because they failed the integrity check.', { n: res.damaged }));
    toast(bits.join(' '), 6000); sync(); go('');
  }

  // ---------- Me ----------
  function recommendApp() {
    var url = 'https://thewavelength.co.uk/app/get/?utm_source=app&utm_medium=recommend';
    var text = T('I use Wavelength, a free ultrasound logbook with supervisor sign-off. It tracks RCEM, FAMUS and other pathway targets: {url}', { url: url });
    var shareIt = NAT.on && NAT.plugin('Share') ? NAT.plugin('Share').share({ title: T('Wavelength ultrasound logbook'), text: text }) : navigator.share ? navigator.share({ title: T('Wavelength ultrasound logbook'), text: text }) : null;
    if (shareIt) shareIt.catch(function () { /* cancelled */ }); else copy(text, T('Message copied.'));
  }
  function viewMe(r) {
    var acc = S.account, p = profile();
    var certs = (S.me && S.me.certificates) || [];
    var editPw = r.q.get('edit') === 'pathways';
    var nSup = activeSupervisors().length, L2 = S.links || {};
    mount(shell({ title: T('Me'), action: '<a class="gear" href="#/settings" aria-label="' + esc(T('Settings')) + '">' + I.gear + '</a>' },
      '<div class="card dark"><div class="row"><span style="width:52px;height:52px;border-radius:50%;background:var(--teal);display:grid;place-items:center;font:600 20px var(--sans);color:#fff;flex:none">' + esc((acc.firstName || '?').charAt(0) + (acc.lastName || '').charAt(0)) + '</span><div class="grow"><h3>' + esc(acc.name) + '</h3><p class="muted small" style="margin:0">' + esc(acc.email) + (p.grade ? ' · ' + esc(p.grade) : '') + '</p></div></div></div>' +
      (canInstall() ? installButton() : '') +
      emailCard() + '<h2 class="sec">' + esc(T('Supervision')) + '</h2><div class="card"><div style="display:grid;gap:12px">' + (S.me && S.me.verification && S.me.verification.professional ? '<a href="#/professional">' + esc(T('Professional verification')) + '</a>' : '') + (S.me && S.me.supervisor && S.me.supervisor.available && (S.me.supervisor.apply || S.me.supervisor.standing !== 'none') ? '<a href="#/supervisor">' + esc(S.me.supervisor.standing === 'none' ? T('Become a Wavelength supervisor') : T('Your Wavelength supervisor status')) + '</a>' : '') + '<a href="#/supervisors">' + esc(T('Your supervisors')) + (nSup ? ' (' + nSup + ')' : '') + '</a><a href="#/guides/supervisor-verification">' + esc(T('How supervisor verification works')) + '</a><a href="#/assess">' + esc(T('Your assessments')) + '</a>' + ((L2.learners || []).length || (L2.invites || []).length || p.supervisor ? '<a href="#/supervise">' + esc(T('Learners you supervise')) + ((L2.invites || []).length ? ' · ' + esc(plural(L2.invites.length, 'new invitation')) : '') + '</a>' : '') + '</div></div>' +
      '<h2 class="sec">' + esc(T('Pathways')) + '</h2><form id="pf" class="card">' + pathwayPicker(p.pathways || []) + '<div class="btns"><button class="btn sm">' + esc(T('Save pathways')) + '</button></div></form>' +
      '<h2 class="sec">' + esc(T('Certificates')) + ' <a href="/elearning/account/">' + esc(T('All')) + '</a></h2>' + (certs.length ? certs.map(function (c) { return '<div class="entry"><span class="thumb">' + I.cert + '</span><a class="grow" style="text-decoration:none;color:inherit" href="/elearning/certificate/' + esc(c.code) + '/"><h3>' + esc(c.module_title) + '</h3><p>' + esc(fmt(c.issued_on)) + ' · ' + esc(c.code) + '</p></a><button class="btn ghost sm" type="button" data-sharecert="' + esc(c.code) + '" data-title="' + esc(c.module_title) + '" aria-label="' + esc(T('Share certificate')) + '">' + I.share + '</button></div>'; }).join('') : '<div class="card"><p class="muted small">' + esc(T('Pass a free Academy module to earn a verifiable CPD certificate.')) + '</p><a class="btn sm" href="/elearning/">' + esc(T('Browse modules')) + '</a></div>') +
      '<h2 class="sec">' + esc(T('Profile')) + '</h2><form id="mf" class="card"><div class="two"><div class="field"><label for="m1">' + esc(T('First name')) + '</label><input id="m1" name="firstName" type="text" value="' + esc(acc.firstName) + '"></div><div class="field"><label for="m2">' + esc(T('Last name')) + '</label><input id="m2" name="lastName" type="text" value="' + esc(acc.lastName) + '"></div></div><div class="field"><label for="m3">' + esc(T('Grade or role')) + '</label><input id="m3" name="grade" type="text" value="' + esc(p.grade || '') + '"></div>' + orgField('m4', T('Organisation'), acc.organisation, acc.organisationId) + '<div class="field"><label for="m5">' + esc(T('Professional registration number (shown on exports, optional)')) + '</label><input id="m5" name="registration" type="text" value="' + esc(p.registration || '') + '"></div><div class="field"><label class="check"><input type="checkbox" name="supervisor" value="1"' + (p.supervisor ? ' checked' : '') + '><span>' + esc(T('I supervise or assess other clinicians\' scanning.')) + '</span></label></div><button class="btn sm">' + esc(T('Save profile')) + '</button></form>' +
      '<h2 class="sec">' + esc(T('Help')) + '</h2><div class="card"><div style="display:grid;gap:12px"><a href="/pocus-logbook/help/" target="_blank" rel="noopener">' + esc(T('How to use the logbook')) + '</a><a href="' + esc(suggestMail()) + '">' + esc(T('Have a suggestion? Tell us')) + '</a></div><p class="small muted" style="margin:8px 0 0">' + esc(T('Ideas for the app go straight to the Wavelength team.')) + '</p></div>' + // 1.0.18: website help page (in-app browser on phones)
      '<h2 class="sec">' + esc(T('Your data')) + '</h2><div class="card"><div style="display:grid;gap:12px"><a href="#/settings?sync=1">' + esc(T('Sync')) + '</a><a href="#/backup">' + esc(T('Back up and restore')) + '</a><a href="#/export">' + esc(T('Export your logbook')) + '</a><a href="#/evidence">' + esc(T('Verified summaries you have shared')) + '</a><a href="#/declaration">' + esc(T('Your responsibility for stored data')) + '</a><a href="/app-terms/">' + esc(T('Logbook terms of use')) + '</a><a href="/privacy/">' + esc(T('Privacy notice')) + '</a><a href="/verify/">' + esc(T('Verify a code')) + '</a></div></div>' +
      // Road to #1, 13 Nov 2026 (first-use audit Q16): the free logbook spreads by colleagues. A plain share of the
      // public install page; nothing about paid features (Apple 3.1.1) and no personal data in the link.
      '<div class="card"><h3 style="margin-bottom:6px">' + esc(T('Recommend Wavelength')) + '</h3><p class="small muted">' + esc(T('Know a colleague who logs scans on paper or in a spreadsheet? Send them the free logbook.')) + '</p><div class="btns"><button class="btn sm" type="button" id="merec">' + esc(T('Recommend to a colleague')) + '</button></div></div>' +
      '<div class="btns"><button class="btn block" id="melo">' + esc(T('Log out')) + '</button></div>'));
    $('#melo').onclick = askLogout;
    $('#merec').onclick = recommendApp;
    // 1.0.11: About Wavelength lives in Settings only (the gear, top right), not twice.
    if (editPw) $('#pf').scrollIntoView();
    $$('[data-sharecert]').forEach(function (b) { b.onclick = function () { shareCertificate(b.dataset.sharecert, b.dataset.title); }; });
    $('#pf').addEventListener('submit', function (e) { e.preventDefault(); var ps = $$('input[name=p]:checked', this).map(function (i) { return i.value; }); if (!ps.length) { toast(T('Keep at least one pathway.')); return; } saveProfile({ pathways: ps }).then(function () { toast(T('Pathways saved.')); }).catch(function (ex) { toast(ex.message); }); });
    bindOrg($('#mf'), 'm4');
    $('#mf').addEventListener('submit', function (e) { e.preventDefault(); var d = formData(this); saveProfile({ grade: d.grade, registration: d.registration, supervisor: !!d.supervisor }, { firstName: d.firstName, lastName: d.lastName, organisation: d.organisation, organisationId: d.organisationId || null }).then(function () { toast(T('Profile saved.')); render(true); }).catch(function (ex) { toast(ex.message); }); });
  }
  // ---------- Sync panel (Settings and the status pill): this device's network, the server, waiting entries, ----------
  // the last attempt and the last success, the last error, Retry sync and what to check. No entry content.
  function when(t) { return t ? new Date(t).toLocaleString(LOCALES[LANG], { dateStyle: 'medium', timeStyle: 'short' }) : ''; }
  function netWords() {
    var d = deviceNet();
    if (!d.known) return d.online ? T('Connected') : T('No network');
    if (!d.connected) return T('No network');
    if (NETR.vpnOnly(d)) return T('VPN on, with no Wi-Fi or mobile data under it');
    var t = d.transports || [], via = t.indexOf('wifi') >= 0 ? T('Wi-Fi') : t.indexOf('cellular') >= 0 ? T('Mobile data') : t.indexOf('ethernet') >= 0 ? T('Ethernet') : T('Connected');
    // iPhone (1.0.12): iOS does not tell apps whether a VPN is on, so say so rather than imply there is none.
    return via + (d.vpn ? ' · ' + T('VPN on') : d.vpnKnown === false ? ' · ' + T('VPN status not available on this phone') : '') + (d.validated ? '' : ' · ' + T('internet access not confirmed by the phone'));
  }
  function serverWords(st) {
    if (S.syncing) return T('Checking…');
    if (st === 'offline') return T('Not checked: no network');
    if (st === 'unreachable') return SY.fail === 'timeout' ? T('No answer in time') : T('Not reachable from this network');
    if (st === 'failed') return T('Reachable, but some changes were not accepted');
    if (st === 'update') return T('Reachable');
    return SY.lastOk ? T('Reachable') : T('Not checked yet');
  }
  function fillSyncPanel(el) {
    if (!el) return;
    var st = syncState(), n = pendingList().length, bad = refused();
    var why = function (r) { return r === 'not-accepted' ? T('The server did not accept this entry.') : T(r); };
    var starts = []; try { starts = JSON.parse(localStorage.getItem('wl-diag') || '[]'); } catch (e) { starts = []; }
    var p = NETR.pill(st), err = SY.err;
    // Redrawn only when something shown changes, so an open "Start-up details" or a focused button is kept.
    var key = [st, n, bad.length, SY.lastTry, SY.lastOk, userBusy(), err && err.at, netWords()].join('|');
    if (el.dataset.k === key) return;
    el.dataset.k = key;
    var ex = NETR.explain(st, deviceNet());
    var help = ex && !(st === 'failed' && bad.length) ? '<div class="sync-help"><p>' + esc(T(ex.lead)) + '</p>' + (ex.steps.length > 1 ? '<b>' + esc(T('What to check')) + '</b><ul>' + ex.steps.map(function (x) { return '<li>' + esc(T(x)) + '</li>'; }).join('') + '</ul>' : '<p>' + esc(T(ex.steps[0])) + '</p>') + '</div>' : '';
    var log = attemptLog();
    // 1.0.19: a sync while the learner reads redraws the panel; the lists they opened stay open.
    var opened = {}; Array.prototype.forEach.call(el.querySelectorAll('details[data-d]'), function (d) { if (d.open) opened[d.getAttribute('data-d')] = 1; });
    var op = function (k) { return ' data-d="' + k + '"' + (opened[k] ? ' open' : ''); };
    el.innerHTML = '<p class="sync-now"><span class="sync-pill static p-' + p.cls + '"><span class="sp-ic" aria-hidden="true">' + SI[p.icon] + '</span><span class="sp-tx">' + esc(T(p.label, { n: n })) + '</span></span><span role="status">' + esc(syncText(st) || T('Checking…')) + '</span></p>' +
      '<dl class="sync-facts"><dt>' + esc(T('Network on this device')) + '</dt><dd>' + esc(netWords()) + '</dd>' +
      '<dt>' + esc(T('Wavelength server')) + '</dt><dd>' + esc(serverWords(st)) + '</dd>' +
      '<dt>' + esc(T('Entries awaiting sync')) + '</dt><dd>' + n + '</dd>' +
      '<dt>' + esc(T('Last attempt')) + '</dt><dd>' + esc(SY.lastTry ? when(SY.lastTry) : T('Not yet on this device')) + '</dd>' +
      '<dt>' + esc(T('Last synced')) + '</dt><dd>' + esc(SY.lastOk ? when(SY.lastOk) : T('Not yet on this device')) + '</dd>' +
      (err && err.kind ? '<dt>' + esc(T('Last error')) + '</dt><dd>' + esc(when(err.at)) + '</dd><dd class="wide">' + esc(T(NETR.errorText(err.kind))) + '</dd>' : '') + '</dl>' +
      (bad.length ? '<p class="small" style="margin:8px 0 4px"><b>' + esc(T('Not accepted by the server')) + '</b></p><ul class="small sync-bad">' + bad.map(function (e) { return '<li><a href="#/entry/' + esc(e.id) + '">' + esc(T((TYPES[e.type] || {}).label || e.type || '')) + (e.date ? ', ' + esc(fmt(e.date)) : '') + '</a>: ' + esc(why(e._syncError)) + '</li>'; }).join('') + '</ul>' : '') +
      help +
      '<div class="sync-retry">' + retryButton('btn sm', 'data-resync') + '</div>' +
      '<p class="small muted" style="margin:12px 0 0">' + esc(T('This status is for this device only. Another phone or computer shows its own, and a scan saved here reaches your other devices only after this device has synced it.')) + '</p>' +
      '<p class="small muted" style="margin:8px 0 0">' + esc(mbState() === 'on' ? T('Until they sync, new entries exist only on this device and would be lost if it were lost, damaged or wiped.') + ' ' + T('Automatic backup is on. Photos and clips are encrypted on this phone before they are uploaded, and only you can open them.') : T('Until they sync, new entries exist only on this device and would be lost if it were lost, damaged or wiped. Sync covers your logbook entries. Photos and clips stay on this device and are not uploaded: keep them safe with Back up and restore.')) + ' <a href="#/backup">' + esc(T('Back up and restore')) + '</a></p>' +
      (log.length ? '<details class="small muted sync-log"' + op('log') + ' style="margin-top:10px"><summary>' + esc(T('Recent sync attempts')) + '</summary><ul class="sync-diag">' + log.slice().reverse().map(function (a) { return '<li>' + esc(new Date(a.at).toLocaleString(LOCALES[LANG], { dateStyle: 'short', timeStyle: 'medium' })) + ': ' + esc(a.ok ? T('Synced') : T(NETR.pill(a.kind === 'timeout' ? 'unreachable' : a.kind).label, { n: '' })) + (a.ms ? ' (' + a.ms + ' ms)' : '') + (a.net ? ', ' + esc(a.net) : '') + (a.why ? ', ' + esc(a.why) : '') + (a.re ? ', ' + esc(T('logbook reopened')) : '') + '</li>'; }).join('') + '</ul></details>' : '') +
      (starts.length ? '<details class="small muted"' + op('starts') + ' style="margin-top:10px"><summary>' + esc(T('Start-up details')) + '</summary><ul class="sync-diag">' + starts.slice().reverse().map(function (d) { return '<li>' + esc(new Date(d.at).toLocaleString(LOCALES[LANG], { dateStyle: 'short', timeStyle: 'short' })) + ': ' + esc(d.path || '?') + ', ' + esc(T('logbook in {ms} ms', { ms: d.ui || '?' })) + ', ' + esc(T('server {result}', { result: d.me || '?' })) + (d.meMs ? ' (' + d.meMs + ' ms)' : '') + '</li>'; }).join('') + '</ul></details>' : '');
    var b = $('[data-resync]', el);
    if (b) b.onclick = function () { if (!b.disabled) retryNow(); };
  }
  // ---------- Settings: appearance, language, notifications, app lock, account ----------
  // Settings and Me (1.0.21): log out, asking first when entries on this device have not synced.
  function askLogout() {
    var out = function () { logoutNow().then(function () { signedOut(); }, function () { signedOut(); }); };
    var n = pendingList().length;
    if (!n) return out();
    sheet('<h2>' + esc(T('Log out?')) + '</h2><p class="muted small">' + esc(N(n, '{n} entry on this device has not synced yet.', '{n} entries on this device have not synced yet.')) + ' ' + esc(T('It stays saved on this device and syncs when you log in here again.')) + '</p><div class="btns"><button class="btn block" data-close>' + esc(T('Stay logged in')) + '</button><button class="btn ghost block" data-ok>' + esc(T('Log out')) + '</button></div>', function (root) { $('[data-ok]', root).onclick = function () { closeSheet(); out(); }; });
  }
  // Puts a kept version back as the current one (sent at the next sync).
  document.addEventListener('click', function (ev) {
    var bt = ev.target && ev.target.closest ? ev.target.closest('[data-restorekept]') : null; if (!bt) return;
    var list = (S.kv.conflicts || []).slice(), i = Number(bt.dataset.restorekept), c = list[i]; if (!c) return;
    var cur = S.entries.find(function (x) { return x.id === c.entry.id; });
    var d = Object.assign({}, c.entry, { _dirty: true, _editedAt: Date.now(), updatedAt: cur ? cur.updatedAt : 0 });
    list.splice(i, 1);
    saveLocal(d).then(function () { return setKv('conflicts', list); }).then(function () { toast(T('Version restored. It syncs now.')); sync(); viewSettings(); });
  });
  function viewSettings() {
    var p = profile();
    var certs = (S.me && S.me.certificates) || [];
    var cur = window.WLTheme ? WLTheme.get() : 'light';
    var opt = function (v, cls, label) { return '<input type="radio" name="theme" id="th-' + v + '" value="' + v + '"' + (cur === v ? ' checked' : '') + '><label for="th-' + v + '"><span class="sw ' + cls + '" aria-hidden="true"><i></i><b></b></span>' + esc(label) + '</label>'; };
    mount(shell({ title: T('Settings'), back: 'me', tab: 'me' },
      '<h2 class="sec" style="margin-top:6px" id="sync">' + esc(T('Sync')) + '</h2><div class="card" id="syncpanel" data-syncpanel></div>' +
      // Audit 12 Nov 2026: versions kept when the same scan was changed on two devices can be put back.
      ((S.kv.conflicts || []).length ? '<div class="card" id="kept-versions"><p class="small" style="margin:0 0 8px"><b>' + esc(T('Versions kept after a scan was changed on two devices')) + '</b></p>' + S.kv.conflicts.slice().reverse().map(function (c, i) { var t2 = TYPES[c.entry.type] || { label: c.entry.type || '' }; return '<div class="row" style="margin:6px 0"><span class="grow small">' + esc(T(t2.label)) + ' · ' + esc(fmt(c.entry.date)) + ' · ' + esc(T('kept {date}', { date: fmt(new Date(c.at).toISOString()) })) + '</span><button type="button" class="btn ghost sm" data-restorekept="' + (S.kv.conflicts.length - 1 - i) + '">' + esc(T('Use this version')) + '</button></div>'; }).join('') + '</div>' : '') +
      (mbState() === 'on' ? '<div class="card"><p class="small" style="margin:0" id="mbstat">' + esc(mbText()) + '</p></div>' : mbCard()) +
      '<h2 class="sec">' + esc(T('Backup')) + '</h2><div class="card"><p class="small muted" style="margin:0 0 10px">' + esc(S.kv.lastBackup ? T('Last backup file created {date}', { date: fmt(S.kv.lastBackup) }) : T('No backup file created on this device yet')) + '. ' + esc(T('Backups are encrypted with a passphrase you choose and saved where you decide.')) + '</p><a class="btn sm" href="#/backup">' + esc(T('Back up and restore')) + '</a></div>' +
      '<h2 class="sec">' + esc(T('Appearance')) + '</h2><div class="card"><div class="theme-pick" role="radiogroup" aria-label="' + esc(T('Appearance')) + '">' + opt('system', 's', T('Match my phone')) + opt('light', '', T('Light')) + opt('dark', 'd', T('Dark')) + '</div><p class="small muted" style="margin:12px 0 0">' + esc(T('Match my phone follows the light or dark setting on your phone.')) + '</p></div>' +
      '<h2 class="sec">' + esc(T('Language')) + '</h2><div class="card set-lang"><div class="row"><span>' + I.globe + '</span><b class="grow">' + esc(T('App language')) + '</b>' + langPicker('lang-m') + '</div><p class="small muted" style="margin:8px 0 0">' + esc(T('Exports and certificates stay in English so any assessor can read them.')) + '</p></div>' +
      '<h2 class="sec">' + esc(T('Notifications')) + '</h2><div class="card"><label class="check"><input type="checkbox" id="nte"' + (p.notifyEmail === false ? '' : ' checked') + '><span>' + esc(T('Email me about sign-offs: when someone sends me scans or an assessment to sign, and when a supervisor signs, queries or asks for more')) + '</span></label>' +
        (NAT.push ? '<label class="check" style="margin-top:10px"><input type="checkbox" id="ntp"' + (pushIsOn() ? ' checked' : '') + '><span>' + esc(T('Phone notifications for the same, on this phone')) + '</span></label><p class="hint">' + esc(T('A notification shows names only, never anything about a patient.')) + '</p>' : '') +
        '<p class="small muted" style="margin:8px 0 0">' + esc(T('The app also shows new sign-offs on your home screen and logbook.')) + '</p></div>' +
      lockCard() +
      '<h2 class="sec">' + esc(T('Account')) + '</h2><div class="card"><form id="cpw"><div class="field"><label for="c1">' + esc(T('Current password')) + '</label><input id="c1" name="current" type="password" autocomplete="current-password"></div>' + pwFields('c2', T('New password'), 'password') + '<button class="btn sm ghost">' + esc(T('Change password')) + '</button></form></div>' +
      '<div class="btns"><button class="btn block" id="lo">' + esc(T('Log out')) + '</button><button class="btn ghost block" id="loa">' + esc(T('Log out of all other devices')) + '</button><button class="btn ghost block" id="dl" style="color:var(--red)">' + esc(T('Delete my account')) + '</button></div>' +
      aboutFooter()));
    fillSyncPanel($('#syncpanel'));
    bindAbout();
    if (route().q.get('sync')) $('#sync').scrollIntoView();
    $$('input[name=theme]').forEach(function (i) { i.onchange = function () { if (window.WLTheme) WLTheme.set(i.value); NAT.haptic(); }; });
    bindPw($('#cpw'), 'c2');
    $('#cpw').addEventListener('submit', function (e) { e.preventDefault(); var f = this; var bad = pwProblem(f, 'c2'); if (bad) { toast(bad, 5000); return; } myPushToken().then(function (pt) { var fd = formData(f); if (pt) fd.pushToken = pt; return api('/api/app/password', fd).then(function (res) { if (res.ok && mbState() === 'on') mbStore(WLMB.unb64(S.kv.mk), fd.password).catch(function () {}); return res; }); }).then(function (res) { toast(res.ok ? T('Password changed.') : res.error); if (res.ok) f.reset(); }); });
    var ntp = $('#ntp'); if (ntp) ntp.onchange = function () { var on = ntp.checked; ntp.disabled = true; (on ? pushEnable() : pushDisable().then(function () { return false; })).then(function (ok) { ntp.disabled = false; ntp.checked = !!ok; }); };
    $('#nte').onchange = function () { var on = this.checked; saveProfile({ notifyEmail: on }).then(function () { toast(on ? T('Sign-off emails on.') : T('Sign-off emails off.')); }).catch(function (ex) { toast(ex.message); }); };
    bindLockCard();
    $('#lo').onclick = askLogout;
    $('#loa').onclick = function () {
      sheet('<h2>' + esc(T('Log out of all other devices?')) + '</h2><p class="muted small">' + esc(T('Every other phone, tablet and browser signed in to your account is logged out. Logbook entries they have not synced stay on them until someone logs in there again. This device stays logged in.')) + '</p><div class="btns"><button class="btn teal block" data-ok>' + esc(T('Log out other devices')) + '</button><button class="btn ghost block" data-close>' + esc(T('Cancel')) + '</button></div>', function (root) {
        $('[data-ok]', root).onclick = function () { var b = this; busy(b, true); myPushToken().then(function (pt) { return api('/api/app/logout-all', { keepThisDevice: true, pushToken: pt || '' }); }).then(function (res) { closeSheet(); toast(res.ok ? T('Other devices are logged out.') : res.error, 4000); }).catch(function () { busy(b, false); toast(T('Could not log out other devices. Check your connection.')); }); };
      });
    };
    $('#dl').onclick = function () {
      sheet('<h2>' + esc(T('Delete your account?')) + '</h2><p class="muted small">' + esc(T('This deletes your logbook, sign-offs, assessments, supervisor links and account from Wavelength. Back up or export first if you want a copy. Images and clips on this phone are removed too.')) + '</p><form id="df"><div class="field"><label for="dp">' + esc(T('Your password')) + '</label><input id="dp" type="password" autocomplete="current-password" required></div>' + (certs.length ? '<label class="check"><input type="checkbox" id="kc" checked><span>' + esc(T('Keep my Academy certificates verifiable')) + '</span></label>' : '') + '<div class="err" hidden style="margin-top:12px"></div><div class="btns"><button class="btn danger block">' + esc(T('Delete everything')) + '</button><button type="button" class="btn ghost block" data-close>' + esc(T('Cancel')) + '</button></div></form>', function (root) {
        $('#df', root).addEventListener('submit', function (ev) {
          ev.preventDefault();
          api('/api/app/account/delete', { password: $('#dp', root).value, keepCertificates: !!($('#kc', root) || {}).checked }).then(function (res) {
            if (!res.ok) { var er = $('.err', root); er.textContent = res.error; er.hidden = false; return; }
            var name = 'wavelength-' + S.account.id; S.db.close(); indexedDB.deleteDatabase(name); DRAFT.destroy(S.account.id); closeSheet(); toast(T('Your account is deleted.')); signedOut();
          });
        });
      });
    };
  }
  // ---------- About Wavelength: footer at the end of Settings (its one entry), About sheet, open-source licences ----------
  // Version and build come from the installed app's metadata (WLNative.appInfo), never from this file. Everything here
  // is bundled and works offline; only the website, privacy and terms links need a connection.
  var COPYRIGHT = '© 2026 Auda Medical Ltd';
  var SUPPORT = 'hello@thewavelength.co.uk';
  function appInfo() { return NAT.appInfo ? NAT.appInfo() : Promise.resolve({ version: '', build: '' }); }
  function versionText(v) { return v.version ? (v.build ? T('Version {version} ({build})', { version: v.version, build: v.build }) : T('Version {version}', { version: v.version })) : T('Web app'); }
  function aboutFooter() {
    return '<footer class="about-foot"><p class="about-name">Wavelength</p><p data-appver>' + esc(NAT.version ? versionText({ version: NAT.version, build: '' }) : NAT.on ? '' : T('Web app')) + '</p><p><bdi dir="ltr">' + esc(COPYRIGHT) + '</bdi></p>' +
      // 1.0.29: the store's own review page (App Store: write a review; Google Play: the listing). Store apps only.
      (NAT.openStore ? '<button type="button" class="about-link" data-rate>' + esc(T('Rate Wavelength')) + '</button>' : '') +
      '<button type="button" class="about-link" data-about>' + esc(T('About Wavelength')) + '</button></footer>';
  }
  function bindAbout() {
    var b = $('[data-about]'); if (b) b.onclick = aboutSheet;
    var rt = $('[data-rate]'); if (rt) rt.onclick = function () { NAT.openStore(); };
    appInfo().then(function (v) { $$('[data-appver]').forEach(function (el) { el.textContent = versionText(v); }); });
  }
  // 1.0.20 (owner): suggestions for the app, by email to the team, with the version and platform only.
  function suggestMail() {
    var body = [T('App version: {v}', { v: NAT.version || (T('Web app') + ' ' + (window.WL_BUILD || '')) }), T('Platform: {p}', { p: NAT.platform || 'web' })].join('\n') + '\n\n' + T('My suggestion:') + '\n';
    return 'mailto:' + SUPPORT + '?subject=' + encodeURIComponent(T('Wavelength app suggestion')) + '&body=' + encodeURIComponent(body);
  }
  function aboutSheet() {
    appInfo().then(function (v) {
      var body = [T('App version: {v}', { v: v.version ? v.version + (v.build ? ' (' + v.build + ')' : '') : T('Web app') + ' ' + (window.WL_BUILD || '') }), T('Platform: {p}', { p: NAT.platform || 'web' }), T('App language: {l}', { l: LANG })].join('\n') + '\n\n';
      var mail = 'mailto:' + SUPPORT + '?subject=' + encodeURIComponent(T('Wavelength app support')) + '&body=' + encodeURIComponent(body);
      sheet('<div class="about-head">' + MARK(56) + '<h2>Wavelength <span>POCUS Logbook</span></h2></div>' +
        '<dl class="about-facts"><dt>' + esc(T('Version')) + '</dt><dd>' + esc(v.version || T('Web app')) + '</dd><dt>' + esc(T('Build')) + '</dt><dd>' + esc(v.build || window.WL_BUILD || '–') + '</dd>' +
        '<dt>' + esc(T('Developer')) + '</dt><dd>Auda Medical Ltd</dd><dt>' + esc(T('Website')) + '</dt><dd><a href="/">thewavelength.co.uk</a></dd></dl>' +
        '<nav class="about-links" aria-label="' + esc(T('About Wavelength')) + '"><a href="/pocus-logbook/help/" target="_blank" rel="noopener">' + esc(T('Help')) + '</a><a href="' + esc(mail) + '">' + esc(T('Contact support')) + '</a><a href="' + esc(suggestMail()) + '">' + esc(T('Suggest an improvement')) + '</a><a href="/privacy/">' + esc(T('Privacy policy')) + '</a><a href="/app-terms/">' + esc(T('Terms of use')) + '</a><button type="button" data-lic>' + esc(T('Open-source licences')) + '</button></nav>' +
        '<p class="small muted">' + esc(T('The support email includes only the app version, platform and language. The website, privacy policy and terms need an internet connection.')) + '</p>' +
        '<p class="small muted"><bdi dir="ltr">' + esc(COPYRIGHT) + '</bdi></p><div class="btns"><button class="btn ghost block" data-close>' + esc(T('Close')) + '</button></div>', function (root) {
        $('[data-lic]', root).onclick = licencesSheet;
      });
    });
  }
  function loadLicences() {
    if (window.WL_LICENCES) return Promise.resolve(window.WL_LICENCES);
    return new Promise(function (ok, no) { var sc = document.createElement('script'); sc.src = '/app/licences.js?v=' + (window.WL_BUILD || ''); sc.onload = function () { ok(window.WL_LICENCES); }; sc.onerror = no; document.head.appendChild(sc); });
  }
  function licencesSheet() {
    loadLicences().then(function (L) {
      var show = function (c) { return !c.platform || (c.platform === 'app' ? NAT.on : NAT.platform === c.platform); };
      var groups = {}; L.components.filter(show).forEach(function (c) { (groups[c.licence] = groups[c.licence] || []).push(c); });
      var html = Object.keys(groups).map(function (lic) {
        return '<h3>' + esc(lic) + '</h3><ul class="lic-list">' + groups[lic].map(function (c) { return '<li><b>' + esc(c.name) + '</b>' + (c.version ? ' ' + esc(c.version) : '') + '<br><span class="muted">' + esc(c.copyright) + (c.note ? '. ' + esc(c.note) : '') + '</span></li>'; }).join('') + '</ul>' +
          '<details class="lic-text"><summary>' + esc(T('Licence text: {name}', { name: lic })) + '</summary><pre lang="en" dir="ltr">' + esc(L.texts[lic] || '') + '</pre></details>';
      }).join('');
      sheet('<h2>' + esc(T('Open-source licences')) + '</h2><p class="small muted">' + esc(T('Wavelength is built with these open-source components. Thank you to their authors.')) + '</p>' + html + '<div class="btns"><button class="btn ghost block" data-back>' + esc(T('Back')) + '</button></div>', function (root) { $('[data-back]', root).onclick = aboutSheet; });
    }).catch(function () { toast(T('Could not open the licences.')); });
  }
  function shareCertificate(code, title) {
    var link = NAT.origin + '/elearning/certificate/' + code + '/';
    var text = T('My Wavelength Academy CPD certificate: {title}. Verify it at {link}', { title: title, link: link });
    sheet('<h2>' + esc(T('Share your certificate')) + '</h2><p class="muted small">' + esc(T('Anyone with the link sees your name, the module, CPD hours and date, never your score. Add it to your e-portfolio, appraisal or LinkedIn.')) + '</p><div class="card" style="word-break:break-all;font-size:13px">' + esc(link) + '</div><div class="btns">' + (navigator.share ? '<button class="btn teal block" data-s>' + I.share + ' ' + esc(T('Share')) + '</button>' : '') + '<button class="btn block" data-pdf>' + esc(T('Share the PDF')) + '</button><button class="btn ghost block" data-c>' + esc(T('Copy link')) + '</button><a class="btn ghost block" target="_blank" rel="noopener" href="https://www.linkedin.com/sharing/share-offsite/?url=' + encodeURIComponent(link) + '">' + esc(T('Post on LinkedIn')) + '</a></div>', function (root) {
      var s = $('[data-s]', root); if (s) s.onclick = function () { navigator.share({ title: title, text: text, url: link }).catch(function () {}); };
      $('[data-c]', root).onclick = function () { copy(link); };
      $('[data-pdf]', root).onclick = function () { NAT.net('/elearning/certificate/' + code + '.pdf', { credentials: 'same-origin' }).then(function (r) { return r.blob(); }).then(function (b) { closeSheet(); deliver(new Blob([b], { type: 'application/pdf' }), 'Wavelength-certificate-' + code + '.pdf'); }); };
    });
  }
  // ---------- Email confirmation ----------
  // Shown until the email is confirmed. Existing accounts (legacy_unverified) keep full use of the app meanwhile.
  function emailCard() {
    var acc = S.account, v = S.me && S.me.verification;
    if (!acc || acc.emailStatus === 'verified' || !v || !v.email) return '';
    var legacy = acc.emailStatus === 'legacy_unverified';
    setTimeout(bindEmailResend, 0);
    return '<div class="card" style="border-color:var(--amber-line);background:var(--amber-bg)"><div class="row"><span style="color:var(--warn-ink)">' + I.lock + '</span><div class="grow"><h3>' + esc(T('Confirm your email')) + '</h3><p class="small" style="margin:0">' + esc(legacy ? T('Confirming {email} protects your account and lets you accept supervisor invitations and verify your professional registration. Your logbook works as normal either way.', { email: acc.email }) : T('We sent a link to {email}. Your logbook works as normal while you wait. You need a confirmed email to accept supervisor invitations and verify your registration.', { email: acc.email })) + '</p></div></div><div class="btns"><button class="btn sm" type="button" data-evr>' + esc(legacy ? T('Send me the link') : T('Send it again')) + '</button></div></div>';
  }
  function bindEmailResend() {
    $$('[data-evr]').forEach(function (b) {
      b.onclick = function () {
        if (!navigator.onLine) { toast(T('You are offline. Connect to the internet and try again.')); return; }
        busy(b, true);
        api('/api/app/email/resend', {}).then(function (res) {
          busy(b, false);
          if (res.verified) { S.account.emailStatus = 'verified'; render(true); return; }
          toast(res.emailOn === false ? T('Email is not switched on yet. Contact hello@thewavelength.co.uk.') : T('If we have not sent one in the last few minutes, a link is on its way. Check your junk folder too.'), 5000);
        }).catch(function () { busy(b, false); toast(T('Could not send. Check your connection.')); });
      };
    });
  }
  // /app/#/verify-email/<token>: works with or without a login, in a browser or the installed app.
  function viewVerifyEmail(r) {
    var t = r.arg || '';
    history.replaceState(null, '', '/app/#/verified'); // the token leaves the address bar and history at once
    authFrame(T('Confirming your email…'), '', '<p class="muted" id="vst">' + esc(T('Please wait…')) + '</p>');
    var done = function (title, lede, body) { authFrame(title, lede, body); };
    var send = function (extra) { return api('/api/app/email/verify', Object.assign({ token: t }, extra || {})); };
    var handle = function (res) {
      // Opened in a different browser from the one that started the account: the person opening it chooses the password.
      if (res.needPassword) {
        done(T('Choose your password.'), T('To finish creating your account, choose the password you will use to log in.'), '<form id="f" novalidate><div class="err" hidden></div>' + pwFields('pw', T('Password')) + '<button class="btn teal block">' + esc(T('Save and log in')) + '</button></form>');
        bindPw($('#f'), 'pw');
        $('#f').addEventListener('submit', function (e) { e.preventDefault(); var bad = pwProblem(this, 'pw'); if (bad) { var er0 = $('.err', this); er0.textContent = bad; er0.hidden = false; return; } var b = $('button', this); busy(b, true); send({ password: $('#pw').value }).then(function (r2) { if (r2.needPassword) { busy(b, false); var er = $('.err'); er.textContent = r2.error; er.hidden = false; return; } handle(r2); }).catch(function () { busy(b, false); var er = $('.err'); er.textContent = T('Could not reach Wavelength. Check your connection and try again.'); er.hidden = false; }); });
        return;
      }
      return finish(res);
    };
    send().then(handle).catch(function () { done(T('You are offline.'), T('Connect to the internet and open the link again.'), ''); });
    function finish(res) {
      if (!res.ok) { done(T('This link has expired.'), res.error || T('Open the Wavelength app and send a new link.'), '<a class="btn teal block" href="/app/?verified=0">' + esc(T('Open Wavelength')) + '</a>'); return; }
      if (res.purpose === 'signin' && res.next) { location.replace(res.next); return; }
      if (res.purpose === 'claim' && res.account) { S.me = null; return signedIn(res.account); }
      if (S.account) S.account.emailStatus = 'verified';
      done(T('Email confirmed.'), T('Thank you. If you use the Wavelength app on your phone, switch back to it: it picks this up the next time it connects.'), '<a class="btn teal block" href="/app/?verified=1">' + esc(T('Open Wavelength')) + '</a>');
    }
  }

  // ---------- Professional verification (registration, credentials, supervisor status, directory) ----------
  // Nothing here is decided in the app: the server checks every claim and returns the status. A badge appears only
  // for what has been verified, never for what someone has only typed.
  var STATUS_CHIP = { verified: 'green', expired: 'red', rejected: 'red', revoked: 'red', mismatch: 'red', not_current: 'red', not_found: 'amber' };
  // Professional verification status (a different chip from the logbook's sign-off statusChip above).
  function verifyChip(st) { return '<span class="chip ' + (STATUS_CHIP[st] || 'amber') + '">' + esc(T(st === 'verified' ? 'Verified' : st === 'manual_verification_required' || st === 'manual_review' ? 'With the Wavelength team' : st === 'evidence_required' || st === 'more_evidence' ? 'Evidence needed' : st === 'source_unavailable' ? 'Will retry' : st === 'not_current' ? 'Not current' : st === 'not_found' ? 'Not found' : st === 'mismatch' ? 'Name differs' : st === 'expired' ? 'Expired' : st === 'rejected' ? 'Not verified' : st === 'revoked' ? 'Withdrawn by Wavelength' : 'Checking')) + '</span>'; }
  function badgeHtml(b, i) { return '<button type="button" class="chip ' + (b.kind === 'wavelength-supervisor' ? 'teal' : 'green') + '" data-badge="' + i + '" style="border:0;cursor:pointer;margin:0 6px 6px 0">' + esc(T(b.label)) + '</button>'; }
  function badgeSheet(b) {
    var dl = function (k, v) { return v ? '<dt>' + esc(T(k)) + '</dt><dd>' + esc(v) + '</dd>' : ''; };
    sheet('<h2>' + esc(T(b.label)) + '</h2><div class="detail"><dl>' + dl('Issued by', b.issuer) + dl('Credential', b.credential) + dl('Modules', (b.modules || []).join(', ')) + dl('Approved for', (b.scopes || []).map(function (s) { return s.label; }).join(', ')) + dl('How it was checked', b.source ? T(b.source) : '') + dl('Verified', fmt(b.verifiedAt)) + dl('Last checked', fmt(b.lastChecked)) + dl('Expires', fmt(b.expiresOn)) + dl('Review due', fmt(b.reviewOn)) + '</dl></div>' + (b.note ? '<p class="small muted">' + esc(T(b.note)) + '</p>' : '') + (b.kind === 'wavelength-supervisor' ? '<p class="small muted">' + esc(T('Wavelength approves supervisors one pathway module at a time, from verified registration and credentials.')) + '</p>' : '') + '<div class="btns"><button class="btn block" data-close>' + esc(T('Done')) + '</button></div>');
  }
  function viewProfessional() {
    mount(shell({ title: T('Professional verification'), back: 'me' }, '<p class="muted">' + esc(navigator.onLine ? T('Loading…') : T('You are offline. Connect to the internet to see your verification. Your logbook works as normal.')) + '</p>'));
    if (!navigator.onLine) return;
    api('/api/app/professional').then(function (P) {
      if (route().name !== 'professional') return;
      if (!P.ok) { mount(shell({ title: T('Professional verification'), back: 'me' }, '<div class="card"><p class="small">' + esc(P.error || T('Professional verification is not available yet.')) + '</p></div>')); return; }
      S.account.emailStatus = P.emailStatus;
      var needEmail = P.emailStatus !== 'verified';
      var regOpts = P.regulators.map(function (g) { return '<option value="' + esc(g.id) + '">' + esc(g.short + ' · ' + g.name) + '</option>'; }).join('');
      var credOpts = P.credentialTypes.map(function (t) { return '<option value="' + esc(t.id) + '">' + esc(T(t.label) + ' · ' + t.issuer) + '</option>'; }).join('');
      var regs = P.registrations.map(function (g) { return '<div class="card"><div class="row"><div class="grow"><h3>' + esc(g.regulatorShort + ' ' + g.number) + '</h3><p class="small muted" style="margin:0">' + esc([T(g.profession || ''), g.organisation].filter(Boolean).join(' · ')) + '</p></div>' + verifyChip(g.status) + '</div><p class="small">' + esc(T(g.message)) + (g.lastCheckedAt ? ' ' + esc(T('Last checked {date}.', { date: fmt(g.lastCheckedAt) })) : '') + '</p><div class="btns">' + (['mismatch', 'manual_review', 'manual_verification_required', 'not_found'].indexOf(g.status) >= 0 ? '<button class="btn ghost sm" data-ev="registration:' + g.id + '">' + esc(T('Add a note or evidence')) + '</button>' : '') + '<a class="btn ghost sm" target="_blank" rel="noopener" href="' + esc(g.registerUrl) + '">' + esc(T('Official register')) + '</a><button class="btn ghost sm" data-wd="registration:' + g.id + '">' + esc(T('Remove')) + '</button></div></div>'; }).join('');
      var creds = P.credentials.map(function (c) { return '<div class="card"><div class="row"><div class="grow"><h3>' + esc(T(c.label)) + '</h3><p class="small muted" style="margin:0">' + esc(c.issuer + ((c.moduleLabels || []).length ? ' · ' + c.moduleLabels.map(T).join(', ') : '')) + '</p></div>' + verifyChip(c.status) + '</div><p class="small">' + esc(T(c.message)) + (c.expiresOn ? ' ' + esc(T('Expires {date}.', { date: fmt(c.expiresOn) })) : '') + '</p>' + ((c.evidence || []).length ? '<p class="small muted">' + esc(T('Evidence: {list}', { list: c.evidence.map(function (e) { return e.fileName || e.description || T(e.kind); }).join(', ') })) + '</p>' : '') + '<div class="btns">' + (c.status !== 'verified' ? '<button class="btn ghost sm" data-ev="credential:' + c.id + '">' + esc(T('Add evidence')) + '</button>' : '') + '<button class="btn ghost sm" data-wd="credential:' + c.id + '">' + esc(T('Remove')) + '</button></div></div>'; }).join('');
      var appr = P.approvals.length ? '<div class="card"><p class="small">' + esc(T('The Wavelength team has approved you as a supervisor for:')) + '</p><p>' + P.approvals.map(function (a) { return '<span class="chip ' + (a.current ? 'teal' : 'amber') + '">' + esc(a.label) + (a.current ? '' : ' · ' + esc(T('paused'))) + '</span>'; }).join(' ') + '</p><p class="small muted">' + esc(T('Approval is per pathway module. It pauses automatically if your registration stops being verified.')) + '</p></div>' : '<div class="card"><p class="small muted">' + esc(T('Once your registration and supervisor credentials are verified, the Wavelength team can approve you as a supervisor for the pathway modules they cover.')) + '</p></div>';
      var D = P.directory || {};
      var dir = '<form id="dirf" class="card"><label class="check"><input type="checkbox" name="listed" value="1"' + (D.listed ? ' checked' : '') + (D.eligible ? '' : ' disabled') + '><span>' + esc(T('List me in the public "Find an ultrasound supervisor" directory')) + '</span></label>' +
        (D.eligible ? '' : '<p class="small muted">' + esc(T('Not yet:')) + ' ' + (D.reasons || []).map(function (x) { return esc(T(x)); }).join(' ') + '</p>') +
        '<p class="small muted">' + esc(T('The directory shows your name, profession, organisation, region, verified credentials and supervisor modules. It never shows your email or registration number unless you add a contact address below and tick to show it.')) + (D.open ? '' : ' ' + esc(T('The directory is not open yet. Your choice is saved for when it opens.'))) + '</p>' +
        '<div class="two"><div class="field"><label for="dr1">' + esc(T('Region')) + '</label><input id="dr1" type="text" name="region" value="' + esc(D.region || '') + '" placeholder="' + esc(T('For example Kent')) + '"' + sugAttrs('region', 'dr1') + '>' + sugList('dr1') + '</div><div class="field"><label for="dr2">' + esc(T('Country code')) + '</label><input id="dr2" type="text" name="country" maxlength="2" value="' + esc(D.country || '') + '" placeholder="GB"' + sugAttrs('country', 'dr2') + '>' + sugList('dr2') + '</div></div>' +
        '<div class="field"><label for="dr3">' + esc(T('Specialty')) + '</label><input id="dr3" type="text" name="specialty" value="' + esc(D.specialty || '') + '"' + sugAttrs('specialty', 'dr3') + '>' + sugList('dr3') + '</div>' +
        '<div class="field"><label for="dr4">' + esc(T('Contact email for learners (optional)')) + '</label><input id="dr4" name="contactEmail" type="email" value="' + esc(D.contactEmail || '') + '"></div>' +
        '<label class="check"><input type="checkbox" name="showContact" value="1"' + (D.showContact ? ' checked' : '') + '><span>' + esc(T('Show this contact email in the directory')) + '</span></label><div class="btns"><button class="btn sm">' + esc(T('Save directory settings')) + '</button></div></form>';
      mount(shell({ title: T('Professional verification'), back: 'me' },
        '<p class="small muted">' + esc(T('Five separate things: your email, your professional registration, credentials from other bodies (such as FAMUS or FUSIC), Wavelength supervisor approval, and directory listing. Each is checked on its own.')) + '</p>' +
        (P.badges.length ? '<div class="card"><p class="eyebrow" style="margin:0 0 8px">' + esc(T('Verified')) + '</p>' + P.badges.map(badgeHtml).join('') + '<p class="small muted" style="margin:6px 0 0">' + esc(T('Tap a badge to see who issued it and how it was checked.')) + '</p></div>' : '') +
        (needEmail ? emailCardFor() : '') +
        '<h2 class="sec">' + esc(T('Professional registration')) + '</h2>' + regs +
        '<form id="rgf" class="card"><div class="field"><label for="rg1">' + esc(T('Regulator')) + '</label><select id="rg1" name="regulator">' + regOpts + '</select></div><div class="field"><label for="rg2">' + esc(T('Profession')) + '</label><select id="rg2" name="profession"></select></div><div class="field"><label for="rg3" id="rg3l">' + esc(T('Registration number')) + '</label><p class="hint" id="rg3h"></p><input id="rg3" type="text" name="number" required autocomplete="off" autocapitalize="characters"></div><div class="field"><label for="rg4">' + esc(T('Organisation')) + '</label><input id="rg4" type="text" name="organisation" value="' + esc(S.account.organisation || '') + '"></div><div class="field"><label for="rg5">' + esc(T('Role or grade')) + '</label><input id="rg5" type="text" name="role" value="' + esc(profile().grade || '') + '"></div><p class="small muted" id="rg6"></p><div class="err" hidden></div><div class="btns"><button class="btn teal sm"' + (needEmail ? ' disabled' : '') + '>' + esc(T('Check my registration')) + '</button></div></form>' +
        '<h2 class="sec">' + esc(T('Credentials from other bodies')) + '</h2>' + creds +
        '<form id="crf" class="card"><div class="field"><label for="cr1">' + esc(T('Credential')) + '</label><select id="cr1" name="type">' + credOpts + '</select></div><div class="field" id="crm"></div><div class="two"><div class="field"><label for="cr3">' + esc(T('Awarded on (optional)')) + '</label><input id="cr3" name="issuedOn" type="date"></div><div class="field"><label for="cr4">' + esc(T('Expires on (optional)')) + '</label><input id="cr4" name="expiresOn" type="date"></div></div><div class="field"><label for="cr2">' + esc(T('Certificate or reference number (optional)')) + '</label><input id="cr2" type="text" name="reference" autocomplete="off"></div><div class="field"><label for="cr5">' + esc(T('Note for the Wavelength team (optional)')) + '</label><textarea id="cr5" name="note" rows="2"></textarea></div><p class="small muted">' + esc(T('Wavelength checks credentials against each body\'s own records where it is allowed to, and otherwise against evidence you add. Never upload a passport or driving licence: we do not need one.')) + '</p><div class="err" hidden></div><div class="btns"><button class="btn teal sm"' + (needEmail ? ' disabled' : '') + '>' + esc(T('Add credential')) + '</button></div></form>' +
        '<h2 class="sec">' + esc(T('Wavelength supervisor')) + '</h2>' + appr +
        '<h2 class="sec">' + esc(T('Supervisor directory')) + '</h2>' + dir));
      bindEmailResend();
      $$('[data-badge]').forEach(function (b) { b.onclick = function () { badgeSheet(P.badges[Number(b.dataset.badge)]); }; });
      var rg = $('#rg1'), setReg = function () { var g = P.regulators.filter(function (x) { return x.id === rg.value; })[0] || P.regulators[0]; $('#rg2').innerHTML = g.professions.map(function (x) { return '<option value="' + esc(x) + '">' + esc(T(x)) + '</option>'; }).join(''); $('#rg3l').textContent = T(g.numberLabel); $('#rg3h').textContent = T(g.numberHint); $('#rg6').textContent = g.automatic ? T('Checked automatically against the register.') : T('{body} has no automated check Wavelength may use yet, so the Wavelength team checks the public register by hand.', { body: g.short }); };
      rg.onchange = setReg; setReg();
      var cr = $('#cr1'), setCred = function () { var t = P.credentialTypes.filter(function (x) { return x.id === cr.value; })[0] || P.credentialTypes[0]; $('#crm').innerHTML = '<label>' + esc(T('Modules')) + '</label>' + t.modules.map(function (m) { return '<label class="check"><input type="checkbox" name="modules" value="' + esc(m.id) + '"><span>' + esc(T(m.label)) + '</span></label>'; }).join(''); };
      cr.onchange = setCred; setCred();
      var post = function (form, path, data) { var b = $('button', form), er = $('.err', form); busy(b, true); if (er) er.hidden = true; return api(path, data).then(function (res) { busy(b, false); if (!res.ok) { if (er) { er.textContent = res.error || T('Something went wrong.'); er.hidden = false; } else toast(res.error); return; } viewProfessional(); }).catch(function () { busy(b, false); toast(T('Could not save. Check your connection.')); }); };
      $('#rgf').addEventListener('submit', function (e) { e.preventDefault(); post(this, '/api/app/professional/registration', formData(this)); });
      $('#crf').addEventListener('submit', function (e) { e.preventDefault(); var d = formData(this); d.modules = $$('input[name=modules]:checked', this).map(function (i) { return i.value; }); post(this, '/api/app/professional/credential', d); });
      $('#dirf').addEventListener('submit', function (e) { e.preventDefault(); var d = formData(this); d.listed = !!d.listed; d.showContact = !!d.showContact; api('/api/app/professional/directory', d).then(function (res) { toast(res.ok ? (res.listed ? T('You are listed.') : T('Saved. You are not listed.')) : res.error); if (res.ok) viewProfessional(); }); });
      $$('[data-wd]').forEach(function (b) { b.onclick = function () { if (!confirm(T('Remove this? Its badge disappears. You can add it again later.'))) return; var x = b.dataset.wd.split(':'); api('/api/app/professional/withdraw', { subject: x[0], id: Number(x[1]) }).then(viewProfessional); }; });
      $$('[data-ev]').forEach(function (b) { b.onclick = function () { var x = b.dataset.ev.split(':'); evidenceSheet(x[0], Number(x[1])); }; });
    }).catch(function () { toast(T('Could not load. Check your connection.')); });
  }
  function emailCardFor() { var html = emailCard(); return html || '<div class="card"><p class="small">' + esc(T('Confirm your email address first. Use the link we sent you.')) + '</p><div class="btns"><button class="btn sm" type="button" data-evr>' + esc(T('Send it again')) + '</button></div></div>'; }
  function evidenceSheet(subject, id) {
    sheet('<h2>' + esc(T('Add evidence')) + '</h2><p class="small muted">' + esc(T('A certificate, a letter from your department or the awarding body, or a link to an official public listing. PDF, JPEG or PNG up to 1 MB. Cover anything that is not needed, such as your date of birth or home address. The file is deleted once the team has decided.')) + '</p><form id="evf"><div class="field"><label for="ev1">' + esc(T('Type')) + '</label><select id="ev1" name="kind"><option value="certificate">' + esc(T('Certificate')) + '</option><option value="letter">' + esc(T('Letter or email confirming the role')) + '</option><option value="institution">' + esc(T('NHS or institutional confirmation')) + '</option><option value="body_correspondence">' + esc(T('Correspondence from the awarding body')) + '</option><option value="public_profile">' + esc(T('Official public listing (link)')) + '</option><option value="other">' + esc(T('Other')) + '</option></select></div><div class="field"><label for="ev2">' + esc(T('Description')) + '</label><input id="ev2" type="text" name="description" maxlength="500"></div><div class="field"><label for="ev3">' + esc(T('Link (optional)')) + '</label><input id="ev3" name="url" type="url" placeholder="https://"></div><div class="field"><label for="ev4">' + esc(T('File (optional)')) + '</label><input id="ev4" type="file" accept="application/pdf,image/jpeg,image/png"></div><div class="err" hidden></div><div class="btns"><button class="btn teal block">' + esc(T('Send to the Wavelength team')) + '</button><button type="button" class="btn ghost block" data-close>' + esc(T('Cancel')) + '</button></div></form>', function (root) {
      $('#evf', root).addEventListener('submit', function (e) {
        e.preventDefault();
        var f = $('#ev4', root).files[0], d = formData(this), b = $('button', this), er = $('.err', this);
        var fail = function (msg) { busy(b, false); er.textContent = msg; er.hidden = false; };
        if (f && f.size > 1048576) return fail(T('Files can be up to 1 MB. Save a smaller PDF or photo.'));
        busy(b, true);
        var q = 'subject=' + subject + '&id=' + id + '&kind=' + encodeURIComponent(d.kind) + '&description=' + encodeURIComponent(d.description || '') + '&url=' + encodeURIComponent(d.url || '');
        var send = f ? NAT.net('/api/app/professional/evidence?' + q + '&name=' + encodeURIComponent(f.name), { method: 'POST', credentials: 'same-origin', headers: { Accept: 'application/json', 'Content-Type': f.type || 'application/octet-stream' }, body: f }).then(function (r) { return r.json(); })
          : api('/api/app/professional/evidence', { subject: subject, id: id, kind: d.kind, description: d.description, url: d.url });
        send.then(function (res) { if (!res.ok) return fail(T(res.error || 'Something went wrong.')); closeSheet(); toast(T('Sent. The Wavelength team will review it.')); viewProfessional(); }).catch(function () { fail(T('Could not send. Check your connection.')); });
      });
    });
  }
  function viewDeclaration() { mount(shell({ title: T('Your responsibility'), back: 'me' }, declarationHtml() + '<p class="small muted" style="margin-top:12px">' + esc(T('You accepted this on {date}.', { date: fmt(S.account.declarationAt) })) + '</p>')); }

  // ---------- Store apps: back button, returning to the app, app lock ----------
  // Android back: close an open sheet, then follow the header's back link, then return to Home, then leave the app.
  window.addEventListener('wl:back', function (e) {
    if (document.querySelector('.app-lock')) return;
    // 1.0.14: an open photo or clip editor handles Back itself: the keyboard first, then an open panel, then it asks
    // before anything is discarded (it never closes and loses the picture on one press).
    if (curEditor) { e.preventDefault(); curEditor.back(); return; }
    // 1.0.16: a kept photo or clip opened from the recovery tray closes first, back to the list.
    if (trayViewClose) { e.preventDefault(); trayViewClose(); return; }
    // The keyboard is open over a field: Back closes the keyboard and leaves the screen as it is.
    if (keyboardUp()) { e.preventDefault(); document.activeElement.blur(); return; }
    if (document.querySelector('.sheet-bg')) { e.preventDefault(); closeSheet(); return; }
    var b = document.querySelector('header.top a.back');
    if (b) { e.preventDefault(); navBack = b.getAttribute('href'); location.hash = navBack; return; }
    var r = route().name;
    if (S.account ? r !== 'home' : (r === 'login' || r === 'signup' || r === 'reset')) { e.preventDefault(); go(S.account ? '' : 'welcome'); }
  });
  var LOCK_AFTER = 90e3; // a quick trip to the camera or the share sheet does not lock the logbook
  var lockBusy = false;
  window.addEventListener('wl:resume', function (e) {
    if (S.account && !lockBusy && NAT.lockOn() && e.detail && e.detail.away > LOCK_AFTER) showLock();
    // Back in the app: read the network afresh (it may have changed while away). A learner who has just fixed their
    // connection is not left waiting, and a quick trip to the camera does not start a burst of requests.
    resumeSync(e.detail && e.detail.away);
  });
  window.addEventListener('wl:pause', pauseRetries);
  // 1.0.14: leaving the app (another app, the camera, the lock screen) keeps the open editor's work at once.
  window.addEventListener('wl:pause', function () { if (curEditor) curEditor.keep(); if (curForm && curForm.form.isConnected) curForm.keep(); });
  document.addEventListener('visibilitychange', function () { if (document.visibilityState !== 'hidden') return; if (curEditor) curEditor.keep(); if (curForm && curForm.form.isConnected) curForm.keep(); });
  // The lock setting was read late (slow secure storage at start): lock now.
  window.addEventListener('wl:lock', function () { if (S.account && NAT.lockOn()) showLock(); });
  // On start the lock covers the screen before the logbook is drawn behind it.
  function lockFirst() { if (NAT.lockOn()) showLock(); }
  function hideLock(all) { $$('.app-lock').forEach(function (x) { x.remove(); }); if (all) lockBusy = false; }
  function showLock() {
    if (document.querySelector('.app-lock')) return unlock();
    var el = document.createElement('div');
    el.className = 'app-lock'; el.setAttribute('role', 'dialog'); el.setAttribute('aria-modal', 'true'); el.setAttribute('aria-label', T('Logbook locked'));
    el.innerHTML = '<div class="app-lock-in">' + MARK(64, 'rgba(247,245,240,.7)') + '<div class="wm">WAVELENGTH</div><p>' + esc(T('Your logbook is locked.')) + '</p><p class="small" role="status" data-lockmsg></p><button class="btn teal block" type="button" data-unlock>' + esc(T('Unlock')) + '</button><button class="btn ghost block" type="button" data-lockout>' + esc(T('Log out')) + '</button></div>';
    document.body.appendChild(el);
    $('[data-unlock]', el).onclick = unlock;
    // Logging in again needs the account password, so the lock starts off after that (it can be turned on again).
    $('[data-lockout]', el).onclick = function () { NAT.setLock(false); logoutNow().then(function () { signedOut(); }, function () { signedOut(); }); };
    unlock();
  }
  function unlock() {
    if (lockBusy) return;
    lockBusy = true;
    NAT.lockAvailable().then(function (ok) {
      // The lock never switches itself off. If the phone's lock was removed (or, on Android 7 to 10, only a weak
      // face unlock is left), the logbook stays locked: set the phone's lock up again, or log out and log in with
      // the account password. Logging out keeps the logbook saved on this phone.
      var msg = $('[data-lockmsg]');
      if (ok === null) { if (msg) msg.textContent = T('Could not check your phone\'s lock. Tap Unlock to try again.'); return; }
      if (!ok) { if (msg) msg.textContent = NAT.pinFallback ? T('This phone no longer has a screen lock. Set one up in your phone settings, then tap Unlock, or log out and log in with your password.') : T('This phone needs a fingerprint (or a secure face unlock) to unlock Wavelength. Set one up in your phone settings, then tap Unlock, or log out and log in with your password.'); return; }
      if (msg) msg.textContent = '';
      return NAT.verify({ reason: T('Unlock your Wavelength logbook'), title: T('Unlock Wavelength'), subtitle: T('Your ultrasound logbook'), cancel: T('Cancel') }).then(function (yes) { if (yes) { hideLock(); NAT.haptic('success'); } });
    }).then(function () { lockBusy = false; }, function () { lockBusy = false; });
  }
  function lockCard() {
    if (!NAT.on) return '';
    return '<h2 class="sec">' + esc(T('Security')) + '</h2><div class="card"><label class="check"><input type="checkbox" id="lck"' + (NAT.lockOn() ? ' checked' : '') + '><span>' + esc(T('Lock the app with fingerprint or face')) + '</span></label><p class="small muted" style="margin:8px 0 0">' + esc(T('Asks for your fingerprint or face when you open Wavelength, and after it has been in the background for a while.')) + ' ' + esc(NAT.pinFallback ? T('Your phone\'s PIN, pattern or password also works. Wavelength uses your phone\'s own prompt and never sees your fingerprint or face.') : T('Wavelength uses your phone\'s own prompt and never sees your fingerprint or face.')) + '</p></div>';
  }
  function bindLockCard() {
    var c = $('#lck'); if (!c) return;
    c.onchange = function () {
      var want = c.checked;
      if (!want) { NAT.setLock(false); toast(T('App lock off.')); return; }
      c.disabled = true; lockBusy = true;
      NAT.lockAvailable().then(function (ok) {
        if (!ok) { c.checked = false; toast(NAT.pinFallback ? T('Set up a screen lock (PIN, pattern, password, fingerprint or face) in your phone settings first.') : T('Set up fingerprint or face unlock in your phone settings first.'), 5000); return; }
        return NAT.verify({ reason: T('Turn on app lock'), title: T('Turn on app lock'), subtitle: T('Your ultrasound logbook'), cancel: T('Cancel') }).then(function (yes) {
          if (!yes) { c.checked = false; return; }
          return NAT.setLock(true).then(function () { NAT.haptic('success'); toast(T('App lock on.')); });
        });
      }).then(function () { c.disabled = false; lockBusy = false; }, function () { c.disabled = false; lockBusy = false; c.checked = false; });
    };
  }

  // ---------- Start ----------
  if ('serviceWorker' in navigator && !NAT.on) navigator.serviceWorker.register('/app/sw.js', { scope: '/app/' }).catch(function () {});
  function boot() {
    var qs = new URLSearchParams(location.search);
    var hr = route();
    if (hr.name === 'supervise' && hr.q.get('invite')) {
      try { sessionStorage.setItem('wl-invite', hr.q.get('invite')); } catch (e) { /* storage blocked */ }
      history.replaceState(null, '', location.pathname + location.search + '#/supervise');
    }
    if (hr.name === 'verify-email') { render(); return; }
    if (qs.get('reset')) location.hash = '#/reset';
    else if (qs.get('login') && !/supervise/.test(location.hash)) location.hash = '#/login';
    app.innerHTML = '<div class="auth" data-boot><div class="auth-head" style="padding-top:30vh">' + MARK(64, 'rgba(247,245,240,.6)') + '<div class="wm">WAVELENGTH</div></div></div>';
    var t0 = Date.now(), c = cachedAccount();
    diag('path', 'start');
    // Nothing may keep the start screen up: after BOOT_WAIT it gives way to a screen with a way on.
    setTimeout(function () { if (app.querySelector('[data-boot]')) { diag('path', 'recovery'); viewRecovery(); } }, BOOT_WAIT);
    var opened = function () { diag('ui', Date.now() - t0); };
    var open = function (acc) { lockFirst(); return signedIn(acc).then(opened); };
    // 1.0.14: a slow answer never redraws a screen the learner has already moved to (they may be typing into Create
    // account or Log in). Only the start screen and the recovery screen give way to what the answer says.
    var starting = function () { return !!app.querySelector('[data-boot], [data-recovery]'); };
    var offline = function () { if (c && c.id && (!NAT.on || NAT.signedIn())) return open(c); if (starting()) render(); opened(); };
    NAT.ready.then(function () {
      // The app on a phone that is signed in opens its logbook from the phone at once, behind the app lock when it
      // is on. The server check (loadMe) runs behind it: a login the server no longer accepts still signs out.
      if (NAT.on && c && c.id && NAT.signedIn()) { diag('path', 'local'); return open(c); }
      if (NAT.on && c && c.id && NAT.readFailed()) { diag('path', 'recovery'); return viewRecovery(); }
      diag('path', 'server');
      // Leave time to open the logbook offline before BOOT_WAIT shows the recovery screen.
      return api('/api/app/me', undefined, { timeout: Math.max(2000, BOOT_WAIT - 2000 - (Date.now() - t0)) }).then(function (res) {
        diag('me', String(res._status)); diag('meMs', Date.now() - t0);
        if (res.ok) { S.me = res; return open(res.account); }
        // A server error, or an answer that is not the API's (a captive portal page): open from the phone.
        if (res._status >= 500 || res._nojson) return offline();
        cacheAccount(null);
        if (!starting()) return opened();
        if (qs.get('login')) location.hash = '#/login';
        else if (res.academy && !location.hash.match(/login|signup|reset/)) location.hash = '#/signup';
        render(); opened();
      }, function (ex) { diag('me', ex && ex.timeout ? 'timeout' : 'offline'); return offline(); });
    }).catch(function () {
      // The logbook on the phone could not be opened (storage error). Say so at once, rather than wait for BOOT_WAIT.
      if (S.db) return;
      diag('path', 'storage-error'); viewRecovery(true);
    });
  }
  var BOOT_WAIT = 10000;
  // Shown instead of an endless start screen. Nothing on the phone is changed or deleted.
  function viewRecovery(storage) {
    if (storage) authFrame(T('Wavelength could not open the logbook saved on this phone.'), T('Nothing has been deleted. Close Wavelength completely, then open it again. If this keeps happening, restart your phone.'), '<div class="btns"><button class="btn teal block" type="button" data-retry>' + esc(T('Try again')) + '</button></div>');
    else authFrame(T('Wavelength is taking longer than usual to start.'), T('Your entries stay saved on this device. Check your connection, then try again.'),
      '<div class="btns"><button class="btn teal block" type="button" data-retry>' + esc(T('Try again')) + '</button>' + (cachedAccount() ? '' : '<a class="btn ghost block" href="#/login">' + esc(T('Log in')) + '</a>') + '</div>');
    $('[data-retry]').onclick = function () { location.reload(); };
    var shown = $('.auth', app); if (shown) shown.setAttribute('data-recovery', ''); // boot's late answer may replace this screen
  }
  // A short record of the last 10 starts on this device (timings and outcomes only, no personal data), shown in
  // Settings under Sync, so a slow or stuck start on a phone can be explained without debugging tools.
  var DIAG = { at: Date.now(), path: '', ui: 0, me: '', meMs: 0 };
  function diag(k, v) {
    DIAG[k] = v;
    try {
      var a = JSON.parse(localStorage.getItem('wl-diag') || '[]');
      if (a.length && a[a.length - 1].at === DIAG.at) a[a.length - 1] = DIAG; else a.push(DIAG);
      localStorage.setItem('wl-diag', JSON.stringify(a.slice(-10)));
    } catch (e) { /* storage blocked */ }
  }
  var want = pickLang();
  if (want === 'en') { setLangVars('en'); boot(); }
  else loadScript('/app/i18n/' + want + '.js?v=' + (window.WL_BUILD || '')).then(function () { setLangVars(want); boot(); }, function () { setLangVars('en'); boot(); });
})();
