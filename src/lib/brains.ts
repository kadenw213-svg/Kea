// "Which AI" (Kea 0.147): every AI a pipeline step can run on, side by side. Owner, 2026-12-09: "the ability to link to
// different ai providers at the same time so you can have the option to choose in the pipeline which ai to use for
// each task". Pure (no stores), so the tests load it; the window fills in what's connected (BrainEnv) from lib/ownAi.ts.
//
// A step's brain is one string (its "model" setting, as before):
//   - "default": Settings → Pipelines → Model for AI steps;
//   - "kea": Kea's AI (the Kea account; Kea picks the Claude model);
//   - "plan:<claude model>": the person's own Claude plan ("plan:claude-opus-5-5");
//   - "<claude model>": Claude on the person's usual AI route (older pipelines, and the Claude API key);
//   - "own:<connection id or provider>:<model>": one of their own connections ("own:3f9a…:gpt-6.2-sol"). A provider in
//     place of the id ("own:gemini:gemini-3.8-flash") means the first connection of that kind: the pipeline AI builder
//     and shared pipelines write it that way, and it shows "Connect Google Gemini" where nothing of that kind is here;
//     since Kea 0.155 every choice is saved that way (PC-independent: electron/core/engine/aiRef.cjs), with the connection's name
//     when it isn't just the provider's ("own:openai@Work%20key:gpt-6.2-sol"), so it follows the person to other PCs
//     and resolves there to a connection of the same provider, the same name and model first (findConnIn);
//   - "local:<key>": a model Kea downloads to this PC ("local:llm/light").
//
// Owner, same day: "i want some stuff to use claude and some to use gpt etc ... claude should be able to do everything it
// shouldnt be a capability issue, i just want the customizability." So Claude (the person's usual route: Kea's AI, or
// their Claude plan or key) is the default for every task and nothing nudges anyone to switch. The choice is set in
// places: per kind of task ("Which AI does what", Settings → Pipelines), per pipeline (its settings), or per step.

export type Via = 'kea' | 'api' | 'plan' | 'own' | 'local';
export type Need = 'strong' | 'cheap' | 'video';
export type ConnType = 'anthropic' | 'gemini' | 'openai';

export interface ModelFacts {
  vision: boolean;
  video: boolean;
  audio: boolean;
  tools: boolean;
  cheap: boolean;
  strong: boolean;
  /** What it's especially good at: 'writing', 'reasoning'. */
  good: string[];
  /** Dollars per million tokens, or null when unknown (it varies, or Kea doesn't know the model). */
  price: { in: number; out: number } | null;
  free?: boolean;
}

/** Claude models people pick by name (the same as assistant.ts MODEL_CHOICES; kept here so this file stays pure). */
export const CLAUDE: { id: string; label: string; note: string; planOnly?: boolean }[] = [
  { id: 'claude-opus-5-5', label: 'Opus 5.5', note: 'Best for most work' },
  { id: 'claude-sonnet-5-5', label: 'Sonnet 5.5', note: 'Fast and capable' },
  { id: 'claude-haiku-5-5', label: 'Haiku 5.5', note: 'Quickest' },
  { id: 'claude-fable-5-2', label: 'Fable 5.2', note: 'Most capable', planOnly: true }
];
const claudeLabel = (id: string) => CLAUDE.find((m) => m.id === id)?.label || id;

