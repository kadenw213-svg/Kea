// Pipelines for organizations (Kea 0.138): what the "Organization event" step does when the person presses Run. (When
// an event starts a run, the organization's runner PC is handed its items instead: packs/work/main/orgPipelines.cjs.) Run uses
// the last real event when there was one, else an example.
import { useTabs } from '../../../../src/core/packs/api/store';
import { registerRun } from '../runtime';
import { triggers } from '../triggerApi';
import { ORG_EVENT_WORDS } from '../orgSpecs';

registerRun('org-event', async (ctx) => {
  const p = useTabs.getState().tabs.find((t) => t.id === ctx.tabId)?.path || '';
  const last = p ? await triggers.sample(p, ctx.node.id).catch(() => null) : null;
  if (Array.isArray(last) && last.length) {
    ctx.note('Using the last real event that started it.');
    return last;
  }
  const event = String(ctx.config.events || 'member.joined');
  ctx.note('No event has started it yet: running with an example.');
  return [{ json: { example: true, source: 'org-event', event, what: ORG_EVENT_WORDS[event] || event, org: ctx.config.orgName || 'Your organization', at: new Date().toISOString(), name: 'Example person' } }];
});
