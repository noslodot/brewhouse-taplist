// The weekly Facebook post, run by .github/workflows/facebook-weekly.yml (and by the tests).
//   node facebook-weekly.mjs draft [dir]   Monday 8 AM Pacific on: write this week's draft into facebook.json (if there is none yet).
//   node facebook-weekly.mjs claim [dir]   Someone pressed Post on the phone: flip that week from "draft" to "posting" (one winner only).
//   node facebook-weekly.mjs send  [dir]   Post the saved text to the Facebook Page, then record posted (or the reason it failed).
//   node facebook-weekly.mjs notify [dir]  Email this week's draft to whoever approves it (once per week), if the email settings exist.
// facebook.json is the only state: { settings: { link }, weeks: { "2026-12-14": { status, message, eventCount, fbPostId, lastError, createdAt, postedAt } } }
// status: draft (waiting for a person) | posting | posted | skipped. NOTHING is posted unless a person pressed Post (facebook-request.json).
// Env: FACEBOOK_PAGE_ID, FACEBOOK_PAGE_TOKEN (GitHub secrets; never printed), FACEBOOK_GRAPH_VERSION.
// Email (all three, or no email is sent): GMAIL_APP_PASSWORD (secret), FACEBOOK_MAIL_FROM (variable: the Gmail address that sends; it is also the login)
// and FACEBOOK_DRAFT_TO (variable: who approves; a comma-separated list is fine). Sent through smtp.gmail.com with an app password.
// The addresses live only in GitHub's settings, never in this public repo. For tests: FB_NOW (ISO time), FB_GRAPH_BASE, FB_APP_URL, FB_SMTP_HOST, FB_SMTP_PORT, FB_SMTP_PLAIN=1.
import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import { createRequire } from 'node:module';
import { sendMail, validAddress } from './smtp.mjs';

const [mode, dirArg] = process.argv.slice(2);
const dir = path.resolve(dirArg || '.');
const here = (f) => path.join(dir, f);
const MAX = 5000;

// The phone pages and this job share one set of libraries, so the post reads the same everywhere.
globalThis.window = globalThis;
vm.runInThisContext(fs.readFileSync(here('events-lib.js'), 'utf8'), { filename: 'events-lib.js' });
const FB = createRequire(import.meta.url)(here('facebook-lib.js'));

const now = process.env.FB_NOW ? new Date(process.env.FB_NOW) : new Date();
const readJson = (f, fallback) => { try { return JSON.parse(fs.readFileSync(here(f), 'utf8')); } catch { return fallback; } };
function load() {
  const d = readJson('facebook.json', null);
  const out = d && typeof d === 'object' ? d : {};
  if (!out.settings || typeof out.settings !== 'object') out.settings = { link: '' };
  if (!out.weeks || typeof out.weeks !== 'object') out.weeks = {};
  return out;
}
const save = (d) => { d.updated = now.toISOString(); fs.writeFileSync(here('facebook.json'), JSON.stringify(d, null, 1) + '\n'); };
const output = (k, v) => { if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, `${k}=${v}\n`); console.log(`${k}=${v}`); };

