// Direct a video (Kea 0.149): what the directed production steps do at run time (declared in ../directorSpecs.ts; the
// pure logic in ../directorCore.ts).
// - Every step works on one production: a folder with production.json (the storyboard, the bible, every job, every
//   take, the money spent and every AI call's usage), written after each job, so a step run again (Continue after a
//   restart) skips what's done and picks up a job a provider is still working on without paying twice (the Generate
//   job book, electron/pipelines/generate/).
// - Paid jobs go through the Generate steps' main-process side with the person's own keys, each priced first against
//   the production's budget and the pipeline's spending limits.
// - The app's parts are handed in, so the tests drive all of this in plain Node: the AI (setDirectorAi:
//   nodes/directorAsk.ts), frames and contact sheets (setFrameTools: directorAsk.ts), the video editor (setCutOps:
//   nodes/directorCut.ts).
import { api } from '../../../../src/core/packs/api/api';
import { safeFileName } from '../../../../src/core/packs/api/fileNames';
import { registerRun, fileName, joinPath, type RunCtx } from '../runtime';
import { connectionOf, planJobs, providerOf, type GenKind } from '../genSpecs';
import { money, priceJob } from '../../../../src/core/packs/api/genPrices';
// (Kea 0.152: the art director's pairwise judge, an Advanced choice for picking takes.)
import { combine, improveDecision, knockout, pairScores, pairwiseRequest, parsePairwise, sampleTimes, unswap, withDirection, type Combined } from '../artDirector';
import type { Item } from '../types';
import {
  LABELS,
  bibleFrom,
  bibleMarkdown,
  bpmIn,
  composeShotPrompt,
  cutPlan,
  estimateMarkdown,
  estimateProduction,
  frameTimes,
  judgeRequest,
  judgeSystem,
  lineSeconds,
  lookFor,
  measureCut,
  mergeReviewAnswers,
  reviewReask,
  storyboardReask,
  reviewScore,
  storyStyle,
  scriptCheckRequest,
  readScriptFixes,
  scriptTells,
  ttsText,
  rubricKind,
  styleOverrides,
  STYLE_PRESETS,
  matchRefs,
  maxClipSeconds,
  mixOf,
  normalizeStoryboard,
  overBudget,
  parseJudge,
  parseReview,
  partsFor,
  pickBest,
  readStoryboardMarkdown,
  refPrompt,
  retakeDecision,
  reviewActions,
  reviewMarkdown,
  reviewRequest,
  routeRefs,
  snapToSong,
  storyboardMarkdown,
  storyboardRequest,
  takePrice,
  toSrt,
  toVtt,
  captionCues,
  exportSettings,
  EXPORT_PRESETS,
  jsonFrom,
  usageByStage,
  wordsOf,
  type Bible,
  type CutInput,
  type Cue,
  type MixPreset,
  type Review,
  type Shot,
  type StageSettings,
  type Storyboard,
  type TakeScore,
  type UsageRow,
  type Word
} from '../directorCore';

// ---------- What the app hands in ----------
export type Block = { type: 'text'; text: string } | { type: 'image' | 'video'; source: { type: 'base64'; media_type: string; data: string } };
export interface DirectorAiRequest {
  stage: string;
  system: string;
  content: Block[];
  /** The step's "Which AI" ("default": its kind of task in Which AI does what). */
  model: string;
  /** The step type (its kind of task: Directing or Judging). */
  type: string;
  effort?: string;
}
export interface DirectorAiAnswer {
  text: string;
  usage: { input: number; cacheRead: number; cacheWrite: number; output: number };
  turns: number;
  ms: number;
  model: string;
  via: string;
  cost?: number;
}
export interface DirectorAi {
  ask(req: DirectorAiRequest, ctx: RunCtx): Promise<DirectorAiAnswer>;
  /** What the step's AI takes in (pictures; whole videos: Gemini). */
  sees(model: string, type: string, ctx: RunCtx): Promise<{ vision: boolean; video: boolean; label: string }>;
}
export interface Frame {
  data: string;
  mime: string;
  width: number;
  height: number;
}
export interface FrameTools {
  /** Frames of a clip at these times, at most `maxSide` pixels on the long side (JPEG). */
  grab(path: string, times: number[], maxSide: number): Promise<Frame[]>;
  /** A picture, at most `maxSide` pixels (JPEG). */
  still(path: string, maxSide: number): Promise<Frame>;
  /** A contact sheet: the tiles in a grid with their labels, at most `maxSide` pixels. */
  sheet(tiles: { frame: Frame; label: string }[], cols: number, maxSide: number): Promise<Frame>;
  /** The clip's last frame as a PNG at `out` (to chain the next clip from). */
  lastFrame(path: string, out: string): Promise<string>;
  /** `n` frames spread over a clip of unknown length, at most `maxSide` pixels (JPEG): Compare's judge. */
  sample?(path: string, n: number, maxSide: number): Promise<Frame[]>;
}
export interface CutResult {
  project: string;
  slots: { n: number; start: number; seconds: number }[];
  voiceAt: Record<number, number>;
  total: number;
  loudness: { measuredLufs?: number; targetLufs?: number; masterGainDb?: number; limiter?: boolean } | null;
  captions: number;
  notes: string[];
  /** The edit plan the cut was built from, its style and the music's beats (the review measures them). */
  plan?: Record<string, any>;
  style?: string;
  beats?: number[];
  endCard?: { at: number; seconds: number };
  /** The quality floor measured on the built cut (guardrails checkQuality's facts, Kea 0.151). */
  guard?: Record<string, any> | null;
}
export interface CutOps {
  /** Build the cut in the video editor from the input (files by path), and save it. */
  build(ctx: RunCtx, prod: Production, input: CutFiles): Promise<CutResult>;
  /** Export the saved cut with these export_video settings (reframed to `aspect` first when given). */
  exportCut(ctx: RunCtx, project: string, path: string, settings: Record<string, any>, aspect?: string, platforms?: string[]): Promise<string>;
  /** A small preview of the cut for an AI that watches video (Gemini). */
  preview?(ctx: RunCtx, project: string, path: string): Promise<string>;
}
let ai: DirectorAi | null = null;
let frames: FrameTools | null = null;
let cutOps: CutOps | null = null;
export const setDirectorAi = (x: DirectorAi | null) => void (ai = x);
export const setFrameTools = (x: FrameTools | null) => void (frames = x);
/** The app's frame tools (directorAsk.ts), for other steps that show pictures to an AI (Compare's judge). */
export const frameTools = (): FrameTools | null => frames;
/** The app's director AI (directorAsk.ts), for the tests of its transport. */
export const directorAi = (): DirectorAi | null => ai;
export const setCutOps = (x: CutOps | null) => void (cutOps = x);

// ---------- The production ----------
export interface Candidate {
  label: string;
  path: string;
  cost: number;
}
export interface Take {
  id: string;
  attempt: number;
  label: string;
  parts: { path: string; seconds: number }[];
  cost: number;
  score?: TakeScore;
}
export interface ShotState {
  keyAttempt?: number;
  keyframes: Candidate[];
  keyframe?: string;
  keyScores?: Record<string, TakeScore>;
  attempt?: number;
  takes: Take[];
  best?: string;
  judged?: boolean;
  /** The finished clip parts (after polish), or the finished still. */
  final?: { path: string; seconds: number }[];
  still?: string;
  lipsync?: boolean;
  endFrame?: string;
  notes?: string[];
  /** The art director's notes for the next takes (Kea 0.152, pairwise judging): added to their prompts. */
  direction?: string[];
}
export interface JobRec {
  key: string;
  stage: string;
  status: 'held' | 'submitted' | 'done' | 'failed';
  charged: number;
  files?: { path: string; seconds?: number; kind?: string }[];
  meta?: any;
  providerJob?: string;
}
export interface Production {
  v: 1;
  id: string;
  folder: string;
  name: string;
  brief: string;
  created: number;
  format: string;
  cfg: Record<string, Record<string, any>>;
  storyboard: Storyboard;
  bible?: Bible;
  budget: { cap: number; spent: number; byStage: Record<string, number> };
  jobs: Record<string, JobRec>;
  usage: UsageRow[];
  shots: Record<number, ShotState>;
  sound?: { lines: Record<number, { path: string; seconds: number }>; music?: { path: string; seconds: number } | null; sfx: { n: number; path: string; seconds: number; offset?: number }[]; words: Record<number, Word[]>; mix: MixPreset; song?: boolean };
  cut?: CutResult & { srt?: string; vtt?: string; cues?: Cue[] };
  reviews: { round: number; review: Review; did: string[] }[];
  approved?: boolean;
  exports: string[];
  log: string[];
}

const enc = new TextEncoder();
const dec = new TextDecoder();
async function readText(p: string): Promise<string> {
  return dec.decode((await api.readFile(p)).data);
}
async function writeText(p: string, text: string) {
  if (!(await api.writeFile(p, enc.encode(text)))) throw new Error(`Kea couldn’t save ${fileName(p)}.`);
}
const exists = async (p: string) => {
  try {
    return await api.fileExists(p);
  } catch {
    return false;
  }
};
const prodFile = (folder: string) => joinPath(folder, 'production.json');
export async function saveProd(p: Production) {
  await writeText(prodFile(p.folder), JSON.stringify(p, null, 1));
}
/** The production the item that came in belongs to. */
async function prodOf(ctx: RunCtx): Promise<Production> {
  const at = ctx.items.map((i) => String(i.json?.production || '')).find(Boolean);
  if (!at) throw new Error('No production came in. Link this step after the Storyboard step (or a step after it).');
  const file = /production\.json$/i.test(at) ? at : prodFile(at);
  let p: Production;
  try {
    p = JSON.parse(await readText(file));
  } catch {
    throw new Error(`The production’s file ${file} couldn’t be read. Run the pipeline again from the Storyboard step.`);
  }
  p.shots = p.shots || {};
  p.jobs = p.jobs || {};
  p.usage = p.usage || [];
  p.reviews = p.reviews || [];
  p.exports = p.exports || [];
  p.log = p.log || [];
  p.cfg = p.cfg || {};
  return p;
}
const shotOf = (p: Production, n: number): ShotState => (p.shots[n] = p.shots[n] || { keyframes: [], takes: [] });
/** What goes on to the next step: the production, its title and where it stands. */
function out(p: Production, files: string[] = [], extra: Record<string, any> = {}): Item[] {
  return [{ json: { production: prodFile(p.folder), title: p.storyboard.title, shots: p.storyboard.shots.length, spent: Math.round(p.budget.spent * 100) / 100, budget: p.budget.cap, ...extra }, files, text: p.storyboard.title }];
}
const note = (p: Production, ctx: RunCtx, t: string) => {
  ctx.step(t);
  p.log.push(`${new Date().toISOString().slice(11, 19)} ${t}`);
};

