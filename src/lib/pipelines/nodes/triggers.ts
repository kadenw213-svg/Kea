// Pipelines, triggers on this PC (Kea 0.133): what each trigger step does when the person presses Run. (When a
// trigger fires by itself, the runner is handed the event's items and doesn't call these: runner.ts `start`.)
//   - Manual start with a form: asks for the form's fields in the run log.
//   - Schedule, Google Form, Google Sheet, School, Calendar: run with the last real event's items when there was one
//     (so Run tests the pipeline on real data), else an example item.
//   - File in folder: the last file, or asks for one.
import { useTabs } from '../../../store';
import { registerRun, fileName } from '../runtime';
import { formProblems, parseFormFields } from '../triggerSpecs';
import { triggers } from '../triggerApi';
import type { Item } from '../types';

const pathOf = (tabId: string) => useTabs.getState().tabs.find((t) => t.id === tabId)?.path || '';

registerRun('form', async (ctx) => {
  const fields = parseFormFields(ctx.config.fields);
  if (!fields.length) throw new Error('The form has no fields. Add one per line in this step’s settings.');
  for (let tries = 0; tries < 5; tries++) {
    const a = await ctx.ask({ message: String(ctx.config.message || '').trim() || 'Fill in the form to start.', form: fields });
    const values = a.values || {};
    const problems = formProblems(fields, values);
    if (problems.length) {
      ctx.note(problems.join(' '));
      continue;
    }
    const json: Record<string, any> = {};
    const files: string[] = [];
    for (const f of fields) {
      const v = values[f.label];
      if (f.kind === 'file') {
        const list = (Array.isArray(v) ? v : v ? [v] : []).map(String);
        files.push(...list);
        json[f.label] = list.map(fileName).join(', ');
      } else json[f.label] = f.kind === 'number' && v !== '' && v != null ? Number(v) : f.kind === 'yesno' ? !!v : (v ?? '');
    }
    return [{ json, ...(files.length ? { files } : {}) }];
  }
  throw new Error('The form wasn’t filled in.');
});

/** The last real event's items for this trigger, if any. */
async function lastItems(tabId: string, node: string): Promise<Item[] | null> {
  const p = pathOf(tabId);
  if (!p) return null;
  const items = await triggers.sample(p, node).catch(() => null);
  return Array.isArray(items) && items.length ? items : null;
}
const example = (json: Record<string, any>): Item[] => [{ json: { ...json, example: true } }];

registerRun('schedule', async (ctx) => {
  const now = new Date().toISOString();
  return [{ json: { scheduledFor: now, firedAt: now, missed: 0, late: false, byHand: true } }];
});

registerRun('folder', async (ctx) => {
  const last = await lastItems(ctx.tabId, ctx.node.id);
  if (last) {
    ctx.note('Using the last file that started it.');
    return last;
  }
  const a = await ctx.ask({ message: 'No file has come into the folder yet. Choose a file to try the pipeline with.', attach: true, needFiles: true });
  return a.files.map((p) => ({ json: { name: fileName(p), path: p, kind: (p.split('.').pop() || '').toLowerCase(), change: 'added', byHand: true }, files: [p] }));
});

for (const [type, sample] of [
  ['gform', { responseId: 'example', submittedAt: new Date().toISOString(), email: '', answers: {} }],
  ['gsheet', { row: 2 }],
  ['school', { event: 'assignment', class: 'EXAMPLE 101', title: 'Example assignment', due: null }],
  ['calendar', { title: 'Example event', date: new Date().toISOString().slice(0, 10), start: '09:00' }]
] as [string, Record<string, any>][]) {
  registerRun(type, async (ctx) => {
    const last = await lastItems(ctx.tabId, ctx.node.id);
    if (last) {
      ctx.note('Using the last real event that started it.');
      return last;
    }
    ctx.note(type === 'gform' ? 'No response has come in yet: running with an empty example.' : 'Nothing has started it yet: running with an example.');
    return example(sample);
  });
}
