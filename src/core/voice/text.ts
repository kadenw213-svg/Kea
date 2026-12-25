// Voice's rules about words (docs/contracts/stage19.md), with nothing of the app in them: cleaning what the speech
// model heard, the spoken commands, the optional "Kea, …" at the start, and making an answer fit to be read aloud.

const FILLERS = /\b(um+|uh+|erm+|hmm+|mm+)\b[,.]?\s*/gi;
// What Whisper writes for silence, a cough or a keyboard: never something the person said.
const NOT_SPEECH = /^(thank you( very much)?( for watching)?[.!]?|thanks for watching[.!]?|you[.!]?|bye[.!]?|\.+|\W*)$/i;

/** What was heard, tidied: no "[music]" or "(coughs)", no "um", and nothing at all for a short noise. */
export function clean(text: string, seconds: number, fillers = true): string {
  let t = String(text || '')
    .replace(/\[[^\]]*\]|\([^)]*\)|\*[^*]*\*/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (fillers) t = t.replace(FILLERS, '').trim();
  if (seconds < 2.5 && NOT_SPEECH.test(t)) return '';
  return /[a-z0-9\u00C0-\uFFFF]/i.test(t) ? t : '';
}

export type TypeCmd = { cmd: 'line' | 'para' | 'stop' };
/** While Kea types what is said: the text split around "new line", "new paragraph" and "stop listening". */
export function typingParts(text: string, commands = true): (string | TypeCmd)[] {
  if (!commands) return [text];
  const out: (string | TypeCmd)[] = [];
  const re = /\b(new paragraph|next paragraph|new line|next line|stop listening|stop voice typing)\b[.,!]?/gi;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index).trim());
    const w = m[1].toLowerCase();
    out.push({ cmd: w.includes('paragraph') ? 'para' : w.includes('line') ? 'line' : 'stop' });
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last).trim());
  return out.filter((p) => p !== '');
}

/**
 * While the person talks to Kea: the few things voice does itself, when they are all that was said. 'off': stop
 * listening. 'quiet': stop reading the answer aloud. Everything else is for the chat.
 */
export function talkCommand(text: string): 'off' | 'quiet' | null {
  const t = String(text || '')
    .toLowerCase()
    .replace(/[^a-z' ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^(please |kea |hey kea |ok kea |okay kea )+/, '')
    .replace(/( please| kea)+$/, '');
  if (/^(stop listening|turn (the )?voice off|turn off (the )?voice|voice off|stop voice)$/.test(t)) return 'off';
  if (/^(stop talking|be quiet|quiet|shush|stop reading|stop speaking)$/.test(t)) return 'quiet';
  return null;
}

// "Kea" as the speech model spells it.
const NAME = /^(?:(?:hey|hi|ok|okay|yo)[\s,]+)?(?:kea|kia|kiya|keya|kaya|kiah|key[\s-]?a)\b[\s,.!?:;-]*/i;
/** With "Only when I say Kea first" on: what came after the name, or null when it wasn't said to Kea. */
export function afterName(text: string): string | null {
  const m = NAME.exec(String(text || '').trim());
  if (!m) return null;
  const rest = String(text).trim().slice(m[0].length).trim();
  return rest ? rest[0].toUpperCase() + rest.slice(1) : null;
}

/**
 * An answer as it is read aloud: no code, tables, links or markdown marks, and at most about `max` characters, cut at
 * the end of a sentence. The whole answer is in the chat.
 */
export function forSpeech(text: string, max = 420): string {
  const t = String(text || '')
    .replace(/```[\s\S]*?(```|$)/g, ' ')
    .replace(/^\s*\|.*\|\s*$/gm, ' ')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\bhttps?:\/\/\S+/gi, 'a link')
    .replace(/^\s{0,3}(#{1,6}|>|[-*+]|\d+[.)])\s+/gm, '')
    .replace(/[*_`~]+/g, '')
    .trim()
    .replace(/\s*\n+\s*/g, '. ')
    .replace(/([.!?:;,])\s*\.\s/g, '$1 ')
    .replace(/\s+/g, ' ')
    .trim();
  if (t.length <= max) return t;
  const sentences = t.match(/[^.!?]+[.!?]+(\s|$)|[^.!?]+$/g) || [t];
  let out = '';
  for (const s of sentences) {
    if (out && out.length + s.length > max) break;
    out += s;
  }
  return out.trim().slice(0, max * 2);
}

/**
 * Sent with a message that was spoken (one line in front of the person's words; never shown in the chat). `aloud`:
 * Kea reads the answer out, so it has to be short.
 */
export const spokenHint = (aloud: boolean) =>
  `[Said out loud: the person is talking to Kea by voice, and a word may have been misheard, so read it for what they most likely meant.${
    aloud ? ' Kea reads your answer aloud: answer in one to three short plain sentences, with no lists, tables, headings, code or links.' : ' Keep your answer short.'
  } Do the work with your tools, hand anything long to a background job, and pass a change for a running job on with job_send. Say only what was done, or what you need from them.]`;

/** The keys that can be held to talk, as Settings names them (the same list as electron/core/voice/hotkey.cjs). */
export const HOLD_KEYS: { value: string; label: string; code?: string; ctrl?: boolean; shift?: boolean }[] = [
  { value: 'Ctrl+Space', label: 'Ctrl+Space', code: 'Space', ctrl: true },
  { value: 'Ctrl+Shift+Space', label: 'Ctrl+Shift+Space', code: 'Space', ctrl: true, shift: true },
  { value: 'Ctrl+`', label: 'Ctrl+`', code: 'Backquote', ctrl: true },
  { value: 'RightCtrl', label: 'The right Ctrl key' },
  { value: 'RightAlt', label: 'The right Alt key' },
  { value: 'F8', label: 'F8', code: 'F8' },
  { value: 'F9', label: 'F9', code: 'F9' },
  { value: 'Pause', label: 'Pause', code: 'Pause' },
  { value: 'off', label: 'None' }
];
/**
 * Whether a key event in Kea's own window is the hold-to-talk key (or its repeat, or its coming up): Kea's editors
 * must not act on it. A key held by itself (right Ctrl) is a modifier and does nothing in a page anyway.
 */
export function isHoldKey(key: unknown, e: { code: string; ctrlKey: boolean; shiftKey: boolean; altKey: boolean; type?: string }): boolean {
  const k = HOLD_KEYS.find((x) => x.value === String(key || 'Ctrl+Space'));
  if (!k?.code || e.code !== k.code) return false;
  // (Coming up, the modifier may already be let go.)
  return e.type === 'keyup' || (e.ctrlKey === !!k.ctrl && e.shiftKey === !!k.shift && !e.altKey);
}
/** How the key is named in a sentence ("hold Ctrl+Space"); '' when holding to talk is off. */
export function holdKeyLabel(key: unknown): string {
  const k = HOLD_KEYS.find((x) => x.value === String(key || 'Ctrl+Space')) || HOLD_KEYS[0];
  return k.value === 'off' ? '' : k.label.replace(/^The /, 'the ');
}
