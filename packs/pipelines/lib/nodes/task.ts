// Pipelines: "Do a task: record" and "Tell me" (Kea P9).
// - Record (a checkpoint with a teleprompter): the run waits, shows the script large and scrolling, and can record the
//   webcam and microphone straight into a file (getUserMedia + MediaRecorder, asking permission the normal way:
//   TaskAsk in packs/pipelines/ui/flow/Teleprompter.tsx). The recordings (or files the person attaches) are the step's output.
// - Tell me: a notification on this PC (and in Kea's Alerts), for the end of a pipeline or a step worth knowing about.
// Pure: what "tell me" does in the app is handed in (setNotifier, nodes/studio.ts), so tests use a fake.
import { registerSpec } from '../specs';
import { registerRun } from '../engine';
import type { Item } from '../types';
import { askApproval } from '../approval';

const IN = [{ id: 'in', label: 'In' }];
const OUT = [{ id: 'out', label: 'Out' }];
const clip = (s: any, n = 60) => {
  const t = String(s || '').replace(/\s+/g, ' ').trim();
  return t.length > n ? `${t.slice(0, n)}…` : t;
};
const fileName = (p: string) => String(p).split(/[\\/]/).pop() || p;

registerSpec({
  type: 'record',
  title: 'Do a task: record',
  what: 'The pipeline stops and shows you a script in a teleprompter (large, scrolling). Record yourself with the webcam and microphone straight into a file, or attach recordings you made another way. Each recording is one item for the next steps.',
  icon: 'Video',
  category: 'human',
  inputs: IN,
  outputs: OUT,
  fields: [
    { key: 'script', type: 'longtext', label: 'Script', default: '{{ $text }}', expressions: true, help: 'What the teleprompter shows. By default the text coming in (for example the script you picked).' },
    { key: 'message', type: 'longtext', label: 'What you should do', default: 'Read the script and record it.', expressions: true },
    { key: 'camera', type: 'toggle', label: 'Record with the webcam', default: true },
    { key: 'mic', type: 'toggle', label: 'Record the microphone', default: true },
    { key: 'speed', type: 'number', label: 'Scroll speed (words a minute)', default: 140, min: 40, max: 400, advanced: true },
    { key: 'name', type: 'text', label: 'Name for recordings', default: '', advanced: true, expressions: true, placeholder: 'Default: the step’s name' },
    { key: 'check', type: 'toggle', label: 'Let me approve the take, or record again', default: false, help: 'After you press Done, Kea shows your takes: keep the ones you like, or reject them all to open the teleprompter again.' },
    { key: 'front', type: 'toggle', label: 'Bring the pipeline to the front when it’s time to record', default: true, advanced: true, help: 'The teleprompter opens straight away. Off: it waits in the pipeline’s run log (and Kea’s waiting list) until you open it.' },
    { key: 'tries', type: 'number', label: 'At most this many recording rounds', default: 5, min: 1, max: 20, advanced: true, showIf: { key: 'check', equals: true } },
    { key: 'needFiles', type: 'toggle', label: 'A recording is required', default: true, advanced: true }
  ],
  summary: (c) => `${c.camera !== false ? 'Camera' : c.mic !== false ? 'Microphone' : 'Teleprompter'} · ${clip(c.script === '{{ $text }}' ? 'the script coming in' : c.script) || 'no script yet'}`
});

/** Kea 0.143: bring the waiting run's pipeline to the front so its teleprompter opens at once (set by nodes/studio.ts). */
let focusRun: ((tabId: string, why: string) => void) | null = null;
export function setFocusRun(fn: ((tabId: string, why: string) => void) | null) {
  focusRun = fn;
}

registerRun('record', async (ctx) => {
  const c = ctx.config;
  const script = String(c.script ?? '').trim() || ctx.items.map((i) => i.text || '').filter((t) => t.trim()).join('\n\n');
  const rounds = c.check ? Math.max(1, Math.min(20, Number(c.tries) || 5)) : 1;
  for (let round = 1; ; round++) {
    if (c.front !== false && !ctx.dry) focusRun?.(ctx.tabId, `${ctx.node.title}: time to record`);
    const a = await ctx.ask({
      message: round > 1 ? `Record again (round ${round} of ${rounds}). ${String(c.message || '').trim()}`.trim() : String(c.message || '').trim() || 'Read the script and record it.',
      attach: true,
      needFiles: c.needFiles !== false,
      teleprompter: { script, camera: c.camera !== false, mic: c.mic !== false, speed: Math.max(40, Math.min(400, Number(c.speed) || 140)), folder: ctx.folder, name: String(c.name || '').trim() || ctx.node.title }
    });
    let keep = a.files;
    // (Kea 0.143, "approve the take": keep some, or reject them all to record again.)
    if (c.check && a.files.length && !ctx.dry) {
      const decided = await askApproval(ctx.ask, {
        step: ctx.node.title,
        what: a.files.length === 1 ? 'your take' : `${a.files.length} takes`,
        kind: 'items',
        each: a.files.length > 1,
        message: `${ctx.node.title}: keep ${a.files.length === 1 ? 'this take' : 'the takes you like'}? Reject ${a.files.length === 1 ? 'it' : 'them all'} to record again.`,
        rows: a.files.map((p, i) => ({ key: String(i + 1), title: `Take ${i + 1}: ${fileName(p)}`, fields: [{ key: 'file', label: 'Recording', value: fileName(p) }], files: [p] }))
      });
      keep = decided.filter((d) => d.approved).map((d) => a.files[Number(d.row.key) - 1]).filter(Boolean);
      if (!keep.length) {
        if (round >= rounds) throw new Error(`No take was approved after ${rounds} rounds. Run the step again to record more.`);
        ctx.step(`Round ${round}: no take kept, recording again.`);
        continue;
      }
      ctx.step(`Kept ${keep.length === 1 ? fileName(keep[0]) : `${keep.length} takes`}.`);
    }
    return keep.map((p): Item => ({ json: { name: fileName(p), path: p, recorded: true }, files: [p] }));
  }
});

registerSpec({
  type: 'notify',
  title: 'Tell me',
  what: 'Shows a notification on this PC and in Kea’s Alerts (for example “Your ideas are ready”). Passes on what came in.',
  icon: 'BellRing',
  category: 'output',
  inputs: IN,
  outputs: OUT,
  fields: [
    { key: 'title', type: 'text', label: 'Title', default: '', expressions: true, placeholder: 'Default: the pipeline’s name' },
    { key: 'message', type: 'longtext', label: 'Message', default: '', expressions: true, required: true, placeholder: 'e.g. 5 new video ideas are in your folder' }
  ],
  summary: (c) => clip(c.message) || 'No message yet'
});

/** How "Tell me" notifies in the app (a toast, a system notification and an Alerts entry). */
export type Notifier = (n: { title: string; message: string; files: string[]; tabId: string }) => void | Promise<void>;
let notifier: Notifier | null = null;
export function setNotifier(fn: Notifier | null) {
  notifier = fn;
}

registerRun(
  'notify',
  async (ctx) => {
    const title = String(ctx.config.title || '').trim() || ctx.flow.name || 'Pipeline';
    const message = String(ctx.config.message || '').trim();
    if (ctx.dry) ctx.step(`Test run: would tell you “${clip(message, 120)}”.`);
    else await notifier?.({ title, message, files: [...new Set(ctx.items.flatMap((i) => i.files || []))], tabId: ctx.tabId });
    return ctx.items.length ? ctx.items : [{ json: { told: message } }];
  },
  { dry: 'self' }
);