// ---------- AI, with every call's usage kept ----------
// (Audit 2026-12-11 M8, which number is which:
//  - tokens: the usage tally (usageTally.cjs), written by the transport (judgeTransport.ts); the one place they count;
//  - dollars: the step's cost (ctx.spend), which the run adds up and the pipelines ledger (usage.ts) keeps per day;
//  - p.usage: this production's own record of each call, written beside it (AI usage.json, Review.md). The step is
//    charged from the row it adds (recordAi), so the two can't disagree, and nothing reads p.usage into another total.)
const IMG_TOKENS = (f: Frame) => Math.ceil((Math.min(f.width * f.height, 1568 * 1568)) / 750);
export function recordAi(ctx: Pick<RunCtx, 'track' | 'spend'>, p: Pick<Production, 'usage'>, stage: string, a: DirectorAiAnswer, o: { t0: number; images: number; chars: number }): UsageRow {
  const row: UsageRow = { stage, model: a.model, via: a.via, input: a.usage.input, cacheRead: a.usage.cacheRead, cacheWrite: a.usage.cacheWrite, output: a.usage.output, turns: a.turns, ms: a.ms || Date.now() - o.t0, images: o.images, chars: o.chars, cost: Math.max(0, Number(a.cost) || 0) };
  p.usage.push(row);
  ctx.track?.({ tokens: row.input + row.cacheRead + row.cacheWrite + row.output, ai: 1 });
  if (row.cost) ctx.spend?.(row.cost);
  return row;
}
async function askAi(ctx: RunCtx, p: Production, stage: string, req: Omit<DirectorAiRequest, 'stage'>): Promise<DirectorAiAnswer> {
  if (!ai) throw new Error('The AI isn’t available here.');
  const t0 = Date.now();
  const a = await ai.ask({ ...req, stage }, ctx);
  const images = req.content.filter((b) => b.type !== 'text').length;
  const chars = req.system.length + req.content.reduce((n, b) => n + (b.type === 'text' ? b.text.length : 0), 0);
  recordAi(ctx, p, stage, a, { t0, images, chars });
  await saveProd(p);
  if (!a.text.trim()) throw new Error('The AI gave back nothing. Try again.');
  return a;
}
const imageBlock = (f: Frame): Block => ({ type: 'image', source: { type: 'base64', media_type: f.mime, data: f.data } });
const dataUri = (f: Frame) => `data:${f.mime};base64,${f.data}`;

// ---------- Paid jobs, priced against the budget, kept in the production ----------
interface JobReq {
  key: string;
  stage: string;
  kind: GenKind;
  provider: string;
  params: Record<string, any>;
  label: string;
  connection?: string;
  base: string;
  timeoutS?: number;
  pollS?: number;
}
async function gen(op: string, args: Record<string, any> = {}): Promise<any> {
  if (!api.pipelinesGen) throw new Error('This copy of Kea can’t run Generate steps yet. Restart Kea to finish its update.');
  const r = await api.pipelinesGen(op, args);
  if (r && typeof r === 'object' && typeof r.error === 'string') throw new Error(r.error);
  return r;
}
/**
 * One paid job: done before (its files are still there): nothing is sent. Otherwise its price is held against the
 * budget (once: a job held before a restart isn't held again), it's sent (or the unfinished one picked up), waited for,
 * and what it cost replaces what was held. The production is saved at every turn.
 */
async function job(ctx: RunCtx, p: Production, j: JobReq): Promise<{ files: { path: string; seconds?: number; kind?: string }[]; cost: number; reused: boolean; meta: any }> {
  const rec = p.jobs[j.key];
  if (rec?.status === 'done' && rec.files?.length && (await Promise.all(rec.files.map((f) => exists(f.path)))).every(Boolean)) return { files: rec.files, cost: 0, reused: true, meta: rec.meta };
  const price = priceJob(j.kind, j.provider, j.params);
  let r: JobRec;
  if (!rec || rec.status === 'failed' || rec.status === 'done') {
    const why = price.live ? '' : overBudget(p.budget.spent, price.dollars, p.budget.cap, j.label);
    if (why) throw new Error(why);
    const held = price.dollars || 0;
    const refuse = ctx.reserve ? ctx.reserve(held) : '';
    if (refuse) throw new Error(refuse);
    r = p.jobs[j.key] = { key: j.key, stage: j.stage, status: 'held', charged: held };
    p.budget.spent += held;
    p.budget.byStage[j.stage] = (p.budget.byStage[j.stage] || 0) + held;
    await saveProd(p);
  } else r = rec;
  const run = `${ctx.execId}:${ctx.node.id}`;
  ctx.onStop(() => void gen('stop', { run }).catch(() => {}));
  const folder = joinPath(p.folder, j.stage === 'bible' ? 'Bible' : j.stage === 'sound' ? 'Sound' : 'Shots');
  let s: any;
  try {
    s = await gen('submit', { provider: j.provider, kind: j.kind, params: j.params, credential: j.connection || connectionOf({ provider: j.provider }), folder, base: j.base, n: 1, numbered: false, key: `director|${p.id}|${j.key}`, run });
  } catch (e) {
    // (Nothing was accepted: what was held goes back.)
    p.budget.spent -= r.charged;
    p.budget.byStage[j.stage] = (p.budget.byStage[j.stage] || 0) - r.charged;
    ctx.spend?.(-r.charged);
    r.status = 'failed';
    r.charged = 0;
    await saveProd(p);
    throw e;
  }
  if (s.reused) note(p, ctx, `${j.label}: picked up the ${providerOf(j.provider)?.title || j.provider} job started before; it isn’t paid for again.`);
  r.status = 'submitted';
  r.providerJob = s.providerJob || '';
  await saveProd(p);
  let w: any;
  try {
    w = await gen('wait', { id: s.id, pollMs: Math.max(1, Number(j.pollS) || 5) * 1000, timeoutMs: (j.timeoutS || 1800) * 1000, run });
  } catch (e) {
    // (Still 'submitted': run again, the job book picks the job up, finished or not, and it isn't held twice. One the
    // provider failed is sent again under the same hold.)
    throw e;
  }
  // (A job sent before a restart was held then; what the provider says it cost replaces it now.)
  const cost = typeof w.cost === 'number' && !s.reused ? w.cost : r.charged;
  const delta = cost - r.charged;
  if (delta) {
    p.budget.spent += delta;
    p.budget.byStage[j.stage] = (p.budget.byStage[j.stage] || 0) + delta;
    ctx.spend?.(delta);
  }
  Object.assign(r, { status: 'done', charged: cost, files: w.files || [], meta: w.meta || null });
  await saveProd(p);
  return { files: w.files || [], cost, reused: !!s.reused, meta: w.meta || null };
}
/** The first job a step's settings ask for (planJobs, the Generate steps' own), with extra settings. */
function jobParams(kind: GenKind, c: Record<string, any>, inFiles: Record<string, any> = {}, extra: Record<string, any> = {}): Record<string, any> {
  const j = planJobs(kind, c, inFiles as any)[0];
  if (!j) throw new Error('Nothing to make.');
  return { ...j.params, ...extra };
}

// ---------- The stage settings from the pipeline (for the estimate) ----------
function stageSettings(ctx: RunCtx): StageSettings {
  const cfg = (t: string) => ctx.flow.nodes.find((n) => n.type === t)?.config;
  const bible = cfg('dir-bible');
  const key = cfg('dir-keyframes');
  const shots = cfg('dir-shots');
  const pick = cfg('dir-pick');
  const polish = cfg('dir-polish');
  const sound = cfg('dir-sound');
  const review = cfg('dir-review');
  return {
    refCandidates: bible ? (bible.make === false ? 0 : Number(bible.candidates) || 2) : 0,
    refProvider: bible?.provider,
    refConfig: bible ? { quality: bible.quality, gmModel: bible.gmModel, falModel: bible.falModel } : {},
    keyCandidates: key ? Number(key.candidates) || 2 : 0,
    keyProvider: key?.provider,
    keyConfig: key ? { quality: key.quality, gmModel: key.gmModel, gmSize: key.gmSize, falModel: key.falModel } : {},
    takes: shots ? Number(shots.takes) || 1 : 0,
    retries: pick ? Number(pick.retries ?? 1) : 0,
    videoProvider: shots?.provider,
    videoConfig: shots ? { rwModel: shots.rwModel, klModel: shots.klModel, resolution: shots.resolution, audio: !!shots.audio, creditPrice: shots.creditPrice } : {},
    upscale: !!polish && polish.upscale !== 'off',
    smooth: !!polish && polish.smooth !== 'off',
    lipsync: !!polish && polish.lipsync !== false,
    polishConfig: polish ? { lipsync: { syModel: polish.syModel } } : {},
    voiceProvider: sound?.voiceProvider,
    music: !!sound && sound.music !== false,
    musicProvider: sound?.musicProvider,
    sfx: !!sound && sound.sfx !== false,
    captions: !!sound && sound.captions !== false,
    reviewRounds: review ? Number(review.rounds ?? 2) : 0,
    reviewShots: review ? Number(review.shots ?? 2) : 0,
    stills: !shots
  };
}

