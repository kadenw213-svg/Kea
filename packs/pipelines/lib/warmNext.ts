// Whether a ready spare of the person's Claude plan (electron/core/engine/planWarm.cjs) is worth starting after a pipeline step's
// AI call (M6, audit 2026-12-11). A spare costs about 230 MB and a Claude Code start, and only saves about a second on
// the next call of the same kind, so one is started only when such a call is likely soon:
//   - never in a run something else started (a schedule, an email, a file, a web hook…): nobody is waiting on it;
//   - otherwise when this step asks again (`again`: the director's turns), or a step of the same kind is still ahead of
//     this one in the pipeline.
// Pure (types only), so the tests load it directly.
import type { Flow } from './types';

/** Runs started by the person: the Run button and a test run. Anything else is a trigger's run, in the background. */
const BY_PERSON = new Set(['manual', 'test']);

export function warmNextFor(ctx: { trigger?: string; flow?: Pick<Flow, 'nodes' | 'edges'>; node?: { id: string; type?: string } }, o: { again?: boolean; sameKind?: (a: string, b: string) => boolean } = {}): boolean {
  if (!BY_PERSON.has(String(ctx.trigger || 'manual'))) return false;
  if (o.again) return true;
  const { flow, node } = ctx;
  if (!flow || !node) return false;
  const same = o.sameKind || ((a: string, b: string) => a === b);
  const byId = new Map(flow.nodes.map((n) => [n.id, n]));
  const seen = new Set([node.id]);
  const queue = [node.id];
  while (queue.length) {
    const id = queue.shift()!;
    for (const e of flow.edges) {
      if (e.from !== id || seen.has(e.to)) continue;
      seen.add(e.to);
      const n = byId.get(e.to) as { type?: string; disabled?: boolean } | undefined;
      if (n && !n.disabled && node.type && n.type && same(n.type, node.type)) return true;
      queue.push(e.to);
    }
  }
  return false;
}