// ---------- What each model can do, and roughly what it costs ----------
// Prices: research/media-ai-2026-12-09.md section 3 (list prices, per million tokens, in / out). Rough: a run's real
// cost depends on how much goes in. Models Kea doesn't know get no price and the provider's usual abilities.
const TABLE: [RegExp, Partial<ModelFacts>][] = [
  [/claude-fable|(^|\/)fable/, { strong: true, good: ['writing', 'reasoning'], price: { in: 8, out: 40 } }],
  [/claude-opus|(^|\/)opus|claude-opus/, { strong: true, good: ['writing', 'reasoning'], price: { in: 4, out: 20 } }],
  [/claude-sonnet|sonnet/, { good: ['writing'], price: { in: 2, out: 10 } }],
  [/claude-haiku|haiku/, { cheap: true, price: { in: 0.1, out: 0.5 } }],
  [/gpt-6\.2-astra/, { strong: true, good: ['reasoning', 'writing'], price: { in: 8, out: 40 } }],
  [/gpt-6\.2-sol/, { good: ['writing'], price: { in: 2, out: 10 } }],
  [/gpt-6-luna/, { cheap: true, price: { in: 0.1, out: 0.5 } }],
  [/gpt-5-nano/, { cheap: true, price: { in: 0.05, out: 0.4 } }],
  [/gpt-5-mini/, { cheap: true, price: { in: 0.25, out: 2 } }],
  [/gpt-5/, { good: ['reasoning'], price: { in: 1.25, out: 10 } }],
  [/gemini-4-carbon|gemini-[\d.]+-pro/, { strong: true, good: ['reasoning'], price: { in: 4, out: 20 } }],
  [/flash-lite/, { cheap: true, price: { in: 0.25, out: 1.5 } }],
  [/gemini-[\d.]+-flash/, { price: { in: 0.75, out: 3.75 } }],
  [/grok-[\d.]+-mini|grok-3-mini/, { cheap: true, price: { in: 0.3, out: 0.5 } }],
  [/grok/, { good: ['reasoning'], price: { in: 2, out: 6 } }],
  [/mistral-large/, { price: { in: 0.7, out: 2.1 } }],
  [/mistral-medium/, { price: { in: 0.4, out: 2 } }],
  [/mistral-small|ministral/, { cheap: true, price: { in: 0.15, out: 0.6 } }],
  [/codestral/, { price: { in: 0.3, out: 0.9 } }],
  [/deepseek-(reasoner|v4-pro|pro)/, { good: ['reasoning'], price: { in: 1.32, out: 3.96 } }],
  [/deepseek/, { cheap: true, price: { in: 0.3, out: 1.2 } }],
  [/gpt-oss-120b/, { cheap: true, price: { in: 0.33, out: 0.71 } }],
  [/llama-3\.3-70b/, { cheap: true, price: { in: 0.6, out: 0.8 } }]
];
/**
 * Gemini Flash's text price doubles on 1 January 2027 (Google's pricing page, research/media-ai-2026-12-09.md; audit
 * 2026-12-11 M7), like the voice price switch in core/connect/genPrices.ts. Flash-Lite isn't changed.
 */
export const GEMINI_FLASH_DOUBLES = '2027-01-01';
const flashDoubled = (m: string, now: number) => /gemini-[\d.]+-flash/.test(m) && !/flash-lite/.test(m) && now >= Date.parse(`${GEMINI_FLASH_DOUBLES}T00:00:00Z`);
const SEES = /claude|gpt-(4o|4\.1|[5-9])|gemini|grok-4|pixtral|mistral-(medium|large|small)|vision|[-_.]vl\b|vl[-:]|llava|gemma-?3|minicpm-v|moondream|deepseek-flash/i;

/**
 * What a model can do. `type`: its connection type (Gemini's own API takes video and sound in; Anthropic's and the
 * OpenAI-compatible ones take pictures). `local`: a model on the person's own PC or server (free).
 */
export function factsOf(model: string, type: ConnType = 'anthropic', local = false, now = Date.now()): ModelFacts {
  const m = String(model || '').toLowerCase();
  const found = TABLE.find(([re]) => re.test(m))?.[1] || {};
  const row = found.price && flashDoubled(m, now) ? { ...found, price: { in: found.price.in * 2, out: found.price.out * 2 } } : found;
  const video = type === 'gemini';
  return {
    vision: type !== 'openai' || SEES.test(m),
    video,
    audio: video,
    tools: true,
    cheap: !!row.cheap || local,
    strong: !!row.strong,
    good: row.good || [],
    price: local ? { in: 0, out: 0 } : row.price || null,
    ...(local ? { free: true } : {})
  };
}
/** Kea's AI: Claude, Kea picks the model (Sonnet, Opus for the heaviest jobs), within the account's free allowance. */
export const KEA_FACTS: ModelFacts = { vision: true, video: false, audio: false, tools: true, cheap: false, strong: true, good: ['writing', 'reasoning'], price: null };
/** A model Kea downloads to this PC: small, free, text only, no tools. */
export const LOCAL_FACTS: ModelFacts = { vision: false, video: false, audio: false, tools: false, cheap: true, strong: false, good: [], price: { in: 0, out: 0 }, free: true };

