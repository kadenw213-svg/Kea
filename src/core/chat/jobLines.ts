// Background jobs in the chat (docs/contracts/stage10.md, sections 2 and 6): each job a chat started is one quiet line
// in that chat, kept up to date as the job goes (started, what it is doing this second, what it last reported, its
// question, paused and why, its result, why it failed). The line moves to the end of the chat when the job has
// something to say. The left side's "N running" lists the ones still going (core/shell/LeftSide.tsx).
//
// The jobs themselves run in the main process (electron/core/jobs); this only draws their events.
import { jobs, type Job, type JobEvent } from '../../lib/api/jobs';
import { useTabs, editorRegistry } from '../../store';
import { useAssistant, patchChat, type ChatItem } from './store';
import { uid } from '../../lib/util';

/** What a job's line needs of the job. */
export type JobLine = Pick<Job, 'id' | 'state' | 'waiting' | 'line' | 'result' | 'error'> & { activity?: string; question?: string; options?: string[]; why?: string; resumeAt?: number | null; /** A research run's job: the run ("research:<id>"), for the way to its note. */ ref?: string };

const lineOf = (j: Job): JobLine => ({
  id: j.id,
  state: j.state,
  waiting: j.waiting,
  line: j.line,
  ...(j.activity && j.state === 'running' ? { activity: j.activity } : {}),
  ...(j.result ? { result: j.result } : {}),
  ...(j.error ? { error: j.error } : {}),
  ...(j.question ? { question: j.question.text, options: j.question.options } : {}),
  ...(j.ref && /^research:/.test(j.ref) ? { ref: j.ref } : {}),
  ...(j.pause ? { why: j.pause.why, resumeAt: j.pause.resumeAt } : j.wait ? { why: j.wait.why, resumeAt: j.wait.until } : {})
});

/** The chat that holds a job's line: the one that already shows it (a document's chat keeps its lines), else the chat that started it. */
function chatOfJob(j: Job): string {
  const chats = useAssistant.getState().chats;
  for (const [id, c] of Object.entries(chats)) if (c.items.some((i) => i.kind === 'job' && i.job?.id === j.id)) return id;
  return j.chat && (editorRegistry.has(j.chat) || useTabs.getState().tabs.some((t) => t.id === j.chat)) ? j.chat : '';
}

/** Draw a job as its chat's line. `say`: it has something for the person (a question, its result), so the line goes to the end. */
export function drawJob(j: Job, say = false) {
  const chat = chatOfJob(j);
  if (!chat) return;
  seen.add(j.id);
  // (A chat that opened again under a new id, after Kea restarted: the job reports and asks there from now on.)
  if (j.chat && chat !== j.chat) void window.api.jobs?.adopt?.(j.id, chat);
  patchChat(chat, (c) => {
    const at = c.items.findIndex((i) => i.kind === 'job' && i.job?.id === j.id);
    const item: ChatItem = { id: at >= 0 ? c.items[at].id : uid(), kind: 'job', text: j.title, job: lineOf(j) };
    if (at < 0) return { items: [...c.items, item] };
    if (say && at !== c.items.length - 1) return { items: [...c.items.filter((_, i) => i !== at), item] };
    return { items: c.items.map((i, k) => (k === at ? item : i)) };
  });
}

const SAYS = new Set<JobEvent['type']>(['question', 'done', 'failed', 'paused']);
// The jobs whose lines this window has drawn or brought up to date.
const seen = new Set<string>();
let started = false;
/** Start drawing job events, and bring the lines already in the open chats up to date. Call once at app start. */
export function startJobLines() {
  if (started || !window.api.jobs) return;
  started = true;
  jobs.onEvent((ev) => {
    drawJob(ev.job, SAYS.has(ev.type));
  });
  void syncJobLines();
  // A chat brought back with job lines in it (a document opened again): they are brought up to date once.
  let timer: ReturnType<typeof setTimeout> | undefined;
  useAssistant.subscribe((s) => {
    let fresh = false;
    for (const c of Object.values(s.chats)) for (const i of c.items) if (i.kind === 'job' && i.job && !seen.has(i.job.id)) fresh = !!seen.add(i.job.id);
    if (!fresh || timer) return;
    timer = setTimeout(() => {
      timer = undefined;
      void syncJobLines();
    }, 300);
  });
}
/** The lines in the open chats, as the jobs stand now (after Kea starts, or a document's chat is brought back). */
export async function syncJobLines() {
  if (!window.api.jobs) return;
  const all = await jobs.list({ all: true }).catch(() => [] as Job[]);
  const shown = new Set<string>();
  for (const c of Object.values(useAssistant.getState().chats)) for (const i of c.items) if (i.kind === 'job' && i.job) shown.add(i.job.id);
  for (const j of all) if (shown.has(j.id) || j.state === 'running' || j.state === 'queued' || j.state === 'paused') drawJob(j);
}
/** Go to a job's line: its chat comes forward and the line is scrolled into view. */
export async function showJob(j: Job) {
  drawJob(j);
  const chat = chatOfJob(j);
  if (!chat) return;
  useTabs.getState().setActive(chat);
  setTimeout(() => document.querySelector(`[data-job="${j.id}"]`)?.scrollIntoView({ block: 'center', behavior: 'smooth' }), 80);
}
export const answerJob = (id: string, text: string) => jobs.answer(id, text).catch(() => false);
/** What a job has reported so far, oldest first (its conversation is the engine session of chat `job:<id>`). */
export const jobReports = (id: string) => jobs.status(id).then((s) => s.lines).catch(() => [] as string[]);
export const stopJob = (id: string) => jobs.stop(id).catch(() => '');
