// Pipeline files to hand to someone (Kea 0.167, owner 2026-12-13: no templates, no marketplace, no sharing between
// accounts: "make them exportable and importable as files you can upload so people can share complicated ones").
// A .keapipeline file is JSON: the pipeline with its step instructions and custom blocks, plus its research reports
// (the knowledge it was built on). Left out: the pipeline's private memory and chat, its runs, pinned outputs, and
// everything tied to the person: connections, saved sign-ins, accounts, picked files and sheets. Those fields are
// emptied, and the person who imports it connects their own ("Connections this pipeline needs").
// Pure, tested in packs/pipelines/test/planner.test.mjs.
import type { Flow } from './types';
import { specOf } from './specs';
import { SECRET_SHAPE } from './memory';

export const PACKAGE_EXT = 'keapipeline';
export interface ResearchFile {
  /** The report's folder name in <pipeline>.kearesearch\ */
  slug: string;
  report: string;
  digest: string;
}
export interface PipelinePackage {
  kea: 'pipeline';
  v: 1;
  name: string;
  exported: string;
  flow: Flow;
  research: ResearchFile[];
  /** Fields emptied on export, "<step title> → <field label>", so the importer is told what to set up. */
  connect: string[];
  /**
   * Kea 0.167.2 (the owner: bundle them): the pipelines it runs ("Run a pipeline", custom blocks) and the skill files
   * its steps follow, each once; a step points at one as "kea-part:<key>", put back as a real path on import.
   */
  parts?: PartFile[];
}
export interface PartFile {
  /** p1, p2… (a pipeline) or s1, s2… (a skill file). */
  key: string;
  kind: 'pipeline' | 'skill';
  /** Its file name ("Write the hook.keaflow", "daily-trend-scout/SKILL.md"). */
  name: string;
  /** A pipeline: its flow as JSON, stripped and linked like the main one. A skill: its text. */
  text: string;
}
export const PART_PREFIX = 'kea-part:';

/** The files a pipeline's steps point at, to bundle: "Run a pipeline" steps and skill steps (pure). */
export function refsOf(flow: Pick<Flow, 'nodes'>): { nodeId: string; kind: 'pipeline' | 'skill'; ref: string }[] {
  return (flow.nodes || [])
    .filter((n) => (n.type === 'subflow' || n.type === 'skill') && String(n.config?.file || '').trim() && !String(n.config.file).startsWith(PART_PREFIX))
    .map((n) => ({ nodeId: n.id, kind: n.type === 'subflow' ? ('pipeline' as const) : ('skill' as const), ref: String(n.config.file).trim() }));
}

/** Config keys that always name something of the person's own, whatever the step. */
const PERSONAL_KEYS = new Set(['connection', 'credential', 'account', 'sheetId', 'formId', 'folderId', 'calendarId', 'docId', 'webhookSecret', 'secret', 'token', 'apiKey', 'calendar', 'database', 'base', 'table', 'driveFolder', 'username', 'profile']);
/** Any key naming a saved connection (falConnection, rwConnection…): audit 2026-12-13. */
const isConnKey = (k: string) => /connection$|credential$|account$/i.test(k);
/** Header, query and URL parameter names that carry a secret. */
const SECRET_NAME = /auth|api[-_]?key|key$|token|secret|password|passwd|cookie|session|signature/i;
/** Keys that are personal only when they hold an address ("to" is also a date or a file format; an expression stays). */
const ADDRESS_KEYS = new Set(['to', 'email', 'cc', 'bcc', 'from', 'replyTo']);
const hasAddress = (v: unknown) => typeof v === 'string' && /[^\s@{]+@[^\s@}]+\.[a-z]{2,}/i.test(v.replace(/\{\{[^}]*\}\}/g, ''));
/** Field kinds that hold the person's own files or picked items. */
const PERSONAL_TYPES = new Set(['files', 'folder', 'file', 'picker']);

