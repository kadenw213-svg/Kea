// Pipelines, integrations and polish (Kea 0.138): "Sign in with a service" Connections (OAuth 2 with PKCE, renewal,
// host limits), the other-app steps (Microsoft 365, Stripe, Shopify, Notion, Airtable), the MCP-server step, Convert,
// the "When another pipeline fails" trigger and the "Failed" output, the step form from a tool's schema and the
// picker's groups. Nothing real is reached: the OAuth provider, the APIs and the MCP server are local fakes.
//   node --test packs/pipelines/test/integrations.test.mjs
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const E = (f) => require(path.resolve(here, '../../../electron', f));
let P;
let dir;
before(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kea-integ-'));
  const out = path.join(os.tmpdir(), `kea-integ-${process.pid}.cjs`);
  await require('esbuild').build({
    stdin: {
      contents:
        "export * from './pure'; export * from './sendSpecs'; export * from './approval'; export * from './appSpecs'; export * from './integSpecs'; export * from './convert'; export * from './schemaForm'; export * from './pickerGroups'; export * from './nodes/send'; export * from './nodes/apps'; export * from './nodes/mcp'; export * from '../../../src/core/connect/mcpSafety'; export * from './nodes/convert'; export * from './nodes/chat'; import './webSpecs'; import './triggerSpecs'; import './bizSpecs'; import './workSpecs'; import './remoteSpecs'; import './genSpecs'; import './aiPresets';",
      resolveDir: path.resolve(here, '../lib'),
      loader: 'ts'
    },
    bundle: true,
    platform: 'node',
    format: 'cjs',
    outfile: out,
    logLevel: 'silent'
  });
  P = require(out);
  fs.rmSync(out, { force: true });
  P.registerSpec({ type: 'src_test', title: 'Source', what: 'Test items.', icon: 'Play', category: 'trigger', inputs: [], outputs: [{ id: 'out', label: 'Out' }], fields: [{ key: 'rows', type: 'json', label: 'Rows', default: {} }] });
  P.registerRun('src_test', async (ctx) => (ctx.node.config.rows.list || []).map((x) => (x.json ? x : { json: x })), { dry: 'self' });
});
after(() => fs.rmSync(dir, { recursive: true, force: true }));

const listen = (handler) =>
  new Promise((r) => {
    const s = http.createServer(handler);
    s.listen(0, '127.0.0.1', () => r({ s, base: `http://127.0.0.1:${s.address().port}` }));
  });
const bodyOf = (req) => new Promise((r) => {
  const c = [];
  req.on('data', (d) => c.push(d));
  req.on('end', () => r(Buffer.concat(c).toString('utf8')));
});
const safe = { isEncryptionAvailable: () => true, encryptString: (s) => Buffer.from(`enc:${s}`), decryptString: (b) => String(b).slice(4) };

// ---------- A fake OAuth provider ----------
function fakeProvider() {
  const st = { codes: new Map(), tokenCalls: [], refreshes: 0, revoked: false, apiCalls: [] };
  return listen(async (req, res) => {
    const u = new URL(req.url, 'http://x');
    if (u.pathname === '/authorize') {
      const p = Object.fromEntries(u.searchParams);
      st.lastAuthorize = p;
      if (p.client_id !== 'my-client' || p.response_type !== 'code' || p.code_challenge_method !== 'S256' || !p.code_challenge) return res.writeHead(400).end('bad authorize');
      const code = crypto.randomBytes(6).toString('hex');
      st.codes.set(code, { challenge: p.code_challenge, redirect: p.redirect_uri });
      const to = new URL(p.redirect_uri);
      to.searchParams.set('code', code);
      to.searchParams.set('state', p.state);
      return res.writeHead(302, { location: to.href }).end();
    }
    if (u.pathname === '/token' && req.method === 'POST') {
      const f = Object.fromEntries(new URLSearchParams(await bodyOf(req)));
      st.tokenCalls.push(f);
      const json = (status, j) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(j));
      if (f.grant_type === 'authorization_code') {
        const c = st.codes.get(f.code);
        const ok = c && crypto.createHash('sha256').update(f.code_verifier || '').digest('base64url') === c.challenge && f.redirect_uri === c.redirect && f.client_id === 'my-client';
        if (!ok) return json(400, { error: 'invalid_grant', error_description: 'PKCE check failed' });
        st.codes.delete(f.code);
        return json(200, { access_token: 'access-one-1111', refresh_token: 'refresh-one-2222', expires_in: 3600, token_type: 'Bearer', scope: 'read' });
      }
      if (f.grant_type === 'refresh_token') {
        if (st.revoked || f.refresh_token !== 'refresh-one-2222') return json(400, { error: 'invalid_grant', error_description: 'Token has been revoked' });
        st.refreshes++;
        return json(200, { access_token: `access-new-${st.refreshes}333`, expires_in: 3600 });
      }
      return json(400, { error: 'unsupported_grant_type' });
    }
    if (u.pathname === '/api/me') {
      st.apiCalls.push(req.headers.authorization || '');
      return res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ name: 'Ava', auth: req.headers.authorization || null }));
    }
    res.writeHead(404).end();
  }).then((x) => ({ ...x, st }));
}

test('OAuth: the sign-in address carries PKCE (S256), the state and the presets’ settings; Kea’s own Microsoft app is used when no client id is given', () => {
  const oauth = E('core/connect/oauth.cjs');
  const ms = oauth.setupOf({ preset: 'microsoft' }, (w) => (w === 'microsoft' ? 'kea-ms-id' : ''));
  assert.equal(ms.clientId, 'kea-ms-id');
  assert.equal(ms.builtIn, true);
  assert.match(ms.scopes, /offline_access/);
  assert.match(ms.scopes, /Mail\.Send/);
  const url = new URL(oauth.authorizeUrl(ms, { port: 5555, challenge: 'CH', state: 'ST' }));
  assert.equal(url.origin + url.pathname, 'https://login.microsoftonline.com/common/oauth2/v2.0/authorize');
  assert.equal(url.searchParams.get('redirect_uri'), 'http://localhost:5555/');
  assert.equal(url.searchParams.get('code_challenge_method'), 'S256');
  assert.equal(url.searchParams.get('code_challenge'), 'CH');
  assert.equal(url.searchParams.get('state'), 'ST');
  assert.equal(url.searchParams.get('client_id'), 'kea-ms-id');
  // No built-in app in this copy, and no client id: said plainly.
  assert.throws(() => oauth.setupOf({ preset: 'microsoft' }, () => ''), /doesn’t have its own Microsoft/);
  // Services that need a secret say so; addresses must be https (http only to this PC).
  assert.throws(() => oauth.setupOf({ preset: 'github', clientId: 'x' }), /client secret/);
  assert.throws(() => oauth.setupOf({ preset: 'custom', clientId: 'x', authUrl: 'http://evil.example/auth', tokenUrl: 'https://a.example/t' }), /secure \(https\)/);
  // A PKCE pair: the challenge is the verifier's SHA-256.
  const { verifier, challenge } = oauth.pkcePair();
  assert.equal(crypto.createHash('sha256').update(verifier).digest('base64url'), challenge);
  assert.ok(verifier.length >= 43);
  // Zoom sends the secret as HTTP Basic, the rest in the body; Microsoft also sends the scopes.
  const zoom = oauth.tokenBody(oauth.setupOf({ preset: 'zoom', clientId: 'id', clientSecret: 'sec' }), { grant_type: 'refresh_token', refresh_token: 'r' });
  assert.match(zoom.headers.authorization, /^Basic /);
  assert.ok(!/client_secret/.test(zoom.body));
  const msBody = new URLSearchParams(oauth.tokenBody(ms, { grant_type: 'refresh_token', refresh_token: 'r' }).body);
  assert.match(msBody.get('scope'), /Calendars\.ReadWrite/);
});

