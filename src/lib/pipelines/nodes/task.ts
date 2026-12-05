// Pipelines: "Do a task: record" and "Tell me" (Kea P9).
// - Record (a checkpoint with a teleprompter): the run waits, shows the script large and scrolling, and can record the
//   webcam and microphone straight into a file (getUserMedia + MediaRecorder, asking permission the normal way:
//   TaskAsk in editors/flow/Teleprompter.tsx). The recordings (or files the person attaches) are the step's output.
// - Tell me: a notification on this PC (and in Kea's Alerts), for the end of a pipeline or a step worth knowing about.
// Pure: what "tell me" does in the app is handed in (setNotifier, nodes/studio.ts), so tests use a fake.
import { registerSpec } from '../specs';
import { registerRun } from '../engine';
import type { Item } from '../types';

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
    { key: 'needFiles', type: 'toggle', label: 'A recording is required', default: true, advanced: true }
  ],
  summary: (c) => `${c.camera !== false ? 'Camera' : c.mic !== false ? 'Microphone' : 'Teleprompter'} · ${clip(c.script === '{{ $text }}' ? 'the script coming in' : c.script) || 'no script yet'}`
});

registerRun('record', async (ctx) => {
  const c = ctx.config;
  const script = String(c.script ?? '').trim() || ctx.items.map((i) => i.text || '').filter((t) => t.trim()).join('\n\n');
  const a = await ctx.ask({
    message: String(c.message || '').trim() || 'Read the script and record it.',
    attach: true,
    needFiles: c.needFiles !== false,
    teleprompter: { script, camera: c.camera !== false, mic: c.mic !== false, speed: Math.max(40, Math.min(400, Number(c.speed) || 140)), folder: ctx.folder, name: String(c.name || '').trim() || ctx.node.title }
  });
  return a.files.map((p): Item => ({ json: { name: fileName(p), path: p, recorded: true }, files: [p] }));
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