/** The flow with everything personal emptied; `connect` names what was emptied. */
export function stripPersonal(flow: Flow, links: Record<string, string> = {}): { flow: Flow; connect: string[] } {
  const connect: string[] = [];
  const nodes = flow.nodes.map((n) => {
    const spec = specOf(n.type);
    const config: Record<string, any> = { ...(n.config || {}) };
    const label = n.title || spec?.title || n.type;
    // (A bundled file: the step points at its part, and nothing needs setting up.)
    if (links[n.id]) config.file = PART_PREFIX + links[n.id];
    for (const key of Object.keys(config)) {
      if (key === 'file' && String(config.file || '').startsWith(PART_PREFIX)) continue;
      const field = spec?.fields?.find((f: any) => f.key === key);
      const v0 = config[key];
      // Header and query rows: only the values whose names carry a secret are emptied; the rest of the step stays.
      if (Array.isArray(v0) && v0.some((r) => r && typeof r === 'object' && ('value' in r || 'v' in r))) {
        let hit = false;
        config[key] = v0.map((r) => {
          const nm = String(r?.name ?? r?.key ?? r?.k ?? '');
          if (r && typeof r === 'object' && SECRET_NAME.test(nm) && (r.value || r.v)) {
            hit = true;
            return { ...r, ...('value' in r ? { value: '' } : { v: '' }) };
          }
          return r;
        });
        if (hit) connect.push(`${label} → ${field?.label || key} (the secret values)`);
        continue;
      }
      // An address with a key in it (?api_key=…), and an MCP server's address (often a secret link): emptied.
      if (typeof v0 === 'string' && /^https?:\/\//i.test(v0.trim())) {
        if (n.type === 'mcp' || /mcp/i.test(key)) {
          config[key] = '';
          connect.push(`${label} → ${field?.label || key}`);
          continue;
        }
        try {
          const u = new URL(v0.trim());
          let hit = false;
          for (const name of [...u.searchParams.keys()])
            if (SECRET_NAME.test(name)) {
              u.searchParams.set(name, '');
              hit = true;
            }
          if (hit) {
            config[key] = u.toString();
            connect.push(`${label} → ${field?.label || key} (its key)`);
            continue;
          }
        } catch {}
      }
      const personal = PERSONAL_KEYS.has(key) || isConnKey(key) || (field && PERSONAL_TYPES.has(field.type as string)) || (ADDRESS_KEYS.has(key) && hasAddress(config[key]));
      if (!personal) continue;
      const v = config[key];
      if (v == null || v === '' || (Array.isArray(v) && !v.length)) continue;
      config[key] = Array.isArray(v) ? [] : typeof v === 'number' ? 0 : '';
      connect.push(`${label} → ${field?.label || key}`);
    }
    // Code, notes and instructions are kept as written; one that seems to hold a key or an address is pointed out.
    const text = Object.values(config).filter((v) => typeof v === 'string').join('\n');
    if (SECRET_SHAPE.test(text) || hasAddress(text)) connect.push(`Check ${label}: its text seems to hold a key or an email address`);
    // A step that runs another pipeline or a skill file: that file doesn't come along.
    if ((n.type === 'subflow' || n.type === 'skill') && !String(config.file || '').startsWith(PART_PREFIX)) connect.push(`${label} → the pipeline or skill file it uses (it wasn’t found when this was exported)`);
    return { ...n, config };
  });
  const settings: Record<string, any> = { ...(flow.settings || {}) };
  if (settings.failAlert) {
    const { email, chat, ...rest } = settings.failAlert;
    settings.failAlert = rest;
  }
  for (const k of ['triggers', 'published', 'publishedSha', 'approvedSha', 'webhook', 'runner', 'folder']) delete settings[k];
  const notes = (flow as any).notes;
  if (Array.isArray(notes) && notes.some((x: any) => SECRET_SHAPE.test(String(x?.text || '')) || hasAddress(String(x?.text || '')))) connect.push('Check the sticky notes: one seems to hold a key or an email address');
  const { lastRun, pins, ...rest } = flow as Flow & { lastRun?: unknown; pins?: unknown };
  return { flow: { ...rest, nodes, settings } as Flow, connect };
}

/** The .keapipeline text for a pipeline and its research reports. */
export function packPipeline(flow: Flow, research: ResearchFile[] = [], now = new Date(), bundle: { links?: Record<string, string>; parts?: { key: string; kind: 'pipeline' | 'skill'; name: string; flow?: Flow; links?: Record<string, string>; text?: string }[] } = {}): string {
  const { flow: clean, connect } = stripPersonal(flow, bundle.links || {});
  // (Each bundled pipeline is stripped and linked like the main one; what it still needs is listed too.)
  const parts: PartFile[] = (bundle.parts || []).map((p) => {
    if (p.kind === 'skill') return { key: p.key, kind: 'skill', name: p.name, text: String(p.text || '') };
    const s = stripPersonal(p.flow as Flow, p.links || {});
    for (const c of s.connect) if (!connect.includes(`${p.name.replace(/\.keaflow$/i, '')}: ${c}`)) connect.push(`${p.name.replace(/\.keaflow$/i, '')}: ${c}`);
    return { key: p.key, kind: 'pipeline', name: p.name, text: JSON.stringify(s.flow) };
  });
  const pkg: PipelinePackage = { kea: 'pipeline', v: 1, name: String(flow.name || 'Pipeline'), exported: now.toISOString(), flow: clean, research: research.map((r) => ({ slug: safeSlug(r.slug), report: String(r.report || ''), digest: String(r.digest || '') })), connect, ...(parts.length ? { parts } : {}) };
  return JSON.stringify(pkg, null, 1);
}

