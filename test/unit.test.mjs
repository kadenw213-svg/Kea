// The parts that need no browser: the vault, the approval rules, the keys, the browser's switches, the channel's
// secret, the updater against a stand-in release, and getting Kea into Claude Code against a stand-in `claude`.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import net from 'node:net';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { scratch, cleanup, fakeSafe, ROOT } from './helpers.mjs';

const require = createRequire(import.meta.url);
const { makeVault, siteOf, matches, safeToFill } = require('../service/core/vault.cjs');
const { judge, question } = require('../service/core/approvals.cjs');
const { parseKeys, TOOLS, INSTRUCTIONS } = require('../service/core/tools.cjs');
const chrome = require('../service/core/chrome.cjs');
const cdp = require('../service/core/cdpPipe.cjs');
const channel = require('../service/core/channel.cjs');
const { makeUpdater, makeAutoUpdate, quiet, intact, installCommand, newer, CHECK_EVERY_MS, IDLE_MS } = require('../service/core/update.cjs');
const { register, refreshPlugin } = require('../service/core/register.cjs');
const uploads = require('../service/core/upload.cjs');

test('vault: saved encrypted, read back, listed without passwords', () => {
  const dir = scratch('vault');
  try {
    const v = makeVault({ file: () => path.join(dir, 'vault.bin'), safe: fakeSafe() });
    assert.deepEqual(v.sites(), []);
    v.save('https://www.example.com/login?x=1', 'pat', 'S3cret-pass!');
    v.save('accounts.example.org', 'pat@example.org', 'Other-pass9');
    assert.deepEqual(v.sites(), ['accounts.example.org', 'example.com']);
    assert.ok(!JSON.stringify(v.list()).includes('S3cret'));
    assert.ok(!fs.readFileSync(path.join(dir, 'vault.bin'), 'latin1').includes('S3cret-pass!'));
    // (A second vault object on the same file: what a restart reads.)
    const again = makeVault({ file: () => path.join(dir, 'vault.bin'), safe: fakeSafe() });
    assert.equal(again.secretFor('https://example.com/account').password, 'S3cret-pass!');
    assert.equal(again.secretFor('https://login.example.com/').username, 'pat', 'a host under the saved site');
    assert.equal(again.secretFor('https://example.com.evil.test/'), null);
    assert.equal(again.secretFor('https://notexample.com/'), null);
    assert.equal(again.secretFor('https://example.org/'), null, 'saved for accounts.example.org only');
    // (A changed password replaces the old one.)
    again.save('example.com', 'pat', 'New-pass-22');
    assert.equal(v.secretFor('https://example.com/').password, 'New-pass-22');
    assert.equal(v.list().length, 2);
    assert.equal(v.remove('example.com', 'pat'), 1);
    assert.equal(v.secretFor('https://example.com/'), null);
  } finally {
    cleanup(dir);
  }
});

test('vault: nothing is saved when Windows can’t protect it', () => {
  const dir = scratch('vault-off');
  try {
    const v = makeVault({ file: () => path.join(dir, 'vault.bin'), safe: { ...fakeSafe(), isEncryptionAvailable: () => false } });
    assert.throws(() => v.save('example.com', 'pat', 'x'), /won’t save/);
    assert.ok(!fs.existsSync(path.join(dir, 'vault.bin')));
  } finally {
    cleanup(dir);
  }
});

test('sites: what a sign-in belongs to, and where a password may be typed', () => {
  assert.equal(siteOf('https://WWW.Example.com:443/a'), 'example.com');
  assert.equal(siteOf('http://127.0.0.1:8123/login'), '127.0.0.1:8123');
  assert.equal(siteOf('file:///c:/x'), '');
  assert.ok(matches('127.0.0.1:8123', 'http://127.0.0.1:8123/x'));
  assert.ok(!matches('127.0.0.1:8123', 'http://127.0.0.1:9000/x'), 'another program on this PC is another site');
  assert.ok(safeToFill('https://example.com/'));
  assert.ok(safeToFill('http://localhost:3000/'));
  assert.ok(!safeToFill('http://example.com/'), 'never into a page that isn’t https');
});