// ---------- Brain ids ----------
export interface ParsedBrain {
  kind: 'default' | 'kea' | 'plan' | 'claude' | 'own' | 'local' | 'unknown';
  model?: string;
  /** own: the connection id or provider id. */
  conn?: string;
}
export function parseBrain(raw: unknown): ParsedBrain {
  const s = String(raw ?? '').trim();
  if (!s || s === 'default' || s === 'auto') return { kind: 'default' };
  if (s === 'kea') return { kind: 'kea' };
  if (s.startsWith('plan:')) return { kind: 'plan', model: s.slice(5) || 'claude-opus-5-5' };
  if (s.startsWith('own:')) {
    const rest = s.slice(4);
    const i = rest.indexOf(':');
    if (i < 1 || i === rest.length - 1) return { kind: 'unknown' };
    return { kind: 'own', conn: rest.slice(0, i), model: rest.slice(i + 1) };
  }
  if (s.startsWith('local:')) return { kind: 'local', model: s.slice(6) };
  if (/^claude-/.test(s)) return { kind: 'claude', model: s };
  return { kind: 'unknown', model: s };
}
/** Where a brain's requests go. `usual`: the person's AI route (Settings → AI: Kea's AI, their key or their plan). */
export function routeOfBrain(raw: unknown, usual: 'kea' | 'api' | 'plan' | 'own', ownMain = ''): { via: Via; model: string } {
  const b = parseBrain(raw);
  // (Kea 0.186: with another AI running everything, "Default" and a Claude model name mean that AI: no Claude here.)
  if (usual === 'own' && (b.kind === 'default' || b.kind === 'claude' || b.kind === 'kea') && ownMain) return { via: 'own', model: ownMain };
  if (b.kind === 'kea') return { via: 'kea', model: 'default' };
  if (b.kind === 'plan') return { via: 'plan', model: b.model! };
  if (b.kind === 'own') return { via: 'own', model: String(raw) };
  if (b.kind === 'local') return { via: 'local', model: String(raw) };
  if (b.kind === 'claude') return { via: usual, model: b.model! };
  return { via: usual, model: 'default' };
}
/** Whether a brain is Claude (Kea's AI, a plan, the API key, or an Anthropic connection): web search needs it. */
export function isClaudeBrain(raw: unknown, env?: Pick<BrainEnv, 'connections'>): boolean {
  const b = parseBrain(raw);
  if (b.kind === 'own') {
    const c = env ? findConnIn(env.connections, b.conn!, b.model) : null;
    return (c ? c.provider : splitRef(b.conn!).provider) === 'anthropic';
  }
  return b.kind !== 'local' && b.kind !== 'unknown';
}

// ---------- Choices that follow the person to other PCs (Kea 0.155; the same rules as electron/core/engine/aiRef.cjs) ----------
/** "openai@Work%20key" → { provider: 'openai', label: 'Work key' }; an id or a bare provider → { provider: it, label: '' }. */
export function splitRef(ref: string): { provider: string; label: string } {
  const s = String(ref || '');
  const at = s.indexOf('@');
  if (at < 1) return { provider: s, label: '' };
  let label = s.slice(at + 1);
  try {
    label = decodeURIComponent(label);
  } catch {}
  return { provider: s.slice(0, at), label };
}
/** A connection's PC-independent reference: its provider, plus its name when that isn't just the provider's. */
export function portableRef(c: { provider: string; name?: string; providerLabel?: string }): string {
  const name = String(c?.name || '').trim();
  if (!c?.provider) return '';
  return name && name !== c.providerLabel && name.toLowerCase() !== c.provider.toLowerCase() ? `${c.provider}@${encodeURIComponent(name).slice(0, 160)}` : c.provider;
}
const listsModel = (c: { model?: string; customModels?: string[]; models?: ({ id: string } | string)[] }, model?: string) => !!model && (c.model === model || (c.customModels || []).includes(model) || (c.models || []).some((m) => (typeof m === 'string' ? m : m?.id) === model));
/**
 * The connection a reference means on this PC, or null: its id; else a connection of the provider, the one with the
 * same name first, then one that lists the model. Never one of another provider (no silent fallback).
 */
