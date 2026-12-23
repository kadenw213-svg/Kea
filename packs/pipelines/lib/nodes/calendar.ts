// Pipelines (Kea biz2): "Add to calendar", "Read calendar" and "Find people" in the app (declared in ../bizSpecs.ts).
// - Add to calendar saves a personal event on Kea's calendar (api.personal.save, packs/personal/main/personalEvents.cjs); Kea's
//   calendar sync carries it on to the "Kea" calendar in Google Calendar when that's on (electron/core/connect/gcal.cjs).
// - Read calendar reads the Calendar screen's own items for a range (classes, shifts, personal events, deadlines).
// - Find people reads Google Contacts (read only) and the people in the person's Work organizations.
import { api } from '../../../../src/core/packs/api/api';
import { registerRun } from '../runtime';
import { biz } from '../places';
import { eventId, calendarGroup } from '../bizSpecs';
import { dayOf, ymd } from '../workSpecs';
import { orgCall } from './work';
import { personSample } from '../samples';
import type { Item } from '../types';

const TIME = /^(\d{1,2}):(\d{2})$/;
const hm = (s: any) => {
  const m = TIME.exec(String(s || '').trim());
  return m && Number(m[1]) < 24 && Number(m[2]) < 60 ? `${m[1].padStart(2, '0')}:${m[2]}` : '';
};

registerRun('cal-add', async (ctx) => {
  const c = ctx.config;
  const title = String(c.title || '').trim();
  if (!title) throw new Error('Give the event a name.');
  const date = dayOf(c.date || 'tomorrow');
  const start = c.allDay ? '' : hm(c.start);
  const end = c.allDay ? '' : hm(c.end);
  if (!c.allDay && !start) throw new Error(`“${c.start}” isn’t a time Kea can read. Use 09:00 or 17:30.`);
  const remind = Number(c.remind) > 0 ? [Math.round(Number(c.remind))] : [];
  const ev = await api.personal.save({
    ...(c.dedupe !== false ? { id: eventId(title, date, start) } : {}),
    title,
    date,
    allDay: !!c.allDay,
    ...(start ? { start } : {}),
    ...(end && end > start ? { end } : {}),
    repeat: ['daily', 'weekly', 'monthly', 'yearly'].includes(c.repeat) ? c.repeat : 'none',
    remind,
    ...(String(c.notes || '').trim() ? { notes: String(c.notes) } : {}),
    ...(String(c.location || '').trim() ? { location: String(c.location) } : {})
  });
  ctx.note(`Added “${ev.title}” on ${ev.date}`);
  const it = ctx.items[0];
  return [{ json: { ...(it?.json || {}), eventId: ev.id, event: ev.title, date: ev.date, start: ev.start || null, end: ev.end || null, allDay: ev.allDay } }];
});

registerRun(
  'cal-read',
  async (ctx) => {
    const c = ctx.config;
    const from = dayOf(c.from || 'today');
    const [y, m, d] = from.split('-').map(Number);
    const to = ymd(new Date(y, m - 1, d + Math.max(1, Math.min(366, Number(c.days) || 7)) - 1));
    const items: any[] = await biz('calendar.read', { from, to });
    const which = c.which || 'any';
    return items
      .filter((it) => which === 'any' || calendarGroup(it) === which)
      .sort((a, b) => `${a.date} ${a.start || a.due || '99'}`.localeCompare(`${b.date} ${b.start || b.due || '99'}`))
      .map((it): Item => ({ json: { title: it.title, date: it.date, start: it.start || null, end: it.end || null, due: it.due || null, location: it.location || '', kind: calendarGroup(it), type: it.type, class: it.courseCode || '', notes: it.description || '', id: it.id } }));
  },
  { dry: 'self' }
);

registerRun(
  'people',
  async (ctx) => {
    const c = ctx.config;
    const q = String(c.query || '').trim();
    const limit = Math.max(1, Math.min(500, Number(c.limit) || 50));
    // (Audit 2026-12-09: a test run searched Work and Google Contacts for real; it finds one sample person now.)
    if (ctx.dry) {
      ctx.step('Test run: a sample person (Work and Google Contacts weren’t searched).');
      return [personSample(q)];
    }
    const out: Item[] = [];
    const notes: string[] = [];
    if (c.source !== 'work') {
      const st = await api.contacts.status().catch(() => ({ connected: false }));
      if (!st.connected) {
        if (c.source === 'google') throw new Error('Google Contacts isn’t connected. Connect it in Settings → Google (Look people up in Google Contacts), then run this again.');
        notes.push('Google Contacts isn’t connected (Settings → Google account), so only Work was searched.');
      } else for (const p of await api.contacts.search(q)) out.push({ json: { name: p.name, email: p.emails[0] || '', emails: p.emails, phone: p.phones[0] || '', org: p.org, source: 'Google Contacts' } });
    }
    if (c.source !== 'google') {
      const words = q.toLowerCase().split(/\s+/).filter(Boolean);
      let orgs: any[] = [];
      try {
        orgs = ((await orgCall('GET', '/v1/orgs'))?.orgs || []).filter((o: any) => !o.status || o.status === 'active');
      } catch (e: any) {
        if (c.source === 'work') throw new Error(e?.status === 401 ? 'Sign in to your Kea account to look people up in Work.' : String(e?.message || e));
        notes.push('Work couldn’t be searched right now.');
      }
      for (const o of orgs) {
        let members: any[] = [];
        try {
          members = (await orgCall('GET', `/v1/orgs/${o.id}/members`))?.members || [];
        } catch {
          notes.push(`Couldn’t read the people in ${o.name}.`);
          continue;
        }
        for (const m of members) {
          if (m.status && m.status !== 'active') continue;
          const hay = `${m.name || ''} ${m.email || ''} ${m.title || ''} ${o.name}`.toLowerCase();
          if (!words.every((w) => hay.includes(w))) continue;
          // (Only what the person may see: an email shows only with permission to see coworkers' details.)
          out.push({ json: { name: m.name || '', email: m.email || '', emails: m.email ? [m.email] : [], phone: m.phone || '', org: o.name, title: m.title || '', id: m.id, source: 'Work' } });
        }
      }
    }
    for (const n of notes) ctx.step(n);
    const seen = new Set<string>();
    return out
      .filter((it) => !c.emailOnly || it.json.email)
      .filter((it) => {
        const k = (it.json.email || `${it.json.name}|${it.json.org}`).toLowerCase();
        if (seen.has(k)) return false;
        seen.add(k);
        return true;
      })
      .slice(0, limit);
  },
  { dry: 'self' }
);