// ---------- 1. Storyboard ----------
/** The platforms a production is made for, from the step's text ("auto": from the shape). */
const platformList = (v: any): string[] => (Array.isArray(v) ? v : String(v || '').split(/[,;\s]+/)).map((x) => String(x).trim().toLowerCase()).filter((x) => x && x !== 'auto');
async function storyboardStep(ctx: RunCtx): Promise<Item[]> {
  const c = ctx.config;
  const brief = String(c.brief || '').trim() || ctx.items.map((i) => i.text || '').join('\n').trim();
  if (!brief) throw new Error('Write the brief: what to make, for whom, and anything that must be in it.');
  const guidelines = String(c.guidelines || '').trim();
  const formatNotes = String(c.formatNotes || '').trim();
  const platforms = platformList(c.platforms);
  const req = storyboardRequest(brief, { format: c.format, aspect: c.aspect, seconds: c.seconds, shots: c.shots, style: c.style, audience: c.audience, preset: c.preset, guidelines, formatNotes, platforms });
  const root = String(c.folder || '').trim() || joinPath(ctx.folder, 'Productions');
  const id = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  // (A temporary production for the AI call's usage; it gets its folder once the title is known.)
  const p: Production = { v: 1, id, folder: '', name: '', brief, created: Date.now(), format: c.format || 'video', cfg: { storyboard: { ...c } }, storyboard: null as any, budget: { cap: Math.max(0, Number(c.budget) || 0), spent: 0, byStage: {} }, jobs: {}, usage: [], shots: {}, reviews: [], exports: [], log: [] };
  ctx.note('The AI is writing the storyboard…');
  // (Before the folder exists the usage row is kept in memory, then written with the production.)
  if (!ai) throw new Error('The AI isn’t available here.');
  const t0 = Date.now();
  const answer = await ai.ask({ stage: 'storyboard', system: req.system, content: [{ type: 'text', text: req.prompt }], model: c.model || 'default', type: 'dir-storyboard', effort: 'medium' }, ctx);
  recordAi(ctx, p, 'storyboard', answer, { t0, images: 0, chars: req.system.length + req.prompt.length });
  let raw = jsonFrom(answer.text);
  // (Audit 2026-12-14 M6: an answer Kea can't read is asked for once more, with what was wrong with it. The answer's
  // shape can't go as structured output yet: assistant:send carries no schema.)
  if (!raw || !Array.isArray(raw.shots) || !raw.shots.length) {
    ctx.note('The storyboard couldn’t be read; asking once more…');
    const t1 = Date.now();
    const again = storyboardReask(answer.text);
    const second = await ai.ask({ stage: 'storyboard', system: req.system, content: [{ type: 'text', text: req.prompt }, { type: 'text', text: again }], model: c.model || 'default', type: 'dir-storyboard', effort: 'medium' }, ctx);
    recordAi(ctx, p, 'storyboard', second, { t0: t1, images: 0, chars: req.system.length + req.prompt.length + again.length });
    raw = jsonFrom(second.text);
  }
  if (!raw) throw new Error('The storyboard didn’t come back in a form Kea could read. Try again.');
  const { storyboard, problems } = normalizeStoryboard(raw, { format: c.format, aspect: c.aspect, maxShots: Number(c.shots) || 40, preset: c.preset, brief, guidelines, formatNotes, platforms });
  if (!storyboard.shots.length) throw new Error('The storyboard has no shots. Try again with a more specific brief.');
  // The script check (Kea 0.151): the sure fixes are already made; lines that still read as AI-written (hype, stock
  // phrases, lists of three, a robotic rhythm) go to the AI once to be rewritten, keeping every fact and their timing.
  if (c.scriptCheck !== false) {
    const asked = storyboard.shots
      .filter((sh) => sh.line)
      .map((sh) => ({ n: sh.n, speaker: sh.line!.speaker, text: sh.line!.text, seconds: sh.seconds, tells: scriptTells(sh.line!.text) }))
      .filter((l) => l.tells.length);
    const whole = scriptTells(storyboard.shots.map((sh) => sh.line?.text || '').filter(Boolean));
    if (asked.length || whole.some((t) => t.kind === 'rhythm' || t.kind === 'tricolon')) {
      const lines = asked.length ? asked : storyboard.shots.filter((sh) => sh.line).map((sh) => ({ n: sh.n, speaker: sh.line!.speaker, text: sh.line!.text, seconds: sh.seconds, tells: whole }));
      const sc = scriptCheckRequest(lines, { brief, guidelines });
      ctx.note('Checking the script for lines that sound AI-written…');
      const t1 = Date.now();
      try {
        const a = await ai.ask({ stage: 'script', system: sc.system, content: [{ type: 'text', text: sc.prompt }], model: c.model || 'default', type: 'dir-storyboard', effort: 'low' }, ctx);
        recordAi(ctx, p, 'script', a, { t0: t1, images: 0, chars: sc.system.length + sc.prompt.length });
        const fixes = readScriptFixes(jsonFrom(a.text), lines);
        for (const [n, text] of Object.entries(fixes)) {
          const sh = storyboard.shots.find((x) => x.n === Number(n));
          if (!sh?.line || sh.line.text === text) continue;
          problems.push(`Shot ${n}’s line rewritten to sound like a person: “${sh.line.text}” → “${text}”.`);
          sh.line.text = text;
        }
      } catch (e: any) {
        problems.push(`The script check’s rewrite didn’t run (${e.message}); the lines are as the storyboard wrote them.`);
      }
    }
  }
  p.storyboard = storyboard;
  p.name = safeFileName(String(c.name || '').trim() || storyboard.title) || 'Production';
  p.folder = joinPath(root, `${p.name} ${new Date().toISOString().slice(0, 10)} ${id.slice(-4)}`);
  for (const t of problems) note(p, ctx, t);
  const est = estimateProduction(storyboard, stageSettings(ctx));
  const md = joinPath(p.folder, 'Storyboard.md');
  await writeText(md, storyboardMarkdown(storyboard, { estimate: estimateMarkdown(est, p.budget.cap), notes: problems }));
  await saveProd(p);
  note(p, ctx, `Storyboard: “${storyboard.title}”, ${storyboard.shots.length} shots, about ${Math.round(storyboard.seconds)} s. Estimate ${money(est.total)} (at most ${money(est.most)})${p.budget.cap ? `, budget $${p.budget.cap.toFixed(2)}` : ''}.`);
  if (p.budget.cap > 0 && est.total !== null && est.total > p.budget.cap) note(p, ctx, `The expected cost (${money(est.total)}) is over the budget: the steps stop before going over it. Raise the budget, or ask for fewer shots or takes.`);
  if (c.check !== false && !ctx.dry) {
    await ctx.ask({ message: `Check the storyboard for “${storyboard.title}” (${storyboard.shots.length} shots, about ${Math.round(storyboard.seconds)} s; expected cost ${money(est.total)}). Edit Storyboard.md if you like (shots, lines, the cast, the look) and save it, then press Done. Nothing is paid for before that.`, files: [md] });
    const edited = readStoryboardMarkdown(await readText(md).catch(() => ''), storyboard);
    if (edited && JSON.stringify(edited) !== JSON.stringify(storyboard)) {
      p.storyboard = edited;
      note(p, ctx, `Your changes to the storyboard are in: ${edited.shots.length} shots, about ${Math.round(edited.seconds)} s.`);
      await writeText(md, storyboardMarkdown(edited, { estimate: estimateMarkdown(estimateProduction(edited, stageSettings(ctx)), p.budget.cap) }));
    }
    await saveProd(p);
  }
  return out(p, [md], { estimate: est.total, most: est.most });
}

// ---------- 2. The bible ----------
async function bibleStep(ctx: RunCtx): Promise<Item[]> {
  const c = ctx.config;
  const p = await prodOf(ctx);
  p.cfg.bible = { ...c };
  const sb = p.storyboard;
  const b: Bible = p.bible && p.bible.entries.length === sb.cast.length ? p.bible : bibleFrom(sb, Number(c.seed) || 0);
  const given = [...(Array.isArray(c.refs) ? c.refs : String(c.refs || '').split(/\r?\n/)), ...ctx.items.flatMap((i) => i.files || [])].map((x) => String(x).trim()).filter((x) => /\.(png|jpe?g|webp)$/i.test(x));
  const mine = matchRefs(b.entries, given);
  for (const e of b.entries) if (!e.refs.length && mine[e.name]?.length) e.refs = mine[e.name];
  const want = b.entries.filter((e) => !e.refs.length);
  if (c.make !== false && want.length) {
    const n = Math.max(1, Math.min(4, Number(c.candidates) || 2));
    const provider = String(c.provider || 'openai');
    const made: Record<string, Candidate[]> = {};
    for (const e of want) {
      made[e.name] = [];
      for (let k = 0; k < n; k++) {
        if (ctx.stopped()) throw new Error('Stopped.');
        const conf = { provider, prompt: refPrompt(e, b.style), aspect: e.kind === 'character' ? '16:9' : '1:1', quality: c.quality || 'high', gmModel: c.gmModel, falModel: c.falModel, seed: b.seed + k };
        ctx.note(`Reference picture for ${e.name} (${k + 1} of ${n})…`);
        const r = await job(ctx, p, { key: `ref|${e.name}|${k}`, stage: 'bible', kind: 'image', provider, params: jobParams('image', conf), label: `the reference picture of ${e.name}`, connection: String(c.connection || '').trim() || undefined, base: `${safeFileName(e.name)} reference ${LABELS[k]}` });
        made[e.name].push({ label: LABELS[k], path: r.files[0].path, cost: r.cost });
      }
    }
    // Pick: the AI (one request for every cast member: the bible is sent once), you, or the first.
    const pick = String(c.pick || 'ai');
    if (pick === 'ai' && n > 1 && !ctx.dry) {
      const scores = await judgeBatch(ctx, p, 'bible', 'reference', b, want.map((e) => ({ key: e.name, shot: null, name: e.name, files: made[e.name].map((x) => ({ label: x.label, paths: [x.path] })) })), Number(c.frameSize) || 512, c.model || 'default', 'dir-bible');
      for (const e of want) {
        const best = pickBest(scores[e.name] || {}, 0);
        const win = made[e.name].find((x) => x.label === best?.winner) || made[e.name][0];
        e.refs = [win.path];
        note(p, ctx, `${e.name}: reference ${win.label}${best ? ` (${best.total.toFixed(1)}/10)` : ''}.`);
      }
    } else if (pick === 'person' && !ctx.dry) {
      for (const e of want) e.refs = [(await personPick(ctx, `Pick the reference picture for ${e.name}: the one that looks most like the description.`, made[e.name].map((x) => ({ label: x.label, files: [x.path] })))).files[0]];
    } else for (const e of want) e.refs = [made[e.name][0].path];
  }
  p.bible = b;
  const thumbs: Record<string, string[]> = {};
  if (frames) for (const e of b.entries) thumbs[e.name] = await Promise.all(e.refs.slice(0, 3).map(async (r) => dataUri(await frames!.still(r, 360)).toString()));
  const md = joinPath(p.folder, 'Bible.md');
  await writeText(md, bibleMarkdown(b, sb.title, thumbs));
  await saveProd(p);
  note(p, ctx, `Bible: ${b.entries.length} cast member${b.entries.length === 1 ? '' : 's'}, ${b.entries.filter((e) => e.refs.length).length} with reference pictures; seed ${b.seed}.`);
  return out(p, [md, ...b.entries.flatMap((e) => e.refs)]);
}

/** Ask the person to pick one of several (the Compare view). */
async function personPick(ctx: RunCtx, message: string, options: { label: string; files: string[]; json?: Record<string, any> }[], judge?: { winner: string; scores: Record<string, { total: number; reason: string }> }): Promise<{ label: string; files: string[] }> {
  const a = await ctx.ask({ message, compare: { blind: false, options: options.map((o) => ({ label: o.label, name: o.label, items: [{ json: o.json || {}, files: o.files }] })), ...(judge ? { judge } : {}) } });
  return options.find((o) => o.label === a.pick) || options[0];
}

/**
 * One judge request for several shots (or cast members): their candidates' frames, labelled, at `size` pixels; the bible
 * and the rules in the system prompt (the same for the whole production, so the AI's cache reuses it). A judge that
 * takes video in (Gemini) gets the clips themselves. Returns scores by key and label.
 */
async function judgeBatch(ctx: RunCtx, p: Production, stage: string, what: 'keyframe' | 'take' | 'reference', b: Bible, items: { key: string; shot: Shot | null; name?: string; files: { label: string; paths: string[]; seconds?: number }[] }[], size: number, model: string, type: string, perClip = 3): Promise<Record<string, Record<string, TakeScore>>> {
  if (!frames) throw new Error('Kea can’t look at the pictures here.');
  const sees = ai ? await ai.sees(model, type, ctx) : { vision: true, video: false, label: '' };
  if (!sees.vision) throw new Error(`${sees.label || 'This AI'} can’t see pictures, so it can’t judge them. Pick another AI for this step under Which AI.`);
  const content: Block[] = [];
  const cands: { shot: Shot | null; name?: string; candidates: { label: string; frames: number }[] }[] = [];
  for (const it of items) {
    const list: { label: string; frames: number }[] = [];
    for (const f of it.files) {
      const isVideo = /\.(mp4|mov|webm)$/i.test(f.paths[0]);
      if (isVideo && sees.video) {
        const bytes = (await api.readFile(f.paths[0])).data;
        let s = '';
        for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
        content.push({ type: 'text', text: `${it.shot ? it.shot.n : it.name} ${f.label} (the clip)` }, { type: 'video', source: { type: 'base64', media_type: 'video/mp4', data: btoa(s) } });
        list.push({ label: f.label, frames: 1 });
        continue;
      }
      const shots = isVideo ? await frames.grab(f.paths[0], frameTimes(f.seconds || 4, perClip), size) : [await frames.still(f.paths[0], size)];
      shots.forEach((fr, k) => content.push({ type: 'text', text: `${it.shot ? it.shot.n : it.name} ${f.label} frame ${k + 1}` }, imageBlock(fr)));
      list.push({ label: f.label, frames: shots.length });
    }
    cands.push({ shot: it.shot, name: it.name, candidates: list });
  }
  const jr = judgeRequest(cands, what);
  content.push({ type: 'text', text: jr.prompt });
  ctx.note(`The AI is judging ${items.length} ${what === 'reference' ? 'reference set' : 'shot'}${items.length === 1 ? '' : 's'}…`);
  const a = await askAi(ctx, p, stage, { system: judgeSystem(b, what), content, model, type, effort: 'low' });
  return parseJudge(a.text, items.map((i) => i.key), jr.labels);
}

