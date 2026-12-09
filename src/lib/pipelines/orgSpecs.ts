// Pipelines for organizations (Kea 0.138, P5 org part): the steps and rules that make a pipeline belong to an
// organization. Pure: no app imports, so the tests load it directly.
//
// - A pipeline saved in one of an organization's shared folders belongs to that organization. Its Webhook, Kea form
//   and "Organization event" triggers are kept by the organization's server (KeaC for hosted organizations, the
//   organization's own KeaS otherwise) and run on the organization's runner PCs: one main and one backup that takes over
//   when the main has been quiet (10 minutes by default). electron/orgPipelines.cjs is the runner.
// - Credential safety: a pipeline that uses a saved connection (usesConnections) runs only a version someone with
//   pipelines.runner approved; the runner PC checks its copy against the approved version before every run.
// - "Notify a person or role" (org-notify): a Kea notification, and if asked a to-do, for a member or everyone with a role.
// - A Checkpoint in "Approve or reject" mode can be assigned to a member or role, with a deadline and what happens when
//   it's missed (nodes/orgAssign.ts). They decide in their own Kea (Alerts and the to-do box).
// The server side is the KeaS org engine (org/pipelines.mjs), vendored into KeaC.
import { registerSpec, specOf } from './specs';
import { AUTO_TRIGGERS } from './triggerSpecs';
import type { FieldSpec, Flow, NodeSpec } from './types';
import type { ApproveAnswer, ApproveRow } from './approval';

/** An organization trigger's id ("o" and 26 letters); a person's own webhook ids have no "o". */
export const ORG_HOOK = /^o[a-z2-7]{26}$/;
export const isOrgHook = (id: any) => ORG_HOOK.test(String(id || ''));

// ---------- What a pipeline uses (the same rule as the server's org/pipelines.mjs analyzeFlow) ----------
/** Step types that use something saved on the runner PC: its Google or Gmail sign-in, a provider key. */
export const CREDENTIAL_TYPES = new Set(['email', 'gen-voice', 'gen-music', 'gen-sfx', 'gen-image', 'gen-video', 'gen-avatar', 'gen-lipsync', 'gen-upscale', 'gen-interpolate', 'gen-cutout', 'gen-foley', 'gen-vedit', 'gen-perform', 'gen-transcribe', 'gen-clone', 'ideas-youtube', 'gsheet', 'gform', 'gsheet-add', 'gsheet-read', 'gsheet-update', 'chat-slack', 'chat-discord', 'chat-teams', 'hookout']);
/** The saved connections a pipeline uses (names), sorted. Empty: it can run on the runner PC without approval. */
export function usesConnections(flow: Pick<Flow, 'nodes'> | null | undefined): string[] {
  const out = new Set<string>();
  for (const n of flow?.nodes || []) {
    const c: Record<string, any> = n?.config && typeof n.config === 'object' ? n.config : {};
    for (const k of ['connection', 'credential']) if (typeof c[k] === 'string' && c[k].trim()) out.add(c[k].trim().slice(0, 80));
    if (CREDENTIAL_TYPES.has(n.type)) out.add(typeof c.connection === 'string' && c.connection.trim() ? c.connection.trim().slice(0, 80) : `${String(n.title || n.type).slice(0, 120)} (this PC’s sign-in)`);
  }
  return [...out].sort();
}

// ---------- People and roles ----------
export interface Target {
  kind: 'person' | 'role';
  id: string;
}
/** "person:<id>" or "role:<id>" (how a step keeps who), or null. */
export function parseTarget(v: any): Target | null {
  const m = /^(person|role):(.{1,80})$/.exec(String(v || ''));
  return m ? { kind: m[1] as Target['kind'], id: m[2] } : null;
}
export const targetValue = (t: Target) => `${t.kind}:${t.id}`;

// ---------- Notify ----------
/** Plain text for a notice: no control characters or tags, capped (the server does the same). */
export const plainText = (v: any, max: number) =>
  String(v ?? '')
    .replace(/\r\n?/g, '\n')
    .replace(/[\x00-\x08\x0b-\x1f\x7f]/g, '')
    .replace(/<[^>]{0,200}>/g, '')
    .trim()
    .slice(0, max);
