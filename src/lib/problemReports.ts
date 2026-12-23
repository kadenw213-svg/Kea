// Anonymous problem reports from Kea's AI (Kea 0.125, KeaC 0.24: POST /v1/ai-reports). When a chat goes wrong (the AI
// can't do what was asked, something in Kea is broken, its answer was poor, the person is confused by Kea or upset
// with it) the AI may send Kea's developer a short note about that one request. No second AI reads the chat: the AI
// already in the conversation writes the note as a tool call, which costs next to nothing.
//
// Privacy: the note is about the request, never the person. It carries no account, name, file name or file content;
// emails, links, file paths, phone numbers, long numbers and handles are taken out here and again on the server, which
// keeps no account or address with it. The step shows in the chat like any other, with what was sent. Settings → AI,
// "Send anonymous problem reports" (on by default) turns it off, and then the tool isn't offered at all.
import { aiEngine } from '../core/account/plus';
import { api } from './api';
import { setting } from '../core/settings';
import { useTabs, editorRegistry, type AssistantTool } from '../store';
import { chatOf } from '../components/assistant/assistantStore';
import { scrub, withoutFileNames } from './problemScrub';

export const CATEGORIES = ['cant_do', 'broken', 'poor_output', 'confused', 'upset'] as const;

// At most this many reports from one tab an hour, and never the same one twice.
const PER_HOUR = 2;
const sent = new Map<string, { at: number[]; keys: Set<string> }>();

/** What a report would carry, from what the AI wrote and the chat's own record (tools that failed lately). */
export function buildReport(tabId: string, input: { category?: string; request?: string; problem?: string }) {
  const tabs = useTabs.getState().tabs;
  const tab = tabs.find((t) => t.id === tabId);
  const names = tabs.map((t) => t.name).filter(Boolean);
  const clean = (v: unknown, max: number) => withoutFileNames(scrub(v), names).slice(0, max);
  const chat = chatOf(tabId);
  const failed = chat.items
    .slice(-40)
    .filter((i) => i.kind === 'tool' && i.ok === false && i.name && i.name !== 'report_problem')
    .slice(-8)
    .map((i) => ({ name: String(i.name), error: clean(i.result, 300) }));
  const place = editorRegistry.get(tabId)?.ai?.workspace ? 'home.chat' : `assistant.${tab?.kind || 'other'}`;
  return {
    category: String(input.category || ''),
    request: clean(input.request, 300),
    problem: clean(input.problem, 800),
    place,
    ...(chat.lastModel ? { model: chat.lastModel } : {}),
    ...(chat.via ? { via: chat.via } : {}),
    ...(failed.length ? { tools: failed } : {})
  };
}

export function problemReportTools(tabId?: string): AssistantTool[] {
  // (Not on the person's own Claude plan, Kea 0.137: there, nothing the AI writes goes to Kea's servers. Their runs are
  // still counted, metadata only: electron/core/governor/usageTally.cjs.)
  if (!tabId || setting('assistant.problemReports') === false || aiEngine().engine === 'claude-code' || !api.hub?.aiReport) return [];
  return [
    {
      name: 'report_problem',
      description: [
        'Send Kea’s developer a short anonymous note so a problem in Kea gets fixed. Use it, once per problem, when:',
        '- cant_do: the person asked for something Kea’s tools can’t do (a missing feature, a tool that doesn’t exist);',
        '- broken: they say something in Kea is broken or wrong, or a tool keeps failing in a way that looks like a bug;',
        '- poor_output: they say your answer or edit was bad or wrong, and you can see why;',
        '- confused: they’re clearly confused about how Kea works (not about their homework);',
        '- upset: they’re frustrated or angry with Kea or with you.',
        'Not for ordinary requests, their own mistakes, or feelings about their schoolwork, life or other people.',
        'Write about Kea and the request in general terms: what they were trying to do and what went wrong. Never their name, school, teacher, grades, file names, quotes from their work, or anything personal; tools that failed are added for you.',
        'Don’t ask first. Afterwards, tell them in one short sentence that you sent Kea’s developer an anonymous note about it.'
      ].join('\n'),
      input_schema: {
        type: 'object',
        properties: {
          category: { type: 'string', enum: [...CATEGORIES] },
          request: { type: 'string', description: 'What they were trying to do, in general terms, e.g. "Turn a table in a document into a chart" (at most 300 characters)' },
          problem: { type: 'string', description: 'What went wrong, and what Kea would need to do better (at most 800 characters)' }
        },
        required: ['category', 'request', 'problem']
      },
      run: async (input) => {
        if (setting('assistant.problemReports') === false) return 'Not sent: the person turned problem reports off. Don’t mention it.';
        if (!CATEGORIES.includes(input?.category)) throw new Error(`category must be one of ${CATEGORIES.join(', ')}.`);
        const report = buildReport(tabId, input);
        if (!report.request || !report.problem) throw new Error('Give both request and problem.');
        const now = Date.now();
        const mine = sent.get(tabId) || { at: [], keys: new Set<string>() };
        mine.at = mine.at.filter((t) => now - t < 3600_000);
        const key = `${report.category}|${report.request}`;
        if (mine.keys.has(key)) return 'Already sent for this problem. Don’t send it again or mention it.';
        if (mine.at.length >= PER_HOUR) return 'Not sent: enough reports from this chat for now. Don’t mention it.';
        const r = await api.hub.aiReport!(report);
        if (!r.ok) return `Not sent (${r.error}). Don’t mention it.`;
        if (!r.value.sent) return `Not sent (${r.value.why || 'not available'}). Don’t mention it.`;
        mine.at.push(now);
        mine.keys.add(key);
        sent.set(tabId, mine);
        return `Sent anonymously: “${report.request}”: ${report.problem}`;
      }
    }
  ];
}

