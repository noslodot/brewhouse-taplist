/* Staff app home page: three big buttons (Tap list, Events, Home video) and Setup.
   Setup is the only place the access key is entered. The key is stored only in this browser (localStorage),
   under the same name the managers read it from. The status line under each button comes from the public
   files (data.json, events.json, video.json), so it needs no key. */
(function () {
  var L = window.EventsLib, esc = L.esc;
  var CFG_KEY = 'taplist.cfg';
  var root = document.getElementById('root');
  var cfg = readCfg();
  var view = 'home';                       // 'home' | 'setup'
  var status = '', statusKind = 'warn';
  var typed = null;                        // what was typed in Setup, kept if the connection test fails
  var busy = false;
  var sub = { tap: '', evt: '', vid: '' }, evtBase = '';

  var HOME_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 11.5 12 4l9 7.5"/><path d="M5.5 10v10h4.5v-6h4v6h4.5V10"/></svg>';
  var GEAR = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/></svg>';
  var ICON = {
    tap: '<svg viewBox="0 0 120 120" fill="none" stroke="#f3e3bd" stroke-width="5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M30 40h46v58a8 8 0 0 1-8 8H38a8 8 0 0 1-8-8z"/><path d="M76 52h10a10 10 0 0 1 10 10v10a10 10 0 0 1-10 10H76"/><path d="M30 40c-3-14 10-20 18-14 6-10 22-8 24 6 3 2 4 5 4 8"/><path d="M44 58v32M56 58v32M68 58v32" stroke-width="4" opacity=".55"/></svg>',
    evt: '<svg viewBox="0 0 120 120" fill="none" stroke="#f3e3bd" stroke-width="5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="20" y="28" width="80" height="76" rx="10"/><path d="M20 52h80M42 18v18M78 18v18"/><rect x="34" y="66" width="14" height="12" rx="2" fill="#f3e3bd" stroke="none"/><rect x="53" y="66" width="14" height="12" rx="2" opacity=".5"/><rect x="72" y="66" width="14" height="12" rx="2" opacity=".5"/><rect x="34" y="84" width="14" height="12" rx="2" opacity=".5"/></svg>',
    vid: '<svg viewBox="0 0 120 120" fill="none" stroke="#f3e3bd" stroke-width="5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="36" y="20" width="48" height="82" rx="9"/><path d="M52 49v24l20-12z" fill="#f3e3bd"/><path d="M54 30h12" opacity=".5"/></svg>'
  };

  /* ---------- saved settings (this browser only) ---------- */
  function readCfg() {
    try { var c = JSON.parse(localStorage.getItem(CFG_KEY) || 'null'); return (c && c.owner && c.repo && c.token) ? c : null; }
    catch (e) { return null; }
  }
  function writeCfg(c) { try { localStorage.setItem(CFG_KEY, JSON.stringify(c)); } catch (e) {} }
  function clearCfg() { try { localStorage.removeItem(CFG_KEY); } catch (e) {} }
  function guessRepo() {
    var host = location.hostname, g = { owner: '', repo: '' };
    if (/\.github\.io$/.test(host)) {
      g.owner = host.split('.')[0];
      var seg = location.pathname.split('/').filter(Boolean);
      g.repo = (seg.length > 1 || (seg.length === 1 && !/\.html?$/.test(seg[0]))) ? seg[0] : host;
    }
    return g;
  }

  /* ---------- the status line under each button ---------- */
  function getJson(file) {
    return fetch(file + '?t=' + Date.now(), { cache: 'no-store' }).then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); });
  }
  function loadSubs() {
    getJson('data.json').then(function (d) {
      var n = (d && d.tap && d.tap.length) || 0;
      sub.tap = n + (n === 1 ? ' beer' : ' beers') + ' on tap'; paintSubs();
    }).catch(function () {});
    getJson('events.json').then(function (raw) {
      var now = L.pacificNow(), list = L.sortEvents(L.cleanData(raw).events.filter(function (e) { return L.validDate(e.date) && !L.isPast(e, now); }));
      if (!list.length) sub.evt = 'Nothing coming up';
      else { var p = L.dateParts(list[0].date); sub.evt = 'Next: ' + list[0].title + ', ' + p.dowLong + ' ' + p.mon3.charAt(0) + p.mon3.slice(1).toLowerCase() + ' ' + p.day; }
      evtBase = sub.evt; paintSubs();
      return getJson('facebook.json').then(function (d) {   // a Facebook post waiting for an answer is worth a mention here
        var w = d && d.weeks && window.FacebookLib && d.weeks[window.FacebookLib.weekInfo(new Date()).weekStart];
        if (w && w.status === 'draft') { sub.evt = evtBase + ' \u00b7 Facebook post waiting'; paintSubs(); }
      }).catch(function () {});
    }).catch(function () {});
    getJson('video.json').then(function (v) {
      if (v && v.file && L.validDate(v.filmed)) { var p = L.dateParts(v.filmed); sub.vid = 'Now showing: filmed ' + p.mon3.charAt(0) + p.mon3.slice(1).toLowerCase() + ' ' + p.day; }
      else sub.vid = 'No video on the home page';
      paintSubs();
    }).catch(function () {});
  }
  function paintSubs() {
    ['tap', 'evt', 'vid'].forEach(function (k) { var el = document.getElementById('sub-' + k); if (el) el.textContent = sub[k] || ' '; });
  }

  /* ---------- screens ---------- */
  function statusHTML() { return status ? '<div class="msg' + (statusKind === 'ok' ? ' ok' : '') + '" role="status">' + esc(status) + '</div>' : ''; }
  function big(cls, href, title, key) {
    return '<a class="big ' + cls + '" href="' + href + '">' + ICON[cls] + '<div class="t">' + title + '</div><div class="s" id="sub-' + key + '">' + esc(sub[key] || ' ') + '</div></a>';
  }
  function renderHome() {
    root.innerHTML = '<div class="home"><div class="brand"><img src="home-logo.png" alt="McMillin Farm Brewhouse"><span>Staff app</span></div>' +
      (cfg ? '' : '<div class="msg">This phone is not connected yet. Tap Setup.</div>') + statusHTML() +
      '<div class="bigs">' + big('tap', 'taplist.html', 'Taplist', 'tap') + big('evt', 'events-manage.html', 'Events', 'evt') + big('vid', 'video-manage.html', 'Home video', 'vid') + '</div>' +
      '<button class="setup" data-act="setup">' + GEAR + 'Setup</button></div>';
  }
  function renderSetup() {
    var g = guessRepo(), c = typed || cfg || {};
    root.innerHTML = '<div class="m"><div class="top hdr"><button class="hm" data-act="back" aria-label="Home">' + HOME_ICON + '</button><h1>Setup</h1><span></span></div>' + statusHTML() +
      '<div class="card"><p class="small" style="margin-top:0">This connects this phone to your GitHub project so the managers can save changes. The access key stays in this browser only. Tap Save and connect once on each phone.</p>' +
      '<label class="f" for="cfg-owner">GitHub username</label><input type="text" id="cfg-owner" autocapitalize="off" autocorrect="off" value="' + esc(c.owner || g.owner) + '">' +
      '<label class="f" for="cfg-repo">Repository name</label><input type="text" id="cfg-repo" autocapitalize="off" autocorrect="off" value="' + esc(c.repo || g.repo) + '">' +
      '<label class="f" for="cfg-token">Access key (starts with github_pat_)</label><input type="password" id="cfg-token" autocapitalize="off" autocorrect="off" value="' + esc(c.token || '') + '">' +
      '<p style="margin:14px 0 0;display:flex;gap:8px"><button class="btn pri" data-act="savecfg" style="flex:1"' + (busy ? ' disabled' : '') + '>' + (busy ? 'Connecting…' : 'Save and connect') + '</button>' +
      (cfg ? '<button class="btn warn" data-act="forget">Forget key</button>' : '') + '</p></div></div>';
  }
  function render() { if (view === 'setup') renderSetup(); else { renderHome(); } window.scrollTo(0, 0); }

  /* ---------- connection test ---------- */
  function explain(res) {
    if (res.status === 401) return 'GitHub rejected the access key. It may be mistyped or expired. Paste a new one.';
    if (res.status === 403) return 'GitHub refused this request. The access key may lack permission, or GitHub is limiting requests. Wait a few minutes and try again.';
    if (res.status === 404) return 'GitHub could not find the project. Check the username and repository name, and that the access key was given access to this repository.';
    return 'GitHub returned an error (' + res.status + ').';
  }
  function testKey(c) {
    var u = 'https://api.github.com/repos/' + encodeURIComponent(c.owner) + '/' + encodeURIComponent(c.repo) + '/contents/data.json';
    return fetch(u, { headers: { 'Authorization': 'Bearer ' + c.token, 'Accept': 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' }, cache: 'no-store' })
      .then(function (res) { if (!res.ok) throw new Error(explain(res)); });
  }

  /* ---------- taps ---------- */
  root.addEventListener('click', function (e) {
    var el = e.target.closest('[data-act]'); if (!el) return;
    var a = el.dataset.act;
    if (a === 'setup') { view = 'setup'; status = ''; typed = null; render(); return; }
    if (a === 'back') { view = 'home'; status = ''; typed = null; render(); return; }
    if (a === 'forget') { clearCfg(); cfg = null; typed = null; view = 'home'; status = 'Access key removed from this phone.'; statusKind = 'ok'; render(); return; }
    if (a === 'savecfg') {
      if (busy) return;
      var o = document.getElementById('cfg-owner').value.trim(), r = document.getElementById('cfg-repo').value.trim(), t = document.getElementById('cfg-token').value.trim();
      typed = { owner: o, repo: r, token: t };
      if (!o || !r || !t) { status = 'Fill in all three boxes.'; statusKind = 'warn'; render(); return; }
      busy = true; status = ''; render();
      testKey(typed).then(function () {
        cfg = typed; writeCfg(cfg); typed = null; busy = false; view = 'home';
        status = 'Connected. This phone can save changes.'; statusKind = 'ok'; render();
      }).catch(function (err) {
        var m = (err && err.message) || String(err);
        busy = false; status = /Failed to fetch|NetworkError|Load failed/i.test(m) ? 'Could not reach GitHub. Check your internet connection and try again.' : m; statusKind = 'warn'; render();
      });
    }
  });

  renderHome();
  loadSubs();
})();
