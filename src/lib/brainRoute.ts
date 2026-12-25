// "Which AI" when a step runs (Kea 0.147): the brain a pipeline step names (lib/brains.ts), checked and made ready.
// - "Default" follows Settings → Pipelines.
// - One of your own connections, or your Claude plan, that isn't on this PC stops the step with what to connect: it
//   never runs quietly somewhere else (owner's rule for this feature: no silent fallback).
// - A step that needs something its AI can't do (tools, web search, video) stops with a plain sentence.
import { parseBrain, routeOfBrain, isClaudeBrain, stepNeeds, cantDo, factsOf, kindDefault, kindOf, findConnIn, splitRef, LOCAL_FACTS, type Via } from './brains';
import { useOwnAi, ownModelLabel, kindsNow } from './ownAi';
import { aiProvider, ownMain, programFor, type EngineId } from '../core/account/aiChoice';
import { onKea, onOwnPlan } from './assistant';
import { setting } from '../core/settings';
import { api } from './api';

export interface StepBrain {
  via: Via;
  /** On 'plan': the program that runs it. A step that names the Claude plan is Claude Code; "Default" is the program chosen in Settings → AI. */
  engine?: EngineId;
  /** "default", a Claude model, or the own / local id. */
  model: string;
  /** The brain as chosen ("own:…", "plan:…"…), after Default was looked up. */
  id: string;
  /** Claude (any route, or an Anthropic connection): Claude's own web search works. */
  claude: boolean;
  label: string;
}
const PROGRAM_NAMES: Record<string, string> = { codex: 'Codex', 'gemini-cli': 'Gemini CLI', antigravity: 'Antigravity' };
const fail = (message: string, code: string) => Object.assign(new Error(message), { code });

/** The brain a step's setting means, ready to run, or a plain error. */
export async function stepBrain(raw: unknown, o: { type?: string; config?: Record<string, any>; step?: (t: string) => void; flowKinds?: Record<string, string> } = {}): Promise<StepBrain> {
  let id = String(raw ?? '').trim();
  // (Default: the pipeline's own choice for this kind of task, else "Which AI does what", else Claude.)
  if (parseBrain(id).kind === 'default') id = kindDefault(kindOf(o.type)?.id, { flowKinds: o.flowKinds, kinds: kindsNow(), all: String(setting('pipelines.model') || 'default') });
  // (Kea 0.186: another AI runs everything: "Default" and Claude names mean that AI.)
  if (aiProvider() === 'own' && ['default', 'claude'].includes(parseBrain(id).kind) && ownMain()) id = ownMain();
  const b = parseBrain(id);
  const usual = onOwnPlan() || aiProvider() === 'plan' ? 'plan' : onKea() ? 'kea' : 'api';
  const needs = stepNeeds(o.type, o.config || {});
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
    return { ...r, engine: 'claude-code', id, claude: true, label: 'your Claude plan' };
  }
  if (b.kind === 'local') {
    const why = cantDo(needs, LOCAL_FACTS, false);
    if (why) throw fail(`${why}: models Kea downloads to this PC are small and text-only. Pick another AI for this step under Which AI.`, 'brain-cant');
    return { ...r, id, claude: false, label: ownModelLabel(id) };
  }
  if (b.kind === 'unknown') throw fail(`Kea doesn’t know the AI “${id}”. Pick one for this step under Which AI.`, 'brain-unknown');
  if (r.via === 'plan') {
    const prog = programFor();
    const claude = prog.engine === 'claude-code';
    return { ...r, ...(claude ? {} : { model: prog.model || 'default' }), engine: prog.engine, id, claude, label: claude ? 'your Claude plan' : PROGRAM_NAMES[prog.engine] || prog.engine };
  }
  // ('kea': no AI of the person's own is chosen. The run is refused with the words to set one up, includedAi.cjs;
  // only the Kea owner's own account runs there.)
  return { ...r, id, claude: isClaudeBrain(id), label: r.via === 'kea' ? 'Kea’s included AI' : 'your Claude API key' };
}