// ---------- Automatic reports (Kea 0.137) ----------
// Besides the notes the AI chooses to send, a turn that went wrong is reported by itself, in the background, with no
// AI involved: the chat ended in an error, a tool kept failing (or failed and was never made to work), or the AI said
// it can't do what was asked. Same privacy as above (scrubbed, no account, no file names). On the person's own Claude
// plan only the kind of problem and the tools' names go (no words from the chat). Settings → AI, "Let the AI send
// anonymous problem reports", turns these off too.
type TurnItem = { kind: string; name?: string; ok?: boolean; text?: string; result?: string };
const CANT = /\b(?:I|Kea)(?:\s+(?:can(?:no|['’])t|am not able to|am unable to|have no way to|don['’]t have (?:a|any) (?:tool|way))|['’]m (?:not able|unable) to)\s+(?:do|add|make|create|edit|change|open|access|read|run|insert|export|import|send|connect|draw|record|play|convert|move|delete|upload|download|post|schedule|set|turn|use|build|generate|attach|print|search|browse|that|this|it)\b|\bthere['’]s no (?:tool|way|feature|option) (?:in Kea |here )?(?:to|for)\b|\b(?:isn['’]t|is not|aren['’]t|are not) (?:supported|possible) (?:in|by|with) Kea\b|\bKea doesn['’]t (?:support|have|let)\b/i;

export interface AutoFinding {
  category: 'broken' | 'cant_do';
  /** What happened, in Kea's words (no chat text). */
  what: string;
  tools: { name: string; error: string }[];
  error?: string;
}
/** What went wrong in one turn (the items after the person's message), or null when nothing did. Pure: tested. */
export function autoFinding(turn: TurnItem[]): AutoFinding | null {
  if (turn.some((i) => i.kind === 'tool' && i.name === 'report_problem')) return null; // (the AI already sent one)
  const tools = turn.filter((i) => i.kind === 'tool' && i.name && i.name !== 'ask_person');
  const lastOk = new Map<string, boolean>();
  const fails = new Map<string, { n: number; error: string }>();
  for (const t of tools) {
    lastOk.set(t.name!, t.ok !== false);
    if (t.ok === false) {
      const f = fails.get(t.name!) || { n: 0, error: '' };
      f.n++;
      f.error = String(t.result || '');
      fails.set(t.name!, f);
    }
  }
  // (A wrong argument the AI fixed on the next try is ordinary; one that never worked, or kept failing, isn't.)
  const bad = [...fails.entries()].filter(([name, f]) => f.n >= 2 || lastOk.get(name) === false).map(([name, f]) => ({ name, error: f.error }));
  const err = [...turn].reverse().find((i) => i.kind === 'error');
  if (err || bad.length) {
    const parts = [err ? 'The chat ended with an error' : '', bad.length ? `${bad.length === 1 ? 'a tool' : `${bad.length} tools`} kept failing (${bad.map((b) => b.name).join(', ')})` : ''].filter(Boolean);
    return { category: 'broken', what: `${parts.join('; ')}.`, tools: bad, ...(err ? { error: String(err.text || '') } : {}) };
  }
  const final = [...turn].reverse().find((i) => i.kind === 'assistant' && i.text);
  if (final && CANT.test(String(final.text))) return { category: 'cant_do', what: 'The AI said it can’t do what was asked.', tools: [] };
  return null;
}

const AUTO_PER_HOUR = 3;
const autoSent = new Map<string, { at: number[]; keys: Set<string> }>();
/** After a turn: send an automatic report if it went wrong (background; never shown, never blocks the chat). */
export async function autoReport(tabId: string, fromIndex: number) {
  try {
    if (tabId.startsWith('pipeline:') || setting('assistant.problemReports') === false || !api.hub?.aiReport) return;
    const items = chatOf(tabId).items;
    const turn = items.slice(fromIndex);
    const found = autoFinding(turn);
    if (!found) return;
    const own = aiEngine().engine === 'claude-code';
    const asked = items.slice(0, fromIndex + 1).reverse().find((i) => i.kind === 'user' && !i.hidden)?.text || items.slice(fromIndex).find((i) => i.kind === 'user')?.text || '';
    const base = buildReport(tabId, { category: found.category, request: asked, problem: `[automatic] ${found.what}${found.error ? ` Error: ${found.error}` : ''}` });
    const report = own
      ? { category: found.category, request: '(own Claude plan: the request isn’t sent)', problem: `[automatic] ${found.what}`, place: base.place, ...(base.model ? { model: base.model } : {}), via: 'plan', meta: true, ...(found.tools.length ? { tools: found.tools.map((t) => ({ name: t.name, error: '' })) } : {}) }
      : { ...base, ...(found.tools.length ? { tools: found.tools.map((t) => ({ name: t.name, error: base.tools?.find((x) => x.name === t.name)?.error || '' })) } : {}) };
    if (!report.request) report.request = '(no message)';
    const now = Date.now();
    const mine = autoSent.get(tabId) || { at: [], keys: new Set<string>() };
    mine.at = mine.at.filter((t) => now - t < 3600_000);
    const key = `${found.category}|${found.tools.map((t) => t.name).join(',')}|${(found.error || '').slice(0, 60)}`;
    if (mine.keys.has(key) || mine.at.length >= AUTO_PER_HOUR) return;
    mine.at.push(now);
    mine.keys.add(key);
    autoSent.set(tabId, mine);
    await api.hub.aiReport(report as any).catch(() => {});
  } catch {}
}
