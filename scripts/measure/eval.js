// The page script of scripts/measure-steps.cjs (run through KEA_EVAL, with window.__measureCfg set first). For each
// task it opens the task's file in a new tab, replays the scripted tool calls through window.api.tools.call under a
// chat id of its own, and returns what the gate counted for that chat. It uses only what a built copy leaves for
// harnesses (window.__kea) and the app's own API.
(async () => {
  const cfg = window.__measureCfg || { tasks: [] };
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const waitFor = async (fn, ms = 30000) => {
    const t = Date.now();
    while (Date.now() - t < ms) {
      try {
        const v = await fn();
        if (v) return v;
      } catch {}
      await sleep(100);
    }
    return null;
  };
  await waitFor(() => window.__kea && document.querySelector('.rail'));
  const tabs = () => window.__kea.useTabs().getState();
  const api = window.api;
  const open = async (o) => {
    let id;
    if (o.path) {
      const entry = await api.readFile(o.path);
      id = tabs().addTab({ kind: o.kind, name: entry.name, path: entry.path, data: entry.data });
    } else id = tabs().addTab({ kind: o.kind, name: o.name, path: null, data: null });
    if (!(await waitFor(() => window.__kea.editorRegistry.get(id)?.ai))) throw new Error(`the ${o.kind} editor didn't open`);
    // (The editor's tools reach the registry a moment after it mounts.)
    if (!(await waitFor(async () => (await api.tools.list({ tab: id })).some((t) => t.id === 'read_document')))) throw new Error('its tools never reached the registry');
    await sleep(500);
    return id;
  };
  const chars = (list) => JSON.stringify(list.map((t) => ({ name: t.id, description: t.description, input_schema: t.input_schema }))).length;

  const runs = [];
  const definitions = {};
  let build = '';
  let n = 0;
  for (const task of cfg.tasks) {
    // Which build this is: one with the batch tools runs `now`; an older one runs each of `old`'s ways.
    const probe = await open(task.open);
    const list = await api.tools.list({ tab: probe });
    const batch = list.some((t) => t.id === 'set_range') || (list.some((t) => t.id === 'find_replace') && !list.some((t) => t.id === 'format_paragraphs'));
    build = build || (list.some((t) => t.id === 'set_range' || t.id === 'find_replace') ? 'batch' : 'one-at-a-time');
    if (!definitions[task.open.kind]) {
      const lean = await api.tools.list({ tab: probe }, { mode: 'lean' });
      definitions[task.open.kind] = { pinned: lean.length, pinnedChars: chars(lean), pinnedNames: lean.map((t) => t.id), all: list.length, allChars: chars(list) };
    }
    tabs().closeTab(probe);
    const ways = batch ? { batch: task.now } : task.old;
    for (const [variant, steps] of Object.entries(ways)) {
      const rec = { task: task.id, title: task.title, variant };
      try {
        const tab = await open(task.open);
        const chat = `measure:${++n}:${task.id}`;
        const all = [{ tool: 'read_document', input: {} }, ...steps];
        const results = [];
        for (const s of all) {
          const out = await api.tools.call({ tab }, s.tool, s.input, { chat });
          results.push({ tool: s.tool, ok: !!out.ok, text: String(out.text || '').slice(0, 240) });
        }
        const st = await api.tools.stats(chat);
        const bad = results.find((r) => !r.ok || /FAILED|\d+ of \d+ (done|edits made)/.test(r.text));
        // (A tool that isn't kept loaded has to be found first on an engine with tool search: one more step, and its
        // definition is loaded then.)
        const pinned = definitions[task.open.kind].pinnedNames;
        const loads = [...new Set(steps.map((s) => s.tool))].filter((t) => !pinned.includes(t));
        rec.searches = loads.length ? 1 : 0;
        rec.loads = loads;
        rec.loadChars = chars(list.filter((t) => loads.includes(t.id)));
        Object.assign(rec, { calls: st.calls, edits: st.calls - 1, failed: st.failed + (bad && st.failed === 0 ? 1 : 0), firstFailure: bad ? `${bad.tool}: ${bad.text}` : '', inBytes: st.inBytes, outBytes: st.outBytes, byTool: st.byTool, results: results.slice(1) });
        // (What the file holds afterwards, to see the edits landed.)
        const doc = await window.__kea.editorRegistry.get(tab).ai.getDocument();
        rec.after = String(doc.annotated || doc.full || '').slice(0, 600);
        tabs().closeTab(tab);
        await sleep(200);
        // (A closed tab with changes asks to save: never here.)
        document.querySelectorAll('.scrim button').forEach((b) => /don.t save|discard/i.test(b.textContent || '') && b.click());
      } catch (e) {
        rec.error = String(e?.message || e);
      }
      runs.push(rec);
    }
  }
  return { build, definitions, runs };
})();