const ctl = (o) => ({ ok: true, tag: 'button', type: 'submit', role: '', href: '', name: '', inForm: false, get: false, search: false, submits: false, sends: '', takesText: false, sig: '', dialog: '', cards: false, text: '', host: 'example.com', ...o });
test('approvals: what the person is asked about', () => {
  const kind = (o, opt) => (judge(ctl(o), opt) || {}).kind || '';
  // Purchases
  for (const name of ['Place order', 'Buy now', 'Pay $12.00', 'Subscribe', 'Complete purchase', 'Confirm and pay', 'Donate', 'Start free trial', 'Place your order']) assert.equal(kind({ name }), 'purchase', name);
  assert.equal(kind({ name: 'Continue', submits: true, inForm: true, cards: true, text: 'Order total: $40.00' }), 'purchase', 'a go-ahead button beside a card and a total');
  assert.equal(kind({ name: 'Continue', submits: true, inForm: true, text: 'Order total: $40.00\nVisa ending in 4242' }), 'purchase', 'a card the site has on file');
  for (const name of ['Add to cart', 'Cancel subscription', 'Manage membership', 'View order', 'Continue', 'Next', 'Sign in', 'Save']) assert.equal(kind({ name }), '', name);
  assert.equal(kind({ name: 'Apply', submits: true, inForm: true, cards: true, text: 'Order total: $40.00' }), '', 'a coupon');
  assert.equal(kind({ name: 'Checkout', tag: 'a', type: '', href: 'https://example.com/checkout' }), '', 'a link to the checkout page buys nothing yet');
  assert.equal(kind({ name: 'Buy now', tag: 'a', type: '', href: 'https://example.com/buy' }), 'purchase');
  // Messages
  for (const name of ['Send', 'Post', 'Publish', 'Reply', 'Send message', 'Post comment', 'Tweet', 'Send invite']) assert.equal(kind({ name }), 'message', name);
  for (const name of ['Send code', 'Save as draft', 'Save draft', 'Save', 'Search', 'Share', 'Schedule', 'Submit', 'Upload', 'Select files', 'Next']) assert.equal(kind({ name }), '', name);
  // (The last button of a post being made, in the box it is made in.)
  for (const name of ['Share', 'Schedule']) assert.equal(kind({ name, dialog: 'Create new reel Write a caption…' }), 'message', `${name} in the box a post is made in`);
  assert.equal(kind({ name: 'Share', submits: true, inForm: true }), 'message');
  assert.equal(kind({ name: 'Save draft', dialog: 'Create new reel' }), '', 'saving a draft shows nobody anything');
  assert.equal(kind({ tag: 'textarea', type: 'textarea', takesText: true, inForm: true, sends: 'Send' }, { enter: true }), 'message', 'Enter in a box whose form sends');
  assert.equal(kind({ tag: 'div', type: '', role: 'textbox', takesText: true, sig: 'Message #general' }, { enter: true }), 'message', 'Enter in a chat box');
  assert.equal(kind({ tag: 'input', type: 'search', takesText: true, inForm: true, search: true, get: true, sends: 'Search' }, { enter: true }), '', 'Enter in a search box');
  assert.equal(kind({ tag: 'input', type: 'text', takesText: true }, { enter: true }), '', 'Enter in an ordinary box');
  // Large deletes
  for (const name of ['Delete account', 'Delete this repository', 'Empty trash', 'Delete all', 'Permanently delete', 'Delete forever', 'Remove 25 items', 'Close account']) assert.equal(kind({ name }), 'delete', name);
  assert.equal(kind({ name: 'Delete', dialog: 'Delete this project? This cannot be undone.' }), 'delete', 'a confirm in a box that says it can’t be undone');
  assert.equal(kind({ name: 'Yes', dialog: 'Delete 340 files permanently?' }), 'delete');
  for (const name of ['Delete', 'Remove', 'Remove note', 'Delete row']) assert.equal(kind({ name }), '', name);
  assert.equal(kind({ name: 'OK', dialog: 'Your changes were saved.' }), '');
  // A box that only takes typing is never a press.
  assert.equal(kind({ name: 'Pay', tag: 'input', type: 'text' }), '');
  const a = judge(ctl({ name: 'Place order', text: 'Order total: $19.99' }));
  assert.match(question(a, ctl({ title: 'Checkout' })), /press “Place order” on example\.com\.\nThis looks like a purchase\.\nThe page says: Order total: \$19\.99\.\nPage: Checkout\nAllow it\?/);
});

