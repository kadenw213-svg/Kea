// "Connections this pipeline needs" (2026-12-11): from the pipeline's goal and its steps, which capabilities it needs
// (video clips, a voice, pictures, posting, trend research…), the service proposed for each (what the steps already use,
// else the catalog's first: connCatalog.ts), its alternatives, whether it's connected on this PC, what it costs per run
// and per month at the trigger's pace, and switching a capability to another service (the steps that use it are
// rewired). The Connections box (editor's NeedsHere.tsx) and the AI's pipeline_connection_plan tool both read this.
//
// No AI is asked here: the capabilities come from the steps (exact) and from words in the goal (a guess, marked as one,
// which the person can turn off or dismiss). The AI builder adds what it knows with pipeline_connection_plan in the same
// conversation it builds in (no extra request), and may refresh a missing or old price from the service's pricing page
// with its web search; that price is kept in the pipeline (settings.connPlan.prices) with its address and date.
// Pure (specs and the catalog), so the tests load it directly.
import type { Flow, FlowNode } from '../../../packs/pipelines/lib/types';
import { specOf } from '../../../packs/pipelines/lib/specs';
import { skillSources } from '../../../packs/pipelines/lib/stepSkills';
import { CAPABILITIES, capLabel, catalogService, PRICE_MAX_AGE_DAYS, priceAgeDays, serviceForProvider, servicesFor, SERVICE_CATALOG, type Capability, type CatalogPrice, type CatalogService } from './connCatalog';

/** What the pipeline keeps about its connections (settings.connPlan; travels with the pipeline, never a key). */
export interface PlanSettings {
  /** What the pipeline is for, in the person's words ("an automated AI influencer"). */
  goal?: string;
  /** Capabilities the AI said it needs (beyond what the steps show). */
  needs?: Capability[];
  /** A capability with no step yet: the service chosen for it. */
  choose?: Partial<Record<Capability, string>>;
  /** Prices refreshed from a pricing page ("service|capability" → price, from 'web'). */
  prices?: Record<string, CatalogPrice>;
  /** Advanced: runs a month (overrides the trigger's pace). */
  runsPerMonth?: number;
  /** Advanced: a price older than this many days is shown as old (default 30). */
  maxAgeDays?: number;
  /** Capabilities the person said aren't needed. */
  dismissed?: Capability[];
  /** Advanced: guess capabilities from the goal's words (default on). */
  goalGuess?: boolean;
}
export const planSettings = (flow: Pick<Flow, 'settings'>): PlanSettings => {
  const s = (flow.settings as any)?.connPlan;
  return s && typeof s === 'object' && !Array.isArray(s) ? s : {};
};

// ---------- Which steps use which service ----------
export interface StepUse {
  nodeId: string;
  title: string;
  cap: Capability;
  service: string;
  /** The setting that picks the provider ("provider", "voiceProvider"…), for rewiring. */
  field?: string;
  /** The connection name the step looks for. */
  connName: string;
  /** This step's cost is counted under another of its uses (a step that uses two services). */
  shared?: boolean;
}

/** Generate and director steps: [capability, the provider setting, its default when unset]. */
const PROVIDER_STEPS: Record<string, [Capability, string, string][]> = {
  'gen-video': [['video', 'provider', 'runway']],
  'gen-avatar': [['avatar', 'provider', 'heygen']],
  'gen-voice': [['voice', 'provider', 'elevenlabs']],
  'gen-music': [['music', 'provider', 'elevenlabs']],
  'gen-sfx': [['music', 'provider', 'elevenlabs']],
  'gen-image': [['image', 'provider', 'openai']],
  'gen-lipsync': [['lipsync', 'provider', 'sync']],
  'gen-upscale': [['touchup', 'provider', 'fal']],
  'gen-interpolate': [['touchup', 'provider', 'fal']],
  'gen-cutout': [['touchup', 'provider', 'fal']],
  'gen-transcribe': [['voice', 'provider', 'elevenlabs']],
  'gen-clone': [['voice', 'provider', 'elevenlabs']],
  'dir-shots': [['video', 'provider', 'runway']],
  'dir-keyframes': [['image', 'provider', 'openai']],
  'dir-bible': [['image', 'provider', 'openai']],
  'dir-sound': [
    ['voice', 'voiceProvider', 'elevenlabs'],
    ['music', 'musicProvider', 'elevenlabs']
  ]
};
const CHAT_STEPS: Record<string, string> = { slack: 'slack', discord: 'discord', teams: 'teams' };
/** The send steps' own titles (sendSpecs.ts), so a step switched between them is renamed only when it had its default name. */
const STEP_TITLES: Record<string, string> = { slack: 'Post to Slack', discord: 'Post to Discord', teams: 'Post to Teams', hookout: 'Send to a Zapier or Make webhook' };
const RESEARCH_STEPS: Record<string, string> = { search: 'kea-search', fetch: 'kea-search', webagent: 'kea-search', 'ideas-trends': 'google-trends', 'ideas-youtube': 'youtube', 'ideas-reddit': 'reddit' };

