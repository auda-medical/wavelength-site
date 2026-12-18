(function () {
  window.__wl = true;
  var doc = document.documentElement;
  doc.classList.add('js');
  var reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  // Header state
  var header = document.querySelector('.site-header');
  var lastY = 0;
  function onScroll() {
    var y = window.scrollY;
    if (header) {
      header.classList.toggle('scrolled', y > 40);
      header.classList.toggle('hidden', y > 400 && y > lastY && !doc.classList.contains('menu-open'));
    }
    lastY = y;
  }
  window.addEventListener('scroll', onScroll, { passive: true });
  onScroll();

  // Mobile menu
  var toggle = document.querySelector('.menu-toggle');
  var menu = document.getElementById('mobile-menu');
  function setMenu(open) {
    doc.classList.toggle('menu-open', open);
    toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
    menu.setAttribute('aria-hidden', open ? 'false' : 'true');
    ['main', '.site-footer'].forEach(function (sel) { var el = document.querySelector(sel); if (el) { if (open) el.setAttribute('inert', ''); else el.removeAttribute('inert'); } });
    if (open) { var first = menu.querySelector('a'); if (first) setTimeout(function () { first.focus(); }, 50); }
  }
  if (toggle && menu) {
    if (!('inert' in menu)) { /* older browsers: menu still works */ }
    menu.setAttribute('inert', '');
    toggle.addEventListener('click', function () {
      var open = !doc.classList.contains('menu-open');
      if (open) menu.removeAttribute('inert'); else menu.setAttribute('inert', '');
      setMenu(open);
    });
    menu.querySelectorAll('a').forEach(function (a) {
      a.addEventListener('click', function () { menu.setAttribute('inert', ''); setMenu(false); });
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && doc.classList.contains('menu-open')) { menu.setAttribute('inert', ''); setMenu(false); toggle.focus(); }
    });
  }

  // Word-by-word headline
  document.querySelectorAll('.split-words').forEach(function (el) {
    if (reduce) return;
    var i = 0;
    function walk(node) {
      Array.prototype.slice.call(node.childNodes).forEach(function (n) {
        if (n.nodeType === 3) {
          var frag = document.createDocumentFragment();
          n.textContent.split(/(\s+)/).forEach(function (part) {
            if (!part) return;
            if (/^\s+$/.test(part)) { frag.appendChild(document.createTextNode(part)); return; }
            var w = document.createElement('span'); w.className = 'w';
            var s = document.createElement('span'); s.textContent = part;
            s.style.animationDelay = (0.15 + i * 0.08) + 's'; i++;
            w.appendChild(s); frag.appendChild(w);
          });
          n.parentNode.replaceChild(frag, n);
        } else if (n.nodeType === 1) { walk(n); }
      });
    }
    walk(el);
  });

  // Scroll reveals: decoration only, never a condition for seeing content. The stylesheet hides .reveal only under
  // html.reveal-on, which is set here once an observer is running, so without this script everything shows.
  // Threshold 0: a ratio threshold can never be met by an element taller than the screen (a long guide or pearl is
  // 12,000+ px on a phone, at most ~5% visible at once), which left whole articles invisible. The sweep below also
  // shows anything already on or above the screen (restored scroll, back/forward, an observer that never reports).
  var items = Array.prototype.slice.call(document.querySelectorAll('.reveal, .steps-line'));
  function show(el) { el.classList.add('in'); }
  if ('IntersectionObserver' in window && !reduce && items.length) {
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (e) { if (e.isIntersecting) { show(e.target); io.unobserve(e.target); } });
    }, { rootMargin: '0px 0px -5% 0px', threshold: 0 });
    items.forEach(function (el) { io.observe(el); });
    doc.classList.add('reveal-on');
    var pending = false;
    var onSweep = function () { if (!pending) { pending = true; requestAnimationFrame(sweep); } };
    var sweep = function () {
      pending = false;
      items = items.filter(function (el) {
        if (el.classList.contains('in')) return false;
        if (el.getBoundingClientRect().top < window.innerHeight) { show(el); io.unobserve(el); return false; }
        return true;
      });
      if (!items.length) window.removeEventListener('scroll', onSweep);
    };
    window.addEventListener('scroll', onSweep, { passive: true });
    window.addEventListener('pageshow', sweep);
    window.addEventListener('load', function () { setTimeout(sweep, 400); });
    setTimeout(sweep, 1200);
  } else {
    items.forEach(show);
  }

  // 3D hero (wl3d.js, homepage): the probe steers a beam across the field. Without WebGL the waveform and the
  // drawn mark stay instead.
  var hero3d = document.querySelector('canvas.hero-3d');
  // Phones get the words only (style.css hides the stage below 760px), so the scene is not started there.
  if (hero3d && window.WL3D && window.matchMedia('(min-width: 760px)').matches) {
    var heroEl = hero3d.closest('.hero'), stage = heroEl.querySelector('.hero-stage');
    var depthEl = stage.querySelector('[data-depth]'), angleEl = stage.querySelector('[data-angle]');
    var on3d = WL3D.hero(hero3d, { pointer: heroEl, stage: stage, onAngle: function (deg, cm) { angleEl.textContent = deg + '\u00B0'; depthEl.textContent = cm.toFixed(1); } });
    if (on3d) {
      doc.classList.add('has-3d');
      var hint = stage.querySelector('.stage-hint');
      if (hint && !reduce) { if (window.matchMedia('(hover: none)').matches) hint.textContent = 'Drag across the scan to steer the beam'; hint.hidden = false; }
    }
  }
  // Pearl band: the same field, tinted by the Pearl's topic
  document.querySelectorAll('.pearl-band canvas').forEach(function (c) {
    if (window.WL3D) WL3D.band(c, { tint: c.getAttribute('data-tint') });
  });
  // Academy covers lean gently with the scroll
  var covers = document.querySelectorAll('.ac-card .card-img');
  if (covers.length && !reduce) {
    doc.classList.add('tilt-on');
    var tiltQueued = false;
    var tilt = function () {
      tiltQueued = false;
      var vh = window.innerHeight;
      covers.forEach(function (c) {
        var r = c.getBoundingClientRect();
        if (r.bottom < 0 || r.top > vh) return;
        var p = Math.max(-1, Math.min(1, (r.top + r.height / 2 - vh / 2) / (vh / 2)));
        c.style.setProperty('--tilt', (p * 5).toFixed(2) + 'deg');
      });
    };
    window.addEventListener('scroll', function () { if (!tiltQueued) { tiltQueued = true; requestAnimationFrame(tilt); } }, { passive: true });
    tilt();
  }

  // Hero waveform (when the 3D hero is not running)
  var canvas = document.querySelector('canvas.waves');
  if (canvas && canvas.getContext && !doc.classList.contains('has-3d')) {
    var ctx = canvas.getContext('2d');
    var w, h, dpr, t = 0, visible = true, raf;
    var lines = [
      { amp: 0.20, freq: 1.4, speed: 0.35, phase: 0, color: 'rgba(127,196,204,0.55)', width: 1.6 },
      { amp: 0.15, freq: 2.1, speed: 0.22, phase: 1.3, color: 'rgba(127,196,204,0.28)', width: 1.2 },
      { amp: 0.26, freq: 1.0, speed: 0.18, phase: 2.6, color: 'rgba(42,127,138,0.55)', width: 1.4 },
      { amp: 0.10, freq: 3.0, speed: 0.45, phase: 4.0, color: 'rgba(247,245,240,0.16)', width: 1 },
      { amp: 0.32, freq: 0.7, speed: 0.12, phase: 5.1, color: 'rgba(127,196,204,0.18)', width: 1 }
    ];
    function size() {
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      w = canvas.clientWidth; h = canvas.clientHeight;
      canvas.width = w * dpr; canvas.height = h * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
    function frame() {
      ctx.clearRect(0, 0, w, h);
      var mid = h * 0.55;
      lines.forEach(function (l) {
        ctx.beginPath();
        for (var x = 0; x <= w; x += 4) {
          var p = x / w;
          var env = Math.sin(Math.PI * p); // fade at edges
          var y = mid + Math.sin(p * Math.PI * 2 * l.freq + t * l.speed + l.phase) * h * l.amp * env
                      + Math.sin(p * Math.PI * 6 + t * l.speed * 1.7) * h * 0.02 * env;
          if (x === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
        }
        ctx.strokeStyle = l.color; ctx.lineWidth = l.width; ctx.stroke();
      });
      t += 0.016;
      if (visible && !reduce) raf = requestAnimationFrame(frame);
    }
    size(); frame();
    window.addEventListener('resize', size);
    if ('IntersectionObserver' in window) {
      new IntersectionObserver(function (e) {
        visible = e[0].isIntersecting;
        if (visible && !reduce) { cancelAnimationFrame(raf); raf = requestAnimationFrame(frame); }
      }).observe(canvas);
    }
  }

  // Pointer glow on course cards
  document.querySelectorAll('.course-card').forEach(function (card) {
    var glow = card.querySelector('.glow');
    if (!glow || reduce) return;
    card.addEventListener('pointermove', function (e) {
      var r = card.getBoundingClientRect();
      var x = ((e.clientX - r.left) / r.width) * 100, y = ((e.clientY - r.top) / r.height) * 100;
      glow.style.background = 'radial-gradient(45% 60% at ' + x + '% ' + y + '%, rgba(42,127,138,.8), transparent 60%), radial-gradient(50% 70% at 0% 100%, rgba(31,74,122,.9), transparent 60%)';
    });
  });

  // Enquiry form: opens the visitor's email app with the details filled in
  document.querySelectorAll('form[data-mailto]').forEach(function (form) {
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      var data = new FormData(form);
      var lines = [];
      data.forEach(function (v, k) { if (k !== 'subject') lines.push(k + ': ' + v); });
      var subject = data.get('subject') || 'Enquiry';
      window.location.href = 'mailto:' + form.getAttribute('data-mailto') + '?subject=' + encodeURIComponent(subject) + '&body=' + encodeURIComponent(lines.join('\n'));
    });
  });

  // Show form errors passed back in the address (?error=1)
  if (/[?&]error=(1|phone)/.test(location.search)) document.querySelectorAll('[data-show-on="error"]').forEach(function (el) { el.hidden = false; });

  // The volunteer form also says when the terms were not agreed, or the sign-up was not saved (?error=terms, ?error=save).
  var errKind = (location.search.match(/[?&]error=(terms|save)(?:&|$)/) || [])[1];
  if (errKind) document.querySelectorAll('[data-show-on="error-' + errKind + '"]').forEach(function (el) { el.hidden = false; });

  // Newsletter: Zoho replies with JSON, so post into a hidden frame and move on to our thank-you page
  document.querySelectorAll('form[data-zoho]').forEach(function (form) {
    var frame = document.querySelector('iframe[name="' + form.getAttribute('target') + '"]');
    var sent = false;
    form.addEventListener('submit', function () {
      sent = true;
      var btn = form.querySelector('button[type="submit"]');
      if (btn) { btn.disabled = true; btn.textContent = 'Subscribing…'; }
      setTimeout(function () { if (sent) location.href = '/subscribe/thanks/'; }, 6000);
    });
    if (frame) frame.addEventListener('load', function () { if (sent) { sent = false; location.href = '/subscribe/thanks/'; } });
  });

  // Learn tests: first click marks the answer, opens the explanation and updates the score.
  // A link like /learn/<slug>/test/?q=1&a=b answers question 1 with option b (used by newsletter buttons).
  document.querySelectorAll('[data-test]').forEach(function (test) {
    var quizzes = [].slice.call(test.querySelectorAll('[data-quiz]'));
    var total = quizzes.length, done = 0, right = 0;
    var progress = test.querySelector('[data-progress]'), bar = test.querySelector('[data-bar]'), score = test.querySelector('[data-score]');
    function update() {
      if (progress) progress.textContent = done + ' of ' + total + ' answered';
      if (bar) bar.style.width = (100 * done / total) + '%';
      if (done === total && score) {
        score.hidden = false;
        score.querySelector('[data-right]').textContent = right;
        score.querySelector('[data-message]').textContent = right === total ? 'Full marks. This pearl has stuck.' : right >= total - 1 ? 'Nearly there. Reread the explanation you missed.' : 'Worth another look. Read the pearl again, then retry.';
      }
    }
    function answer(quiz, btn) {
      if (quiz.classList.contains('is-done')) return;
      quiz.classList.add('is-done');
      var ok = btn.hasAttribute('data-correct');
      if (!ok) btn.classList.add('is-wrong');
      var r = quiz.querySelector('[data-correct]');
      if (r) r.classList.add('is-right');
      var why = quiz.querySelector('.quiz-why');
      if (why) why.open = true;
      done++; if (ok) right++;
      update();
      if (done === total && score) setTimeout(function () { score.scrollIntoView({ behavior: 'smooth', block: 'center' }); }, 500);
      // A finished test is counted (page and whether all answers were right, never the answers) by the measurement below.
      if (done === total) { try { document.dispatchEvent(new CustomEvent('wl:test-done', { detail: { full: right === total } })); } catch (e) { /* old browser */ } }
    }
    quizzes.forEach(function (quiz) {
      quiz.addEventListener('click', function (e) { var btn = e.target.closest('.quiz-opt'); if (btn) answer(quiz, btn); });
    });
    var retry = test.querySelector('[data-retry]');
    if (retry) retry.addEventListener('click', function () {
      quizzes.forEach(function (q) { q.classList.remove('is-done'); q.querySelectorAll('.quiz-opt').forEach(function (b) { b.classList.remove('is-right', 'is-wrong'); }); var w = q.querySelector('.quiz-why'); if (w) w.open = false; });
      done = 0; right = 0; score.hidden = true; update();
      quizzes[0].scrollIntoView({ behavior: 'smooth', block: 'center' });
    });
    var m = location.search.match(/[?&]q=(\d+)&a=([a-h])/);
    if (m && quizzes[+m[1] - 1]) {
      var q = quizzes[+m[1] - 1], btn = q.querySelectorAll('.quiz-opt')['abcdefgh'.indexOf(m[2])];
      if (btn) { answer(q, btn); setTimeout(function () { q.scrollIntoView({ block: 'center' }); }, 300); }
    }
  });

  // ---------- Wavelength Academy ----------
  function acPost(url, data) {
    return fetch(url, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify(data) })
      .then(function (r) { return r.json().catch(function () { return {}; }).then(function (j) { j._status = r.status; return j; }); });
  }
  function acEsc(s) { return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  var acArrow = '<svg class="arrow" width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M2 8h11M9 3.5 13.5 8 9 12.5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';

  function acCheckEmail(form, email) {
    var box = form.closest('[data-ac-guest]') || form;
    box.innerHTML = '<p class="eyebrow">Check your email</p><h2>We have sent you a link</h2><p>' + (email ? 'If <strong>' + acEsc(email) + '</strong> is already registered, we have' : 'We have') + ' sent a sign-in link to that address. Open it within 30 minutes to carry on. Check your junk folder too.</p><p class="form-note">This keeps your certificates safe: nobody can sign in as you by typing your email address.</p>';
  }
  if (/[?&]check=1/.test(location.search)) document.querySelectorAll('[data-ac-register]').forEach(function (form) { acCheckEmail(form, ''); });
  // Registration: save the learner, join the newsletter through the Zoho form, then go to lesson one.
  document.querySelectorAll('[data-ac-register]').forEach(function (form) {
    var err = form.querySelector('[data-ac-error]');
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      if (!form.reportValidity()) return;
      var btn = form.querySelector('button[type="submit"]');
      var data = {};
      new FormData(form).forEach(function (v, k) { data[k] = v; });
      btn.disabled = true; btn.textContent = 'Registering…'; if (err) err.hidden = true;
      acPost('/api/academy/register', data).then(function (res) {
        if (res.login) { location.href = res.login; return; }
        if (!res.ok) throw new Error(res.error || 'Something went wrong. Please try again.');
        // Returning learners sign in from a link sent to their email, so nobody can sign in as them by typing it.
        if (res.checkEmail) { acCheckEmail(form, data.email); return; }
        var z = document.querySelector('[data-zoho-academy]');
        var go = function () { location.href = res.next; };
        if (!z || !data.newsletter) return go();
        z.querySelector('[data-z="first"]').value = data.first_name || '';
        z.querySelector('[data-z="email"]').value = data.email || '';
        var role = z.querySelector('[data-z="role"]'); if (role) role.value = data.role || '';
        var frame = document.querySelector('iframe[name="zc-academy"]');
        var done = false; var finish = function () { if (!done) { done = true; go(); } };
        if (frame) frame.addEventListener('load', finish);
        setTimeout(finish, 4000);
        z.submit();
      }).catch(function (ex) {
        btn.disabled = false; btn.innerHTML = 'Register and start ' + acArrow;
        if (err) { err.textContent = ex.message; err.hidden = false; }
      });
    });
  });

  // Module page: show "welcome back" to a registered learner.
  var member = document.querySelector('[data-ac-member]');
  if (member) {
    var slug = (location.pathname.match(/^\/elearning\/([^/]+)\//) || [])[1];
    fetch('/api/academy/me', { credentials: 'same-origin', headers: { Accept: 'application/json' } }).then(function (r) { return r.ok ? r.json() : null; }).then(function (me) {
      if (!me || !me.loggedIn) { if (/[?&]register=1/.test(location.search)) { var f = document.getElementById('register'); if (f) f.scrollIntoView({ block: 'start' }); } return; }
      document.querySelector('[data-ac-guest]').hidden = true;
      member.hidden = false;
      member.querySelector('[data-ac-hello]').textContent = 'Welcome back, ' + me.firstName + '.';
      var cert = (me.certificates || []).filter(function (c) { return c.module === slug; })[0];
      if (cert) {
        member.querySelector('[data-ac-status]').textContent = 'You passed this module. Your certificate is ready.';
        var p = member.querySelector('[data-ac-cert]'); p.hidden = false;
        p.innerHTML = '<a class="text-link" href="/elearning/certificate/' + acEsc(cert.code) + '/">View your certificate</a>';
      }
      // 13 Nov 2026 (owner): email not confirmed yet: a reminder, and the link sent again on request.
      if (me.emailConfirmed === false) {
        var note = document.createElement('div'); note.className = 'ac-confirm';
        note.innerHTML = '<p><strong>Please confirm your email.</strong> It makes sure your certificate reaches you and keeps your account safe.</p><button type="button" class="btn btn-ghost" data-ac-confirm>Send the confirmation link again</button><p class="form-note" role="status" data-ac-confirm-msg></p>';
        member.insertBefore(note, member.querySelector('.ac-member-actions'));
        var cb = note.querySelector('[data-ac-confirm]'), msg = note.querySelector('[data-ac-confirm-msg]');
        cb.addEventListener('click', function () {
          cb.disabled = true;
          acPost('/api/academy/confirm', {}).then(function (res) {
            if (res.verified) { note.remove(); return; }
            msg.textContent = res.ok ? 'If we have not sent one in the last few minutes, a link is on its way. Check your junk folder too.' : (res.error || 'Could not send. Please try again.');
            if (!res.ok) cb.disabled = false;
          }).catch(function () { cb.disabled = false; msg.textContent = 'Could not send. Check your connection.'; });
        });
      }
    }).catch(function () {});
  }

  // Lesson contents: tick lessons already opened on this device.
  try {
    var nav = document.querySelector('.ac-nav');
    if (nav) {
      var seen = JSON.parse(localStorage.getItem('wl_seen') || '[]');
      if (seen.indexOf(location.pathname) < 0) { seen.push(location.pathname); localStorage.setItem('wl_seen', JSON.stringify(seen.slice(-200))); }
      nav.querySelectorAll('li').forEach(function (li) { var a = li.querySelector('a'); if (a && seen.indexOf(a.getAttribute('href')) >= 0 && !li.hasAttribute('aria-current')) li.classList.add('is-done'); });
    }
  } catch (e) {}

  // Final assessment: shuffle, submit for marking, show the result.
  document.querySelectorAll('[data-ac-assess]').forEach(function (form) {
    var qs = [].slice.call(form.querySelectorAll('[data-q]'));
    var total = qs.length, mod = form.getAttribute('data-module');
    var progress = form.querySelector('[data-progress]'), bar = form.querySelector('[data-bar]');
    var err = form.querySelector('[data-ac-error]'), result = document.querySelector('[data-ac-result]');
    var anchor = form.querySelector('.ac-submit');
    // A name the certificate cannot print (Arabic, Chinese and other scripts; Latin, Greek and Cyrillic print since 16 Nov 2026): the server asks for it,
    // shown above the submit button; the next submit sends it with the answers.
    var nameBox = null;
    function askName(res) {
      var typed = nameBox ? nameBox.querySelector('input').value : '';
      if (!nameBox) { nameBox = document.createElement('div'); nameBox.className = 'ac-panel'; nameBox.setAttribute('data-ac-namebox', ''); anchor.parentNode.insertBefore(nameBox, anchor); }
      nameBox.innerHTML = '<h3>Your name for the certificate</h3><p class="form-error">' + acEsc(res.error) + '</p><label>Name on your certificate<input data-ac-certname maxlength="160" autocomplete="name" value="' + acEsc(typed || (res.prefill ? res.prefill + ' ' : '')) + '"></label><p class="form-note">Then press Submit my answers again. Your answers are kept.</p>';
      nameBox.scrollIntoView({ behavior: 'smooth', block: 'center' });
      var input = nameBox.querySelector('input'); input.focus();
    }
    for (var i = qs.length - 1; i > 0; i--) { var j = Math.floor(Math.random() * (i + 1)); var t = qs[i]; qs[i] = qs[j]; qs[j] = t; }
    qs.forEach(function (q, n) { form.insertBefore(q, err); q.querySelector('[data-qn]').textContent = n + 1; });
    function count() {
      var n = qs.filter(function (q) { return q.querySelector('input:checked'); }).length;
      progress.textContent = n + ' of ' + total + ' answered'; bar.style.width = (100 * n / total) + '%';
      return n;
    }
    form.addEventListener('change', function (e) { var q = e.target.closest('[data-q]'); if (q) q.classList.remove('is-unanswered'); count(); });
    function reset() {
      form.reset(); form.classList.remove('is-marked');
      qs.forEach(function (q) { q.disabled = false; q.classList.remove('is-unanswered'); var f = q.querySelector('[data-feedback]'); f.hidden = true; f.className = 'ac-feedback'; f.innerHTML = ''; });
      result.hidden = true; result.innerHTML = ''; anchor.hidden = false; count();
      window.scrollTo({ top: form.getBoundingClientRect().top + window.scrollY - 120, behavior: 'smooth' });
    }
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      var answers = {}, missing = [];
      qs.forEach(function (q) { var c = q.querySelector('input:checked'); if (c) answers[q.getAttribute('data-q')] = c.value; else { missing.push(q); q.classList.add('is-unanswered'); } });
      if (missing.length) { err.textContent = 'Answer every question before you submit. ' + missing.length + ' to go.'; err.hidden = false; missing[0].scrollIntoView({ behavior: 'smooth', block: 'center' }); return; }
      err.hidden = true;
      var btn = form.querySelector('button[type="submit"]'); btn.disabled = true; btn.textContent = 'Marking…';
      var payload = { module: mod, answers: answers };
      if (nameBox) payload.cert_name = nameBox.querySelector('input').value;
      acPost('/api/academy/submit', payload).then(function (res) {
        btn.disabled = false; btn.innerHTML = 'Submit my answers ' + acArrow;
        if (res._status === 401) { location.href = '/elearning/' + mod + '/?register=1#register'; return; }
        if (res.needName) { askName(res); return; }
        if (nameBox) { nameBox.remove(); nameBox = null; }
        if (!res.ok) throw new Error(res.error || 'We could not mark your answers. Please try again.');
        form.classList.add('is-marked'); anchor.hidden = true;
        qs.forEach(function (q) {
          var r = res.results[q.getAttribute('data-q')]; if (!r) return;
          q.disabled = true;
          var f = q.querySelector('[data-feedback]'); f.hidden = false;
          f.className = 'ac-feedback ' + (r.correct ? 'ok' : 'no');
          f.innerHTML = '<p><strong>' + (r.correct ? 'Correct.' : 'Not this time.') + '</strong> ' + (r.why ? acEsc(r.why) : (r.review ? 'Review <a class="text-link" href="' + acEsc(r.review.path) + '">' + acEsc(r.review.title) + '</a>.' : '')) + '</p>';
        });
        var html = '<div class="test-score"><p class="eyebrow">' + (res.passed ? 'Passed' : 'Not passed yet') + '</p><p class="test-result">' + res.score + '%</p><p>' + res.right + ' of ' + res.total + ' correct. Pass mark ' + res.passMark + '%.</p>';
        if (res.passed) {
          html += '<p>' + (res.emailed ? 'Your certificate is on its way to ' + acEsc(res.email) + '. Check your junk folder if it has not arrived in a few minutes.' : 'Your certificate is ready below.') + '</p><div class="test-actions"><a class="btn btn-teal" href="/elearning/certificate/' + acEsc(res.code) + '/">View your certificate ' + acArrow + '</a><a class="btn" href="/elearning/certificate/' + acEsc(res.code) + '.pdf" download>Download PDF</a></div></div>';
          html += '<div class="ac-panel"><h3>Two minutes of feedback</h3><p>Help us improve this module. Your answers are anonymous in our reports.</p><form class="form" data-ac-feedback><input type="hidden" name="module" value="' + acEsc(mod) + '">' +
            ['useful|How useful was this module?', 'practice|Will it change how you scan?'].map(function (x) { var p = x.split('|'); return '<fieldset><legend style="font-weight:600;font-size:14px;margin-bottom:8px">' + p[1] + '</legend><div class="ac-rating">' + [1, 2, 3, 4, 5].map(function (n) { return '<label><input type="radio" name="' + p[0] + '" value="' + n + '" required> ' + n + '</label>'; }).join('') + '</div></fieldset>'; }).join('') +
            '<label>Anything to add? (optional)<textarea name="comment" maxlength="1000"></textarea></label><div><button class="btn" type="submit">Send feedback</button></div></form></div>';
        } else {
          var rv = {}; Object.keys(res.results).forEach(function (k) { var r = res.results[k]; if (!r.correct && r.review) rv[r.review.path] = r.review.title; });
          html += '<p>Each question shows whether you were right. Review these lessons, then try again. The explanations appear when you pass.</p><ul class="ac-review">' + Object.keys(rv).map(function (h) { return '<li><a class="text-link" href="' + acEsc(h) + '">' + acEsc(rv[h]) + '</a></li>'; }).join('') + '</ul><div class="test-actions" style="margin-top:20px"><button type="button" class="btn btn-teal" data-ac-retry>Try again</button></div></div>';
        }
        result.innerHTML = html; result.hidden = false;
        var retry = result.querySelector('[data-ac-retry]'); if (retry) retry.addEventListener('click', reset);
        var fb = result.querySelector('[data-ac-feedback]');
        if (fb) fb.addEventListener('submit', function (ev) {
          ev.preventDefault(); var d = {}; new FormData(fb).forEach(function (v, k) { d[k] = v; });
          acPost('/api/academy/feedback', d).then(function () { fb.outerHTML = '<p><strong>Thank you.</strong> Your feedback shapes the next module.</p>'; });
        });
        setTimeout(function () { result.scrollIntoView({ behavior: 'smooth', block: 'start' }); }, 200);
      }).catch(function (ex) { btn.disabled = false; btn.innerHTML = 'Submit my answers ' + acArrow; err.textContent = ex.message; err.hidden = false; });
    });
  });

  // Certificate page: print the reflection.
  document.querySelectorAll('[data-print]').forEach(function (b) { b.addEventListener('click', function () { window.print(); }); });

  // Learn menu: first tap opens the panel on touch screens, second tap follows the link.
  document.querySelectorAll('.nav-drop').forEach(function (drop) {
    var link = drop.querySelector('.nav-drop-link');
    link.addEventListener('click', function (e) {
      if (window.matchMedia('(hover: hover)').matches) return;
      if (!drop.classList.contains('open')) { e.preventDefault(); drop.classList.add('open'); link.setAttribute('aria-expanded', 'true'); }
    });
    drop.addEventListener('mouseenter', function () { link.setAttribute('aria-expanded', 'true'); });
    drop.addEventListener('mouseleave', function () { drop.classList.remove('open'); link.setAttribute('aria-expanded', 'false'); });
    document.addEventListener('click', function (e) { if (!drop.contains(e.target)) { drop.classList.remove('open'); link.setAttribute('aria-expanded', 'false'); } });
    drop.addEventListener('keydown', function (e) { if (e.key === 'Escape') { drop.classList.remove('open'); link.setAttribute('aria-expanded', 'false'); link.focus(); } });
  });

  // Pearls by topic: filter chips, search and a sticky bar which sits under the header.
  var bar = document.querySelector('[data-topic-bar]');
  if (bar) {
    var chips = bar.querySelectorAll('[data-topic]');
    var groups = document.querySelectorAll('[data-group]');
    var input = bar.querySelector('[data-topic-search]');
    var empty = document.querySelector('[data-topic-empty]');
    var topic = 'all';
    function apply() {
      var q = (input.value || '').trim().toLowerCase();
      var shown = 0;
      groups.forEach(function (g) {
        var n = 0;
        g.querySelectorAll('[data-search]').forEach(function (c) {
          var ok = !q || c.getAttribute('data-search').indexOf(q) > -1;
          c.hidden = !ok;
          if (ok) { n++; c.classList.add('in'); }
        });
        var vis = n > 0 && (topic === 'all' || g.getAttribute('data-group') === topic);
        g.hidden = !vis;
        var mods = g.querySelector('.topic-modules');
        if (mods) mods.hidden = !!q;
        if (vis) shown += n;
      });
      empty.hidden = shown > 0;
    }
    function setTopic(t, scroll) {
      if (!bar.querySelector('[data-topic="' + t + '"]')) t = 'all';
      topic = t;
      chips.forEach(function (c) {
        var on = c.getAttribute('data-topic') === t;
        c.classList.toggle('is-active', on);
        if (on) { c.setAttribute('aria-current', 'true'); c.scrollIntoView({ block: 'nearest', inline: 'nearest' }); } else c.removeAttribute('aria-current');
      });
      apply();
      if (history.replaceState) history.replaceState(null, '', t === 'all' ? location.pathname : '#topic-' + t);
      if (scroll) {
        var top = bar.getBoundingClientRect().top + window.scrollY - (parseInt(getComputedStyle(bar).top, 10) || 0);
        if (window.scrollY > top) window.scrollTo({ top: top, behavior: reduce ? 'auto' : 'smooth' });
      }
    }
    chips.forEach(function (c) {
      c.addEventListener('click', function (e) { e.preventDefault(); setTopic(c.getAttribute('data-topic'), true); });
    });
    input.addEventListener('input', apply);
    var reset = document.querySelector('[data-topic-reset]');
    if (reset) reset.addEventListener('click', function () { input.value = ''; setTopic('all', true); input.focus(); });
    function fromHash() { var h = location.hash.match(/^#topic-(.+)$/); if (h) setTopic(h[1], false); }
    fromHash();
    window.addEventListener('hashchange', fromHash);
    // Keep the bar clear of the fixed header while the header shows.
    function barTop() {
      var hidden = !header || header.classList.contains('hidden');
      doc.style.setProperty('--bar-top', hidden ? '0px' : header.offsetHeight + 'px');
    }
    window.addEventListener('scroll', barTop, { passive: true });
    window.addEventListener('resize', barTop);
    barTop();
  }

  // Year
  document.querySelectorAll('[data-year]').forEach(function (el) { el.textContent = new Date().getFullYear(); });
})();