const safeSlug = (s: string) => String(s || 'report').toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'report';

/** Reads a .keapipeline file (or a bare .keaflow's JSON). Throws a plain sentence when it isn't one. */
export function unpackPipeline(text: string): PipelinePackage {
  let j: any;
  if (String(text || '').length > 20e6) throw new Error('That pipeline file is too big (over 20 MB).');
  try {
    j = JSON.parse(text);
  } catch {
    throw new Error('That file isn’t a Kea pipeline.');
  }
  if (j && j.kea === 'pipeline') {
    if (j.v !== 1) throw new Error('That pipeline file is from a newer Kea. Update Kea, then import it again.');
    if (!j.flow || !Array.isArray(j.flow.nodes)) throw new Error('That pipeline file is damaged: it has no steps.');
    const research = Array.isArray(j.research) ? j.research.filter((r: any) => r && typeof r.report === 'string').slice(0, 50).map((r: any) => ({ slug: safeSlug(r.slug), report: r.report, digest: String(r.digest || '') })) : [];
    // (Stripped again: a file made by hand or by an older Kea may still carry someone's connections.)
    const { flow, connect } = stripPersonal(safeDefaults(j.flow));
    const parts = partsOf(j.parts);
    return { ...(parts.length ? { parts } : {}), kea: 'pipeline', v: 1, name: String(j.name || j.flow.name || 'Imported pipeline'), exported: String(j.exported || ''), flow, research, connect: [...new Set([...(Array.isArray(j.connect) ? j.connect.map(String) : []), ...connect])] };
  }
  if (j && j.v === 1 && Array.isArray(j.nodes)) {
    const { flow, connect } = stripPersonal(safeDefaults(j));
    return { kea: 'pipeline', v: 1, name: String(j.name || 'Imported pipeline'), exported: '', flow, research: [], connect };
  }
  throw new Error('That file isn’t a Kea pipeline.');
}

/**
 * Someone else's file: its safety switches go back to Kea's defaults (audit 2026-12-13): no reaching this PC's own
 * network, steps that ask first ask again, drafts stay drafts. The person turns them off again if they want.
 */
function safeDefaults(flow: any): any {
  const nodes = (flow.nodes || []).map((n: any) => {
    const spec = specOf(n.type);
    const config = { ...(n.config || {}) };
    for (const k of ['allowLocal', 'askFirst', 'draft']) {
      if (!(k in config)) continue;
      const def = spec?.fields?.find((f: any) => f.key === k)?.default;
      if (k === 'allowLocal') config[k] = false;
      else if (def !== undefined) config[k] = def;
      else delete config[k];
    }
    return { ...n, config };
  });
  return { ...flow, nodes };
}

/** The bundled files of someone else's package, checked: a known key and kind, a plain name, a size cap, at most 30. */
function partsOf(raw: unknown): PartFile[] {
  if (!Array.isArray(raw)) return [];
  const out: PartFile[] = [];
  for (const p of raw.slice(0, 30)) {
    if (!p || typeof p !== 'object') continue;
    const key = String((p as any).key || '');
    const kind = (p as any).kind;
    const text = String((p as any).text || '');
    if (!/^[ps]\d{1,3}$/.test(key) || (kind !== 'pipeline' && kind !== 'skill') || text.length > 5e6) continue;
    const name = String((p as any).name || '').replace(/\\/g, '/').split('/').filter((x) => x && x !== '.' && x !== '..').map((x) => x.replace(/[<>:"|?*\x00-\x1f]/g, ' ').trim()).filter(Boolean).slice(-2).join('/') || (kind === 'skill' ? 'SKILL.md' : 'Pipeline.keaflow');
    if (kind === 'pipeline') {
      // (Stripped and made safe again, as the main pipeline is.)
      try {
        const f = JSON.parse(text);
        if (!f || !Array.isArray(f.nodes)) continue;
        out.push({ key, kind, name: /\.keaflow$/i.test(name) ? name.split('/').pop()! : `${name.split('/').pop()}.keaflow`, text: JSON.stringify(stripPersonal(safeDefaults(f)).flow) });
      } catch {
        continue;
      }
    } else out.push({ key, kind, name: /\.md$/i.test(name) ? name : `${name}/SKILL.md`, text });
  }
  return out;
}
