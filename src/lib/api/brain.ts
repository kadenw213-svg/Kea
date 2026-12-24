// window.api.research, .brain, .briefing, .playbooks and .outbox: research that saves into the project, the project
// brain, the daily briefing's data, playbooks and the outbox (electron/core/brain, core/playbooks, core/tools/outbox;
// docs/contracts/stage11.md). `research.<op>()` … below are the typed calls; each throws the main process's words.

/** A research run: a background job (`job`) whose findings go to one note of the project. */
export interface ResearchRun {
  id: string;
  job: string;
  chat: string;
  project: string;
  projectName: string;
  topic: string;
  angles: string[];
  /** The note its findings are in ("research/video-hooks"): read it with vault.note(). */
  note: string;
  size: 'small' | 'medium' | 'large';
  /** After this many days the brain flags the note as maybe out of date. */
  keepDays: number;
  state: 'running' | 'paused' | 'done' | 'failed' | 'stopped';
  startedAt: number;
  endedAt: number | null;
  findings: number;
  sources: number;
  error?: string;
}

/** What one pass of the project brain did. `run`: the run log's id (runs.undo puts the notes back); '' when nothing changed. */
export interface BrainPass {
  project: string;
  name?: string;
  run: string;
  /** One line a change: "Merged “Hooks 2” into “Hooks”". */
  changes: string[];
  /** Whether the AI was asked in this pass. */
  asked: boolean;
  error?: string;
}
export interface BrainStatus {
  project: string;
  /** When the last pass ran (ms; 0: never). */
  at: number;
  /** The last pass that changed something. */
  last: { run: string; at: number; changes: string[] } | null;
  due?: boolean;
  /** How many exchanges of this project's chats wait for the next pass. */
  heard?: number;
}

export interface BriefingItem {
  id: string;
  pack: string;
  kind: string;
  title: string;
  start: string;
  date: string;
  allDay: boolean;
  end?: string;
  group?: string;
  open?: { place?: string; args?: unknown };
}
export interface BriefingRun {
  /** The run log's id: runs.get(run), runs.undo(run). */
  run: string;
  kind: 'job' | 'brain' | 'pipeline';
  title: string;
  state: string;
  startedAt: number;
  endedAt: number | null;
  /** Files changed. */
  changed: number;
  steps: number;
  cost: number;
  undone: boolean;
  job?: string;
  project?: string;
  result?: string;
  error?: string;
  feature?: string;
}
/** The daily briefing's data: what's due and what ran since `since`. */
export interface Briefing {
  day: string;
  since: number;
  due: { overdue: BriefingItem[]; today: BriefingItem[]; soon: BriefingItem[] };
  ran: BriefingRun[];
  waiting: {
    questions: { job: string; title: string; chat: string; question: string; options: string[] }[];
    paused: { job: string; title: string; chat: string; why: string; resumeAt: number | null }[];
    running: number;
    /** How many things wait in the outbox for a yes. */
    outbox: number;
  };
  research: { id: string; job: string; project: string; topic: string; state: string; note: string; findings: number }[];
  notes: {
    tidied: { project: string; run: string; at: number; changes: string[] }[];
    stale: { project: string; note: string; title: string; why: string }[];
  };
}

export interface Playbook {
  id: string;
  /** "<project>|<id>": what an outbox item names its playbook by. */
  key: string;
  project: string;
  projectName: string;
  title: string;
  channel: string;
  /** Who sees a reply: everyone (always approved first) or one person. */
  visible: 'everyone' | 'one';
  replyWhen: string;
  tone: string;
  never: string;
  handOver: string;
  examples: string;
  perHour: number;
  perDay: number;
  draftDays: number;
  on: boolean;
  /** draft: every reply waits for a yes until `draftUntil`. off: the kill switch. */
  state: 'draft' | 'live' | 'off';
  draftUntil: number;
  startedAt: number;
  counts: { hour: number; day: number };
  /** "notes/playbooks/instagram-comments.md" */
  path: string;
  updated: string;
}
export interface PlaybookInput {
  project?: string;
  name: string;
  channel?: string;
  replyWhen?: string;
  tone?: string;
  never?: string;
  handOver?: string;
  examples?: string;
  visible?: 'everyone' | 'one';
  perHour?: number;
  perDay?: number;
  draftDays?: number;
}

/** One thing that waits for (or had) the person's yes before it goes out. */
export interface OutboxItem {
  /** Its own: "o…". A post queue's: "social:<id>" (with `folder`). Another approval: "approval:<id>". */
  id: string;
  from: 'outbox' | 'social' | 'approval';
  kind: 'reply' | 'post' | 'email' | 'action' | string;
  title: string;
  /** Who or where it goes. */
  to: string;
  /** The words that go out. */
  text: string;
  status: 'waiting' | 'sending' | 'sent' | 'failed' | 'rejected' | 'approved' | 'removed';
  createdAt: number;
  /** The words can be changed before approving (outbox.edit). */
  canEdit: boolean;
  project?: string;
  playbook?: string;
  playbookTitle?: string;
  job?: string;
  why?: string;
  result?: string;
  folder?: string;
  media?: string[];
  when?: string;
  problem?: string;
  approvedBy?: 'pc' | 'phone';
  /** A queued post a pipeline made: the pipeline's name and the platform (for "post without asking"). */
  pipeline?: string;
  platform?: string;
}

