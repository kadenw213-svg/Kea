// Pipelines, school steps in the app (Kea 0.143; declared in ../schoolSpecs.ts): Kea Scholar's own calendar items and
// the class site's mailbox, read through the same calls the School screens use. Nothing here reaches the class site
// except "Read each message in full" (the Messages screen's own read, cached after the first time).
import { api } from '../../../../src/core/packs/api/api';
import { registerRun } from '../runtime';
import { pickMessages, pickSchoolWork, schoolRange, schoolWorkItem } from '../schoolSpecs';
import { schoolMessagesSample, schoolWorkSample } from '../samples';
import type { Item } from '../types';

const noScholar = () => new Error('Kea Scholar isn’t set up on this PC yet, so there are no classes to read. Set up School first (School on the left), then run this again.');

registerRun(
  'school-work',
  async (ctx) => {
    const c = ctx.config;
    // (Audit 2026-12-09: a test run read Kea Scholar for real and failed on a PC without School. It uses sample class
    // work now.)
    const sample = ctx.dry;
    if (sample) ctx.step('Test run: sample class work (Kea Scholar wasn’t read). Pin real data here to test with yours.');
    if (!sample && !api.scholar?.items) throw noScholar();
    const st = sample ? null : await api.scholar.status().catch(() => null);
    if (st && !st.hasData) throw noScholar();
    const [from, to] = schoolRange(c);
    const all = (sample ? schoolWorkSample() : await api.scholar.items({ from, to })) as any[];
    const list = pickSchoolWork(all, c).map(schoolWorkItem);
    ctx.note(`${list.length} from ${from} to ${to}`);
    if (c.one) {
      const text = list.length
        ? list.map((w) => `- ${w.class}: ${w.title} (${w.type || 'work'}), ${w.date}${w.due ? ` at ${w.due}` : ''}${w.points != null ? `, ${w.points} points` : ''}${w.done ? ', done' : ''}`).join('\n')
        : `Nothing ${c.include === 'all' ? 'on the calendar' : 'due'} from ${from} to ${to}.`;
      return [{ json: { from, to, count: list.length, work: list }, text }];
    }
    return list.map((json): Item => ({ json: { ...json, from, to } }));
  },
  { dry: 'self' }
);

registerRun(
  'school-messages',
  async (ctx) => {
    const c = ctx.config;
    if (ctx.dry) {
      ctx.step('Test run: sample class messages (Kea Scholar wasn’t read).');
      return schoolMessagesSample().slice(0, Math.max(1, Number(c.count) || 10));
    }
    if (!api.scholar?.mailList) throw noScholar();
    const box = await api.scholar.mailList();
    const picked = pickMessages(box.messages || [], c);
    const out: Item[] = [];
    for (let i = 0; i < picked.length; i++) {
      if (ctx.stopped()) throw new Error('Stopped.');
      const m = picked[i];
      let body = m.full || '';
      // (Reading a message opens it on the class site once; Kea keeps the text after that. A test run reads only what
      // Kea already has.)
      if (!body && c.full !== false && !ctx.dry && m.canOpen !== false) {
        ctx.note(`Reading message ${i + 1} of ${picked.length}…`);
        body = (await api.scholar.mailRead(m.id).catch(() => null))?.text || '';
      }
      const text = body || m.preview || '';
      out.push({ json: { class: m.course || '', subject: m.title || '', title: m.title || '', from: m.from || '', date: m.at || null, read: !!m.read, link: m.url || '', url: m.url || '', body: text, id: m.id }, ...(text ? { text } : {}) });
    }
    if (!out.length) ctx.note(c.unread === false ? 'No messages in that time.' : 'No unread messages.');
    return out;
  },
  { dry: 'self' }
);
