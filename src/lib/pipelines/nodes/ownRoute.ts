// Pipelines on any model (Kea 0.137): one request (text in, text or JSON out) on one of the person's own AI connections
// ("own:<connection>:<model>", electron/ownAi.cjs) or on a model Kea downloads to this PC ("local:llm/…"). Used by the
// AI presets (Write, Summarize, Extract fields, Classify: nodes/presets.ts) and Compare's AI judge (nodes/studio.ts).
// Claude models keep going through the person's usual route; this answers null for them.
// It never uses Kea's AI (the Kea account's credits) or anyone's Claude plan: the request goes from this PC to the
// person's own provider or server, on their own key and bill, so it adds nothing to the step's spend in dollars.
import { uid } from '../../util';
import { localTextModel, ownComplete, ownModelLabel, ownStop, parseOwnModel, useOwnAi } from '../../ownAi';
import { localModel } from '../localModels';
import { jsonIn, type PresetAnswer } from '../aiPresets';
import { ensureModel, local } from './local';
import type { RunCtx } from '../engine';

type Ctx = Pick<RunCtx, 'onStop' | 'stopped' | 'note' | 'step'> & Partial<Pick<RunCtx, 'trigger' | 'dry'>>;

/** The answer from a non-Claude model, or null when `model` is a Claude model (the caller's usual route). */
export async function askAnyModel(model: string, req: { system: string; prompt: string; schema?: any; maxTokens?: number }, ctx: Ctx): Promise<PresetAnswer | null> {
  const own = parseOwnModel(model);
  if (own) {
    await useOwnAi.getState().load().catch(() => {});
    const id = uid();
    ctx.onStop(() => void ownStop(id));
    ctx.note(`Asking ${ownModelLabel(model)}…`);
    const r = await ownComplete({ id, model, system: req.system, prompt: req.prompt, schema: req.schema, maxTokens: req.maxTokens });
    if (ctx.stopped()) throw new Error('Stopped.');
    return { text: r.text || (r.data ? JSON.stringify(r.data) : ''), data: r.data, cost: 0 };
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
