// Pipeline files to hand to someone (Kea 0.167, owner 2026-12-13: no templates, no marketplace, no sharing between
// accounts: "make them exportable and importable as files you can upload so people can share complicated ones").
// A .keapipeline file is JSON: the pipeline with its step instructions and custom blocks, plus its research reports
// (the knowledge it was built on). Left out: the pipeline's private memory and chat, its runs, pinned outputs, and
// everything tied to the person: connections, saved sign-ins, accounts, picked files and sheets. Those fields are
// emptied, and the person who imports it connects their own ("Connections this pipeline needs").
// Pure, tested in test/pipelines/exchange.test.mjs.
import type { Flow } from './types';
import { specOf } from './specs';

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
}

/** Config keys that always name something of the person's own, whatever the step. */
const PERSONAL_KEYS = new Set(['connection', 'credential', 'account', 'sheetId', 'formId', 'folderId', 'calendarId', 'docId', 'webhookSecret', 'secret', 'token', 'apiKey']);
/** Keys that are personal only when they hold an address ("to" is also a date or a file format; an expression stays). */
const ADDRESS_KEYS = new Set(['to', 'email', 'cc', 'bcc']);
const hasAddress = (v: unknown) => typeof v === 'string' && /[^\s@{]+@[^\s@}]+\.[a-z]{2,}/i.test(v.replace(/\{\{[^}]*\}\}/g, ''));
/** Field kinds that hold the person's own files or picked items. */
const PERSONAL_TYPES = new Set(['files', 'folder', 'file', 'picker']);

/** The flow with everything personal emptied; `connect` names what was emptied. */
export function stripPersonal(flow: Flow): { flow: Flow; connect: string[] } {
  const connect: string[] = [];
  const nodes = flow.nodes.map((n) => {
    const spec = specOf(n.type);
    const config: Record<string, any> = { ...(n.config || {}) };
    for (const key of Object.keys(config)) {
      const field = spec?.fields?.find((f: any) => f.key === key);
      const personal = PERSONAL_KEYS.has(key) || (field && PERSONAL_TYPES.has(field.type as string)) || (ADDRESS_KEYS.has(key) && hasAddress(config[key]));
      if (!personal) continue;
      const v = config[key];
      if (v == null || v === '' || (Array.isArray(v) && !v.length)) continue;
      config[key] = Array.isArray(v) ? [] : typeof v === 'number' ? 0 : '';
      connect.push(`${n.title || spec?.title || n.type} → ${field?.label || key}`);
    }
    return { ...n, config };
  });
  const settings: Record<string, any> = { ...(flow.settings || {}) };
  if (settings.failAlert) {
    const { email, chat, ...rest } = settings.failAlert;
    settings.failAlert = rest;
  }
  for (const k of ['triggers', 'published', 'publishedSha', 'approvedSha', 'webhook', 'runner']) delete settings[k];
  const { lastRun, pins, ...rest } = flow as Flow & { lastRun?: unknown; pins?: unknown };
  return { flow: { ...rest, nodes, settings } as Flow, connect };
}

/** The .keapipeline text for a pipeline and its research reports. */
export function packPipeline(flow: Flow, research: ResearchFile[] = [], now = new Date()): string {
  const { flow: clean, connect } = stripPersonal(flow);
  const pkg: PipelinePackage = { kea: 'pipeline', v: 1, name: String(flow.name || 'Pipeline'), exported: now.toISOString(), flow: clean, research: research.map((r) => ({ slug: safeSlug(r.slug), report: String(r.report || ''), digest: String(r.digest || '') })), connect };
  return JSON.stringify(pkg, null, 1);
}

const safeSlug = (s: string) => String(s || 'report').toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'report';

/** Reads a .keapipeline file (or a bare .keaflow's JSON). Throws a plain sentence when it isn't one. */
export function unpackPipeline(text: string): PipelinePackage {
  let j: any;
  try {
    j = JSON.parse(text);
  } catch {
    throw new Error('That file isn’t a Kea pipeline.');
  }
  if (j && j.kea === 'pipeline') {
    if (j.v !== 1) throw new Error('That pipeline file is from a newer Kea. Update Kea, then import it again.');
    if (!j.flow || !Array.isArray(j.flow.nodes)) throw new Error('That pipeline file is damaged: it has no steps.');
    const research = Array.isArray(j.research) ? j.research.filter((r: any) => r && typeof r.report === 'string').map((r: any) => ({ slug: safeSlug(r.slug), report: r.report, digest: String(r.digest || '') })) : [];
    // (Stripped again: a file made by hand or by an older Kea may still carry someone's connections.)
    const { flow, connect } = stripPersonal(j.flow);
    return { kea: 'pipeline', v: 1, name: String(j.name || j.flow.name || 'Imported pipeline'), exported: String(j.exported || ''), flow, research, connect: [...new Set([...(Array.isArray(j.connect) ? j.connect.map(String) : []), ...connect])] };
  }
  if (j && j.v === 1 && Array.isArray(j.nodes)) {
    const { flow, connect } = stripPersonal(j);
    return { kea: 'pipeline', v: 1, name: String(j.name || 'Imported pipeline'), exported: '', flow, research: [], connect };
  }
  throw new Error('That file isn’t a Kea pipeline.');
}
