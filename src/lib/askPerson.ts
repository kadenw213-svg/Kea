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
  /** Kea 0.150: a "Connect" card instead of a question (connect_service): the service, its steps, a secure key box. */
  connect?: ConnectSpec;
  /** Kea 0.185: a "Sign in" card for the Kea browser: the site, a user name box and a password box saved on this PC. */
  login?: { site: string; why?: string };
}
/** What the AI asked the person to connect. The key goes from the card to Kea's encrypted store; the AI only hears the name. */
export interface ConnectSpec {
  /** A key service id (electron/core/connect/keyServices.cjs), e.g. "elevenlabs". */
  service?: string;
  /** An MCP server's address. */
  mcpUrl?: string;
  /** A sign-in Kea has built in ("microsoft"). */
  oauth?: string;
  /** The service's name in words. */
  label: string;
  /** Why it's needed, in the AI's words (one line). */
  why?: string;
  /** The connection name a step looks for, when it's a particular one. */
  name?: string;
  /**
   * A service Kea has no guided setup for (Kea 0.167: "recommend connectors … even paid services like Higgsfield"): a
   * key saved for that one site (credentials addForSite), with the page to get it and how the API takes it.
   */
  site?: { host: string; keyPage?: string; docs?: string; kind?: 'bearer' | 'header' | 'query' | 'key'; headerName?: string; paramName?: string };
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
  // (Only a single question: several are answered in their card. Never a Connect card (Kea 0.150): a key typed in the
  // message box would go to the AI, so it's answered only by the card's own password box. Nor a Sign in card, 0.185.)
  for (let i = items.length - 1; i >= 0; i--) if (items[i].kind === 'ask' && items[i].ask?.state === 'waiting' && !items[i].ask?.questions && !items[i].ask?.connect && !items[i].ask?.login && waiting.has(items[i].id)) return items[i].id;
  return null;
}

