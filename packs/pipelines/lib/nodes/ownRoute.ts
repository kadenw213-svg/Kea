// Pipelines on any model (Kea 0.137): one request (text in, text or JSON out) on one of the person's own AI connections
// ("own:<connection>:<model>", electron/core/engine/ownAi.cjs) or on a model Kea downloads to this PC ("local:llm/…"). Used by the
// AI presets (Write, Summarize, Extract fields, Classify: nodes/presets.ts) and Compare's AI judge (nodes/studio.ts).
// Claude models keep going through the person's usual route; this answers null for them.
// It never uses Kea's AI (the Kea account's credits) or anyone's Claude plan: the request goes from this PC to the
// person's own provider or server, on their own key and bill. What it spends is counted at the provider's list price
// when Kea knows it (lib/brains.ts), so a step's spend cap and the usage ledger see it, by provider (Kea 0.147).
import { uid } from '../../../../src/core/packs/api/util';
import { localTextModel, ownComplete, ownModelLabel, ownStop, parseOwnModel, useOwnAi } from '../../../../src/core/packs/api/ownAi';
import { localModel } from '../localModels';
import { jsonIn, type PresetAnswer } from '../aiPresets';
import { ensureModel, local } from './local';
import { usePlus } from '../../../../src/core/packs/api/plus';
import { api } from '../../../../src/core/packs/api/api';
import { usageCost } from '../variants';
import type { RunCtx } from '../engine';

type Ctx = Pick<RunCtx, 'onStop' | 'stopped' | 'note' | 'step'> & Partial<Pick<RunCtx, 'trigger' | 'dry'>>;

/** The answer from a non-Claude model, or null when `model` is a Claude model (the caller's usual route). */
export async function askAnyModel(model: string, req: { system: string; prompt: string; schema?: any; maxTokens?: number }, ctx: Ctx): Promise<PresetAnswer | null> {
  const own = parseOwnModel(model);
  // (Your own AI is part of Kea Plus. Without it the step doesn't fail: it runs on Kea's AI, and the run log says so.
  // The caller's usual route takes a model of your own as its default model: claudeFor below.)
  if (own && usePlus.getState().state?.allowed === false) {
    ctx.step(`Ran on Kea’s AI, not ${ownModelLabel(model)}: connecting your own AI is part of Kea Plus (Settings → Accounts & cloud → Kea Plus).`);
    return null;
  }
  if (own) {
    await useOwnAi.getState().load().catch(() => {});
    const id = uid();
    ctx.onStop(() => void ownStop(id));
    ctx.note(`Asking ${ownModelLabel(model)}…`);
    const r = await ownComplete({ id, model, system: req.system, prompt: req.prompt, schema: req.schema, maxTokens: req.maxTokens });
    if (ctx.stopped()) throw new Error('Stopped.');
    // (Kea 0.147: at the provider's list price when Kea knows it, so caps and the usage ledger count it per provider.)
    const u = { input: r.usage?.input || 0, output: r.usage?.output || 0 };
    api.usage?.add({ feature: `pipeline:${(ctx as any).node?.type || 'ai'}`, byModel: { [model]: { input: u.input, output: u.output, cacheRead: 0, cacheWrite: 0 } }, tools: [] }).catch(() => {});
    return { text: r.text || (r.data ? JSON.stringify(r.data) : ''), data: r.data, cost: usageCost(model, u), tokens: u.input + u.output };
  }
  const key = localTextModel(model);
  if (key) {
    await ensureModel(ctx as RunCtx, key);
    ctx.note(`Thinking on this PC (${localModel(key)?.label || key})…`);
    const r = await local('llm', { tier: key.split('/')[1], system: req.system + (req.schema ? '\n\nAnswer with one JSON object only, no other text.' : ''), prompt: req.prompt, maxTokens: req.maxTokens || 1024, temperature: 0.2 });
    if (ctx.stopped()) throw new Error('Stopped.');
    const text = String(r?.text || '').trim();
    return { text, data: req.schema ? jsonIn(text) : null, cost: 0 };
  }
  return null;
}

/** The model for the usual (Claude) route: `fallback` in place of a model of your own or one on this PC. */
export const claudeFor = (model: string, fallback: string) => (parseOwnModel(model) || localTextModel(model) ? fallback : model);