type Answer<T> = Promise<{ ok: true; value: T } | { ok: false; error: string; notUser?: boolean }>;
type On<T> = (cb: (ev: T) => void) => () => void;
type InProject = { project?: string; chat?: string };
/** This module’s part of window.api. */
export interface BrainPart {
  research?: {
    list(a?: InProject): Answer<ResearchRun[]>;
    get(id: string): Answer<ResearchRun | null>;
    start(input: { topic: string; why?: string; angles?: string[]; size?: 'small' | 'medium' | 'large'; project?: string }, chat?: string): Answer<ResearchRun>;
    onEvent: On<{ type: 'research'; run: ResearchRun }>;
  };
  brain?: {
    status(a?: InProject): Answer<BrainStatus | BrainStatus[]>;
    tidy(a?: InProject): Answer<BrainPass>;
    onEvent: On<{ type: 'brain' } & BrainPass>;
  };
  briefing?: {
    get(q?: { since?: number; days?: number }): Answer<Briefing>;
    seen(): Answer<boolean>;
  };
  playbooks?: {
    list(a?: InProject): Answer<Playbook[]>;
    get(a: InProject & { name: string }): Answer<Playbook>;
    save(a: PlaybookInput): Answer<Playbook>;
    switch(a: InProject & { name?: string; all?: boolean; on: boolean }): Answer<{ stopped: number; playbooks: Playbook[] }>;
    onEvent: On<{ type: 'playbook'; playbook: Playbook }>;
  };
  outbox?: {
    list(q?: { status?: OutboxItem['status']; project?: string; playbook?: string }): Answer<OutboxItem[]>;
    /** Only from a real click on its button: anything else is refused (`notUser`). Not for "social:" items. */
    decide(id: string, d: { decision: 'approve' | 'reject'; reply?: string }): Answer<unknown>;
    edit(id: string, text: string): Answer<unknown>;
    retry(id: string): Answer<OutboxItem>;
    remove(id: string): Answer<boolean>;
    onEvent: On<{ type: 'outbox'; item: OutboxItem } | { type: 'changed' }>;
  };
}

async function take<T>(p: Answer<T>): Promise<T> {
  const r = await p;
  if (!r.ok) throw Object.assign(new Error(r.error), r.notUser ? { notUser: true } : {});
  return r.value;
}
export const research = {
  list: (a?: InProject) => take(window.api.research!.list(a)),
  get: (id: string) => take(window.api.research!.get(id)),
  start: (input: { topic: string; why?: string; angles?: string[]; size?: 'small' | 'medium' | 'large'; project?: string }, chat?: string) => take(window.api.research!.start(input, chat)),
  onEvent: (cb: (ev: { type: 'research'; run: ResearchRun }) => void) => window.api.research?.onEvent(cb) || (() => {})
};
export const brain = {
  status: (a: InProject) => take(window.api.brain!.status(a)) as Promise<BrainStatus>,
  all: () => take(window.api.brain!.status()) as Promise<BrainStatus[]>,
  tidy: (a?: InProject) => take(window.api.brain!.tidy(a)),
  onEvent: (cb: (ev: { type: 'brain' } & BrainPass) => void) => window.api.brain?.onEvent(cb) || (() => {})
};
export const briefing = {
  get: (q?: { since?: number; days?: number }) => take(window.api.briefing!.get(q)),
  seen: () => take(window.api.briefing!.seen())
};
export const playbooks = {
  list: (a?: InProject) => take(window.api.playbooks!.list(a)),
  get: (a: InProject & { name: string }) => take(window.api.playbooks!.get(a)),
  save: (a: PlaybookInput) => take(window.api.playbooks!.save(a)),
  switch: (a: InProject & { name?: string; all?: boolean; on: boolean }) => take(window.api.playbooks!.switch(a)),
  onEvent: (cb: (ev: { type: 'playbook'; playbook: Playbook }) => void) => window.api.playbooks?.onEvent(cb) || (() => {})
};
export const outbox = {
  list: (q?: { status?: OutboxItem['status']; project?: string; playbook?: string }) => take(window.api.outbox!.list(q)),
  /**
   * The person's yes or no, from their click on the item's own button. A queued post (`from: 'social'`) is decided on
   * the post queue's own channel, which checks the click itself.
   */
  decide: (item: Pick<OutboxItem, 'id' | 'folder'>, d: { decision: 'approve' | 'reject'; reply?: string }) =>
    item.id.startsWith('social:')
      ? take((d.decision === 'approve' ? window.api.social!.approve(item.folder || '', item.id.slice(7)) : window.api.social!.reject(item.folder || '', item.id.slice(7))) as Answer<unknown>)
      : take(window.api.outbox!.decide(item.id, d)),
  /** Change the words before approving. */
  edit: (item: Pick<OutboxItem, 'id' | 'folder'>, text: string) =>
    item.id.startsWith('social:') ? take(window.api.social!.editCaption(item.folder || '', item.id.slice(7), text) as Answer<unknown>) : take(window.api.outbox!.edit(item.id, text)),
  /** A failed (or rejected) one waits for a yes again; a queued post is tried again by the post queue. */
  retry: (item: string | Pick<OutboxItem, 'id' | 'folder'>) => {
    const it = typeof item === 'string' ? { id: item, folder: '' } : item;
    return it.id.startsWith('social:') ? take(window.api.social!.retry(it.folder || '', it.id.slice(7)) as Answer<unknown>) : take(window.api.outbox!.retry(it.id) as Answer<unknown>);
  },
  remove: (id: string) => take(window.api.outbox!.remove(id)),
  onEvent: (cb: (ev: { type: 'outbox'; item: OutboxItem } | { type: 'changed' }) => void) => window.api.outbox?.onEvent(cb) || (() => {})
};
