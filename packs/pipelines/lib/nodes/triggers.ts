// Pipelines, triggers on this PC (Kea 0.133): what each trigger step does when the person presses Run. (When a
// trigger fires by itself, the runner is handed the event's items and doesn't call these: runner.ts `start`.)
//   - Manual start with a form: asks for the form's fields in the run log.
//   - Schedule, Google Form, Google Sheet, School, Calendar: run with the last real event's items when there was one
//     (so Run tests the pipeline on real data), else an example item.
//   - File in folder: the last file, or asks for one.
import { useTabs } from '../../../../src/core/packs/api/store';
import { registerRun, fileName } from '../runtime';
import { formProblems, parseFormFields } from '../triggerSpecs';
import { triggers } from '../triggerApi';
import { formSample } from '../samples';
import type { Item } from '../types';

/** A test run's items: marked, so they're never mistaken for real data (audit 2026-12-09). */
const tested = (ctx: { dry?: boolean }, items: Item[]): Item[] => (ctx.dry ? items.map((i) => ({ ...i, json: { ...i.json, testRun: true } })) : items);

const pathOf = (tabId: string) => useTabs.getState().tabs.find((t) => t.id === tabId)?.path || '';

// (Audit 2026-12-09: in a test run every trigger here gives an example with the values a real one has, instead of an
// empty item, so the steps after it and every branch have something to work on.)
registerRun('form', async (ctx) => {
  const fields = parseFormFields(ctx.config.fields);
  if (!fields.length) throw new Error('The form has no fields. Add one per line in this step’s settings.');
  if (ctx.dry) {
    ctx.note('Test run: sample answers (the form wasn’t shown).');
    return tested(ctx, [{ json: formSample(ctx.config.fields) }]);
  }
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
}, { dry: 'self' });

/** The last real event's items for this trigger, if any. */
async function lastItems(tabId: string, node: string): Promise<Item[] | null> {
  const p = pathOf(tabId);
  if (!p) return null;
  const items = await triggers.sample(p, node).catch(() => null);
  return Array.isArray(items) && items.length ? items : null;
}
const example = (json: Record<string, any>): Item[] => [{ json: { ...json, example: true } }];

const SAMPLE_BODY = 'Hi everyone,\n\nQuiz 4 is moved to Thursday because of the campus closure. It covers chapters 6 and 7. The practice set is under Week 8.\n\nProf. Example';
/** An example School item for the kind of event the trigger waits for (the names a real one has). */
export function schoolSample(event: string): Record<string, any> {
  const base = { event, class: 'EXAMPLE 101', title: '', subject: '', from: '', body: '', score: null, percent: null, points: null, date: new Date().toISOString().slice(0, 10), due: null, url: '', link: '', id: 'example' };
  if (event === 'message') return { ...base, title: 'Quiz 4 moved to Thursday', subject: 'Quiz 4 moved to Thursday', from: 'Prof. Example', body: SAMPLE_BODY };
  if (event === 'announcement') return { ...base, title: 'Quiz 4 moved to Thursday', subject: 'Quiz 4 moved to Thursday', body: SAMPLE_BODY };
  if (event === 'grade' || event === 'feedback') return { ...base, event, title: 'Graded: Lab report 3', subject: 'Graded: Lab report 3', score: '18 / 20', percent: 90, body: event === 'feedback' ? 'Good analysis; label your axes next time.' : '' };
  if (event === 'missing') return { ...base, event: 'missed', title: 'Missing: Reading quiz 5', subject: 'Missing: Reading quiz 5' };
  if (event === 'update') return { ...base, title: 'Extended: Essay 2', subject: 'Extended: Essay 2', body: 'Your own due date is now Friday at 11:59 PM.' };
  if (event === 'needs') return { ...base, event: 'needs_you', title: 'Back on your calendar: Discussion 6', subject: 'Back on your calendar: Discussion 6' };
  return { ...base, event: event === 'any' || event === 'due' ? 'assignment' : event, title: 'Example assignment', subject: 'Example assignment', points: 20 };
}

registerRun('schedule', async (ctx) => {
  const now = new Date().toISOString();
  return tested(ctx, [{ json: { scheduledFor: now, firedAt: now, missed: 0, late: false, byHand: true } }]);
}, { dry: 'self' });

registerRun('folder', async (ctx) => {
  const last = await lastItems(ctx.tabId, ctx.node.id);
  if (last) {
    ctx.note('Using the last file that started it.');
    return last;
  }
  if (ctx.dry) {
    ctx.note('Test run: an example file (pin a real one here to test with it).');
    return tested(ctx, [{ json: { name: 'Example.pdf', path: '', kind: 'pdf', change: 'added', byHand: true } }]);
  }
  const a = await ctx.ask({ message: 'No file has come into the folder yet. Choose a file to try the pipeline with.', attach: true, needFiles: true });
  return a.files.map((p) => ({ json: { name: fileName(p), path: p, kind: (p.split('.').pop() || '').toLowerCase(), change: 'added', byHand: true }, files: [p] }));
}, { dry: 'self' });

for (const [type, sample] of [
  ['gform', { responseId: 'example', submittedAt: new Date().toISOString(), email: '', answers: {} }],
  ['gsheet', { row: 2 }],
  ['school', {}],
  ['calendar', { title: 'Example event', date: new Date().toISOString().slice(0, 10), start: '09:00' }]
] as [string, Record<string, any>][]) {
  registerRun(type, async (ctx) => {
    const last = await lastItems(ctx.tabId, ctx.node.id);
    if (last) {
      ctx.note('Using the last real event that started it.');
      return last;
    }
    ctx.note(type === 'gform' ? 'No response has come in yet: running with an empty example.' : 'Nothing has started it yet: running with an example.');
    if (type === 'school') return tested(ctx, [{ ...example(schoolSample(String(ctx.config.event || 'assignment')))[0], ...(ctx.config.event === 'message' || ctx.config.event === 'announcement' ? { text: SAMPLE_BODY } : {}) }]);
    return tested(ctx, example(sample));
  }, { dry: 'self' });
}