test('OAuth: signing in against a fake provider, then renewal when the token runs out, host limits, masking and “sign in again”', async () => {
  const oauth = E('core/connect/oauth.cjs');
  const creds = E('core/connect/credentials.cjs');
  const { s, base, st } = await fakeProvider();
  try {
    const setup = oauth.setupOf({ preset: 'custom', clientId: 'my-client', authUrl: `${base}/authorize`, tokenUrl: `${base}/token`, scopes: 'read', redirectHost: '127.0.0.1' });
    // The "browser" here follows the provider's redirect back to Kea's loopback address, as a real one would.
    const tokens = await oauth.signIn(setup, { open: (u) => fetch(u, { redirect: 'follow' }).then((r) => r.text()) });
    assert.equal(tokens.accessToken, 'access-one-1111');
    assert.equal(tokens.refreshToken, 'refresh-one-2222');
    assert.ok(tokens.expiresAt > Date.now());
    assert.equal(st.tokenCalls[0].grant_type, 'authorization_code');
    assert.ok(st.tokenCalls[0].code_verifier, 'the verifier goes with the code');
    assert.match(st.lastAuthorize.redirect_uri, /^http:\/\/127\.0\.0\.1:\d+\/$/);

    const store = creds._test.makeStore({ file: () => path.join(dir, 'creds.bin'), safe });
    const saved = store.saveOAuth({ name: 'My service', allowedHosts: '127.0.0.1', setup, tokens });
    assert.equal(saved.kind, 'oauth');
    assert.equal(saved.hint, 'signed in');
    const listed = JSON.stringify(store.list());
    assert.ok(!listed.includes('access-one') && !listed.includes('refresh-one'), 'the list never holds a token');
    // Fresh: no renewal while it's good; only for its own host.
    assert.deepEqual(await store.fresh('My service', '127.0.0.1'), { value: 'access-one-1111', kind: 'bearer' });
    assert.equal(await store.fresh('My service', 'evil.example'), null, 'never for another site');
    assert.equal(st.refreshes, 0);
    // The file on disk is encrypted (the fake keeps a marker), and masking hides every token.
    assert.match(fs.readFileSync(path.join(dir, 'creds.bin'), 'utf8'), /^enc:/);
    assert.equal(store.mask('got refresh-one-2222 and access-one-1111'), 'got ****2222 and ****1111');

    // It runs out: the next use renews it (once, even when two requests ask at the same time) and keeps the new one.
    const all = JSON.parse(safe.decryptString(fs.readFileSync(path.join(dir, 'creds.bin'))));
    all[0].secret.tokens.expiresAt = Date.now() - 1000;
    fs.writeFileSync(path.join(dir, 'creds.bin'), safe.encryptString(JSON.stringify(all)));
    const [a, b] = await Promise.all([store.fresh('My service', '127.0.0.1'), store.fresh('My service', '127.0.0.1')]);
    assert.equal(a.value, 'access-new-1333');
    assert.equal(b.value, 'access-new-1333');
    assert.equal(st.refreshes, 1, 'one renewal for both');
    assert.equal(st.tokenCalls.at(-1).grant_type, 'refresh_token');
    assert.equal(st.tokenCalls.at(-1).client_id, 'my-client');
    assert.equal((await store.fresh('My service', '127.0.0.1')).value, 'access-new-1333', 'kept');
    const after1 = JSON.parse(safe.decryptString(fs.readFileSync(path.join(dir, 'creds.bin'))))[0];
    assert.equal(after1.secret.tokens.refreshToken, 'refresh-one-2222', 'the old refresh token stays when none came back');

    // A request through the web step's signed fetcher (the main process): the renewed token, for that host only.
    const adapter = E('core/connect/credAdapter.cjs');
    adapter._useStoreForTests(store);
    try {
      const web = E('core/connect/web.cjs');
      const r = await web.httpStep({ url: `${base}/api/me`, authType: 'bearer', credential: 'My service', allowLocal: true, run: 'oauth-1' });
      assert.equal(r.items[0].json.name, 'Ava');
      assert.equal(st.apiCalls.at(-1), 'Bearer access-new-1333');
      assert.ok(!JSON.stringify(r).includes('access-new-1333'), 'the token never comes back in what the step gives');

      // The service revokes it: "sign in again", in plain words, and the list says so.
      st.revoked = true;
      const all2 = JSON.parse(safe.decryptString(fs.readFileSync(path.join(dir, 'creds.bin'))));
      all2[0].secret.tokens.expiresAt = Date.now() - 1000;
      fs.writeFileSync(path.join(dir, 'creds.bin'), safe.encryptString(JSON.stringify(all2)));
      const e = await web.httpStep({ url: `${base}/api/me`, authType: 'bearer', credential: 'My service', allowLocal: true, run: 'oauth-2' }).catch((x) => x);
      assert.match(String(e.message), /no longer accepts this sign-in.*Sign in again/);
      assert.equal(store.list()[0].oauth.signInAgain, true);
    } finally {
      adapter._useStoreForTests(null);
    }
    // A sign-in connection can't be made by pasting (only renamed or limited), and its hosts are still checked.
    assert.throws(() => store.set({ name: 'X', kind: 'oauth', allowedHosts: 'a.example' }), /Sign in button/);
    assert.throws(() => store.saveOAuth({ name: 'Y', allowedHosts: '*.com', setup, tokens }), /which website/);
  } finally {
    s.close();
  }
});

test('OAuth: a refused sign-in or a wrong state never saves anything', async () => {
  const oauth = E('core/connect/oauth.cjs');
  const { s, base } = await fakeProvider();
  try {
    const setup = oauth.setupOf({ preset: 'custom', clientId: 'my-client', authUrl: `${base}/authorize`, tokenUrl: `${base}/token`, redirectHost: '127.0.0.1' });
    // The person says no: the provider comes back with error=access_denied.
    const denied = oauth.signIn(setup, { open: async (u) => {
      const p = new URL(u);
      await fetch(`${p.searchParams.get('redirect_uri')}?error=access_denied&state=${p.searchParams.get('state')}`);
    } });
    await assert.rejects(denied, /didn’t allow access/);
    // Someone else knocks with the wrong state: ignored; the real answer still works.
    const ok = oauth.signIn(setup, { open: async (u) => {
      const p = new URL(u);
      const r = await fetch(`${p.searchParams.get('redirect_uri')}?code=stolen&state=wrong`);
      assert.match(await r.text(), /try again/);
      await fetch(u, { redirect: 'follow' });
    } });
    assert.equal((await ok).accessToken, 'access-one-1111');
  } finally {
    s.close();
  }
});

