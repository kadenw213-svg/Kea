// Ad pipelines end to end (stress test 2026-12-09): the pipelines Kea's AI builder made for the ad jobs in
// packs/pipelines/test/ads-bench.json (pipelines.mjs --bench … --out <dir>) are run whole in the app harness
// (packs/pipelines/test/appHarness.mjs: the real engine, runner, steps and main-process code), with:
//   - media from the stand-in providers (packs/pipelines/test/fakeProviders.cjs) through Kea's real Generate code
//     (electron/core/tools/builtin/generate/), behind a fault proxy that can answer 429, 500, a rejected prompt or hang;
//   - AI text from the owner's Claude plan (claude -p, no API key, as pipelines.mjs does), or the harness's stand-in
//     AI with --stub-ai;
//   - a stand-in shop site (product and sale pages), web search and web agent (canned results, labelled), and the person
//     answering every question the run asks (forms, files, picks, approvals), optionally after a delay;
//   - Assemble video measured instead of driven (the video editor isn't in Node): the edit plan Kea would hand the
//     editor, from the real assemblePlan, with each file's real length.
// Every AI request's usage is logged (input, cache read, cache write, output, turns, time), per run and per step type.
//   node scripts/ai-eval/adsRun.mjs --builds <dir> [--only id,id] [--rep 1] [--mode test,real] [--stub-ai]   (or --templates --out <dir> [--only creator-tiktok] [--reps 1])
//        [--judge] [--out <dir>] [--scenario <name>]
// Results: <out>/runs/<case>-<mode>.json and <out>/runs.md.
import { outPath } from '../harnessOut.cjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { spawn, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../..');
const arg = (k, d) => {
  const i = process.argv.indexOf(`--${k}`);
  return i > 0 ? process.argv[i + 1] : d;
};
const has = (k) => process.argv.includes(`--${k}`);

