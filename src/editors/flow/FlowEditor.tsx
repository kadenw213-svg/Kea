// The pipeline editor (Kea 0.131): a .keaflow file opened in a tab, like any other editor. A canvas of steps (nodes) and
// links, the selected step's settings on the right (generated from its type: specs.ts), Run / Stop / Continue, and the
// run log underneath. Undo and redo cover every change (a drag, a setting, each AI tool call); it saves and autosaves
// through saveTabFile like the other editors. Its AI tools (aiTools.ts) let the side panel and the Home chat build and
// run pipelines.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { LayoutGrid, ListChecks, MoreVertical, Play, Plus, Redo2, RotateCw, Save, Square, Undo2, Workflow } from 'lucide-react';
import type { Tab } from '../../store';
import { editorRegistry, proxyAi, setDirty, toast, useTabs, type AiHooks } from '../../store';
import { saveTabFile } from '../../lib/save';
import { baseName } from '../../lib/fileTypes';
import { isUntitledName } from '../../lib/fileNames';
import { MenuButton } from '../../components/Popover';
import { ToolbarFit } from '../../components/ToolbarFit';
import { AssistantButton } from '../../components/assistant/AssistantPanel';
import { parseFlow, serializeFlow, makeNode, TEMPLATES } from '../../lib/pipelines/format';
import { autoLayout, blocking, linkProblem, validate } from '../../lib/pipelines/graph';
import { specOf } from '../../lib/pipelines/specs';
import { pipelineTools, describeFlow } from '../../lib/pipelines/aiTools';
import { runPipeline, stopPipeline, usePipelineRuns, runHistory } from '../../lib/pipelines/runner';
import type { Execution, Flow, FlowEdge, FlowNode } from '../../lib/pipelines/types';
import { Canvas, CARD_W, type View } from './Canvas';
import { NodePanel } from './NodePanel';
import { NodePicker } from './NodePicker';
import { RunLog } from './RunLog';
import { ActiveSwitch, TriggerCardStatus } from './TriggerBar';
import './flow.css';

const UNDO_MAX = 200;