// Language menu: close when tapping elsewhere or pressing Escape.
document.addEventListener('click', function (e) { document.querySelectorAll('.lang-menu[open]').forEach(function (d) { if (!d.contains(e.target)) d.removeAttribute('open'); }); });
document.addEventListener('keydown', function (e) { if (e.key === 'Escape') document.querySelectorAll('.lang-menu[open]').forEach(function (d) { d.removeAttribute('open'); }); });

// Guide source status (source monitoring, October 2026). The server says when every official source behind the guide
// was last checked successfully, and whether one changed and is awaiting review. Nothing is shown until it answers:
// the page never claims a check it cannot confirm, and the guide itself never waits for this.
(function () {
  var el = document.querySelector('[data-source-checked]');
  if (!el || !window.fetch) return;
  var slug = el.getAttribute('data-source-checked');
  var M = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  // UK dates from the server's YYYY-MM-DD, without passing through the device's time zone.
  var uk = function (d) { var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(d || ''); return m ? Number(m[3]) + ' ' + M[Number(m[2]) - 1] + ' ' + m[1] : ''; };
  fetch('/api/app/sources/guide/' + encodeURIComponent(slug), { headers: { Accept: 'application/json' } }).then(function (r) { return r.json(); }).then(function (res) {
    if (!res || !res.ok || !res.guide) return;
    var g = res.guide;
    if (g.sources.automatic) {
      // Every source checked at its latest attempt: one date for the guide. Otherwise the date covers only the sources
      // that were, the count says so, and each source that could not be checked is named with its own last success.
      el.textContent = g.checkedOn ? 'Source checked: ' + uk(g.checkedOn) + (g.noChangeLatest ? '. No changes detected during the latest check.' : '')
        : g.partial ? 'Source checked: ' + uk(g.partial.checkedOn) + ' for ' + g.partial.ok + ' of ' + g.partial.total + ' sources.' + (g.notYetChecked ? ' Not yet checked: ' + g.notYetChecked + '.' : '')
        : 'Official sources not yet checked automatically.';
      el.hidden = false;
      var bad = g.unavailable || [];
      if (bad.length) {
        var u = document.createElement('p');
        u.className = 'source-unavailable rise'; u.setAttribute('role', 'status');
        u.appendChild(document.createTextNode('Could not be checked at the latest attempt: '));
        bad.slice(0, 3).forEach(function (s, i) {
          if (i) u.appendChild(document.createTextNode('; '));
          var a = document.createElement('a'); a.href = s.url; a.rel = 'noopener'; a.target = '_blank'; a.textContent = s.name;
          u.appendChild(a);
          u.appendChild(document.createTextNode(s.lastCheckedOn ? ' (last checked ' + uk(s.lastCheckedOn) + ')' : ' (not yet checked successfully)'));
        });
        if (bad.length > 3) u.appendChild(document.createTextNode('; and ' + (bad.length - 3) + ' more'));
        u.appendChild(document.createTextNode('.'));
        el.parentNode.parentNode.insertBefore(u, el.parentNode.nextSibling);
      }
    }
    var box = document.querySelector('[data-source-notice="' + slug + '"]');
    if (box && g.pendingReview && g.pendingReview.length) {
      var p = g.pendingReview[0];
      box.innerHTML = '';
      var t = document.createElement('p');
      t.textContent = 'An official source for this guide changed on ' + uk(p.detectedOn) + '. This Wavelength summary is being reviewed. Until then, check the original guidance: ';
      var a = document.createElement('a'); a.href = p.url; a.rel = 'noopener'; a.target = '_blank'; a.textContent = p.source || 'official guidance';
      t.appendChild(a); box.appendChild(t); box.hidden = false;
    }
  }).catch(function () { /* no status: the guide reads as before */ });
})();

