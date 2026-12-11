// "Test with sample inputs" (Kea P8: pipeline evaluations, like n8n's Evaluations). Run this draft and another version
// of the pipeline (the published one by default, or any saved version) over a few sample inputs, have the AI judge
// each pair blind against a rubric, and see which did better, sample by sample. The runs are test runs with real AI
// steps: nothing is sent, nothing outside Kea is touched, files go only to the scratch folder. Shows the estimate
// before it starts.
import { useEffect, useMemo, useRef, useState } from 'react';
import { Loader2, Scale, X } from 'lucide-react';
import { api } from '../../lib/api';
import { uid } from '../../lib/util';
import { useTabs } from '../../store';
import { executeFlow, lastOutputs } from '../../lib/pipelines/engine';
import { estimateRun } from '../../lib/pipelines/estimate';
import { evaluatePipelines, samplesFromText, type EvalReport } from '../../lib/pipelines/evals';
import { judgeFnOf } from '../../lib/pipelines/nodes/compare';
import { isTrigger } from '../../lib/pipelines/specs';
import { topoOrder } from '../../lib/pipelines/graph';
import { loadFlowFile } from '../../lib/pipelines/runner';
import { money } from '../../lib/pipelines/variants';
import type { Flow, Item } from '../../lib/pipelines/types';
import type { FlowVersion } from '../../lib/pipelines/format';

const clip = (s: string, n = 400) => (s.length > n ? `${s.slice(0, n)}…` : s);
const show = (items: Item[]) => clip(items.map((i) => i.text || (i.files || []).map((f) => f.split(/[\\/]/).pop()).join(', ') || JSON.stringify(i.json)).join('\n'));