/** The body of POST /v1/orgs/:id/pipelines/notify for one item. */
export function notifyBody(c: Record<string, any>, pipeline: string, now = Date.now()) {
  const to = parseTarget(c.to);
  if (!to) throw new Error('Choose who to notify (a person or a role) in the step’s settings.');
  const title = plainText(c.title, 120);
  if (!title) throw new Error('Give the notice a title.');
  const days = Number(c.todoDays);
  return {
    to,
    title,
    message: plainText(c.message, 2000),
    pipeline: plainText(pipeline, 120),
    ...(c.todo ? { todo: { dueAt: Number.isFinite(days) && days > 0 ? now + Math.round(days * 86400_000) : null } } : {})
  };
}

// ---------- Assigned checkpoints ----------
/** The body of POST /v1/orgs/:id/pipelines/asks. */
export function askBody(c: Record<string, any>, a: { step: string; what: string; rows: ApproveRow[]; each: boolean; message: string; pipeline: string }) {
  const to = parseTarget(c.assignTo);
  if (!to) throw new Error('Choose who approves this (a person or a role) in the Checkpoint’s settings.');
  const fallback = ['remind', 'reassign', 'reject'].includes(c.fallback) ? c.fallback : 'remind';
  const fallbackTo = fallback === 'reassign' ? parseTarget(c.fallbackTo) : null;
  if (fallback === 'reassign' && !fallbackTo) throw new Error('Choose who it goes to when the deadline is missed.');
  const hours = Number(c.deadlineHours);
  return {
    pipeline: plainText(a.pipeline, 120),
    step: plainText(a.step, 120),
    message: plainText(a.message || a.what, 2000),
    rows: a.rows.map((r) => ({ ...r, files: r.files?.map((p) => p.split(/[\\/]/).pop() || p) })),
    each: a.each,
    to,
    ...(Number.isFinite(hours) && hours > 0 ? { deadlineHours: Math.min(24 * 60, Math.max(0.05, hours)) } : {}),
    fallback,
    ...(fallbackTo ? { fallbackTo } : {})
  };
}
/** The server's decision as the approval card's answer (a missed deadline with "reject": everything rejected). */
export function answerOf(ask: { status: string; decision: any }): ApproveAnswer | null {
  if (ask.status === 'waiting') return null;
  const d = ask.decision || {};
  if (ask.status !== 'decided' || d.all === 'reject') return { decisions: {} };
  return { decisions: d.decisions || {}, edits: d.edits || {} };
}
/** What the run log says while it waits. */
export function waitingWords(ask: { to?: { name?: string }; deadlineAt?: number | null }, now = Date.now()) {
  const who = ask.to?.name || 'them';
  if (!ask.deadlineAt) return `Waiting for ${who} to approve, in their Kea.`;
  const m = Math.max(0, Math.round((ask.deadlineAt - now) / 60_000));
  return `Waiting for ${who} to approve, in their Kea (deadline in ${m < 120 ? `${m} min` : `${Math.round(m / 60)} h`}).`;
}

// ---------- The steps ----------
export const ORG_EVENT_WORDS: Record<string, string> = {
  'member.joined': 'Someone joined',
  'member.left': 'Someone left or was removed',
  'role.changed': 'Someone’s roles changed',
  'file.added': 'A document was added to a shared folder',
  'schedule.published': 'A schedule was published',
  'swap.offered': 'A shift was offered for swapping',
  'timeoff.requested': 'Someone asked for time off',
  'form.created': 'An availability form was made',
  'cert.added': 'A certification was added',
  'class.assigned': 'A class was assigned'
};
const OUT = [{ id: 'out', label: 'Out' }];
const IN = [{ id: 'in', label: 'In' }];
const ORG: FieldSpec = { key: 'orgId', type: 'picker', picker: 'workorg', label: 'Organization', default: '', help: 'Empty: the only organization you’re in.' };

const ORG_EVENT: NodeSpec = {
  type: 'org-event',
  title: 'Organization event',
  what: 'Starts the pipeline when something happens in your organization: someone joins, roles change, a document is added to a shared folder, a schedule is published, someone asks for time off. Never payroll. The organization’s server keeps the events while its PCs are off; the organization’s runner PC runs them. The pipeline must be saved in one of the organization’s shared folders.',
  icon: 'Building2',
  category: 'trigger',
  inputs: [],
  outputs: OUT,
  fields: [
    ORG,
    {
      key: 'events',
      type: 'select',
      label: 'When',
      default: 'member.joined',
      options: Object.entries(ORG_EVENT_WORDS).map(([value, label]) => ({ value, label })),
      help: 'The item has event, what, org, at and the event’s details (for example name and role).'
    },
    { key: 'hookId', type: 'picker', picker: 'org-event', label: 'Connection to the organization', default: '', help: 'Made once, by someone who may change the organization’s pipelines.' },
    {
      key: 'missed',
      type: 'select',
      label: 'Events while every runner PC was off',
      default: 'each',
      advanced: true,
      options: [
        { value: 'each', label: 'Run each one' },
        { value: 'once', label: 'Run once for all of them' },
        { value: 'skip', label: 'Skip them' }
      ]
    }
  ],
  summary: (c) => (c.hookId ? `When: ${(ORG_EVENT_WORDS[c.events] || 'an organization event').toLowerCase()}` : 'Not connected yet')
};