// Cookieless measurement (worker/metrics.js; privacy notice "Measuring how the website is used"). No cookies, no
// identifiers, no fingerprinting: each page view sends the page path, the referring site and any campaign tags in the
// address, which the server counts in aggregate. Off when the visitor switched it off on the privacy page (stored on
// this device only), or when the browser sends Global Privacy Control or Do Not Track. Failures are silent.
(function () {
  var off = false;
  try { off = localStorage.getItem('wl-measure') === 'off'; } catch (e) { /* storage blocked */ }
  if (navigator.globalPrivacyControl || navigator.doNotTrack === '1' || window.doNotTrack === '1') off = true;
  // The privacy page switch: [data-measure-toggle] shows and changes the choice on this device.
  document.querySelectorAll('[data-measure-toggle]').forEach(function (b) {
    var show = function () { var on = !off; b.setAttribute('aria-pressed', on ? 'true' : 'false'); b.textContent = on ? 'Turn off measurement on this device' : 'Turn measurement back on'; var s = document.querySelector('[data-measure-state]'); if (s) s.textContent = on ? 'Measurement is on for this device.' : 'Measurement is off for this device.'; };
    show();
    b.addEventListener('click', function () { off = !off; try { if (off) localStorage.setItem('wl-measure', 'off'); else localStorage.removeItem('wl-measure'); } catch (e) { /* storage blocked */ } show(); });
  });
  if (off || !navigator.sendBeacon || !window.JSON) return;
  var send = function (o) { try { navigator.sendBeacon('/api/m', new Blob([JSON.stringify(o)], { type: 'text/plain' })); } catch (e) { /* never break the page */ } };
  var q = new URLSearchParams(location.search), u = {};
  ['source', 'medium', 'campaign', 'content'].forEach(function (k) { var v = q.get('utm_' + k); if (v) u[k] = v.slice(0, 60); });
  // A campaign label (never anything about the visitor) stays with this browser tab, so an enquiry or booking made in
  // the same visit can be credited to the post or email that brought it.
  var camp = '';
  try { if (u.campaign) sessionStorage.setItem('wl-c', u.campaign.toLowerCase().replace(/[^a-z0-9_-]/g, '').slice(0, 60)); camp = sessionStorage.getItem('wl-c') || ''; } catch (e) { /* storage blocked */ }
  var ref = '';
  try { ref = document.referrer ? new URL(document.referrer).origin + '/' : ''; } catch (e) { ref = ''; }
  var nav = performance && performance.getEntriesByType ? performance.getEntriesByType('navigation')[0] : null;
  send({ t: 'pv', p: location.pathname, r: ref, u: u, reload: !!(nav && (nav.type === 'reload' || nav.type === 'back_forward')) });
  document.addEventListener('click', function (e) {
    var a = e.target.closest ? e.target.closest('a,button') : null;
    if (!a) return;
    if (a.getAttribute('data-m')) send({ t: 'ev', n: 'cta', l: a.getAttribute('data-m'), p: location.pathname });
    var href = a.getAttribute('href') || '';
    if (/^https:\/\/(book|buy)\.stripe\.com\//.test(href)) {
      send({ t: 'ev', n: 'book', p: location.pathname });
      if (camp && href.indexOf('client_reference_id=') < 0) a.setAttribute('href', href + (href.indexOf('?') < 0 ? '?' : '&') + 'client_reference_id=wl-' + camp);
    }
  }, true);
  document.addEventListener('wl:test-done', function (e) { send({ t: 'ev', n: 'quiz', l: e.detail && e.detail.full ? 'full' : '', p: location.pathname }); });
  var started = false;
  document.querySelectorAll('form[data-m-form]').forEach(function (f) {
    if (camp) { var h = f.querySelector('input[name="campaign"]'); if (h) h.value = camp; }
    f.addEventListener('focusin', function () { if (started) return; started = true; send({ t: 'ev', n: 'enquiry_start', l: f.getAttribute('data-m-form'), p: location.pathname }); });
  });
})();

// App films (October 2026): "Watch how it works" brings the film into view and starts it (the person's own click, so
// sound is allowed; nothing autoplays). With reduced motion it jumps instead of scrolling smoothly. If a film cannot
// load, its caption shows a download link.
document.querySelectorAll('[data-film-play]').forEach(function (b) {
  b.addEventListener('click', function (e) {
    var v = document.getElementById(b.getAttribute('data-film-play'));
    if (!v || typeof v.play !== 'function') return;
    e.preventDefault();
    var still = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    v.scrollIntoView({ behavior: still ? 'auto' : 'smooth', block: 'center' });
    try { v.focus({ preventScroll: true }); } catch (x) { /* older browsers */ }
    var p = v.play(); if (p && p.catch) p.catch(function () { /* the person can press play */ });
  });
});
document.querySelectorAll('figure.film video').forEach(function (v) {
  var fig = v.closest('figure');
  var fail = function () { if (fig) fig.classList.add('film-failed'); };
  v.addEventListener('error', fail);
  var s = v.querySelector('source'); if (s) s.addEventListener('error', fail);
});
