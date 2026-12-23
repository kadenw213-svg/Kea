// Ad pipelines stress test 2026-12-09: what running the AI builder's ad pipelines end to end found (scripts/ai-eval/
// adsRun.mjs, with stand-in media providers). Each test reproduced one finding and failed before its fix.
//   node --test packs/pipelines/test/ads-stress.test.mjs
// - A1: a test run of a pipeline whose "Start with a file" asks for the file each run (its files set) stopped at the
//   first step: "A test run doesn’t stop for you." (the brand-guide ad build failed its test this way).
// - A2: a test run of pictures → Save failed "Nothing came in to save.": a test run doesn't make the pictures, so the
//   right pipeline looked broken, and Kea's check-and-repair turn sent the AI to "fix" it.
// - A3: the estimate before a run priced a Generate step trying 3 versions as one (Product ad pictures: 1 picture,
//   "at most about $0.05", for 3 pictures), and a step run once per item as one run, with "at most" in front.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { makeApp } from './appHarness.mjs';

let app, K;
before(async () => {
  app = await makeApp();
  K = app.K;
});
const N = (id, type, config = {}, title = id) => app.node(id, type, config, title);
const testRun = (f, key = Math.random().toString(16)) => K.runPipeline(`bg:ads-${key}`, f, { dry: true, quiet: true, path: null });
const failed = (f, r) => f.nodes.filter((n) => r.nodes[n.id]?.status === 'failed').map((n) => `${n.title}: ${r.nodes[n.id].error}`);

test('A1: a test run uses the files an asking "Start with a file" already has, and never stops to ask', async () => {
  const guide = path.join(app.dir, 'Documents', 'Brand Guide.md');
  fs.writeFileSync(guide, '# Brand\nWarm and plain.');
  const f = app.flow('Brand ads', [N('start', 'input', { mode: 'file', paths: [guide], askEachRun: true }), N('copy', 'ai-write', { instructions: 'Write an ad.' })], [['start', 'copy']]);
  const r = await testRun(f, 'a1');
  assert.equal(r.status, 'done', failed(f, r).join(' | '));
  assert.deepEqual(r.nodes.start.items[0].files, [guide]);
  // (No files and asking each run: the sample item, as before.)
  const g = app.flow('Brand ads 2', [N('start', 'input', { mode: 'file', paths: [], askEachRun: true }), N('copy', 'ai-write', { instructions: 'Write an ad.' })], [['start', 'copy']]);
  const r2 = await testRun(g, 'a1b');
  assert.equal(r2.status, 'done', failed(g, r2).join(' | '));
});

test('A2: a test run of Generate steps → Save passes (the files are made only in a real run) and says so', async () => {
  const f = app.flow(
    'Five ads',
    [
      N('start', 'manual'),
      N('ideas', 'ai-extract', { fields: [{ name: 'picture', what: 'what the picture shows', kind: 'text' }], each: true }),
      N('set', 'set', { mode: 'replace', fields: [{ name: 'picture', value: '{{ $json.picture }}', type: 'text' }] }),
      N('pics', 'gen-image', { provider: 'openai', prompt: '{{ $json.picture }}', aspect: '1:1', each: true }),
      N('save', 'save', { saveText: false })
    ],
    [['start', 'ideas'], ['ideas', 'set'], ['set', 'pics'], ['pics', 'save']]
  );
  const r = await testRun(f, 'a2');
  assert.equal(r.status, 'done', failed(f, r).join(' | '));
  assert.match((r.nodes.save.steps || []).join(' '), /test run/i);
  // (A real Save with nothing at all still fails plainly.)
  const g = app.flow('Nothing', [N('start', 'manual'), N('save', 'save', {})], [['start', 'save']]);
  const r2 = await K.runPipeline('bg:ads-a2b', g, { quiet: true, path: null });
  assert.equal(r2.nodes.save.status, 'failed');
  assert.match(r2.nodes.save.error, /Nothing came in to save/);
});

