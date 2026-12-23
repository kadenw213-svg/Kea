// A stand-in for window.api.aiEngine in tests of the window's code: a script prints what Claude Code would
// (stream-json events), and the real translation (electron/core/engine/claudeCodeEngine.cjs eventsOf) turns it into
// the events and the outcome the window gets. Never a real Claude Code.
//   const engine = engineStandIn(async (id, spec, print) => { print({ type: 'assistant', ... }); return { session }; });
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
require('./worker/electronStub.cjs');
const real = require('../electron/core/engine/claudeCodeEngine.cjs');

export function engineStandIn(script) {
  const listeners = new Set();
  const stops = [];
  const sends = [];
  return {
    stops,
    async run(id, spec) {
      const st = real.newState();
      let text = '';
      let done = null;
      const print = (raw) => {
        for (const ev of real.eventsOf(st, raw)) {
          if (ev.type === 'text') text += ev.delta;
          else if (ev.type === 'message' && ev.text) text += ev.text;
          else if (ev.type === 'done') done = ev;
          for (const f of listeners) f({ run: id, ev });
        }
      };
      const r = (await script(id, spec, print)) || {};
      return { session: r.session ?? null, usage: { cacheWrite: 0, ...(done ? done.usage : st.soFar) }, turns: done?.turns || 1, steps: st.names.length, text: r.text ?? text, ...(r.error ? { error: r.error } : {}), ...(r.stopped ? { stopped: true } : {}) };
    },
    onEvent: (f) => (listeners.add(f), () => listeners.delete(f)),
    stop: async (id) => (stops.push(id), true),
    // (A message typed while a run works: kept here; `takes = false` is a run that can't take it any more.)
    sends,
    takes: true,
    async send(id, content) {
      sends.push({ id, content });
      return this.takes;
    }
  };
}