export default function FlowEditor({ tab, active }: { tab: Tab; active: boolean }) {
  const [loadError, setLoadError] = useState('');
  const [flow, setFlowState] = useState<Flow>(() => {
    try {
      return parseFlow(tab.data, baseName(tab.name));
    } catch (e: any) {
      setTimeout(() => setLoadError(String(e?.message || e)));
      return parseFlow(null, baseName(tab.name));
    }
  });
  // (The ref is the truth between renders: only setFlow writes it. A render can run with an older state value (a
  // synchronous re-render from the tab store while an AI tool call's update is still queued), and must not put that
  // older pipeline back: it lost the AI's earlier add_node calls in one turn.)
  const flowRef = useRef(flow);
  const [lastRun, setLastRun] = useState<Execution | null>(flow.lastRun || null);
  const lastRunRef = useRef(lastRun);
  const keepRun = (e: Execution | null) => {
    lastRunRef.current = e;
    setLastRun(e);
  };
  const [viewing, setViewing] = useState<Execution | null>(null);
  const [history, setHistory] = useState<Execution[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [drag, setDrag] = useState<Record<string, { x: number; y: number }> | null>(null);
  const [view, setView] = useState<View>({ x: 40, y: 20, z: 1 });
  const [picker, setPicker] = useState<{ screen: { x: number; y: number }; at: { x: number; y: number }; from?: string } | null>(null);
  const [showLog, setShowLog] = useState(!!flow.lastRun);
  const past = useRef<Flow[]>([]);
  const future = useRef<Flow[]>([]);
  const lastCoalesce = useRef<{ key: string; at: number } | null>(null);
  const [, bump] = useState(0);
  const fitRef = useRef<(() => void) | null>(null);
  const live = usePipelineRuns((s) => s.runs[tab.id]);
  const running = !!live && (live.exec.status === 'running' || live.exec.status === 'needs');

  // ---------- Changes and undo ----------
  const setFlow = (f: Flow) => {
    flowRef.current = f;
    setFlowState(f);
  };
  const commit = useCallback(
    (next: Flow, _label: string, coalesce?: string) => {
      const now = Date.now();
      const same = coalesce && lastCoalesce.current?.key === coalesce && now - lastCoalesce.current.at < 1200;
      if (!same) {
        past.current.push(flowRef.current);
        if (past.current.length > UNDO_MAX) past.current.shift();
      }
      lastCoalesce.current = coalesce ? { key: coalesce, at: now } : null;
      future.current = [];
      setFlow(next);
      setDirty(tab.id, true);
      bump((x) => x + 1);
    },
    [tab.id]
  );
  const undo = () => {
    const p = past.current.pop();
    if (!p) return;
    future.current.push(flowRef.current);
    lastCoalesce.current = null;
    setFlow(p);
    setDirty(tab.id, true);
    bump((x) => x + 1);
  };
  const redo = () => {
    const n = future.current.pop();
    if (!n) return;
    past.current.push(flowRef.current);
    lastCoalesce.current = null;
    setFlow(n);
    setDirty(tab.id, true);
    bump((x) => x + 1);
  };

  const shown: Flow = useMemo(() => (drag ? { ...flow, nodes: flow.nodes.map((n) => (drag[n.id] ? { ...n, ...drag[n.id] } : n)) } : flow), [flow, drag]);
  const problems = useMemo(() => validate(flow), [flow]);
  const selNode = selected && !selected.startsWith('edge:') ? flow.nodes.find((n) => n.id === selected) || null : null;

  const patchNode = (id: string, patch: Partial<FlowNode>, label: string, coalesce?: string) => {
    const f = flowRef.current;
    commit({ ...f, nodes: f.nodes.map((n) => (n.id === id ? { ...n, ...patch } : n)) }, label, coalesce);
  };
  const removeNode = (id: string) => {
    const f = flowRef.current;
    commit({ ...f, nodes: f.nodes.filter((n) => n.id !== id), edges: f.edges.filter((e) => e.from !== id && e.to !== id) }, 'Remove step');
    setSelected(null);
  };
  const removeEdge = (e: FlowEdge) => {
    const f = flowRef.current;
    commit({ ...f, edges: f.edges.filter((x) => !(x.from === e.from && x.to === e.to && (x.fromPort || 'out') === (e.fromPort || 'out'))) }, 'Unlink');
    setSelected(null);
  };
  const connect = (from: string, to: string) => {
    const f = flowRef.current;
    const why = linkProblem(f, { from, to });
    if (why) return toast(why);
    commit({ ...f, edges: [...f.edges, { from, to }] }, 'Link');
  };
  const addNode = (type: string, at: { x: number; y: number }, from?: string) => {
    const f = flowRef.current;
    const node = makeNode(f, type, at);
    const next: Flow = { ...f, nodes: [...f.nodes, node], edges: [...f.edges] };
    if (from && !linkProblem(next, { from, to: node.id })) next.edges.push({ from, to: node.id });
    commit(next, `Add ${specOf(type)?.title || type}`);
    setSelected(node.id);
  };
  const tidy = () => {
    const f = flowRef.current;
    const pos = autoLayout(f);
    commit({ ...f, nodes: f.nodes.map((n) => ({ ...n, ...(pos[n.id] || {}) })) }, 'Tidy up');
    setTimeout(() => fitRef.current?.(), 30);
  };
  const applyTemplate = (id: string) => {
    const t = TEMPLATES.find((x) => x.id === id);
    if (!t) return;
    commit({ ...t.make(), settings: flowRef.current.settings }, `Start from ${t.name}`);
    // A new, untitled pipeline takes the template's name (its first save is named after it).
    const now = useTabs.getState().tabs.find((x) => x.id === tab.id);
    if (now && !now.path && isUntitledName('flow', now.name)) useTabs.getState().updateTab(tab.id, { name: `${t.name.replace(/[<>:"/\\|?*]/g, ' ')}.keaflow` });
    setTimeout(() => fitRef.current?.(), 30);
  };

  // ---------- Running ----------
  const start = async (opts: { resume?: Execution | null; trigger?: string } = {}) => {
    setShowLog(true);
    setViewing(null);
    const f = flowRef.current;
    const errors = blocking(validate(f));
    if (errors.length) {
      toast(errors[0].text, 'error');
      if (errors[0].node) setSelected(errors[0].node);
      return false;
    }
    runPipeline(tab.id, f, {
      trigger: opts.trigger || 'manual',
      resume: opts.resume,
      onChange: (e) => {
        keepRun(e);
        if (e.status !== 'running') setDirty(tab.id, true);
      }
    })
      .then(() => runHistory(useTabs.getState().tabs.find((x) => x.id === tab.id)?.path || null).then(setHistory))
      .catch((e) => toast(String(e?.message || e), 'error'));
    return true;
  };
  const resumable = !running && !!lastRun && (lastRun.status === 'stopped' || lastRun.status === 'failed') && Object.values(lastRun.nodes).some((n) => n.status === 'done');
  useEffect(() => {
    runHistory(tab.path).then(setHistory);
  }, [tab.path]);

  // ---------- Saving ----------
  const build = async () => new TextEncoder().encode(serializeFlow({ ...flowRef.current, lastRun: lastRunRef.current }));
  const save = (saveAs: boolean) => saveTabFile(tab.id, [{ name: 'Kea pipeline', ext: 'keaflow', build }], saveAs, { suggestedName: flowRef.current.name });

  // ---------- The AI ----------
  const aiRef = useRef<AiHooks>(null as any);
  aiRef.current = {
    noun: 'pipeline',
    context: () => `[Open pipeline: “${flowRef.current.name}” (${tab.name}). Build or change it with list_node_types, describe_pipeline, add_node, update_node, remove_node, connect, disconnect, layout; run_pipeline runs it.]`,
    getDocument: async () => {
      const text = describeFlow(flowRef.current);
      return { full: text, sections: [{ id: 'pipeline', label: 'Pipeline', text }] };
    },
    beginStep: () => {
      lastCoalesce.current = null;
    },
    tools: pipelineTools({
      get: () => flowRef.current,
      commit: (next, label) => commit(next, label),
      run: async () => {
        if (running) return 'It is already running. The run log shows each step.';
        const ok = await start({ trigger: 'ai' });
        if (!ok) throw new Error(`It can’t run yet: ${blocking(validate(flowRef.current)).map((p) => p.text).join(' ')}`);
        return 'Started. It runs step by step in the pipeline’s tab; checkpoints wait for the person, and the run log shows each step.';
      }
    })
  };
  const handlers = useRef({ save });
  handlers.current = { save };
  useEffect(() => {
    editorRegistry.set(tab.id, { save: (a) => handlers.current.save(a), debugBuild: () => build(), ai: proxyAi(aiRef) });
  }, [tab.id]);

  // ---------- Keys ----------
  useEffect(() => {
    if (!active) return;
    const onKey = (e: KeyboardEvent) => {
      // (Typing in a box, or keys meant for another pane or the side panel, are left alone.)
      const t = e.target instanceof Element ? e.target : null;
      if (t && t !== document.body && (t.closest('input, textarea, select, [contenteditable="true"]') || !t.closest(`.pane[data-tab="${CSS.escape(tab.id)}"]`))) return;
      const k = e.key.toLowerCase();
      if ((e.ctrlKey || e.metaKey) && k === 'z' && !e.shiftKey) (e.preventDefault(), undo());
      else if ((e.ctrlKey || e.metaKey) && (k === 'y' || (k === 'z' && e.shiftKey))) (e.preventDefault(), redo());
      else if ((k === 'delete' || k === 'backspace') && selected) {
        e.preventDefault();
        if (selected.startsWith('edge:')) {
          const [from, to] = selected.slice(5).split('>');
          removeEdge({ from, to });
        } else removeNode(selected);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });
  useEffect(() => {
    if (flow.nodes.length) setTimeout(() => fitRef.current?.(), 60);
  }, []);

  const run = viewing || live?.exec || lastRun;
  const pickerFrom = picker?.from;
  if (loadError)
    return (
      <div className="flow-editor">
        <div className="center-fill">
          <div className="empty-note">{loadError}</div>
        </div>
      </div>
    );
  return (
    <div className="flow-editor">
      <div className="toolbar">
        <button className="icon-btn" title="Undo (Ctrl+Z)" disabled={!past.current.length} onClick={undo}>
          <Undo2 size={18} />
        </button>
        <button className="icon-btn" title="Redo (Ctrl+Y)" disabled={!future.current.length} onClick={redo}>
          <Redo2 size={18} />
        </button>
        <div className="tb-sep" />
        <button
          className="btn sm"
          title="Add a step"
          onClick={(e) => {
            const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
            const f = flowRef.current;
            const after = selNode && specOf(selNode.type)?.outputs.length ? selNode : null;
            const right = f.nodes.reduce((m, n) => Math.max(m, n.x), -200);
            setPicker({ screen: { x: r.left, y: r.bottom + 6 }, at: after ? { x: after.x + CARD_W + 70, y: after.y } : { x: right + 280, y: 160 }, from: after?.id });
          }}
        >
          <Plus size={15} /> Add step
        </button>
        <button className="btn sm ghost" title="Put the steps in order, left to right" onClick={tidy} disabled={!flow.nodes.length}>
          <LayoutGrid size={15} /> Tidy up
        </button>
        <div className="tb-sep" />
        {running ? (
          <button className="btn sm danger" onClick={() => stopPipeline(tab.id)} title="Stop the run (the AI stops too)" data-testid="flow-stop">
            <Square size={14} /> Stop
          </button>
        ) : (
          <button className="btn primary sm" onClick={() => start()} disabled={!flow.nodes.length} title="Run the pipeline" data-testid="flow-run">
            <Play size={14} /> Run
          </button>
        )}
        {resumable && (
          <button className="btn sm tonal" onClick={() => start({ resume: lastRun })} title="Run the steps that didn’t finish; finished steps keep their results">
            <RotateCw size={14} /> Continue
          </button>
        )}
        <ActiveSwitch tabId={tab.id} flow={flow} />
        {run && (
          <button className={`btn sm ghost ${showLog ? 'on' : ''}`} onClick={() => setShowLog((s) => !s)} title="Show or hide the run log">
            <ListChecks size={15} /> Run log
          </button>
        )}
        <div className="tb-spacer" />
        <ToolbarFit />
        <div className="tb-end">
          <AssistantButton />
          <button className="btn primary sm" onClick={() => save(false)} title="Save (Ctrl+S)">
            <Save size={16} /> Save
          </button>
          <MenuButton
            align="right"
            button={() => (
              <button className="icon-btn" title="More">
                <MoreVertical size={18} />
              </button>
            )}
          >
            {(close) => (
              <>
                <button className="menu-item" onClick={() => (save(true), close())}>
                  <Save size={16} /> Save as… <span className="kbd">Ctrl+Shift+S</span>
                </button>
                <button className="menu-item" onClick={() => (close(), setPicker(null), commit({ ...flowRef.current, nodes: [], edges: [] }, 'Clear'))} disabled={!flow.nodes.length}>
                  <Workflow size={16} /> Start over (keeps undo)
                </button>
              </>
            )}
          </MenuButton>
        </div>
      </div>
      <div className="fl-body">
        <div className="fl-main">
          <Canvas
            flow={shown}
            run={run}
            problems={problems}
            selected={selected}
            onSelect={setSelected}
            view={view}
            setView={setView}
            fitRef={fitRef}
            onMove={(pos, done) => {
              if (!done) return setDrag(pos);
              setDrag(null);
              const f = flowRef.current;
              commit({ ...f, nodes: f.nodes.map((n) => (pos[n.id] ? { ...n, ...pos[n.id] } : n)) }, 'Move');
            }}
            onConnect={connect}
            onRemoveEdge={removeEdge}
            cardExtra={(n) => <TriggerCardStatus tabId={tab.id} node={n} />}
            onAddAt={(screen, at, from) => setPicker({ screen, at, from })}
            empty={
              !flow.nodes.length && (
                <div className="fl-empty" onPointerDown={(e) => e.stopPropagation()} data-testid="flow-start">
                  <div className="fl-empty-card">
                    <h2>Start a pipeline</h2>
                    <p>Chain steps that run on their own: the AI writes or edits, Kea’s editors do their part, and the pipeline stops when it needs you.</p>
                    <div className="fl-tpls">
                      {TEMPLATES.map((t) => (
                        <button key={t.id} className="fl-tpl" onClick={() => applyTemplate(t.id)} data-template={t.id}>
                          <b>{t.name}</b>
                          <span>{t.what}</span>
                        </button>
                      ))}
                      <button className="fl-tpl" onClick={() => addNode('manual', { x: 80, y: 160 })}>
                        <b>Blank</b>
                        <span>Start with a Manual start step and add your own.</span>
                      </button>
                    </div>
                    <p className="fl-help">Or press ✦ and tell the AI what you want, e.g. “write 3 scripts, wait for me to record, then edit each into a TikTok”.</p>
                  </div>
                </div>
              )
            }
          />
          {showLog && run && <RunLog flow={flow} run={run} ask={!viewing ? live?.ask : undefined} history={history} onPick={(r) => setViewing(r.id === (live?.exec || lastRun)?.id ? null : r)} onClose={() => setShowLog(false)} />}
        </div>
        <NodePanel
          flow={flow}
          node={selNode}
          problems={problems}
          onNode={(patch, label, coalesce) => selNode && patchNode(selNode.id, patch, label, coalesce)}
          onRemove={() => selNode && removeNode(selNode.id)}
          onFlow={(patch, label, coalesce) => commit({ ...flowRef.current, ...patch }, label, coalesce)}
        />
      </div>
      <div className="statusbar">
        <span>
          {flow.nodes.length} step{flow.nodes.length === 1 ? '' : 's'} · {flow.edges.length} link{flow.edges.length === 1 ? '' : 's'}
        </span>
        <span>{blocking(problems).length ? `${blocking(problems).length} thing${blocking(problems).length === 1 ? '' : 's'} to fix before it can run` : flow.nodes.length ? 'Ready to run' : ''}</span>
        <span className="grow" />
        <span>Pipeline</span>
      </div>
      {picker && (
        <NodePicker
          at={picker.screen}
          noTriggers={!!pickerFrom}
          onClose={() => setPicker(null)}
          onPick={(type) => {
            addNode(type, picker.at, picker.from);
            setPicker(null);
          }}
        />
      )}
    </div>
  );
}