const lc = (s: unknown) => String(s ?? '').trim().toLowerCase();
const defaultConn = (svc: CatalogService | null, provider: string) => svc?.connName || `${provider} key`;

/** The connection a Generate-like step looks for: its own setting, else the provider's default name (genSpecs connectionOf). */
function connOf(n: FlowNode, svc: CatalogService | null, provider: string, field: string) {
  return (field === 'provider' && String(n.config?.connection || '').trim()) || defaultConn(svc, provider);
}

export function stepUses(flow: Pick<Flow, 'nodes'>): StepUse[] {
  const out: StepUse[] = [];
  for (const n of flow.nodes || []) {
    if ((n as any).disabled) continue;
    const c = (n.config || {}) as Record<string, any>;
    const title = String(n.title || n.type);
    const ps = PROVIDER_STEPS[n.type];
    if (ps) {
      if (n.type === 'dir-bible' && c.make === false) continue;
      let first = true;
      for (const [cap, field, def] of ps) {
        if (field === 'musicProvider' && c.music === false) continue;
        const provider = String(c[field] || def);
        // (Your own service, Kea 0.152, is listed by needsHere.ts as before.)
        if (provider === 'custom') continue;
        const svc = serviceForProvider(provider, cap) || serviceForProvider(provider);
        if (!svc) continue;
        out.push({ nodeId: n.id, title, cap, service: svc.id, field, connName: connOf(n, svc, provider, field), ...(first ? {} : { shared: true }) });
        first = false;
      }
      continue;
    }
    if (CHAT_STEPS[n.type]) {
      const svc = catalogService(CHAT_STEPS[n.type])!;
      out.push({ nodeId: n.id, title, cap: 'notify', service: svc.id, connName: String(c.connection || '').trim() || svc.connName! });
      continue;
    }
    if (n.type === 'social-post') {
      const svc = SERVICE_CATALOG.find((x) => x.socialPlatform && x.socialPlatform === String(c.platform || 'youtube'));
      if (svc) out.push({ nodeId: n.id, title, cap: 'post', service: svc.id, connName: String(c.account || '').trim() || svc.connName! });
      continue;
    }
    if (n.type === 'hookout') {
      // (Zapier or Make: by the connection's name; a Make address is saved as "Make webhook" by the box.)
      const name = String(c.connection || '').trim();
      const svc = /\bmake\b/i.test(name) ? catalogService('make')! : catalogService('zapier')!;
      out.push({ nodeId: n.id, title, cap: 'post', service: svc.id, connName: name || svc.connName! });
      continue;
    }
    if (RESEARCH_STEPS[n.type]) {
      const svc = catalogService(RESEARCH_STEPS[n.type])!;
      out.push({ nodeId: n.id, title, cap: 'research', service: svc.id, connName: n.type === 'ideas-youtube' ? String(c.credential || '').trim() || svc.connName! : '' });
      continue;
    }
    // (An AI step whose instructions name sources, "How this step works" (stepSkills.ts): each source it needs. A source
    // that also has its own step here is listed once, with the steps together.)
    if (n.type === 'ai' && typeof c.prompt === 'string') {
      for (const id of skillSources(c.prompt)) {
        const svc = catalogService(id);
        if (svc) out.push({ nodeId: n.id, title, cap: 'research', service: svc.id, connName: svc.connName || '', shared: true });
      }
    }
    if (n.type === 'mcp') {
      const hit = SERVICE_CATALOG.find((s) => s.connect.kind === 'mcp' && lc(s.connect.url).replace(/\/+$/, '') === lc(c.url).replace(/\/+$/, ''));
      if (hit) out.push({ nodeId: n.id, title, cap: hit.caps[0], service: hit.id, connName: String(c.connection || '') });
    }
  }
  return out;
}

