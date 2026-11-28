// Study work as plain calls (Kea 0.113): practice sets and question banks (task practice) and worked steps (task
// steps) written by one conversation with the model, on Kea's own AI (through the Kea account's AI relay) or the
// person's own API key, instead of a Claude Code agent run. Settings → AI → Run AI features on (assistant.provider):
// kea (the default) or api use this; plan (their own Claude plan), or "Use my own Claude", keeps the agent run.
//
// Why: an agent run re-reads its whole context on every tool call (Read the brief, Write part 1, Edit part 2, run the
// check, Edit a fix...), so one set cost several times what writing it does. Here Kea has already gathered the brief
// (study.cjs prepare, stepsBrief); the model gets it once, in a cached prefix, and answers with the JSON. Kea saves
// it, runs its own check (practice-check) and sends back only the problems, once. Pictures still come from Wikimedia
// Commons through Kea's engine: the model asks with two small tools Kea runs here (image_search, image_get).
// The instructions are the same skill files the agent run follows (scholar/skills/<name>/SKILL.md) with a note on
// how this run differs, so the questions are held to exactly the same rules.
const fs = require('fs');
const path = require('path');
const settings = require('../settings.cjs');
const { fallbackOn } = require('./claudeRoute.cjs');

const MODEL = 'claude-sonnet-5-5';
// (Each answer at most this long: the relay's own cap. A set is written in parts that fit.)
const MAX_TOKENS = 32000;
const PART = { practice: 25, steps: 15 };
const MAX_TOOL_TURNS = 10;

const deps = {
  keaClient: (kind) => require('../assistant.cjs').keaClient(kind),
  explainKea: (err) => require('../assistant.cjs').explainKea(err),
  ownKey: () => require('../assistant.cjs').ownKey(),
  skillsDir: () => {
    const { app } = require('electron');
    return app?.isPackaged ? path.join(process.resourcesPath, 'scholar', 'skills') : path.join(__dirname, '..', '..', 'scholar', 'skills');
  },
};

/** How study work runs now: 'kea' (Kea's own AI), 'key' (their own API key), or null (their Claude plan: an agent run). */
function way() {
  if (!fallbackOn()) return null;
  const p = String(settings.get('assistant.provider', 'kea'));
  return p === 'plan' ? null : p === 'api' ? 'key' : 'kea';
}

/** The client for this way: { client, kea } or { error }. */
async function clientFor(kind) {
  const w = way();
  if (w === 'kea') {
    const k = await deps.keaClient(kind);
    return k.error ? { error: k.error, code: k.code || null } : { client: k.client, kea: true };
  }
  const key = await Promise.resolve(deps.ownKey()).catch(() => '');
  if (!key) return { error: 'Add your API key in Settings → AI, or set Run AI features on back to Kea.', code: 'nokey' };
  const Anthropic = require('@anthropic-ai/sdk');
  return { client: new Anthropic({ apiKey: key, maxRetries: 2 }), kea: false };
}

const NOTE = `

## How this run works (this overrides the steps above wherever they differ)

Kea is calling you directly. There is no file system, no Bash, no Read, Write or Edit, and no mcp__kea__kea_progress: ignore every instruction above to read a file, call a progress tool, write or edit a file, or run a check. Kea has put the whole brief in the first message. Reply with the JSON itself: nothing before or after it, no code fence, no comment. Kea saves what you write, runs its own checks, and sends back any problems for you to fix. When Kea asks for the set in parts, each reply is one complete JSON document holding only that part's items.`;
const PICTURES = `

Pictures: image_search(words) is Kea's \`study-image search\` and image_get(file, name) its \`study-image get\` (Kea fills in the class). Do every picture search you need first, several at once in one turn, then image_get the ones you choose, then write the JSON with each picture's image and image_credit exactly as image_get returned them.`;

/** A skill's instructions, without its header, plus how this run differs. */
function skillText(name, extra = '') {
  const raw = fs.readFileSync(path.join(deps.skillsDir(), name, 'SKILL.md'), 'utf8');
  return raw.replace(/^---[\s\S]*?\n---\s*\n/, '').trim() + NOTE + extra;
}