export function findConnIn<T extends { id: string; provider: string; name?: string; model?: string; customModels?: string[]; models?: ({ id: string } | string)[] }>(list: T[], ref: string, model?: string): T | null {
  const all = list || [];
  const byId = all.find((c) => c.id === ref);
  if (byId) return byId;
  const { provider, label } = splitRef(ref);
  const same = all.filter((c) => c.provider === provider);
  if (!same.length) return null;
  const named = label ? same.filter((c) => String(c.name || '').trim().toLowerCase() === label.toLowerCase()) : [];
  const pool = named.length ? named : same;
  return pool.find((c) => listsModel(c, model)) || pool[0];
}
/**
 * A brain in the PC-independent form: an own choice naming one of this PC's connections by id becomes
 * "own:<provider>[@name]:<model>". Anything else (Claude, Kea's AI, local models, choices already portable, ids of
 * connections not here) is left as it is.
 */
export function portableBrain(raw: unknown, conns: { id: string; provider: string; name?: string; providerLabel?: string }[]): string {
  const s = String(raw ?? '');
  const b = parseBrain(s);
  if (b.kind !== 'own') return s;
  const c = (conns || []).find((x) => x.id === b.conn);
  return c ? `own:${portableRef(c)}:${b.model}` : s;
}
/** The id a connection's model gets in the picker: portable, unless another connection here would share it. */
export function optionRef(c: BrainConn, all: BrainConn[]): string {
  const ref = portableRef(c);
  return all.some((x) => x !== c && x.provider === c.provider && portableRef(x) === ref) ? c.id : ref;
}

// ---------- What's connected (the window fills it in) ----------
export interface BrainConn {
  id: string;
  name: string;
  provider: string;
  providerLabel: string;
  type: ConnType;
  local: boolean;
  models: { id: string; label: string }[];
}
export interface BrainEnv {
  /** Settings → AI's route right now. */
  usual: 'kea' | 'api' | 'plan' | 'own';
  /** The AI that runs everything when `usual` is 'own' (Kea 0.186). */
  ownMain?: string;
  signedIn: boolean;
  /** Kea Plus allows own AI (connections, the plan, the API key). */
  plusAllowed: boolean;
  /** Signed in to Claude on this PC (Claude Code). */
  planReady: boolean;
  /** The plan path isn't switched off from the Kea account server. */
  planAllowed: boolean;
  /** An Anthropic API key is saved (Settings → AI → Advanced). */
  claudeKey: boolean;
  connections: BrainConn[];
  /** Kea's providers ({ id, label, local }), to name a provider a step asks for that isn't connected. */
  providers: { id: string; label: string; local: boolean }[];
  locals: { key: string; label: string }[];
  /** Settings → Pipelines' "All AI steps" (the older single default), for "Default". */
  pipelineDefault: string;
  /** "Which AI does what" (Settings → Pipelines): a brain per kind of task ('default' or missing: Claude). */
  kinds?: Record<string, string>;
  /** The open pipeline's own per-kind choices (its settings), over the ones in Settings. */
  flowKinds?: Record<string, string>;
}

