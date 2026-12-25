// Sending messages Claude drafted, after the person approves them (Kea 0.101.2): "message everyone who hasn't sent
// their availability". Claude only drafts; the Claude page shows the message and every recipient, and nothing goes out
// until the person presses Send. Through Gmail (gmail.send: send only, never read), its own connection
// (google-mail.bin, encrypted), like Google Contacts. Each person gets their own email (no one sees the others).
// (Kea 0.139: a pipeline's "New email" trigger can add reading, and its replies changing, through grant(); only when
// the person presses that step's button.)
const fs = require('node:fs');
const path = require('node:path');

const SCOPE = 'https://www.googleapis.com/auth/gmail.send';

// ---------- Pure parts (tested in test/office/mail.test.mjs) ----------
const clean = (s) => String(s || '').replace(/[\r\n]+/g, ' ').trim();
/** "Ava Brooks" <ava@x.org>, with the name quoted safely. */
function address(name, email) {
  const e = clean(email);
  if (!/^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/.test(e)) throw new Error(`“${e}” isn’t an email address.`);
  const n = clean(name).replace(/["\\]/g, '');
  return n ? `"${n}" <${e}>` : e;
}
/** {first} and {name} in the text become the person's first name and full name. */
function personal(text, name) {
  const full = clean(name);
  return String(text || '').replace(/\{first\}/g, full.split(/\s+/)[0] || 'there').replace(/\{name\}/g, full || 'there');
}
const b64 = (s) => Buffer.from(s, 'utf8').toString('base64');
/** One email as Gmail's raw, base64url RFC 2822 message. */
function rawMessage({ to, subject, body }) {
  const lines = [`To: ${to}`, `Subject: =?UTF-8?B?${b64(clean(subject))}?=`, 'MIME-Version: 1.0', 'Content-Type: text/plain; charset=UTF-8', 'Content-Transfer-Encoding: base64', '', b64(String(body || '').replace(/\r?\n/g, '\r\n'))];
  return Buffer.from(lines.join('\r\n'), 'utf8').toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

// ---------- Connection (Electron) ----------
let session = null;
const tokenFile = () => path.join(require('electron').app.getPath('userData'), 'google-mail.bin');
function load() {
  if (session) return session;
  const { safeStorage } = require('electron');
  try {
    const raw = fs.readFileSync(tokenFile());
    session = JSON.parse(safeStorage.isEncryptionAvailable() ? safeStorage.decryptString(raw) : raw.toString('utf8'));
  } catch {
    session = null;
  }
  return session;
}
function save(s) {
  const { safeStorage } = require('electron');
  session = s;
  if (!s) return fs.rmSync(tokenFile(), { force: true });
  const json = JSON.stringify(s);
  fs.writeFileSync(tokenFile(), safeStorage.isEncryptionAvailable() ? safeStorage.encryptString(json) : Buffer.from(json));
}

/** Whether Gmail's send access is connected on this PC (a development copy with KEA_FAKE_GMAIL counts: outbound.cjs writes files then). */
function canSend() {
  if (!require('electron').app.isPackaged && process.env.KEA_FAKE_GMAIL) return true;
  return !!load()?.refresh_token;
}

/** A fresh Gmail access token (for sending: core/connect/outbound.cjs). Throws NO_ACCOUNT without Gmail. */
async function accessToken() {
  let s = load();
  if (!s?.refresh_token) throw Object.assign(new Error('Connect Gmail first (Settings → Google account).'), { code: 'NO_ACCOUNT' });
  const r = await require('./google.cjs').refreshed(s);
  if (r.access_token !== s.access_token) save((s = { ...s, ...r }));
  return s.access_token;
}

// ---------- Reading and changing mail, for pipelines (Kea 0.139) ----------
// The "New email" trigger reads (gmail.readonly); marking mail read and saving reply drafts change it (gmail.modify).
// Kea asks for these only when the person presses the button on that step (incremental consent: Google adds them to
// what this connection already has), never at Connect Google.
const READ = 'https://www.googleapis.com/auth/gmail.readonly';
const MODIFY = 'https://www.googleapis.com/auth/gmail.modify';
/**
 * What connecting Gmail asks Google for: sending, and reading unless the person switched off "Read sign-in codes from
 * my email" (Settings → AI & tools → Advanced): Kea takes a site's code or confirmation link from the email itself
 * (logins/mailCodes.cjs).
 */
const connectScopes = () => (require('../settings.cjs').get('logins.emailCodes', true) !== false ? [SCOPE, READ] : [SCOPE]);
/** Whether the Gmail connection has a permission (modify includes reading). */
function hasScope(which) {
  const s = load();
  if (!s?.refresh_token) return false;
  const scope = String(s.scope || '');
  if (which === 'send') return !scope || scope.includes(SCOPE) || scope.includes(MODIFY);
  if (which === 'read') return scope.includes(READ) || scope.includes(MODIFY);
  if (which === 'modify') return scope.includes(MODIFY);
  return false;
}
/**
 * Ask Google for reading (and, with `modify`, changing) the person's Gmail, keeping sending. Returns what the
 * connection may do now: { read, modify }.
 */
async function grant({ modify = false } = {}) {
  const want = [SCOPE, modify ? MODIFY : READ];
  await require('../account/oauthClients.cjs').ensure();
  const fresh = await require('./google.cjs').authorize(want);
  const old = load() || {};
  // (With include_granted_scopes the new sign-in covers everything granted before; keep the older scope words too in
  // case Google leaves some out of its answer.)
  const scope = [...new Set(`${old.scope || ''} ${fresh.scope || want.join(' ')}`.split(/\s+/).filter(Boolean))].join(' ');
  save({ ...old, ...fresh, scope });
  return { read: hasScope('read'), modify: hasScope('modify') };
}
/**
 * One Gmail API request with this connection (pipelines: the trigger and replies). Resolves the JSON answer; throws
 * googleError's plain words, with .status and .code.
 */
async function gmailJson(url, init = {}) {
  const token = await accessToken();
  const res = await require('electron').net.fetch(url, { ...init, headers: { ...(init.headers || {}), Authorization: `Bearer ${token}` } });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw require('./google.cjs').googleError('Gmail', j?.error?.message, res.status);
  return j;
}

/** Send each recipient their own copy. Returns who it went to and who it didn't (with why). */
async function send({ subject, body, recipients }) {
  let s = load();
  if (!s?.refresh_token) throw Object.assign(new Error('Connect Gmail first.'), { code: 'NO_ACCOUNT' });
  const r = await require('./google.cjs').refreshed(s);
  if (r.access_token !== s.access_token) save((s = { ...s, ...r }));
  const sent = [];
  const failed = [];
  for (const p of (recipients || []).slice(0, 200)) {
    try {
      const raw = rawMessage({ to: address(p.name, p.email), subject: personal(subject, p.name), body: personal(body, p.name) });
      const res = await require('electron').net.fetch('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
        method: 'POST',
        headers: { Authorization: `Bearer ${s.access_token}`, 'content-type': 'application/json' },
        body: JSON.stringify({ raw })
      });
      if (!res.ok) throw require('./google.cjs').googleError('Gmail', (await res.json().catch(() => ({})))?.error?.message, res.status);
      sent.push(p.email);
    } catch (err) {
      failed.push({ email: p.email, error: String(err?.message || err) });
    }
  }
  return { sent, failed };
}

function register() {
  const { ipcMain, net, shell } = require('electron');
  const { handleApp } = require('../ipc/ipcGuard.cjs');
  const wrap = (fn) => async (...a) => {
    try {
      return await fn(...a);
    } catch (err) {
      throw new Error(`${err.code ? `[${err.code}] ` : ''}${err.message || err}`);
    }
  };
  handleApp(ipcMain, 'mail:status', () => ({ connected: !!load()?.refresh_token }));
  handleApp(
    ipcMain,
    'mail:connect',
    wrap(async () => {
      save(await require('./google.cjs').authorize(connectScopes()));
      return { connected: true };
    })
  );
  handleApp(ipcMain, 'mail:disconnect', async () => {
    const s = load();
    if (s?.refresh_token) net.fetch(`https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(s.refresh_token)}`, { method: 'POST' }).catch(() => {});
    save(null);
    return { connected: false };
  });
  handleApp(ipcMain, 'mail:send', wrap(async (_e, a) => send(a || {})));
  // Without Gmail: the person's own mail app, one message with everyone in Bcc.
  handleApp(ipcMain, 'mail:compose', async (_e, a = {}) => {
    const bcc = (a.recipients || []).map((p) => clean(p.email)).filter(Boolean).join(',');
    const url = `mailto:?bcc=${encodeURIComponent(bcc)}&subject=${encodeURIComponent(personal(a.subject, ''))}&body=${encodeURIComponent(personal(a.body, ''))}`;
    await shell.openExternal(url);
    return true;
  });
}

/** Use a connection made by Connect Google (one consent for Drive, Contacts and Gmail sending). */
function adopt(s) {
  save(s);
}

module.exports = { register, adopt, accessToken, canSend, hasScope, grant, gmailJson, connectScopes, _test: { address, personal, rawMessage } };