// ---------- The other-app steps: request shapes ----------
test('Microsoft 365: Outlook email, calendar add and read, Excel append and email read build Graph requests', () => {
  const mail = P.appCall('ms-mail-send', { to: 'ava@x.org, Ben <ben@y.com>', cc: 'c@z.net', subject: 'Hi', body: 'Hello', format: 'text' });
  assert.equal(mail.method, 'POST');
  assert.equal(mail.url, 'https://graph.microsoft.com/v1.0/me/sendMail');
  assert.deepEqual(mail.body.message.toRecipients, [{ emailAddress: { address: 'ava@x.org' } }, { emailAddress: { address: 'ben@y.com' } }]);
  assert.deepEqual(mail.body.message.ccRecipients, [{ emailAddress: { address: 'c@z.net' } }]);
  assert.deepEqual(mail.body.message.body, { contentType: 'Text', content: 'Hello' });
  assert.equal(mail.body.saveToSentItems, true);
  assert.equal(mail.writes, true);
  assert.throws(() => P.appCall('ms-mail-send', { to: 'nope' }), /isn’t an email address/);
  assert.throws(() => P.appCall('ms-mail-send', { to: '' }), /no one to send to/);

  const ev = P.appCall('ms-cal-add', { title: 'Call', start: '2026-12-10 14:00', minutes: 30, location: 'Zoom', attendees: '' });
  const start = new Date(2026, 11, 10, 14, 0);
  assert.equal(ev.url, 'https://graph.microsoft.com/v1.0/me/events');
  assert.deepEqual(ev.body.start, { dateTime: start.toISOString().replace(/\.\d{3}Z$/, ''), timeZone: 'UTC' });
  assert.deepEqual(ev.body.end, { dateTime: new Date(start.getTime() + 30 * 60000).toISOString().replace(/\.\d{3}Z$/, ''), timeZone: 'UTC' });
  assert.deepEqual(ev.body.location, { displayName: 'Zoom' });
  assert.ok(!ev.body.attendees);
  assert.throws(() => P.appCall('ms-cal-add', { title: 'x', start: 'next tuesday-ish' }), /isn’t a date and time/);

  const now = new Date(2026, 11, 4, 9, 0);
  const read = P.appCall('ms-cal-read', { range: 'week', maxItems: 50 }, now);
  const qs = Object.fromEntries(read.query.map((x) => [x.name, x.value]));
  assert.equal(read.url, 'https://graph.microsoft.com/v1.0/me/calendarView');
  assert.equal(qs.startDateTime, now.toISOString());
  assert.equal(qs.endDateTime, new Date(2026, 11, 11).toISOString());
  assert.equal(qs.$top, '50');
  assert.deepEqual(read.headers, [{ name: 'Prefer', value: 'outlook.timezone="UTC"' }]);

  const xl = P.appCall('ms-excel-add', { file: 'Documents/Sales Leads.xlsx', table: 'Table1', values: [{ value: 'Ava' }, { value: '42' }, { value: 'true' }] });
  assert.equal(xl.url, 'https://graph.microsoft.com/v1.0/me/drive/root:/Documents/Sales%20Leads.xlsx:/workbook/tables/Table1/rows');
  assert.deepEqual(xl.body, { values: [['Ava', 42, true]] });
  assert.throws(() => P.appCall('ms-excel-add', { file: 'a.csv', table: 'T', values: [{ value: 1 }] }), /\.xlsx/);

  const inbox = P.appCall('ms-mail-read', { unread: true, from: "o'brien@x.org", maxItems: 10 });
  const iq = Object.fromEntries(inbox.query.map((x) => [x.name, x.value]));
  assert.equal(iq.$filter, "isRead eq false and from/emailAddress/address eq 'o''brien@x.org'");
  // Graph's answers become plain items and follow @odata.nextLink.
  const page = P.appRead('ms-cal-read', { value: [{ subject: 'Standup', start: { dateTime: '2026-12-05T15:00:00.0000000' }, end: { dateTime: '2026-12-05T15:15:00.0000000' }, location: { displayName: 'Room 1' }, organizer: { emailAddress: { address: 'boss@x.org' } }, bodyPreview: 'Agenda' }], '@odata.nextLink': 'https://graph.microsoft.com/v1.0/me/calendarView?$skip=10' }, read);
  assert.deepEqual(page.items[0].json, { title: 'Standup', start: '2026-12-05T15:00:00Z', end: '2026-12-05T15:15:00Z', allDay: false, location: 'Room 1', organizer: 'boss@x.org', attendees: '', link: '', id: '' });
  assert.equal(page.items[0].text, 'Agenda');
  assert.equal(page.next.url, 'https://graph.microsoft.com/v1.0/me/calendarView?$skip=10');
});