// ---------- 3. Sound: voice, music, effects, captions, the mix ----------
function voiceMap(c: Record<string, any>, sb: Storyboard): Record<string, string> {
  const m: Record<string, string> = {};
  for (const x of sb.cast) if (x.voice) m[x.name.toLowerCase()] = x.voice;
  for (const l of String(c.voices || '').split(/\r?\n/)) {
    const k = /^\s*([^=:]+?)\s*[=:]\s*(\S.*?)\s*$/.exec(l);
    if (k) m[k[1].toLowerCase()] = k[2];
  }
  return m;
}
async function soundStep(ctx: RunCtx): Promise<Item[]> {
  const c = ctx.config;
  const p = await prodOf(ctx);
  p.cfg.sound = { ...c };
  const sb = p.storyboard;
  const song = sb.format === 'music';
  const mix = mixOf(String(c.mix || (sb.format === 'podcast' ? 'podcast' : sb.format === 'short' ? 'film' : 'social')), { target: c.target, musicDb: c.musicDb, depth: c.duckDepth, attack: c.attack, release: c.release });
  const s = (p.sound = p.sound || { lines: {}, music: null, sfx: [], words: {}, mix });
  s.mix = mix;
  s.song = song;
  const provider = String(c.voiceProvider || 'elevenlabs');
  const voices = voiceMap(c, sb);
  const conn = String(c.connection || '').trim() || undefined;
  const gmConn = String(c.gmConnection || '').trim() || undefined;
  const connFor = (prov: string) => (prov === 'gemini' ? gmConn : prov === 'elevenlabs' ? conn : undefined);
  // Lines (a music video's lyrics are sung in the song, not read).
  if (!song)
    for (const sh of sb.shots) {
      if (!sh.line || s.lines[sh.n]) continue;
      if (ctx.stopped()) throw new Error('Stopped.');
      const voice = sh.line.speaker !== 'VO' ? voices[sh.line.speaker.toLowerCase()] || c.voice : c.voice;
      const conf = { provider, text: ttsText(sh.line.text), model: c.voiceModel || 'eleven_v4', voice: voice || '', gmVoice: voice || 'Kore', format: 'wav', spokenOnly: false, natural: c.natural !== false };
      ctx.note(`Voice for shot ${sh.n}…`);
      const r = await job(ctx, p, { key: `voice|${sh.n}|${sh.line.speaker}|${sh.line.text.slice(0, 40)}`, stage: 'sound', kind: 'voice', provider, params: jobParams('voice', conf), label: `the line of shot ${sh.n}`, connection: connFor(provider), base: `Shot ${sh.n} line` });
      s.lines[sh.n] = { path: r.files[0].path, seconds: r.files[0].seconds || lineSeconds(sh.line.text) };
    }
  // Music (the song itself for a music video).
  if (c.music !== false && sb.music.prompt && !s.music) {
    const mp = String(c.musicProvider || 'elevenlabs');
    const secs = Math.max(10, Math.ceil(sb.seconds + 2));
    const conf = { provider: mp, prompt: sb.music.prompt, seconds: secs, instrumental: song ? false : sb.music.instrumental, underVoice: !song && sb.shots.some((x) => x.line), bpm: bpmIn(sb.music.prompt) || sb.edit?.bpm };
    ctx.note(song ? 'The song…' : 'The music bed…');
    const r = await job(ctx, p, { key: `music|${song ? 'song' : 'bed'}`, stage: 'sound', kind: 'music', provider: mp, params: jobParams('music', conf), label: song ? 'the song' : 'the music', connection: connFor(mp), base: song ? 'Song' : 'Music' });
    s.music = { path: r.files[0].path, seconds: r.files[0].seconds || secs };
    // (A music video's shots follow the song: scaled to it, cuts on whole bars when the tempo is known.)
    if (song && s.music.seconds > 0) {
      const lens = snapToSong(sb.shots.map((x) => x.seconds), s.music.seconds, bpmIn(sb.music.prompt));
      sb.shots.forEach((x, i) => (x.seconds = lens[i]));
      sb.seconds = Math.round(lens.reduce((a, b) => a + b, 0) * 100) / 100;
      note(p, ctx, `The shots follow the song: ${s.music.seconds.toFixed(1)} s${bpmIn(sb.music.prompt) ? `, cut on the bar at ${bpmIn(sb.music.prompt)} BPM` : ''}.`);
    }
  }
  // Sound effects from the storyboard's cues.
  if (c.sfx !== false)
    for (const sh of sb.shots)
      for (const [k, cue] of sh.sfx.entries()) {
        if (s.sfx.some((x) => x.n === sh.n && x.offset === k)) continue;
        const r = await job(ctx, p, { key: `sfx|${sh.n}|${k}`, stage: 'sound', kind: 'sfx', provider: 'elevenlabs', params: jobParams('sfx', { provider: 'elevenlabs', prompt: cue, seconds: 2 }), label: `the sound “${cue}”`, connection: conn, base: `Shot ${sh.n} sound ${k + 1}` });
        s.sfx.push({ n: sh.n, path: r.files[0].path, seconds: r.files[0].seconds || 2, offset: k });
      }
  // Captions: each line's (or the song's) words with their timings.
  if (c.captions !== false) {
    const sources: [number, string][] = song ? (s.music ? [[0, s.music.path]] : []) : Object.entries(s.lines).map(([n, l]) => [Number(n), l.path]);
    for (const [n, path] of sources) {
      if (s.words[n]) continue;
      ctx.note(`Word timings for ${n ? `shot ${n}` : 'the song'}…`);
      const r = await job(ctx, p, { key: `words|${n}|${fileName(path)}`, stage: 'sound', kind: 'transcribe', provider: 'elevenlabs', params: jobParams('transcribe', { provider: 'elevenlabs', format: 'json', speakers: false }, { audio: path, audioSeconds: n ? s.lines[n].seconds : s.music?.seconds }), label: `the word timings of ${n ? `shot ${n}` : 'the song'}`, connection: conn, base: n ? `Shot ${n} words` : 'Song words' });
      const file = r.files.find((f) => /\.json$/i.test(f.path));
      s.words[n] = file ? wordsOf(JSON.parse(await readText(file.path).catch(() => '{}'))) : [];
    }
  }
  await saveProd(p);
  const made = [Object.keys(s.lines).length && `${Object.keys(s.lines).length} line${Object.keys(s.lines).length === 1 ? '' : 's'}`, s.music && (song ? 'the song' : 'music'), s.sfx.length && `${s.sfx.length} sound effect${s.sfx.length === 1 ? '' : 's'}`, Object.keys(s.words).length && 'word timings for captions'].filter(Boolean);
  note(p, ctx, `Sound: ${made.join(', ') || 'nothing to make'}. Mix: ${mix.target} LUFS, music ${mix.musicDb} dB, ducked ${mix.duck.depth} dB under the voice.`);
  return out(p, [...Object.values(s.lines).map((l) => l.path), ...(s.music ? [s.music.path] : []), ...s.sfx.map((x) => x.path)]);
}

// ---------- 4. Keyframes ----------
/** A shot's length: at least its line (said with a little air around it). */
function shotSeconds(p: Production, sh: Shot): number {
  const line = p.sound?.lines[sh.n]?.seconds || (sh.line ? lineSeconds(sh.line.text) : 0);
  return Math.max(sh.seconds, line ? line + 0.45 : 0);
}
const refsFor = (b: Bible, sh: Shot) => sh.cast.flatMap((name) => b.entries.find((e) => e.name === name)?.refs || []);
export async function keyframesFor(ctx: RunCtx, p: Production, c: Record<string, any>, only?: number[]): Promise<void> {
  const sb = p.storyboard;
  const b = p.bible || (p.bible = bibleFrom(sb));
  const provider = String(c.provider || 'openai');
  const n = Math.max(1, Math.min(4, Number(c.candidates) || 2));
  const shots = sb.shots.filter((s) => !only || only.includes(s.n));
  for (const sh of shots) {
    const st = shotOf(p, sh.n);
    if (st.keyframe && !only) continue;
    if (only) {
      st.keyAttempt = (st.keyAttempt || 1) + (st.keyframe ? 1 : 0);
      st.keyframes = [];
      st.keyframe = undefined;
    }
    const attempt = st.keyAttempt || 1;
    const model = provider === 'openai' ? 'gpt-image' : provider === 'gemini' ? c.gmModel || 'gemini-3.1-flash-image' : provider === 'fal' ? c.falModel || 'bytedance/seedream/v5.5/text-to-image' : '';
    const route = routeRefs({ kind: 'image', provider, model, refs: refsFor(b, sh), seed: b.seed });
    const { prompt, negative } = composeShotPrompt(b, sh, { kind: 'image', provider });
    for (let k = st.keyframes.length; k < n; k++) {
      if (ctx.stopped()) throw new Error('Stopped.');
      const conf = { provider, prompt, aspect: sb.aspect, quality: c.quality || 'high', gmModel: c.gmModel, gmSize: c.gmSize || '2K', falModel: c.falModel, negative };
      ctx.note(`Keyframe for shot ${sh.n} (${k + 1} of ${n})…`);
      const r = await job(ctx, p, { key: `key|${sh.n}|${attempt}|${k}`, stage: 'keyframes', kind: 'image', provider, params: jobParams('image', conf, {}, { ...route.params, ...(route.params.seed ? { seed: route.params.seed + k } : {}) }), label: `the keyframe of shot ${sh.n}`, connection: String(c.connection || '').trim() || undefined, base: `Shot ${sh.n} keyframe ${attempt > 1 ? `${attempt}-` : ''}${LABELS[k]}` });
      st.keyframes.push({ label: LABELS[k], path: r.files[0].path, cost: r.cost });
    }
    if (!st.notes?.some((x) => x.startsWith('References:'))) (st.notes = st.notes || []).push(`References: ${route.how}.`);
  }
  // Pick (several shots per judge request).
  const todo = shots.filter((sh) => !shotOf(p, sh.n).keyframe);
  const pick = String(c.pick || 'ai');
  if (pick === 'ai' && n > 1 && !ctx.dry) {
    const batch = Math.max(1, Number(c.batch) || 4);
    for (let i = 0; i < todo.length; i += batch) {
      const part = todo.slice(i, i + batch);
      const scores = await judgeBatch(ctx, p, 'keyframes', 'keyframe', b, part.map((sh) => ({ key: String(sh.n), shot: sh, files: shotOf(p, sh.n).keyframes.map((x) => ({ label: x.label, paths: [x.path] })) })), Number(c.frameSize) || 512, c.model || 'default', 'dir-keyframes');
      for (const sh of part) {
        const st = shotOf(p, sh.n);
        st.keyScores = scores[String(sh.n)] || {};
        const best = pickBest(st.keyScores, 0);
        st.keyframe = (st.keyframes.find((x) => x.label === best?.winner) || st.keyframes[0]).path;
        note(p, ctx, `Shot ${sh.n}: keyframe ${best?.winner || 'A'}${best ? ` (${best.total.toFixed(1)}/10)` : ''}.`);
      }
      await saveProd(p);
    }
  } else
    for (const sh of todo) {
      const st = shotOf(p, sh.n);
      st.keyframe = pick === 'person' && n > 1 && !ctx.dry ? (await personPick(ctx, `Shot ${sh.n}: pick the first frame. ${sh.framing}; ${sh.action}`, st.keyframes.map((x) => ({ label: x.label, files: [x.path] })))).files[0] : st.keyframes[0].path;
    }
  // (Product photos: the keyframe is the photo.)
  if (p.format === 'product') for (const sh of shots) shotOf(p, sh.n).still = shotOf(p, sh.n).keyframe;
  await saveProd(p);
}
async function keyframesStep(ctx: RunCtx): Promise<Item[]> {
  const p = await prodOf(ctx);
  p.cfg.keyframes = { ...ctx.config };
  await keyframesFor(ctx, p, ctx.config);
  if (frames) {
    const thumbs: Record<number, string> = {};
    for (const sh of p.storyboard.shots) if (p.shots[sh.n]?.keyframe) thumbs[sh.n] = dataUri(await frames.still(p.shots[sh.n].keyframe!, 320));
    await writeText(joinPath(p.folder, 'Storyboard.md'), storyboardMarkdown(p.storyboard, { thumbs }));
  }
  const files = p.storyboard.shots.map((s) => p.shots[s.n]?.keyframe).filter(Boolean) as string[];
  return out(p, [joinPath(p.folder, 'Storyboard.md'), ...files]);
}

