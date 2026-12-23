// "Which AI" when a step runs (Kea 0.147): the brain a pipeline step names (lib/brains.ts), checked and made ready.
// - "Default" follows Settings → Pipelines.
// - One of your own connections, or your Claude plan, that isn't on this PC stops the step with what to connect: it
//   never runs quietly somewhere else (owner's rule for this feature: no silent fallback).
// - Kea Plus rules are unchanged: while Plus is off, a step on your own AI runs on Kea's AI and the run log says so.
// - A step that needs something its AI can't do (tools, web search, video) stops with a plain sentence.
import { parseBrain, routeOfBrain, isClaudeBrain, stepNeeds, cantDo, factsOf, kindDefault, kindOf, findConnIn, splitRef, LOCAL_FACTS, type Via } from './brains';
import { useOwnAi, ownModelLabel, kindsNow } from './ownAi';
import { usePlus, aiProvider, ownMain } from '../core/account/plus';
import { onKea, onOwnPlan } from './assistant';
import { setting } from '../core/settings';
import { api } from './api';

export interface StepBrain {
  via: Via;
  /** "default", a Claude model, or the own / local id. */
  model: string;
  /** The brain as chosen ("own:…", "plan:…", "kea"…), after Default was looked up. */
  id: string;
  /** Claude (any route, or an Anthropic connection): Claude's own web search works. */
  claude: boolean;
  label: string;
}
const fail = (message: string, code: string) => Object.assign(new Error(message), { code });

/** The brain a step's setting means, ready to run, or a plain error. `step`: the run log (for the Kea Plus note). */
export async function stepBrain(raw: unknown, o: { type?: string; config?: Record<string, any>; step?: (t: string) => void; flowKinds?: Record<string, string> } = {}): Promise<StepBrain> {
  let id = String(raw ?? '').trim();
  // (Default: the pipeline's own choice for this kind of task, else "Which AI does what", else Claude.)
  if (parseBrain(id).kind === 'default') id = kindDefault(kindOf(o.type)?.id, { flowKinds: o.flowKinds, kinds: kindsNow(), all: String(setting('pipelines.model') || 'default') });
  // (Kea 0.186: another AI runs everything: "Default", Kea's AI and Claude names mean that AI.)
  if (aiProvider() === 'own' && ['default', 'claude', 'kea'].includes(parseBrain(id).kind) && ownMain()) id = ownMain();
  const b = parseBrain(id);
  const usual = onOwnPlan() ? 'plan' : onKea() ? 'kea' : 'api';
  const plusOff = usePlus.getState().state?.allowed === false;
  const needs = stepNeeds(o.type, o.config || {});
  if ((b.kind === 'own' || b.kind === 'plan') && plusOff) {
    o.step?.(`Ran on Kea’s AI, not ${b.kind === 'own' ? ownModelLabel(id) : 'your Claude plan'}: connecting your own AI is part of Kea Plus (Settings → Accounts & cloud → Kea Plus).`);
    return { via: 'kea', model: 'default', id: 'kea', claude: true, label: 'Kea’s AI' };
  }
  const r = routeOfBrain(id, usual);
  if (b.kind === 'own') {
    await useOwnAi.getState().load().catch(() => {});
    const { connections, providers } = useOwnAi.getState();
    // (Kea 0.155: a choice from another PC names the provider and the connection's name: the same kind here.)
    const c = findConnIn(connections, b.conn!, b.model);
    if (!c) {
      const pr = providers.find((x) => x.id === splitRef(b.conn!).provider);
      throw fail(pr ? `This step uses ${pr.label}, which isn’t connected on this PC. Open the step and press “Connect ${pr.label.replace(/ \(on this PC\)$/, '')}” under Which AI, or pick another AI for it.` : 'The AI connection this step used was removed from this PC. Open the step and pick another AI under Which AI.', 'brain-missing');
    }
    const why = cantDo(needs, factsOf(b.model!, c.type || (c.provider === 'gemini' ? 'gemini' : c.provider === 'anthropic' ? 'anthropic' : 'openai'), c.local), c.provider === 'anthropic');
    if (why) throw fail(`${why}: ${b.model} on ${c.name} can’t run this step. Pick another AI under Which AI.`, 'brain-cant');
    return { ...r, id: `own:${c.id}:${b.model}`, model: `own:${c.id}:${b.model}`, claude: c.provider === 'anthropic', label: `${b.model} · ${c.name}` };
  }
  if (b.kind === 'plan') {
    if (useOwnAi.getState().claudePlan === false) throw fail('This step uses your own Claude plan, and using it in Kea is switched off for now. Pick another AI for the step under Which AI.', 'brain-off');
    const p = await (api as any).assistant?.planStatus?.().catch(() => null);
    if (p && !p.loggedIn) throw fail('This step uses your Claude plan, which isn’t connected on this PC. Open the step and press “Connect your Claude plan” under Which AI, or pick another AI for it.', 'brain-missing');
    return { ...r, id, claude: true, label: 'your Claude plan' };
  }
  if (b.kind === 'local') {
    const why = cantDo(needs, LOCAL_FACTS, false);
    if (why) throw fail(`${why}: models Kea downloads to this PC are small and text-only. Pick another AI for this step under Which AI.`, 'brain-cant');
    return { ...r, id, claude: false, label: ownModelLabel(id) };
  }
  if (b.kind === 'unknown') throw fail(`Kea doesn’t know the AI “${id}”. Pick one for this step under Which AI.`, 'brain-unknown');
  return { ...r, id, claude: isClaudeBrain(id), label: r.via === 'kea' ? 'Kea’s AI' : r.via === 'plan' ? 'your Claude plan' : 'your Claude API key' };
}