// ---------- Kinds of task ("Which AI does what") ----------
export interface TaskKind {
  id: string;
  label: string;
  /** The steps of this kind, in words. */
  what: string;
  steps: string[];
}
export const TASK_KINDS: TaskKind[] = [
  { id: 'writing', label: 'Writing', what: 'The AI step, AI: Write, Follow my guidelines', steps: ['ai', 'ai-write', 'ai-guidelines'] },
  { id: 'sorting', label: 'Sorting & classifying', what: 'AI: Classify', steps: ['ai-classify'] },
  { id: 'extracting', label: 'Pulling out details', what: 'AI: Extract fields', steps: ['ai-extract'] },
  { id: 'summarizing', label: 'Summarizing', what: 'AI: Summarize', steps: ['ai-summarize'] },
  { id: 'judging', label: 'Judging & comparing', what: 'Compare’s AI judge, picking keyframes and takes', steps: ['compare', 'dir-bible', 'dir-keyframes', 'dir-pick'] },
  // (Kea 0.149: Direct a video's storyboard and review.)
  { id: 'directing', label: 'Directing', what: 'Direct a video: the storyboard and the review of the cut', steps: ['dir-storyboard', 'dir-review'] },
  { id: 'web', label: 'Web agent', what: 'Browse the web for me, Search the web', steps: ['webagent', 'search'] },
  { id: 'building', label: 'Building pipelines', what: 'The AI that builds and changes pipelines with you', steps: [] }
];
/** The kind of task a step type is, or null. */
export const kindOf = (type?: string): TaskKind | null => TASK_KINDS.find((k) => !!type && k.steps.includes(type)) || null;
/** The setting that holds a kind's AI. */
export const kindKey = (kind: string) => `pipelines.ai.${kind}`;
/**
 * The AI chosen for building pipelines, as the builder can use it (audit 2026-12-11 M9). `use`: false means the usual
 * AI builds. `notice`: when the choice can't be used because Kea Plus is off, one line for the chat; every pipeline
 * step says the same in its run log (brainRoute.ts), and the builder fell back without a word.
 */
export function builderChoice(raw: unknown, plusAllowed: boolean | undefined): { use: boolean; notice: string } {
  const b = parseBrain(raw);
  if (b.kind === 'default' || b.kind === 'local' || b.kind === 'unknown') return { use: false, notice: '' };
  if ((b.kind === 'own' || b.kind === 'plan') && plusAllowed === false) return { use: false, notice: `Building on Kea’s AI: ${b.kind === 'plan' ? 'your Claude plan' : 'your own AI'} (Which AI does what → Building pipelines) needs Kea Plus (Settings → Accounts & cloud → Kea Plus).` };
  return { use: true, notice: '' };
}
const isSet = (v: unknown) => !!v && parseBrain(v).kind !== 'default';
/**
 * The brain "Default" means for a kind of task: the pipeline's own choice, else Settings' choice for the kind, else
 * Settings' "All AI steps", else 'default' (Claude on the person's usual route).
 */
export function kindDefault(kind: string | undefined, o: { flowKinds?: Record<string, string>; kinds?: Record<string, string>; all?: string }): string {
  if (kind && isSet(o.flowKinds?.[kind])) return String(o.flowKinds![kind]);
  if (kind && isSet(o.kinds?.[kind])) return String(o.kinds![kind]);
  if (isSet(o.all)) return String(o.all);
  return 'default';
}
/** A brain's short name for "Default (Writing → Claude)". */
export function shortName(raw: unknown, env: BrainEnv): string {
  const b = parseBrain(raw);
  if (b.kind === 'default' || b.kind === 'kea') return 'Claude';
  if (b.kind === 'plan') return `Claude ${claudeLabel(b.model!)} (your plan)`;
  if (b.kind === 'claude') return `Claude ${claudeLabel(b.model!)}`;
  if (b.kind === 'local') return env.locals.find((x) => x.key === b.model)?.label || String(b.model);
  if (b.kind === 'own') {
    const c = connOf(raw, env);
    return `${b.model}${c ? ` · ${c.name}` : ''}`;
  }
  return String(raw || '');
}

export interface StepNeeds {
  tools: boolean;
  webSearch: boolean;
}
/** What a step asks of its AI (Claude does all of it). */
export function stepNeeds(type: string | undefined, _config: Record<string, any> = {}): StepNeeds {
  return { tools: type === 'ai' || type === 'webagent', webSearch: type === 'search' };
}

export type Badge = 'vision' | 'video' | 'tools' | 'cheap' | 'writing' | 'reasoning' | 'free';
export const BADGE_TEXT: Record<Badge, string> = { vision: 'Sees pictures', video: 'Video in', tools: 'Tools', cheap: 'Cheap', writing: 'Best for writing', reasoning: 'Best for reasoning', free: 'Free' };
export function badgesOf(f: ModelFacts): Badge[] {
  const out: Badge[] = [];
  if (f.vision) out.push('vision');
  if (f.video) out.push('video');
  if (f.tools) out.push('tools');
  if (f.free) out.push('free');
  else if (f.cheap) out.push('cheap');
  if (f.good.includes('writing')) out.push('writing');
  if (f.good.includes('reasoning')) out.push('reasoning');
  return out;
}