test('Stripe, Shopify, Notion and Airtable build their requests, read pages and say errors plainly', () => {
  const s = P.appCall('stripe', { what: 'payouts', since: '2026-12-01', maxItems: 20 });
  assert.equal(s.url, 'https://api.stripe.com/v1/payouts');
  assert.deepEqual(s.query, [{ name: 'limit', value: '20' }, { name: 'created[gte]', value: String(Math.floor(new Date(2026, 11, 1).getTime() / 1000)) }]);
  assert.equal(s.writes, false);
  const sp = P.appRead('stripe', { data: [{ id: 'ch_1', amount: 1999, currency: 'usd', created: 1764547200 }, { id: 'ch_2', amount: 500 }], has_more: true }, s);
  assert.equal(sp.items[0].json.amountMajor, 19.99);
  assert.equal(sp.items[0].json.createdAt, new Date(1764547200000).toISOString());
  assert.deepEqual(sp.next.query.at(-1), { name: 'starting_after', value: 'ch_2' });
  assert.equal(P.appRead('stripe', { data: [], has_more: false }, s).next, null);

  const sh = P.appCall('shopify', { shop: 'https://My-Shop.myshopify.com/admin', what: 'orders', status: 'open', maxItems: 600 });
  assert.equal(sh.url, 'https://my-shop.myshopify.com/admin/api/2025-07/orders.json');
  assert.deepEqual(sh.linkPages, { itemsPath: 'orders', maxPages: 3 });
  assert.deepEqual(Object.fromEntries(sh.query.map((x) => [x.name, x.value])), { limit: '250', status: 'open' });
  assert.throws(() => P.appCall('shopify', { shop: 'evil.example.com' }), /myshopify\.com/);

  const nq = P.appCall('notion', { action: 'query', database: 'https://www.notion.so/team/Leads-0123456789abcdef0123456789abcdef?v=1' });
  assert.equal(nq.url, 'https://api.notion.com/v1/databases/0123456789abcdef0123456789abcdef/query');
  assert.deepEqual(nq.headers, [{ name: 'Notion-Version', value: '2022-06-28' }]);
  const np = P.appRead('notion', { results: [{ id: 'p1', url: 'u', properties: { Name: { type: 'title', title: [{ plain_text: 'Ava' }] }, Stage: { type: 'select', select: { name: 'New' } }, Score: { type: 'number', number: 7 } } }], has_more: true, next_cursor: 'c2' }, nq);
  assert.deepEqual(np.items[0].json, { Name: 'Ava', Stage: 'New', Score: 7, _id: 'p1', url: 'u' });
  assert.equal(np.next.body.start_cursor, 'c2');
  const na = P.appCall('notion', { action: 'add', database: '0123456789abcdef0123456789abcdef', titleProp: 'Name', titleValue: 'Ben', props: [{ name: 'Score', value: '9', kind: 'number' }, { name: 'Stage', value: 'Won', kind: 'select' }] });
  assert.deepEqual(na.body, { parent: { database_id: '0123456789abcdef0123456789abcdef' }, properties: { Name: { title: [{ text: { content: 'Ben' } }] }, Score: { number: 9 }, Stage: { select: { name: 'Won' } } } });
  assert.equal(na.writes, true);

  const al = P.appCall('airtable', { action: 'list', base: 'appABCDEFGHIJ12345', table: 'Sales Leads', formula: "{Status}='New'" });
  assert.equal(al.url, 'https://api.airtable.com/v0/appABCDEFGHIJ12345/Sales%20Leads');
  assert.equal(P.appRead('airtable', { records: [{ id: 'rec1', fields: { Name: 'Ava' } }], offset: 'o2' }, al).next.query.at(-1).value, 'o2');
  const aa = P.appCall('airtable', { action: 'add', base: 'appABCDEFGHIJ12345', table: 'Leads', fields: [{ name: 'Name', value: 'Ava' }, { name: 'Score', value: '3' }] });
  assert.deepEqual(aa.body, { records: [{ fields: { Name: 'Ava', Score: 3 } }], typecast: true });

  assert.match(P.appError('Stripe', 'The server answered 403: This API key lacks permission.'), /restricted key needs read access/);
  assert.match(P.appError('Notion', 'The server answered 404: Could not find database.'), /couldn’t find it \(404\)/);
  assert.match(P.appError('Microsoft 365', 'The server answered 401.'), /sign in again/);
  // Every step: defaults and labels, an Advanced part, plain words (no server or vendor names), and the writers ask first.
  for (const type of P.APP_TYPES) {
    const spec = P.specOf(type);
    const f = P.fieldsOf(spec);
    for (const x of f) assert.ok('default' in x && x.label, `${type}.${x.key}`);
    assert.ok(!/KeaC|Claude/.test(JSON.stringify([spec.title, spec.what, f.map((x) => [x.label, x.help, x.placeholder])])), type);
    assert.equal(spec.cost, 'outside');
    if (['ms-mail-send', 'ms-cal-add', 'ms-excel-add', 'notion', 'airtable'].includes(type)) assert.equal(f.find((x) => x.key === 'askFirst')?.default, true, `${type} asks first`);
  }
});

// ---------- The other-app steps at run time ----------
const node = (id, type, config = {}) => ({ id, type, title: id, x: 0, y: 0, config: { ...P.defaultConfig(type), ...config } });
const mk = (nodes, edges) => ({ v: 1, name: 'Integ', nodes, edges: edges.map(([from, to, fromPort]) => ({ from, to, ...(fromPort ? { fromPort } : {}) })) });
const src = (list) => node('src', 'src_test', { rows: { list } });
function host(answer = (req) => ({ files: [], approval: { decisions: Object.fromEntries(req.approve.rows.map((r) => [r.key, 'approve'])) } })) {
  const h = { asks: [], logs: [], tabId: 't', folder: path.join(os.tmpdir(), 'kea-integ-out'), opened() {}, onStop() {} };
  h.ask = async (req) => (h.asks.push(req), answer(req));
  P.setOutbound({ email: async () => ({}), post: async () => ({ status: 200 }), log: async (entries) => void h.logs.push(...entries) });
  return h;
}
const run = (flow, h, opts = {}) => P.executeFlow({ flow, execId: `e${Math.random()}`, trigger: 'manual', host: h, stopped: () => false, sleep: async () => {}, ...opts });

test('Stripe read end to end: the real signed fetcher against a fake Stripe, two pages, a restricted key that never leaks', async () => {
  const seen = [];
  const { s, base } = await listen((req, res) => {
    const u = new URL(req.url, 'http://x');
    seen.push({ path: u.pathname, q: Object.fromEntries(u.searchParams), auth: req.headers.authorization });
    if (req.headers.authorization !== 'Bearer rk_test_readonly_9999') return res.writeHead(401, { 'content-type': 'application/json' }).end(JSON.stringify({ error: { message: 'Invalid API Key provided' } }));
    const after = u.searchParams.get('starting_after');
    const data = after ? [{ id: 'ch_3', amount: 300, created: 1764547200 }] : [{ id: 'ch_1', amount: 1000, created: 1764547200 }, { id: 'ch_2', amount: 2000, created: 1764547200 }];
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ object: 'list', data, has_more: !after }));
  });
  const adapter = E('core/connect/credAdapter.cjs');
  adapter._setStoreForTests({ 'Stripe (read only)': { value: 'rk_test_readonly_9999', hosts: ['127.0.0.1'], kind: 'bearer' } });
  const web = E('core/connect/web.cjs');
  // (The step asks for api.stripe.com; here that's the fake on this PC.)
  P.setAppWeb((op, args) => web.httpStep({ ...args, url: args.url.replace('https://api.stripe.com', base), allowLocal: true }));
  try {
    const h = host();
    const r = await run(mk([src([{}]), node('st', 'stripe', { connection: 'Stripe (read only)', what: 'charges', maxItems: 10 })], [['src', 'st']]), h);
    assert.equal(r.status, 'done', JSON.stringify(r.nodes.st));
    assert.deepEqual(r.nodes.st.items.map((i) => i.json.id), ['ch_1', 'ch_2', 'ch_3']);
    assert.deepEqual(r.nodes.st.items.map((i) => i.json.amountMajor), [10, 20, 3]);
    assert.equal(seen.length, 2);
    assert.equal(seen[1].q.starting_after, 'ch_2');
    assert.equal(seen[0].path, '/v1/charges');
    assert.ok(!JSON.stringify(r).includes('rk_test_readonly_9999'), 'the key never shows in the run');
    assert.equal(h.asks.length, 0, 'reading never asks');
    // A wrong key: Stripe's no, in plain words.
    adapter._setStoreForTests({ 'Stripe (read only)': { value: 'rk_wrong_0000', hosts: ['127.0.0.1'], kind: 'bearer' } });
    const bad = await run(mk([src([{}]), node('st', 'stripe', { connection: 'Stripe (read only)' })], [['src', 'st']]), h);
    assert.equal(bad.status, 'failed');
    assert.match(bad.nodes.st.error, /^Stripe didn’t accept the sign-in \(401\)/);
    // A test run reads nothing.
    seen.length = 0;
    const dry = await run(mk([src([{}]), node('st', 'stripe', { connection: 'Stripe (read only)' })], [['src', 'st']]), h, { dry: true });
    assert.equal(dry.nodes.st.items[0].json.testRun, true);
    assert.equal(seen.length, 0);
  } finally {
    P.setAppWeb(null);
    adapter._setStoreForTests(null);
    s.close();
  }
});

