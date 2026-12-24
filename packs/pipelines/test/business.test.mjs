// Pipelines, the business steps (Kea 0.137): Send email, the Approve checkpoint, "Ask me before it sends", the chat
// posts and webhooks with secret web addresses, Document from a template, "When this pipeline fails, tell me" and the
// activity log. Nothing real is ever sent: Gmail is a fake, and the webhooks go to a local HTTP server.
//   node --test packs/pipelines/test/business.test.mjs
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const JSZip = require('jszip');

// ---------- Helpers ----------
const node = (id, type, config = {}) => ({ id, type, title: id, x: 0, y: 0, config: { ...P.defaultConfig(type), ...config } });
const mk = (nodes, edges) => ({ v: 1, name: 'Biz', nodes, edges: edges.map(([from, to, fromPort]) => ({ from, to, ...(fromPort ? { fromPort } : {}) })) });
const src = (list) => node('src', 'src_test', { rows: { list } });
const PEOPLE = [
  { Name: 'Ava Brooks', Email: 'ava@example.com', Plan: 'Gold' },
  { Name: 'Ben Ortiz', Email: 'ben@example.com', Plan: 'Silver' }
];
/** A fake app: what was sent, what was logged, what the person was asked (and how they answer). */
function fakeApp(answer = (req) => ({ files: [], approval: { decisions: Object.fromEntries(req.approve.rows.map((r) => [r.key, 'approve'])) } })) {
  const app = { emails: [], posts: [], logs: [], asks: [], fail: null };
  P.setOutbound({
    email: async (m) => {
      if (app.fail && app.fail(m)) throw new Error('Gmail said no');
      app.emails.push(m);
      return { id: `m${app.emails.length}` };
    },
    post: async (a) => {
      app.posts.push(a);
      return { status: 200 };
    },
    log: async (entries) => void app.logs.push(...entries)
  });
  app.host = {
    tabId: 't',
    folder: path.join(os.tmpdir(), 'kea-biz-out'),
    ask: async (req) => {
      app.asks.push(req);
      return answer(req);
    },
    opened() {},
    onStop() {}
  };
  return app;
}
const run = (flow, app, opts = {}) => P.executeFlow({ flow, execId: opts.execId || `e${Math.random()}`, trigger: 'manual', host: app.host, stopped: () => false, sleep: async () => {}, ...opts });

// ---------- Connections: the secret web address ----------
let server;
const hits = [];
let reply = 200;
before(async () => {
  server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      hits.push({ url: req.url, body: JSON.parse(body || '{}'), type: req.headers['content-type'] });
      res.writeHead(reply, { 'content-type': 'text/plain' });
      res.end(reply === 200 ? 'ok' : 'no_service');
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
});
after(() => server?.close());

// ---------- The email itself (main process) ----------
test('the email message: headers, Cc/Bcc/Reply-To, UTF-8 subject, attachments, and the 20 MB limit', async () => {
  const { _test, makeOutbound } = require('../../../electron/core/connect/outbound.cjs');
  const plain = _test.buildMessage({ to: ['ava@x.org'], cc: ['c@x.org'], bcc: ['b@x.org'], replyTo: 'r@x.org', subject: 'Héllo', body: 'Line 1\nLine 2', html: false }).toString();
  assert.match(plain, /^To: ava@x\.org\r\nCc: c@x\.org\r\nBcc: b@x\.org\r\nReply-To: r@x\.org\r\nSubject: =\?UTF-8\?B\?/);
  assert.match(plain, /Content-Type: text\/plain; charset=UTF-8/);
  assert.ok(plain.includes(Buffer.from('Line 1\r\nLine 2').toString('base64')));
  assert.throws(() => _test.buildMessage({ to: ['nope'], subject: 'x' }), /To: “nope” isn’t an email address/);
  assert.throws(() => _test.buildMessage({ to: [], subject: 'x' }), /no one to send to/);
  const withFile = _test.buildMessage({ to: ['a@x.org'], subject: 'R', body: '<b>Hi</b>', html: true, files: [{ name: 'report.pdf', data: Buffer.from('%PDF-1.4') }] }).toString();
  assert.match(withFile, /Content-Type: multipart\/mixed; boundary="kea_/);
  assert.match(withFile, /Content-Type: text\/html; charset=UTF-8/);
  assert.match(withFile, /Content-Type: application\/pdf; name="report\.pdf"\r\nContent-Disposition: attachment; filename="report\.pdf"/);
  assert.ok(withFile.includes(Buffer.from('%PDF-1.4').toString('base64')));
  assert.throws(() => _test.readFiles(['a', 'b'], () => Buffer.alloc(11 * 1024 * 1024)), /bigger than 20 MB/);
  assert.throws(() => _test.readFiles(['C:\\nope\\gone.pdf'], () => { throw new Error('ENOENT'); }), /can’t find the file to attach: gone\.pdf/);
  // Sending goes to Gmail with a fresh token (a fake here: nothing real is sent).
  const sent = [];
  const o = makeOutbound({ token: async () => 'tok', gmail: async (raw, t) => (sent.push([raw.toString(), t]), { id: 'g1' }), address: () => ({}), request: async () => ({}), readFile: () => Buffer.from('data') });
  assert.deepEqual(await o.email({ to: ['a@x.org'], subject: 'S', body: 'B', attachments: ['C:\\f\\notes.txt'] }), { id: 'g1' });
  assert.equal(sent[0][1], 'tok');
  assert.match(sent[0][0], /filename="notes\.txt"/);
  assert.match(_test.serviceError(429, '', 'hooks.slack.com'), /Slack says too many posts/);
});

// ---------- Document from a template ----------
async function docx(paragraphsXml) {
  const zip = new JSZip();
  zip.file('[Content_Types].xml', '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>');
  zip.file('word/document.xml', `<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${paragraphsXml}</w:body></w:document>`);
  zip.file('word/header1.xml', '<w:hdr xmlns:w="x"><w:p><w:r><w:t>Invoice for {{Name}}</w:t></w:r></w:p></w:hdr>');
  return zip.generateAsync({ type: 'uint8array' });
}
const textOf = async (bytes, part = 'word/document.xml') => {
  const xml = await (await JSZip.loadAsync(bytes)).file(part).async('string');
  return [...xml.matchAll(/<w:t[^>]*>([^<]*)<\/w:t>|<w:br\/>/g)].map((m) => (m[1] === undefined ? '\n' : m[1].replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&'))).join('');
};
