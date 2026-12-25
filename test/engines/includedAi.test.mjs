// Kea's included AI only sets things up (owner, 2026-12-25): the agent that connects the person's own AI plan and
// their other services. The chat and every feature run on the person's own AI. Kea Plus is gone: every AI of the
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

test('only setting up runs on the included AI: everything else is refused on this PC, in one plain line', () => {
  for (const [kind, feature] of [['job', 'assistant'], ['brain', 'brain'], ['guides', 'guide:assignment'], ['panel', 'pipeline:step'], ['panel', 'research'], ['panel', 'briefing'], ['panel', 'assistant'], ['panel', 'sidebar:doc'], ['panel', 'take-me-to'], ['teach', 'teach:dunno'], ['teach', 'study:lesson'], ['mark', 'mark:typed-answer'], ['questions', 'study:questions'], ['concept-map', 'study:concept-map'], ['panel', undefined]]) {
    const r = I.refuse(kind, feature);
    assert.deepEqual(r, { error: 'Kea needs an AI of your own for this. Set one up now?', code: 'own_ai_only', connect: 'claude-code', setup: true }, `${kind} ${feature}`);
  }
});

test('the set-up agent and connecting a service run; the owner’s own account is not held to the rule', () => {
  for (const [kind, feature] of [['panel', 'connect:agent'], ['panel', 'setup:engine'], ['other', 'connect:verify']]) assert.equal(I.refuse(kind, feature), null, `${kind} ${feature}`);
  assert.equal(I.refuse('job', 'pipeline:step', { owner: true }), null);
});

test('the offer to set an AI up shows for what a person asked for, never for what Kea does behind the screen', () => {
  const seen = [];
  I.onOffer((kind, feature, reason) => seen.push(I.personAsked(kind, feature, reason)));
  try {
    I.refuse('teach', 'teach:dunno');
    I.refuse('questions', 'study:questions', { reason: 'ahead of use' });
    I.refuse('job', 'pipeline:step');
    I.refuse('panel', 'briefing');
    I.refuse('panel', 'connect:agent');
  } finally {
    I.onOffer(null);
  }
  assert.deepEqual(seen, [true, false, false, false]);
  // The window: one question, and "Set one up" opens the chat, whose first card does it.
  const ui = read('src/core/chat/AiSetup.tsx');
  assert.match(ui, /api\.aiEngine\.onNeedsSetup\(/);
  assert.match(ui, /if \(choice === 'yes'\) openAiSetup\(\);/);
  // (Beside a file, the chat next to it; from a place such as School, which has no chat of its own, the new-chat page.)
  assert.match(read('src/core/shell/nav.ts'), /if \(t && !NOT_A_FILE\.has\(t\.kind\)\) setAssistantOpen\(true, t\.id\);\s+else showHome\(\);/);
  assert.match(read('electron/core/engine/adapter.cjs'), /Date\.now\(\) - offered < 10 \* 60_000/);
});

test('the Kea account engine asks the rule before anything is sent, and passes the server’s "connect" on', () => {
  const src = read('electron/core/engine/keaAccountEngine.cjs');
  const relay = src.slice(src.indexOf('async function relay('), src.indexOf('async function client('));
  assert.ok(relay.indexOf("require('./includedAi.cjs').refuse(") < relay.indexOf('hub().signedIn()'), 'checked first');
  assert.match(src, /body\.connect \? \{ connect: String\(body\.connect\) \}/);
  // (The server's caps are limits: month_cap and setup_cap read as the limit they are, and the set-up run then hands
  // the person the page instead of spending more: engine/setup.cjs.)
  assert.match(src, /\|_cap\$/);
});

test('the rule is the Kea account server’s rule (when a KeaC with it is beside this repo)', async (t) => {
  const dirs = [process.env.KEA_COMPAT_KEAC_DIR, process.env.KEAC_DIR, path.join(root, '..', 'wt-install-keac'), path.join(root, '..', 'KeaC')].filter(Boolean);
  const file = dirs.map((d) => path.join(d, 'server', 'lib', 'includedAi.mjs')).find((f) => fs.existsSync(f));
  if (!file) return void t.diagnostic('KeaC with the included-AI rules is not beside this repo: the rules were not compared');
  const S = await import(pathToFileURL(file).href);
  if (!S.SETUP_FEATURES) return void t.diagnostic('the KeaC beside this repo is from before the set-up-only rule: the rules were not compared');
  assert.equal(String(I.SETUP_FEATURES), String(S.SETUP_FEATURES));
  assert.equal(I.CONNECT, S.CONNECT);
});

test('the picker offers the person’s own AIs, Claude and Codex first, and never Kea’s included AI as a choice', () => {
  const src = read('src/core/chat/EnginePicker.tsx');
  assert.match(src, /'claude-code': \{ name: 'Claude', note: 'Your own Claude plan \(Pro or Max\), through Claude Code\. The main choice' \}/);
  assert.match(src, /codex: \{ name: 'Codex', note: 'Your own ChatGPT plan, through Codex\. The main choice if you use ChatGPT' \}/);
  // (Google moved its free accounts from Gemini CLI to Antigravity in June 2026.)
  assert.match(src, /'gemini-cli': \{ name: 'Gemini', note: 'A paid Google plan, through Gemini CLI\. Google’s free accounts use Antigravity' \}/);
  assert.match(src, /antigravity: \{ name: 'Antigravity', note: 'Google’s Gemini models, free with a Google account, through Antigravity' \}/);
  assert.match(src, /export const CHOICES = \(Object\.keys\(ENGINE_NAMES\) as EngineId\[\]\)\.filter\(\(id\) => id !== 'kea-account'\);/);
  assert.equal((src.match(/\{CHOICES\.map\(/g) || []).length, 2, 'the menu and Settings → AI both list the choices');
  assert.match(src, /Claude \(a Pro or Max plan\) or Codex \(a ChatGPT plan\) is the main choice: choose one and Kea sets it up for you\./);
  assert.match(src, /function leaveIncluded\(list: EngineInfo\[\]\)/);
  assert.match(src, /useEngines\.setState\(\{ list, at: Date\.now\(\), loading: false \}\);\r?\n\s+leaveIncluded\(list\);/);
  // With nothing chosen, or a program that isn't ready, the chat's first card sets one up (no chat UI is removed).
  const chat = read('src/core/chat/Chat.tsx');
  assert.match(chat, /const setup = needsSetUp\(choice\.engine, engineInfo, keepIncluded\) \? 'ai' :/);
  assert.match(chat, /\{setup === 'ai' \? \(\r?\n\s+<AiSetup key=\{choice\.engine\}/);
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