test('Outlook email: one per item, asks first (a rejected one isn’t sent), logged; a test run sends nothing', async () => {
  const calls = [];
  P.setAppWeb(async (op, a) => {
    calls.push(a);
    return { items: [{ json: { _response: { status: 202 } } }], log: [{ method: 'POST', status: 202, url: a.url }] };
  });
  try {
    const people = [{ Name: 'Ava', Email: 'ava@x.org' }, { Name: 'Ben', Email: 'ben@y.com' }];
    const flow = mk([src(people), node('m', 'ms-mail-send', { connection: 'Work Outlook', to: '{{ $json.Email }}', subject: 'Hi {{ $json.Name }}', body: 'Hello' })], [['src', 'm']]);
    const h = host((req) => ({ files: [], approval: { decisions: { 1: 'approve', 2: 'reject' } } }));
    const r = await run(flow, h);
    assert.equal(r.status, 'done', JSON.stringify(r.nodes.m));
    assert.equal(h.asks.length, 1, 'one card for both');
    assert.equal(h.asks[0].approve.rows.length, 2);
    assert.deepEqual(h.asks[0].approve.rows[0].fields.map((f) => [f.label, f.value]), [['To', 'ava@x.org'], ['Subject', 'Hi Ava'], ['Body', 'Hello']]);
    assert.equal(calls.length, 1, 'only the approved one');
    assert.equal(calls[0].credential, 'Work Outlook');
    assert.equal(calls[0].method, 'POST');
    assert.deepEqual(JSON.parse(calls[0].body).message.toRecipients, [{ emailAddress: { address: 'ava@x.org' } }]);
    assert.deepEqual(r.nodes.m.items.map((i) => [i.json.Name, i.json.sent, !!i.json.rejected]), [['Ava', true, false], ['Ben', false, true]]);
    assert.deepEqual(h.logs.map((l) => [l.kind, l.to, l.result]), [['email', 'ava@x.org', 'sent'], ['email', 'ben@y.com', 'rejected']]);
    calls.length = 0;
    const dry = await run(flow, host(), { dry: true });
    assert.equal(calls.length, 0);
    assert.equal(dry.nodes.m.items[0].json.wouldSend.To, 'ava@x.org');
    // Asking off: sent without a card. A calendar event that invites people asks anyway.
    const h2 = host();
    await run(mk([src(people), node('m', 'ms-mail-send', { connection: 'W', to: '{{ $json.Email }}', askFirst: false })], [['src', 'm']]), h2);
    assert.equal(h2.asks.length, 0);
    const h3 = host();
    await run(mk([src([{}]), node('c', 'ms-cal-add', { connection: 'W', title: 'Kickoff', start: '2026-12-10 10:00', attendees: 'ava@x.org', askFirst: false })], [['src', 'c']]), h3);
    assert.equal(h3.asks.length, 1, 'invitations always ask');
  } finally {
    P.setAppWeb(null);
  }
});

// ---------- MCP ----------
function fakeMcp({ sse = false, token = 'mcp-key-7777' } = {}) {
  const st = { sessions: 0, calls: [], headers: [] };
  return listen(async (req, res) => {
    if (req.method !== 'POST') return res.writeHead(405).end();
    const msg = JSON.parse(await bodyOf(req));
    st.headers.push({ method: msg.method, auth: req.headers.authorization, session: req.headers['mcp-session-id'], version: req.headers['mcp-protocol-version'], accept: req.headers.accept });
    if (token && req.headers.authorization !== `Bearer ${token}`) return res.writeHead(401).end('no');
    if (!msg.id) return res.writeHead(202).end();
    let result;
    if (msg.method === 'initialize') {
      st.sessions++;
      result = { protocolVersion: msg.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'Fake CRM', version: '1.0' } };
    } else if (msg.method === 'tools/list') {
      result = msg.params?.cursor
        ? { tools: [{ name: 'add_lead', description: 'Add a lead.', inputSchema: { type: 'object', properties: { name: { type: 'string' }, score: { type: 'integer' } }, required: ['name'] } }] }
        : { tools: [{ name: 'find_leads', title: 'Find leads', description: 'Search leads.', inputSchema: { type: 'object', properties: { query: { type: 'string' } } }, annotations: { readOnlyHint: true } }], nextCursor: 'p2' };
    } else if (msg.method === 'tools/call') {
      st.calls.push(msg.params);
      result = msg.params.name === 'find_leads' ? { content: [{ type: 'text', text: `Found 1 lead for ${msg.params.arguments.query}` }], structuredContent: { leads: [{ name: 'Ava' }] } } : { content: [{ type: 'text', text: `Added ${msg.params.arguments.name}` }] };
    } else return res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ jsonrpc: '2.0', id: msg.id, error: { code: -32601, message: 'Unknown method' } }));
    const answer = JSON.stringify({ jsonrpc: '2.0', id: msg.id, result });
    const head = { 'mcp-session-id': 'sess-1' };
    if (sse) res.writeHead(200, { ...head, 'content-type': 'text/event-stream' }).end(`event: message\ndata: ${answer}\n\n`);
    else res.writeHead(200, { ...head, 'content-type': 'application/json' }).end(answer);
  }).then((x) => ({ ...x, st }));
}

test('MCP client: lists every page of tools and calls one, over JSON and event-stream answers, with the session and a sign-in for its host only', async () => {
  const net = E('core/connect/net.cjs');
  const { makeClient } = E('core/connect/mcpClient.cjs');
  for (const sse of [false, true]) {
    const { s, base, st } = await fakeMcp({ sse });
    try {
      const client = makeClient({ request: net.request, applyAuth: net.applyAuth, getConnection: async (name, h) => (name === 'CRM' && h === '127.0.0.1' ? { value: 'mcp-key-7777', kind: 'bearer' } : null) });
      const list = await client.listTools({ url: `${base}/mcp`, credential: 'CRM' });
      assert.equal(list.server.name, 'Fake CRM');
      // (Audit 2026-12-11: every tool may change things as far as the client knows; the server's hint is advice only.)
      assert.deepEqual(list.tools.map((t) => [t.name, t.changes, t.readOnlyHint]), [['find_leads', true, true], ['add_lead', true, false]]);
      assert.equal(list.tools[1].input_schema.required[0], 'name');
      const r = await client.callTool({ url: `${base}/mcp`, credential: 'CRM', tool: 'find_leads', args: { query: 'Ava' } });
      assert.equal(r.text, 'Found 1 lead for Ava');
      assert.deepEqual(r.data, { leads: [{ name: 'Ava' }] });
      assert.ok(st.headers.every((x) => x.auth === 'Bearer mcp-key-7777' && x.version === '2025-06-18' && /text\/event-stream/.test(x.accept)));
      assert.ok(st.headers.filter((x) => x.method !== 'initialize').every((x) => x.session === 'sess-1'), 'the session id goes on every later request');
      await assert.rejects(client.listTools({ url: `${base}/mcp`, credential: 'Nope' }), /isn’t set up for 127\.0\.0\.1/);
      await assert.rejects(client.listTools({ url: `${base}/mcp` }), /refused Kea \(401\)/);
      await assert.rejects(client.listTools({ url: 'http://example.com/mcp' }), /secure \(https\)/);
    } finally {
      s.close();
    }
  }
});

