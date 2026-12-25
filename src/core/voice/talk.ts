// Talking to Kea (docs/contracts/stage19.md): what was said goes into the same one chat a typed message goes into,
// with every tool; "take me to …" goes through the list of everything Kea can open (Stage 18) with no AI; what is
// said while a job runs reaches it the way a typed change of mind does (the chat's AI passes it on with job_send);
// and Kea reads its answer aloud.
import { api } from '../../lib/api';
import { jobs } from '../../lib/api/jobs';
import { ask } from '../../lib/assistant';
import { activeSpaceName } from '../../lib/spaces';
import { toast, useTabs } from '../../store';
import { chatOf, NOT_A_FILE, useAssistant, type ChatItem } from '../chat/store';
import { newChatTab, whenReady } from '../chat/keep';
import { goBySaying } from '../goto/go';
import { setting } from '../settings';
import { setMuted } from './engine';
import { voice } from './store';
import { afterName, clean, forSpeech, talkCommand } from './text';

// ---------- Kea's voice ----------
let speaking = 0;
const speakOn = () => setting('voice.speak') !== false;

/** Read a line aloud with the Windows voice chosen in Settings. While it is read, the microphone is not listened to. */
export async function speak(text: string) {
  if (!speakOn()) return;
  const line = forSpeech(text);
  if (!line) return;
  const mine = ++speaking;
  setMuted(true);
  try {
    await api.tts.speak(line, String(setting('voice.speakVoice') || ''), Number(setting('voice.speakRate')) || 0);
  } catch {}
  // (A moment more: the room is still ringing with Kea's last word.)
  if (mine === speaking) setTimeout(() => mine === speaking && setMuted(false), 300);
}
/** Stop reading aloud. */
export function quiet() {
  speaking++;
  setMuted(false);
  void api.tts.stop().catch(() => {});
}

// ---------- Which chat ----------
let last = ''; // the chat voice last talked in
let lastAt = 0;
// How long a spoken conversation counts as still under way once the person has left its chat for a place.
const STILL_TALKING_MS = 10 * 60_000;

/**
 * The chat what is said goes to: the chat in front; a file's own chat when a file is in front; on a place or a pack's
 * screen, the chat voice last talked in, while it is open and either still working or talked to in the last ten
 * minutes (the person is guiding that work). '' when there is none: a new chat is started.
 */
export function chatInFront(): string {
  const { tabs, activeId, split } = useTabs.getState();
  const kind = (id: string) => tabs.find((t) => t.id === id)?.kind;
  // (A chat showing the file it works on beside it: the chat, whichever side was clicked last.)
  if (split && (split.left === activeId || split.right === activeId)) {
    const c = [split.left, split.right].find((id) => kind(id) === 'chat');
    if (c) return c;
  }
  const k = kind(activeId);
  if (k && (k === 'chat' || !NOT_A_FILE.has(k))) return activeId;
  if (!last || !tabs.some((t) => t.id === last)) return '';
  return chatOf(last).busy || Date.now() - lastAt < STILL_TALKING_MS ? last : '';
}

// ---------- The answer, read aloud ----------
// Chats with a spoken message under way: where their answer starts, and the questions already read out.
const waiting = new Map<string, { from: number; read: Set<string> }>();
let watching = false;

/** What to read of a finished turn: the AI's last words; "Opened …" when Kea just went somewhere; that it failed. */
export function replyOf(items: ChatItem[]): string {
  const said = [...items].reverse().find((i) => i.kind === 'assistant' && i.text.trim());
  if (said) return said.text;
  const went = [...items].reverse().find((i) => i.kind === 'added' && /^Opened /.test(i.text));
  if (went) return `${went.text}.`;
  return items.some((i) => i.kind === 'error') ? 'That didn’t work. The reason is in the chat.' : '';
}

function watchReplies() {
  if (watching) return;
  watching = true;
  useAssistant.subscribe((s) => {
    for (const [tab, w] of waiting) {
      const c = s.chats[tab];
      if (!c) {
        waiting.delete(tab);
        continue;
      }
      const items = c.items.slice(w.from);
      // (A question the AI asks in the middle of its work is read out when it appears: the run waits for the answer.)
      for (const i of items) {
        if (i.kind !== 'ask' || !i.ask?.question || i.ask.state === 'answered' || i.ask.state === 'skipped' || w.read.has(i.id)) continue;
        w.read.add(i.id);
        void speak(i.ask.question);
      }
      if (c.busy) continue;
      waiting.delete(tab);
      const line = replyOf(items);
      if (line) void speak(line);
    }
  });
}

function send(chat: string, text: string) {
  last = chat;
  lastAt = Date.now();
  watchReplies();
  const from = chatOf(chat).items.length;
  // (A chat already answering: what is said goes into the run under way, and the answer that ends it is read out.)
  if (!waiting.has(chat)) waiting.set(chat, { from, read: new Set() });
  void ask(chat, text, { spoken: true });
}

let turnOff: () => void = () => {};
/** How "stop listening" turns voice off (index.ts gives it). */
export const onStopListening = (fn: () => void) => void (turnOff = fn);

/**
 * Something was said to Kea. `held`: the hold-to-talk key was down, so it was meant for Kea whatever "Only when I
 * say Kea first" says. → what became of it (for tests).
 */
export async function sayToKea(raw: string, seconds = 4, held = false): Promise<'nothing' | 'off' | 'quiet' | 'went' | 'chat' | 'new-chat'> {
  let text = clean(raw, seconds, setting('voice.filterFillers') !== false);
  if (!text) return 'nothing';
  if (!held && setting('voice.wake') === true) {
    const rest = afterName(text);
    if (rest === null) return 'nothing';
    text = rest;
  }
  const cmd = talkCommand(text);
  if (cmd === 'off') return turnOff(), 'off';
  if (cmd === 'quiet') return quiet(), 'quiet';
  // (The person is talking: Kea stops.)
  if (speaking && voice().status === 'speaking') quiet();
  const chat = chatInFront();
  if (chat) return send(chat, text), 'chat';
  // A place or a pack's screen is in front. "Take me to …" needs no chat: the list answers and Kea goes.
  const went = await goBySaying(text).catch(() => null);
  if (went) {
    toast(`Opened ${went.title}`);
    void speak(`Opened ${went.title}.`);
    return 'went';
  }
  // Anything else starts a chat in the picked workspace, as the message box under the place does.
  const id = newChatTab(activeSpaceName());
  whenReady(id, () => send(id, text));
  return 'new-chat';
}

// ---------- Background jobs, out loud ----------
/** With voice on, a job's question and its ending are read out (their lines are in the chat as always). */
export function watchJobs(): () => void {
  return jobs.onEvent((ev) => {
    // (Only the jobs a chat started: a pack's own background work stays quiet.)
    if (!voice().on || voice().mode !== 'talk' || !ev?.job?.chat) return;
    const title = ev.job.title || 'A background job';
    if (ev.type === 'question') void speak(`${title} asks: ${ev.job.question?.text || ev.text || ''}`);
    else if (ev.type === 'done') void speak(`${title} is done.`);
    else if (ev.type === 'failed') void speak(`${title} didn’t finish. The reason is in the chat.`);
  });
}

/** For tests: as if nothing had been said yet. */
export const _test = {
  reset: (o: { lastAt?: number } = {}) => {
    if (o.lastAt !== undefined) return void (lastAt = o.lastAt);
    last = '';
    lastAt = 0;
    waiting.clear();
  }
};
