/* Facebook post screen (Events > Facebook post). Every Monday at 8 AM Pacific a draft of "this week at McMillin Farm" is written into
   facebook.json by a GitHub job. This screen shows it: edit the text, Post, Skip, or read the calendar again.
   NOTHING goes to Facebook until Post is pressed and confirmed. It uses the access key saved on the Home page, under Setup.
   How Post works with no server: it saves the text, then commits facebook-request.json, which starts a GitHub job that posts to the
   Facebook Page with a secret kept in GitHub (the phone never sees the Facebook key). */
(function () {
  var L = window.EventsLib, F = window.FacebookLib, esc = L.esc;
  var CFG_KEY = 'taplist.cfg';
  var FILE = 'facebook.json', REQ = 'facebook-request.json';
  var POLL_MS = 6000, POLL_MAX_MS = 4 * 60 * 1000;

  var root = document.getElementById('root');
  var cfg = readCfg();
  var data = null;           // facebook.json
  var sha = '';              // GitHub's version id of facebook.json ('' = the file does not exist yet)
  var text = '';             // what is in the box
  var weekStart = '';        // the Pacific Monday this screen is about
  var loading = false, loadError = '', busy = false, sending = false;
  var status = '', statusKind = 'warn';
  var timer = null;

  function readCfg() {
    try { var c = JSON.parse(localStorage.getItem(CFG_KEY) || 'null'); return (c && c.owner && c.repo && c.token) ? c : null; }
    catch (e) { return null; }
  }

  /* ---------- GitHub ---------- */
  function b64enc(str) {
    var bytes = new TextEncoder().encode(str), bin = '';
    for (var i = 0; i < bytes.length; i += 8192) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 8192));
    return btoa(bin);
  }
  function b64dec(b64) {
    var bin = atob(String(b64).replace(/\s/g, '')), bytes = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new TextDecoder().decode(bytes);
  }
  function ghUrl(path) { return 'https://api.github.com/repos/' + encodeURIComponent(cfg.owner) + '/' + encodeURIComponent(cfg.repo) + '/contents/' + path; }
  function ghHeaders() { return { 'Authorization': 'Bearer ' + cfg.token, 'Accept': 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' }; }
  function explain(res) {
    if (res.status === 401) return 'GitHub rejected the access key. It may be mistyped or expired. Go Home, tap Setup and paste a new one.';
    if (res.status === 403) return 'GitHub refused this request. The access key may lack permission, or GitHub is limiting requests. Wait a few minutes and try again.';
    if (res.status === 404) return 'GitHub could not find the project. Go Home, tap Setup and check the username and repository name.';
    if (res.status === 409 || res.status === 422) return 'Someone saved a change first. Reload this page to get the latest, then redo your change.';
    return 'GitHub returned an error (' + res.status + ').';
  }
  function netMsg(e) {
    var m = (e && e.message) || String(e);
    return /Failed to fetch|NetworkError|Load failed/i.test(m) ? 'Could not reach GitHub. Check your internet connection and try again.' : m;
  }
  /* A file that does not exist yet is not an error: {missing:true}. */
  function getFile(path) {
    return fetch(ghUrl(path), { headers: ghHeaders(), cache: 'no-store' }).then(function (res) {
      if (res.status === 404) return { missing: true };
      if (!res.ok) throw new Error(explain(res));
      return res.json();
    }).then(function (j) {
      if (j.missing) return j;
      if (!j.content) throw new Error('That file is empty or too large.');
      return { json: JSON.parse(b64dec(j.content)), sha: j.sha };
    });
  }
  function putFile(path, obj, fileSha, message) {
    var body = { message: message, content: b64enc(JSON.stringify(obj, null, 1) + '\n') };
    if (fileSha) body.sha = fileSha;
    return fetch(ghUrl(path), { method: 'PUT', cache: 'no-store', headers: Object.assign({ 'Content-Type': 'application/json' }, ghHeaders()), body: JSON.stringify(body) })
      .then(function (res) { if (!res.ok) throw new Error(explain(res)); return res.json(); })
      .then(function (j) { return j.content && j.content.sha; });
  }
  function getPublic(file) {
    return fetch(file + '?t=' + Date.now(), { cache: 'no-store' }).then(function (r) { if (!r.ok) throw new Error('Could not read ' + file + ' (' + r.status + ').'); return r.json(); });
  }

  /* ---------- the data ---------- */
  function normalize(d) {
    d = (d && typeof d === 'object') ? d : {};
    if (!d.settings || typeof d.settings !== 'object') d.settings = { link: '' };
    if (!d.weeks || typeof d.weeks !== 'object') d.weeks = {};
    return d;
  }
  function cur() { return data && data.weeks[weekStart] || null; }
  function savedText() { var c = cur(); return c ? String(c.message || '') : ''; }
  function isDirty() { var c = cur(); return !!c && c.status === 'draft' && text !== savedText(); }
  function setCur(patch) {
    var c = cur() || { status: 'draft', message: '', eventCount: 0, fbPostId: null, lastError: null, createdAt: new Date().toISOString(), postedAt: null };
    data.weeks[weekStart] = Object.assign(c, patch);
  }
  function saveData(msg) {
    data.updated = new Date().toISOString();
    return putFile(FILE, data, sha, msg).then(function (s) { sha = s; });
  }

  function pull(keepText) {
    loading = true; loadError = ''; render();
    return getFile(FILE).then(function (r) {
      data = normalize(r.missing ? null : r.json); sha = r.missing ? '' : r.sha; weekStart = F.weekInfo(new Date()).weekStart;
      if (!keepText || !cur()) text = savedText();
      loading = false; render();
    }).catch(function (e) { loading = false; loadError = netMsg(e); render(); });
  }

  /* ---------- screens ---------- */
  var BACK = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg>';
  function hdrHTML() { return '<div class="top hdr"><a class="hm" href="events-manage.html" aria-label="Back to Events">' + BACK + '</a><h1>Facebook post</h1><span></span></div>'; }
  function statusHTML() { return status ? '<div class="msg' + (statusKind === 'ok' ? ' ok' : '') + '" role="status">' + esc(status) + '</div>' : ''; }
  var STATUS = { draft: 'Waiting for you', posting: 'Posting…', posted: 'Posted', skipped: 'Skipped' };

  function buttonsHTML() {
    var c = cur(); if (!c) return '';
    var h = '';
    if (c.status === 'draft') {
      h += isDirty()
        ? '<button class="btn pri" data-act="save"' + (busy ? ' disabled' : '') + '>' + (busy ? 'Saving…' : 'Save changes') + '</button>'
        : '<button class="btn pri" data-act="post"' + (busy || sending || !text.trim() ? ' disabled' : '') + '>' + (sending ? 'Sending…' : 'Post to Facebook') + '</button>';
      h += '<button class="btn" data-act="copy">Copy text</button><button class="btn" data-act="rebuild"' + (busy ? ' disabled' : '') + '>Read the calendar again</button>' +
        '<button class="btn" data-act="skip"' + (busy ? ' disabled' : '') + '>Skip this week</button>';
    } else if (c.status === 'posted') h += '<button class="btn" data-act="copy">Copy text</button>';
    else if (c.status === 'skipped') h += '<button class="btn" data-act="rebuild"' + (busy ? ' disabled' : '') + '>Read the calendar again</button>';
    return h;
  }
  function weekCardHTML() {
    var c = cur(), label = esc(F.weekLabel(weekStart));
    if (!c) {
      return '<div class="card"><b>This week</b><p class="help">No draft yet. It appears by itself on Monday at 8 AM. You can also make it now from the calendar.</p>' +
        '<button class="btn pri" data-act="rebuild"' + (busy ? ' disabled' : '') + '>Make this week’s draft now</button></div>';
    }
    var h = '<div class="card"><div class="r"><div class="grow"><b>Week of ' + label + '</b></div><span class="pill ' + esc(c.status) + '">' + esc(STATUS[c.status] || c.status) + '</span></div>';
    if (c.status === 'skipped') h += '<p class="help">' + (c.eventCount ? 'You skipped this week.' : 'Nothing on the events calendar this week, so there is nothing to post. If an event is added, read the calendar again.') + '</p>';
    if (c.status === 'posted') h += '<p class="help" style="color:var(--ok)">Posted' + (c.postedAt ? ' ' + esc(new Date(c.postedAt).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'America/Los_Angeles' })) : '') + '.' +
      (c.fbPostId ? ' <a href="https://www.facebook.com/' + encodeURIComponent(c.fbPostId) + '" target="_blank" rel="noopener">Open the post</a>' : '') + '</p>';
    if (c.status === 'posting') h += '<p class="help">The post is being sent. This takes about a minute. If it does not finish, look at the Facebook Page before trying again.</p>';
    if (c.lastError && c.status === 'draft') h += '<div class="err" role="alert">Facebook did not take the last try: ' + esc(c.lastError) + '</div>';
    if (!(c.status === 'skipped' && !c.eventCount)) {
      h += '<textarea class="in fbtext" id="fb-text" aria-label="The Facebook post"' + (c.status === 'draft' ? '' : ' readonly') + '>' + esc(text) + '</textarea>';
      if (c.status === 'draft') h += '<div class="count" id="fb-count">' + text.length + ' characters</div>';
    }
    h += '<div class="acts" id="fb-acts">' + buttonsHTML() + '</div>';
    if (c.status === 'draft' && isDirty()) h += '<p class="help" id="fb-note">Save your changes, then read the text once more before you post.</p>';
    return h + '</div>';
  }
  function historyHTML() {
    var keys = Object.keys(data.weeks).filter(function (k) { return k !== weekStart; }).sort().reverse().slice(0, 12);
    if (!keys.length) return '';
    return '<h2>Earlier weeks</h2><div class="card">' + keys.map(function (k) {
      var w = data.weeks[k]; return '<div class="hist"><span>' + esc(F.weekLabel(k)) + ' <span class="small">· ' + (w.eventCount || 0) + ' event' + (w.eventCount === 1 ? '' : 's') + '</span></span><span class="pill ' + esc(w.status) + '">' + esc(STATUS[w.status] || w.status) + '</span></div>';
    }).join('') + '</div>';
  }
  function render() {
    if (!cfg) { root.innerHTML = '<div class="m">' + hdrHTML() + '<div class="msg">This phone is not connected yet. Go Home and tap Setup.</div><p><a class="btn pri" href="manage.html">Go Home</a></p></div>'; return; }
    if (loading) { root.innerHTML = '<div class="m"><p class="small">Loading…</p></div>'; return; }
    if (loadError) { root.innerHTML = '<div class="m">' + hdrHTML() + '<div class="msg">' + esc(loadError) + '</div><p><button class="btn pri" data-act="retry">Try again</button></p></div>'; return; }
    root.innerHTML = '<div class="m">' + hdrHTML() +
      '<p class="help">Every Monday at 8 AM this fills in by itself from the events calendar. Nothing goes to Facebook until you press Post.</p>' +
      statusHTML() + weekCardHTML() + historyHTML() + '</div>';
    grow();
  }
  function grow() { var b = document.getElementById('fb-text'); if (b) { b.style.height = 'auto'; b.style.height = (b.scrollHeight + 4) + 'px'; } }
  function repaintButtons() {
    var a = document.getElementById('fb-acts'); if (a) a.innerHTML = buttonsHTML();
    var n = document.getElementById('fb-note'), d = isDirty();
    if (n && !d) n.remove();
    if (!n && d && a) { var p = document.createElement('p'); p.className = 'help'; p.id = 'fb-note'; p.textContent = 'Save your changes, then read the text once more before you post.'; a.parentNode.appendChild(p); }
  }
  function say(msg, kind) { status = msg; statusKind = kind || 'warn'; render(); window.scrollTo(0, 0); }

  /* ---------- actions ---------- */
  function guard(fn, okMsg) {
    busy = true; status = ''; render();
    return fn().then(function () { busy = false; if (okMsg) { status = okMsg; statusKind = 'ok'; } render(); })
      .catch(function (e) { busy = false; status = netMsg(e); statusKind = 'warn'; render(); });
  }
  function doSave() { return guard(function () { setCur({ message: text, lastError: null }); return saveData('Facebook post: edited'); }, 'Saved.'); }
  function doSkip() { return guard(function () { setCur({ status: 'skipped' }); return saveData('Facebook post: skipped'); }, 'Skipped this week.'); }
  function doRebuild() {
    if (cur() && text !== savedText() && !window.confirm('Your changes to the text will be thrown away and the post written again from the calendar. Go on?')) return;
    return guard(function () {
      return getPublic('events.json').then(function (raw) {
        var made = F.makeWeek(raw, new Date(), data.settings.link || F.DEFAULT_LINK);
        weekStart = made.weekStart;
        setCur({ status: made.eventCount ? 'draft' : 'skipped', message: made.message, eventCount: made.eventCount, lastError: null, createdAt: new Date().toISOString() });
        text = made.message;
        return saveData('Facebook post: read the calendar again');
      });
    }, 'Read the calendar again.');
  }
  function doPost() {
    if (isDirty() || !text.trim()) return;
    if (!window.confirm('Post to the Facebook Page now?\n\nThis goes public right away, exactly as written, and cannot be taken back from here.')) return;
    sending = true; busy = true; status = 'Sending to Facebook. This takes about a minute…'; statusKind = 'ok'; render();
    var before = (cur() && cur().lastError) || '';
    saveData('Facebook post: approved').then(function () { return getFile(REQ); }).then(function (r) {
      return putFile(REQ, { weekStart: weekStart, at: new Date().toISOString() }, r.missing ? '' : r.sha, 'Facebook post: send');
    }).then(function () { busy = false; poll(before, Date.now()); })
      .catch(function (e) { sending = false; busy = false; say(netMsg(e)); });
  }
  /* The GitHub job runs about a minute behind the tap. Look every few seconds until it says posted, or gives a reason. */
  function poll(beforeError, started) {
    clearTimeout(timer);
    timer = setTimeout(function () {
      getFile(FILE).then(function (r) {
        if (r.missing) throw new Error('facebook.json is missing.');
        data = normalize(r.json); sha = r.sha;
        var c = cur();
        if (c && c.status === 'posted') { sending = false; status = 'Posted to Facebook.'; statusKind = 'ok'; text = savedText(); render(); return; }
        if (c && c.status === 'draft' && c.lastError && c.lastError !== beforeError) { sending = false; text = savedText(); status = ''; render(); return; }
        if (Date.now() - started > POLL_MAX_MS) { sending = false; text = savedText(); say('Still working, or the job did not run. Check back in a few minutes; the status above changes by itself when Facebook answers.'); return; }
        poll(beforeError, started);
      }).catch(function () { if (Date.now() - started > POLL_MAX_MS) { sending = false; render(); } else poll(beforeError, started); });
    }, POLL_MS);
  }
  function doCopy() {
    var done = function () { say('Copied.', 'ok'); };
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(done, function () { say('Could not copy. Select the text and copy it by hand.'); });
    else say('Could not copy. Select the text and copy it by hand.');
  }

  root.addEventListener('input', function (e) {
    if (e.target.id !== 'fb-text') return;
    text = e.target.value; grow();
    var c = document.getElementById('fb-count'); if (c) c.textContent = text.length + ' characters';
    repaintButtons();
  });
  root.addEventListener('click', function (e) {
    var el = e.target.closest('[data-act]'); if (!el) return;
    var a = el.dataset.act;
    if (a === 'retry') pull();
    else if (a === 'save') doSave();
    else if (a === 'skip') { if (window.confirm('Skip this week? Nothing will be posted for it.')) doSkip(); }
    else if (a === 'rebuild') doRebuild();
    else if (a === 'post') doPost();
    else if (a === 'copy') doCopy();
  });

  if (cfg) pull(); else render();
})();