// ---------- 5. Shots: image-to-video, takes, chaining ----------
export async function takesFor(ctx: RunCtx, p: Production, c: Record<string, any>, only?: number[], fresh = false): Promise<void> {
  const sb = p.storyboard;
  const b = p.bible || bibleFrom(sb);
  const provider = String(c.provider || 'runway');
  const model = provider === 'runway' ? c.rwModel || 'seedance2_5' : provider === 'kling' ? c.klModel || 'kling-4.0' : '';
  const takes = Math.max(1, Math.min(4, Number(c.takes) || 1));
  const max = maxClipSeconds(provider, model);
  for (const sh of sb.shots.filter((s) => !only || only.includes(s.n))) {
    const st = shotOf(p, sh.n);
    if (fresh) {
      st.attempt = (st.attempt || 0) + 1;
      st.judged = false;
    } else st.attempt = st.attempt || 1;
    const attempt = st.attempt;
    const lens = partsFor(shotSeconds(p, sh), max, c.chain !== false);
    if (lens.length > 1) note(p, ctx, `Shot ${sh.n} is ${lens.reduce((a, x) => a + x, 0)} s, longer than ${model || provider} makes at once (${max} s): ${lens.length} clips chained from each other’s last frame.`);
    const audio = !!c.audio;
    for (let t = 0; t < takes; t++) {
      const id = `${attempt}${LABELS[t]}`;
      if (st.takes.some((x) => x.id === id)) continue;
      const parts: Take['parts'] = [];
      let cost = 0;
      let first = st.keyframe;
      for (const [k, secs] of lens.entries()) {
        if (ctx.stopped()) throw new Error('Stopped.');
        const route = routeRefs({ kind: 'video', provider, model, refs: refsFor(b, sh), keyframe: first, seed: b.seed + t });
        const kind = first && route.params.firstFrame ? 'motion' : 'video';
        const { prompt: composed } = composeShotPrompt(b, sh, { kind, provider, model, audio });
        // (A retake carries what the art director said the last ones lacked. Kea 0.152.)
        const prompt = withDirection(composed, st.direction);
        const conf = { provider, prompt, aspect: sb.aspect, seconds: secs, resolution: c.resolution || '1080p', audio, rwModel: c.rwModel, klModel: c.klModel, creditPrice: c.creditPrice, firstFrame: !!route.params.firstFrame };
        ctx.note(`Shot ${sh.n}, take ${LABELS[t]}${lens.length > 1 ? ` part ${k + 1}` : ''}…`);
        const r = await job(ctx, p, { key: `take|${sh.n}|${id}|${k}`, stage: attempt > 1 ? 'retakes' : 'shots', kind: 'video', provider, params: jobParams('video', conf, route.params.firstFrame ? { image: route.params.firstFrame } : {}, route.params.seed && provider === 'runway' ? { seed: route.params.seed } : {}), label: `shot ${sh.n} take ${LABELS[t]}`, connection: String(c.connection || '').trim() || undefined, base: `Shot ${sh.n} take ${id}${lens.length > 1 ? ` part ${k + 1}` : ''}`, timeoutS: 3600, pollS: Number(c.pollSeconds) || 10 });
        const f = r.files[0];
        parts.push({ path: f.path, seconds: f.seconds || secs });
        cost += r.cost;
        // (The next part starts where this one ends.)
        if (k < lens.length - 1) {
          if (!frames) throw new Error('Kea can’t chain clips here (it can’t read their frames).');
          first = await frames.lastFrame(f.path, joinPath(joinPath(p.folder, 'Shots'), `Shot ${sh.n} take ${id} part ${k + 1} last frame.png`));
        }
      }
      st.takes.push({ id, attempt, label: LABELS[t], parts, cost });
      await saveProd(p);
    }
  }
}
async function shotsStep(ctx: RunCtx): Promise<Item[]> {
  const p = await prodOf(ctx);
  p.cfg.shots = { ...ctx.config };
  if (p.format === 'product') {
    note(p, ctx, 'Product photos: no clips to make.');
    return out(p);
  }
  if (p.storyboard.shots.some((s) => !p.shots[s.n]?.keyframe)) note(p, ctx, 'Some shots have no keyframe (no Keyframes step before this one): they’re made from the bible’s words alone.');
  await takesFor(ctx, p, ctx.config);
  const n = p.storyboard.shots.reduce((a, s) => a + (p.shots[s.n]?.takes.length || 0), 0);
  note(p, ctx, `Shots: ${n} takes for ${p.storyboard.shots.length} shots. Spent so far ${money(p.budget.spent)}.`);
  return out(p, p.storyboard.shots.flatMap((s) => (p.shots[s.n]?.takes || []).map((t) => t.parts[0].path)));
}

// ---------- 6. Pick the best take ----------
export async function pickFor(ctx: RunCtx, p: Production, c: Record<string, any>, only?: number[]): Promise<void> {
  const sb = p.storyboard;
  const b = p.bible || bibleFrom(sb);
  const bar = Number.isFinite(Number(c.bar)) && c.bar !== '' ? Number(c.bar) : 6.5;
  const retries = Math.max(0, Math.min(3, Number(c.retries ?? 1)));
  const mode = String(c.pick || 'ai');
  const shotsCfg = p.cfg.shots || {};
  const takes = Math.max(1, Number(shotsCfg.takes) || 1);
  let todo = sb.shots.filter((s) => (!only || only.includes(s.n)) && p.shots[s.n]?.takes.length && !p.shots[s.n].judged);
  // (Kea 0.152, Advanced: the art director compares the takes two at a time, both ways round, instead of scoring them.)
  if (c.judging === 'pairwise' && mode !== 'person') return pairwisePickFor(ctx, p, c, todo, retries, takes, shotsCfg);
  for (let round = 0; todo.length && round < 4; round++) {
    // Judge what hasn't been judged (several shots a request).
    if (mode !== 'person') {
      const batch = Math.max(1, Number(c.batch) || 4);
      for (let i = 0; i < todo.length; i += batch) {
        const part = todo.slice(i, i + batch);
        const scores = await judgeBatch(ctx, p, 'judging', 'take', b, part.map((sh) => ({ key: String(sh.n), shot: sh, files: p.shots[sh.n].takes.filter((t) => !t.score).map((t) => ({ label: t.id, paths: [t.parts[0].path], seconds: t.parts[0].seconds })) })), Number(c.frameSize) || 512, c.model || 'default', 'dir-pick', Math.max(1, Math.min(6, Number(c.frames) || 3)));
        for (const sh of part) for (const t of p.shots[sh.n].takes) if (!t.score && scores[String(sh.n)]?.[t.id]) t.score = scores[String(sh.n)][t.id];
        await saveProd(p);
      }
    }
    const again: Shot[] = [];
    for (const sh of todo) {
      const st = p.shots[sh.n];
      const scored = Object.fromEntries(st.takes.filter((t) => t.score).map((t) => [t.id, t.score!]));
      const best = pickBest(scored, bar);
      const left = p.budget.cap > 0 ? p.budget.cap - p.budget.spent : Infinity;
      const one = takePrice({ videoProvider: shotsCfg.provider || 'runway', videoConfig: { rwModel: shotsCfg.rwModel, klModel: shotsCfg.klModel, resolution: shotsCfg.resolution, audio: !!shotsCfg.audio, creditPrice: shotsCfg.creditPrice } }, shotSeconds(p, sh)) ?? Infinity;
      const decision = mode === 'person' ? 'keep' : retakeDecision({ best, attempt: st.attempt || 1, retries, budgetLeft: left, retakeCost: one * takes });
      if (decision === 'retake') {
        note(p, ctx, `Shot ${sh.n}: the best take scored ${best?.total.toFixed(1) ?? '?'}/10, under the bar of ${bar}: making ${takes} new takes.`);
        again.push(sh);
        continue;
      }
      let win = best?.winner || st.takes[0].id;
      if (decision === 'keep-below-bar' && best) note(p, ctx, `Shot ${sh.n}: kept take ${best.winner} (${best.total.toFixed(1)}/10), under the bar; ${(st.attempt || 1) > retries ? 'no retries left' : 'the budget doesn’t allow another set'}.`);
      else if (best) note(p, ctx, `Shot ${sh.n}: take ${best.winner} (${best.total.toFixed(1)}/10)${scored[best.winner]?.note ? `: ${scored[best.winner].note}` : ''}.`);
      if ((mode === 'confirm' || mode === 'person') && !ctx.dry) {
        const judge = Object.keys(scored).length ? { winner: win, scores: Object.fromEntries(Object.entries(scored).map(([k, v]) => [k, { total: v.total, reason: v.note }])) } : undefined;
        win = (await personPick(ctx, mode === 'confirm' ? `Shot ${sh.n}: the AI suggests take ${win}. Keep it, or pick another.` : `Shot ${sh.n}: pick the take to keep. ${sh.framing}; ${sh.action}`, st.takes.map((t) => ({ label: t.id, files: t.parts.map((x) => x.path), json: { shot: sh.n, ...(t.score ? { score: t.score.total } : {}) } })), judge)).label;
      }
      st.best = win;
      st.judged = true;
      st.final = undefined;
    }
    await saveProd(p);
    if (!again.length) break;
    await takesFor(ctx, p, shotsCfg, again.map((s) => s.n), true);
    todo = again;
  }
}
/**
 * Pairwise picking (Kea 0.152, artDirector.ts): each shot's takes in a knockout (winner stays), every comparison asked
 * twice with the order swapped and only what agrees both ways counted. When the art director wouldn't sign off the
 * winner and retries and budget allow, new takes are made with its note in their prompts.
 */