// ---------- The owner's Claude plan (as pipelines.mjs) ----------
function findClaude() {
  if (process.env.CLAUDE_BIN) return process.env.CLAUDE_BIN;
  const home = os.homedir();
  const tries = [path.join(process.env.APPDATA || '', 'npm', 'node_modules', '@anthropic-ai', 'claude-code', 'bin', 'claude.exe'), path.join(home, '.local', 'bin', 'claude.exe'), path.join(home, '.local', 'bin', 'claude')];
  for (const f of tries) if (fs.existsSync(f)) return f;
  const w = spawnSync(process.platform === 'win32' ? 'where' : 'which', ['claude'], { encoding: 'utf8' });
  const hit = String(w.stdout || '').split(/\r?\n/).find((l) => l && !/\.cmd$/i.test(l) && fs.existsSync(l));
  if (hit) return hit;
  throw new Error('Claude Code (claude) wasn’t found.');
}
let claudeBin = null;
function planEnv() {
  const env = { ...process.env, ENABLE_CLAUDEAI_MCP_SERVERS: 'false' };
  for (const k of ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'CLAUDECODE', 'CLAUDE_CODE_ENTRYPOINT', 'CLAUDE_CODE_SSE_PORT']) delete env[k];
  return env;
}
export class LimitError extends Error {}
let slots = Number(arg('ai-par', 4));
const waiting = [];
async function slot(fn) {
  if (slots <= 0) await new Promise((r) => waiting.push(r));
  slots--;
  try {
    return await fn();
  } finally {
    slots++;
    waiting.shift()?.();
  }
}
const modelOf = (m) => (/opus/i.test(m || '') ? 'claude-opus-5-5' : /haiku/i.test(m || '') ? 'claude-haiku-5-5' : 'claude-sonnet-5-5');
/** One text request on the plan. Resolves { text, data, usage, ms, turns, model }. */
export async function claudeText({ system, prompt, model, schema, effort = 'low' }) {
  return slot(async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kea-ads-ai-'));
    try {
      const args = ['-p', '--output-format', 'json', '--model', modelOf(model), '--system-prompt', system || 'Answer the request.', '--tools', '', '--permission-mode', 'dontAsk', '--setting-sources', 'project', '--strict-mcp-config', '--no-session-persistence', '--effort', effort];
      if (schema) args.push('--json-schema', JSON.stringify(schema));
      const t0 = Date.now();
      const { out, err } = await new Promise((resolve, reject) => {
        const child = spawn((claudeBin ||= findClaude()), args, { cwd: dir, env: planEnv(), windowsHide: true });
        let out = '';
        let err = '';
        const timer = setTimeout(() => child.kill(), 10 * 60_000);
        child.stdout.on('data', (d) => (out += d));
        child.stderr.on('data', (d) => (err += d));
        child.on('error', reject);
        child.on('close', () => (clearTimeout(timer), resolve({ out, err })));
        child.stdin.on('error', () => {});
        child.stdin.end(prompt);
      });
      const line = out.trim().split(/\r?\n/).reverse().find((l) => l.startsWith('{'));
      let r = null;
      try {
        r = JSON.parse(line || '');
      } catch {}
      if (/usage limit|limit reached|hit your limit|resets at/i.test(r?.result || `${err}${out}`) && (!r || r.is_error)) throw new LimitError(String(r?.result || err || out).slice(0, 300));
      if (!r || r.is_error) throw new Error(`Claude Code: ${String(r?.result || err || out).slice(0, 300)}`);
      return { text: String(r.result || ''), data: r.structured_output || null, usage: r.usage || {}, ms: Date.now() - t0, turns: r.num_turns || 1, model: modelOf(model), cost: r.total_cost_usd || 0 };
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
}

// ---------- What the person gives each job ----------
export const INPUTS = {
  'ad-video-product-page': { text: 'https://shop.example.com/products/trail-bottle' },
  'ad-insta-five-images': { text: 'Bean Club coffee subscription: $18/month, fresh roasted beans delivered every 2 weeks, pick your roast, skip or cancel anytime.' },
  'ad-ugc-talking-head': { text: 'Glow serum: vitamin C serum, $32, visible results in 2 weeks, fragrance-free, for all skin types.' },
  'ad-radio-spot': { text: "Rosa's Pizza: Tuesday 2-for-1 large pizzas, 14 Elm St, open 11 to 10, call 555-0142." },
  'ad-launch-campaign': { text: 'Strider 2 running shoe: 18% lighter than Strider 1, new foam midsole, recycled knit upper, $139, launches January 15.' },
  'ad-ab-variants': { text: 'Pawsh dog grooming: full groom from $45, nail trims $12, gentle handlers, book online, 2 locations in Denver.' },
  'ad-localise-three': { text: 'Tired of soggy lunches? FreshBox meal kits arrive cold, crisp and ready in 15 minutes. Your first box is 50% off. FreshBox: dinner, sorted.' },
  'ad-brand-guide': { text: 'Autumn sale: 20% off everything, Oct 1–15.', files: ['brand'] },
  'ad-weekly-refresh': { text: '' },
  'ad-vague': { text: 'An ad for my product.' },
  'ad-bakery-cheap': { text: 'Crumb & Co bakery: sourdough loaves, cinnamon rolls on Saturdays, croissants, 7am to 2pm, 220 Pine St.' },
  'ad-cinematic-ebike': { text: 'Volt One electric bike: 80 km range, 22 kg, belt drive, matte sage green, $2,400.' },
  'ad-edit-hooks-first': { text: 'Our new cold brew concentrate, Night Owl: makes 16 cups, $24, smooth and low-acid.' },
  'ad-podcast-host-read': { text: 'FreshBox meal kits: 15-minute dinners, cold-packed, 50% off the first box with code SAM50.' },
  'ad-photo-to-clips': { text: 'Handmade speckled stoneware mug, 350 ml, $28.', files: ['photo'] }
};

// ---------- The stand-in shop site ----------
const PRODUCT = `<!doctype html><html><head><title>Trail Bottle 750 ml – Ridgeline Outfitters</title>
<meta property="og:title" content="Trail Bottle 750 ml"><meta property="og:description" content="Insulated steel bottle that keeps water cold for 24 hours. Leak-proof flip cap, fits every cup holder.">
<script type="application/ld+json">{"@context":"https://schema.org","@type":"Product","name":"Trail Bottle 750 ml","description":"Double-wall insulated stainless steel bottle. Cold 24 h, hot 12 h. Leak-proof one-hand flip cap. 340 g. Fits car cup holders. Lifetime warranty.","brand":{"@type":"Brand","name":"Ridgeline"},"offers":{"@type":"Offer","price":"34.00","priceCurrency":"USD","availability":"https://schema.org/InStock"},"aggregateRating":{"@type":"AggregateRating","ratingValue":"4.8","reviewCount":"1312"}}</script>
</head><body><main><h1>Trail Bottle 750 ml</h1><p class="price">$34.00</p><p>Double-wall insulated stainless steel. Cold for 24 hours, hot for 12. A leak-proof flip cap you can open with one hand. Colours: Summit Blue, Moss, Sandstone.</p><ul><li>340 g</li><li>Fits car cup holders</li><li>Lifetime warranty</li></ul><section class="reviews"><p>“Took it up Longs Peak, still had ice at the top.” – Dana</p></section></main></body></html>`;
const SALE = `<!doctype html><html><head><title>This week's sale – Ridgeline Outfitters</title></head><body><main><h1>On sale this week</h1>
<div class="product"><h2 class="name">Trail Bottle 750 ml</h2><span class="price">$27.20</span><span class="was">$34.00</span><a href="/products/trail-bottle">View</a></div>
<div class="product"><h2 class="name">Ridge Daypack 22 L</h2><span class="price">$71.20</span><span class="was">$89.00</span><a href="/products/daypack">View</a></div>
<div class="product"><h2 class="name">Merino Trail Socks (3 pack)</h2><span class="price">$25.60</span><span class="was">$32.00</span><a href="/products/socks">View</a></div>
<div class="product"><h2 class="name">Headlamp 400</h2><span class="price">$31.20</span><span class="was">$39.00</span><a href="/products/headlamp">View</a></div>
</main></body></html>`;
export async function shopServer({ hugePage = false } = {}) {
  const hits = [];
  const server = http.createServer((req, res) => {
    hits.push(req.url);
    const page = /sale/.test(req.url) ? SALE : /robots/.test(req.url) ? null : PRODUCT;
    if (page === null) return res.writeHead(404).end();
    const body = hugePage ? page.replace('</main>', `<section>${'<p>Lorem ipsum trail filler text for a long page. </p>'.repeat(40000)}</section></main>`) : page;
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(body);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { base: `http://127.0.0.1:${server.address().port}`, hits, close: () => new Promise((r) => server.close(r)) };
}

// ---------- The fault proxy in front of the stand-in providers ----------
/** rules: [{ match: RegExp on "METHOD /path", status?, body?, hang?, times? }]: the first matching rule answers instead of the provider. */
export async function faultProxy(target) {
  const rules = [];
  const log = [];
  const hung = new Set();
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const key = `${req.method} ${req.url}`;
      const rule = rules.find((r) => r.match.test(key) && (r.times === undefined || r.times > 0));
      log.push({ key, fault: rule ? rule.status || 'hang' : null });
      if (rule) {
        if (rule.times !== undefined) rule.times--;
        if (rule.hang) return void hung.add(res);
        res.writeHead(rule.status, { 'content-type': 'application/json', ...(rule.headers || {}) });
        return res.end(JSON.stringify(rule.body || { error: { message: `stand-in fault ${rule.status}` } }));
      }
      const u = new URL(target);
      const p = http.request({ host: u.hostname, port: u.port, method: req.method, path: req.url, headers: { ...req.headers, host: u.host } }, (pr) => {
        res.writeHead(pr.statusCode, pr.headers);
        pr.pipe(res);
      });
      p.on('error', () => res.writeHead(502).end());
      p.end(Buffer.concat(chunks));
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return {
    base: `http://127.0.0.1:${server.address().port}`,
    rules,
    log,
    close: () =>
      new Promise((r) => {
        for (const h of hung) h.destroy();
        server.closeAllConnections?.();
        server.close(r);
      })
  };
}

// ---------- The app, wired up ----------
export async function makeAdsApp({ realAi = true, usage, scratch, fakeBase } = {}) {
  const { makeApp, ai } = await import('../../packs/pipelines/test/appHarness.mjs');
  const { bundleWith, src } = await import('../../packs/pipelines/test/stubBundle.mjs');
  const app = await makeApp({ dir: scratch });
  const K = app.K;
  const G = require(path.join(root, 'electron/core/tools/builtin/generate/index.cjs'));
  const ghttp = require(path.join(root, 'electron/core/tools/builtin/generate/http.cjs'));
  const cred = require(path.join(root, 'electron/core/connect/credAdapter.cjs'));
  const fakeP = require(path.join(root, 'packs/pipelines/test/fakeProviders.cjs'));
  // (fakeBase: another process's stand-in providers, for a "restarted Kea" sharing them.)
  const fake = fakeBase ? { calls: [], state: {}, close: async () => {} } : await fakeP.start({ polls: 1 });
  const proxy = fakeBase ? { base: fakeBase, rules: [], log: [], close: async () => {} } : await faultProxy(fake.base);
  ghttp.setFakeBase(proxy.base);
  G._useBookFile(path.join(app.dir, 'gen-jobs.json'));
  const titles = { elevenlabs: 'ElevenLabs', openai: 'OpenAI', stability: 'Stability AI', fal: 'fal.ai', replicate: 'Replicate', gemini: 'Google Gemini', runway: 'Runway', kling: 'Kling', luma: 'Luma', heygen: 'HeyGen', hedra: 'Hedra', higgsfield: 'Higgsfield', ideogram: 'Ideogram', recraft: 'Recraft', sync: 'sync.so' };
  const store = Object.fromEntries(Object.entries(titles).map(([p, t]) => [`${t} key`, { value: fakeP.KEYS[p], hosts: ['127.0.0.1'] }]));
  cred._setStoreForTests(store);
  const shop = await shopServer();
  const hook = await (await import('../../packs/pipelines/test/appHarness.mjs')).standInServer();
  for (const n of ['Shop Slack', 'Slack', 'Marketing Slack', 'My Slack']) app.api.credentials[n] = { url: `${hook.base}/hook`, host: new URL(hook.base).host };
  // (Open in Kea's "show the file": nothing to show in Node.)
  app.api.addRecent = async () => true;
  app.api.openPath = async () => true;
  // Generate: the real main-process code.
  app.api.pipelinesGen = async (op, args = {}) => {
    try {
      if (op === 'submit') return await G.submit(args);
      if (op === 'wait') return await G.wait({ ...args, pollMs: 30 });
      if (op === 'stop') return G.stop(String(args.run || ''));
      if (op === 'probe') return G.probe(args.path);
      if (op === 'unclaim') return G.unclaim(args.ids);
      if (op === 'jobs') return G.list();
      return { error: `Unknown generate operation “${op}”.` };
    } catch (e) {
      return { error: String(e?.message || e).replace(/^Error: /, '') };
    }
  };
  // The shop's addresses go to the stand-in shop; nothing else outside this PC is reached.
  const web0 = app.api.pipelinesWeb;
  const local = (u) => String(u).replace(/^https?:\/\/(www\.)?shop\.example\.com/i, shop.base);
  app.api.pipelinesWeb = (op, a = {}) => web0(op, { ...a, ...(a.url ? { url: local(a.url) } : {}), ...(Array.isArray(a.urls) ? { urls: a.urls.map(local) } : {}), render: false, allowLocal: true, gapMs: 0, robots: false });
  // The AI: the owner's plan (or the stand-in), each request logged.
  const log = (feature, model, r) => usage?.push({ feature, model: r.model || model, ms: r.ms || 0, turns: r.turns || 1, input: r.usage?.input_tokens || 0, cacheRead: r.usage?.cache_read_input_tokens || 0, cacheWrite: r.usage?.cache_creation_input_tokens || 0, output: r.usage?.output_tokens || 0, promptChars: r.promptChars || 0 });
  if (realAi) {
    app.api.assistant.send = async (_id, req) => {
      app.api.log.push('ai');
      // (Messages whose content is a list of blocks, as the Director steps send: their text blocks. 2026-12-10.)
      const prompt = (req.messages || []).map((m) => (typeof m.content === 'string' ? m.content : Array.isArray(m.content) ? m.content.filter((b) => b?.type === 'text').map((b) => b.text).join('\n') : '')).join('\n');
      const schema = req.tools?.[0]?.input_schema;
      try {
        const r = await claudeText({ system: req.system, prompt, model: req.model, schema });
        log(req.tags?.feature || 'preset', req.model, { ...r, promptChars: (req.system || '').length + prompt.length });
        const content = [];
        if (schema && r.data) content.push({ type: 'tool_use', name: 'give_result', input: r.data });
        else content.push({ type: 'text', text: r.text });
        return { content, model: r.model, usage: { input_tokens: r.usage.input_tokens || 0, output_tokens: r.usage.output_tokens || 0 } };
      } catch (e) {
        if (e instanceof LimitError) throw e;
        return { error: String(e?.message || e) };
      }
    };
    // (The AI step: its chat, without the editor tools Kea gives it. The harness's assistant stand-in calls this.)
    globalThis.__keaAsk = async (req) => {
      app.api.log.push('ai');
      try {
        const system = 'You are the AI step of a Kea pipeline. Do the job in the request and answer with the result only: no preamble, no notes about tools, no questions.';
        const r = await claudeText({ system, prompt: req.prompt, model: req.model, effort: 'medium' });
        log(req.feature || 'ai', req.model, { ...r, promptChars: system.length + String(req.prompt).length });
        return { text: r.text };
      } catch (e) {
        if (e instanceof LimitError) throw e;
        return { error: String(e?.message || e) };
      }
    };
  } else {
    // (The harness's stand-in AI, with ad-shaped answers so the media steps get scripts and notes.)
    ai.answer = (req) => {
      if (req.schema) {
        const data = {};
        for (const [k, p] of Object.entries(req.schema.properties || {})) data[k] = p.enum ? p.enum[0] : p.type === 'number' || p.type === 'integer' ? 3 : p.type === 'boolean' ? true : p.type === 'array' ? ['Bright studio shot of the product', 'Lifestyle shot outdoors', 'Close-up detail'] : `${k}: stand-in`;
        return { data };
      }
      return { text: 'Hook: You need this.\n[B-roll: close-up of the product on a wooden table]\nIt does the thing.\n[B-roll: a person using it outdoors]\nGet yours today.\n[B-roll: the product with the logo]' };
    };
  }
  // ---------- Stand-ins for what needs the real app, each labelled in the run ----------
  const asm = await bundleWith(`export { assemblePlan, roleOfFile } from '${src('packs/pipelines/lib/genSpecs.ts')}';`, {});
  const plans = [];
  K.registerRun('gen-assemble', async (ctx) => {
    const files = ctx.items.flatMap((i) => (i.files || []).map((p) => ({ p, role: asm.roleOfFile(p, i.json || {}), seconds: Number(i.json?.seconds) || 0 }))).filter((f) => f.role);
    if (!files.length) throw new Error('Nothing to assemble came in: link the Voice-over, Image, Music or Video clip steps (or files) to this step.');
    const media = files.map((f, k) => {
      const ext = f.p.split('.').pop().toLowerCase();
      const kind = /png|jpe?g|webp|svg/.test(ext) ? 'image' : /mp4|mov|webm/.test(ext) ? 'video' : 'audio';
      const seconds = kind === 'image' ? 0 : f.seconds || G.probe(f.p).seconds || 0;
      return { id: `m${k + 1}`, path: f.p, kind, role: f.role, duration: seconds, hasAudio: kind === 'audio' };
    });
    const { plan, summary } = asm.assemblePlan(media, { aspect: ctx.config.aspect, kenBurns: ctx.config.kenBurns, imageSeconds: ctx.config.imageSeconds, musicDb: ctx.config.musicDb, duck: ctx.config.duck, sfxDb: ctx.config.sfxDb, captions: ctx.config.captions, fadeOut: ctx.config.fadeOut });
    plans.push({ node: ctx.node.id, media: media.map(({ role, kind, duration }) => ({ role, kind, duration })), summary, plan });
    ctx.step(`(Harness: the edit plan Kea would hand the video editor.) ${JSON.stringify(summary)}`);
    const sound = ctx.config.export && ['wav', 'm4a'].includes(ctx.config.exportAs);
    const out = path.join(ctx.folder, `${(ctx.config.name || ctx.flow.name || 'Assembled').replace(/[<>:"/\\|?*]/g, '_')}.${sound ? 'wav' : 'mp4'}`);
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(out, sound ? fakeP.wav(summary.duration || 5) : fakeP.mp4(summary.duration || 5));
    plans[plans.length - 1].exportAs = sound ? ctx.config.exportAs : ctx.config.export ? 'mp4' : 'project';
    return [{ json: { video: out, ...summary, aspect: ctx.config.aspect || '9:16', harness: true }, files: [out] }];
  });
  K.registerRun('module', async (ctx) => {
    ctx.step('(Harness: Kea editor steps run only in the app; the file is passed on.)');
    return ctx.items;
  });
  K.registerRun('search', async (ctx) => {
    ctx.step('(Harness: canned search results.)');
    const q = String(ctx.config.query || '');
    return [
      { json: { title: 'Nike Pegasus 42 launch: “Run your way”', url: 'https://example.com/a', snippet: 'Nike leads with everyday comfort and community runs; UGC try-on videos.', query: q } },
      { json: { title: 'Hoka Clifton 11 ads lean on cushioning', url: 'https://example.com/b', snippet: 'Hoka shows slow-motion foam compression and real runner testimonials.', query: q } },
      { json: { title: 'Brooks Ghost 17: weight-saving claims', url: 'https://example.com/c', snippet: 'Brooks compares grams saved; athletes in short 9:16 clips.', query: q } }
    ];
  });
  K.registerRun('webagent', async (ctx) => {
    ctx.step('(Harness: canned web agent answer.)');
    return [{ json: { summary: true }, text: 'Competitors: Nike Pegasus 42 (community, UGC try-ons), Hoka Clifton 11 (cushioning, slow-motion foam), Brooks Ghost 17 (weight saved). Most ads are 9:16, 15–30 s, with a runner testimonial and a price at the end.' }];
  });
  K.registerRun('notify', async (ctx) => (ctx.step(`(Harness: notification “${String(ctx.config.title || ctx.config.message || '').slice(0, 80)}”.)`), ctx.items));
  K.registerRun('drive-upload', async (ctx) => (ctx.step('(Harness: Google Drive upload not reached.)'), ctx.items.map((i) => ({ ...i, json: { ...i.json, driveLink: 'https://drive.example.com/file' } }))), { paid: false });
  K.registerRun('pdf-text', async (ctx) => {
    const pdfs = ctx.items.flatMap((i) => i.files || []).filter((p) => /\.pdf$/i.test(p));
    if (!pdfs.length) throw new Error('No PDF came in.');
    ctx.step('(Harness: the PDF’s text from its stand-in .txt beside it.)');
    return pdfs.map((p) => ({ json: { file: path.basename(p) }, text: fs.readFileSync(`${p}.txt`, 'utf8') }));
  });
  return { app, K, fake, proxy, shop, hook, plans, store, cred, G, close: async () => (await fake.close(), await proxy.close(), await shop.close(), await hook.close(), cred._setStoreForTests(null), ghttp.setFakeBase('')) };
}

// ---------- Fixtures: the files a person would give ----------
export function fixtures(dir) {
  const fakeP = require(path.join(root, 'packs/pipelines/test/fakeProviders.cjs'));
  const docs = path.join(dir, 'Documents');
  fs.mkdirSync(docs, { recursive: true });
  const photo = path.join(docs, 'mug photo.png');
  fs.writeFileSync(photo, fakeP.png(512, 512, [200, 160, 120]));
  const brand = path.join(docs, 'Brand Guide.pdf');
  fs.writeFileSync(brand, '%PDF-1.4 stand-in\n');
  fs.writeFileSync(`${brand}.txt`, BRAND_GUIDE);
  const take = path.join(docs, 'take 1.mp4');
  fs.writeFileSync(take, fakeP.mp4(28));
  const voice = path.join(docs, 'my voice.wav');
  fs.writeFileSync(voice, fakeP.wav(12));
  const product = path.join(docs, 'product photo.png');
  fs.writeFileSync(product, fakeP.png(512, 512, [90, 140, 110]));
  return { photo, brand, take, voice, product };
}
export const BRAND_GUIDE = `Harbor & Pine brand guidelines (2026)
Voice: warm, plain-spoken, a little dry humour. Never use "elevate", "curated", "game-changer" or exclamation marks. Short sentences. Speak to one person ("you").
Colours: Pine green #2F4F3A, Harbor navy #1D2B3A, Sand #E8DCC4. Backgrounds are Sand or white; never black.
Photography: natural daylight, wood and linen textures, real hands in frame, no studio gradients, no stock models smiling at the camera. Products slightly off-centre.
Typography in images: none. Text is added later by our designer; pictures must have no words, logos or prices in them.
Logo: never generated or redrawn.
Offers: always say the end date. Discounts as "20% off", never "SALE!!!".
Sign-off line: "Made to last. Harbor & Pine."`;

// ---------- The person ----------
// (What the person types into a form field the build asked for, by its label; anything else gets the brief.)
const FORM = [
  [/rider|talent|presenter|character|who.*(camera|screen|in it)|person in/i, 'A woman in her early 30s with a short dark bob, olive rain jacket, black jeans and white sneakers'],
  [/audience|who it.?s for|customers?|target|for whom/i, 'Busy adults 25–45 who care about quality and don’t like being sold to'],
  [/competitor/i, 'Nike Pegasus 42, Hoka Clifton 11, Brooks Ghost 17'],
  [/voice|tone|vibe|personality/i, 'Warm, confident, plain-spoken, a little playful'],
  [/mood|look|style|setting|scene/i, 'Natural daylight, real places, calm and premium'],
  [/offer|promo|deal|discount|code/i, 'Whatever offer is in the brief; no other offer'],
  [/cta|call to action/i, 'Shop now at the link'],
  [/hashtag/i, 'A few relevant ones'],
  [/length|seconds|duration/i, '30 seconds'],
  [/platform|where/i, 'Instagram Reels and TikTok']
];
/** Answers what a run asks, the way the person in the case would (after `delay` ms). */
export function personFor(caseId, fx, { delay = 0, pickLast = false } = {}) {
  const input = INPUTS[caseId] || { text: 'A product.' };
  const files = (input.files || []).map((k) => fx[k]).filter(Boolean);
  return async (ask) => {
    if (delay) await new Promise((r) => setTimeout(r, delay));
    if (ask.form)
      return {
        values: Object.fromEntries(
          ask.form.map((f) => [
            f.label,
            f.kind === 'file' ? (files.length ? files : [caseId === 'ad-photo-to-clips' ? fx.photo : fx.product]) : f.kind === 'date' ? '2027-01-15' : f.kind === 'number' ? (/price|budget/i.test(f.label) ? 139 : 3) : f.kind === 'yesno' ? true : f.options?.length ? f.options[0] : /url|link|page|site|address/i.test(f.label) && /^https?:/.test(input.text) ? input.text : /email/i.test(f.label) ? 'me@example.com' : FORM.find(([re]) => re.test(f.label))?.[1] ?? (/^(name|product( name)?|brand( name)?)$/i.test(f.label.trim()) ? input.text.split(/[:.,]/)[0] : input.text)
          ])
        )
      };
    if (ask.text) return { text: input.text || 'A product.' };
    if (ask.compare) return { pick: (pickLast ? ask.compare.options[ask.compare.options.length - 1] : ask.compare.options.find((o) => !o.error) || ask.compare.options[0]).label };
    if (ask.approve) return { approval: { decisions: Object.fromEntries(ask.approve.rows.map((r) => [r.key, 'approve'])) } };
    if (ask.teleprompter || ask.attach || ask.needFiles) return { files: ask.teleprompter || /record/i.test(ask.message) ? [fx.take] : files.length ? files : [fx.photo] };
    return { files: [] };
  };
}

// ---------- One run ----------
/** Run a pipeline file as Kea does (runner.runFile), answering what it asks. Resolves the finished execution. */
export async function runAs(env, file, person, opts = {}) {
  const { K } = env;
  const key = `bg:${file.toLowerCase()}`;
  const answered = new Set();
  const off = K.usePipelineRuns.subscribe((s) => {
    const live = s.runs[key];
    if (live?.ask && !answered.has(live.ask)) {
      answered.add(live.ask);
      const a = live.ask;
      env.asks?.push({ message: a.message, kinds: Object.keys(a).filter((k) => ['form', 'text', 'compare', 'approve', 'attach', 'teleprompter'].includes(k)) });
      person(a).then((ans) => a.answer(ans)).catch(() => {});
    }
  });
  try {
    return await K.runFile(file, { quiet: true, usePublished: false, trigger: 'manual', ...opts });
  } finally {
    off();
  }
}

/** A short record of a run: status per step, errors, the run log, what it spent. */
export function brief(flow, r) {
  const steps = {};
  for (const n of flow.nodes) {
    const x = r.nodes[n.id];
    if (!x) continue;
    steps[n.id] = { type: n.type, title: n.title, status: x.status, in: x.inCount, out: x.items?.length || 0, ...(x.error ? { error: x.error } : {}), ...(x.steps?.length ? { log: x.steps.slice(0, 12) } : {}), ...(x.variants ? { variants: x.variants } : {}), ...(x.usage ? { usage: x.usage } : {}), ms: x.startedAt && x.endedAt ? x.endedAt - x.startedAt : undefined };
  }
  return { status: r.status, ms: (r.endedAt || Date.now()) - r.startedAt, steps, failed: Object.entries(steps).filter(([, s]) => s.status === 'failed').map(([id, s]) => `${id} (${s.type}): ${s.error}`) };
}

/** The texts and prompts a run made, for judging. */
export function outputsOf(flow, r, fake, sinceCall = 0) {
  const texts = [];
  for (const n of flow.nodes) {
    const x = r.nodes[n.id];
    if (!x || x.status !== 'done') continue;
    const spec = /^(ai|ai-write|ai-summarize|ai-extract|ai-guidelines|ai-classify|set|text|code)$/.test(n.type);
    if (!spec) continue;
    // (Values up to 6,000 characters: one AI: Extract with a list of 5 ads holds every caption, and at 1,200 the judge
    // saw 2 of 5. 2026-12-10.)
    for (const it of (x.items || []).slice(0, 8)) texts.push({ step: `${n.id} (${n.type}) “${n.title}”`, text: String(it.text || '').slice(0, 8000), json: JSON.stringify(Object.fromEntries(Object.entries(it.json || {}).filter(([k]) => !/^_|^variant$|ranking/.test(k)))).slice(0, 6000) });
  }
  const media = fake.calls.slice(sinceCall).filter((c) => c.method === 'POST' && !/upload|storage|estimate/.test(c.path)).map((c) => {
    const j = c.json || {};
    const raw = j.prompt ?? j.text ?? j.input ?? j.promptText ?? j.script ?? (Array.isArray(j.inputs) ? j.inputs.map((x) => x.text).join(' / ') : '') ?? '';
    // (Gemini's speech input is a structured object.)
    const prompt = typeof raw === 'string' ? raw : JSON.stringify(raw);
    const form = c.body ? (/name="prompt"\r\n\r\n([\s\S]*?)\r\n--/.exec(c.body) || [])[1] : '';
    return { provider: c.provider, path: c.path, prompt: String(prompt || form || '').slice(0, 4000), extra: JSON.stringify(Object.fromEntries(Object.entries(j).filter(([k]) => /aspect|ratio|duration|seconds|model|voice|size|quality|resolution|music_length/i.test(k)))).slice(0, 200) };
  });
  // (What the AI steps worked from: the pages, search results and files read, so facts can be checked.)
  const sources = [];
  for (const n of flow.nodes) {
    const x = r.nodes[n.id];
    if (!x || x.status !== 'done' || !/^(fetch|search|webagent|pdf-text|http|input|form)$/.test(n.type)) continue;
    for (const it of (x.items || []).slice(0, 4)) sources.push(`${n.id} (${n.type}): ${String(it.text || '').slice(0, 1500)} ${JSON.stringify(it.json || {}).slice(0, 800)}`);
  }
  return { texts, media, sources };
}

const JUDGE_SYSTEM = 'You judge advertising work a person’s automation made: the scripts, captions and copy (texts) and the prompts it sent to picture, video, voice and music services (media). Grade it as a demanding creative director would, strictly on what is there. Answer with JSON only.';
const JUDGE_SCHEMA = {
  type: 'object',
  properties: {
    script: { type: 'number', description: '0-10: the script/copy: a hook in the first seconds, specific benefits from the brief (not generic), believable, the right length for the format, a clear call to action. 0 if there is none and one was needed.' },
    prompts: { type: 'number', description: '0-10: the picture/video/voice/music prompts: concrete subject, camera and light, consistent look across shots, motion described for video, no text-in-image requests unless wanted, right shape. 0 if none were needed or all missing.' },
    captions: { type: 'number', description: '0-10: captions/post text (if asked): platform-fit, hashtags sensible, matches its picture. 10 if not part of the job.' },
    fit: { type: 'number', description: '0-10: do the parts fit together: the voice says what the pictures show, the counts match (5 ads → 5 pictures), lengths roughly match, brand/brief facts stay the same everywhere.' },
    brief: { type: 'number', description: '0-10: follows the brief (product facts, offer, brand guidelines if any) with nothing invented (no made-up prices, claims, reviews).' },
    issues: { type: 'array', items: { type: 'string' }, description: 'Each problem, one short line.' }
  },
  required: ['script', 'prompts', 'captions', 'fit', 'brief', 'issues']
};
export async function judgeRun(c, outs, usage, plans = [], asks = []) {
  const prompt = `The job the person asked for: ${c.request}\nThe brief they gave the run: ${c.brief || INPUTS[c.id]?.text || '(none)'}${outs.sources?.length ? `\nWhat the run read (pages, search results, files):\n${outs.sources.join('\n').slice(0, 6000)}` : ''}${plans.length ? `\nIt assembled the media into one edit in Kea's video editor (no AI; music ducked under the voice): ${plans.map((p) => JSON.stringify({ ...p.summary, duration: undefined, exportedAs: p.exportAs })).join('; ')}` : ''}${asks.length ? `\nThe run stopped and waited for the person here (they answered, then it went on): ${asks.map((a) => `“${a.message}” [${a.kinds.join(', ')}]`).join('; ')}` : ''}\n(The media services in this test are stand-ins: file lengths and pictures aren't real, so don't judge durations; judge the prompts and texts.)`;
  const rest = `${c.id === 'ad-brand-guide' ? `\nTheir brand guidelines:\n${BRAND_GUIDE}` : ''}\n\nTexts the automation made (step: text / values):\n${outs.texts.map((t) => `--- ${t.step}\n${t.text}${t.json && t.json !== '{}' ? `\nvalues: ${t.json}` : ''}`).join('\n').slice(0, 30000) || '(none)'}\n\nWhat it sent to media services (provider path: prompt [settings]):\n${outs.media.map((m) => `- ${m.provider} ${m.path}: ${m.prompt} ${m.extra}`).join('\n').slice(0, 20000) || '(none)'}`;
  return judgeText(prompt + rest, usage);
}
async function judgeText(prompt, usage) {
  const r = await claudeText({ system: JUDGE_SYSTEM, prompt, model: 'claude-opus-5-5', schema: JUDGE_SCHEMA, effort: 'medium' });
  usage?.push({ feature: 'judge', model: r.model, ms: r.ms, turns: r.turns, input: r.usage.input_tokens || 0, cacheRead: r.usage.cache_read_input_tokens || 0, cacheWrite: r.usage.cache_creation_input_tokens || 0, output: r.usage.output_tokens || 0, promptChars: prompt.length });
  const v = r.data || JSON.parse(r.text.slice(r.text.indexOf('{'), r.text.lastIndexOf('}') + 1));
  return { ...v, score: Math.round(((v.script + v.prompts + v.captions + v.fit + v.brief) / 5) * 10) };
}

export const sumUsage = (list) => list.reduce((a, u) => ({ calls: a.calls + 1, input: a.input + u.input, cacheRead: a.cacheRead + u.cacheRead, cacheWrite: a.cacheWrite + u.cacheWrite, output: a.output + u.output, turns: a.turns + u.turns, ms: a.ms + u.ms, promptChars: a.promptChars + (u.promptChars || 0) }), { calls: 0, input: 0, cacheRead: 0, cacheWrite: 0, output: 0, turns: 0, ms: 0, promptChars: 0 });

// ---------- --templates: Kea's own ad templates, filled in as a person would, run for real and judged ----------
const TEMPLATE_JOBS = {
  'creator-tiktok': [
    { input: 'Bean Club coffee subscription: $18/month, fresh roasted beans delivered every 2 weeks, pick your roast, skip or cancel anytime.', request: 'A 30-second TikTok ad (voice-over, B-roll pictures, music) for my coffee subscription' },
    { input: 'Trail Bottle 750 ml by Ridgeline: insulated steel, cold 24 h, hot 12 h, leak-proof one-hand flip cap, 340 g, $34, lifetime warranty.', request: 'A 30-second TikTok ad (voice-over, B-roll pictures, music) for my water bottle' }
  ],
  'product-photo-ads': [
    { input: 'Handmade speckled stoneware mug, 350 ml, $28, dishwasher safe, made in Asheville.', request: 'Product ad pictures in three styles and a post to go with the one I pick' },
    { input: 'Crumb & Co Saturday cinnamon rolls: brown-butter glaze, 4 for $14, 220 Pine St, 7am to 2pm.', request: 'Product ad pictures in three styles and a post to go with the one I pick' }
  ]
};
async function templates() {
  const OUT = arg('out') && outPath(arg('out'), '--out');
  const reps = Number(arg('reps', 1));
  fs.mkdirSync(OUT, { recursive: true });
  const usage = [];
  const env = await makeAdsApp({ realAi: !has('stub-ai'), usage, scratch: fs.mkdtempSync(path.join(os.tmpdir(), 'kea-ads-tmpl-')) });
  const fx = fixtures(env.app.dir);
  try {
    for (const [id, jobs] of Object.entries(TEMPLATE_JOBS).filter(([id]) => !arg('only') || arg('only').split(',').includes(id))) {
      for (const [j, job] of jobs.entries())
        for (let rep = 1; rep <= reps; rep++) {
          const out = path.join(OUT, `${id}-${j + 1}-${rep}.json`);
          if (fs.existsSync(out)) continue;
          const t = env.K.TEMPLATES.find((x) => x.id === id);
          const f = t.make();
          for (const n of f.nodes) if (n.type === 'input' && n.config.mode !== 'file') n.config.text = job.input;
          const file = env.app.save(`Templates/${id}-${j}-${rep}`, f);
          const since = env.fake.calls.length;
          const u0 = usage.length;
          env.asks = [];
          const r = await runAs(env, file, personFor('x', fx));
          const outs = outputsOf(f, r, env.fake, since);
          const plans = env.plans.splice(0);
          const judge = r.status === 'failed' ? null : await judgeRun({ id, request: job.request, brief: job.input }, outs, usage, plans, env.asks).catch((e) => ({ error: String(e.message) }));
          fs.writeFileSync(out, JSON.stringify({ id, job: j + 1, rep, ...brief(f, r), outputs: outs, judge, usage: sumUsage(usage.slice(u0)) }, null, 1));
          console.log(`${id} #${j + 1}.${rep}: ${r.status}, quality ${judge?.score ?? '-'}`);
        }
    }
  } finally {
    await env.close();
  }
}

// ---------- Main: every build, as a test run and a real run ----------
async function main() {
  if (has('templates')) return templates();
  const BUILDS = arg('builds');
  if (!BUILDS) throw new Error('--builds <pipelines.mjs --out folder>');
  const OUT = outPath(arg('out', path.join(BUILDS, 'e2e')), '--out');
  const MODES = arg('mode', 'test,real').split(',');
  const only = arg('only', '') ? arg('only').split(',') : null;
  const REP = Number(arg('rep', 1));
  const realAi = !has('stub-ai');
  const bench = JSON.parse(fs.readFileSync(path.join(root, 'packs/pipelines/test/ads-bench.json'), 'utf8'));
  fs.mkdirSync(path.join(OUT, 'runs'), { recursive: true });
  const usage = [];
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'kea-ads-run-'));
  const env = await makeAdsApp({ realAi, usage, scratch });
  const fx = fixtures(env.app.dir);
  const cases = bench.cases.filter((c) => !only || only.includes(c.id));
  try {
    for (const c of cases) {
      const bf = path.join(BUILDS, 'builds', `${c.id}-${REP}.json`);
      if (!fs.existsSync(bf)) continue;
      const rec = JSON.parse(fs.readFileSync(bf, 'utf8'));
      const flow = rec.build?.after;
      if (!flow?.nodes?.length) {
        fs.writeFileSync(path.join(OUT, 'runs', `${c.id}-none.json`), JSON.stringify({ id: c.id, note: 'no pipeline was built' }));
        console.log(`-- ${c.id}: nothing built`);
        continue;
      }
      // (Brand guide and photo paths the build named: the fixtures stand in for them.)
      // (Paths under the person's C:\Users\me go to the scratch profile.)
      let text = JSON.stringify(flow).replace(/C:\\\\Users\\\\me\\\\/gi, `${env.app.dir.replace(/\\/g, '\\\\')}\\\\`);
      const f = JSON.parse(text);
      for (const n of f.nodes) if (n.type === 'input' && n.config?.mode === 'file' && !(n.config.paths || []).length && INPUTS[c.id]?.files) n.config.paths = INPUTS[c.id].files.map((k) => fx[k]);
      for (const n of f.nodes) if (n.type === 'input' && n.config?.mode !== 'file' && !String(n.config?.text || '').trim()) n.config.text = INPUTS[c.id]?.text || '';
      const file = env.app.save(`Ads/${c.id}`, f);
      for (const mode of MODES) {
        const out = path.join(OUT, 'runs', `${c.id}-${mode}.json`);
        if (fs.existsSync(out) && !has('again')) continue;
        const since = env.fake.calls.length;
        const u0 = usage.length;
        env.asks = [];
        const est = env.K.estimateRun(f, null);
        const t0 = Date.now();
        let r;
        try {
          r = await runAs(env, file, personFor(c.id, fx), { dry: mode === 'test', ...(mode === 'test' ? {} : {}) });
        } catch (e) {
          if (e instanceof LimitError) throw e;
          r = { status: 'failed', startedAt: t0, endedAt: Date.now(), nodes: {}, error: String(e?.message || e) };
        }
        const b = brief(f, r);
        const outs = outputsOf(f, r, env.fake, since);
        const runUsage = usage.slice(u0);
        const result = { id: c.id, mode, build: rec.grade?.score, estimate: { text: est.text, spend: est.spend, aiRuns: est.aiRuns }, ...b, asks: env.asks, mediaCalls: outs.media.length, plans: env.plans.splice(0), outputs: outs, usage: sumUsage(runUsage), usageBy: Object.entries(runUsage.reduce((m, x) => ((m[x.feature] ||= []).push(x), m), {})).map(([k, v]) => ({ feature: k, ...sumUsage(v) })) };
        if (mode === 'real' && has('judge') && r.status !== 'failed') {
          try {
            result.judge = await judgeRun(c, outs, usage, result.plans, result.asks);
          } catch (e) {
            if (e instanceof LimitError) throw e;
            result.judgeError = String(e?.message || e);
          }
        }
        fs.writeFileSync(out, JSON.stringify(result, null, 1));
        console.log(`${mode.padEnd(4)} ${c.id}: ${r.status} in ${Math.round(b.ms / 1000)} s, ${outs.media.length} media calls, AI ${result.usage.calls} calls${result.judge ? `, quality ${result.judge.score}` : ''}${b.failed.length ? `\n     ${b.failed.join('\n     ')}` : ''}`);
      }
    }
  } catch (e) {
    if (e instanceof LimitError) console.log(`PAUSED at the plan's usage limit: ${e.message}. Run again with the same --out.`);
    else throw e;
  } finally {
    await env.close();
    fs.writeFileSync(path.join(OUT, 'usage.json'), JSON.stringify({ total: sumUsage(usage), calls: usage }, null, 1));
  }
}

process.on('unhandledRejection', (e) => console.log(`(unhandled in the app code: ${String(e?.message || e).slice(0, 200)})`));
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main().then(() => process.exit(0), (e) => (console.error(e), process.exit(1)));