test('MCP step: a read-only tool runs without asking; a tool that changes things asks first; a test run calls nothing', async () => {
  const calls = [];
  P.setMcpWeb(async (op, a) => {
    calls.push([op, a]);
    return a.tool === 'find_leads' ? { server: 'Fake CRM', text: 'Found', data: { leads: [{ name: 'Ava' }] }, isError: false } : { server: 'Fake CRM', text: `Added ${a.args.name}`, data: null, isError: false };
  });
  // (Audit 2026-12-11: it runs without asking because the person marked it safe in Kea, as Settings → Connections keeps
  // it; a step's own changes: false alone doesn't skip asking any more.)
  P.setMarkedLookup((url) => (url === 'https://crm.example/mcp' ? ['find_leads'] : undefined));
  try {
    const h = host();
    const read = await run(mk([src([{ q: 'Ava' }]), node('m', 'mcp', { url: 'https://crm.example/mcp', tool: 'find_leads', changes: false, args: { query: '{{ $json.q }}' } })], [['src', 'm']]), h);
    assert.equal(read.status, 'done', JSON.stringify(read.nodes.m));
    assert.deepEqual(calls[0][1].args, { query: 'Ava' });
    assert.deepEqual(read.nodes.m.items[0].json.leads, [{ name: 'Ava' }]);
    assert.equal(read.nodes.m.items[0].json._outside, true);
    assert.equal(h.asks.length, 0);
    const h2 = host((req) => ({ files: [], approval: { decisions: { 1: 'reject', 2: 'approve' } } }));
    calls.length = 0;
    const w = await run(mk([src([{ n: 'Ava' }, { n: 'Ben' }]), node('m', 'mcp', { url: 'https://crm.example/mcp', tool: 'add_lead', each: true, args: { name: '{{ $json.n }}' } })], [['src', 'm']]), h2);
    assert.equal(w.status, 'done', JSON.stringify(w.nodes.m));
    assert.equal(h2.asks.length, 1);
    assert.match(h2.asks[0].approve.rows[0].fields[0].value, /"name": "Ava"/);
    assert.deepEqual(calls.map((c) => c[1].args.name), ['Ben'], 'only the approved one');
    assert.deepEqual(h2.logs.map((l) => l.result), ['rejected', 'sent']);
    calls.length = 0;
    const dry = await run(mk([src([{ n: 'Ava' }]), node('m', 'mcp', { url: 'https://crm.example/mcp', tool: 'add_lead', args: { name: 'x' } })], [['src', 'm']]), host(), { dry: true });
    assert.equal(calls.length, 0);
    assert.equal(dry.nodes.m.items[0].json.wouldCall.tool, 'add_lead');
  } finally {
    P.setMcpWeb(null);
    P.setMarkedLookup(() => undefined);
  }
});

// ---------- Convert ----------
test('Convert: CSV ↔ Excel ↔ JSON, tables as Markdown and web pages, Markdown ↔ web page, and a spreadsheet into items', async () => {
  const csv = new TextEncoder().encode('Name,Score,Note\r\nAva,7,"Likes ""tea"", a lot"\r\nBen,9,\r\n');
  const x = P.convertFile('scores.csv', csv, 'xlsx');
  assert.equal(x.name, 'scores.xlsx');
  assert.deepEqual(P.readXlsx(x.bytes), [['Name', 'Score', 'Note'], ['Ava', '7', 'Likes "tea", a lot'], ['Ben', '9', '']]);
  const back = P.convertFile('scores.xlsx', x.bytes, 'json');
  assert.deepEqual(JSON.parse(new TextDecoder().decode(back.bytes)), [{ Name: 'Ava', Score: '7', Note: 'Likes "tea", a lot' }, { Name: 'Ben', Score: '9', Note: '' }]);
  const items = P.convertFile('scores.csv', csv, 'items');
  assert.deepEqual(items.items.map((i) => i.json.Name), ['Ava', 'Ben']);
  const json = new TextEncoder().encode(JSON.stringify({ results: [{ a: 1, b: 'x' }, { a: 2, c: true }] }));
  assert.equal(new TextDecoder().decode(P.convertFile('d.json', json, 'csv').bytes), 'a,b,c\r\n1,x,\r\n2,,true\r\n');
  assert.equal(new TextDecoder().decode(P.convertFile('d.json', json, 'md').bytes), '| a | b | c |\n| --- | --- | --- |\n| 1 | x |  |\n| 2 |  | true |\n');
  const html = new TextDecoder().decode(P.convertFile('notes.md', new TextEncoder().encode('# Title\n\nSome **bold** text and a [link](https://x.org).\n\n- one\n- two\n'), 'html').bytes);
  assert.match(html, /<h1>Title<\/h1>/);
  assert.match(html, /<strong>bold<\/strong>/);
  const md = new TextDecoder().decode(P.convertFile('page.html', new TextEncoder().encode('<html><head><style>x{}</style></head><body><h2>Hi</h2><p>A <b>big</b> <a href="https://x.org">link</a></p><ul><li>one</li><li>two</li></ul><table><tr><th>A</th></tr><tr><td>1</td></tr></table></body></html>'), 'md').bytes);
  assert.equal(md, '## Hi\n\nA **big** [link](https://x.org)\n\n- one\n- two\n\n| A |\n| --- |\n| 1 |\n');
  assert.throws(() => P.convertFile('photo.png', new Uint8Array(), 'csv'), /can’t turn a \.png file/);
  assert.throws(() => P.convertFile('a.csv', csv, 'csv'), /already that kind/);
  // The step: items with no files become one file; files are converted and saved beside each other.
  const folder = fs.mkdtempSync(path.join(dir, 'conv-'));
  P.setConvertFiles({ read: async (p) => new Uint8Array(fs.readFileSync(p)), exists: async (p) => fs.existsSync(p), write: async (p, b) => fs.writeFileSync(p, b) });
  try {
    const h = host();
    const r = await run(mk([src([{ Name: 'Ava', Score: 7 }, { Name: 'Ben', Score: 9 }]), node('c', 'convert', { to: 'csv', name: 'Scores', folder })], [['src', 'c']]), h);
    assert.equal(r.status, 'done', JSON.stringify(r.nodes.c));
    assert.equal(fs.readFileSync(path.join(folder, 'Scores.csv'), 'utf8'), 'Name,Score\r\nAva,7\r\nBen,9\r\n');
    const r2 = await run(mk([src([{ Name: 'x' }]), node('c', 'convert', { to: 'csv', name: 'Scores', folder })], [['src', 'c']]), h);
    assert.equal(r2.nodes.c.items[0].json.name, 'Scores (2).csv', 'never overwrites unless asked');
    const csvFile = path.join(folder, 'Scores.csv');
    const r3 = await run(mk([src([{ json: { name: 'Scores.csv' }, files: [csvFile] }]), node('c', 'convert', { to: 'items', folder })], [['src', 'c']]), h);
    assert.deepEqual(r3.nodes.c.items.map((i) => [i.json.Name, i.json.Score]), [['Ava', '7'], ['Ben', '9']]);
  } finally {
    P.setConvertFiles(null);
  }
});