/** The first JSON value in a reply (an object or an array), or null. */
function jsonOf(text) {
  const s = String(text || '').replace(/^\s*```(?:json)?\s*/i, '').replace(/```\s*$/, '');
  const at = s.search(/[[{]/);
  if (at < 0) return null;
  const open = s[at];
  const close = open === '{' ? '}' : ']';
  // (The last matching close: the reply is one document, with nothing after it but whitespace.)
  const end = s.lastIndexOf(close);
  if (end <= at) return null;
  try {
    return JSON.parse(s.slice(at, end + 1));
  } catch {
    return null;
  }
}

const addUsage = (a, u) => {
  if (!u) return a;
  a.input += u.input_tokens || 0;
  a.output += u.output_tokens || 0;
  a.cacheRead += u.cache_read_input_tokens || 0;
  a.cacheWrite += u.cache_creation_input_tokens || 0;
  return a;
};

/**
 * One reply, with Kea's local tools run in between (at most MAX_TOOL_TURNS). `messages` grows in place, so the next
 * part continues the same conversation (its prefix is cached). Resolves { text, stop } or throws.
 */
async function reply(c, conv, { tools = [], run = null, effort = 'medium', ctl = {} } = {}) {
  for (let turn = 0; ; turn++) {
    if (ctl.stopped) throw Object.assign(new Error('Stopped.'), { stopped: true });
    const params = {
      model: MODEL,
      max_tokens: MAX_TOKENS,
      system: conv.system,
      messages: conv.messages,
      thinking: { type: 'adaptive' },
      output_config: { effort },
      // (The growing conversation is cached after the fixed instructions, which carry their own breakpoint.)
      cache_control: { type: 'ephemeral' },
      // (The same tools on every turn, so the cache holds; past the cap the model may no longer call them.)
      ...(tools.length ? { tools, ...(turn >= MAX_TOOL_TURNS ? { tool_choice: { type: 'none' } } : {}) } : {}),
    };
    const stream = c.client.messages.stream(params);
    ctl.abort = () => stream.abort();
    const msg = await stream.finalMessage().catch((err) => {
      throw ctl.stopped ? Object.assign(new Error('Stopped.'), { stopped: true }) : err;
    });
    addUsage(conv.usage, msg.usage);
    conv.messages.push({ role: 'assistant', content: msg.content });
    const uses = msg.content.filter((b) => b.type === 'tool_use');
    if (msg.stop_reason === 'tool_use' && uses.length && run) {
      const results = [];
      for (const u of uses) {
        let out;
        try {
          out = await run(u.name, u.input || {});
        } catch (err) {
          out = { error: String(err?.message || err).slice(0, 300) };
        }
        results.push({ type: 'tool_result', tool_use_id: u.id, content: JSON.stringify(out ?? null).slice(0, 12000) });
      }
      conv.messages.push({ role: 'user', content: results });
      continue;
    }
    if (msg.stop_reason === 'refusal') throw Object.assign(new Error('The AI declined to write this.'), { refusal: true });
    const text = msg.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
    return { text, stop: msg.stop_reason };
  }
}

/** A new conversation: the instructions (cached) and the brief. */
function conversation(system, brief) {
  return { system: [{ type: 'text', text: system, cache_control: { type: 'ephemeral' } }], messages: [{ role: 'user', content: brief }], usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } };
}

/** What went wrong, for the run's summary: the relay's own words, or the API's on the person's own key. */
function words(c, err) {
  if (err?.stopped) return 'Stopped.';
  if (err?.refusal) return err.message;
  if (c?.kea) return deps.explainKea(err).error || 'Kea’s AI couldn’t finish this.';
  return `The API answered ${err?.status ?? 'with an error'}: ${String(err?.message || err).slice(0, 300)}`;
}

// ---------- Practice sets and question banks ----------
const IMAGE_TOOLS = [
  { name: 'image_search', description: 'Search Wikimedia Commons for freely licensed pictures. Returns candidates with what each shows and its credit.', input_schema: { type: 'object', properties: { words: { type: 'string', description: 'Specific search words, e.g. "Volvox colony micrograph".' } }, required: ['words'] } },
  { name: 'image_get', description: 'Save one picture found by image_search for this set. Returns the image path and image_credit to put on the question or card.', input_schema: { type: 'object', properties: { file: { type: 'string', description: 'The Commons file title, "File:...".' }, name: { type: 'string', description: 'A file name that never gives the answer away, e.g. "bio-id-07".' } }, required: ['file', 'name'] } },
];

/** The numbers of the questions a practice-check problem names ("question 4 (mc): ..."), 1-based. */
const flagged = (problems) => new Set(problems.map((p) => /^(?:question|card) (\d+)\b/.exec(p)?.[1]).filter(Boolean).map(Number));

/**
 * Write one practice set from its brief: { ok, summary, usage }. `engine(args)` runs Kea's engine (JSON out), `step`
 * reports progress. The set goes to `data/study/out/<id>.json`, where study.ingest picks it up.
 */
async function practice(id, { ws, engine, step = () => {}, ctl = {} }) {
  const req = JSON.parse(fs.readFileSync(path.join(ws, 'data', 'study', 'requests', `${id}.json`), 'utf8'));
  const brief = fs.readFileSync(path.join(ws, 'data', 'study', 'requests', `${id}.md`), 'utf8');
  const out = path.join(ws, 'data', 'study', 'out', `${id}.json`);
  const cards = req.kind === 'cards';
  const key = cards ? 'cards' : 'questions';
  const total = Math.max(1, Number(req.count) || 25);
  const c = await clientFor('questions');
  if (c.error) return { ok: false, summary: c.error };
  const conv = conversation(skillText('kea-practice', PICTURES), brief);
  const code = String(req.course?.code || '');
  const run = async (name, input) => {
    if (name === 'image_search') return (await engine(['study-image', 'search', String(input.words || '').slice(0, 200)])) ?? { error: 'No results (or Commons is busy).' };
    if (name === 'image_get') return (await engine(['study-image', 'get', String(input.file || ''), '--course', code, '--name', String(input.name || '')])) ?? { error: 'That picture couldn’t be saved.' };
    return { error: `No tool ${name}.` };
  };
  const items = [];
  try {
    // In parts of about 25: each a new reply in the same conversation, so a long set never hits the answer's cap.
    for (let part = 0; items.length < total && part < Math.ceil(total / PART.practice) + 2; part++) {
      const want = Math.min(PART.practice, total - items.length);
      if (part > 0) conv.messages.push({ role: 'user', content: `Now write the next ${want} (${items.length + 1} to ${items.length + want} of ${total}), all different from the ones you already wrote, as {"${key}": [...]}.` });
      else if (total > PART.practice) conv.messages[0].content = `${brief}\n\n---\nWrite the set in parts: first items 1 to ${want} of ${total}, as {"${key}": [...]}. Kea asks for the next part after that.`;
      step(`Writing ${cards ? 'cards' : 'questions'} ${items.length + 1}–${items.length + want} of ${total}…`, 15 + Math.round((70 * items.length) / total));
      const r = await reply(c, conv, { tools: IMAGE_TOOLS, run, ctl });
      const got = jsonOf(r.text);
      const list = Array.isArray(got?.[key]) ? got[key] : Array.isArray(got) ? got : [];
      if (!list.length) break;
      items.push(...list);
    }
    if (!items.length) return { ok: false, summary: 'Nothing usable came back.', usage: conv.usage };
    fs.mkdirSync(path.dirname(out), { recursive: true });
    const save = () => fs.writeFileSync(out, JSON.stringify({ [key]: items }, null, 1));
    save();
    // Kea's own check, and one round of fixes for what it finds (only those items are sent back).
    step('Checking the set…', 88);
    const check = (await engine(['practice-check', path.relative(ws, out).replace(/\\/g, '/'), '--count', String(total)]).catch(() => null)) || { ok: true, problems: [] };
    const problems = Array.isArray(check.problems) ? check.problems : [];
    if (problems.length) {
      const nums = [...flagged(problems)].filter((n) => n >= 1 && n <= items.length);
      step(`Fixing ${problems.length} problem${problems.length === 1 ? '' : 's'} Kea's check found…`, 92);
      conv.messages.push({ role: 'user', content: `Kea's check of the whole set (numbered 1 to ${items.length} in the order you wrote them) found:\n${problems.map((p) => `- ${p}`).join('\n')}\n\nReply with {"replace": {"<number>": <the fixed item>, ...}} for the numbered items${nums.length < problems.length ? ', plus {"add": [...]} with new items if a problem is about the set as a whole (its mix or share of a kind), and the numbers of items to drop in "drop": [...]' : ''}. Only what changes.` });
      const r = await reply(c, conv, { tools: IMAGE_TOOLS, run, ctl }).catch(() => null);
      const fix = jsonOf(r?.text);
      if (fix && typeof fix === 'object') {
        for (const [n, it] of Object.entries(fix.replace || {})) if (Number(n) >= 1 && Number(n) <= items.length && it && typeof it === 'object') items[Number(n) - 1] = it;
        const drop = new Set((Array.isArray(fix.drop) ? fix.drop : []).map(Number));
        const kept = items.filter((_, i) => !drop.has(i + 1));
        items.length = 0;
        items.push(...kept, ...(Array.isArray(fix.add) ? fix.add : []));
      }
      save();
      // Still wrong after the fix: the item is left out (quality first: a question that grades wrong teaches wrong).
      const again = (await engine(['practice-check', path.relative(ws, out).replace(/\\/g, '/'), '--count', String(total)]).catch(() => null)) || { problems: [] };
      const still = flagged(Array.isArray(again.problems) ? again.problems : []);
      if (still.size) {
        const kept = items.filter((_, i) => !still.has(i + 1));
        items.length = 0;
        items.push(...kept);
        save();
      }
    }
    return { ok: true, summary: `${items.length} ${cards ? 'cards' : 'questions'} written.`, usage: conv.usage };
  } catch (err) {
    // (What's written so far is kept: ingest saves it.)
    if (items.length) fs.mkdirSync(path.dirname(out), { recursive: true }), fs.writeFileSync(out, JSON.stringify({ [key]: items }, null, 1));
    return { ok: false, summary: words(c, err), usage: conv.usage, stopped: !!err?.stopped };
  }
}

// ---------- Worked steps for a chapter's saved questions ----------
/** Write the walkthroughs a steps brief asks for into `output` (a JSON array of fixes): { ok, summary, usage }. */
async function steps(briefRel, outputRel, { ws, step = () => {}, ctl = {} }) {
  const brief = fs.readFileSync(path.join(ws, briefRel), 'utf8');
  const keys = [...brief.matchAll(/\bk=([0-9a-f]{6,})\b/g)].map((m) => m[1]);
  if (!keys.length) return { ok: true, summary: 'Nothing needs worked steps.' };
  const c = await clientFor('steps');
  if (c.error) return { ok: false, summary: c.error };
  const conv = conversation(skillText('kea-steps'), keys.length > PART.steps ? `${brief}\n\n---\nWrite them in parts: first the first ${PART.steps} questions, as a JSON array. Kea asks for the next part after that.` : brief);
  const done = new Map();
  try {
    for (let part = 0; done.size < keys.length && part < Math.ceil(keys.length / PART.steps) + 2; part++) {
      const left = keys.filter((k) => !done.has(k));
      if (part > 0) conv.messages.push({ role: 'user', content: `Now the next ${Math.min(PART.steps, left.length)}: ${left.slice(0, PART.steps).map((k) => `k=${k}`).join(', ')}. A JSON array, as before.` });
      step(`Writing worked steps ${done.size + 1}–${Math.min(keys.length, done.size + PART.steps)} of ${keys.length}…`, 10 + Math.round((80 * done.size) / keys.length));
      const r = await reply(c, conv, { ctl });
      const got = jsonOf(r.text);
      const list = (Array.isArray(got) ? got : []).filter((f) => f && keys.includes(f.k) && !done.has(f.k));
      if (!list.length) break;
      for (const f of list) done.set(f.k, f);
    }
  } catch (err) {
    if (!done.size) return { ok: false, summary: words(c, err), usage: conv.usage, stopped: !!err?.stopped };
  }
  const out = path.join(ws, outputRel);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, JSON.stringify([...done.values()], null, 1));
  return { ok: done.size > 0, summary: `Worked steps for ${done.size} of ${keys.length} questions.`, usage: conv.usage };
}

module.exports = { way, practice, steps, _test: { deps, jsonOf, flagged, skillText, NOTE } };