/** Show an ask item and wait for its answer (or stop): shared by ask_person and connect_service. */
function waitForAnswer(tabId: string, item: { text: string; ask: AskSpec }, isStopped?: () => boolean): Promise<string | null | (string | null)[] | 'stopped'> {
  const id = uid();
  patchChat(tabId, (c) => ({ items: [...c.items, { id, kind: 'ask', text: item.text, ask: { ...item.ask, state: 'waiting' } }] }));
  return new Promise((resolve) => {
    waiting.set(id, resolve);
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
}

/**
 * The Kea browser asks the person (Kea 0.185): before a click that sends, posts, pays or submits, a question with
 * Allow / Don’t in the chat (not a pop-up); for a site with no saved sign-in, a card that saves the user name and
 * password straight into Kea's encrypted store on this PC (the AI never sees them). The AI can't answer these itself:
 * only the person's click on the card does.
 */
export async function askApproval(tabId: string, what: string, where: string, isStopped?: () => boolean): Promise<boolean> {
  let host = where;
  try {
    host = new URL(where).hostname;
  } catch {}
  const q = `Kea wants to ${what} on ${host}. Allow it?`;
  const answer = await waitForAnswer(tabId, { text: q, ask: { question: q, choices: ['Allow', 'Don’t'], choicesOnly: true } }, isStopped);
  return answer === 'Allow';
}
/** One question with buttons in the chat; the button pressed ('' when stopped or none). */
export async function askChoice(tabId: string, question: string, choices: string[], isStopped?: () => boolean): Promise<string> {
  const answer = await waitForAnswer(tabId, { text: question, ask: { question, choices, choicesOnly: true } }, isStopped);
  return typeof answer === 'string' && answer !== 'stopped' ? answer : '';
}
export async function askLogin(tabId: string, site: string, why: string, isStopped?: () => boolean): Promise<string | null> {
  const q = `Sign in to ${site}`;
  const answer = await waitForAnswer(tabId, { text: q, ask: { question: q, login: { site, ...(why ? { why } : {}) } } }, isStopped);
  return typeof answer === 'string' && answer !== 'stopped' ? answer : null;
}

/**
 * connect_service (Kea 0.150): the AI walks the person through connecting something a task needs (an ElevenLabs key,
 * an MCP server, Microsoft 365). It shows a card in the chat with the exact steps, a button that opens the right page and
 * a password box; the key goes straight from the card to Kea's encrypted store (credentials.cjs), so the AI never sees
 * it. The AI gets back only the connection's name, or that the person skipped it. `env` is handed in (the tests' stand-in).
 */
export interface ConnectEnv {
  services(): Promise<{ id: string; name: string; connName: string; kind: string; group: string }[]>;
  saved(): Promise<{ name: string; kind: string; allowedHosts: string[] }[]>;
  mcpServers(): { url: string; name: string; tools: { name: string }[] }[];
}
export function connectTool(tabId: string, env: ConnectEnv): AssistantTool {
  return {
    name: 'connect_service',
    description:
      'Help the person connect a service a task needs, right here in the chat: an API key (ElevenLabs, OpenAI, Gemini, Runway, Notion, Airtable, Stripe, GitHub, Slack/Discord/Teams webhooks and others), an MCP server by its address, or Microsoft 365. Kea shows a card with the exact steps on that service’s site, a button that opens the right page, what the key looks like, and a secure box: the key goes straight into Kea’s encrypted store and you never see it. Use it whenever a step, tool or pipeline needs a connection that isn’t there, instead of telling the person to go to Settings, and never ask for a key, token or password in the chat or with ask_person. With action "list", see what is connected (names only) and which services Kea knows. You get back the connection’s name once it’s saved (steps use that name), or that the person skipped it.',
    input_schema: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['connect', 'list'], description: 'connect (default): show the card. list: what is connected now.' },
        service: { type: 'string', description: 'The service: its name or id ("ElevenLabs", "openai"), an MCP server address (https://…/mcp), or "Microsoft 365".' },
        why: { type: 'string', description: 'One short line: what it’s for ("for the voice-over step").' },
        name: { type: 'string', description: 'Optional: the connection name a step looks for, if it isn’t the usual one.' },
        site: {
          type: 'object',
          description: 'For a service Kea has no guided setup for (one you researched): its API host ("api.higgsfield.ai"), the page where the person gets a key (keyPage), its API docs (docs), and how the key is sent: kind bearer (Authorization: Bearer, the usual), header (with headerName, e.g. "X-API-Key"), or query (with paramName). Read the docs to get this right. The key is saved for that host only; an HTTP Request step then uses it by the connection name.',
          properties: { host: { type: 'string' }, keyPage: { type: 'string' }, docs: { type: 'string' }, kind: { type: 'string', enum: ['bearer', 'header', 'query'] }, headerName: { type: 'string' }, paramName: { type: 'string' } }
        }
      }
    },
    async run(input: any, isStopped?: () => boolean) {
      const services = await env.services().catch(() => []);
      const saved = await env.saved().catch(() => []);
      if (String(input?.action || '') === 'list') {
        const mcp = env.mcpServers();
        return [`Connected now: ${saved.length ? saved.map((c) => `“${c.name}” (${c.kind === 'oauth' ? 'sign-in' : c.kind === 'address' ? 'webhook' : 'key'}${c.allowedHosts?.length ? `, ${c.allowedHosts.join(', ')}` : ''})`).join('; ') : 'no keys or sign-ins'}.`, `MCP servers: ${mcp.length ? mcp.map((m) => `${m.name} (${m.tools.length} tools)`).join('; ') : 'none'}.`, `Services Kea knows keys for: ${services.map((s) => s.id).join(', ')}.`].join('\n');
      }
      const raw = String(input?.service || '').trim();
      if (!raw) throw new Error('Say which service to connect.');
      const why = String(input?.why || '').trim().slice(0, 200);
      const low = raw.toLowerCase().replace(/[^a-z0-9.]+/g, '');
      let spec: ConnectSpec | null = null;
      if (/^https?:\/\//i.test(raw)) {
        const known = env.mcpServers().find((m) => m.url.replace(/\/+$/, '').toLowerCase() === raw.replace(/\/+$/, '').toLowerCase());
        if (known) return `Already connected: the MCP server ${known.name} (${known.tools.length} tools). Its tools are in the step list under “Your MCP tools”.`;
        let host = raw;
        try {
          host = new URL(raw).host;
        } catch {
          throw new Error('That address isn’t valid.');
        }
        spec = { mcpUrl: raw, label: host, ...(why ? { why } : {}) };
      } else if (/microsoft|outlook|office|m365|365/.test(low)) {
        const has = saved.find((c) => c.kind === 'oauth' && c.allowedHosts.includes('graph.microsoft.com'));
        if (has) return `Already connected: “${has.name}” (Microsoft 365 sign-in).`;
        spec = { oauth: 'microsoft', label: 'Microsoft 365', ...(why ? { why } : {}) };
      } else {
        const svc = services.find((s) => s.id === low) || services.find((s) => s.name.toLowerCase().replace(/[^a-z0-9.]+/g, '') === low) || services.find((s) => s.name.toLowerCase().replace(/[^a-z0-9.]+/g, '').startsWith(low) || low.startsWith(s.id));
        const site = input?.site && typeof input.site === 'object' ? input.site : null;
        const host = String(site?.host || '').trim().replace(/^https?:\/\//i, '').replace(/\/.*$/, '').toLowerCase();
        if (!svc && site && /^[a-z0-9.-]+\.[a-z]{2,}$/.test(host)) {
          const want = String(input?.name || '').trim() || `${raw} API key`;
          const has = saved.find((c) => c.name.toLowerCase() === want.toLowerCase());
          if (has) return `Already connected: “${has.name}” (${has.allowedHosts.join(', ')}).`;
          const url = (u: unknown) => (/^https:\/\//i.test(String(u || '')) ? String(u).slice(0, 400) : undefined);
          const kind = site.kind === 'header' || site.kind === 'query' ? site.kind : 'bearer';
          spec = { label: raw.slice(0, 60), name: want.slice(0, 80), ...(why ? { why } : {}), site: { host, keyPage: url(site.keyPage), docs: url(site.docs), kind, ...(kind === 'header' ? { headerName: String(site.headerName || 'X-API-Key').slice(0, 60) } : {}), ...(kind === 'query' ? { paramName: String(site.paramName || 'api_key').slice(0, 60) } : {}) } };
        }
        if (!svc && !spec) throw new Error(`Kea has no guided setup for “${raw}”. Services it knows: ${services.map((s) => s.id).join(', ')}. For another service, call again with \`site\` (its API host, key page, docs, and how the key is sent) after reading its API docs, and Kea saves a key for that site.`);
        if (svc) {
          const want = String(input?.name || '').trim() || svc.connName;
          const has = saved.find((c) => c.name.toLowerCase() === want.toLowerCase());
          if (has && svc.kind !== 'address') return `Already connected: “${has.name}” (${svc.name}). Steps find it by that name.`;
          spec = { service: svc.id, label: svc.name, ...(why ? { why } : {}), ...(input?.name ? { name: String(input.name).trim().slice(0, 80) } : {}) };
        }
      }
      if (!spec) throw new Error('Say which service to connect.');
      const answer = await waitForAnswer(tabId, { text: `Connect ${spec.label}`, ask: { question: `Connect ${spec.label}`, connect: spec } }, isStopped);
      if (answer === 'stopped') return 'Not connected: the person stopped the chat.';
      if (answer === null || Array.isArray(answer)) return `The person skipped connecting ${spec.label}. Don’t ask again in this conversation; say what won’t work without it.`;
      return `Connected: ${answer}. Steps that use ${spec.label} find it by that name. You never see the key.`;
    }
  } as AssistantTool;
}

export function askTool(tabId: string): AssistantTool {
  return {
    name: 'ask_person',
    description:
      'Ask the person right here in the chat and wait for the answer. Use it whenever you need something only they know or a decision that is theirs: a web address (their GitHub repo, a site), an email address, which sheet or folder, a name, a date, or a choice between options while designing or brainstorming. Prefer it to guessing, to leaving comments or placeholders in the document for questions, and to running a pipeline that would fail for a missing value. Never ask what you can look up or safely assume. Ask everything you need in one call: one question, or `questions` with at most 3 short ones; give `choices` where there are a few likely answers, your recommendation first. Skipped means use a sensible default and say so. Never ask for passwords, API keys or card numbers: to connect a service, use connect_service, which takes the key safely without you seeing it.',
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
