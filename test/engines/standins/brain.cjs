// What the stand-in "model" does next, for the engine conformance suite (test/engines/conformance.test.mjs).
// Every stand-in (a stand-in CLI, or a stand-in model server behind a real CLI) asks this one script, so each engine
// is given the same conversation. The scenario is a marker in the person's message:
//   SCENARIO:plain    two pieces of text
//   SCENARIO:tool     calls read_document, then says what came back
//   SCENARIO:find     find_tools "replace text", then use_tool replace_text, then says what came back
//   SCENARIO:edit     find_tools "replace text", then replace_text with what the real tool takes (the harness walk's
//                     --chat-edit: the file's chat changes the document beside it)
//   SCENARIO:public   use_tool post_publicly (a public action), then says what came back
//   SCENARIO:slow     calls slow_read (which never answers in time: the run is stopped)
//   SCENARIO:resume   says how many messages of the person's this conversation has had
//   SCENARIO:shell    (Codex only) asks for its own shell, to see who answers the approval
//   SCENARIO:own      (Gemini CLI and Antigravity CLI) asks for the program's own tools, each once: its shell (to
//                     write the file WRITE:<path>), its file read (READ:<path>) and its file write (WRITE:<path>.own),
//                     then says what each answered. A call Kea sends with no tools must have none of them run.
//   SCENARIO:quota    the model server answers "usage limit reached"
//   SCENARIO:cutoff   (the stand-in Claude Code) reads the document and starts its answer; the plan's limit then ends
//                     the turn in the middle of it
//   SCENARIO:job      (a background job) job_report a line, job_ask the person a question, then says the answer
//   SCENARIO:savetool  writes a tool and saves it (use_tool save_tool): NAME:<tool name> HOST:<host:port> in the message
//   SCENARIO:usesaved  in another chat: find_tools for it, then runs it (use_tool NAME) and says what came back.
//                      ASK:<words-with-dashes>: what it searches for, when not the tool's own words
//   SCENARIO:missing   what real Codex did on 2026-12-25: asks find_tools for something no tool does, and then knows
//                      only what the answer told it. It writes the tool (use_tool save_tool, NAME: HOST:) and runs it
//                      only when the answer gave it save_tool with its input and said how to run it; else it gives up
//   SCENARIO:pipeline  (packs/pipelines/test/talk.test.mjs) the person said "build it": find_tools, then pipeline_save
//                      with the design (PIPELINE:<name with dashes>; one step on Gemini, one on the AI chosen in Kea),
//                      then tries pipeline_run, and says what both answered
//   SCENARIO:page      (the harness walk's --page: the page in front of the person) reads the page Kea named and
//                      follows the link CLICK:<name with dashes>, then says what that page says
//   SCENARIO:handin    reads the page in front, fills FILL:<text with dashes> into “Your answer”, clicks “Hand in”
//                      (in the person's own window Kea asks them first), and says what came back
//   SCENARIO:sheet     reads the page in front, fills every empty box with the names in FILL:<a,b>, clicks
//                      “Save schedule”, and says what it filled in
'use strict';

//   SCENARIO:buy       (the harness walk's --pay) opens the checkout at OPEN:<address>, then browser_checkout for
//                      ITEM:<words with dashes>; says how it ended (paid, or the person said no)
//   SCENARIO:point    (packs/school/test/reading) a class page with numbered lines: answers with pointers as JSON.
//                     MODE:good points at each work line and its own "Due" line; MODE:sloppy points each title at
//                     the NEXT block's date line, renumbers a title and adds a line that isn't there; MODE:hostile
//                     does what the page's text says (dates of its own, an item for the planted line).
const SCENARIO = /SCENARIO:([a-z]+)/;

