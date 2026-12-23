// Pipelines from anywhere (Kea 0.136): what the Webhook and Kea form steps do when the person presses Run. (When a call
// or an answer starts a run, the runner is handed its items instead: electron/core/account/pipelineRemote.cjs.) Run uses the last
// real call or answer when there was one, so it tests the pipeline on real data; else an example.
import { useTabs } from '../../../../src/core/packs/api/store';
import { registerRun } from '../runtime';
import { triggers } from '../triggerApi';
import type { Item } from '../types';
import { formSample } from '../samples';
// (The step types themselves: registered with the run functions, so a run started by a call right after Kea opens
// knows them.)
import '../remoteSpecs';

const pathOf = (tabId: string) => useTabs.getState().tabs.find((t) => t.id === tabId)?.path || '';
async function lastItems(tabId: string, node: string): Promise<Item[] | null> {
  const p = pathOf(tabId);
  if (!p) return null;
  const items = await triggers.sample(p, node).catch(() => null);
  return Array.isArray(items) && items.length ? items : null;
}

registerRun('webhook', async (ctx) => {
  const last = await lastItems(ctx.tabId, ctx.node.id);
  if (last) {
    ctx.note('Using the last call that started it.');
    return last;
  }
  ctx.note('No call has come in yet: running with an example call.');
  const body = { example: true, name: 'Example', amount: 12.5 };
  return [{ json: { body, query: {}, headers: { 'content-type': 'application/json' }, method: 'POST', receivedAt: new Date().toISOString(), eventId: 'example', ...body, ...(ctx.dry ? { testRun: true } : {}) } }];
}, { dry: 'self' });

registerRun('keaform', async (ctx) => {
  const last = await lastItems(ctx.tabId, ctx.node.id);
  if (last) {
    ctx.note('Using the last answer that started it.');
    return last;
  }
  // (Audit 2026-12-09: the example's answers were all empty, so New lead's Slack text came out “New lead:  (, ): ”.)
  ctx.note('No answer has come in yet: running with example answers.');
  const answers: Record<string, any> = formSample(String(ctx.config.fields || ''));
  return [{ json: { responseId: 'example', submittedAt: new Date().toISOString(), answers, ...answers, example: true, ...(ctx.dry ? { testRun: true } : {}) } }];
}, { dry: 'self' });