/** Tokens one run of a step usually takes (in / out): a rough guide for the price shown. */
export function runTokens(type?: string): { in: number; out: number } {
  if (type === 'ai') return { in: 40000, out: 4000 };
  if (type === 'webagent') return { in: 120000, out: 6000 };
  if (type === 'search') return { in: 8000, out: 1500 };
  if (type === 'compare') return { in: 12000, out: 1600 };
  return { in: 3000, out: 700 };
}
/** "about $0.05 a run", "Free", "Included", "On your plan", or "" when the price isn't known. */
export function priceText(f: ModelFacts, type?: string, via?: Via): string {
  if (via === 'kea') return 'Included with your Kea account';
  if (via === 'plan') return 'On your Claude plan';
  if (f.free) return 'Free';
  if (!f.price) return '';
  const t = runTokens(type);
  const d = (t.in * f.price.in + t.out * f.price.out) / 1e6;
  return d < 0.01 ? 'under $0.01 a run' : `about $${d < 1 ? d.toFixed(2) : d.toFixed(1)} a run`;
}

export interface BrainOption {
  id: string;
  label: string;
  /** The connection or route it's on ("My OpenAI", "Kea’s AI"). */
  sub: string;
  via: Via;
  facts: ModelFacts;
  badges: Badge[];
  price: string;
  /** Why this step can't use it, or ''. */
  disabled: string;
}
export interface BrainGroup {
  id: string;
  label: string;
  options: BrainOption[];
  /** The group's connection (own connections), for "Type a model name…". */
  conn?: BrainConn;
}

/** Why a step can't run on a brain, or ''. */
export function cantDo(needs: StepNeeds, f: ModelFacts, claude: boolean): string {
  // (Kea 0.186: any AI can search: an AI that can't search by itself uses Kea's own web search.)
  void claude;
  if (needs.tools && !f.tools) return 'Can’t use the tools this step needs';
  return '';
}

/** Every brain the person has, grouped for the picker, each with its abilities and rough price for this step. */
export function brainGroups(env: BrainEnv, stepType?: string, config: Record<string, any> = {}): BrainGroup[] {
  const needs = stepNeeds(stepType, config);
  const opt = (id: string, label: string, sub: string, via: Via, f: ModelFacts, claude: boolean): BrainOption => ({ id, label, sub, via, facts: f, badges: badgesOf(f), price: priceText(f, stepType, via), disabled: cantDo(needs, f, claude) });
  const groups: BrainGroup[] = [];
  groups.push({ id: 'kea', label: 'Kea’s AI', options: [opt('kea', 'Kea’s AI', env.signedIn ? 'Kea picks the Claude model' : 'Sign in to your Kea account first', 'kea', KEA_FACTS, true)] });
  if (env.plusAllowed && env.planAllowed && (env.planReady || env.usual === 'plan'))
    groups.push({ id: 'plan', label: 'Your Claude plan', options: CLAUDE.map((m) => opt(`plan:${m.id}`, `Claude ${m.label}`, '', 'plan', factsOf(m.id), true)) });
  if (env.plusAllowed && (env.usual === 'api' || env.claudeKey))
    groups.push({ id: 'claude', label: 'Your Claude API key', options: CLAUDE.filter((m) => !m.planOnly).map((m) => opt(m.id, `Claude ${m.label}`, env.usual === 'api' ? 'Your Claude API key' : 'Your usual AI (Settings → AI)', env.usual, factsOf(m.id), true)) });
  if (env.plusAllowed)
    for (const c of env.connections)
      groups.push({ id: `own:${c.id}`, label: c.name === c.providerLabel ? c.name : `${c.name} (${c.providerLabel})`, conn: c, options: c.models.map((m) => opt(`own:${optionRef(c, env.connections)}:${m.id}`, m.label || m.id, c.name, 'own', factsOf(m.id, c.type, c.local), c.provider === 'anthropic')) });
  if (env.locals.length) groups.push({ id: 'local', label: 'On this PC (free; downloads once)', options: env.locals.map((m) => opt(`local:${m.key}`, m.label, 'On this PC', 'local', LOCAL_FACTS, false)) });
  return groups;
}

