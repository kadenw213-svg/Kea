// Pipelines (Kea 0.138): what the "When another pipeline fails" and "Chat message" triggers do when Run is pressed (a
// failure trigger that fires by itself, or a chat message from the chat box, hands the runner its items instead:
// runner.ts `start`). Declared in ../integSpecs.ts. Pure.
import { registerRun } from '../engine';
import { FAILED_EXAMPLE } from '../integSpecs';
import type { Item } from '../types';

registerRun('pipeline-failed', async () => [{ json: { ...FAILED_EXAMPLE, failedAt: new Date().toISOString() } }], { dry: 'self' });

registerRun(
  'chat',
  async (ctx) => {
    if (ctx.dry) return [{ json: { message: 'Sample chat message', history: [] }, text: 'Sample chat message' }];
    const a = await ctx.ask({ message: String(ctx.config.welcome || '').trim() || 'Type a message to start.', text: { label: 'Your message', value: '' } });
    const t = String(a.text || '').trim();
    if (!t) throw new Error('No message was typed.');
    return [{ json: { message: t, history: [] }, text: t }];
  },
  { dry: 'self' }
);

/** The item a chat message starts the pipeline with (the chat box: packs/pipelines/ui/flow/ChatDrawer.tsx). */
export function chatItem(message: string, history: { role: 'you' | 'pipeline'; text: string }[], keep = 6): Item {
  const h = keep > 0 ? history.slice(-keep) : [];
  return { json: { message, history: h }, text: message };
}
/** The reply a run gives: the text (else a short form of the values) of what its last steps gave. */
export function chatReply(items: Item[]): string {
  const texts = items.map((i) => String(i.text || '').trim()).filter(Boolean);
  if (texts.length) return texts.join('\n\n');
  const vals = items.map((i) => Object.fromEntries(Object.entries(i.json || {}).filter(([k]) => !k.startsWith('_')))).filter((j) => Object.keys(j).length);
  return vals.length ? vals.map((v) => Object.entries(v).map(([k, x]) => `${k}: ${typeof x === 'object' ? JSON.stringify(x) : x}`).join('\n')).join('\n\n') : 'Done.';
}