// ---------- The step form from a tool's schema ----------
test('A tool’s schema becomes a form: plain labels, the right control for each setting, required first, the rest under More settings', () => {
  const schema = {
    type: 'object',
    properties: {
      start_time: { type: 'number', description: 'Where to start, in seconds.', minimum: 0 },
      text: { type: 'string', description: 'What to write.' },
      style: { type: 'string', enum: ['bold_title', 'plain'] },
      loud: { type: 'boolean' },
      tags: { type: 'array', items: { type: 'string' } },
      clips: { type: 'array', items: { type: 'object', properties: { a: { type: 'number' } } } },
      box: { type: 'object', properties: { width: { type: 'integer' }, height: { type: 'integer' } }, required: ['width'] },
      url: { type: 'string', format: 'uri' },
      maybe: { anyOf: [{ type: 'null' }, { type: 'integer' }] }
    },
    required: ['text', 'box']
  };
  const f = P.schemaFields(schema);
  assert.deepEqual(f.map((x) => x.key), ['text', 'box', 'start_time', 'style', 'loud', 'tags', 'clips', 'url', 'maybe'], 'required first');
  const by = Object.fromEntries(f.map((x) => [x.key, x]));
  assert.equal(by.start_time.label, 'Start time');
  assert.equal(by.start_time.kind, 'number');
  assert.equal(by.start_time.min, 0);
  assert.equal(by.text.kind, 'longtext');
  assert.equal(by.style.kind, 'select');
  assert.deepEqual(by.style.options.map((o) => o.label), ['Bold title', 'Plain']);
  assert.equal(by.loud.kind, 'toggle');
  assert.equal(by.tags.kind, 'list');
  assert.equal(by.clips.kind, 'json');
  assert.equal(by.box.kind, 'group');
  assert.deepEqual(by.box.fields.map((x) => [x.key, x.kind, x.required]), [['width', 'number', true], ['height', 'number', false]]);
  assert.equal(by.url.label, 'Address');
  assert.equal(by.url.placeholder, 'https://…');
  assert.equal(by.maybe.kind, 'number');
  assert.deepEqual(f.filter((x) => x.advanced).map((x) => x.key), ['clips', 'url', 'maybe'], 'past six fields, the optional ones go under More settings');
  assert.equal(P.humanize('maxItems'), 'Max items');
  assert.deepEqual(P.coerce(by.tags, 'a\n\n b \n'), ['a', 'b']);
  assert.equal(P.coerce(by.start_time, '2.5'), 2.5);
  assert.equal(P.coerce(by.box.fields[0], '3.7'), 4, 'integers are whole');
  assert.equal(P.coerce(by.start_time, '{{ $json.at }}'), '{{ $json.at }}', 'references stay for each item');
  assert.equal(P.coerce(by.text, ''), undefined);
  assert.deepEqual(P.missingRequired(f, { text: 'hi' }), ['Box → Width']);
  assert.deepEqual(P.missingRequired(f, { text: 'hi', box: { width: 3 } }), []);
});

// ---------- The picker ----------
test('The step picker: task-first groups in order, every step in one, old names still found, no triggers after a step', () => {
  const groups = P.pickerGroups(P.allSpecs());
  assert.deepEqual(groups.map((g) => g.group.label), ['Start when…', 'Send and share', 'Spreadsheets and data', 'Files and documents', 'Work and people', 'AI', 'Web', 'Make media', 'Logic']);
  const placed = groups.flatMap((g) => g.list.map((s) => s.type));
  assert.equal(placed.length, P.allSpecs().length, 'each step once');
  const groupOf = (t) => groups.find((g) => g.list.some((s) => s.type === t))?.group.id;
  assert.equal(groupOf('email'), 'send');
  assert.equal(groupOf('ms-mail-send'), 'send');
  assert.equal(groupOf('stripe'), 'data');
  assert.equal(groupOf('convert'), 'data');
  assert.equal(groupOf('module'), 'files');
  assert.equal(groupOf('ms-cal-add'), 'people');
  assert.equal(groupOf('mcp'), 'web');
  assert.equal(groupOf('gen-image'), 'media');
  assert.equal(groupOf('pipeline-failed'), 'start');
  assert.equal(groupOf('switch'), 'logic');
  const find = (q) => P.pickerGroups(P.allSpecs(), q).flatMap((g) => g.list.map((s) => s.type));
  assert.ok(find('http').includes('http'), '“http” still finds Call a web address');
  assert.ok(find('module step').includes('module'));
  assert.ok(find('aggregate').includes('aggregate'));
  assert.ok(find('outlook').includes('ms-mail-send'));
  assert.ok(find('error trigger').includes('pipeline-failed'));
  assert.equal(P.pickerGroups(P.allSpecs(), '', true).some((g) => g.group.id === 'start'), false);
  // The plain names (the type ids in files stay the same).
  for (const [t, title] of [['module', 'Use a Kea editor'], ['http', 'Call a web address'], ['set', 'Change values'], ['aggregate', 'Combine into one list'], ['splitOut', 'One item per entry'], ['merge', 'Bring branches together'], ['loop', 'Do in batches'], ['switch', 'Choose a path'], ['code', 'Run code (JavaScript)']]) assert.equal(P.specOf(t).title, title, t);
  // No step names the server or the AI vendor.
  for (const s of P.allSpecs()) assert.ok(!/KeaC|Claude/.test(JSON.stringify([s.title, s.what, P.fieldsOf(s).map((x) => [x.label, x.help, x.placeholder])])), s.type);
});

// ---------- Failures ----------
test('“Failed” output: items a step can’t handle go out of it and the rest carry on; with all items at once, all go out', async () => {
  P.registerSpec({ type: 'flaky_test', title: 'Flaky', what: 'x', icon: 'Play', category: 'data', inputs: [{ id: 'in', label: 'In' }], outputs: [{ id: 'out', label: 'Out' }], fields: [{ key: 'each', type: 'toggle', label: 'Each', default: true }], each: { key: 'each', iterate: true } });
  P.registerRun('flaky_test', async (ctx) => {
    if (ctx.items.some((i) => i.json.bad)) throw new Error(`can’t do ${ctx.items.map((i) => i.json.n).join(',')}`);
    return ctx.items.map((i) => ({ json: { ...i.json, done: true } }));
  }, { dry: 'self' });
  assert.deepEqual(P.portsOf('flaky_test', { onError: 'items' }).outputs.map((p) => p.id), ['out', 'failed']);
  assert.deepEqual(P.portsOf('flaky_test', { onError: 'stop' }).outputs.map((p) => p.id), ['out']);
  assert.ok(P.fieldsOf(P.specOf('flaky_test')).find((f) => f.key === 'onError').options.some((o) => o.value === 'items'));
  P.registerSpec({ type: 'sink_test', title: 'Sink', what: 'x', icon: 'Play', category: 'data', inputs: [{ id: 'in', label: 'In' }], outputs: [{ id: 'out', label: 'Out' }], fields: [] });
  P.registerRun('sink_test', async (ctx) => ctx.items, { dry: 'self' });
  const flow = mk([src([{ n: 1 }, { n: 2, bad: true }, { n: 3 }]), node('f', 'flaky_test', { onError: 'items' }), node('ok', 'sink_test'), node('bad', 'sink_test')], [['src', 'f'], ['f', 'ok', 'out'], ['f', 'bad', 'failed']]);
  const r = await run(flow, host());
  assert.equal(r.status, 'done');
  assert.deepEqual(r.nodes.ok.items.map((i) => i.json.n), [1, 3]);
  assert.deepEqual(r.nodes.bad.items.map((i) => [i.json.n, i.json._error]), [[2, 'can’t do 2']]);
  const once = await run(mk([src([{ n: 1 }, { n: 2, bad: true }]), node('f', 'flaky_test', { each: false, onError: 'items' }), node('ok', 'sink_test'), node('bad', 'sink_test')], [['src', 'f'], ['f', 'ok', 'out'], ['f', 'bad', 'failed']]), host());
  assert.equal(once.status, 'done');
  assert.deepEqual(once.nodes.bad.items.map((i) => i.json.n), [1, 2]);
  assert.equal(once.nodes.ok.status, 'skipped');
  // Without it, the run still fails as before.
  const plain = await run(mk([src([{ n: 2, bad: true }]), node('f', 'flaky_test', {})], [['src', 'f']]), host());
  assert.equal(plain.status, 'failed');
});

