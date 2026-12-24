// What the stand-in "model" does next, for the engine conformance suite (test/engines/conformance.test.mjs).
// Every stand-in (a stand-in CLI, or a stand-in model server behind a real CLI) asks this one script, so each engine
// is given the same conversation. The scenario is a marker in the person's message:
//   SCENARIO:plain    two pieces of text
//   SCENARIO:tool     calls read_document, then says what came back
//   SCENARIO:find     find_tools "replace text", then use_tool replace_text, then says what came back
//   SCENARIO:public   use_tool post_publicly (a public action), then says what came back
//   SCENARIO:slow     calls slow_read (which never answers in time: the run is stopped)
//   SCENARIO:resume   says how many messages of the person's this conversation has had
//   SCENARIO:shell    (Codex only) asks for its own shell, to see who answers the approval
//   SCENARIO:quota    the model server answers "usage limit reached"
//   SCENARIO:job      (a background job) job_report a line, job_ask the person a question, then says the answer
'use strict';

const SCENARIO = /SCENARIO:([a-z]+)/;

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
  if (scenario === 'tool') return n === 0 ? { call: { tool: 'read_document', input: {} } } : { say: [`The tool answered: ${said(0)}`] };
  if (scenario === 'find') {
    if (n === 0) return { call: { tool: 'find_tools', input: { query: 'replace text' } } };
    if (n === 1) return { call: { tool: 'use_tool', input: { tool: 'replace_text', input: { find: 'a', replace: 'b' } } } };
    return { say: [`Found: ${/replace_text/.test(said(0)) ? 'replace_text' : 'nothing'}. Done: ${said(1)}`] };
  }
  if (scenario === 'public') return n === 0 ? { call: { tool: 'use_tool', input: { tool: 'post_publicly', input: { text: 'hello world' } } } } : { say: [`Refused: ${said(0)}`] };
  if (scenario === 'slow') return n === 0 ? { call: { tool: 'slow_read', input: {} } } : { say: ['It answered after all.'] };
  if (scenario === 'resume') return { say: [`Turn ${turns}.`] };
  if (scenario === 'job') {
    if (n === 0) return { call: { tool: 'job_report', input: { line: 'Halfway there' } } };
    if (n === 1) return { call: { tool: 'job_ask', input: { question: 'Which month?', options: ['January', 'February'] } } };
    return { say: [`Built for: ${said(1)}`] };
  }
  if (scenario === 'shell') return n === 0 ? { call: { tool: '(shell)', input: { command: 'echo kea-conformance' } } } : { say: [`The shell answered: ${said(0)}`] };
  return { say: ['Hello ', 'from the stand-in.'] };
}

/** The usage every stand-in reports for one model call. */
const USAGE = { input: 1234, cached: 1000, output: 56 };

module.exports = { decide, SCENARIO, USAGE };
