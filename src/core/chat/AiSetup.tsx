// The chat's first card while no AI of the person's own is ready on this PC: pick one and Kea does the rest (it gets
// the program, signs in or makes the account, and asks before it buys a plan the program needs). One Connect, the
// same as every other (core/connect/ConnectRun.tsx, electron/core/engine/setup.cjs); nothing to install or type.
import { useState } from 'react';
import { ask } from '../../store';
import { api } from '../../lib/api';
import { setAssistantOpen } from './store';
import { Bot } from 'lucide-react';
import { ConnectRun } from '../connect/ConnectRun';
import { chooseEngine } from '../account/aiChoiceUi';
import type { EngineId } from '../account/aiChoice';
import { openSettings } from '../settings';
import { ENGINE_NAMES, loadEngines } from './EnginePicker';

/** The AIs offered first, best first (owner, 2026-12-25): a Claude or ChatGPT plan; Google's free one after them. */
const OFFER: { id: EngineId; button: string }[] = [
  { id: 'claude-code', button: 'Claude' },
  { id: 'codex', button: 'ChatGPT' },
  { id: 'antigravity', button: 'Google (free)' }
];
const PROGRAMS: EngineId[] = ['claude-code', 'codex', 'gemini-cli', 'antigravity'];

/**
 * Something the person asked for needs an AI of their own (Kea's included AI only sets things up): one question, and
 * "Set one up" opens the chat, whose first card does it. Called once, from App.
 */
export function watchNeedsSetup(): () => void {
  let open = false;
  return api.aiEngine.onNeedsSetup(async ({ words }) => {
    if (open) return;
    open = true;
    const [title, question] = [words.replace(/\s*Set one up now\?$/, ''), 'Set one up now? Kea gets the program and signs you in.'];
    const choice = await ask(title, question, [
      { id: 'no', label: 'Not now' },
      { id: 'yes', label: 'Set one up', primary: true }
    ]).catch(() => 'no');
    open = false;
    if (choice === 'yes') setAssistantOpen(true);
  });
}

// The AI that was chosen when Kea opened. One chosen since (in the picker) connects at once; the one from before
// waits for its button, so nothing opens by itself when Kea starts.
let atOpen: string | undefined;

/** `engine`: the one chosen already when it is a program that isn't ready (it is offered alone). */
export function AiSetup({ engine, onDone }: { engine?: EngineId; onDone?: () => void }) {
  const [picked, setPicked] = useState<EngineId | ''>(engine && PROGRAMS.includes(engine) ? engine : '');
  if (atOpen === undefined) atOpen = engine || '';
  const [started, setStarted] = useState(!!engine && engine !== atOpen);
  const finish = (id: EngineId) => {
    chooseEngine(id);
    void loadEngines(true).then(() => onDone?.());
  };
  return (
    <div className="as-setup" data-testid="ai-setup">
      <Bot size={28} />
      <div className="as-setup-title">{picked ? `Connect ${ENGINE_NAMES[picked].name}` : 'Kea needs an AI of your own'}</div>
      <div className="muted">
        {picked
          ? 'Kea gets the program, signs you in and checks it works. You don’t install or type anything.'
          : 'Everything in Kea runs on your own AI plan. Pick one and Kea sets it up: it gets the program, signs you in or makes the account, and asks you first if a plan has to be bought.'}
      </div>
      <div className="as-setup-actions">
        {picked ? (
          <ConnectRun
            key={picked}
            input={{ engine: picked }}
            label={ENGINE_NAMES[picked].name}
            autoStart={started}
            onDone={() => finish(picked)}
            onSwitch={(to) => (setStarted(true), setPicked(to as EngineId))}
          />
        ) : (
          OFFER.map((o) => (
            <button key={o.id} className="btn primary sm" onClick={() => (setStarted(true), setPicked(o.id))} data-testid={`ai-setup-${o.id}`}>
              {o.button}
            </button>
          ))
        )}
        <button className="btn sm text" onClick={() => (picked && !engine ? setPicked('') : openSettings('assistant'))} data-testid="ai-setup-other">
          {picked && !engine ? 'Choose another' : 'Other ways'}
        </button>
      </div>
    </div>
  );
}
