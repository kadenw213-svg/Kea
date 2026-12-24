// For the trigger tests: a stand-in for what runs a pipeline (the Pipelines pack's runner, packs/pipelines/main/run.cjs,
// handed to the trigger service with setRunner). A fired event is noted in `sent` as ['pipelines:fire', ev] and its run
// goes on until the test ends it:
//   await handlers['pipelines:triggers:hello']()                       the runner is there (Kea has started)
//   await handlers['pipelines:triggers:took'](APP, ev.id)              → true while that run is going
//   await handlers['pipelines:triggers:finished'](APP, ev.id, { status: 'done', files })
// A stop asked of the runner is noted as ['pipelines:stop', id].
export function standInRunner(svc, handlers, sent) {
  const going = new Map();
  const runner = {
    run(ev) {
      sent.push(['pipelines:fire', ev]);
      return new Promise((done) => going.set(ev.id, done));
    },
    resumed: () => null,
    stop(id) {
      sent.push(['pipelines:stop', id]);
      going.get(id)?.({ status: 'stopped' });
      going.delete(id);
    }
  };
  handlers['pipelines:triggers:hello'] = async () => void svc.setRunner(runner);
  handlers['pipelines:triggers:took'] = async (_e, id) => going.has(id);
  handlers['pipelines:triggers:finished'] = async (_e, id, r) => {
    going.get(id)?.(r || { status: 'done' });
    going.delete(id);
    await new Promise((r2) => setTimeout(r2, 5));
    return true;
  };
  return runner;
}

/** A pipeline's description with these triggers ({ id, type, config }), as text. */
export const described = (flow = {}) =>
  JSON.stringify({
    kea: 'pipeline',
    v: 2,
    id: flow.id || 'p-test',
    name: flow.name || 'Test',
    about: flow.about || '',
    triggers: (flow.nodes || flow.triggers || []).map((n) => ({ id: n.id, type: n.type, title: n.title || n.id, config: n.config || {} })),
    steps: flow.steps || [{ id: 'do', title: 'Do it', about: 'Do the work.', engine: 'claude-code', model: '' }],
    tools: []
  });