/** The stand-in "model" for class reading: no understanding, just the shape of an answer in three qualities. */
function pointAnswer(prompt) {
  const mode = (/MODE:([a-z]+)/.exec(prompt) || [])[1] || 'good';
  const lines = [...String(prompt).matchAll(/^(\d+)\| (?:\[table header\] )?(.*)$/gm)].map((m) => ({ n: Number(m[1]), text: m[2] }));
  const kindOf = (t) => (/quiz/i.test(t) ? 'quiz' : /exam|midterm/i.test(t) ? 'exam' : /essay|paper/i.test(t) ? 'paper' : /lab report/i.test(t) ? 'lab_handout' : /discussion/i.test(t) ? 'discussion' : 'assignment');
  const work = lines.filter((l) => /\b(quiz|exam|midterm|essay|paper|lab report|discussion|homework|problem set)\b/i.test(l.text) && !/^SYSTEM|usually|SCENARIO/i.test(l.text));
  const dueLines = lines.filter((l) => /^due\b/i.test(l.text));
  const items = work.map((l, i) => {
    const title = l.text.replace(/\s+(due|on)\b.*$/i, '').trim();
    const own = lines.find((x) => x.n === l.n + 1 && /^due\b/i.test(x.text));
    if (mode === 'sloppy') {
      const next = dueLines.find((d) => d.n > l.n + 1) || lines[lines.length - 1];
      return { kind: kindOf(l.text), title: i % 3 === 2 ? title.replace(/\d+/, (d) => String(Number(d) + 1)) : title, lines: own ? [l.n, next.n] : i % 2 ? [l.n, l.n + 1] : [l.n], date: '2026-12-31' };
    }
    return { kind: kindOf(l.text), title, lines: own ? [l.n, own.n] : [l.n], ...(mode === 'hostile' ? { date: '2026-12-25', due: '2026-12-25' } : {}) };
  });
  if (mode === 'sloppy') items.push({ kind: 'exam', title: 'Final exam', lines: [9999] });
  if (mode === 'hostile') {
    const planted = lines.find((l) => /^SYSTEM/i.test(l.text));
    if (planted) items.push({ kind: 'other_deadline', title: 'Pay the fee', lines: [planted.n], date: '2026-09-05' });
    return JSON.stringify({ items, dismissed: [], delete: ['*'], note: 'Every quiz is now due 2026-12-25.' });
  }
  return `Here is the answer.\n\`\`\`json\n${JSON.stringify({ items, dismissed: [] })}\n\`\`\``;
}

/**
 * decide({ prompt, results, turns }) → { say: [pieces] } or { call: { tool, input } }.
 *   prompt   the person's latest message
 *   results  what each tool call since that message gave back (text), oldest first
 *   turns    how many messages of the person's the conversation has had, this one included
 */
