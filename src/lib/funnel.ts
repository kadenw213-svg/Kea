// The model funnel: each message to Claude goes to the size of model it needs. A quick rephrase of a highlighted
// sentence runs on Haiku and comes back in seconds; ordinary edits and questions run on Sonnet; grading against a
// rubric, whole-paper reviews, research, outlines and design work run on the strongest model (the one chosen in
// Settings, Opus 5.5 unless changed). Rules only, no extra call to decide. Off (Settings → Assistant → Advanced):
// every message uses the chosen model, as before.
// (Kea 0.117, from a side-by-side test of real sidebar requests judged blind, scripts/ai-eval/sidebar.mjs: Opus beat
// Sonnet on every heavy job; Sonnet beat Haiku on ordinary edits; Haiku matched Sonnet only on grammar and spelling
// fixes, definitions and formatting, so only those stay on Haiku. Rephrasing, shortening and translating went to
// Sonnet, which did them better.)

export type Tier = 'quick' | 'standard' | 'deep';

export interface FunnelInput {
  /** What the person typed (or the starter / button they pressed). */
  text: string;
  /** How many characters are highlighted in the file (0: nothing). */
  selection: number;
  /** The file is linked to an assignment (its rubric goes to Claude). */
  assignment: boolean;
  /** Images or PDFs attached to this message. */
  attachments: number;
  /** What kind of file is open ("document", "spreadsheet", "presentation", "image", "video", "PDF"...). */
  noun: string;
  /** How long the open file is, in characters (0 or missing: unknown). */
  size?: number;
}

export interface Route {
  tier: Tier;
  model: string;
  effort: string;
  /** One plain line on why (shown in the tooltip on the answer). */
  why: string;
}

export const QUICK_MODEL = 'claude-haiku-5-5';
export const STANDARD_MODEL = 'claude-sonnet-5-5';

const DEEP = [
  /\brubric\b/i,
  /\b(grade|grading|score|marks?)\b/i,
  /\b(review|check|critique|evaluate|assess|proofread)\b.*\b(whole|entire|all of|paper|essay|draft|document|report|this)\b/i,
  /\bbefore i (submit|turn (it )?in|hand (it )?in)\b/i,
  /\b(outline|counter-?argument|restructure|reorgani[sz]e)\b/i,
  // (Working on a thesis or an argument, not asking what it is: "what is my thesis?" is an ordinary question.)
  /\b(write|draft|improve|strengthen|fix|develop|revise|rework|sharpen|help|better|stronger|weak(?:er)?)\b.*\b(thesis|argument|claim)\b|\b(thesis|argument|claim)\b.*\b(stronger|weak|better|improve|work|help|arguable)\b/i,
  /\b(rewrite|redo|revise)\b.*\b(whole|entire|all|paper|essay|document|draft)\b/i,
  /\b(sources?|citations?|cite|works cited|bibliography|references|research)\b/i,
  /\b(design|redesign|layout|deck|slides?|poster|flier|flyer|brochure|infographic|logo)\b/i,
  /\b(plan|schedule)\b.*\b(finish|on time|due)\b/i,
  /\b(analy[sz]e|compare|explain why|step by step|prove|derive)\b/i,
  /\b(formula|pivot|macro|budget|forecast|model)\b/i
];
const QUICK = [
  /\b(synonyms?|antonyms?|another word|better word)\b/i,
  /\b(define|definition|what does .{1,40} mean|meaning of)\b/i,
  /\b(fix|correct|check)\b.*\b(grammar|spelling|typos?|punctuation|capitali[sz]ation)\b|\b(grammar|spelling|typos?|punctuation)\b.*\b(fix|correct|check)\b/i,
  /\b(make (it|this) )?(bold|italics?|underlined?|bigger|smaller|uppercase|lowercase|title case)\b/i,
  /\b(spell|pronounce|abbreviat)/i
];
// The deep pattern a small grammar or spelling check on a highlighted passage also matches ("check … this").
const CHECK_ANY = DEEP[2];
// The whole of a long file (about 4,000 words and up), read closely.
const WHOLE = /\b(summari[sz]e|summary|overview|main (points|ideas)|key (points|ideas|takeaways)|whole|entire|everything|all of (it|this)|go through)\b/i;
const LONG_FILE = 24_000;

/** Which model a message needs. `chosen` and `effort` are the Settings choices (the deep tier uses them). */
export function route(input: FunnelInput, chosen = 'claude-opus-5-5', effort = 'medium'): Route {
  const text = input.text.trim();
  const deep = (why: string): Route => ({ tier: 'deep', model: chosen, effort, why });
  // Pictures and PDFs to study, and visual work, need the strongest model.
  if (input.attachments > 0) return deep('Attached files to study');
  if (['presentation', 'image', 'video'].includes(input.noun) && !QUICK.some((r) => r.test(text))) return deep(`Design work in a ${input.noun}`);
  const hit = DEEP.find((r) => r.test(text));
  const small = input.selection > 0 && input.selection <= 1200 && QUICK.some((r) => r.test(text));
  // (A spelling or grammar check of a highlighted passage says "check … this" too: still a small job.)
  if (hit && !(small && hit === CHECK_ANY)) return deep('Needs careful reading and judgment');
  if ((input.size || 0) > LONG_FILE && WHOLE.test(text)) return deep('A long file to read closely');
  // A small job on a highlighted passage: the quick model.
  if (small) return { tier: 'quick', model: QUICK_MODEL, effort: 'low', why: 'A small fix to the highlighted text' };
  if (!input.selection && text.length <= 120 && QUICK.slice(0, 2).some((r) => r.test(text))) return { tier: 'quick', model: QUICK_MODEL, effort: 'low', why: 'A quick lookup' };
  // A long or open request on a file with a rubric still gets the strongest model.
  if (input.assignment && text.length > 280) return deep('A long request about an assignment');
  return { tier: 'standard', model: STANDARD_MODEL, effort: effort === 'low' ? 'low' : 'medium', why: 'An ordinary edit or question' };
}

