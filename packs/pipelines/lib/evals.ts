// Pipelines: evaluations (Kea P8, the next tier after Compare; n8n's Evaluations). Run two versions of a pipeline (the
// draft on the canvas and the published one) over the same few sample inputs, have the AI judge score each pair blind
// against a rubric, and add it up: which version did better, on which samples, and what each cost in time.
// Pure: how a pipeline runs and how the judge is asked are handed in (the app: packs/pipelines/ui/flow/EvalDialog.tsx; tests:
// fakes), so it's tested directly.
import type { Flow, Item } from './types';
import { judgeRequest, parseJudge, mergeJudgements, type CompareOption, type JudgeResult } from './nodes/compare';
import { blindOrder, LETTERS } from './variants';

export interface EvalSample {
  label: string;
  items: Item[];
}
export interface EvalCell {
  status: 'done' | 'failed';
  items: Item[];
  error?: string;
  ms: number;
}
export interface EvalRow {
  sample: string;
  /** By version index. */
  cells: EvalCell[];
  /** By version index: the judge's total (0–10) and reason; missing when it couldn't be judged. */
  scores: ({ total: number; reason: string } | null)[];
  /** The version index that did best on this sample, or null (a tie, or nothing to judge). */
  best: number | null;
}
export interface EvalReport {
  versions: string[];
  rows: EvalRow[];
  /** By version: average score over the samples it was judged on, wins, failures, and average time. */
  totals: { average: number | null; wins: number; failed: number; ms: number }[];
  /** In plain words. */
  text: string;
}

/** Sample inputs from text: one sample per line (blank lines skipped), each one item with that text. */
export const samplesFromText = (text: string): EvalSample[] =>
  String(text || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .slice(0, 10)
    .map((l, i) => ({ label: `Sample ${i + 1}`, items: [{ json: { sample: i + 1 }, text: l }] }));

export interface EvalOptions {
  versions: { name: string; flow: Flow }[];
  samples: EvalSample[];
  /** Run one version on one sample: what its last steps gave, or why it failed. */
  run(flow: Flow, sample: EvalSample): Promise<{ ok: boolean; items: Item[]; error?: string }>;
  /** Ask the AI judge (a JudgeRequest's model, system and prompt); resolves with its answer text. */
  ask(req: ReturnType<typeof judgeRequest>): Promise<string>;
  rubric?: any;
  task?: string;
  /** Judge each pair twice, in reverse order (default on). */
  swap?: boolean;
  stopped?(): boolean;
  onProgress?(done: number, total: number, what: string): void;
  rng?(): number;
  now?(): number;
}

/** Run every version on every sample, judge each sample's results blind, and add it up. */
export async function evaluatePipelines(o: EvalOptions): Promise<EvalReport> {
  const now = o.now || Date.now;
  const total = o.samples.length * (o.versions.length + 1);
  let done = 0;
  const rows: EvalRow[] = [];
  for (const s of o.samples) {
    if (o.stopped?.()) break;
    const cells: EvalCell[] = [];
    for (const v of o.versions) {
      o.onProgress?.(done, total, `${v.name} on ${s.label}`);
      const t0 = now();
      let r: { ok: boolean; items: Item[]; error?: string };
      try {
        r = await o.run(v.flow, s);
      } catch (e: any) {
        r = { ok: false, items: [], error: String(e?.message || e) };
      }
      cells.push({ status: r.ok ? 'done' : 'failed', items: r.items, ...(r.error ? { error: r.error } : {}), ms: now() - t0 });
      done++;
    }
    // Blind: the judge sees A, B in a shuffled order, never which version is which.
    const order = blindOrder(o.versions.length, o.rng);
    const opts: CompareOption[] = order.map((k, i) => ({ label: LETTERS[i], name: o.versions[k].name, variant: k + 1, items: cells[k].items, ...(cells[k].status === 'failed' ? { error: cells[k].error || 'It failed.' } : {}) }));
    const live = opts.filter((x) => !x.error && x.items.length);
    let result: JudgeResult | null = null;
    o.onProgress?.(done, total, `Judging ${s.label}`);
    if (live.length >= 2) {
      try {
        const cfg = { task: o.task || '', rubric: o.rubric };
        const req = judgeRequest(live, cfg);
        result = parseJudge(await o.ask(req), req);
        if (o.swap !== false && !o.stopped?.()) {
          const back = judgeRequest([...live].reverse(), cfg);
          result = mergeJudgements(result, parseJudge(await o.ask(back), back));
        }
      } catch {
        result = null;
      }
    }
    done++;
    const scores = o.versions.map((_, k) => {
      const label = opts.find((x) => x.variant === k + 1)!.label;
      return result?.scores[label] ? { total: result.scores[label].total, reason: result.scores[label].reason } : null;
    });
    const top = Math.max(...scores.map((x) => x?.total ?? -1));
    const leaders = scores.map((x, k) => (x && x.total === top ? k : -1)).filter((k) => k >= 0);
    // (One that worked beats one that failed, even unjudged.)
    const onlyOk = cells.filter((c) => c.status === 'done').length === 1 ? cells.findIndex((c) => c.status === 'done') : -1;
    rows.push({ sample: s.label, cells, scores, best: leaders.length === 1 ? leaders[0] : onlyOk >= 0 && !result ? onlyOk : null });
  }
  const totals = o.versions.map((_, k) => {
    const judged = rows.map((r) => r.scores[k]).filter(Boolean) as { total: number }[];
    return {
      average: judged.length ? Math.round((judged.reduce((a, x) => a + x.total, 0) / judged.length) * 100) / 100 : null,
      wins: rows.filter((r) => r.best === k).length,
      failed: rows.filter((r) => r.cells[k]?.status === 'failed').length,
      ms: rows.length ? Math.round(rows.reduce((a, r) => a + (r.cells[k]?.ms || 0), 0) / rows.length) : 0
    };
  });
  const lead = totals.map((t, k) => ({ k, t })).sort((a, b) => (b.t.average ?? -1) - (a.t.average ?? -1) || b.t.wins - a.t.wins);
  const text = !rows.length
    ? 'Nothing was run.'
    : lead[0].t.average == null
    ? 'The AI judge couldn’t score the results, so there’s no winner. Check that both versions give text or files.'
    : lead.length > 1 && lead[0].t.average === lead[1].t.average && lead[0].t.wins === lead[1].t.wins
    ? `Both versions did as well as each other (${lead[0].t.average.toFixed(1)}/10 on average).`
    : `${o.versions[lead[0].k].name} did better: ${lead[0].t.average!.toFixed(1)}/10 on average and best on ${lead[0].t.wins} of ${rows.length} sample${rows.length === 1 ? '' : 's'}${lead[1] ? ` (${o.versions[lead[1].k].name}: ${lead[1].t.average == null ? 'not scored' : `${lead[1].t.average.toFixed(1)}/10`})` : ''}.`;
  return { versions: o.versions.map((v) => v.name), rows, totals, text };
}
