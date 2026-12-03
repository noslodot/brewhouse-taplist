/* Home page video manager. Uploads one portrait video into videos/ in your GitHub repository and points
   video.json at it; the Brewhouse website plays whatever video.json names, with the date filmed under it.
   It uses the same saved access key as the tap list and events managers (this browser only). */
(function () {
  var CFG_KEY = 'taplist.cfg';
  var JSON_FILE = 'video.json';
  var MAX_BYTES = 50 * 1024 * 1024;       // GitHub's upload limit is 100 MB; the base64 copy of the file is a third bigger
  var EXT = /\.(mp4|mov|m4v)$/i;
  var root = document.getElementById('root');
  var cfg = null, current = null, sha = '', loading = true, loadError = '';
  var picked = null, pickedDate = '', dateNote = '';
  var busy = false, progress = 0, status = '', statusKind = 'warn';

  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }

  /* ---------- saved settings ---------- */
  function readCfg() {
    try { var c = JSON.parse(localStorage.getItem(CFG_KEY) || 'null'); return (c && c.owner && c.repo && c.token) ? c : null; }
    catch (e) { return null; }
  }

  /* ---------- GitHub ---------- */
  function ghUrl(c, path) { return 'https://api.github.com/repos/' + encodeURIComponent(c.owner) + '/' + encodeURIComponent(c.repo) + '/contents/' + path; }
  function ghHeaders(c) { return { 'Authorization': 'Bearer ' + c.token, 'Accept': 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' }; }
  function explain(res) {
    if (res.status === 401) return 'GitHub rejected the access key. It may be mistyped or expired. Open the tap list manager, go to Setup and paste a new one.';
    if (res.status === 403) return 'GitHub refused this request. The access key may lack permission, or GitHub is limiting requests. Wait a few minutes and try again.';
    if (res.status === 404) return 'GitHub could not find the repository. Check the username and repository name in the tap list manager’s Setup.';
    if (res.status === 409 || res.status === 422) return 'Someone saved a change first. Reload this page, then try again.';
    if (res.status === 413) return 'GitHub says the video is too big. Choose a shorter one.';
    return 'GitHub returned an error (' + res.status + ').';
  }
  function netMsg(e) {
    var m = (e && e.message) || String(e);
    return /Failed to fetch|NetworkError|Load failed/i.test(m) ? 'Could not reach GitHub. Check your internet connection and try again.' : m;
  }
  function b64dec(b64) { var bin = atob(String(b64).replace(/\s/g, '')); var out = ''; for (var i = 0; i < bin.length; i++) out += bin.charAt(i); return out; }
  function b64encText(str) { return btoa(unescape(encodeURIComponent(str))); }
  function getJson(c) {
    return fetch(ghUrl(c, JSON_FILE), { headers: ghHeaders(c), cache: 'no-store' }).then(function (res) {
      if (res.status === 404) return { data: null, sha: '' };
      if (!res.ok) throw new Error(explain(res));
      return res.json().then(function (j) { var d = null; try { d = JSON.parse(b64dec(j.content)); } catch (e) {} return { data: d, sha: j.sha }; });
    });
  }
  function sendJson(c, path, method, body) {
    return fetch(ghUrl(c, path), { method: method, cache: 'no-store', headers: Object.assign({ 'Content-Type': 'application/json' }, ghHeaders(c)), body: JSON.stringify(body) })
      .then(function (res) { if (!res.ok) throw new Error(explain(res)); return res.json(); });
  }
  function putBig(c, path, body, onProgress) {      // XMLHttpRequest, so the phone can show how far the upload is
    return new Promise(function (resolve, reject) {
      var x = new XMLHttpRequest();
      x.open('PUT', ghUrl(c, path));
      var h = Object.assign({ 'Content-Type': 'application/json' }, ghHeaders(c));
      Object.keys(h).forEach(function (k) { x.setRequestHeader(k, h[k]); });
      x.upload.onprogress = function (e) { if (e.lengthComputable) onProgress(e.loaded / e.total); };
      x.onload = function () { if (x.status >= 200 && x.status < 300) resolve(); else reject(new Error(explain({ status: x.status }))); };
      x.onerror = function () { reject(new Error('Could not reach GitHub. Check your internet connection and try again.')); };
      x.send(JSON.stringify(body));
    });
  }
  function fileToBase64(file) {
    return new Promise(function (resolve, reject) {
      var r = new FileReader();
      r.onload = function () { var s = String(r.result); resolve(s.slice(s.indexOf(',') + 1)); };
      r.onerror = function () { reject(new Error('Could not read that video from your phone.')); };
      r.readAsDataURL(file);
    });
  }

  /* ---------- the date filmed ---------- */
  function pacificDate(ms) {
    var p = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date(ms)), o = {};
    for (var i = 0; i < p.length; i++) o[p[i].type] = p[i].value;
    return o.year + '-' + o.month + '-' + o.day;
  }
  function validDate(s) { return /^\d{4}-\d{2}-\d{2}$/.test(s) && new Date(s + 'T00:00:00Z').toISOString().slice(0, 10) === s; }
  function sane(ms) { return ms > Date.UTC(2007, 0, 1) && ms < Date.now() + 2 * 86400000; }
  function readBox(file, pos) {
    return file.slice(pos, pos + 16).arrayBuffer().then(function (buf) {
      if (buf.byteLength < 8) return null;
      var v = new DataView(buf), size = v.getUint32(0), type = String.fromCharCode(v.getUint8(4), v.getUint8(5), v.getUint8(6), v.getUint8(7)), head = 8;
      if (size === 1 && buf.byteLength >= 16) { size = v.getUint32(8) * 4294967296 + v.getUint32(12); head = 16; }
      else if (size === 0) size = file.size - pos;
      return { type: type, size: size, head: head };
    });
  }
  /* When it was filmed, as a plain date, read from the file's own header (the moov box); '' if it cannot be read.
     An iPhone writes the local time it was filmed as the text tag com.apple.quicktime.creationdate (for example
     2026-12-02T13:29:15-0800), near the end of the header. That is preferred: the header's creation time (mvhd)
     is when the file was last written or exported, which can be a day later. mvhd is the fallback. */
  function filmedFromHeader(buf) {
    var v = new DataView(buf), i, text = '';
    for (i = 0; i < buf.byteLength; i++) text += String.fromCharCode(v.getUint8(i));
    if (text.indexOf('com.apple.quicktime.creationdate') >= 0) {
      // the iPhone writes it with its UTC offset (-0800), unlike other times in the header, which end in Z
      var m = /(\d{4}-\d{2}-\d{2})T\d{2}:\d{2}:\d{2}[+-]\d{4}/.exec(text);
      if (m && validDate(m[1]) && sane(Date.parse(m[1] + 'T12:00:00Z'))) return m[1];
    }
    var h = text.indexOf('mvhd');
    if (h >= 0 && h + 20 <= buf.byteLength) {
      var ver = v.getUint8(h + 4), secs = ver === 1 ? v.getUint32(h + 12) * 4294967296 + v.getUint32(h + 16) : v.getUint32(h + 8);
      var ms = (secs - 2082844800) * 1000;
      if (sane(ms)) return pacificDate(ms);
    }
    return '';
  }
  function filmedFromFile(file) {
    function top(pos, n) {
      if (n > 40 || pos >= file.size) return Promise.resolve('');
      return readBox(file, pos).then(function (b) {
        if (!b || b.size < 8) return '';
        if (b.type !== 'moov') return top(pos + b.size, n + 1);
        return file.slice(pos + b.head, pos + Math.min(b.size, 4 * 1024 * 1024)).arrayBuffer().then(filmedFromHeader);
      });
    }
    return top(0, 0).catch(function () { return ''; });
  }

  /* ---------- screens ---------- */
  function longDate(d) { return new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', month: 'long', day: 'numeric', year: 'numeric' }).format(new Date(d + 'T00:00:00Z')); }
  function mb(n) { return (n / 1048576).toFixed(1) + ' MB'; }
  function statusHTML() { return status ? '<div class="msg ' + (statusKind === 'ok' ? 'ok' : '') + '" role="status">' + esc(status) + '</div>' : ''; }
  function mediaUrl(file) { return new URL(file, location.href.replace(/[^/]*$/, '')).href; }

  function render() {
    if (loading) { root.innerHTML = '<div class="m"><h1>Home page video</h1><p class="help">Loading…</p></div>'; return; }
    if (!cfg) {
      root.innerHTML = '<div class="m"><h1>Home page video</h1><div class="msg">This browser does not have the access key yet.</div><p class="help">Open the tap list manager, go to Setup, save the key, then come back here.</p><p class="links"><a class="btn pri" href="manage.html">Tap list manager</a></p></div>';
      return;
    }
    if (loadError) {
      root.innerHTML = '<div class="m"><h1>Home page video</h1><div class="msg">' + esc(loadError) + '</div><p class="links"><button class="btn pri" data-act="retry">Try again</button><a class="btn" href="manage.html">Tap list manager</a></p></div>';
      return;
    }
    var now = current && current.file && validDate(current.filmed)
      ? '<div class="card"><video class="pv" controls playsinline preload="metadata" src="' + esc(mediaUrl(current.file)) + '#t=0.001"></video>' +
        '<p class="small" style="text-align:center;margin:8px 0 0">Filmed ' + esc(longDate(current.filmed)) + '</p>' +
        '<p style="text-align:center;margin:10px 0 0"><button class="btn warn" data-act="remove"' + (busy ? ' disabled' : '') + '>Remove from the home page</button></p></div>'
      : '<div class="card"><p class="help" style="margin:0">No video is on the home page right now.</p></div>';
    var form = '<div class="card"><label class="f" for="vfile">Choose a video (hold the phone upright)</label>' +
      '<input id="vfile" class="in" type="file" accept="video/mp4,video/quicktime,video/*"' + (busy ? ' disabled' : '') + '>' +
      (picked ? '<p class="small" style="margin:8px 0 0">' + esc(picked.name) + ' · ' + mb(picked.size) + '</p>' : '') +
      '<label class="f" for="vdate">Date filmed</label><input id="vdate" class="in" type="date" value="' + esc(pickedDate) + '"' + (busy ? ' disabled' : '') + '>' +
      (dateNote ? '<p class="small" style="margin:6px 0 0">' + esc(dateNote) + '</p>' : '') +
      '<p class="help" style="margin-top:10px">The home page shows the newest video only, so this one replaces the old one. Up to 50 MB, about 30 to 45 seconds. It can take 5 to 10 minutes to show on the website.</p>' +
      (busy ? '<div class="prog"><i style="width:' + Math.round(progress * 100) + '%"></i></div>' : '') +
      '<p style="margin:12px 0 0"><button class="btn pri" data-act="publish"' + (busy || !picked ? ' disabled' : '') + '>' + (busy ? 'Uploading…' : 'Publish video') + '</button></p></div>';
    root.innerHTML = '<div class="m"><div class="top"><h1>Home page video</h1></div>' +
      '<p class="links"><a class="btn" href="events-manage.html">Events</a><a class="btn" href="manage.html">Tap list</a></p>' + statusHTML() +
      '<h2>On the home page now</h2>' + now + '<h2>Add a new video</h2>' + form + '</div>';
  }

  function setStatus(m, kind) { status = m; statusKind = kind || 'warn'; }

  function pull() {
    loading = true; loadError = ''; render();
    getJson(cfg).then(function (r) { current = r.data; sha = r.sha; loading = false; render(); })
      .catch(function (e) { loading = false; loadError = netMsg(e); render(); });
  }

  function onPick(file) {
    picked = null; pickedDate = ''; dateNote = ''; setStatus('');
    if (!file) { render(); return; }
    if (!EXT.test(file.name) && !/^video\/(mp4|quicktime|x-m4v)$/.test(file.type)) { setStatus('That file is not an iPhone or MP4 video. Choose a video from your photos.'); render(); return; }
    if (file.size > MAX_BYTES) { setStatus('That video is ' + mb(file.size) + '. The limit is 50 MB, so choose a shorter one (30 to 45 seconds).'); render(); return; }
    picked = file;
    filmedFromFile(file).then(function (d) {
      if (d) { pickedDate = d; dateNote = 'Read from the video. Change it if it is wrong.'; }
      else if (file.lastModified && sane(file.lastModified)) { pickedDate = pacificDate(file.lastModified); dateNote = 'The video did not say when it was filmed, so this is the date on the file. Please check it.'; }
      else { pickedDate = pacificDate(Date.now()); dateNote = 'Please set the date it was filmed.'; }
      render();
    });
  }

  function publish() {
    var d = (document.getElementById('vdate') || {}).value || pickedDate;
    if (!picked) return;
    if (!validDate(d)) { setStatus('Choose the date it was filmed.'); render(); return; }
    pickedDate = d;
    var ext = (picked.name.match(EXT) || ['', '.mp4'])[0].toLowerCase(), oldFile = current && current.file;
    var path = 'videos/' + d + '-' + Math.random().toString(36).slice(2, 7) + ext;
    busy = true; progress = 0; setStatus('Uploading the video. Keep this page open.', 'ok'); render();
    fileToBase64(picked).then(function (b64) {
      return putBig(cfg, path, { message: 'Home page video: ' + d, content: b64 }, function (f) { progress = f; render(); });
    }).then(function () {
      var body = { message: 'Home page video points at ' + path, content: b64encText(JSON.stringify({ file: path, filmed: d, uploaded: new Date().toISOString() }, null, 2) + '\n') };
      if (sha) body.sha = sha;
      return sendJson(cfg, JSON_FILE, 'PUT', body).then(function (r) { sha = (r && r.content && r.content.sha) || sha; current = { file: path, filmed: d }; });
    }).then(function () {
      if (!oldFile || oldFile === path) return;
      return fetch(ghUrl(cfg, oldFile), { headers: ghHeaders(cfg), cache: 'no-store' }).then(function (res) { return res.ok ? res.json() : null; }).then(function (j) {
        if (j && j.sha) return sendJson(cfg, oldFile, 'DELETE', { message: 'Remove the previous home page video', sha: j.sha });
      }).catch(function () {});   // the new video is live; a leftover old file does no harm
    }).then(function () {
      busy = false; picked = null; pickedDate = ''; dateNote = '';
      setStatus('Done. The new video is saved. It can take 5 to 10 minutes to show on the website.', 'ok'); render();
    }).catch(function (e) { busy = false; setStatus('Not saved. ' + netMsg(e)); render(); });
  }

  function remove() {
    if (!current || !current.file || busy) return;
    if (!window.confirm('Take the video off the home page?')) return;
    busy = true; setStatus('Removing…', 'ok'); render();
    var oldFile = current.file;
    sendJson(cfg, JSON_FILE, 'DELETE', { message: 'Remove the home page video', sha: sha }).then(function () {
      current = null; sha = '';
      return fetch(ghUrl(cfg, oldFile), { headers: ghHeaders(cfg), cache: 'no-store' }).then(function (res) { return res.ok ? res.json() : null; }).then(function (j) {
        if (j && j.sha) return sendJson(cfg, oldFile, 'DELETE', { message: 'Remove the previous home page video', sha: j.sha });
      }).catch(function () {});
    }).then(function () { busy = false; setStatus('Removed. It can take 5 to 10 minutes to leave the website.', 'ok'); render(); })
      .catch(function (e) { busy = false; setStatus('Not removed. ' + netMsg(e)); render(); });
  }

  document.addEventListener('change', function (e) { if (e.target && e.target.id === 'vfile') onPick(e.target.files && e.target.files[0]); if (e.target && e.target.id === 'vdate') pickedDate = e.target.value; });
  document.addEventListener('click', function (e) {
    var b = e.target.closest ? e.target.closest('[data-act]') : null; if (!b) return;
    var a = b.getAttribute('data-act');
    if (a === 'publish') publish(); else if (a === 'remove') remove(); else if (a === 'retry') pull();
  });

  cfg = readCfg();
  if (!cfg) { loading = false; render(); } else pull();
})();