async function pairwisePickFor(ctx: RunCtx, p: Production, c: Record<string, any>, todo: Shot[], retries: number, takes: number, shotsCfg: Record<string, any>): Promise<void> {
  const sb = p.storyboard;
  const size = Math.max(384, Math.min(768, Number(c.frameSize) || 640));
  const model = c.model || 'default';
  // (Audit 2026-12-11 M4: each take's frames are grabbed once and reused for every comparison it's in; before, the
  // standing winner's frames were grabbed again for each new challenger.)
  const seen = new Map<string, Promise<Block[]>>();
  for (let round = 0; todo.length && round < 4; round++) {
    const again: Shot[] = [];
    for (const sh of todo) {
      const st = p.shots[sh.n];
      const list = st.takes.filter((t) => (t.attempt || 1) === (st.attempt || 1));
      const cands = list.length ? list : st.takes;
      const brief = `${p.brief || sb.title}. Shot ${sh.n}: ${sh.framing}; ${sh.action}`;
      const r = cands.length < 2 ? null : await knockout(cands.length, (a, bb) => judgeTwo(ctx, p, brief, sb.platforms?.join(', ') || '', cands[a], cands[bb], size, model, seen));
      const win = cands[r?.winner ?? 0];
      // (Audit 2026-12-11 M4: scores for the takes, as the "scores" mode gives, so later steps can read them.)
      if (r) {
        const sc = pairScores(cands.length, r.rounds, r.winner);
        cands.forEach((t, i) => (t.score = { total: sc[i], by: {}, note: i === r.winner ? `the art director’s pick${r.ready ? '' : ' (not signed off)'}` : 'compared pairwise by the art director' }));
      }
      if (r) note(p, ctx, `Shot ${sh.n}: take ${win.id} (art director, ${r.rounds.map((x) => `${cands[x.a].id} vs ${cands[x.b].id}: ${x.pick === 'tie' ? 'even' : cands[x.pick === 'A' ? x.a : x.b].id}${x.combined.consistency < 1 ? `, ${Math.round(x.combined.consistency * 100)}% consistent` : ''}`).join('; ')}).`);
      const left = p.budget.cap > 0 ? p.budget.cap - p.budget.spent : Infinity;
      const one = takePrice({ videoProvider: shotsCfg.provider || 'runway', videoConfig: { rwModel: shotsCfg.rwModel, klModel: shotsCfg.klModel, resolution: shotsCfg.resolution, audio: !!shotsCfg.audio, creditPrice: shotsCfg.creditPrice } }, shotSeconds(p, sh)) ?? Infinity;
      const d = r ? improveDecision({ ready: r.ready, attempt: st.attempt || 1, retries, budgetLeft: left, cost: one * takes }) : 'keep';
      if (r?.notes.length) st.direction = [...(st.direction || []), ...r.notes].slice(-3);
      if (d === 'retry') {
        note(p, ctx, `Shot ${sh.n}: the art director wouldn’t sign off take ${win.id}: making ${takes} new takes with its note: ${r!.notes[r!.notes.length - 1] || ''}`);
        again.push(sh);
        continue;
      }
      let pick = win.id;
      if (c.pick === 'confirm' && !ctx.dry) pick = (await personPick(ctx, `Shot ${sh.n}: the art director suggests take ${win.id}. Keep it, or pick another.`, st.takes.map((t) => ({ label: t.id, files: t.parts.map((x) => x.path), json: { shot: sh.n } })))).label;
      st.best = pick;
      st.judged = true;
      st.final = undefined;
    }
    await saveProd(p);
    if (!again.length) break;
    await takesFor(ctx, p, shotsCfg, again.map((s) => s.n), true);
    todo = again;
  }
}
/** One art-director comparison of two takes: asked A-then-B and B-then-A, combined (artDirector.ts combine). */
async function judgeTwo(ctx: RunCtx, p: Production, brief: string, platform: string, a: Take, b: Take, size: number, model: string, seen: Map<string, Promise<Block[]>> = new Map()): Promise<Combined> {
  if (!frames) throw new Error('Kea can’t look at the pictures here.');
  const sees = ai ? await ai.sees(model, 'dir-pick', ctx) : { vision: true, video: false, label: '' };
  if (!sees.vision) throw new Error(`${sees.label || 'This AI'} can’t see pictures, so it can’t judge them. Pick another AI for this step under Which AI.`);
  const blocks = (t: Take, as: string): Promise<Block[]> => {
    const part = t.parts[0];
    const key = `${part.path}|${size}`;
    if (!seen.has(key))
      seen.set(
        key,
        (async () => {
          const video = /\.(mp4|mov|webm)$/i.test(part.path);
          const shots = video ? await frames!.grab(part.path, sampleTimes(part.seconds || 4, { max: 6, dense: 2, step: 0.66 }), size) : [await frames!.still(part.path, size)];
          return shots.flatMap((fr, k) => [{ type: 'text', text: `${as} frame ${k + 1}` } as Block, imageBlock(fr)]);
        })().catch((e) => {
          seen.delete(key);
          throw e;
        })
      );
    return seen.get(key)!;
  };
  const req = pairwiseRequest({ brief, medium: 'video', platform });
  const [ba, bb] = [await blocks(a, 'A'), await blocks(b, 'A')];
  const relabel = (l: Block[], to: string) => l.map((x: any) => (x.type === 'text' ? { ...x, text: x.text.replace(/^A /, `${to} `) } : x));
  const ask = async (first: Block[], second: Block[]) => {
    const ans = await askAi(ctx, p, 'judging', { system: req.system, content: [...relabel(first, 'A'), ...relabel(second, 'B'), { type: 'text', text: req.prompt }], model, type: 'dir-pick', effort: 'low' });
    const v = parsePairwise(ans.text, req.criteria);
    if (!v) throw new Error('The AI judge didn’t give a usable comparison. Try again, or pick “Scores” under Advanced → How the AI judges.');
    return v;
  };
  ctx.note(`The art director is comparing takes ${a.id} and ${b.id}…`);
  const first = await ask(ba, bb);
  const second = await ask(bb, ba);
  return combine(first, unswap(second));
}
async function pickStep(ctx: RunCtx): Promise<Item[]> {
  const p = await prodOf(ctx);
  p.cfg.pick = { ...ctx.config };
  if (p.format === 'product') return out(p);
  await pickFor(ctx, p, ctx.config);
  const files = p.storyboard.shots.map((s) => p.shots[s.n]?.takes.find((t) => t.id === p.shots[s.n].best)?.parts[0].path).filter(Boolean) as string[];
  return out(p, files);
}

// ---------- 7. Polish: upscale, smoother motion, lip-sync ----------
const RES_SHORT: Record<string, number> = { '480p': 480, '540p': 540, '720p': 720, '1080p': 1080, '4k': 2160, '2160p': 2160 };
export async function polishFor(ctx: RunCtx, p: Production, c: Record<string, any>, only?: number[]): Promise<void> {
  const sb = p.storyboard;
  const target = String(c.target || '1080p');
  const shotsCfg = p.cfg.shots || {};
  const takenAt = RES_SHORT[String(shotsCfg.resolution || '1080p').toLowerCase()] || 1080;
  const up = c.upscale === 'all' || (c.upscale !== 'off' && takenAt < (RES_SHORT[target] || 1080));
  const smooth = c.smooth === 'on' || (c.smooth !== 'off' && sb.aspect !== '16:9' && sb.format !== 'short');
  const upProvider = String(c.upProvider || 'fal');
  const falConn = String(c.falConnection || '').trim() || undefined;
  for (const sh of sb.shots.filter((s) => !only || only.includes(s.n))) {
    const st = shotOf(p, sh.n);
    if (st.final?.length && !only) continue;
    // Product photos: a faithful image upscale (Topaz Precision on fal.ai; never a generative one on the product).
    if (p.format === 'product') {
      if (!st.keyframe) continue;
      if (c.upscale === 'off') {
        st.still = st.keyframe;
        continue;
      }
      const r = await job(ctx, p, { key: `up|${sh.n}|${fileName(st.keyframe)}`, stage: 'polish', kind: 'upscale', provider: 'fal', params: jobParams('upscale', { provider: 'fal', media: 'image', factor: 2 }, { image: st.keyframe }), label: `the upscale of photo ${sh.n}`, connection: falConn, base: `Photo ${sh.n} upscaled` });
      st.still = r.files[0].path;
      continue;
    }
    const take = st.takes.find((t) => t.id === st.best) || st.takes[0];
    if (!take) continue;
    let parts = take.parts.map((x) => ({ ...x }));
    for (const [k, part] of parts.entries()) {
      if (up) {
        ctx.note(`Upscaling shot ${sh.n}…`);
        const conf = { provider: upProvider, media: 'video', factor: 2, target: upProvider === 'runway' ? (target === '2160p' ? '4k' : '2k') : target, seconds: part.seconds };
        const r = await job(ctx, p, { key: `up|${sh.n}|${take.id}|${k}`, stage: 'polish', kind: 'upscale', provider: upProvider, params: jobParams('upscale', conf, { video: part.path, videoSeconds: part.seconds }), label: `the upscale of shot ${sh.n}`, connection: upProvider === 'runway' ? String(c.rwConnection || '').trim() || undefined : falConn, base: `Shot ${sh.n} take ${take.id}${parts.length > 1 ? ` part ${k + 1}` : ''} upscaled`, timeoutS: 3600 });
        parts[k] = { path: r.files[0].path, seconds: r.files[0].seconds || part.seconds };
      }
      if (smooth) {
        ctx.note(`Smoother motion for shot ${sh.n}…`);
        const r = await job(ctx, p, { key: `smooth|${sh.n}|${take.id}|${k}|${up ? 'up' : 'raw'}`, stage: 'polish', kind: 'interpolate', provider: 'fal', params: jobParams('interpolate', { provider: 'fal', fps: 30 }, { video: parts[k].path, videoSeconds: parts[k].seconds }), label: `smoother motion for shot ${sh.n}`, connection: falConn, base: `Shot ${sh.n} take ${take.id}${parts.length > 1 ? ` part ${k + 1}` : ''} smooth`, timeoutS: 3600 });
        parts[k] = { path: r.files[0].path, seconds: r.files[0].seconds || parts[k].seconds };
      }
    }
    // Lip-sync: someone on screen says the line (not a voice-over), with their voice from the sound step.
    const line = sh.line && sh.line.speaker !== 'VO' && sh.cast.includes(sh.line.speaker) ? p.sound?.lines[sh.n] : null;
    st.lipsync = false;
    if (c.lipsync !== false && line) {
      if (c.consent !== true) note(p, ctx, `Shot ${sh.n}: lip-sync skipped: confirm in Polish that you have the right to use these faces and voices.`);
      else if (parts.length > 1) note(p, ctx, `Shot ${sh.n}: lip-sync skipped: the shot is chained from ${parts.length} clips.`);
      else {
        ctx.note(`Lip-sync for shot ${sh.n}…`);
        const prov = 'sync';
        const r = await job(ctx, p, { key: `lips|${sh.n}|${take.id}|${fileName(parts[0].path)}`, stage: 'polish', kind: 'lipsync', provider: prov, params: jobParams('lipsync', { provider: prov, syModel: c.syModel || 'sync-3', syncMode: 'cut_off' }, { video: parts[0].path, audio: line.path, audioSeconds: line.seconds }), label: `the lip-sync of shot ${sh.n}`, connection: String(c.syConnection || '').trim() || undefined, base: `Shot ${sh.n} lip-synced`, timeoutS: 3600 });
        parts = [{ path: r.files[0].path, seconds: r.files[0].seconds || parts[0].seconds }];
        st.lipsync = true;
      }
    }
    // Picture-matched sound (Mirelo on fal.ai gives the sound alone).
    if (c.foley && p.sound) {
      const r = await job(ctx, p, { key: `foley|${sh.n}|${take.id}`, stage: 'polish', kind: 'foley', provider: 'fal', params: jobParams('foley', { provider: 'fal', foModel: 'mirelo-ai/sfx2.0/video-to-audio' }, { video: parts[0].path, videoSeconds: parts[0].seconds }), label: `the sound of shot ${sh.n}`, connection: falConn, base: `Shot ${sh.n} foley` });
      p.sound.sfx = p.sound.sfx.filter((x) => !(x.n === sh.n && x.offset === -1));
      p.sound.sfx.push({ n: sh.n, path: r.files[0].path, seconds: r.files[0].seconds || parts[0].seconds, offset: -1 });
    }
    st.final = parts;
    await saveProd(p);
  }
  if (up || smooth) note(p, ctx, `Polish: ${[up && `upscaled to ${target === '2160p' ? '4K' : target}`, smooth && 'smoother motion (30 fps)'].filter(Boolean).join(', ')}.`);
  else note(p, ctx, 'Polish: the takes are already at the target size and frame rate; nothing to upscale.');
}
async function polishStep(ctx: RunCtx): Promise<Item[]> {
  const p = await prodOf(ctx);
  p.cfg.polish = { ...ctx.config };
  await polishFor(ctx, p, ctx.config);
  return out(p, p.storyboard.shots.flatMap((s) => (p.format === 'product' ? [p.shots[s.n]?.still] : (p.shots[s.n]?.final || []).map((x) => x.path)).filter(Boolean) as string[]));
}