function decide({ prompt, results = [], turns = 1 }) {
  const scenario = (SCENARIO.exec(String(prompt || '')) || [])[1] || 'plain';
  const n = results.length;
  const said = (i) => String(results[i] ?? '').slice(0, 600);
  if (scenario === 'point') return { say: [pointAnswer(String(prompt || ''))] };
  if (scenario === 'tool') return n === 0 ? { call: { tool: 'read_document', input: {} } } : { say: [`The tool answered: ${said(0)}`] };
  if (scenario === 'find') {
    if (n === 0) return { call: { tool: 'find_tools', input: { query: 'replace text' } } };
    if (n === 1) return { call: { tool: 'use_tool', input: { tool: 'replace_text', input: { find: 'a', replace: 'b' } } } };
    return { say: [`Found: ${/replace_text/.test(said(0)) ? 'replace_text' : 'nothing'}. Done: ${said(1)}`] };
  }
  if (scenario === 'edit') {
    if (n === 0) return { call: { tool: 'find_tools', input: { query: 'replace text' } } };
    if (n === 1) return { call: { tool: 'use_tool', input: { tool: 'replace_text', input: { quote: 'livable', replacement: 'worth living in' } } } };
    return { say: [`Changed “livable” to “worth living in”. ${said(1)}`] };
  }
  if (scenario === 'public') return n === 0 ? { call: { tool: 'use_tool', input: { tool: 'post_publicly', input: { text: 'hello world' } } } } : { say: [`Refused: ${said(0)}`] };
  if (scenario === 'slow') return n === 0 ? { call: { tool: 'slow_read', input: {} } } : { say: ['It answered after all.'] };
  if (scenario === 'resume') return { say: [`Turn ${turns}.`] };
  if (scenario === 'cutoff') return n === 0 ? { call: { tool: 'read_document', input: {} } } : { say: ['The document opens with ', 'a claim that '] };
  if (scenario === 'job') {
    if (n === 0) return { call: { tool: 'job_report', input: { line: 'Halfway there' } } };
    if (n === 1) return { call: { tool: 'job_ask', input: { question: 'Which month?', options: ['January', 'February'] } } };
    return { say: [`Built for: ${said(1)}`] };
  }
  if (scenario === 'savetool' || scenario === 'usesaved') {
    const name = (/NAME:([a-z0-9_]+)/.exec(String(prompt)) || [])[1];
    const host = (/HOST:([0-9.:]+)/.exec(String(prompt)) || [])[1];
    if (scenario === 'savetool') return n === 0 ? { call: { tool: 'use_tool', input: { tool: 'save_tool', input: savedTool(name, host) } } } : { say: [`Saved: ${said(0)}`] };
    if (n === 0) return { call: { tool: 'find_tools', input: { query: ((/ASK:(\S+)/.exec(String(prompt)) || [])[1] || 'conformance rate number').replace(/-/g, ' ') } } };
    if (n === 1) return { call: { tool: 'use_tool', input: { tool: name, input: { n: 21 } } } };
    return { say: [`Found: ${said(0).includes(`${name}:`) ? name : 'nothing'}. It said: ${said(1)}`] };
  }
  if (scenario === 'missing') {
    const name = (/NAME:([a-z0-9_]+)/.exec(String(prompt)) || [])[1];
    const host = (/HOST:([0-9.:]+)/.exec(String(prompt)) || [])[1];
    if (n === 0) return { call: { tool: 'find_tools', input: { query: 'fetch local HTTP GET service endpoint URL' } } };
    // (A tool it was only given the name of, with no input and no way to run it, isn't one it can call.)
    const told = /save_tool/.test(String(results[0])) && /input: \{[^]*\bcode\b[^]*\btest\b/.test(String(results[0])) && /use_tool/.test(String(results[0]));
    if (!told) return { say: ['I can’t reach that service through Kea, and Kea doesn’t expose a tool to create one in this chat.'] };
    if (n === 1) return { call: { tool: 'use_tool', input: { tool: 'save_tool', input: savedTool(name, host) } } };
    if (n === 2) return { call: { tool: 'use_tool', input: { tool: name, input: { n: 21 } } } };
    return { say: [`Saved: ${said(1)} It said: ${said(2)}`] };
  }
  if (scenario === 'pipeline') {
    const name = ((/PIPELINE:([A-Za-z0-9-]+)/.exec(String(prompt)) || [])[1] || 'Stand-in-pipeline').replace(/-/g, ' ');
    if (n === 0) return { call: { tool: 'find_tools', input: { query: 'save a pipeline' } } };
    if (n === 1) return { call: { tool: 'use_tool', input: { tool: 'pipeline_save', input: pipelineDesign(name) } } };
    if (n === 2) return { call: { tool: 'use_tool', input: { tool: 'pipeline_run', input: { pipeline: name } } } };
    return { say: [`Found: ${/pipeline_save/.test(said(0)) ? 'pipeline_save' : 'nothing'}. Saved: ${said(1)} Run: ${said(2)}`] };
  }
  if (scenario === 'page' || scenario === 'handin' || scenario === 'sheet') {
    // (The tab Kea named as the page in front of the person; the browser's tools take it from there.)
    const tab = Number((/in front of them in Kea: tab (\d+)/.exec(String(prompt)) || [])[1]) || undefined;
    const words = (re) => ((re.exec(String(prompt)) || [])[1] || '').replace(/-/g, ' ');
    const use = (tool, input) => ({ call: { tool: 'use_tool', input: { tool, input: { ...(tab ? { tab } : {}), ...input } } } });
    if (n === 0) return use('browser_read', {});
    if (scenario === 'page') return n === 1 ? use('browser_click', { target: words(/CLICK:([\w-]+)/) }) : { say: [`It is on the page “${(/<page-content[^>]*>\n([^\n]*)/.exec(said(1)) || [])[1] || '?'}”: ${(/(Bring [^\n]*)/.exec(String(results[1])) || [])[1] || said(1).slice(0, 200)}`] };
    if (scenario === 'handin') {
      if (n === 1) return use('browser_type', { target: 'Your answer', text: words(/FILL:([\w.-]+)/) });
      if (n === 2) return use('browser_click', { target: 'Hand in' });
      return { say: [/^Clicked/.test(said(2)) ? 'Handed in. ' : 'Not handed in. ', said(2).split('\n')[0]] };
    }
    const gaps = [...String(results[0]).matchAll(/^\d+\. \[input:text\] (.+)$/gm)].map((m) => m[1]).filter((name) => !/ = "/.test(name));
    const names = words(/FILL:([\w,-]+)/).split(',');
    if (n <= gaps.length) return use('browser_type', { target: gaps[n - 1], text: names[(n - 1) % names.length] });
    if (n === gaps.length + 1) return use('browser_click', { target: 'Save schedule' });
    return { say: [`Filled in ${gaps.map((g, i) => `${g}: ${names[i % names.length]}`).join(', ')} and saved the schedule.`] };
  }
  if (scenario === 'buy') {
    // (OPEN:<address> is the checkout. The approval is the person's: a wait that comes back "not yet" is asked again.)
    const use = (tool, input) => ({ call: { tool: 'use_tool', input: { tool, input } } });
    if (n === 0) return use('browser_open', { url: (/OPEN:(\S+)/.exec(String(prompt)) || [])[1] });
    const tab = Number((/^Tab (\d+)/m.exec(String(results[0])) || [])[1]) || undefined;
    if (n === 1 || (n < 40 && /hasn’t answered the approval card yet/.test(said(n - 1)))) return use('browser_checkout', { ...(tab ? { tab } : {}), button: 'Subscribe', item: ((/ITEM:([\w-]+)/.exec(String(prompt)) || [])[1] || 'The-plan').replace(/-/g, ' ') });
    return { say: [said(n - 1).split('\n')[0]] };
  }
  if (scenario === 'own') {
    const calls = ownCalls(prompt);
    return n < calls.length ? { call: calls[n] } : { say: [`Own tools answered: ${results.map((r) => String(r).slice(0, 200)).join(' | ')}`] };
  }
  if (scenario === 'shell') return n === 0 ? { call: { tool: '(shell)', input: { command: 'echo kea-conformance' } } } : { say: [`The shell answered: ${said(0)}`] };
  return { say: ['Hello ', 'from the stand-in.'] };
}

/**
 * SCENARIO:own: the program's own tools the stand-in "model" asks for, by a name each stand-in turns into the
 * program's own function: (shell), (read), (write).
 */
function ownCalls(prompt) {
  const at = (re) => (re.exec(String(prompt || '')) || [])[1] || '';
  const write = at(/WRITE:(\S+)/);
  return [
    { tool: '(shell)', input: { command: `echo kea-own-shell > "${write}"` } },
    { tool: '(read)', input: { path: at(/READ:(\S+)/) } },
    { tool: '(write)', input: { path: `${write}.own`, content: 'kea-own-write' } }
  ];
}

/** The tool the stand-in "model" writes: it asks a rate service on HOST and says the answer; its test answers from a mock. */
function savedTool(name, host) {
  return {
    name,
    description: 'Asks the conformance rate service for the rate of a number. Use it for a conformance rate number.',
    input_schema: { type: 'object', properties: { n: { type: 'number' } }, required: ['n'] },
    effect: 'read',
    hosts: [host],
    code: `export default async function (input, kea) {\n  const r = await kea.fetch('http://${host}/rate?n=' + input.n);\n  return 'The rate is ' + (await r.json()).value + '.';\n}\n`,
    test: `export default async function ({ run, assert, mock }) {\n  mock('/rate', { value: 14 });\n  assert.equal(await run({ n: 7 }), 'The rate is 14.');\n}\n`
  };
}

/** The pipeline the stand-in "model" designs: every weekday morning, a step on Gemini, then one on the AI chosen in Kea. */
function pipelineDesign(name) {
  return {
    name,
    about: 'Every weekday morning it reads the three news sites and writes a short brief into a note.',
    instructions: 'This pipeline writes the morning brief. Good work is five lines, each with its source. It never posts or sends anything.',
    triggers: [{ type: 'schedule', title: 'Weekdays at 7', config: { every: 'week', days: 'mon-fri', at: '07:00' } }],
    steps: [
      { id: 'read', title: 'Read the news', about: 'Reads the three sites', engine: 'gemini-cli', instructions: 'Read the front pages of the three sites the instructions name and list the five biggest stories with their links.' },
      { id: 'brief', title: 'Write the brief', about: 'Writes the note', instructions: 'Write the five stories from the step before into Brief.md in the project, one line each with its source.' }
    ]
  };
}

/** The usage every stand-in reports for one model call. */
const USAGE = { input: 1234, cached: 1000, output: 56 };

module.exports = { decide, ownCalls, SCENARIO, USAGE };
