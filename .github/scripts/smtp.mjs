// A small, dependency-free mail sender (SMTP over TLS, AUTH PLAIN), built for Gmail: smtp.gmail.com port 465 with an app password.
// Used by facebook-weekly.mjs to email the weekly draft. Nothing here prints the password, an address or a server message:
// failures say only which step failed and the 3-digit reply code, because this repository's Action logs are public.
import net from 'node:net';
import tls from 'node:tls';
import { randomBytes } from 'node:crypto';

const ADDR = /^[^\s<>,;"()\\]+@[^\s<>,;"()\\]+\.[^\s<>,;"()\\]+$/;
export const validAddress = (a) => ADDR.test(String(a || '').trim());
const b64 = (s) => Buffer.from(s, 'utf8').toString('base64');
const wrap = (s) => b64(s).replace(/(.{76})/g, '$1\r\n');                 // base64 body, 76 columns
const header = (s) => (/^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${b64(s)}?=`);   // RFC 2047 for non-ASCII subjects

export function buildMessage({ from, fromName, to, subject, text, html, now = new Date() }) {
  const boundary = '=_fb_' + randomBytes(12).toString('hex');
  const id = `<${randomBytes(12).toString('hex')}@${from.split('@')[1]}>`;
  const part = (type, body) => `--${boundary}\r\nContent-Type: ${type}; charset=utf-8\r\nContent-Transfer-Encoding: base64\r\n\r\n${wrap(body)}\r\n`;
  return [
    `From: ${fromName ? `${header(fromName).includes('=?') ? header(fromName) : `"${fromName.replace(/["\\]/g, '')}"`} <${from}>` : from}`,
    `To: ${to.join(', ')}`,
    `Subject: ${header(subject)}`,
    `Date: ${now.toUTCString().replace('GMT', '+0000')}`,
    `Message-ID: ${id}`,
    'MIME-Version: 1.0',
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
    '',
    part('text/plain', text) + part('text/html', html) + `--${boundary}--`,
  ].join('\r\n');
}

/* Sends one message. opts: host, port, plain (tests only: no TLS), user, pass, from, fromName, to[] (all validated), subject, text, html. */
export function sendMail(opts) {
  const { host = 'smtp.gmail.com', port = 465, plain = false, user, pass, from, to } = opts;
  if (![from, ...to].every(validAddress) || !validAddress(user)) return Promise.reject(new Error('SMTP: an address is not valid'));
  return new Promise((resolve, reject) => {
    const sock = plain ? net.connect({ host, port }) : tls.connect({ host, port, servername: host });
    sock.setEncoding('utf8'); sock.setTimeout(25000);
    let buf = '', waiting = null, done = false;
    const fail = (step, code) => { if (done) return; done = true; sock.destroy(); reject(new Error(`SMTP ${step} failed${code ? ` (${code})` : ''}`)); };
    sock.on('timeout', () => fail('connection timed out'));
    sock.on('error', () => fail('connection'));
    sock.on('close', () => { if (!done) fail('connection closed early'); });
    sock.on('data', (chunk) => {
      buf += chunk;
      // a reply is finished by a line "NNN text" (a space after the code); "NNN-text" lines continue it
      for (;;) {
        const m = /(?:^|\r\n)(\d{3}) [^\r\n]*\r\n/.exec(buf);
        if (!m) return;
        const end = m.index + m[0].length;
        buf = buf.slice(end);
        const w = waiting; waiting = null;
        if (w) w(Number(m[1]));
      }
    });
    const reply = () => new Promise((r) => { waiting = r; });
    const cmd = async (line, ok, step) => {
      sock.write(line + '\r\n');
      const code = await reply();
      if (!ok.includes(code)) { fail(step, code); throw new Error('stop'); }
    };
    (async () => {
      const greet = await reply();
      if (greet !== 220) { fail('greeting', greet); return; }
      await cmd('EHLO github-action', [250], 'hello');
      await cmd('AUTH PLAIN ' + b64(`\0${user}\0${pass}`), [235], 'login');
      await cmd(`MAIL FROM:<${from}>`, [250], 'sender');
      for (const t of to) await cmd(`RCPT TO:<${t}>`, [250, 251], 'recipient');
      await cmd('DATA', [354], 'data');
      const msg = buildMessage(opts).replace(/\r\n\./g, '\r\n..');            // dot-stuffing
      await cmd(msg + '\r\n.', [250], 'send');
      sock.write('QUIT\r\n');
      done = true; sock.end(); resolve();
    })().catch((e) => { if (e.message !== 'stop') fail('error'); });
  });
}