test('keys', () => {
  assert.deepEqual(parseKeys('Enter'), { modifiers: 0, key: 'Enter', code: 'Enter', vk: 13, text: '\r' });
  assert.deepEqual(parseKeys('Control+A'), { modifiers: 2, key: 'A', code: 'KeyA', vk: 65, text: '' });
  assert.equal(parseKeys('Control+Shift+K').modifiers, 10);
  assert.equal(parseKeys('ctrl+s').code, 'KeyS');
  assert.equal(parseKeys('F2').vk, 113);
  assert.equal(parseKeys('ArrowDown').vk, 40);
  assert.equal(parseKeys('a').text, 'a');
  assert.equal(parseKeys('Control++').key, '+');
  assert.equal(parseKeys('Hyper+Q'), null);
  assert.equal(parseKeys('NotAKey'), null);
});

test('the browser is started with no disguise, on Kea’s own folder', () => {
  const driven = chrome.switches({ dir: 'C:\\x\\Browser\\Chrome', driven: true });
  assert.ok(driven.includes('--user-data-dir=C:\\x\\Browser\\Chrome'));
  assert.ok(driven.includes('--remote-debugging-pipe'), 'a pipe only Kea holds');
  const plain = chrome.switches({ dir: 'C:\\x', driven: false, url: 'https://accounts.google.com/' });
  assert.ok(!plain.some((s) => /remote-debugging/.test(s)), 'the plain window has no way in for a program');
  for (const s of [...driven, ...plain]) assert.doesNotMatch(s, /enable-automation|disable-blink-features|user-agent|headless|disable-web-security|no-sandbox|load-extension|remote-debugging-port/);
  // (No shipped file names one of those switches, changes a user agent or navigator.webdriver, or reads cookies.)
  const files = [];
  const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).forEach((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : /\.(cjs|js|ps1|cmd)$/.test(e.name) && files.push(path.join(d, e.name))));
  walk(path.join(ROOT, 'service'));
  walk(path.join(ROOT, 'plugin'));
  const banned = [/['"`]--enable-automation/, /['"`]--disable-blink-features/, /['"`]--user-agent/, /['"`]--headless/, /['"`]--disable-web-security/, /['"`]--no-sandbox/, /['"`]--load-extension/, /['"`]--remote-debugging-port/, /setUserAgentOverride/, /['"`]Emulation\./, /addScriptToEvaluateOnNewDocument/, /defineProperty\(\s*navigator/, /Network\.getCookies|Storage\.getCookies|Network\.getAllCookies/, /solveCaptcha|2captcha|anticaptcha/i];
  for (const f of files) {
    const s = fs.readFileSync(f, 'utf8');
    for (const re of banned) assert.doesNotMatch(s, re, `${path.relative(ROOT, f)} has ${re}`);
  }
  for (const m of cdp.ALLOWED) assert.doesNotMatch(m, /Cookie|Emulation|UserAgent|addScript|Fetch\.|Storage\./);
  assert.ok(chrome.needsPlain('https://accounts.google.com/v3/signin/identifier?x=1'));
  assert.ok(!chrome.needsPlain('https://accounts.google.com/signin/oauth/consent'));
  assert.ok(!chrome.needsPlain('https://example.com/signin'));
});

test('finding the browser: Chrome first, Edge when there is none', () => {
  const env = { ProgramFiles: 'C:\\PF', 'ProgramFiles(x86)': 'C:\\PF86', LOCALAPPDATA: 'C:\\L' };
  const edge = 'C:\\PF86\\Microsoft\\Edge\\Application\\msedge.exe';
  const chromeExe = 'C:\\PF\\Google\\Chrome\\Application\\chrome.exe';
  assert.deepEqual(chrome.find({ env, exists: (f) => f === edge, reg: () => '' }), { exe: edge, name: 'Edge' });
  assert.deepEqual(chrome.find({ env, exists: (f) => f === edge || f === chromeExe, reg: () => '' }), { exe: chromeExe, name: 'Chrome' });
  assert.equal(chrome.find({ env, exists: () => false, reg: () => '' }), null);
});

test('the channel: only a program with the secret is answered', async () => {
  const pipe = `\\\\.\\pipe\\kea-test-${process.pid}-${Date.now()}`;
  const server = await channel.serve({ pipe, token: 'right-secret-0123456789', hello: () => ({ version: 't' }), handle: async (m) => `did ${m}` });
  const talk = (first) =>
    new Promise((resolve) => {
      const s = net.connect(pipe);
      const w = channel.wire(s, async () => null);
      const closed = new Promise((r) => s.once('close', () => r(true)));
      w.request(first.method, first.params).then(
        async (r) => resolve({ hello: r, next: await w.request('anything').catch((e) => e.message), close: () => s.destroy() }),
        (e) => resolve({ error: e.message, closedAfter: closed })
      );
    });
  try {
    const ok = await talk({ method: 'hello', params: { token: 'right-secret-0123456789' } });
    assert.equal(ok.hello.version, 't');
    assert.equal(ok.next, 'did anything');
    ok.close();
    const wrong = await talk({ method: 'hello', params: { token: 'wrong-secret-0123456789' } });
    assert.match(wrong.error, /didn’t recognise/);
    assert.equal(await wrong.closedAfter, true);
    const skip = await talk({ method: 'tools/call', params: { name: 'vault_list' } });
    assert.match(skip.error, /didn’t recognise/, 'no call before hello');
  } finally {
    await server.close();
  }
});

test('updates: kea-update.json, a newer installer checked against its checksum', async () => {
  const dir = scratch('update');
  const installer = Buffer.from('MZ stand-in installer');
  const sum = crypto.createHash('sha512').update(installer).digest('base64');
  let feed = { version: '0.2.0', file: 'Kea-Setup.exe', sha512: sum };
  const asked = [];
  const server = http.createServer((req, res) => {
    asked.push(req.url);
    if (req.url === '/kea-update.json') return res.end(JSON.stringify(feed));
    if (req.url === '/Kea-Setup.exe') return res.end(installer);
    res.writeHead(404);
    res.end();
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    assert.ok(newer('0.10.0', '0.9.9') && !newer('0.1.0', '0.1.0') && !newer('0.1.0', '0.2.0'));
    const same = makeUpdater({ version: '0.2.0', dir: () => dir, base });
    assert.equal(await same.check(), null, 'the same version is not an update');
    const up = makeUpdater({ version: '0.1.0', dir: () => dir, base });
    const ready = await up.check();
    assert.equal(ready.version, '0.2.0');
    assert.deepEqual(fs.readFileSync(ready.file), installer);
    assert.ok(!asked.includes('/latest.yml'), 'never the file the old Kea app looks for');
    feed = { version: '0.3.0', file: 'Kea-Setup.exe', sha512: 'not-the-sum' };
    const bad = makeUpdater({ version: '0.1.0', dir: () => dir, base });
    assert.equal(await bad.check(), null, 'a download that doesn’t match its checksum is not installed');
    assert.ok(!fs.existsSync(path.join(dir, 'Kea-Setup-0.3.0.exe')));
    feed = { version: '0.3.0', file: '..\\evil.exe', sha512: sum };
    assert.equal(await makeUpdater({ version: '0.1.0', dir: () => dir, base }).check(), null);
  } finally {
    server.closeAllConnections();
    server.close();
    cleanup(dir);
  }
});

test('updates: installed only when Claude is leaving Kea alone, with nobody asked', async () => {
  const dir = scratch('autoupdate');
  const file = path.join(dir, 'Kea-Setup-0.2.0.exe');
  const bytes = Buffer.from('MZ stand-in installer');
  fs.writeFileSync(file, bytes);
  const sha512 = crypto.createHash('sha512').update(bytes).digest('base64');
  try {
    assert.equal(CHECK_EVERY_MS, 3 * 60 * 60_000, 'every three hours');
    // What "leaving Kea alone" is.
    const now = 10_000_000;
    assert.equal(quiet({ active: 0, lastCall: 0 }, now), true, 'never used');
    assert.equal(quiet({ active: 1, lastCall: now - 60 * 60_000 }, now), false, 'a tool call is running, however long ago it started');
    assert.equal(quiet({ active: 0, lastCall: now - IDLE_MS + 1000 }, now), false, 'a tool call a few minutes ago');
    assert.equal(quiet({ active: 0, lastCall: now - IDLE_MS }, now), true);
    assert.equal(quiet({ active: 0, lastCall: 0, person: true }, now), false, 'a window is open for the person');

    let use = { active: 1, lastCall: now };
    let clock = now;
    let ready = { version: '0.2.0', file, sha512 };
    const installed = [];
    const dropped = [];
    const updater = { check: async () => ready, drop: () => (dropped.push(ready.version), (ready = null)) };
    const auto = makeAutoUpdate({ updater, activity: () => use, install: async (r) => installed.push(r.version), triedFile: path.join(dir, 'tried.json'), now: () => clock });
    assert.equal(await auto.tick(), 'waiting', 'Claude is working in Kea');
    use = { active: 0, lastCall: now };
    clock = now + IDLE_MS - 1;
    assert.equal(await auto.tick(), 'waiting');
    assert.deepEqual(installed, []);
    clock = now + IDLE_MS;
    assert.equal(await auto.tick(), 'installing');
    assert.deepEqual(installed, ['0.2.0']);
    // The installer ran twice and Kea is still the old version: that release is left alone.
    assert.equal(await auto.tick(), 'installing');
    assert.equal(await auto.tick(), 'none');
    assert.deepEqual(installed, ['0.2.0', '0.2.0']);
    // A newer release is tried again; a file that no longer matches its checksum is never run.
    ready = { version: '0.3.0', file, sha512 };
    fs.appendFileSync(file, 'changed on disk');
    assert.equal(intact(ready), false);
    assert.equal(await auto.tick(), 'none');
    assert.deepEqual(installed, ['0.2.0', '0.2.0'], 'not run');
    assert.deepEqual(dropped, ['0.3.0']);
    assert.equal(await auto.tick(), 'none', 'nothing to install');

    // The times it looks: soon after starting, each minute while it waits for quiet, else every three hours.
    const waits = [];
    const results = ['waiting', 'none', 'installing'];
    const fake = makeAutoUpdate({
      updater: { check: async () => (results[0] === 'none' ? null : { version: '9.0.0', file, sha512: crypto.createHash('sha512').update(fs.readFileSync(file)).digest('base64') }) },
      activity: () => (results[0] === 'waiting' ? { active: 1 } : { active: 0, lastCall: 0 }),
      install: async () => {}
    });
    const pending = [];
    fake.watch({ timer: (fn, ms) => (waits.push(ms), pending.push(fn), {}) });
    for (let i = 0; i < 3; i++) {
      await pending.shift()();
      results.shift();
    }
    assert.deepEqual(waits, [30_000, 60_000, CHECK_EVERY_MS], 'after installing it stops looking: the service is ending');

    // How the installer is run: quietly, and the service is started again whether or not it worked.
    const run = installCommand('C:\\K\\updates\\Kea-Setup-0.2.0.exe', 'C:\\P\\Kea Connector.exe');
    assert.equal(run.command, 'cmd.exe');
    assert.equal(run.args.at(-1), '""C:\\K\\updates\\Kea-Setup-0.2.0.exe" /S & start "" "C:\\P\\Kea Connector.exe" --hidden"');
    assert.equal(run.options.detached, true);
  } finally {
    cleanup(dir);
  }
});

test('updates: the plugin in Claude Code follows the repository', async () => {
  const calls = [];
  const cc = (answers) => async (args) => (calls.push(args.join(' ')), answers[args.join(' ')] || { code: 1, out: 'unknown' });
  assert.equal(await refreshPlugin({ claude: '' }), 'no-claude');
  assert.equal(await refreshPlugin({ claude: 'c', run: cc({ 'plugin marketplace update kea': { code: 0, out: 'ok' }, 'plugin update kea@kea': { code: 0, out: 'kea is already at the latest version (abc)' } }) }), 'current');
  assert.deepEqual(calls, ['plugin marketplace update kea', 'plugin update kea@kea']);
  assert.equal(await refreshPlugin({ claude: 'c', run: cc({ 'plugin marketplace update kea': { code: 0, out: 'ok' }, 'plugin update kea@kea': { code: 0, out: 'Updated kea to def' } }) }), 'updated');
  assert.equal(await refreshPlugin({ claude: 'c', run: cc({ 'plugin marketplace update kea': { code: 1, out: 'offline' } }) }), 'failed');
  // (No version is pinned: Claude Code takes each commit of the repository as a new version of the plugin.)
  assert.equal(JSON.parse(fs.readFileSync(path.join(ROOT, 'plugin', '.claude-plugin', 'plugin.json'), 'utf8')).version, undefined);
  assert.equal(JSON.parse(fs.readFileSync(path.join(ROOT, '.claude-plugin', 'marketplace.json'), 'utf8')).plugins[0].version, undefined);
});

test('the release workflow: every push to main, a draft first, never latest.yml', () => {
  const y = fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'release.yml'), 'utf8');
  assert.match(y, /branches: \[main\]/);
  assert.match(y, /npm test/);
  assert.match(y, /gh release create "\$tag"[^\n]*--draft[^\n]* Kea-Setup\.exe kea-update\.json\r?\n/, 'only the installer and kea-update.json are attached');
  assert.match(y, /--draft=false --latest/);
});

