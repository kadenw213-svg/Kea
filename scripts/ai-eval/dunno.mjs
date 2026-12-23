// "I don't know" lessons (Kea 0.117.4, owner: "just teach, dont mention where it went wrong at all"): three real-style
// questions through Teach's exact system prompt and lesson message on Kea's relay (Sonnet), checked for any mention of
// the student's answer, not knowing, reassurance, or a "Where it went wrong" section.
// Run: node scripts/ai-eval/dunno.mjs   (needs Kea signed in on this PC; costs a few cents)
import { createRequire } from 'node:module';
import { startProxy, send, costOf } from './relay.mjs';

const require = createRequire(import.meta.url);
// (teach.cjs loads Electron-only modules; a stand-in is enough for its prompt builders.)
const Module = require('node:module');
const realLoad = Module._load;
const stub = new Proxy(function () {}, { get: (_t, k) => (k === '__esModule' ? false : k === 'getPath' ? () => process.env.TEMP : stub), apply: () => stub, construct: () => stub });
Module._load = (req, ...rest) => (req === 'electron' ? { app: stub, ipcMain: stub, BrowserWindow: stub, shell: stub, safeStorage: stub, net: stub, session: stub } : realLoad(req, ...rest));
const { _test: T } = require('../../packs/school/main/teach.cjs');
Module._load = realLoad;

const QS = [
  { courseCode: 'BIO1112', chapter: 'Ch 52', item: { type: 'mc', q: 'Which biome is characterized by permafrost and low-growing vegetation?', choices: ['Tundra', 'Taiga', 'Temperate grassland', 'Chaparral'], answer: 0, explain: 'Tundra has permafrost, a short growing season and low shrubs, mosses and lichens.' } },
  { courseCode: 'CHE1011', chapter: 'Ch 3', item: { type: 'num', q: 'How many moles are in 36.0 g of water (H2O, 18.02 g/mol)?', answer: 2.0, unit: 'mol', explain: 'n = m / M = 36.0 / 18.02 = 2.00 mol.' } },
  { courseCode: 'BIO1112', chapter: 'Ch 54', item: { type: 'tf', q: 'In a predator-prey cycle, predator population peaks usually lag behind prey peaks.', answer: true, explain: 'Predators increase after prey become abundant, so their peaks come later.' } }
];
const BAD = /i don.?t know|didn.?t know|don.?t worry|that.?s (ok|okay|alright|all right|fine)|no worries|it.?s (ok|okay|alright|fine)|where it went wrong|you (chose|selected|picked|answered)|your answer (was|is wrong)|not knowing|totally normal|good question/i;

const proxy = await startProxy();
let fails = 0, cost = 0;
try {
  for (const w of QS) {
    const msg = await send(proxy.port, { model: 'claude-sonnet-5-5', max_tokens: 8000, system: T.systemFor(2), messages: [{ role: 'user', content: T.lessonPrompt(w, { answer: null, right: false, dunno: true }) }] }, 'explainer');
    cost += costOf(msg.model, msg.usage);
    const text = msg.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
    const lesson = text.split('```check')[0];
    const hit = BAD.exec(lesson);
    if (hit) fails++;
    console.log(`${hit ? 'FAIL' : 'ok  '} ${w.item.q.slice(0, 60)}${hit ? `  → "${lesson.slice(Math.max(0, hit.index - 60), hit.index + 60).replace(/\s+/g, ' ')}"` : ''}`);
    console.log('     opens: ' + lesson.split('\n').filter((l) => l.trim()).slice(0, 2).join(' | ').slice(0, 220));
  }
} finally {
  proxy.stop();
}
console.log(`\n${QS.length - fails}/${QS.length} clean, about $${cost.toFixed(3)}`);
process.exit(fails ? 1 : 0);