// ---------- 8. The cut ----------
export interface CutFiles {
  input: Omit<CutInput, 'shots' | 'voices' | 'music' | 'sfx' | 'hold'> & { shots: (Omit<CutInput['shots'][number], 'parts' | 'still'> & { parts: { path: string; seconds: number }[]; still?: string })[]; voices: Record<number, { path: string; seconds: number }>; music?: { path: string; seconds: number } | null; sfx: { path: string; n: number; offset: number }[]; hold?: string };
  /** none, boxed, or the style's caption look (karaoke, pop, highlight, reveal, subtitle). */
  captions: string;
  /** Words per caption for the look. */
  captionWords?: number;
  /** The caption text treatment (typeface, case, shadow or plate) from the style. */
  text?: Record<string, any>;
  words: Record<number, Word[]>;
}
/** What the cut is made of, by file (the editor gives the bin ids). */
function cutFiles(p: Production, c: Record<string, any>): CutFiles {
  const sb = p.storyboard;
  // The edit style (Kea 0.150): the step's choice, else the storyboard's, else picked from the brief. Its look applies
  // unless the person picked one here.
  // Kea 0.151: free unless a preset was picked (here or on the storyboard); the guidelines and the AI's own edit shape
  // it; this step's Advanced settings win.
  const st = c.style === 'none' || p.format === 'product' ? null : storyStyle(sb, styleOverrides(c), c.style);
  const styleId = st?.id;
  const preset = st?.preset;
  const overrides = st?.overrides || {};
  const look = c.look && c.look !== 'auto' ? String(c.look) : preset ? undefined : lookFor(sb.style);
  const shots = sb.shots
    .map((sh) => {
      const st = p.shots[sh.n];
      const final = st?.final?.length ? st.final : (st?.takes.find((t) => t.id === st.best) || st?.takes[0])?.parts || [];
      const still = p.format === 'product' || !final.length ? st?.still || st?.keyframe : undefined;
      return { n: sh.n, parts: still ? [] : final, ...(still ? { still } : {}), lipsync: !!st?.lipsync, transition: c.transitions === false ? { type: 'cut', seconds: 0 } : sh.transition, planned: sh.seconds, ...(sh.onscreen ? { onscreen: sh.onscreen } : {}), ...(sh.line ? { line: sh.line.text } : {}) };
    })
    .filter((s) => s.parts.length || s.still);
  const voices: Record<number, { path: string; seconds: number }> = {};
  for (const [n, l] of Object.entries(p.sound?.lines || {})) if (!p.shots[Number(n)]?.lipsync) voices[Number(n)] = l;
  const last = shots[shots.length - 1];
  return {
    input: { aspect: sb.aspect, shots, voices, music: p.sound?.music || null, sfx: (p.sound?.sfx || []).map((x) => ({ path: x.path, n: x.n, offset: x.offset ?? 0 })), look, mix: p.sound?.mix || mixOf('social'), fadeOut: Number(c.fadeOut ?? 0.6), hold: last ? p.shots[last.n]?.endFrame || p.shots[last.n]?.keyframe : undefined, bpm: bpmIn(sb.music.prompt) || sb.edit?.bpm || null, ...(sb.platforms?.length ? { platforms: sb.platforms } : {}), ...(styleId ? { style: styleId as any, overrides, endCard: sb.endCard || null, leadTrim: c.leadTrim === '' || c.leadTrim === undefined ? undefined : Number(c.leadTrim), seed: Number(c.stSeed) || 1 } : {}) },
    captions: c.captions === 'none' ? 'none' : c.captions === 'boxed' || !preset ? 'boxed' : preset.captions.look === 'none' ? 'none' : preset.captions.look,
    captionWords: preset?.captions.words,
    ...(preset?.text ? { text: preset.text } : {}),
    words: p.sound?.words || {}
  };
}
/** The captions for a cut: each line's words at the time the line plays. Pure. */
export function cutCaptions(words: Record<number, Word[]>, voiceAt: Record<number, number>, slots: { n: number; start: number }[], song = false, maxWords?: number): Cue[] {
  // (A style's caption look shows a few words at a time, at most 42 characters a line: research 2026-12-10 §1.5.)
  const o = maxWords ? { maxWords, maxChars: 42 } : {};
  if (song) return captionCues(words[0] || [], { offset: 0, ...o });
  const cues: Cue[] = [];
  for (const [n, ws] of Object.entries(words)) {
    const at = voiceAt[Number(n)] ?? slots.find((s) => s.n === Number(n))?.start;
    if (at === undefined) continue;
    cues.push(...captionCues(ws, { offset: at, ...o }));
  }
  return cues.sort((a, b) => a.start - b.start);
}
export async function buildCut(ctx: RunCtx, p: Production, c: Record<string, any>): Promise<CutResult> {
  if (!cutOps) throw new Error('Kea’s video editor isn’t available here.');
  const files = cutFiles(p, c);
  if (!files.input.shots.length && !Object.keys(files.input.voices).length) throw new Error('There’s nothing to cut yet: no shots and no lines. Link the steps that make them before this one.');
  const r = await cutOps.build(ctx, p, files);
  const cues = cutCaptions(files.words, r.voiceAt, r.slots, !!p.sound?.song, files.captions !== 'boxed' && files.captions !== 'none' ? files.captionWords : undefined);
  const srt = joinPath(p.folder, 'Captions.srt');
  const vtt = joinPath(p.folder, 'Captions.vtt');
  if (cues.length) {
    await writeText(srt, toSrt(cues));
    await writeText(vtt, toVtt(cues));
  }
  p.cut = { ...r, ...(cues.length ? { srt, vtt, cues } : {}) };
  await saveProd(p);
  return r;
}
async function assembleStep(ctx: RunCtx): Promise<Item[]> {
  const p = await prodOf(ctx);
  p.cfg.assemble = { ...ctx.config };
  if (p.format === 'product') {
    note(p, ctx, 'Product photos: no cut to make.');
    return out(p);
  }
  ctx.note('Building the cut in the video editor…');
  const r = await buildCut(ctx, p, ctx.config);
  const l = r.loudness;
  note(p, ctx, `Cut: ${r.slots.length} shots, ${r.total.toFixed(1)} s${l?.targetLufs !== undefined ? `; loudness ${l.measuredLufs} → ${l.targetLufs} LUFS (${l.masterGainDb! >= 0 ? '+' : ''}${l.masterGainDb} dB)` : ''}${r.captions ? `; ${r.captions} captions` : ''}.${r.notes.length ? ` ${r.notes.join(' ')}` : ''}`);
  return out(p, [r.project], { project: r.project, seconds: r.total });
}