/** A connection for an own brain id: by id, or the first of that provider. */
export function connOf(raw: unknown, env: Pick<BrainEnv, 'connections'>): BrainConn | null {
  const b = parseBrain(raw);
  if (b.kind !== 'own') return null;
  return findConnIn(env.connections, b.conn!, b.model);
}

export interface BrainState {
  label: string;
  sub: string;
  facts: ModelFacts;
  via: Via;
  /** Ready to run on this PC. */
  connected: boolean;
  /** What's missing, in words ('' when connected). */
  why: string;
  /** How to connect it. provider: an own provider's id (keyServices id when it has one). */
  connect?: { kind: 'own' | 'plan' | 'account' | 'plus' | 'removed'; provider?: string; label: string };
}
/** A brain as the step shows it, and whether it's connected here (no silent fallback: what's missing is said). */
export function describeBrain(raw: unknown, env: BrainEnv, kind?: string): BrainState {
  const b = parseBrain(raw);
  const yes = (label: string, sub: string, facts: ModelFacts, via: Via): BrainState => ({ label, sub, facts, via, connected: true, why: '' });
  const plusOff = (label: string, sub: string, facts: ModelFacts, via: Via): BrainState => ({ label, sub, facts, via, connected: false, why: 'Your own AI is part of Kea Plus, so this step runs on Kea’s AI until Kea Plus is on.', connect: { kind: 'plus', label: 'Get Kea Plus' } });
  switch (b.kind) {
    case 'default': {
      const d = kindDefault(kind, { flowKinds: env.flowKinds, kinds: env.kinds, all: env.pipelineDefault });
      const k = TASK_KINDS.find((x) => x.id === kind);
      const label = `Default (${k ? `${k.label} → ` : ''}${shortName(d, env)})`;
      if (parseBrain(d).kind === 'default' && env.usual === 'own' && env.ownMain) return { ...describeBrain(env.ownMain, env), label };
      if (parseBrain(d).kind === 'default') return yes(label, usualLabel(env.usual), env.usual === 'kea' ? KEA_FACTS : factsOf('claude-opus-5-5'), env.usual);
      const inner = describeBrain(d, env);
      return { ...inner, label, sub: `${inner.sub || inner.label} · ${env.flowKinds && isSet(env.flowKinds[kind || '']) ? 'this pipeline’s choice' : 'Which AI does what'}` };
    }
    case 'kea':
      return env.signedIn ? yes('Kea’s AI', 'Kea picks the Claude model', KEA_FACTS, 'kea') : { label: 'Kea’s AI', sub: '', facts: KEA_FACTS, via: 'kea', connected: false, why: 'Kea’s AI needs your Kea account.', connect: { kind: 'account', label: 'Sign in to your Kea account' } };
    case 'plan': {
      const f = factsOf(b.model!);
      const label = `Claude ${claudeLabel(b.model!)}`;
      if (!env.plusAllowed) return plusOff(label, 'Your Claude plan', f, 'plan');
      if (!env.planAllowed) return { label, sub: 'Your Claude plan', facts: f, via: 'plan', connected: false, why: 'Using your own Claude plan in Kea is switched off for now. Pick another AI for this step.' };
      if (!env.planReady) return { label, sub: 'Your Claude plan', facts: f, via: 'plan', connected: false, why: 'Your Claude plan isn’t connected on this PC.', connect: { kind: 'plan', label: 'Connect your Claude plan' } };
      return yes(label, 'Your Claude plan', f, 'plan');
    }
    case 'claude':
      if (env.usual === 'own' && env.ownMain) return { ...describeBrain(env.ownMain, env), label: `Claude ${claudeLabel(b.model!)} → your AI` };
      return yes(`Claude ${claudeLabel(b.model!)}`, env.usual === 'kea' ? 'Your usual AI: Kea’s AI picks the model' : usualLabel(env.usual), env.usual === 'kea' ? KEA_FACTS : factsOf(b.model!), env.usual);
    case 'local': {
      const m = env.locals.find((x) => x.key === b.model);
      return yes(m?.label || b.model!, 'On this PC', LOCAL_FACTS, 'local');
    }
    case 'own': {
      const c = connOf(raw, env);
      const pid = c?.provider || splitRef(b.conn!).provider;
      const prov = env.providers.find((p) => p.id === pid);
      const facts = factsOf(b.model!, c?.type || (pid === 'gemini' ? 'gemini' : pid === 'anthropic' ? 'anthropic' : 'openai'), !!(c?.local || prov?.local));
      if (!env.plusAllowed) return plusOff(b.model!, c?.name || prov?.label || 'Your own AI', facts, 'own');
      if (c) return yes(c.models.find((m) => m.id === b.model)?.label || b.model!, c.name, facts, 'own');
      if (prov) {
        const name = prov.label.replace(/ \(on this PC\)$/, '');
        // (A choice made on another PC: its connection's name, when it had one, says which.)
        const named = splitRef(b.conn!).label;
        return { label: b.model!, sub: named ? `${named} (${prov.label})` : prov.label, facts, via: 'own', connected: false, why: `${named ? `“${named}” (${prov.label})` : prov.label} isn’t connected on this PC.`, connect: { kind: 'own', provider: prov.id, label: prov.local ? `Set up ${name}` : `Connect ${name}` } };
      }
      return { label: b.model!, sub: 'A removed connection', facts, via: 'own', connected: false, why: 'The AI connection this step used was removed from this PC.', connect: { kind: 'removed', label: 'Connect an AI' } };
    }
  }
  return { label: String(raw || ''), sub: '', facts: KEA_FACTS, via: env.usual, connected: false, why: 'Kea doesn’t know this AI. Pick another one for this step.' };
}
const usualLabel = (u: 'kea' | 'api' | 'plan' | 'own') => u === 'own' ? 'Your own AI' :  (u === 'kea' ? 'Kea’s AI' : u === 'plan' ? 'Your Claude plan' : 'Your Claude API key');