test('upload: which files a page may be given', () => {
  const dir = scratch('uploadcheck');
  try {
    const home = path.join(dir, 'kea-home');
    fs.mkdirSync(path.join(home, 'Browser'), { recursive: true });
    fs.mkdirSync(path.join(dir, '.ssh'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'videos'), { recursive: true });
    for (const f of [path.join(home, 'vault.bin'), path.join(dir, '.ssh', 'id_ed25519'), path.join(dir, 'videos', 'a.mp4')]) fs.writeFileSync(f, 'x');
    assert.deepEqual(uploads.check([path.join(dir, 'videos', 'a.mp4')], home).files, [{ path: path.join(dir, 'videos', 'a.mp4'), size: 1 }]);
    assert.match(uploads.check([path.join(home, 'vault.bin')], home).error, /its own folder/);
    assert.match(uploads.check([path.join(dir, '.ssh', 'id_ed25519')], home).error, /a key or a browser’s profile/);
    assert.match(uploads.check([path.join(dir, 'videos')], home).error, /is a folder/);
    assert.match(uploads.check(['a.mp4'], home).error, /isn’t a full path/);
    assert.match(uploads.check([], home).error, /Give files/);
  } finally {
    cleanup(dir);
  }
  for (const m of ['DOM.setFileInputFiles', 'Page.setInterceptFileChooserDialog']) assert.ok(cdp.ALLOWED.has(m), m);
});

