// Anonymous problem reports from Kea's AI (Kea 0.125, KeaC 0.24: POST /v1/ai-reports). When a chat goes wrong (the AI
// can't do what was asked, something in Kea is broken, its answer was poor, the person is confused by Kea or upset
// with it) the AI may send Kea's developer a short note about that one request. No second AI reads the chat: the AI
// already in the conversation writes the note as a tool call, which costs next to nothing.
//
// Privacy: the note is about the request, never the person. It carries no account, name, file name or file content;
// emails, links, file paths, phone numbers, long numbers and handles are taken out here and again on the server, which
// keeps no account or address with it. The step shows in the chat like any other, with what was sent. Settings → AI,
// "Let the AI send anonymous problem reports" (on by default) turns it off, and then the tool isn't offered at all.
import { api } from './api';
import { setting } from './settings';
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
  // still counted, metadata only: electron/usageTally.cjs.)
  if (!tabId || setting('assistant.problemReports') === false || setting('assistant.provider') === 'plan' || !api.hub?.aiReport) return [];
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