// ---------- What the goal asks for (a guess from its words) ----------
const GOAL_WORDS: [Capability, RegExp][] = [
  ['research', /\b(trend\w*|research\w*|viral|what'?s popular|news|niche|competitor\w*)\b/i],
  ['image', /\b(image|images|picture\w*|photo\w*|thumbnail\w*|carousel\w*|influencer\w*|instagram|pinterest)\b/i],
  ['video', /\b(video\w*|clips?|reels?|tiktok\w*|shorts|youtube|influencer\w*|ads?|commercial\w*)\b/i],
  ['avatar', /\b(influencer\w*|avatar\w*|talking[- ]head\w*|presenter\w*|spokes\w*|ugc)\b/i],
  ['voice', /\b(voice\w*|narrat\w*|podcast\w*|voice-?over\w*|influencer\w*|speak\w*)\b/i],
  ['music', /\b(music|songs?|soundtrack\w*|jingle\w*|background track)\b/i],
  ['post', /\b(post\w*|publish\w*|upload\w*|social media|socials|tiktok\w*|instagram|reels?|youtube|influencer\w*|linkedin|facebook|twitter)\b/i],
  ['notify', /\b(slack|discord|teams)\b/i]
];
/** The capabilities a goal's words suggest, in the catalog's order. */
export function capsFromGoal(goal: string): Capability[] {
  const g = String(goal || '');
  if (!g.trim()) return [];
  const hit = new Set(GOAL_WORDS.filter(([, re]) => re.test(g)).map(([c]) => c));
  return CAPABILITIES.map((c) => c.id).filter((c) => hit.has(c));
}

/** The posting service a goal names first ("…on TikTok and Instagram" → TikTok), else none. */
export function postServiceForGoal(goal: string): CatalogService | null {
  const g = String(goal || '');
  const words: [string, RegExp][] = [
    ['post-youtube', /\b(youtube|shorts)\b/i],
    ['post-instagram', /\b(instagram|reels?|insta)\b/i],
    ['post-tiktok', /\btiktok\w*/i],
    ['post-facebook', /\bfacebook\b/i],
    ['post-threads', /\bthreads\b/i],
    ['post-linkedin', /\blinkedin\b/i],
    ['post-x', /\b(twitter|tweets?|x\.com)\b/i]
  ];
  const hits = words.map(([id, re]) => [id, g.search(re)] as const).filter(([, i]) => i >= 0).sort((a, b) => a[1] - b[1]);
  return hits.length ? catalogService(hits[0][0]) : null;
}

// ---------- The plan ----------
export interface PlanNeed {
  cap: Capability;
  service: CatalogService;
  steps: StepUse[];
  /** Only guessed from the goal's words (no step uses it, the AI didn't name it). */
  guessed: boolean;
  /** The connection name looked for (the steps', else the service's default). */
  connName: string;
  /** Up to two other services for it, switchable first. */
  alternatives: CatalogService[];
}

/** Whether a service can replace another in the steps that use a capability (same kind of step). */
export function canSwitch(from: CatalogService, to: CatalogService, uses: StepUse[]): boolean {
  if (from.id === to.id) return false;
  if (!uses.length) return true;
  if (from.provider && to.provider) return true;
  // (A step of its own: only a chat post for another chat post, or one webhook service for another. Research steps differ
  // in what they take and give, so the AI rebuilds those.)
  const chat = ['slack', 'discord', 'teams'];
  if (from.socialPlatform && to.socialPlatform) return true;
  if (from.stepType && to.stepType) return (chat.includes(from.stepType) && chat.includes(to.stepType)) || (from.stepType === 'hookout' && to.stepType === 'hookout');
  return false;
}

export function planNeeds(flow: Pick<Flow, 'nodes' | 'settings'>, max = 3): PlanNeed[] {
  const s = planSettings(flow);
  const uses = stepUses(flow);
  const dismissed = new Set(s.dismissed || []);
  const out: PlanNeed[] = [];
  const add = (cap: Capability, svc: CatalogService, steps: StepUse[], guessed: boolean) => {
    const all = servicesFor(cap).filter((x) => x.id !== svc.id);
    const alternatives = [...all.filter((x) => canSwitch(svc, x, steps)), ...all.filter((x) => !canSwitch(svc, x, steps))].slice(0, Math.max(0, max - 1));
    out.push({ cap, service: svc, steps, guessed, connName: steps.find((u) => u.connName)?.connName || svc.connName || '', alternatives });
  };
  // (From the steps: one need per capability and service.)
  const seen = new Set<string>();
  for (const u of uses) {
    const k = `${u.cap}|${u.service}`;
    if (seen.has(k)) continue;
    seen.add(k);
    add(u.cap, catalogService(u.service)!, uses.filter((x) => x.cap === u.cap && x.service === u.service), false);
  }
  const covered = new Set(uses.map((u) => u.cap));
  const named = new Set((s.needs || []).filter((c) => CAPABILITIES.some((x) => x.id === c)));
  const guessed = s.goalGuess === false ? [] : capsFromGoal(s.goal || '');
  for (const cap of CAPABILITIES.map((c) => c.id)) {
    if (covered.has(cap) || dismissed.has(cap) || !(named.has(cap) || guessed.includes(cap))) continue;
    const svc = catalogService(s.choose?.[cap] || '') || (cap === 'post' ? postServiceForGoal(s.goal || '') : null) || servicesFor(cap)[0];
    if (svc) add(cap, svc, [], !named.has(cap));
  }
  const order = CAPABILITIES.map((c) => c.id);
  return out.sort((a, b) => order.indexOf(a.cap) - order.indexOf(b.cap));
}

// ---------- Is it connected here? ----------
export type ConnStatus = 'builtin' | 'connected' | 'unverified' | 'missing' | 'problem';
export interface HaveConns {
  /** Saved connections (names and kinds only). */
  creds: { name: string; kind: string; allowedHosts?: string[]; oauth?: { preset: string; signInAgain?: boolean } }[];
  /** Connected MCP servers' addresses. */
  mcp: string[];
  /** keyServices.cjs's public list: which can be checked with a free call. */
  keyServices?: { id: string; checks: boolean; kind: string; hosts?: string[] }[];
  /** What the connection check said this session, by connection name (lower case). */
  checks?: Record<string, 'ok' | 'problem' | 'unchecked'>;
}
export function resolveStatus(svc: CatalogService, connName: string, have: HaveConns): { status: ConnStatus; via?: string } {
  const how = svc.connect;
  if (how.kind === 'builtin') return { status: 'builtin' };
  if (how.kind === 'mcp') {
    const want = lc(how.url).replace(/\/+$/, '');
    return have.mcp.some((u) => lc(u).replace(/\/+$/, '') === want) ? { status: svc.verified ? 'connected' : 'unverified', via: svc.name } : { status: 'missing' };
  }
  if (how.kind === 'oauth') {
    const c = have.creds.find((x) => x.kind === 'oauth' && x.oauth?.preset === how.preset);
    if (!c) return { status: 'missing' };
    return { status: c.oauth?.signInAgain ? 'problem' : 'connected', via: c.name };
  }
  const ks = how.kind === 'key' ? have.keyServices?.find((k) => k.id === how.service) : undefined;
  const byName = have.creds.find((x) => lc(x.name) === lc(connName));
  const c = byName || (how.kind === 'key' && ks?.hosts?.length ? have.creds.find((x) => x.kind !== 'oauth' && (x.allowedHosts || []).some((h) => ks.hosts!.map(lc).includes(lc(h)))) : undefined);
  if (!c) return { status: 'missing' };
  const said = have.checks?.[lc(c.name)];
  if (said === 'ok') return { status: svc.verified ? 'connected' : 'unverified', via: c.name };
  if (said === 'problem') return { status: 'problem', via: c.name };
  // (Saved with Kea's free check: Kea checked it then. No free check (a webhook, some keys), or a service Kea hasn't
  // verified a real call with: not verified.)
  const checkable = how.kind === 'key' && !!ks?.checks && ks.kind !== 'address';
  return { status: said === 'unchecked' || !checkable || !svc.verified ? 'unverified' : 'connected', via: c.name };
}
export const STATUS_WORDS: Record<ConnStatus, string> = { builtin: 'Built in', connected: 'Connected', unverified: 'Not verified', missing: 'Missing', problem: 'Not working' };

// ---------- Prices and cost ----------
/** The price shown for a service's capability: a refreshed one when it's newer, else the catalog's. */
export function priceFor(svc: CatalogService, cap: Capability, s: PlanSettings = {}): CatalogPrice {
  const base = svc.prices[cap] || { amount: null, unit: '', per: 'unit' as const, source: svc.pricing, checked: '', from: 'none' as const };
  const web = s.prices?.[`${svc.id}|${cap}`];
  if (web && (!base.checked || String(web.checked) > base.checked || base.amount === null)) return { ...web, from: 'web' };
  return base;
}
/** A price the AI may refresh: none, or older than the limit. */
export function priceStale(p: CatalogPrice, s: PlanSettings = {}, now = Date.now()): 'missing' | 'old' | '' {
  if (p.amount === null && p.from !== 'web') return p.note && !p.source ? '' : 'missing';
  const age = priceAgeDays(p, now);
  return age !== null && age > (s.maxAgeDays || PRICE_MAX_AGE_DAYS) ? 'old' : '';
}
export const money = (d: number) => (d > 0 && d < 0.01 ? 'under $0.01' : `$${d < 10 ? d.toFixed(2) : Math.round(d).toLocaleString('en-US')}`);
/** "$0.12 a second of video (Gen-4.5)" or "$29.99 a month (Professional plan…)". */
export function priceText(p: CatalogPrice): string {
  if (p.amount === null) return p.note || 'Kea has no checked price';
  if (p.amount === 0) return p.note || 'Free';
  return p.per === 'plan' ? `$${p.amount} a month (${p.unit})` : `$${p.amount} a ${p.unit}`;
}
/** Where the price is from, in words: "zapier.com, checked 11 Dec 2026" / "from a web search on …". */
export function priceSourceText(p: CatalogPrice): string {
  const host = (() => {
    try {
      return new URL(String(p.source).split(' ')[0]).hostname.replace(/^www\./, '');
    } catch {
      return '';
    }
  })();
  const when = p.checked ? new Date(`${p.checked}T12:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }) : '';
  if (!host && !when) return '';
  return p.from === 'web' ? `looked up on ${host || 'the web'}${when ? ` on ${when}` : ''}` : `${host || 'Kea'}${when ? `, checked ${when}` : ''}`;
}

/** Runs a month: the Advanced setting, else the schedule trigger's pace; null when it's started some other way. */
export function runsPerMonth(flow: Pick<Flow, 'nodes' | 'settings'>): number | null {
  const s = planSettings(flow);
  if (Number(s.runsPerMonth) > 0) return Number(s.runsPerMonth);
  const sch = (flow.nodes || []).find((n) => n.type === 'schedule' && !(n as any).disabled);
  if (!sch) return null;
  const c = sch.config || {};
  const every = String(c.every || 'day');
  if (every === 'minutes') return Math.round((30 * 24 * 60) / Math.max(1, Number(c.n) || 15));
  if (every === 'hours') return Math.round((30 * 24) / Math.max(1, Number(c.hours) || 1));
  if (every === 'day') return 30;
  if (every === 'week') {
    const days = weekdays(String(c.days ?? 'Mon, Tue, Wed, Thu, Fri'));
    return days ? Math.round((days * 30) / 7) : null;
  }
  return null;
}
const DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
function weekdays(s: string): number {
  const set = new Set<number>();
  for (const part of s.toLowerCase().split(/[\s,]+/).filter(Boolean)) {
    const [a, b] = part.split('-').map((x) => DAYS.indexOf(x.slice(0, 3)));
    if (a < 0) continue;
    set.add(a);
    // (A range like Mon-Fri, wrapping past Saturday when it must.)
    if (b !== undefined && b >= 0) for (let i = a; i !== b; i = (i + 1) % 7) set.add((i + 1) % 7);
  }
  return set.size;
}

export interface NeedCost {
  /** Dollars a run from the steps' own estimates (null: a step can't be priced, or no step yet). */
  perRun: number | null;
  /** How the run cost was found, or why there isn't one. */
  perRunText: string;
  /** Dollars a month: runs × per run, plus a plan's monthly price (null when unknown). */
  monthly: number | null;
  monthlyText: string;
}
export function needCost(flow: Pick<Flow, 'nodes' | 'settings'>, need: PlanNeed, runs: number | null = runsPerMonth(flow)): NeedCost {
  const price = priceFor(need.service, need.cap, planSettings(flow));
  const plan = price.per === 'plan' && price.amount !== null ? price.amount : 0;
  let perRun: number | null = null;
  let perRunText = '';
  const counted = need.steps.filter((u) => !u.shared);
  if (need.service.connect.kind === 'builtin' && price.amount === 0) (perRun = 0), (perRunText = 'free');
  else if (price.per === 'plan') (perRun = 0), (perRunText = 'covered by the plan');
  else if (!need.steps.length) perRunText = 'depends on the steps (none yet)';
  else if (!counted.length) (perRun = 0), (perRunText = `counted with “${need.steps[0].title}”`);
  // (Steps that give no estimate of their own (a YouTube or research feed): the service bills its own way.)
  else if (!counted.some((u) => specOf((flow.nodes || []).find((x) => x.id === u.nodeId)?.type || '')?.spend)) perRunText = 'not priced per run; see the price';
  else {
    let sum = 0;
    let unknown = '';
    for (const u of counted) {
      const n = (flow.nodes || []).find((x) => x.id === u.nodeId)!;
      const spec = specOf(n.type);
      const r = spec?.spend ? spec.spend(n.config || {}, 1) : null;
      if (!r || r.dollars === null) unknown = r?.text || 'no estimate';
      else sum += r.dollars;
    }
    if (unknown) perRunText = `can’t be estimated (${unknown.replace(/\.$/, '')})`;
    else (perRun = Math.round(sum * 100) / 100), (perRunText = `${counted.length} step${counted.length === 1 ? '' : 's'}, one item each`);
  }
  let monthly: number | null = null;
  let monthlyText = '';
  if (perRun !== null && runs !== null) (monthly = Math.round((perRun * runs + plan) * 100) / 100), (monthlyText = `${runs} run${runs === 1 ? '' : 's'} a month${plan ? ' plus the plan' : ''}`);
  else if (plan) (monthly = plan), (monthlyText = perRun === null ? 'the plan only; the runs aren’t known yet' : 'the plan');
  else monthlyText = runs === null ? 'depends on how often it runs' : 'unknown until the run cost is';
  return { perRun, perRunText, monthly, monthlyText };
}

/** One short plan line: what it's used for, in which steps, and the cost. */
export function planLine(flow: Pick<Flow, 'nodes' | 'settings'>, need: PlanNeed): string {
  const c = needCost(flow, need);
  const where = need.steps.length ? `in ${need.steps.slice(0, 3).map((u) => `“${u.title}”`).join(', ')}${need.steps.length > 3 ? ` and ${need.steps.length - 3} more` : ''}` : need.guessed ? '(a guess from the goal; no step yet)' : '(no step yet)';
  const run = c.perRun === null ? `cost per run ${c.perRunText}` : c.perRun === 0 ? c.perRunText : `about ${money(c.perRun)} a run`;
  const month = !c.monthly ? '' : `, about ${money(c.monthly)} a month (${c.monthlyText})`;
  return `${need.service.name} for ${capLabel(need.cap).toLowerCase()} ${where}: ${run}${month}.`;
}

// ---------- Switching a capability to another service ----------
/** Switch the steps that use `need` to service `toId` (their provider, or their step type), and remember the choice. */
export function switchService(flow: Flow, need: Pick<PlanNeed, 'cap' | 'service' | 'steps'>, toId: string): Flow {
  const to = catalogService(toId);
  if (!to || !to.caps.includes(need.cap)) throw new Error(`“${toId}” doesn’t do ${capLabel(need.cap).toLowerCase()}.`);
  if (!canSwitch(need.service, to, need.steps)) throw new Error(`${to.name} works with other steps: ask the AI to rebuild those steps with it.`);
  const s = planSettings(flow);
  const ids = new Set(need.steps.map((u) => u.nodeId));
  const nodes = flow.nodes.map((n) => {
    if (!ids.has(n.id)) return n;
    const use = need.steps.find((u) => u.nodeId === n.id)!;
    const c: Record<string, any> = { ...(n.config || {}) };
    if (use.field && to.provider) {
      const old = String(c[use.field] || '');
      c[use.field] = to.provider;
      // (The old provider's own settings go; a connection named for the old provider goes too, so the new one's default
      // name applies.)
      for (const f of specOf(n.type)?.fields || []) {
        const si = f.showIf;
        if (!si || si.key !== use.field || f.key in { provider: 1, voiceProvider: 1, musicProvider: 1 }) continue;
        const shows = (p: string) => (Array.isArray(si.equals) ? si.equals.map(String).includes(p) : String(si.equals) === p);
        if (shows(old) && !shows(to.provider)) delete c[f.key];
      }
      if (use.field === 'provider' && c.connection && lc(c.connection) === lc(need.service.connName)) delete c.connection;
      return { ...n, config: c };
    }
    if (to.socialPlatform && n.type === 'social-post') {
      // (Another platform for the same post: its own first format, and the account picked again.)
      c.platform = to.socialPlatform;
      delete c.format;
      if (lc(c.account) === lc(need.service.connName)) delete c.account;
      return { ...n, config: c };
    }
    if (to.stepType) {
      if (lc(c.connection) === lc(need.service.connName) || !c.connection) c.connection = to.connName;
      // (A step still called by its type's title takes the new type's; one the person named keeps its name.)
      const retitle = n.title === STEP_TITLES[n.type] ? STEP_TITLES[to.stepType] || n.title : n.title;
      return { ...n, type: to.stepType, title: retitle, config: c };
    }
    return n;
  });
  return { ...flow, nodes, settings: { ...(flow.settings || {}), connPlan: { ...s, choose: { ...(s.choose || {}), [need.cap]: to.id } } } };
}

// ---------- The AI's tool ----------
export interface PlanInput {
  goal?: string;
  needs?: string[];
  prices?: { service: string; capability?: string; amount: number; unit: string; per?: 'unit' | 'plan'; url: string; note?: string }[];
  use?: Record<string, string>;
  dismiss?: string[];
}
const isCap = (c: string): c is Capability => CAPABILITIES.some((x) => x.id === c);
/** pipeline_connection_plan's changes: the goal, the needs, refreshed prices, a chosen service, dismissed needs. */
export function applyPlanInput(flow: Flow, input: PlanInput, today = new Date().toISOString().slice(0, 10)): { flow: Flow; said: string[] } {
  let f = flow;
  const said: string[] = [];
  const s: PlanSettings = { ...planSettings(f) };
  if (input.goal !== undefined) (s.goal = String(input.goal).slice(0, 400)), said.push('goal saved');
  if (input.needs) {
    const bad = input.needs.filter((c) => !isCap(c));
    if (bad.length) throw new Error(`Not a capability: ${bad.join(', ')}. Use: ${CAPABILITIES.map((c) => c.id).join(', ')}.`);
    s.needs = [...new Set([...(s.needs || []), ...(input.needs as Capability[])])];
    s.dismissed = (s.dismissed || []).filter((c) => !input.needs!.includes(c));
    said.push(`needs: ${s.needs.join(', ')}`);
  }
  if (input.dismiss) (s.dismissed = [...new Set([...(s.dismissed || []), ...input.dismiss.filter(isCap)])]), said.push(`not needed: ${input.dismiss.join(', ')}`);
  for (const p of input.prices || []) {
    const svc = catalogService(String(p.service));
    if (!svc) throw new Error(`No service “${p.service}” in the catalog.`);
    const cap = (p.capability && isCap(p.capability) ? p.capability : svc.caps[0]) as Capability;
    if (!/^https:\/\/\S+$/.test(String(p.url || ''))) throw new Error(`A price needs the https address of the page it’s from (${svc.name}).`);
    if (!Number.isFinite(Number(p.amount)) || Number(p.amount) < 0) throw new Error(`${svc.name}: amount is dollars (a number).`);
    s.prices = { ...(s.prices || {}), [`${svc.id}|${cap}`]: { amount: Number(p.amount), unit: String(p.unit || '').slice(0, 80), per: p.per === 'plan' ? 'plan' : 'unit', source: String(p.url), checked: today, from: 'web', ...(p.note ? { note: String(p.note).slice(0, 200) } : {}) } };
    said.push(`${svc.name} price from ${p.url}`);
  }
  f = { ...f, settings: { ...(f.settings || {}), connPlan: s } };
  for (const [cap, id] of Object.entries(input.use || {})) {
    if (!isCap(cap)) throw new Error(`Not a capability: ${cap}.`);
    const need = planNeeds(f).find((n) => n.cap === cap);
    if (!need) {
      const ps = planSettings(f);
      f = { ...f, settings: { ...(f.settings || {}), connPlan: { ...ps, needs: [...new Set([...(ps.needs || []), cap])], choose: { ...(ps.choose || {}), [cap]: id } } } };
    } else if (need.service.id !== id) f = switchService(f, need, id);
    said.push(`${capLabel(cap)}: ${catalogService(id)?.name || id}`);
  }
  return { flow: f, said };
}

/** The plan in words for the AI (names and prices only, never a key). */
export function describePlan(flow: Flow, have: HaveConns | null, now = Date.now()): string {
  const s = planSettings(flow);
  const needs = planNeeds(flow);
  if (!needs.length) return `No outside services found yet${s.goal ? '' : ' (no goal saved: pass goal)'}. Capabilities: ${CAPABILITIES.map((c) => c.id).join(', ')}.`;
  const runs = runsPerMonth(flow);
  const stale: string[] = [];
  const lines = needs.map((n) => {
    const st = have ? resolveStatus(n.service, n.connName, have) : null;
    const p = priceFor(n.service, n.cap, s);
    const old = priceStale(p, s, now);
    if (old) stale.push(`${n.service.id} (${n.cap}, ${old === 'old' ? `checked ${p.checked}` : 'no price'}${n.service.pricing ? `, ${n.service.pricing}` : ''})`);
    const src = priceSourceText(p);
    return `- ${n.cap}: ${n.service.name} [${n.service.id}]${st ? `, ${STATUS_WORDS[st.status]}${st.via ? ` (“${st.via}”)` : ''}` : ''}. Price: ${priceText(p).replace(/\.$/, '')}${src ? ` (${src})` : ''}. ${planLine(flow, n)}${n.alternatives.length ? ` Alternatives: ${n.alternatives.map((a) => a.id).join(', ')}.` : ''}`;
  });
  return [
    `Connections this pipeline needs (${runs ? `about ${runs} runs a month` : 'runs a month unknown'}):`,
    ...lines,
    stale.length ? `Prices to refresh (missing or over ${s.maxAgeDays || PRICE_MAX_AGE_DAYS} days old): ${stale.join('; ')}. Only if it helps the person decide: read that pricing page with your web search and pass prices [{service, capability, amount, unit, per, url}]. Never state a price you didn’t get from here or a page.` : '',
    'The Connections box at the top of the pipeline shows these with Connect buttons; point the person there. Never ask for a key in the chat.'
  ]
    .filter(Boolean)
    .join('\n');
}
