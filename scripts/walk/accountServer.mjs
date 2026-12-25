// A scratch Kea account server for the harness walk (scripts/walk.cjs --account-server <KeaC folder>), so the walk
// can show what a person sees when the terms change. It runs the real server from that folder on 127.0.0.1 with its
// own data folder and a stand-in Google (our own key; nothing talks to Google):
//   1. starts it with the terms as they were before, and makes one account that agrees to them;
//   2. starts it again with the folder's current terms, as an update of the server would;
//   3. writes { url, idTokenFile } to <work>/account.json and waits. Kea signs in to that account with the token and
//      is asked to agree to what changed.
//   node scripts/walk/accountServer.mjs <KeaC folder> <work folder>
// WALK_MARKED=1 (scripts/walk.cjs --own-ai): the account agreed to the current terms already and is one the owner
// marked "May use my plan", so the walk can show what such an account is offered.
// Nothing real is touched: no real account, no real address, and the data folder is deleted with the walk's.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { pathToFileURL } from 'node:url';

const [keacDir, work] = process.argv.slice(2);
const dataDir = path.join(work, 'account-server');
fs.mkdirSync(dataDir, { recursive: true });
const { createKeaC } = await import(pathToFileURL(path.join(keacDir, 'server', 'index.mjs')).href);

const CLIENT = 'kea-walk.apps.googleusercontent.com';
const EMAIL = 'walker@example.invalid';
const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'walk-kid', alg: 'RS256', use: 'sig' };
const token = () => {
  const t = Math.floor(Date.now() / 1000);
  const enc = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const h = enc({ alg: 'RS256', kid: 'walk-kid', typ: 'JWT' });
  const b = enc({ iss: 'https://accounts.google.com', aud: CLIENT, sub: `g-${EMAIL}`, email: EMAIL, email_verified: true, name: 'Walk Person', iat: t, exp: t + 3600, jti: crypto.randomUUID(), nonce: crypto.randomUUID() });
  return `${h}.${b}.${crypto.sign('RSA-SHA256', Buffer.from(`${h}.${b}`), privateKey).toString('base64url')}`;
};

// The terms before: the version this folder keeps from before its current one, or the current ones without their
// last section and with one line less, so there is something added and something changed to show.
const current = JSON.parse(fs.readFileSync(path.join(keacDir, 'server', 'terms', 'terms.json'), 'utf8'));
const fixtures = path.join(keacDir, 'test', 'fixtures');
const older = fs.existsSync(fixtures) ? fs.readdirSync(fixtures).filter((n) => /^terms-.*\.json$/.test(n)).sort().pop() : null;
const before = older ? JSON.parse(fs.readFileSync(path.join(fixtures, older), 'utf8')) : { ...current, label: 'before', sections: current.sections.slice(0, -1).map((s, i) => (i === 0 ? { ...s, body: s.body.split('\n').slice(0, -1).join('\n') || s.body } : s)) };
const termsFile = path.join(dataDir, 'terms.json');
const start = async () => {
  const keac = createKeaC({ dataDir, termsFile, log: false, minFreeBytes: 0, fileOverheadBytes: 0, googleClientIds: [CLIENT], googleKeyFn: async () => [jwk], microsoftClientIds: [], microsoftKeyFn: async () => [] });
  const p = await keac.listen({ port: 0, ownerPort: 0 });
  return { keac, url: `http://127.0.0.1:${p.port}` };
};
const call = async (url, method, p, body) => {
  const r = await fetch(url + p, { method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json().catch(() => null) };
};

const marked = process.env.WALK_MARKED === '1';
fs.writeFileSync(termsFile, JSON.stringify(marked ? current : before));
let s = await start();
const t = (await call(s.url, 'GET', '/v1/terms')).body.terms;
const made = await call(s.url, 'POST', '/v1/auth/google', { idToken: token(), termsVersion: t.version, termsSections: t.sections.map((x) => x.id), age13: true, birthYear: 1990, name: 'Walk Person' });
if (made.status !== 201) throw new Error(`the walk's account was not made: ${made.status} ${JSON.stringify(made.body).slice(0, 300)}`);
await s.keac.close();

fs.writeFileSync(termsFile, JSON.stringify(current));
s = await start();
// (A stand-in page for "Buy me a coffee", so Settings → About shows the link; and the included AI's monthly budget
// at nothing, so the walk can show what the chat says when it is used up. No AI is asked: the refusal comes first.)
const set = (k, v) => s.keac.h.run('INSERT INTO settings (key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', k, JSON.stringify(v));
set('donate', { url: 'https://example.invalid/buy-me-a-coffee', message: null });
set('api', { monthlyBudgetUsd: 0 });
if (marked) s.keac.h.run('UPDATE accounts SET claude_override = ?', JSON.stringify({ planOk: true }));
const idTokenFile = path.join(work, 'account-idtoken.txt');
fs.writeFileSync(idTokenFile, token());
fs.writeFileSync(path.join(work, 'account.json'), JSON.stringify({ url: s.url, idTokenFile, email: EMAIL, from: before.label, to: current.label }));
console.log(`[walk] account server at ${s.url}: terms ${before.label} agreed, now ${current.label}`);
process.on('SIGTERM', () => s.keac.close().finally(() => process.exit(0)));
setInterval(() => {}, 1 << 30);