// On Kea's AI (everyone not on their own Claude, owner's decision 2026-11-29): Sonnet for everything, deep work too,
// except the two kinds of job that need Opus: analysing data, and building something complicated.
const DATA = /\b(analy[sz]e|analysis|analyzing|analysing)\b.*\b(data|dataset|numbers|results|survey|responses|spreadsheet|table|sales|scores|statistics?)\b|\b(regression|statistical|statistics|standard deviation|variance|correlation|pivot ?table|forecast(ing)?|trend ?line|significance|t-?test|chi-?square)\b/i;
const BUILD = /\b(build|create|make|design|set up|put together|generate|draft)\b.*\b(presentation|deck|slides?|poster|flyer|flier|brochure|infographic|dashboard|tracker|budget|financial model|model|spreadsheet|workbook|website|web ?page|app|template|form|database|macro|schedule for|timeline)\b/i;
// (Owner, 2026-11-29: "for the things that actually miss stuff we probably need to actually up the model".) The jobs
// where Sonnet missed things in the side-by-side test (scripts/ai-eval/sidebar.mjs): grading against a rubric (Opus
// 8.0, Sonnet 6.5), whole-paper reviews and the pre-submit check (8.0-8.5 vs 6-7.5, planted problems missed), checking
// a lab report's calculations (9.0 vs 6.5), and analysing or restructuring an argument (9.0 vs 7.5). Comparing two
// parts of a paper tied (7.5 each), so it stays on Sonnet.
const MISSES = [
  /\brubric\b/i,
  /\b(grade|grading|score it|marks?)\b/i,
  /\bbefore i (submit|turn (it )?in|hand (it )?in)\b/i,
  /\b(review|check|critique|evaluate|assess|proofread|look over|go through)\b.*\b(whole|entire|all of|paper|essay|draft|lab report|report|everything|mistakes|errors)\b/i,
  /\b(check|verify|double-?check)\b.*\b(calculations?|math|my work|answers?|numbers|results)\b/i,
  /\b(restructure|reorgani[sz]e|counter-?argument)\b/i,
  /\b(analy[sz]e|critique|evaluate)\b.*\b(argument|structure|reasoning|essay|paper)\b/i
];
/**
 * Whether a request needs the strongest model on Kea's AI: data analysis, building something complicated, or a job
 * Sonnet was shown to miss things on (MISSES).
 */
export function needsStrongest(input: FunnelInput): boolean {
  const text = input.text.trim();
  if (MISSES.some((r) => r.test(text))) return true;
  if (DATA.test(text)) return true;
  if (input.noun === 'spreadsheet' && /\b(formula|formulas|pivot|macro|analy[sz]e|model|budget|forecast|chart|summari[sz]e)\b/i.test(text)) return true;
  if (BUILD.test(text)) return true;
  // Building in a deck or a design file (not a small text change there).
  if (['presentation', 'image', 'video'].includes(input.noun) && !QUICK.some((r) => r.test(text)) && /\b(add|make|build|create|design|redesign|lay ?out|slides?|page)\b/i.test(text)) return true;
  return false;
}

/** On Kea's AI: the deep tier is Sonnet unless the job needs Opus (needsStrongest). */
export function forKea(r: Route, input: FunnelInput | null): Route {
  if (r.tier === 'quick') return r;
  if (input && needsStrongest(input)) return { ...r, tier: 'deep', model: 'claude-opus-5-5', why: MISSES.some((x) => x.test(input.text)) ? 'Needs careful reading and judgment' : DATA.test(input.text) ? 'Data analysis' : 'Building something complicated' };
  return { ...r, model: STANDARD_MODEL };
}

/** A tier chosen by a button that knows what it needs. */
export function routeFor(tier: Tier, chosen = 'claude-opus-5-5', effort = 'medium'): Route {
  if (tier === 'quick') return { tier, model: QUICK_MODEL, effort: 'low', why: 'A quick job' };
  if (tier === 'standard') return { tier, model: STANDARD_MODEL, effort: effort === 'low' ? 'low' : 'medium', why: 'An ordinary pass over the file' };
  return { tier, model: chosen, effort, why: 'Needs careful reading and judgment' };
}

export const TIER_LABEL: Record<Tier, string> = { quick: 'Quick', standard: 'Standard', deep: 'Deep' };

/** "Claude Haiku 5.5" from "claude-haiku-5-5". */
export const modelLabel = (m: string) =>
  m
    .replace(/^claude-/, '')
    .replace(/-(\d+)-(\d+)$/, ' $1.$2')
    .replace(/-(\d+)$/, ' $1')
    .replace(/^./, (c) => c.toUpperCase());
