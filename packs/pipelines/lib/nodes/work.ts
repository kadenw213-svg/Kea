// Pipelines, Work steps (Kea biz2): what "Read from Work", "Do in Work" and the "Work event" trigger do in the app.
// The rules (which calls, the shapes of the items, the approval list, the payroll guard) are pure in ../workSpecs.ts;
// this gives them Work's own org call (api.hubOrg.call → packs/work/main/hubOrg.cjs), as the person.
import { api } from '../../../../src/core/packs/api/api';
import { useTabs } from '../../../../src/core/packs/api/store';
import { registerRun } from '../runtime';
import { triggers } from '../triggerApi';
import { readWork, doWork, type OrgCall } from '../workSpecs';
import { workSample, workEventSample } from '../samples';

export const orgCall: OrgCall = async (method, path, body) => {
  const r = await api.hubOrg.call(method, path, body);
  if (!r) throw Object.assign(new Error('This Kea can’t reach Work.'), { status: 0 });
  if (!r.ok) throw Object.assign(new Error(r.error), { status: r.status ?? undefined, data: r.data });
  return r.value;
};

// (Audit 2026-12-09: a test run read the organization for real, so the Work templates' tests failed on a PC that isn't
// in one. A test run reads nothing outside Kea: it gives sample people of the kind asked for.)
registerRun(
  'work',
  async (ctx) => {
    const c = ctx.config;
    if (ctx.dry) {
      ctx.step('Test run: sample people from an example organization (Work wasn’t asked). Pin real data here to test with yours.');
      return workSample(String(c.what || 'missing'), String(c.kind || 'all'));
    }
    ctx.note('Asking your organization…');
    const items = await readWork(orgCall, String(c.orgId || ''), { what: c.what, formId: c.formId, from: c.from, days: c.days, mine: !!c.mine, which: c.which, periodStart: c.periodStart, withinDays: c.withinDays, expired: c.expired !== false, kind: c.kind });
    ctx.note(`${items.length} found`);
    return items;
  },
  { dry: 'self' }
);

// (A test run never gets here: steps that change things outside Kea aren't run in one.)
registerRun('work-do', async (ctx) => {
  const c = ctx.config;
  return doWork(orgCall, String(c.orgId || ''), ctx.items, { action: c.action, decision: c.decision, kindField: c.kindField, idField: c.idField, date: c.date, start: c.start, end: c.end, position: c.position, person: c.person, note: c.note, formId: c.formId, onlyListed: c.onlyListed !== false }, ctx);
});

// Run on a Work event: the last real event when there was one, else what the event would look like now.
registerRun('work-trigger', async (ctx) => {
  const p = useTabs.getState().tabs.find((t) => t.id === ctx.tabId)?.path || (ctx.tabId.startsWith('bg:') ? ctx.tabId.slice(3) : '');
  const last = p ? await triggers.sample(p, ctx.node.id).catch(() => null) : null;
  if (Array.isArray(last) && last.length) {
    ctx.note('Using the last real event that started it.');
    return last;
  }
  const c = ctx.config;
  // (A test run: an example event of the kind it waits for, with every value a real one has. Audit 2026-12-09.)
  if (ctx.dry) {
    ctx.note('Test run: an example Work event (Work wasn’t asked).');
    return [workEventSample(String(c.event || 'request'), String(c.kind || 'all'))];
  }
  const what = c.event === 'missing' ? 'missing' : c.event === 'cert' ? 'certs' : c.event === 'request' ? 'requests' : '';
  if (what) {
    ctx.note('Nothing has started it yet: using what’s there now.');
    const items = await readWork(orgCall, String(c.orgId || ''), { what, kind: c.kind, withinDays: c.withinDays });
    if (items.length) return what === 'missing' ? [{ json: { ...items[0].json, missing: items.length, people: items.map((i) => ({ id: i.json.id, name: i.json.name, email: i.json.email })), names: items.map((i) => i.json.name).join(', ') } }] : items.slice(0, 1);
  }
  ctx.note('Nothing has started it yet: running with an example.');
  return [{ json: { example: true, event: c.event || 'request', org: c.orgName || '', kind: c.kind && c.kind !== 'all' ? c.kind : 'timeoff', id: 'example', name: 'Example person' } }];
}, { dry: 'self' });