test('A3: the estimate counts every version of a Generate step, and a step run once per item says so', async () => {
  const f = K.TEMPLATES.find((t) => t.id === 'product-photo-ads').make();
  const est = K.estimateRun(f, null);
  const pic = est.paid.find((p) => p.id === 'n2');
  // 3 versions × 1 low-quality OpenAI picture, under the versions' $2 cap.
  assert.match(pic.text, /3 versions \(each 1 picture on OpenAI\), about \$0\.0\d in all/, pic.text);
  assert.ok(pic.dollars > 0.015 && pic.dollars <= 0.03, `3 × ~$0.006-0.01, got ${pic.dollars}`);
  // Once per item, items not known yet: no "at most", and it says it's per item.
  const g = app.flow('Per item', [N('start', 'manual'), N('pics', 'gen-image', { provider: 'openai', prompt: '{{ $text }}', quality: 'medium', each: true })], [['start', 'pics']]);
  const e2 = K.estimateRun(g, null);
  assert.match(e2.paid[0].text, /each item/i, e2.paid[0].text);
  assert.doesNotMatch(e2.text, /At most/, e2.text);
  // With the last run's count (5 items), it's 5 pictures.
  const e3 = K.estimateRun(g, { nodes: { pics: { status: 'done', items: [], inCount: 5 } } });
  assert.match(e3.paid[0].text, /5 pictures/, e3.paid[0].text);
});

test('A4: "Follow my guidelines" fed a brand guide by reference gets the rules as its guidelines, once', async () => {
  const { ai } = await import('./appHarness.mjs');
  const calls = [];
  ai.answer = (req) => (calls.push(req), { text: 'Autumn, done right. 20% off everything until Oct 15. Made to last.' });
  try {
    const guide = 'Voice: warm and plain. Never use exclamation marks. Sign off: "Made to last."';
    const mk = (g) => app.flow('Brand copy', [N('start', 'manual'), N('read', 'set', { fields: [{ name: 'name', value: 'Brand Guide.pdf', type: 'text' }] }), N('copy', 'ai-guidelines', { task: 'Write an autumn sale ad: 20% off everything.', from: 'text', guidelines: g })], [['start', 'read'], ['read', 'copy']], { pins: { read: { items: [{ json: { name: 'Brand Guide.pdf', pages: 3 }, files: [], text: guide }] } } });
    // (Read PDF text gives the text as the item's text: {{ $text }} is it; {{ $json.text }} is nothing.)
    for (const g of ['{{ $text }}', '{{ $json.text }}']) {
      calls.length = 0;
      const f = mk(g);
      const r = await K.runPipeline(`bg:ads-a4-${g.length}`, f, { quiet: true, path: null });
      if (g === '{{ $text }}') {
        assert.equal(r.status, 'done', failed(f, r).join(' | '));
        assert.match(calls[0].system, /Never use exclamation marks/);
        // The guide went as the rules, not a second time as "what came in".
        assert.doesNotMatch(calls[0].prompt, /Never use exclamation marks/, 'the guide was sent twice');
      } else {
        // An empty guidelines reference fails plainly instead of writing without the rules.
        assert.equal(r.nodes.copy.status, 'failed', 'ran without the guidelines');
        assert.match(r.nodes.copy.error, /\{\{ \$text \}\}/);
      }
    }
  } finally {
    ai.answer = null;
  }
});