const ORG_NOTIFY: NodeSpec = {
  type: 'org-notify',
  title: 'Notify a person or role',
  what: 'Sends a Kea notification to someone in your organization, or to everyone with a role, and can add a to-do for them. Plain text. It shows in their Kea (Alerts and the to-do box) and on their phone. Needs the “let pipelines send notices” ability (managers and up).',
  icon: 'BellRing',
  category: 'output',
  inputs: IN,
  outputs: OUT,
  fields: [
    ORG,
    { key: 'to', type: 'picker', picker: 'orgtarget', label: 'Who', default: '', required: true, help: 'A person, or everyone with a role.' },
    { key: 'title', type: 'text', label: 'Title', default: '', required: true, expressions: true, placeholder: 'e.g. New sign-up: {{ $json.Name }}' },
    { key: 'message', type: 'longtext', label: 'Message', default: '', expressions: true, placeholder: 'e.g. {{ $json.Name }} signed up for {{ $json.Class }}.' },
    { key: 'todo', type: 'toggle', label: 'Add a to-do for them', default: false, help: 'It stays in their to-do box until they tick it off.' },
    { key: 'todoDays', type: 'number', label: 'To-do due in (days)', default: 0, min: 0, max: 365, showIf: { key: 'todo', equals: true }, help: '0: no due date.' },
    { key: 'each', type: 'toggle', label: 'Once for each item that comes in', default: false, advanced: true, help: 'Off: one notice for the whole run. At most 30 notices an hour per organization, 10 per person.' }
  ],
  each: { key: 'each', iterate: true },
  cost: 'outside',
  summary: (c) => (c.title ? `Notifies ${c.toName || 'someone'}: ${String(c.title).slice(0, 40)}` : 'Notifies someone in your organization')
};

for (const s of [ORG_EVENT, ORG_NOTIFY]) registerSpec(s);
AUTO_TRIGGERS.add('org-event');
/** Trigger types run on the organization's runner PCs (with Webhook and Kea form in an organization's folder). */
export const ORG_TRIGGERS = new Set(['org-event']);

// The Checkpoint's "who approves" settings (Approve or reject mode).
export const ASSIGN_FIELDS: FieldSpec[] = [
  {
    key: 'assign',
    type: 'select',
    label: 'Who approves',
    default: 'me',
    showIf: { key: 'mode', equals: 'approve' },
    options: [
      { value: 'me', label: 'Me (whoever runs the pipeline)' },
      { value: 'org', label: 'Someone in my organization' }
    ],
    help: 'Someone in my organization: a person or everyone with a role. It shows in their Kea (Alerts and the to-do box) and the run goes on when they decide.'
  },
  { ...ORG, key: 'assignOrg', showIf: { key: 'assign', equals: 'org' } },
  { key: 'assignTo', type: 'picker', picker: 'orgtarget', label: 'Person or role', default: '', showIf: { key: 'assign', equals: 'org' } },
  { key: 'deadlineHours', type: 'number', label: 'Deadline (hours)', default: 24, min: 0, max: 1440, showIf: { key: 'assign', equals: 'org' }, help: '0: no deadline.' },
  {
    key: 'fallback',
    type: 'select',
    label: 'If the deadline is missed',
    default: 'remind',
    showIf: { key: 'assign', equals: 'org' },
    options: [
      { value: 'remind', label: 'Remind them (up to 3 times), keep waiting' },
      { value: 'reassign', label: 'Pass it to someone else' },
      { value: 'reject', label: 'Reject (take the Rejected path)' }
    ]
  },
  { key: 'fallbackTo', type: 'picker', picker: 'orgtarget', label: 'Pass it to', default: '', showIf: { key: 'fallback', equals: 'reassign' } }
];
const cp = specOf('checkpoint');
if (cp && !cp.fields.some((f) => f.key === 'assign')) registerSpec({ ...cp, fields: [...cp.fields, ...ASSIGN_FIELDS] });
