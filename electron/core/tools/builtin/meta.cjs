// find_tools and use_tool: how a chat reaches a tool that isn't loaded.
// - An engine without tool search of its own (Codex, Gemini CLI, the API loops) gets the lean list: these two, and
//   the pinned tools. Everything else it finds here and runs through use_tool.
// - An engine with tool search (Claude Code) gets every tool and defers them itself; it still uses these two to work
//   in another open file (`file`), whose editor tools aren't its own chat's.
// They replace the hand-made versions of the same idea: editor_tools/use_editor and project_tool.
// (docs/contracts/stage2.md, section 3.)
'use strict';

const short = (s, n) => (s.length > n ? `${s.slice(0, n)}…` : s);

/** The scope a call means: the chat's own, another open file's editor tools (by tab id or file name), or a project folder's. */
const scopeFor = (scope, { file, project } = {}) => {
  const chat = scope.tab || scope.chat || '';
  if (file) return { file: String(file).slice(0, 300), only: true, chat };
  if (project) return { project: String(project).slice(0, 500), chat };
  return scope;
};
const ELSEWHERE = { file: { type: 'string', description: 'Another open file (its id or name): that file’s editor tools' }, project: { type: 'string', description: 'A project folder (one with a .kea-project.json): that project’s tools (pipelines, skills, notes, post queue)' } };

// How a chat runs the tool that writes tools, whatever its engine loads.
const VIA = 'Call save_tool directly when it is in your tool list; when it isn’t, run it with use_tool: {"tool": "save_tool", "input": {…}}.';

module.exports = {
  owner: 'meta',
  // (For a chat, also one that has only its own tools; not for a session's connections, a project or an outside app.)
  defaults: { late: true, tags: ['kea'], when: (scope) => !!scope.tab && !scope.outside && !scope.refs && !scope.project && !scope.file },
  /** `soFar`: every other record this scope has, so the description can say what there is to find. */
  records(scope, soFar = []) {
    const n = new Map();
    for (const r of soFar) n.set(r.tags[0] || r.source, (n.get(r.tags[0] || r.source) || 0) + 1);
    const families = [...n].sort((a, b) => a[0].localeCompare(b[0])).map(([f, c]) => `${f} (${c})`).join(', ');
    // (Stage 7: a chat that may write tools is told so where it looks for them.)
    const builder = soFar.find((r) => r.id === 'save_tool');
    const canBuild = !!builder;
    // (save_tool is given whole: its description is how a tool is written.)
    const entry = (r) => `${r.id}: ${builder && r.id === builder.id ? r.description : short(r.description.replace(/\s+/g, ' '), 400)}\n  input: ${JSON.stringify(r.input_schema)}`;
    return [
      {
        id: 'find_tools',
        title: 'Find tools',
        pinned: true,
        effect: 'read',
        description: `Search Kea’s tools by what you want to do (“format cells”, “open a website”, “class assignment”). Returns the best matches with their input, ready for use_tool (or to call directly when the tool is already loaded). ${families ? `Kinds of tool available now: ${families}.` : ''}${canBuild ? ' When none of them can do what was asked, don’t answer that it can’t be done: write the missing tool with save_tool (kept for every later chat; a search that finds nothing answers with save_tool’s input and how to run it), and only if that can’t work say what is missing with report_gap.' : ''} With \`file\` (a file id or the name of an open file) it searches that file’s own editor tools instead, to work in a file other than this chat’s; with \`project\` (a project folder), that project’s tools.`,
        input_schema: { type: 'object', properties: { query: { type: 'string', description: 'What you want to do, in a few words; or a kind of tool from the list' }, ...ELSEWHERE }, required: ['query'] },
        async run({ query, file, project }, ctx) {
          const found = await ctx.find(String(query || ''), scopeFor(ctx.scope, { file, project }));
          // (Nothing does it: the chat can write the tool itself and keep it, saved/tools.cjs. An engine with the lean
          // list has never seen save_tool, so the answer hands it over whole, with how to run it: on 2026-12-25 real
          // Codex was told only its name and answered that Kea had no tool to create one.)
          const build = !file && !project && canBuild;
          // (A search written as a sentence has words no tool has: the closest tools are given, not nothing.)
          const near = found.length ? [] : (await ctx.find(String(query || ''), scopeFor(ctx.scope, { file, project }), { near: true, limit: 5 })).filter((r) => !build || r.id !== builder.id);
          if (!found.length) return `No tool matches ${near.length ? 'all of ' : ''}“${short(String(query || ''), 80)}”. ${near.length ? `The closest:\n${near.map(entry).join('\n')}\nIf none of these does it, try` : 'Try'} other words${families ? `, or one of: ${families}` : ''}.${build ? `\nIf Kea has no tool for it, don’t stop here: write one now with save_tool (it is kept for every later chat), then run the new tool for the answer. ${VIA} This is save_tool:\n${entry(builder)}` : ''}`;
          return `${found.map(entry).join('\n')}${build && !found.some((r) => r.id === builder.id) ? `\nIf none of these does what was asked, write the missing tool with save_tool: find_tools “save_tool” gives its input. ${VIA}` : ''}`;
        }
      },
      {
        id: 'use_tool',
        title: 'Use a tool',
        pinned: true,
        // (What it runs is checked by the gate as its own record.)
        effect: 'read',
        description: 'Run one of Kea’s tools by its name: {"tool": "<tool name>", "input": {…that tool’s input…}}. `tool` is always needed: the exact name find_tools returned, or one you were told about. It runs exactly as if you had called that tool directly. Use find_tools first when you don’t know the name or the input. With `file` (a file id or the name of an open file) it runs that file’s editor tool, to change a file other than this chat’s; with `project` (a project folder), that project’s tool.',
        input_schema: {
          type: 'object',
          properties: {
            tool: { type: 'string', description: 'Required. The exact name of the tool to run, for example "read_document".' },
            input: { type: 'object', description: 'That tool’s own input, as find_tools showed it. Leave out or {} when it takes none.' },
            ...ELSEWHERE
          }
          // (No "required" here: a call without `tool` reaches run() below, which says exactly what to send.)
        },
        async run(args, ctx) {
          const { file, project } = args || {};
          // (Models reach for other names for the same thing: taken, so the call isn't wasted.)
          const name = String(args?.tool || args?.name || args?.tool_name || '').trim();
          if (!name) return { ok: false, text: 'use_tool needs the name of the tool to run: {"tool": "<tool name>", "input": {…}}. find_tools lists the names.' };
          if (name === 'use_tool' || name === 'find_tools') return { ok: false, text: 'Call that one directly.' };
          let input = args?.input ?? args?.arguments ?? args?.args;
          if (typeof input === 'string') {
            try {
              input = JSON.parse(input);
            } catch {
              return { ok: false, text: `The input for ${name} must be an object: {"tool": "${name}", "input": {…}}.` };
            }
          }
          return ctx.call(name, input && typeof input === 'object' ? input : {}, scopeFor(ctx.scope, { file, project }));
        }
      }
    ];
  }
};
