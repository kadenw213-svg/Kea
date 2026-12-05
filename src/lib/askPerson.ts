// The AI asks the person something right in the chat (Kea 0.137): a question with an answer box, or a few choices,
// and waits for the answer. For anything only the person knows (their GitHub address, which sheet, a name, a choice
// between options), instead of guessing, leaving a comment in the document, or running a pipeline to watch it fail.
// The tool is shared by every chat with a person in it (not a pipeline step's hidden chat), on Kea's AI, an API key or
// the person's own Claude plan (where it comes over Kea's MCP connection like the other tools).
import { uid } from './util';
import { patchChat } from '../components/assistant/assistantStore';
import type { AssistantTool } from '../store';

export interface AskSpec {
  question: string;
  /** Up to 6 short choices to click; the answer box stays too unless `choicesOnly`. */
  choices?: string[];
  choicesOnly?: boolean;
  /** Example text in the answer box ("https://github.com/you/repo"). */
  placeholder?: string;
  /** The person's answer once given (or null: they skipped it). */
  answer?: string | null;
  state?: 'waiting' | 'answered' | 'skipped';
}

const waiting = new Map<string, (answer: string | null) => void>();
const MAX_WAIT_MS = 25 * 60_000;

/** A question's spec made safe: plain text, sensible lengths. */
export function cleanAsk(input: any): AskSpec | null {
  const question = String(input?.question ?? '').trim().slice(0, 600);
  if (!question) return null;
  const choices = Array.isArray(input?.choices) ? input.choices.map((c: any) => String(c ?? '').trim().slice(0, 80)).filter(Boolean).slice(0, 6) : [];
  const out: AskSpec = { question };
  if (choices.length) out.choices = [...new Set<string>(choices)];
  if (choices.length && input?.choicesOnly === true) out.choicesOnly = true;
  const ph = String(input?.placeholder ?? '').trim().slice(0, 120);
  if (ph) out.placeholder = ph;
  return out;
}

/** What goes back to the AI. */
export function askResult(answer: string | null, stopped = false): string {
  if (stopped) return 'Not answered: the person stopped the chat.';
  if (answer === null) return 'The person skipped this question. Carry on without it, or say what you need and why in your reply.';
  return `The person answered: ${answer}`;
}

/** The person answered (or skipped, with null). */
export function answerAsk(tabId: string, itemId: string, answer: string | null) {
  const a = answer === null ? null : String(answer).trim().slice(0, 4000);
  patchChat(tabId, (c) => ({ items: c.items.map((i) => (i.id === itemId && i.ask ? { ...i, ask: { ...i.ask, answer: a, state: a === null ? 'skipped' : 'answered' } } : i)) }));
  const done = waiting.get(itemId);
  waiting.delete(itemId);
  done?.(a);
}
/** Whether a question is still waiting in this chat (the message box then answers it). */
export function openAsk(items: { id: string; kind: string; ask?: AskSpec }[]): string | null {
  for (let i = items.length - 1; i >= 0; i--) if (items[i].kind === 'ask' && items[i].ask?.state === 'waiting' && waiting.has(items[i].id)) return items[i].id;
  return null;
}

export function askTool(tabId: string): AssistantTool {
  return {
    name: 'ask_person',
    description:
      'Ask the person a question right here in the chat and wait for the answer. Use it whenever you need something only they know or a decision that is theirs: a web address (their GitHub repo, a site), an email address, which sheet or folder, a name, a date, or a choice between a few options while designing or brainstorming. Prefer it to guessing, to leaving comments or placeholders in the document for questions, and to running a pipeline that would fail for a missing value. Ask one short, specific question at a time; give `choices` when there are a few likely answers. Never ask for passwords, API keys or card numbers: point the person to the place in Kea where those are stored safely instead.',
    input_schema: {
      type: 'object',
      properties: {
        question: { type: 'string', description: 'One short question, in plain words.' },
        choices: { type: 'array', items: { type: 'string' }, description: 'Optional: up to 6 short answers to click.' },
        choicesOnly: { type: 'boolean', description: 'Only the choices (no answer box).' },
        placeholder: { type: 'string', description: 'Optional example answer shown in the box, like https://github.com/you/repo' }
      },
      required: ['question']
    },
    async run(input: any, isStopped?: () => boolean) {
      const spec = cleanAsk(input);
      if (!spec) throw new Error('Give a question to ask.');
      const id = uid();
      patchChat(tabId, (c) => ({ items: [...c.items, { id, kind: 'ask', text: spec.question, ask: { ...spec, state: 'waiting' } }] }));
      const answer = await new Promise<string | null | 'stopped'>((resolve) => {
        waiting.set(id, resolve);
        // (Stopping the chat, or nobody answering for a long while, ends the wait.)
        const t0 = Date.now();
        const tick = setInterval(() => {
          if (!waiting.has(id)) return clearInterval(tick);
          if (isStopped?.() || Date.now() - t0 > MAX_WAIT_MS) {
            clearInterval(tick);
            waiting.delete(id);
            patchChat(tabId, (c) => ({ items: c.items.map((i) => (i.id === id && i.ask ? { ...i, ask: { ...i.ask, state: 'skipped' } } : i)) }));
            resolve('stopped');
          }
        }, 500);
      });
      return askResult(answer === 'stopped' ? null : answer, answer === 'stopped');
    }
  } as AssistantTool;
}