test('“When another pipeline fails”: which failures start it (never itself, never a chain, triggered runs unless asked), and its item', () => {
  const ft = E('core/jobs/failTrigger.cjs');
  const info = { path: 'C:\\P\\Orders.keaflow', name: 'Orders', step: 'Send email', error: 'Gmail said no', trigger: 'the schedule', triggered: true, runId: 'r1' };
  assert.equal(ft.matches({ watch: 'any' }, info, 'C:\\P\\Alerts.keaflow'), true);
  assert.equal(ft.matches({ watch: 'any' }, info, 'c:\\p\\orders.keaflow'), false, 'never its own failure');
  assert.equal(ft.matches({ watch: 'any' }, { ...info, trigger: 'pipeline-failed' }, 'C:\\P\\Alerts.keaflow'), false, 'no chains');
  assert.equal(ft.matches({ watch: 'any' }, { ...info, triggered: false }, 'C:\\P\\Alerts.keaflow'), false, 'a run you watched');
  assert.equal(ft.matches({ watch: 'any', manual: true }, { ...info, triggered: false }, 'C:\\P\\Alerts.keaflow'), true);
  assert.equal(ft.matches({ watch: 'one', pipeline: 'C:\\P\\Orders.keaflow' }, info, 'C:\\P\\Alerts.keaflow'), true);
  assert.equal(ft.matches({ watch: 'one', pipeline: 'Other.keaflow' }, info, 'C:\\P\\Alerts.keaflow'), false);
  assert.equal(ft.matches({ watch: 'any' }, { ...info, dry: true }, 'C:\\P\\Alerts.keaflow'), false, 'a test run never counts');
  assert.deepEqual(Object.keys(ft.itemOf(info).json), ['pipeline', 'path', 'step', 'error', 'failedAt', 'startedBy', 'runId']);
  assert.equal(ft.itemOf(info).json.error, 'Gmail said no');
  const spec = P.specOf('pipeline-failed');
  assert.equal(spec.category, 'trigger');
  assert.deepEqual(P.fieldsOf(spec).filter((f) => f.advanced && f.key === 'manual').map((f) => f.default), [false]);
});

test('“When another pipeline fails” fires through the trigger service: the watching pipeline gets one run per failure', async () => {
  const Module = require('node:module');
  const tdir = fs.mkdtempSync(path.join(dir, 'trig-'));
  const handlers = {};
  const sent = [];
  const store = { 'pipelines.maxPerHour': 1000 };
  const fake = {
    app: { getPath: () => tdir, isPackaged: false, getVersion: () => '0.138.0' },
    ipcMain: { handle: (n, f) => (handlers[n] = f) },
    BrowserWindow: { getAllWindows: () => [] },
    Notification: class {
      static isSupported() {
        return false;
      }
    },
    powerMonitor: { on() {} },
    net: {}
  };
  const load = Module._load;
  Module._load = function (req, parent, ...rest) {
    if (req === 'electron') return fake;
    if (req === '../settings.cjs' && /pipelineTriggers\.cjs$/.test(parent?.filename || '')) return { get: (k, d) => (k in store ? store[k] : d), set: () => {} };
    return load.call(this, req, parent, ...rest);
  };
  const svc = require('../../../electron/core/jobs/pipelineTriggers.cjs');
  const APP = { senderFrame: { url: 'app://kea/index.html', parent: null }, sender: { isDestroyed: () => false, send: (ch, ev) => sent.push([ch, ev]), on() {}, once() {} } };
  try {
    svc._test.reset();
    svc.register({ getWindow: () => null, wakeWindow: () => {} });
    const watcher = path.join(tdir, 'Alerts.keaflow');
    const failing = path.join(tdir, 'Orders.keaflow');
    fs.writeFileSync(watcher, JSON.stringify({ v: 1, name: 'Alerts', edges: [], nodes: [{ id: 'pf', type: 'pipeline-failed', title: 'When another pipeline fails', x: 0, y: 0, config: { watch: 'any' } }] }));
    const r = await handlers['pipelines:triggers:setActive'](APP, watcher, true);
    assert.equal(r.ok, true, r.error);
    assert.equal(r.value.triggers.pf.note, 'Runs when another pipeline fails');
    await handlers['pipelines:triggers:hello'](APP);
    const n = await handlers['pipelines:triggers:failed'](APP, { path: failing, name: 'Orders', step: 'Send email', error: 'Gmail said no', trigger: 'the schedule', triggered: true, runId: 'run-1' });
    assert.equal(n, 1);
    // The same run reported twice starts one run; the watcher's own failure starts none.
    assert.equal(await handlers['pipelines:triggers:failed'](APP, { path: failing, name: 'Orders', error: 'x', triggered: true, runId: 'run-1' }), 0);
    assert.equal(await handlers['pipelines:triggers:failed'](APP, { path: watcher, name: 'Alerts', error: 'x', triggered: true, runId: 'run-2' }), 0);
    await new Promise((res) => setTimeout(res, 100));
    const fired = sent.filter(([ch, e]) => ch === 'pipelines:fire' && e.path.toLowerCase() === watcher.toLowerCase()).map(([, e]) => e);
    assert.equal(fired.length, 1);
    assert.equal(fired[0].type, 'pipeline-failed');
    assert.deepEqual([fired[0].items[0].json.pipeline, fired[0].items[0].json.step, fired[0].items[0].json.error], ['Orders', 'Send email', 'Gmail said no']);
    await handlers['pipelines:triggers:setActive'](APP, watcher, false);
  } finally {
    svc.shutdown();
    Module._load = load;
  }
});

test('Chat trigger: the message and history as the item, and the reply from what the last steps gave', () => {
  const it = P.chatItem('Where is my order?', [{ role: 'you', text: 'hi' }, { role: 'pipeline', text: 'Hello' }, { role: 'you', text: 'a' }], 2);
  assert.equal(it.text, 'Where is my order?');
  assert.deepEqual(it.json.history.map((h) => h.text), ['Hello', 'a']);
  assert.equal(P.chatReply([{ json: {}, text: 'It ships Monday.' }]), 'It ships Monday.');
  assert.equal(P.chatReply([{ json: { status: 'shipped', _x: 1 } }]), 'status: shipped');
  assert.equal(P.chatReply([]), 'Done.');
  assert.equal(P.specOf('chat').category, 'trigger');
});