// ---------- 9. Review ----------
async function sheetsOf(p: Production, perShot: number, size: number): Promise<{ frame: Frame; label: string }[][]> {
  if (!frames || !p.cut) return [];
  const tiles: { frame: Frame; label: string }[] = [];
  for (const slot of p.cut.slots) {
    const st = p.shots[slot.n];
    const parts = st?.final?.length ? st.final : (st?.takes.find((t) => t.id === st.best) || st?.takes[0])?.parts || [];
    if (parts.length) {
      const fs = await frames.grab(parts[0].path, frameTimes(parts[0].seconds, perShot), 320);
      fs.forEach((f, k) => tiles.push({ frame: f, label: `${slot.n} · ${(slot.start + frameTimes(parts[0].seconds, perShot)[k]).toFixed(1)} s` }));
    } else if (st?.still || st?.keyframe) tiles.push({ frame: await frames.still((st.still || st.keyframe)!, 320), label: `${slot.n} · ${slot.start.toFixed(1)} s` });
  }
  const per = 16;
  const out: { frame: Frame; label: string }[][] = [];
  for (let i = 0; i < tiles.length; i += per) out.push(tiles.slice(i, i + per));
  return out;
}
async function reviewStep(ctx: RunCtx): Promise<Item[]> {
  const c = ctx.config;
  const p = await prodOf(ctx);
  p.cfg.review = { ...c };
  if (!p.cut && p.format !== 'product') throw new Error('There’s no cut to review yet. Link this step after Edit the cut.');
  const rounds = Math.max(0, Math.min(3, Number(c.rounds ?? 2)));
  const maxShots = Math.max(0, Number(c.shots ?? 2));
  const sb = p.storyboard;
  for (let round = p.reviews.length + 1; round <= rounds && !ctx.dry; round++) {
    if (ctx.stopped()) throw new Error('Stopped.');
    const content: Block[] = [];
    const sees = ai ? await ai.sees(c.model || 'default', 'dir-review', ctx) : { vision: true, video: false, label: '' };
    let sheetsN = 0;
    // (Audit 2026-12-14 H3: sound checks go to the AI only when it is really given the video; else Kea scores what it
    // measured and the rest is not scored.)
    let heard = false;
    if (sees.video && cutOps?.preview && p.cut) {
      heard = true;
      const pv = await cutOps.preview(ctx, p.cut.project, joinPath(p.folder, `Review preview ${round}.mp4`));
      const bytes = (await api.readFile(pv)).data;
      let s = '';
      for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      content.push({ type: 'text', text: 'The cut:' }, { type: 'video', source: { type: 'base64', media_type: 'video/mp4', data: btoa(s) } });
    } else if (sees.vision && frames) {
      for (const tiles of await sheetsOf(p, Math.max(1, Math.min(4, Number(c.sheetFrames) || 2)), Number(c.frameSize) || 1280)) {
        content.push({ type: 'text', text: `Contact sheet ${++sheetsN}` }, imageBlock(await frames.sheet(tiles, Math.min(4, tiles.length), Number(c.frameSize) || 1280)));
      }
    }
    const l = p.cut?.loudness;
    const mix = p.sound?.mix;
    const audio = [l?.measuredLufs !== undefined ? `measured ${l.measuredLufs} LUFS, set to ${l.targetLufs} LUFS (master ${l.masterGainDb} dB${l.limiter ? ', peak limiter on' : ''})` : 'loudness not measured', mix ? `music ${mix.musicDb} dB, ducked ${mix.duck.depth} dB under the voice` : 'no music', `${Object.keys(p.sound?.lines || {}).length} lines`].join('; ');
    // (Kea measures what it can and gives the judge those facts: research 2026-12-10 §4.)
    const measured = p.cut ? measureCut({ plan: p.cut.plan || {}, slots: p.cut.slots, total: p.cut.total, cues: p.cut.cues, lines: Object.entries(p.cut.voiceAt || {}).map(([n, at]) => ({ at, text: sb.shots.find((x) => x.n === Number(n))?.line?.text || '' })), loudness: p.cut.loudness as any, aspect: sb.aspect, preset: p.cut.style, beats: p.cut.beats, duckDb: mix?.duck.depth, guard: p.cut.guard, script: sb.shots.filter((x) => x.line).map((x) => ({ n: x.n, text: x.line!.text, seconds: p.cut!.slots.find((s) => s.n === x.n)?.seconds || x.seconds })), guidelines: sb.guidelines }) : undefined;
    const req = reviewRequest({ brief: p.brief, sb: p.cut?.style && p.cut.style !== 'free' ? { ...sb, preset: p.cut.style as any } : sb, slots: p.cut?.slots || [], audio, captions: p.cut?.cues?.length || 0, round, sheets: sheetsN, measured, heard });
    content.push({ type: 'text', text: req.prompt });
    ctx.note(`The AI is reviewing the cut (round ${round})…`);
    const a = await askAi(ctx, p, 'review', { system: req.system, content, model: c.model || 'default', type: 'dir-review', effort: 'medium' });
    const kind = rubricKind(sb.format, p.cut?.style || sb.preset);
    let review = parseReview(a.text, sb.shots.length, { kind, ask: req.ask, auto: req.auto });
    // (A check the AI left out is not scored. It is asked once more for those, with the same material.)
    if (review.missing?.length && !ctx.stopped()) {
      const ids = review.missing;
      try {
        const again = await askAi(ctx, p, 'review', { system: req.system, content: [...content, { type: 'text', text: reviewReask(ids) }], model: c.model || 'default', type: 'dir-review', effort: 'low' });
        review = parseReview(mergeReviewAnswers(a.text, again.text, ids), sb.shots.length, { kind, ask: req.ask, auto: req.auto });
      } catch (e: any) {
        if (ctx.stopped()) throw e;
      }
      if (review.missing?.length) note(p, ctx, `Not scored (the AI gave no answer for them): ${review.missing.join(', ')}.`);
    }
    const did: string[] = [];
    note(p, ctx, `Review ${round}: ${reviewScore(review)}${review.pass ? ', ready to ship' : ''}. ${review.summary}`);
    if (review.pass || !review.fixes.length) {
      p.reviews.push({ round, review, did });
      await saveProd(p);
      break;
    }
    const shotsCfg = p.cfg.shots || {};
    const avgShot = sb.shots.reduce((x, s) => x + s.seconds, 0) / Math.max(1, sb.shots.length);
    const shotCost = (takePrice({ videoProvider: shotsCfg.provider || 'runway', videoConfig: shotsCfg }, avgShot) || 0) * Math.max(1, Number(shotsCfg.takes) || 1);
    const act = reviewActions(review, { budgetLeft: p.budget.cap > 0 ? p.budget.cap - p.budget.spent : Infinity, shotCost, maxShots });
    if (act.regenerate.length && p.cfg.shots) {
      for (const n of act.regenerate) {
        const fix = review.fixes.find((f) => f.shot === n && f.kind === 'regenerate');
        const sh = sb.shots.find((s) => s.n === n)!;
        if (fix?.fix) sh.visual = `${sh.visual.replace(/ Director’s note: .*$/, '')} Director’s note: ${fix.fix}`;
      }
      ctx.note(`Making shot${act.regenerate.length === 1 ? '' : 's'} ${act.regenerate.join(', ')} again…`);
      // (The flagged takes are out: only the new ones compete.)
      for (const n of act.regenerate) Object.assign(shotOf(p, n), { takes: [], best: undefined, judged: false, final: undefined });
      if (p.cfg.keyframes) await keyframesFor(ctx, p, p.cfg.keyframes, act.regenerate);
      await takesFor(ctx, p, p.cfg.shots, act.regenerate, true);
      await pickFor(ctx, p, { ...(p.cfg.pick || {}), pick: p.cfg.pick?.pick === 'person' ? 'ai' : p.cfg.pick?.pick || 'ai' }, act.regenerate);
      if (p.cfg.polish) await polishFor(ctx, p, p.cfg.polish, act.regenerate);
      did.push(`Made shot${act.regenerate.length === 1 ? '' : 's'} ${act.regenerate.join(', ')} again with the review’s notes, judged the new takes and kept the best.`);
    }
    if (act.musicDb && p.sound) {
      p.sound.mix = { ...p.sound.mix, musicDb: Math.max(-40, Math.min(0, p.sound.mix.musicDb + act.musicDb)) };
      did.push(`Music ${act.musicDb > 0 ? 'up' : 'down'} ${Math.abs(act.musicDb)} dB (now ${p.sound.mix.musicDb} dB).`);
    }
    const assemble = { ...(p.cfg.assemble || {}) };
    if (act.recolour) {
      assemble.look = lookFor(sb.style) === 'none' ? 'film' : lookFor(sb.style);
      p.cfg.assemble = assemble;
      did.push(`One colour look on every shot (${assemble.look}).`);
    }
    for (const f of act.skipped) did.push(`Not done (${f.kind}${f.shot ? `, shot ${f.shot}` : ''}): ${f.fix || f.problem}${f.kind === 'regenerate' ? ' (over this round’s shots or the budget)' : ''}.`);
    if (act.retime.length) did.push(`Retiming shot${act.retime.length === 1 ? '' : 's'} ${act.retime.join(', ')} is left to you in the editor.`);
    if (act.captions) {
      // (Captions too heavy to read: fewer words each, the style's look kept.)
      assemble.stWords = Math.max(2, (Number(assemble.stWords) || 4) - 1);
      p.cfg.assemble = assemble;
      did.push(`Shorter captions (${assemble.stWords} words each).`);
    }
    p.reviews.push({ round, review, did });
    await saveProd(p);
    if (act.regenerate.length || act.musicDb || act.recolour || act.captions) {
      ctx.note('Rebuilding the cut…');
      await buildCut(ctx, p, assemble);
      did.push('Rebuilt the cut.');
      await saveProd(p);
    } else break;
  }
  const md = joinPath(p.folder, 'Review.md');
  if (p.reviews.length) await writeText(md, reviewMarkdown(sb.title, p.reviews));
  if (c.approve !== false && !ctx.dry) {
    await ctx.ask({ message: `Approve the cut of “${sb.title}”${p.reviews.length ? ` (last review ${reviewScore(p.reviews[p.reviews.length - 1].review)})` : ''}. Change anything you like in the editor and save it, then press Done to export.`, files: [...(p.cut ? [p.cut.project] : []), ...(p.reviews.length ? [md] : [])] });
    p.approved = true;
    await saveProd(p);
  }
  return out(p, [...(p.cut ? [p.cut.project] : []), ...(p.reviews.length ? [md] : [])], { review: p.reviews.length ? p.reviews[p.reviews.length - 1].review.score : null });
}

// ---------- 10. Export ----------
async function copyFile(from: string, to: string) {
  const f = await api.readFile(from);
  if (!(await api.writeFile(to, f.data))) throw new Error(`Kea couldn’t save ${fileName(to)}.`);
}
async function exportStep(ctx: RunCtx): Promise<Item[]> {
  const c = ctx.config;
  const p = await prodOf(ctx);
  p.cfg.export = { ...c };
  const sb = p.storyboard;
  const dir = joinPath(p.folder, 'Export');
  const items: Item[] = [];
  const base = safeFileName(sb.title) || 'Production';
  if (p.format === 'product') {
    for (const sh of sb.shots) {
      const st = p.shots[sh.n];
      const src = st?.still || st?.keyframe;
      if (!src) continue;
      const to = joinPath(dir, `${base} ${String(sh.n).padStart(2, '0')}.${(src.split('.').pop() || 'png').toLowerCase()}`);
      await copyFile(src, to);
      items.push({ json: { production: prodFile(p.folder), kind: 'image', shot: sh.n }, files: [to] });
    }
    p.exports = items.map((i) => i.files![0]);
    await saveProd(p);
    note(p, ctx, `Saved ${items.length} photo${items.length === 1 ? '' : 's'} in ${dir}.`);
    return items;
  }
  if (!p.cut) throw new Error('There’s no cut to export yet. Link this step after Edit the cut.');
  if (!cutOps) throw new Error('Kea’s video editor isn’t available here.');
  const want = String(c.platforms || 'auto').trim().toLowerCase();
  const auto = sb.format === 'podcast' ? 'podcast' : EXPORT_PRESETS.find((x) => x.aspect === sb.aspect)?.id || 'vertical';
  const ids = want === 'auto' || !want ? [auto] : want.split(/[\s,;]+/).filter((x) => EXPORT_PRESETS.some((e) => e.id === x));
  if (!ids.length) throw new Error(`“${c.platforms}” isn’t a platform Kea knows. Use auto, or: ${EXPORT_PRESETS.map((x) => x.id).join(', ')}.`);
  // The storyboard, the bible and the captions go with the export (this also makes the folder the editor writes into).
  for (const f of ['Storyboard.md', 'Bible.md']) if (await exists(joinPath(p.folder, f))) await copyFile(joinPath(p.folder, f), joinPath(dir, f));
  if (c.srt !== false && p.cut.srt) {
    for (const f of [p.cut.srt, p.cut.vtt].filter(Boolean) as string[]) {
      const to = joinPath(dir, `${base}.${f.split('.').pop()}`);
      await copyFile(f, to);
      items.push({ json: { production: prodFile(p.folder), kind: 'captions' }, files: [to] });
    }
  }
  if (!(await exists(dir))) await writeText(joinPath(dir, 'About this export.txt'), `${sb.title}: exported by Kea’s Direct a video.\n`);
  for (const id of ids) {
    if (ctx.stopped()) throw new Error('Stopped.');
    const { preset, input, reframe } = exportSettings(id, sb.aspect);
    if (c.quality === 'high' && input.bitrate_kbps) input.bitrate_kbps = Math.round(input.bitrate_kbps * 1.5);
    const to = joinPath(dir, `${base} (${preset.id}).${preset.format}`);
    ctx.note(`Exporting for ${preset.label}…`);
    const made = await cutOps.exportCut(ctx, p.cut.project, to, input, reframe ? preset.aspect : undefined, sb.platforms);
    items.push({ json: { production: prodFile(p.folder), kind: preset.format === 'm4a' ? 'audio' : 'video', platform: preset.id, width: preset.width, height: preset.height, fps: preset.fps, bitrate: input.bitrate_kbps || null }, files: [made] });
    note(p, ctx, `Exported ${fileName(made)} (${preset.label}${reframe ? ', reframed from the cut’s shape' : ''}).`);
  }
  // (The usage of every AI call in this production, per stage, saved beside it.)
  const rows = usageByStage(p.usage);
  await writeText(joinPath(p.folder, 'AI usage.json'), JSON.stringify({ byStage: rows, calls: p.usage }, null, 1));
  p.exports = items.map((i) => i.files![0]);
  await saveProd(p);
  note(p, ctx, `Spent ${money(p.budget.spent)} of ${p.budget.cap ? `$${p.budget.cap.toFixed(2)}` : 'no limit'} on providers; ${p.usage.length} AI request${p.usage.length === 1 ? '' : 's'}.`);
  return items;
}

for (const [type, fn] of Object.entries({ 'dir-storyboard': storyboardStep, 'dir-bible': bibleStep, 'dir-sound': soundStep, 'dir-keyframes': keyframesStep, 'dir-shots': shotsStep, 'dir-pick': pickStep, 'dir-polish': polishStep, 'dir-assemble': assembleStep, 'dir-review': reviewStep, 'dir-export': exportStep })) registerRun(type, fn, { paid: true });