test('A5: a Generate step’s schema for the AI builder shows one provider’s settings, so it stays small', async () => {
  const os = await import('node:os');
  const { bundlePipelines } = await import('../../../scripts/ai-eval/pipelineBundle.mjs');
  const out = path.join(os.tmpdir(), `kea-ads-a5-${process.pid}.cjs`);
  await bundlePipelines(out);
  globalThis.window ??= globalThis;
  const { createRequire } = await import('node:module');
  const E = createRequire(import.meta.url)(out);
  fs.rmSync(out, { force: true });
  const tool = E.pipelineTools({ get: () => ({ v: 1, name: 'x', nodes: [], edges: [] }), lastRun: () => null, commit() {} }).find((t) => t.name === 'pipeline_get_node_schema');
  const img = tool.run({ type: 'gen-image' });
  // The default provider's settings, not Higgsfield's, Stability's or Replicate's; and how to get those.
  assert.match(img, /oaModel/);
  assert.doesNotMatch(img, /hfModel|stModel|repModel/);
  assert.match(img, /provider: "…"/);
  assert.ok(img.length < 5000, `gen-image schema is ${img.length} characters`);
  const hf = tool.run({ type: 'gen-image', provider: 'higgsfield' });
  assert.match(hf, /hfModel/);
  assert.doesNotMatch(hf, /oaModel/);
  // Steps without providers are unchanged.
  assert.match(tool.run({ type: 'checkpoint' }), /defaults: \{/);
});

test('A6: Assemble video can give a radio or podcast spot as a sound file (the editor exports WAV and M4A)', async () => {
  // (Every radio and podcast ad build ended in an MP4 with a black picture: "pull the audio out yourself".)
  const spec = K.specOf('gen-assemble');
  const f = spec.fields.find((x) => x.key === 'exportAs');
  assert.ok(f, 'Assemble video has no way to export sound only');
  assert.deepEqual(f.options.map((o) => o.value).sort(), ['m4a', 'mp4', 'wav']);
  const { bundleWith, src } = await import('./stubBundle.mjs');
  const G = await bundleWith(`export { assembleExport } from '${src('packs/pipelines/lib/genSpecs.ts')}';`);
  assert.deepEqual(G.assembleExport('C:\Ads\Rosa.keavideo', { exportAs: 'wav' }), { path: 'C:\Ads\Rosa.wav', format: 'wav', what: 'sound' });
  assert.deepEqual(G.assembleExport('C:\Ads\Rosa.keavideo', {}), { path: 'C:\Ads\Rosa.mp4', format: 'mp4', what: 'video' });
});

test('A7: three takes of the same Generate step (versions with the same settings) make three jobs, not one shared one', async () => {
  const { makeAdsApp } = await import('../../../scripts/ai-eval/adsRun.mjs');
  const env = await makeAdsApp({ realAi: false, scratch: fs.mkdtempSync(path.join((await import('node:os')).tmpdir(), 'kea-ads-a7-')) });
  try {
    const f = env.app.flow('Three takes', [env.app.node('start', 'manual'), env.app.node('pics', 'gen-image', { provider: 'openai', prompt: 'A mug on a table', quality: 'low', variants: { count: 3, vary: [], rows: [{ label: 'Take 1' }, { label: 'Take 2' }, { label: 'Take 3' }] } }), env.app.node('pick', 'compare', { mode: 'all' })], [['start', 'pics'], ['pics', 'pick']]);
    const file = env.app.save('Three takes', f);
    const r = await env.K.runFile(file, { quiet: true, usePublished: false });
    const vs = r.nodes.pics.variants || [];
    assert.deepEqual(vs.map((v) => v.status), ['done', 'done', 'done'], JSON.stringify(vs));
    assert.equal(env.fake.calls.filter((c) => c.method === 'POST' && /images/.test(c.path)).length, 3);
    assert.equal(new Set(r.nodes.pics.items.flatMap((i) => i.files)).size, 3, 'three different pictures');
  } finally {
    await env.close();
  }
});

test('A8: a script with more picture notes than “At most this many pictures” says which notes got no picture', async () => {
  const { makeAdsApp } = await import('../../../scripts/ai-eval/adsRun.mjs');
  const env = await makeAdsApp({ realAi: false, scratch: fs.mkdtempSync(path.join((await import('node:os')).tmpdir(), 'kea-ads-a8-')) });
  try {
    const script = Array.from({ length: 12 }, (_, k) => `Line ${k + 1}.\n[B-roll: shot ${k + 1}]`).join('\n');
    const f = env.app.flow('Twelve notes', [env.app.node('start', 'input', { mode: 'text', text: script }), env.app.node('pics', 'gen-image', { provider: 'openai', prompt: '{{ $text }}', split: 'notes', quality: 'low', maxImages: 6 })], [['start', 'pics']]);
    const r = await env.K.runFile(env.app.save('Twelve notes', f), { quiet: true, usePublished: false });
    assert.equal(r.nodes.pics.items.length, 6);
    assert.match((r.nodes.pics.steps || []).join(' '), /12 .*notes.*6|6 of (the )?12/i, (r.nodes.pics.steps || []).join(' | '));
  } finally {
    await env.close();
  }
});

test('A9: a Generate step run once per item keeps that item’s values (a caption stays with its picture)', async () => {
  const { makeAdsApp } = await import('../../../scripts/ai-eval/adsRun.mjs');
  const env = await makeAdsApp({ realAi: false, scratch: fs.mkdtempSync(path.join((await import('node:os')).tmpdir(), 'kea-ads-a9-')) });
  try {
    const n = env.app.node;
    const f = env.app.flow(
      'Captions with pictures',
      [
        n('start', 'manual'),
        n('ads', 'code', { code: 'return [{ json: { deal: "Trail Bottle $27", caption: "Cold for 24 hours." } }, { json: { deal: "Daypack $71", caption: "Room for the whole day." } }];' }),
        n('pics', 'gen-image', { provider: 'openai', prompt: 'A product photo of {{ $json.deal }}', quality: 'low', aspect: '1:1', each: true }),
        n('line', 'set', { fields: [{ name: 'line', value: '{{ $json.deal }}: {{ $json.caption }}', type: 'text' }] })
      ],
      [['start', 'ads'], ['ads', 'pics'], ['pics', 'line']]
    );
    const r = await env.K.runFile(env.app.save('Captions with pictures', f), { quiet: true, usePublished: false });
    assert.equal(r.status, 'done', JSON.stringify(Object.fromEntries(Object.entries(r.nodes).map(([k, v]) => [k, v.error]))));
    assert.deepEqual(r.nodes.line.items.map((i) => i.json.line), ['Trail Bottle $27: Cold for 24 hours.', 'Daypack $71: Room for the whole day.']);
    // (The picture's own values win: role, kind, prompt and file are the picture's.)
    assert.equal(r.nodes.pics.items[0].json.role, 'image');
    assert.match(r.nodes.pics.items[0].json.prompt, /Trail Bottle/);
  } finally {
    await env.close();
  }
});

// (A run of the clips step per picture, with the stand-in providers; each clip is priced at the Seedance 1080p card.)
async function clipsEnv(tag) {
  const { makeAdsApp } = await import('../../../scripts/ai-eval/adsRun.mjs');
  const env = await makeAdsApp({ realAi: false, scratch: fs.mkdtempSync(path.join((await import('node:os')).tmpdir(), `kea-ads-${tag}-`)) });
  const n = env.app.node;
  const runway = () => env.fake.calls.filter((c) => c.method === 'POST' && c.provider === 'runway').length;
  return { env, n, runway };
}

test('A10: a clips step stopped by its spending limit part-way doesn’t pay again for the clips it made when continued', async () => {
  const { env, n, runway } = await clipsEnv('a10');
  try {
    const shots = Array.from({ length: 6 }, (_, k) => `[B-roll: shot ${k + 1}]`).join('\n');
    const mk = (limit) => env.app.flow('Six clips', [n('start', 'manual'), n('pics', 'gen-image', { provider: 'openai', prompt: shots, split: 'notes', maxImages: 6, quality: 'low' }), n('clips', 'gen-video', { provider: 'runway', prompt: '{{ $json.prompt }}', firstFrame: true, each: true, rwModel: 'seedance2_5', resolution: '1080p', seconds: 5, maxSpend: limit })], [['start', 'pics'], ['pics', 'clips']]);
    const file = env.app.save('Six clips', mk(5));
    const r1 = await env.K.runFile(file, { quiet: true, usePublished: false });
    assert.equal(r1.nodes.clips.status, 'failed');
    assert.match(r1.nodes.clips.error, /spending limit/);
    const paid = runway();
    assert.ok(paid >= 1 && paid < 6, `${paid} clips were sent before the limit`);
    // The person raises the limit and presses Continue: the clips already made are picked up, only the rest are sent.
    env.app.save('Six clips', mk(50));
    const r2 = await env.K.runFile(file, { quiet: true, usePublished: false, resume: r1 });
    assert.equal(r2.nodes.clips.status, 'done', r2.nodes.clips.error);
    assert.equal(r2.nodes.clips.items.length, 6);
    assert.equal(runway(), 6, `${runway()} clips paid for 6 made`);
  } finally {
    await env.close();
  }
});

test('A11: after a clip step runs out of time, Continue picks up the same job and finishes', async () => {
  const { env, n, runway } = await clipsEnv('a11');
  try {
    env.proxy.rules.push({ match: /^GET \/runway\/v1\/tasks\//, hang: true, times: 1 });
    const file = env.app.save('Slow clip', env.app.flow('Slow clip', [n('start', 'manual'), n('clips', 'gen-video', { provider: 'runway', prompt: 'A mug on a table', timeout: 3 })], [['start', 'clips']]));
    const r1 = await env.K.runFile(file, { quiet: true, usePublished: false });
    assert.match(r1.nodes.clips.error || '', /time limit/);
    env.proxy.rules.length = 0;
    const r2 = await env.K.runFile(file, { quiet: true, usePublished: false, resume: r1 });
    assert.equal(r2.nodes.clips.status, 'done', r2.nodes.clips.error);
    assert.equal(runway(), 1, 'paid once');
  } finally {
    await env.close();
  }
});

test('A12: stopping a run while a clip is being made leaves the job for Continue (it isn’t marked failed)', async () => {
  const { env, n } = await clipsEnv('a12');
  try {
    env.proxy.rules.push({ match: /^GET \/runway\/v1\/tasks\//, hang: true, times: 1 });
    const file = env.app.save('Stopped clip', env.app.flow('Stopped clip', [n('start', 'manual'), n('clips', 'gen-video', { provider: 'runway', prompt: 'A mug' })], [['start', 'clips']]));
    const key = `bg:${file.toLowerCase()}`;
    const off = env.K.usePipelineRuns.subscribe((s) => {
      if (s.runs[key]?.exec?.nodes?.clips?.status === 'running' && !off.done && env.G.list().some((j) => j.providerJob)) (off.done = true), setTimeout(() => env.K.stopPipeline(key), 200);
    });
    await env.K.runFile(file, { quiet: true, usePublished: false });
    off();
    env.proxy.rules.length = 0;
    // (The aborted poller would go on trying; give it the time it took to give up.)
    await new Promise((r) => setTimeout(r, 400));
    assert.deepEqual(env.G.list().map((j) => j.state), ['pending'], JSON.stringify(env.G.list()));
  } finally {
    await env.close();
  }
});

test('A13: a brand guide or input too long for "Follow my guidelines" says what was left out', async () => {
  const { ai } = await import('./appHarness.mjs');
  ai.answer = () => ({ text: 'An ad.' });
  try {
    const guide = `Brand rules.\n${'Use warm daylight and wood textures. '.repeat(3300)}\nFINAL RULE: never use exclamation marks.`;
    const f = app.flow('Huge guide', [N('start', 'manual'), N('copy', 'ai-guidelines', { task: 'Write an ad.', from: 'text', guidelines: guide })], [['start', 'copy']]);
    const r = await K.runPipeline('bg:ads-a13', f, { quiet: true, path: null });
    assert.equal(r.status, 'done');
    assert.match((r.nodes.copy.steps || []).join(' '), /only the first 40,000/i, (r.nodes.copy.steps || []).join(' | '));
  } finally {
    ai.answer = null;
  }
});

// A14 (2026-12-10, round 2's six failed real runs): the builder asked AI: Extract for a list of ads "each an object with
// angle, picture, caption". A list field holds text, so the AI answered each entry as a JSON object written as text;
// after One item per entry, {{ $json.picture }} was empty and the pictures step failed "There's no picture to make".
test('A14: a list field whose entries are objects (or JSON objects as text) gives One item per entry their fields', async () => {
  const { ai } = await import('./appHarness.mjs');
  const ads = [
    { angle: 'Fresh beans', picture: 'Glossy roasted beans on an oak table, morning light', caption: 'Stale coffee? Not here.' },
    { angle: 'Ritual', picture: 'A pour-over at dawn by a window', caption: 'Your mornings, upgraded.' }
  ];
  const flow = (name) =>
    app.flow(
      name,
      [
        N('start', 'manual'),
        N('write', 'ai-extract', { fields: [{ name: 'ads', kind: 'list', what: 'Two ads, each an object with angle, picture and caption' }] }),
        N('split', 'splitOut', { field: 'ads', keep: false }),
        N('line', 'set', { fields: [{ name: 'line', value: '{{ $json.angle }} | {{ $json.picture }} | {{ $json.caption }}', type: 'text' }] })
      ],
      [['start', 'write'], ['write', 'split'], ['split', 'line']]
    );
  const want = ads.map((a) => `${a.angle} | ${a.picture} | ${a.caption}`);
  try {
    // (What Claude answered in the real runs: each entry a JSON object as text, some with spaces after the colons.)
    ai.answer = () => ({ data: { ads: ads.map((a, i) => (i ? JSON.stringify(a) : JSON.stringify(a, null, 1))) } });
    const f = flow('Ads as text');
    const r = await K.runPipeline('bg:ads-a14', f, { quiet: true, path: null });
    assert.equal(r.status, 'done', failed(f, r).join(' | '));
    assert.deepEqual(r.nodes.write.items[0].json.ads, ads, 'Extract keeps each entry as an object');
    assert.deepEqual(r.nodes.line.items.map((i) => i.json.line), want);
    // (An AI that answers real objects in the list: the same.)
    ai.answer = () => ({ data: { ads } });
    const g = flow('Ads as objects');
    const r2 = await K.runPipeline('bg:ads-a14b', g, { quiet: true, path: null });
    assert.deepEqual(r2.nodes.line.items.map((i) => i.json.line), want);
  } finally {
    ai.answer = null;
  }
  // (One item per entry on any list of JSON-object text, from a step other than Extract; plain text entries stay text,
  // and text that only looks like an object stays as it is.)
  const { splitOut } = K;
  assert.equal(typeof splitOut, 'function');
  const out = splitOut([{ json: { list: ['{"picture": "a mug", "caption": "Hot."}', 'just words', '{not json}'] } }], { field: 'list', name: 'picture' });
  assert.deepEqual(out.map((i) => i.json), [{ picture: 'a mug', caption: 'Hot.' }, { picture: 'just words' }, { picture: '{not json}' }]);
});

// A15 (2026-12-10): the same round-2 builds again, after A14: in two of the six the AI didn't write JSON in the text
// list at all ("Spanish: ¿Cansado…", "Prompt: … Motion: …"), so the fields were still empty. A list of items with named
// values (kind "items", values "picture, caption") asks the AI for real objects, and the answer is checked.
test('A15: AI: Extract has a list of items with named values (picture, caption), asked for as objects', async () => {
  const { ai } = await import('./appHarness.mjs');
  const spec = K.specOf('ai-extract');
  const cols = spec.fields.find((x) => x.key === 'fields').columns;
  assert.ok(cols.find((x) => x.key === 'kind').options.some((o) => o.value === 'items'), 'no "items" kind');
  assert.ok(cols.find((x) => x.key === 'parts'), 'no column for each item’s values');
  const ads = [
    { picture: 'Spanish', caption: '¿Cansado de almuerzos blandos?' },
    { picture: 'French', caption: 'Marre des déjeuners ramollis ?' }
  ];
  let asked = null;
  ai.answer = (req) => ((asked = req), { data: { versions: ads.map((a) => ({ language: a.picture, script: a.caption })), note: null } });
  try {
    const f = app.flow(
      'Three languages',
      [
        N('start', 'manual'),
        N('write', 'ai-extract', { fields: [{ name: 'versions', kind: 'items', parts: 'language, script', what: 'One per language' }, { name: 'note', kind: 'text', what: 'x' }] }),
        N('split', 'splitOut', { field: 'versions' }),
        N('line', 'set', { fields: [{ name: 'line', value: '{{ $json.language }}: {{ $json.script }}', type: 'text' }] })
      ],
      [['start', 'write'], ['write', 'split'], ['split', 'line']]
    );
    const r = await K.runPipeline('bg:ads-a15', f, { quiet: true, path: null });
    assert.equal(r.status, 'done', failed(f, r).join(' | '));
    const s = asked.schema.properties.versions;
    assert.equal(s.type, 'array');
    assert.deepEqual(s.items.properties, { language: { type: 'string' }, script: { type: 'string' } });
    assert.deepEqual(s.items.required, ['language', 'script']);
    assert.match(asked.prompt, /versions: One per language \(.*each with language, script/);
    assert.deepEqual(r.nodes.line.items.map((i) => i.json.line), ['Spanish: ¿Cansado de almuerzos blandos?', 'French: Marre des déjeuners ramollis ?']);
    // (No values named: it says so, and the step asks for a list of text.)
    const g = app.flow('No parts', [N('start', 'manual'), N('write', 'ai-extract', { fields: [{ name: 'ads', kind: 'items', what: 'x' }] })], [['start', 'write']]);
    const warn = spec.check(g.nodes[1].config);
    assert.ok(warn.some((w) => /values/i.test(w.text)), JSON.stringify(warn));
  } finally {
    ai.answer = null;
  }
});

// A16 (2026-12-10): every picture prompt in the re-run had a double full stop ("…morning light.. Warm, natural…"): the
// step's style was joined with ". " after a description that already ended with one. The judge marked it in 4 of 5 runs.
test('A16: a picture description that ends with a full stop gets the style after one full stop, not two', async () => {
  const { bundleWith, src } = await import('./stubBundle.mjs');
  const G = await bundleWith(`export { planJobs } from '${src('packs/pipelines/lib/genSpecs.ts')}';`);
  // (craft: false: the natural-look cues of Kea 0.151 are tested in test/video/guardrails.test.mjs.)
  const p = (prompt) => G.planJobs('image', { provider: 'openai', prompt, style: 'Warm light, no text.', aspect: '1:1', craft: false })[0].params.prompt;
  assert.equal(p('Beans on an oak table.'), 'Beans on an oak table. Warm light, no text.');
  assert.equal(p('Beans on an oak table'), 'Beans on an oak table. Warm light, no text.');
  assert.equal(p('Fresh beans!'), 'Fresh beans! Warm light, no text.');
  assert.equal(p('Beans on an oak table. '), 'Beans on an oak table. Warm light, no text.');
});