// ---------- Cost of a run on one of your own ----------
/**
 * Dollars for tokens on a non-Claude brain ("own:…", "local:…"), at the provider's list price when Kea knows it. `conn`
 * tells the connection's type and whether it's local (free). 0 when unknown: the provider's own bill is the truth.
 */
export function ownCost(raw: unknown, u: { input?: number; output?: number; cached?: number }, conn?: Pick<BrainConn, 'type' | 'local'> | null): number {
  const b = parseBrain(raw);
  if (b.kind === 'local') return 0;
  if (b.kind !== 'own') return 0;
  const f = factsOf(b.model!, conn?.type || 'openai', !!conn?.local);
  if (!f.price) return 0;
  return ((u.input || 0) * f.price.in + (u.output || 0) * f.price.out + (u.cached || 0) * f.price.in * 0.1) / 1e6;
}

// (The window registers how to find a connection, so pure code (variants.ts usageCost, usage.ts serviceOf) can price
// and name a step's brain without the store.)
let lookup: ((raw: string) => (Pick<BrainConn, 'type' | 'local' | 'providerLabel' | 'name'> & { provider: string }) | null) | null = null;
let defaultBrain: (kind?: string, flowKinds?: Record<string, string>) => string = () => 'default';
export function setBrainLookup(fn: typeof lookup, def?: typeof defaultBrain) {
  lookup = fn;
  if (def) defaultBrain = def;
}
export const brainConn = (raw: string) => (lookup ? lookup(raw) : null);
/** Where a step's AI use is counted in the usage ledger: "AI" (Kea's AI, Claude), or "AI · <provider>". */
export function aiServiceOf(raw: unknown, type?: string, flowKinds?: Record<string, string>): string {
  let id = String(raw ?? '');
  if (parseBrain(id).kind === 'default') id = defaultBrain(kindOf(type)?.id, flowKinds);
  const b = parseBrain(id);
  if (b.kind === 'plan') return 'AI · your Claude plan';
  if (b.kind === 'local') return 'AI · on this PC';
  if (b.kind === 'own') {
    const c = brainConn(id);
    return `AI · ${c?.providerLabel || splitRef(b.conn!).provider}`;
  }
  return 'AI';
}