test('Claude Code: the plugin when it can be installed, the server added directly when it can’t, never both', async () => {
  const dir = scratch('register');
  const stateFile = path.join(dir, 'claude-code.json');
  try {
    // A stand-in `claude`: what it has installed, and whether the marketplace can be reached.
    const cc = { plugin: false, mcp: false, online: true, calls: [] };
    const run = async (args) => {
      cc.calls.push(args.join(' '));
      const a = args.join(' ');
      if (a === 'plugin list --json') return { code: 0, out: JSON.stringify(cc.plugin ? [{ id: 'kea@kea', enabled: true }] : []) };
      if (a.startsWith('plugin marketplace add')) return cc.online ? { code: 0, out: 'added' } : { code: 1, out: 'could not clone' };
      if (a.startsWith('plugin install kea@kea')) return ((cc.plugin = true), { code: 0, out: 'installed' });
      if (a.startsWith('mcp add --scope user kea')) return ((cc.mcp = true), { code: 0, out: 'added' });
      if (a === 'mcp remove --scope user kea') return ((cc.mcp = false), { code: 0, out: 'removed' });
      return { code: 1, out: 'unknown' };
    };
    const opts = { exe: 'C:\\Kea\\Kea Connector.exe', bridge: 'C:\\Kea\\bridge.cjs', stateFile, claude: 'claude.exe', run };
    assert.equal((await register({ ...opts, claude: '' })).state, 'no-claude');
    // Offline: the server is added directly, once.
    cc.online = false;
    assert.equal((await register(opts)).state, 'mcp');
    assert.ok(cc.mcp && !cc.plugin);
    assert.ok(cc.calls.some((c) => c === 'mcp add --scope user kea -e ELECTRON_RUN_AS_NODE=1 -- C:\\Kea\\Kea Connector.exe C:\\Kea\\bridge.cjs'));
    const n = cc.calls.filter((c) => c.startsWith('mcp add')).length;
    assert.equal((await register(opts)).state, 'mcp');
    assert.equal(cc.calls.filter((c) => c.startsWith('mcp add')).length, n, 'not added twice');
    // Online the next time: the plugin goes in and the direct server comes out.
    cc.online = true;
    assert.equal((await register(opts)).state, 'plugin');
    assert.ok(cc.plugin && !cc.mcp, 'the tools are there once');
    // The plugin already there (installed from Claude Code): nothing else is run.
    cc.calls.length = 0;
    assert.equal((await register(opts)).state, 'plugin');
    assert.deepEqual(cc.calls, ['plugin list --json']);
  } finally {
    cleanup(dir);
  }
});

