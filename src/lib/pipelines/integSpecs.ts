// Pipelines (Kea 0.138): the MCP-server step, Convert, and two triggers: "When another pipeline fails" (gap audit #27)
// and "Chat message". Declared here; what they do is in nodes/mcp.ts, nodes/convert.ts and nodes/chat.ts. Pure: no app
// imports, so the tests load it directly.
import { registerSpec } from './specs';
import { ASK_FIRST_FIELD } from './approval';
import { CONVERT_TO } from './convert';
import type { NodeSpec } from './types';

const IN = [{ id: 'in', label: 'In' }];
const OUT = [{ id: 'out', label: 'Out' }];
const clip = (s: any, n = 40) => {
  const t = String(s ?? '').replace(/\s+/g, ' ').trim();
  return t.length > n ? `${t.slice(0, n)}…` : t;
};
const hostOf = (u: any) => {
  try {
    return new URL(String(u)).host;
  } catch {
    return '';
  }
};

const INTEG_SPECS: NodeSpec[] = [
  {
    type: 'mcp',
    title: 'Use a tool from an MCP server',
    what: 'Runs a tool from an MCP server. The server (a service that offers tools to AI apps) is one you name; the tool gets the values you fill in, once or for each item. What the tool gives back becomes the item. Tools that change things ask you first.',
    icon: 'Plug',
    category: 'web',
    inputs: IN,
    outputs: OUT,
    fields: [
      { key: 'url', type: 'text', label: 'Server address', default: '', required: true, placeholder: 'https://example.com/mcp', help: 'The server’s web address (it often ends in /mcp). Kea connects over the internet only: it never starts a program on this PC for a pipeline.' },
      { key: 'connection', type: 'text', label: 'Connection', default: '', placeholder: 'None', help: 'Filled in for you when you press Connect (Kea signs in through your browser, or asks for the server’s key). Or type the name of a saved connection for its site (Settings → Connections).' },
      { key: 'tool', type: 'picker', picker: 'mcptool', label: 'Tool', default: '', required: true, help: 'Press “Find tools” to see what the server offers.' },
      { key: 'args', type: 'json', label: 'Tool settings', default: {}, expressions: true },
      { key: 'each', type: 'toggle', label: 'Once for each item that comes in', default: false, help: 'Use the chips to put each item’s values into the settings.' },
      { key: 'changes', type: 'toggle', label: 'This tool changes or sends things', default: true, advanced: true, help: 'Set from what the server says about the tool when you choose it. On: “Ask me before it sends” applies.' },
      { ...ASK_FIRST_FIELD, label: 'Ask me before it runs the tool', help: 'For tools that change or send something. On: each real run shows you what the tool will be given, to approve or reject. A test run never runs such a tool.', showIf: { key: 'changes', equals: true } },
      { key: 'maxCalls', type: 'number', label: 'At most this many calls a run', default: 50, min: 1, max: 500, advanced: true },
      { key: 'toolTimeout', type: 'number', label: 'Time limit for each call (seconds)', default: 120, min: 5, max: 1800, advanced: true, help: 'How long the tool may take to answer. Connecting to the server has its own minute.' },
      { key: 'allowLocal', type: 'toggle', label: 'Allow a server on this PC or the home network', default: false, advanced: true, help: 'Off: Kea only connects to servers on the internet, over https.' }
    ],
    each: { key: 'each' },
    cost: 'outside',
    timeout: 300,
    check: (c) => [...(String(c.url || '').trim() ? [] : [{ level: 'error' as const, text: 'needs the MCP server’s address.' }]), ...(String(c.tool || '').trim() ? [] : [{ level: 'error' as const, text: 'doesn’t say which tool to use.' }])],
    summary: (c) => `${c.tool || 'No tool yet'}${hostOf(c.url) ? ` · ${hostOf(c.url)}` : ''}${c.changes !== false && c.askFirst !== false ? ' · asks first' : ''}`
  },
  {
    type: 'convert',
    title: 'Convert files',
    what: 'Turns files into another format. Spreadsheets (CSV, Excel, JSON) into each other or into a Markdown or web-page table; Markdown into a web page and back; either into plain text. With no files coming in, it makes the file from the items’ values. Or reads a spreadsheet into items. No AI.',
    icon: 'Repeat',
    category: 'data',
    inputs: IN,
    outputs: OUT,
    fields: [
      { key: 'to', type: 'select', label: 'Into', default: 'xlsx', options: CONVERT_TO },
      { key: 'name', type: 'text', label: 'Name', default: '', expressions: true, placeholder: 'Default: the same name', help: 'The new file’s name (without the ending).' },
      { key: 'folder', type: 'folder', label: 'Save into', default: '', help: 'Empty: the pipeline’s own folder (Pipeline settings).' },
      { key: 'source', type: 'select', label: 'Convert', default: 'auto', advanced: true, options: [{ value: 'auto', label: 'The files that come in (or the items, when no files do)' }, { value: 'items', label: 'The items’ values, always' }] },
      { key: 'header', type: 'toggle', label: 'The first row holds the column names', default: true, advanced: true },
      { key: 'sheet', type: 'text', label: 'Which sheet (Excel)', default: '', advanced: true, placeholder: 'The first one' },
      { key: 'replace', type: 'toggle', label: 'Replace files with the same name', default: false, advanced: true, help: 'Off: a new copy is named “name (2)”.' }
    ],
    timeout: 600,
    summary: (c) => `Into ${CONVERT_TO.find((o) => o.value === c.to)?.label || c.to}`
  },
  {
    type: 'pipeline-failed',
    title: 'When another pipeline fails',
    what: 'Starts when another pipeline fails. The item has the pipeline’s name, the step that failed and the error. Use it to tell someone, log it, or try something else. A pipeline started this way never starts another one when it fails.',
    icon: 'TriangleAlert',
    category: 'trigger',
    inputs: [],
    outputs: OUT,
    fields: [
      {
        key: 'watch',
        type: 'select',
        label: 'Which pipelines',
        default: 'any',
        options: [
          { value: 'any', label: 'Any other pipeline' },
          { value: 'one', label: 'One I choose' }
        ]
      },
      { key: 'pipeline', type: 'file', label: 'Pipeline', default: '', showIf: { key: 'watch', equals: 'one' }, placeholder: 'A .keaflow file' },
      { key: 'manual', type: 'toggle', label: 'Also when a run you started yourself fails', default: false, advanced: true, help: 'Off: only runs a trigger started (a schedule, a form, a new file), because nobody was watching those.' }
    ],
    check: (c) => (c.watch === 'one' && !String(c.pipeline || '').trim() ? [{ level: 'error', text: 'needs the pipeline to watch.' }] : []),
    summary: (c) => (c.watch === 'one' && c.pipeline ? `When ${String(c.pipeline).split(/[\\/]/).pop()?.replace(/\.keaflow$/i, '')} fails` : 'When any other pipeline fails')
  },
  {
    type: 'chat',
    title: 'Chat message',
    what: 'Starts from a chat box. Press Chat on the toolbar and type a message. The message is the item’s text; when the run finishes, the last step’s answer is shown as the reply.',
    icon: 'MessagesSquare',
    category: 'trigger',
    inputs: [],
    outputs: OUT,
    fields: [
      { key: 'welcome', type: 'text', label: 'First message', default: 'Hi! What can I help with?', help: 'Shown when the chat opens.' },
      { key: 'history', type: 'number', label: 'Earlier messages it gets', default: 6, min: 0, max: 40, advanced: true, help: 'How many earlier messages of the chat go with each new one (as “history”), so the steps can follow the conversation.' }
    ],
    summary: (c) => `Chat: “${clip(c.welcome, 30)}”`
  }
];
for (const s of INTEG_SPECS) registerSpec(s);

/** A failure trigger's example item (Run pressed by hand, or a test run). */
export const FAILED_EXAMPLE = { pipeline: 'Example pipeline', path: '', step: 'Send email', error: 'Gmail said no (example)', failedAt: '', startedBy: 'the schedule', example: true };
