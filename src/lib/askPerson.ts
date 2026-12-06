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
  /** Kea 0.137: up to 3 questions asked together (the first is also `question`); `answers` line up with them. */
  questions?: AskQ[];
  answers?: (string | null)[];
}
export interface AskQ {
  question: string;
  choices?: string[];
  choicesOnly?: boolean;
  placeholder?: string;
}

const waiting = new Map<string, (answer: string | null) => void>();
const MAX_WAIT_MS = 25 * 60_000;

/** A question's spec made safe: plain text, sensible lengths. */
export function cleanAsk(input: any): AskSpec | null {
  // (Several questions at once: the list, at most 3; each cleaned like a single one.)
  if (Array.isArray(input?.questions) && input.questions.length) {
    const qs = input.questions.map((q: any) => cleanOne(q)).filter(Boolean).slice(0, 3) as AskQ[];
    if (!qs.length) return null;
    if (qs.length === 1) return qs[0];
    return { question: qs[0].question, questions: qs };
  }
  return cleanOne(input);
}
function cleanOne(input: any): AskSpec | null {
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

/** What goes back to the AI for several questions: each with its answer (or skipped). */
export function askResults(qs: AskQ[], answers: (string | null)[] | null, stopped = false): string {
  if (stopped) return 'Not answered: the person stopped the chat.';
  if (!answers) return 'The person skipped these questions. Use sensible defaults, and say which you chose.';
  return `The person answered:\n${qs.map((q, i) => `${i + 1}. ${q.question} → ${answers[i] ? answers[i] : '(skipped: use a sensible default and say so)'}`).join('\n')}`;
}

/** What goes back to the AI. */
export function askResult(answer: string | null, stopped = false): string {
  if (stopped) return 'Not answered: the person stopped the chat.';
  if (answer === null) return 'The person skipped this question. Carry on without it, or say what you need and why in your reply.';
  return `The person answered: ${answer}`;
}

/** The person answered (or skipped, with null). Several questions: a list of answers, one per question. */
export function answerAsk(tabId: string, itemId: string, answer: string | null | (string | null)[]) {
  const one = (x: string | null | undefined) => (x == null || !String(x).trim() ? null : String(x).trim().slice(0, 4000));
  const list = Array.isArray(answer) ? answer.map(one) : null;
  const a = list ? (list.some(Boolean) ? list.map((x) => x || '').join(' · ') : null) : one(answer as string | null);
  patchChat(tabId, (c) => ({ items: c.items.map((i) => (i.id === itemId && i.ask ? { ...i, ask: { ...i.ask, answer: a, ...(list ? { answers: list } : {}), state: a === null ? 'skipped' : 'answered' } } : i)) }));
  const done = waiting.get(itemId);
  waiting.delete(itemId);
  done?.(list ? (a === null ? null : (list as any)) : a);
}
/** Whether a question is still waiting in this chat (the message box then answers it). */
export function openAsk(items: { id: string; kind: string; ask?: AskSpec }[]): string | null {
  // (Only a single question: several are answered in their card.)
  for (let i = items.length - 1; i >= 0; i--) if (items[i].kind === 'ask' && items[i].ask?.state === 'waiting' && !items[i].ask?.questions && waiting.has(items[i].id)) return items[i].id;
  return null;
}

export function askTool(tabId: string): AssistantTool {
  return {
    name: 'ask_person',
    description:
      'Ask the person right here in the chat and wait for the answer. Use it whenever you need something only they know or a decision that is theirs: a web address (their GitHub repo, a site), an email address, which sheet or folder, a name, a date, or a choice between options while designing or brainstorming. Prefer it to guessing, to leaving comments or placeholders in the document for questions, and to running a pipeline that would fail for a missing value. Never ask what you can look up or safely assume. Ask everything you need in ONE call: one question, or `questions` with at most 3 short ones; give `choices` where there are a few likely answers, your recommendation first. Skipped means use a sensible default and say so. Never ask for passwords, API keys or card numbers: point the person to the place in Kea where those are stored safely instead.',
    input_schema: {
      type: 'object',
      properties: {
        question: { type: 'string', description: 'One short question, in plain words.' },
        choices: { type: 'array', items: { type: 'string' }, description: 'Optional: up to 6 short answers to click.' },
        choicesOnly: { type: 'boolean', description: 'Only the choices (no answer box).' },
        placeholder: { type: 'string', description: 'Optional example answer shown in the box, like https://github.com/you/repo' },
        questions: {
          type: 'array',
          description: 'Instead of one question: 2 or 3 asked together, each { question, choices?, choicesOnly?, placeholder? }.',
          items: { type: 'object', properties: { question: { type: 'string' }, choices: { type: 'array', items: { type: 'string' } }, choicesOnly: { type: 'boolean' }, placeholder: { type: 'string' } }, required: ['question'] }
        }
      }
    },
    async run(input: any, isStopped?: () => boolean) {
      const spec = cleanAsk(input);
      if (!spec) throw new Error('Give a question to ask.');
      const id = uid();
      patchChat(tabId, (c) => ({ items: [...c.items, { id, kind: 'ask', text: spec.question, ask: { ...spec, state: 'waiting' } }] }));
      const answer = await new Promise<string | null | (string | null)[] | 'stopped'>((resolve) => {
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
      if (spec.questions) return askResults(spec.questions, answer === 'stopped' || answer === null ? null : (answer as (string | null)[]), answer === 'stopped');
      return askResult(answer === 'stopped' ? null : (answer as string | null), answer === 'stopped');
    }
  } as AssistantTool;
}
