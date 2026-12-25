// Voice everywhere (docs/contracts/stage19.md): one switch and one key.
// - Voice on (the button in the header and in every window Kea opens, or Ctrl+Alt+V): Kea listens until it is turned
//   off, and what is said goes to the chat (or is typed where the cursor is, when voice is set to type).
// - Hold to talk (Ctrl+Space unless changed): what is said while the key is down goes to the chat when it comes up,
//   whether voice is on or not.
// The keys and the other windows' buttons come through window.api.voice (electron/core/voice).
import { api } from '../../lib/api';
import { toast } from '../../store';
import { setting } from '../settings';
import { closeMic, hearAudio, hearText, holdEnd, holdStart, isHolding, isStandIn, onHeard, onIdle, openMic, setStandIn, setVad } from './engine';
import { useVoice, voice } from './store';
import { onStopListening, quiet, sayToKea, watchJobs } from './talk';
import { isHoldKey } from './text';
import { typeHeard, watchCursor } from './typing';

export { useVoice } from './store';
export { refreshVoiceModels } from './engine';

/** Voice needs the person in this window (the one-time download, the microphone's permission): bring it forward. */
const needsPerson = (away?: boolean) => {
  if (away || !document.hasFocus()) void api.voice?.front();
};

/** Turn voice on. `mode`: talk to Kea, or type where the cursor is (left out: what Settings → Voice says). */
export async function turnOn(o: { mode?: 'talk' | 'type'; away?: boolean } = {}) {
  const mode = o.mode || (setting('voice.to') === 'type' ? 'type' : 'talk');
  voice().set({ mode });
  if ((await openMic()) !== 'ok') return needsPerson(o.away);
  setVad(true);
  watchCursor(mode === 'type');
  voice().set({ on: true });
}

export function turnOff() {
  setVad(false);
  watchCursor(false);
  quiet();
  if (!isHolding()) closeMic();
  const s = voice();
  s.set({ on: false, ...(s.status === 'setup' || s.status === 'error' ? { status: 'off', error: '' } : {}) });
}

/** The button and Ctrl+Alt+V. `away`: pressed in another of Kea's windows. */
export function toggleVoice(o: { away?: boolean } = {}) {
  const s = voice();
  if (s.status === 'loading') return;
  // (The download card is showing: the button puts it away again.)
  if (s.on || s.status === 'setup') return turnOff();
  void turnOn(o);
}

/** Voice typing (a document's menu): Kea types what is said where the cursor is, until it is turned off. */
export function toggleTyping() {
  const s = voice();
  if (s.on && s.mode === 'type') return turnOff();
  if (!s.on) return void turnOn({ mode: 'type' });
  s.set({ mode: 'type' });
  watchCursor(true);
}

let wantHold = false;
/** The hold-to-talk key went down or came up. `cancel`: it turned out to be part of a shortcut. */
export async function hold(down: boolean, cancel = false) {
  if (down) {
    if (wantHold) return;
    wantHold = true;
    quiet();
    voice().set({ holding: true });
    const r = await openMic();
    if (r !== 'ok') {
      wantHold = false;
      voice().set({ holding: false });
      return needsPerson();
    }
    // (Let go before the microphone was open: nothing was heard.)
    if (!wantHold) return void (!voice().on && closeMic());
    holdStart();
    return;
  }
  if (!wantHold) return;
  wantHold = false;
  voice().set({ holding: false });
  holdEnd(cancel);
  // (Voice is off: the microphone was only open while the key was down. What was said is still being turned into text.)
  if (!voice().on) closeMic();
}

let started = false;
/** Once, when the window starts: listen for the keys and the other windows' buttons, and say what voice is doing. */
export function initVoice() {
  if (started) return;
  started = true;
  onHeard((h) => {
    const s = voice();
    if (!h.held && s.mode === 'type') {
      if (typeHeard(h.text, h.seconds) === 'stop') turnOff();
      return;
    }
    void sayToKea(h.text, h.seconds, h.held);
  });
  onIdle(() => {
    turnOff();
    toast('Voice turned itself off after a long silence.');
  });
  onStopListening(turnOff);
  watchJobs();
  // What the other windows' buttons show.
  let sent = '';
  const tell = (s = voice()) => {
    const shown = { on: s.on, status: s.status, mode: s.mode, holding: s.holding };
    const key = JSON.stringify(shown);
    if (key === sent) return;
    sent = key;
    void api.voice?.state(shown).catch(() => {});
  };
  useVoice.subscribe(tell);
  // (The main process leaves the held key to the page, or its key-up would never come: here it is kept from Kea's own
  // editors and boxes, so holding it types nothing and starts nothing.)
  const mine = (e: KeyboardEvent) => {
    if (!isHoldKey(setting('voice.hotkey'), e) || (e.type === 'keyup' && !wantHold)) return;
    e.preventDefault();
    e.stopImmediatePropagation();
  };
  window.addEventListener('keydown', mine, true);
  window.addEventListener('keyup', mine, true);
  api.voice?.onCmd((cmd) => (cmd.type === 'toggle' ? toggleVoice({ away: cmd.away }) : void hold(cmd.down, cmd.cancel)));
  void api.voice
    ?.hello()
    .then(() => ((sent = ''), tell()))
    .catch(() => {});
  // The one-time download of the speech model: voice starts as soon as it is there.
  api.speech?.onDownload?.((m) => {
    const s = voice();
    s.set({ models: s.models.map((y) => (y.id === m.id ? m : y)) });
    if (m.installed && !m.download && m.id === String(setting('voice.model') || 'base') && s.status === 'setup') {
      s.set({ status: 'off' });
      void turnOn();
    }
  });
}

/**
 * For tests and the walk: a stand-in for the microphone and the speech model. `standIn(true)`: turning voice on
 * opens no microphone and loads no model. `say(text)`: this was said (`held`: with the key down). `hear(audio)`: real
 * audio through the real speech model.
 */
(window as any).__keaVoice = {
  standIn: (on = true) => setStandIn(on),
  isStandIn,
  say: (text: string, o: { held?: boolean; seconds?: number } = {}) => hearText(text, !!o.held, o.seconds ?? 4),
  hear: (audio: Float32Array, held = false) => hearAudio(audio, held),
  type: (text: string, seconds = 5) => typeHeard(text, seconds),
  toggle: toggleVoice,
  hold,
  state: () => {
    const { set: _set, models: _models, ...s } = voice();
    return s;
  }
};