export function EvalDialog({ flow, published, history, tabId, stepCost, onClose }: { flow: Flow; published: Flow | null; history: FlowVersion[]; tabId: string; stepCost: number; onClose: () => void }) {
  const choices = useMemo(() => [...(published ? [{ id: 'published', label: 'The published version', flow: published }] : []), ...history.slice(0, 10).map((v) => ({ id: v.id, label: `${v.label} (${new Date(v.at).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })})`, flow: v.flow }))], [published, history]);
  const [other, setOther] = useState(choices[0]?.id || '');
  const [samples, setSamples] = useState('');
  const [rubric, setRubric] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  // (Escape closes it, like Kea's other dialogs; not while a test runs. UI audit 2026-12-11.)
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === 'Escape' && !busy && onClose();
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [busy, onClose]);
  const [report, setReport] = useState<EvalReport | null>(null);
  const [error, setError] = useState('');
  const stop = useRef({ stopped: false, fns: [] as (() => void)[] });
  const list = samplesFromText(samples);
  const against = choices.find((c) => c.id === other);
  const est = estimateRun(flow, null, stepCost);
  const est2 = against ? estimateRun(against.flow, null, stepCost) : est;
  const aiRuns = list.length * (est.aiRuns + est2.aiRuns) + list.length * 2;
  const cost = list.length * ((est.cost || 0) + (est2.cost || 0)) + list.length * 2 * 0.05;

  const runOne = async (f: Flow, items: Item[]) => {
    let order: string[];
    try {
      order = topoOrder(f);
    } catch {
      order = f.nodes.map((n) => n.id);
    }
    const first = order.find((id) => isTrigger(f.nodes.find((n) => n.id === id)!.type));
    const folder = (await api.testRunFolder?.().catch(() => '')) || '';
    const opened = new Set<string>();
    const path = useTabs.getState().tabs.find((t) => t.id === tabId)?.path || null;
    try {
      const r = await executeFlow({
        flow: f,
        execId: uid(),
        trigger: 'test',
        dry: true,
        dryAi: 'real',
        ...(first ? { start: { node: first, items } } : { seed: items }),
        stopped: () => stop.current.stopped,
        host: { tabId, folder, ask: () => Promise.reject(new Error('A test run doesn’t stop for you.')), opened: (t) => opened.add(t), onStop: (fn) => stop.current.fns.push(fn) },
        loadFlow: (ref) => loadFlowFile(ref, path)
      });
      const bad = Object.values(r.nodes).find((n) => n.status === 'failed');
      return { ok: r.status === 'done', items: lastOutputs(f, r.nodes), ...(bad ? { error: bad.error } : {}) };
    } finally {
      for (const t of opened) if (!useTabs.getState().tabs.find((x) => x.id === t)?.dirty) useTabs.getState().closeTab(t);
    }
  };
  const start = async () => {
    const judge = judgeFnOf();
    if (!against || !judge) return;
    stop.current = { stopped: false, fns: [] };
    setError('');
    setReport(null);
    setBusy('Starting…');
    try {
      const rep = await evaluatePipelines({
        versions: [
          { name: 'This draft', flow },
          { name: against.id === 'published' ? 'Published' : 'Saved version', flow: against.flow }
        ],
        samples: list,
        rubric: rubric
          .split(/\r?\n/)
          .map((l) => l.trim())
          .filter(Boolean)
          .map((criterion) => ({ criterion, weight: 1 })),
        task: `The pipeline “${flow.name}”: ${flow.nodes.map((n) => n.title).join(' → ')}`,
        run: (f, s) => runOne(f, s.items),
        ask: (req) => judge(req, { onStop: (fn) => stop.current.fns.push(fn), stopped: () => stop.current.stopped, execId: uid(), node: { id: 'eval', type: 'compare', title: 'Evaluation', x: 0, y: 0, config: {} } }),
        stopped: () => stop.current.stopped,
        onProgress: (d, t, what) => setBusy(`${what}… (${d} of ${t})`)
      });
      setReport(rep);
    } catch (e: any) {
      setError(String(e?.message || e));
    } finally {
      setBusy(null);
    }
  };
  const cancel = () => {
    stop.current.stopped = true;
    for (const f of stop.current.fns.splice(0))
      try {
        f();
      } catch {}
  };
  return (
    <div className="scrim" onMouseDown={(e) => e.target === e.currentTarget && !busy && onClose()}>
      <div className="dialog fl-eval" data-testid="flow-eval">
        <div className="ai-settings-head">
          <h2>
            <Scale size={18} /> Test with sample inputs
          </h2>
          <button className="icon-btn sm" onClick={() => (cancel(), onClose())} title="Close">
            <X size={16} />
          </button>
        </div>
        <p className="fl-help">Runs this draft and another version on the same samples, then the AI judges each pair without knowing which is which. Test runs: the AI steps are real (they cost), nothing is sent, and files go only to a scratch folder.</p>
        {!choices.length ? (
          <p className="fl-help">There’s no other version to compare with yet. Publish the pipeline (or save it twice) first.</p>
        ) : (
          <>
            <label className="fl-field">
              <span className="fl-label">Compare this draft with</span>
              <select className="select" value={other} onChange={(e) => setOther(e.target.value)}>
                {choices.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="fl-field">
              <span className="fl-label">Sample inputs, one per line (up to 10)</span>
              <textarea className="input" rows={4} value={samples} onChange={(e) => setSamples(e.target.value)} placeholder={'Our new summer smoothie menu\nA 20% off weekend sale\nThe new opening hours'} data-testid="flow-eval-samples" />
              <span className="fl-help">Each line starts one run, as the text the pipeline’s first step gives.</span>
            </label>
            <label className="fl-field">
              <span className="fl-label">What makes a result good (one per line)</span>
              <textarea className="input" rows={3} value={rubric} onChange={(e) => setRubric(e.target.value)} placeholder={'A hook in the first line\nMatches our friendly voice\nNo made-up facts'} />
              <span className="fl-help">Empty: overall quality.</span>
            </label>
            <div className="fl-row">
              <span className="fl-help">{list.length ? `About ${aiRuns} AI request${aiRuns === 1 ? '' : 's'}, roughly ${money(cost) || '$0.00'} at API prices.` : 'Add at least one sample.'}</span>
              <span className="tb-spacer" />
              {busy ? (
                <>
                  <span className="fl-help">
                    <Loader2 size={13} className="spin-slow" /> {busy}
                  </span>
                  <button className="btn sm" onClick={cancel}>
                    Stop
                  </button>
                </>
              ) : (
                <button className="btn primary sm" disabled={!list.length || !against} onClick={start} data-testid="flow-eval-start">
                  Run the test
                </button>
              )}
            </div>
          </>
        )}
        {error && <p className="fl-help bad">{error}</p>}
        {report && (
          <div data-testid="flow-eval-report">
            <p>
              <b>{report.text}</b>
            </p>
            <table className="fl-eval-table">
              <thead>
                <tr>
                  <th>Sample</th>
                  {report.versions.map((v) => (
                    <th key={v}>{v}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {report.rows.map((r, i) => (
                  <tr key={i}>
                    <td>{list[i]?.items[0]?.text || r.sample}</td>
                    {r.cells.map((c, k) => (
                      <td key={k} className={r.best === k ? 'best' : ''}>
                        {r.scores[k] && (
                          <div>
                            <b>{r.scores[k]!.total.toFixed(1)}/10</b> <span className="fl-help">{r.scores[k]!.reason}</span>
                          </div>
                        )}
                        {c.status === 'failed' ? <span className="fl-help bad">Failed: {c.error}</span> : <div className="fl-eval-out">{show(c.items)}</div>}
                      </td>
                    ))}
                  </tr>
                ))}
                <tr>
                  <td>
                    <b>Average</b>
                  </td>
                  {report.totals.map((t, k) => (
                    <td key={k}>
                      <b>{t.average == null ? '—' : `${t.average.toFixed(1)}/10`}</b> <span className="fl-help">· best on {t.wins} · {Math.round(t.ms / 1000)} s a run{t.failed ? ` · ${t.failed} failed` : ''}</span>
                    </td>
                  ))}
                </tr>
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