if (mode === 'draft') {
  const d = load();
  const w = FB.weekInfo(now);
  if (!FB.draftDue(now)) { console.log(`Monday before 8:00 AM Pacific (${w.time}): no draft yet.`); process.exit(0); }
  if (d.weeks[w.weekStart]) { console.log(`Week of ${w.weekStart} already has a draft or a record (${d.weeks[w.weekStart].status}). Nothing to do.`); process.exit(0); }
  const made = FB.makeWeek(readJson('events.json', { events: [] }), now, d.settings.link || FB.DEFAULT_LINK);
  d.weeks[w.weekStart] = { status: made.eventCount ? 'draft' : 'skipped', message: made.message, eventCount: made.eventCount, fbPostId: null, lastError: null, createdAt: now.toISOString(), postedAt: null };
  save(d);
  console.log(`Week of ${w.weekStart}: ${made.eventCount ? `draft written (${made.eventCount} events)` : 'nothing on the calendar, recorded as skipped'}.`);
} else if (mode === 'claim') {
  const req = readJson('facebook-request.json', null);
  const d = load();
  const wk = req && typeof req.weekStart === 'string' ? d.weeks[req.weekStart] : null;
  if (!wk) { console.log('No such week in facebook.json. Nothing posted.'); output('go', 'false'); process.exit(0); }
  if (wk.status !== 'draft') { console.log(`Week ${req.weekStart} is "${wk.status}", not a draft. Nothing posted.`); output('go', 'false'); process.exit(0); }
  const text = String(wk.message || '').trim();
  if (!text || text.length > MAX) {
    wk.lastError = text ? `The post is too long (${text.length} characters; the limit here is ${MAX}).` : 'There is nothing to post.';
    save(d); console.log(wk.lastError); output('go', 'false'); process.exit(0);
  }
  wk.status = 'posting'; wk.lastError = null;
  save(d);
  output('go', 'true'); output('week', req.weekStart);
} else if (mode === 'send') {
  const req = readJson('facebook-request.json', null);
  const d = load();
  const wk = req && d.weeks[req.weekStart];
  if (!wk || wk.status !== 'posting') { console.log('Nothing claimed. Not posting.'); process.exit(0); }
  const pageId = process.env.FACEBOOK_PAGE_ID, token = process.env.FACEBOOK_PAGE_TOKEN;
  if (!pageId || !token) {
    wk.status = 'draft'; wk.lastError = 'Facebook is not connected yet. Copy the text and post it by hand, or ask Todd to finish the Facebook setup.';
    save(d); console.log('Facebook is not connected (no page ID or token). Draft kept.'); process.exit(0);
  }
  const base = process.env.FB_GRAPH_BASE || 'https://graph.facebook.com';
  const version = process.env.FACEBOOK_GRAPH_VERSION || 'v23.0';
  try {
    const r = await fetch(`${base}/${version}/${encodeURIComponent(pageId)}/feed`, {
      method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ message: String(wk.message).trim(), access_token: token }), signal: AbortSignal.timeout(20000),
    });
    const body = await r.json().catch(() => ({}));
    if (!r.ok || !body.id) {
      const e = body.error || {};
      // Facebook's own message never echoes the token. The code is what to look up (190 = the token expired).
      throw new Error(`Facebook refused the post${e.code ? ` (code ${e.code}${e.error_subcode ? '/' + e.error_subcode : ''})` : ` (HTTP ${r.status})`}${e.message ? ': ' + e.message : ''}`);
    }
    wk.status = 'posted'; wk.fbPostId = body.id; wk.postedAt = now.toISOString(); wk.lastError = null;
    save(d); console.log(`Posted. Facebook post id ${body.id}.`);
  } catch (e) {
    // Back to a draft with the reason, so it can be fixed and tried again.
    wk.status = 'draft'; wk.lastError = e instanceof Error ? e.message : 'The post failed.';
    save(d); console.error(wk.lastError); process.exitCode = 1;
  }
} else if (mode === 'notify') {
  const pass = process.env.GMAIL_APP_PASSWORD, from = String(process.env.FACEBOOK_MAIL_FROM || '').trim();
  const to = String(process.env.FACEBOOK_DRAFT_TO || '').split(',').map((x) => x.trim()).filter(Boolean);
  if (!pass || !from || !to.length) { console.log('Approval email is not set up (needs GMAIL_APP_PASSWORD, FACEBOOK_MAIL_FROM and FACEBOOK_DRAFT_TO). No email sent.'); process.exit(0); }
  if (![from, ...to].every(validAddress)) { console.error('Approval email NOT sent: FACEBOOK_MAIL_FROM or FACEBOOK_DRAFT_TO is not a plain email address.'); process.exit(1); }
  const d = load();
  const ws = FB.weekInfo(now).weekStart, wk = d.weeks[ws];
  if (!wk || wk.status !== 'draft' || wk.notifiedAt) { console.log(`Nothing to email for the week of ${ws} (${wk ? (wk.notifiedAt ? 'already emailed' : wk.status) : 'no draft'}).`); process.exit(0); }
  const app = process.env.FB_APP_URL || (process.env.GITHUB_REPOSITORY ? `https://${process.env.GITHUB_REPOSITORY.split('/')[0]}.github.io/${process.env.GITHUB_REPOSITORY.split('/')[1]}/` : '') + 'facebook-manage.html';
  const label = FB.weekLabel(ws);
  const esc = (t) => String(t).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const n = wk.eventCount || 0;
  const text = `The Facebook post for the week of ${label} is ready for you to look at. It lists ${n} event${n === 1 ? '' : 's'} from the McMillin Farm calendar.\n\nNOTHING HAS BEEN POSTED YET.\n\nTo change it or post it, open this on your phone:\n${app}\n\nHere is what it says:\n\n----\n${wk.message}\n----\n\nIf you do not want to post this week, open the link and tap "Skip this week", or just do nothing.\n`;
  const html = `<p>The Facebook post for the week of <b>${esc(label)}</b> is ready for you to look at. It lists ${n} event${n === 1 ? '' : 's'} from the McMillin Farm calendar.</p>` +
    `<p><b>Nothing has been posted yet.</b></p>` +
    `<p><a href="${esc(app)}" style="display:inline-block;background:#8f2418;color:#fff;text-decoration:none;font-weight:700;padding:12px 18px;border-radius:10px">Review and post</a></p>` +
    `<p>Here is what it says:</p><pre style="white-space:pre-wrap;font:inherit;border-left:3px solid #8f2418;padding:4px 0 4px 12px;margin:0 0 14px">${esc(wk.message)}</pre>` +
    `<p style="color:#6f655e;font-size:14px">If you do not want to post this week, open the link and tap &ldquo;Skip this week&rdquo;, or just do nothing.</p>`;
  try {
    await sendMail({
      host: process.env.FB_SMTP_HOST || 'smtp.gmail.com', port: Number(process.env.FB_SMTP_PORT) || 465, plain: process.env.FB_SMTP_PLAIN === '1',
      user: from, pass, from, fromName: 'McMillin Farm Facebook post', to,
      subject: `Facebook post to look at: week of ${label} (nothing posted yet)`, text, html, now,
    });
    wk.notifiedAt = now.toISOString(); save(d); console.log(`Approval email sent for the week of ${ws}.`);
  } catch (e) { console.error(`Approval email NOT sent: ${e instanceof Error ? e.message : 'failed'}. It will be tried again on the next run.`); process.exitCode = 1; }
} else {
  console.error('Usage: facebook-weekly.mjs draft|claim|send|notify [dir]'); process.exit(2);
}
