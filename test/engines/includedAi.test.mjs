// Kea's included AI is a last resort (owner, 2026-12-24): for someone who has connected no AI of their own, it answers
// chats and essential School tasks only, and nothing Kea does behind the screen. Kea Plus is gone: every AI of the
// person's own is free, and a donation gives a badge only. No AI and no server here.
// Run: node --test test/engines/includedAi.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');
const I = require('../../electron/core/engine/includedAi.cjs');

test('background work never runs on the included AI: refused on this PC, in plain words, naming Gemini', () => {
  for (const [kind, feature] of [['job', 'assistant'], ['brain', 'brain'], ['guides', 'guide:assignment'], ['panel', 'pipeline:step'], ['panel', 'pipeline:build'], ['panel', 'research'], ['panel', 'playbook'], ['panel', 'briefing'], ['panel', 'site:adapter-repair'], ['panel', 'grade:estimate'], ['panel', 'plan:usage-check'], ['questions', 'study:question-spare']]) {
    const r = I.refuse(kind, feature);
    assert.deepEqual([r?.code, r?.connect], ['own_ai_only', 'gemini-cli'], `${kind} ${feature}`);
    assert.match(r.error, /This runs only on an AI of your own\..*Connect an AI of your own in Settings → AI: Gemini is free with a Google account\./);
  }
});

test('chat answers and essential School tasks run; the owner’s own account is not held to the list', () => {
  for (const [kind, feature] of [['panel', 'assistant'], ['panel', 'sidebar:doc'], ['panel', 'take-me-to'], ['panel', 'connect:agent'], ['teach', 'teach:dunno'], ['teach', 'study:lesson'], ['mark', 'mark:typed-answer'], ['questions', 'study:questions'], ['steps', 'practice:steps'], ['concept-map', 'study:concept-map'], ['panel', undefined]])
    assert.equal(I.refuse(kind, feature), null, `${kind} ${feature}`);
  assert.equal(I.refuse('job', 'pipeline:step', { owner: true }), null);
});

test('the Kea account engine asks the rule before anything is sent, and passes the server’s "connect" on', () => {
  const src = read('electron/core/engine/keaAccountEngine.cjs');
  const relay = src.slice(src.indexOf('async function relay('), src.indexOf('async function client('));
  assert.ok(relay.indexOf("require('./includedAi.cjs').refuse(") < relay.indexOf('hub().signedIn()'), 'checked first');
  assert.match(src, /body\.connect \? \{ connect: String\(body\.connect\) \}/);
  // (The server's caps are limits: month_cap and account_cap read as the limit they are.)
  assert.match(src, /\|_cap\$/);
});

test('the list is the Kea account server’s list (when KeaC is beside this repo)', async (t) => {
  const dirs = [process.env.KEA_COMPAT_KEAC_DIR, process.env.KEAC_DIR, path.join(root, '..', 'KeaC')].filter(Boolean);
  const file = dirs.map((d) => path.join(d, 'server', 'lib', 'includedAi.mjs')).find((f) => fs.existsSync(f));
  if (!file) return void t.diagnostic('KeaC with the included-AI rules is not beside this repo: the lists were not compared');
  const S = await import(pathToFileURL(file).href);
  assert.deepEqual(I.BLOCKED_KINDS, S.BLOCKED_KINDS);
  assert.equal(String(I.BLOCKED_FEATURES), String(S.BLOCKED_FEATURES));
  assert.equal(I.CONNECT_WORDS, S.CONNECT_WORDS);
});

test('the picker recommends the main brain in plain words, and leaves the included AI when an AI of the person’s own is ready', () => {
  const src = read('src/core/chat/EnginePicker.tsx');
  assert.match(src, /'claude-code': \{ name: 'Claude', note: 'Your own Claude plan, through Claude Code\. The best choice if you have one' \}/);
  assert.match(src, /codex: \{ name: 'Codex', note: 'Your own ChatGPT plan, through Codex\. The best choice if you have one' \}/);
  assert.match(src, /'gemini-cli': \{ name: 'Gemini', note: 'Free with a Google account, through Gemini CLI\. The best start for students and most people' \}/);
  assert.match(src, /'kea-account': \{ name: 'Kea’s AI', note: 'Included, small and capped: chats and studying only, until you connect an AI of your own' \}/);
  assert.match(src, /A model on your own PC \(Ollama and others, under Your own AI below\) is private and works offline, but is weaker\./);
  // (Kea's AI is the last choice in the list, after every AI of the person's own.)
  const names = src.slice(src.indexOf('export const ENGINE_NAMES'), src.indexOf('};', src.indexOf('export const ENGINE_NAMES')));
  assert.ok(names.indexOf("'kea-account'") > names.indexOf('api:'), 'last');
  assert.match(src, /function leaveIncluded\(list: EngineInfo\[\]\)/);
  assert.match(src, /useEngines\.setState\(\{ list, at: Date\.now\(\), loading: false \}\);\r?\n\s+leaveIncluded\(list\);/);
});

test('Kea Plus is gone from the app: no page, gate, IPC or wording; one quiet coffee link in Settings → About', () => {
  for (const f of ['electron/core/account/plus.cjs', 'electron/core/account/plusCore.cjs', 'electron/core/ipc/plus.preload.cjs', 'src/components/settings/PlusPanel.tsx', 'src/components/settings/PlusPayments.tsx', 'src/core/settings/sections/plus.ts', 'src/core/account/plus.ts'])
    assert.ok(!fs.existsSync(path.join(root, f)), f);
  assert.doesNotMatch(read('electron/preload.cjs'), /plus:/);
  const own = read('electron/core/engine/ownAi.cjs');
  assert.doesNotMatch(own, /gateFor|ownAiAllowed|KEA_PLUS_TEXT/);
  const walk = (dir, out = []) => {
    for (const e of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
      const p = `${dir}/${e.name}`;
      if (e.isDirectory()) {
        if (e.name !== 'node_modules' && e.name !== 'engine' && e.name !== 'test') walk(p, out);
      } else if (/\.(tsx?|cjs|css)$/.test(e.name)) out.push(p);
    }
    return out;
  };
  for (const f of [...walk('src'), ...walk('packs'), ...walk('mobile/src'), ...walk('electron/core/account'), ...walk('electron/core/ipc')]) assert.doesNotMatch(read(f), /Kea Plus|needs-plus|plusAllowed/, f);
  const about = read('src/components/settings/SettingsDialog.tsx');
  assert.match(about.slice(about.indexOf('function AboutPanel()'), about.indexOf('const where =')), /<CoffeeLink \/>/);
  const acct = read('src/core/account/HubAccount.tsx');
  assert.match(acct, /buy me a coffee/);
  assert.match(acct, /supporters get a badge next to their name/);
  assert.equal((acct.match(/<CoffeeLink|CoffeeLink\(/g) || []).length, 1, 'defined once here, shown only in About');
  assert.doesNotMatch(acct, /acct-plus|openSettings\('plus'\)/);
});