test('the instructions and tools fit what Claude Code shows', () => {
  assert.ok(INSTRUCTIONS.length < 4000, 'Claude Code cuts instructions at 4,096 characters');
  for (const t of TOOLS) {
    assert.ok(t.description.length < 1000, t.name);
    assert.equal(t.inputSchema.type, 'object');
  }
  const snap = JSON.parse(fs.readFileSync(path.join(ROOT, 'plugin', 'server', 'snapshot.json'), 'utf8'));
  assert.deepEqual(snap.tools, TOOLS, 'run `npm run snapshot`');
  assert.equal(snap.instructions, INSTRUCTIONS);
});

test('social: what counts as the approved text, a comment’s id, the question for a batch', () => {
  const social = require('../service/core/social.cjs');
  assert.ok(social.sameText('Thanks for watching!', 'Thanks for watching!'));
  assert.ok(social.sameText('Thanks\u00a0for watching!\r\n', 'Thanks for watching!'), 'the spaces and line ends a page gives back');
  assert.ok(social.sameText('@dee.w Thanks for watching!', 'Thanks for watching!'), 'after the name a site puts in a reply box');
  assert.ok(!social.sameText('Thanks for watching! Subscribe!', 'Thanks for watching!'));
  assert.ok(!social.sameText('thanks for watching!', 'Thanks for watching!'));
  assert.ok(!social.sameText('Buy now @dee Thanks for watching!', 'Thanks for watching!'));
  assert.ok(!social.sameText('@dee @sam Thanks for watching!', 'Thanks for watching!'));
  assert.ok(!social.sameText('', ''));
  const items = [{ author: 'Mo', text: 'First!', link: '' }, { author: 'Mo', text: 'First!', link: '' }, { author: 'Lee', text: 'First!', link: '' }];
  const ids = social.idsFor('example.com', items);
  assert.equal(new Set(ids).size, 3);
  assert.match(ids[0], /^c[0-9a-f]{7}$/);
  assert.equal(ids[1], `${ids[0]}-2`);
  assert.deepEqual(social.idsFor('example.com', items), ids, 'the same list gives the same ids');
  assert.notEqual(social.idsFor('other.example', items)[0], ids[0]);
  for (const u of ['https://www.youtube.com/watch?v=abcdefghijk&t=3', 'https://youtu.be/abcdefghijk', 'https://www.youtube.com/shorts/abcdefghijk', 'https://studio.youtube.com/video/abcdefghijk/comments']) assert.equal(social.videoId(u), 'abcdefghijk', u);
  assert.equal(social.videoId('https://studio.youtube.com/channel/UC123/comments'), '');
  assert.equal(social.instagramCode('https://www.instagram.com/reel/Cabc123/'), 'Cabc123');
  const q = social.batchQuestion([{ heading: 'Reply on example.com to Mo, who wrote “First!”', text: 'Welcome' }, { heading: 'On example.com: a new post', text: 'Hello' }]);
  assert.match(q.message, /^Claude drafted 2 messages[^\n]*\n\n1\. Reply on example\.com to Mo, who wrote “First!”\n {3}“Welcome”\n2\. On example\.com: a new post\n {3}“Hello”$/);
  assert.deepEqual(Object.keys(q.schema.properties), ['send_1', 'send_2']);
  // (The API keys are kept under names no website can have: a sign-in is never typed from them.)
  for (const a of Object.values(social.APIS)) assert.match(a.vault, /\.invalid$/);
  const y = fs.readFileSync(path.join(ROOT, 'plugin', 'skills', 'social', 'SKILL.md'), 'utf8');
  assert.match(y, /approve_batch/);
  assert.match(y, /never on a timer/i);
});
