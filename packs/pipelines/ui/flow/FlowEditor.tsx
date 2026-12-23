// The pipeline editor (Kea 0.133): a .keaflow file opened in a tab, like any other editor. A canvas of steps (nodes),
// links and sticky notes; the side panel with the selected step's Settings, Input and Output; Run / Test run / Stop /
// Continue with a usage estimate; the Runs panel underneath (every run, each step's items); Publish (triggers run the
// published version) and Version history. Undo and redo cover every change (a drag, a setting, each AI change); it
// saves and autosaves through saveTabFile like the other editors. Its AI tools (aiTools.ts, the pipeline_* set) let
// the side panel and the Home chat build, test, debug and run pipelines.
import { NeedsHere, useConnMarks } from './NeedsHere';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { MessagesSquare } from 'lucide-react';
import { ChatDrawer } from './ChatDrawer';
import { BadgeDollarSign, FileUp, ClipboardPaste, SlidersHorizontal, Copy, FlaskConical, History, Scale, LayoutGrid, ListChecks, MoreVertical, Play, Plus, Redo2, Rocket, RotateCw, Save, Sparkles, Square, StickyNote as NoteIcon, Undo2, Workflow, X } from 'lucide-react';
import type { Tab } from '../../../../src/core/packs/api/store';
import { editorRegistry, proxyAi, setDirty, toast, useTabs, type AiHooks } from '../../../../src/core/packs/api/store';
import { api } from '../../../../src/core/packs/api/api';
import { saveTabFile } from '../../../../src/core/packs/api/save';
import { setting } from '../../../../src/core/packs/api/settings';
import { baseName } from '../../../../src/core/packs/api/fileTypes';
import { isUntitledName } from '../../../../src/core/packs/api/fileNames';
import { exportPipeline } from '../../lib/library';
import { parseMemory, writeMemory, applyLines, memoryBlock, fileOf as memoryFile, TAG as MEMORY_TAG, type Memory } from '../../lib/memory';
import { plannerTools, researchList, researchLines } from '../../lib/plannerTools';
import { aiProvider } from '../../../../src/core/packs/api/plus';
import { ask as askAi } from '../../../../src/core/packs/api/assistant';
import { setAssistantOpen, setFocus } from '../../../../src/core/packs/api/assistantStore';
import { MenuButton } from '../../../../src/core/packs/api/Popover';
import { RunOnItems, SentRunChip } from './RunOn';
import { ToolbarFit } from '../../../../src/core/packs/api/ToolbarFit';
import { AssistantButton } from '../../../../src/core/packs/api/AssistantPanel';
import { parseFlow, serializeFlow, makeNode, copyPart, pastePart, sameDesign, type Versions } from '../../lib/format';
import { autoLayout, blocking, linkProblem, validate } from '../../lib/graph';
import { portsOf, specOf } from '../../lib/specs';
import { pipelineTools, describeFlow, repairPrompt, PIPELINE_GUIDE } from '../../lib/aiTools';
import { askToStart } from '../../lib/startCard';
import { biz } from '../../lib/places';
import { fixPrompt } from '../../lib/failAlert';
import { estimateRun, DEFAULT_STEP_COST } from '../../lib/estimate';
import { runPipeline, stopPipeline, usePipelineRuns, runHistory, openFlows } from '../../lib/runner';
import { readVersions, rememberVersion, publish as publishVersion } from '../../lib/versions';
import { saveBlock, type BlockEntry } from '../../lib/blocks';
import type { Execution, Flow, FlowEdge, FlowNode, Pin, StickyNote } from '../../lib/types';
import { Canvas, CARD_W, edgeKey, emptySel, type Selection, type View } from './Canvas';
import { NodePanel } from './NodePanel';
import { ModelChip } from './ModelChip';
import { modelSlotOf } from '../../lib/stepModel';
import { NodePicker } from './NodePicker';
import { RunLog } from './RunLog';
import { ActiveSwitch, TriggerCardStatus } from './TriggerBar';
import { SkillImport } from './SkillImport';
import { skillBuildPrompt } from '../../lib/skillImport';
import { ScrollText } from 'lucide-react';
import { EvalDialog } from './EvalDialog';
import { brainChoicesNow } from '../../../../src/core/packs/api/ownAi';
import { connectionsNow } from '../../lib/connectionsInfo';
import '../../lib/templates';
import './flow.css';

const UNDO_MAX = 200;
type PanelTab = 'settings' | 'input' | 'output';
/** What was copied last in Kea (in case the system clipboard can't be read). */
let lastCopy = '';

// Pipelines whose version history couldn't be saved to (said once per session).
const versionWarned = new Set<string>();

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
  // older pipeline back: it lost the AI's earlier changes in one turn.)
  const flowRef = useRef(flow);
  const [lastRun, setLastRun] = useState<Execution | null>(flow.lastRun || null);
  const lastRunRef = useRef(lastRun);
  const keepRun = (e: Execution | null) => {
    lastRunRef.current = e;
    setLastRun(e);
  };
  const [viewing, setViewing] = useState<Execution | null>(null);
  const [history, setHistory] = useState<Execution[]>([]);
  const [sel, setSel] = useState<Selection>(emptySel);
  const [drag, setDrag] = useState<{ nodes: Record<string, { x: number; y: number }>; notes: Record<string, { x: number; y: number }> } | null>(null);
  const [view, setView] = useState<View>({ x: 60, y: 40, z: 1 });
  const [picker, setPicker] = useState<{ screen: { x: number; y: number }; at: { x: number; y: number }; from?: string; port?: string } | null>(null);
  const [showLog, setShowLog] = useState(!!flow.lastRun);
  // (Kea 0.138: the chat box, for a pipeline that starts with a Chat message step.)
  const [showChat, setShowChat] = useState(false);
  const [panelTab, setPanelTab] = useState<PanelTab>('settings');
  // (Kea 0.193, owner 2026-12-21: a pipeline opens as a map the AI builds and changes; ⋯ → Edit by hand is the full editor.)
  const [handEdit, setHandEdit] = useState(() => setting('pipelines.handEdit') === true);
  const [versions, setVersions] = useState<Versions | null>(null);
  const [showVersions, setShowVersions] = useState(false);
  const [stepCost, setStepCost] = useState<number>(DEFAULT_STEP_COST);
  const [showEval, setShowEval] = useState(false);
  // (Kea 0.143: make a pipeline from your own guidelines or a Claude skill.)
  const [showSkill, setShowSkill] = useState(false);
  const past = useRef<Flow[]>([]);
  const future = useRef<Flow[]>([]);
  const lastCoalesce = useRef<{ key: string; at: number } | null>(null);
  const [, bump] = useState(0);
  const fitRef = useRef<((readable?: boolean) => void) | null>(null);
  const toWorldRef = useRef<((x: number, y: number) => { x: number; y: number }) | null>(null);
  const mouse = useRef<{ x: number; y: number } | null>(null);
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

  const shown: Flow = useMemo(
    () => (drag ? { ...flow, nodes: flow.nodes.map((n) => (drag.nodes[n.id] ? { ...n, ...drag.nodes[n.id] } : n)), notes: (flow.notes || []).map((n) => (drag.notes[n.id] ? { ...n, ...drag.notes[n.id] } : n)) } : flow),
    [flow, drag]
  );
  const problems = useMemo(() => validate(flow), [flow]);
  const selNode = sel.nodes.size === 1 && !sel.notes.size ? flow.nodes.find((n) => sel.nodes.has(n.id)) || null : null;
  // A narrow editor (a small window, or the AI sidebar open): the side panel would crush the canvas, so it becomes a
  // drawer over the canvas instead, open while a step is chosen or "Pipeline settings" is pressed.
  const bodyRef = useRef<HTMLDivElement>(null);
  const [tight, setTight] = useState(false);
  const [sideOpen, setSideOpen] = useState(false);
  useEffect(() => {
    const el = bodyRef.current;
    if (!el) return;
    // (Under 1180: with the 340 px panel beside it the canvas was squashed to about 600 px at a 1000 px window. Pipelines
    // audit 2026-12-09, "hide or move, never squash".)
    const ro = new ResizeObserver(() => setTight(el.clientWidth < 1180));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  useEffect(() => {
    if (flow.nodes.length) setTimeout(() => fitRef.current?.(true), 60);
  }, [tight]);
  const drawer = tight && (!!selNode || sideOpen);
  // (Escape closes Version history, like Kea's other dialogs. UI audit 2026-12-11.)
  useEffect(() => {
    if (!showVersions) return;
    const k = (e: KeyboardEvent) => e.key === 'Escape' && setShowVersions(false);
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [showVersions]);
  // The drawer covers the right of the canvas: a chosen step under it slides left into view (after the click, so a
  // drag that started on it isn't moved away from the pointer).
  useEffect(() => {
    const body = bodyRef.current;
    if (!drawer || !selNode || !body) return;
    const go = () => {
      const card = body.querySelector<HTMLElement>(`.fl-node[data-node="${CSS.escape(selNode.id)}"]`);
      const pane = body.querySelector<HTMLElement>('.fl-drawer');
      const canvas = body.querySelector<HTMLElement>('.fl-canvas');
      if (!card || !pane || !canvas) return;
      const c = card.getBoundingClientRect();
      const room = pane.getBoundingClientRect().left - 24;
      if (c.right <= room) return;
      const left = canvas.getBoundingClientRect().left + 16;
      const dx = Math.min(c.right - room, c.left - left);
      if (dx > 0) setView((v) => ({ ...v, x: v.x - dx }));
    };
    if (body.querySelector('.fl-canvas:active')) {
      window.addEventListener('pointerup', () => requestAnimationFrame(go), { once: true });
    } else requestAnimationFrame(go);
  }, [drawer, selNode?.id]);
  const select = (ids: string[], tabTo?: PanelTab) => {
    setSel({ nodes: new Set(ids), notes: new Set(), edge: null });
    if (tabTo) setPanelTab(tabTo);
  };

  const patchNode = (id: string, patch: Partial<FlowNode>, label: string, coalesce?: string) => {
    const f = flowRef.current;
    commit({ ...f, nodes: f.nodes.map((n) => (n.id === id ? { ...n, ...patch } : n)) }, label, coalesce);
  };
  const removeSelection = (s: Selection = sel) => {
    const f = flowRef.current;
    if (s.edge) {
      const e = f.edges.find((x) => edgeKey(x) === s.edge);
      if (e) commit({ ...f, edges: f.edges.filter((x) => x !== e) }, 'Unlink');
    } else if (s.nodes.size || s.notes.size) {
      const pins = { ...(f.pins || {}) };
      for (const id of s.nodes) delete pins[id];
      commit({ ...f, nodes: f.nodes.filter((n) => !s.nodes.has(n.id)), edges: f.edges.filter((e) => !s.nodes.has(e.from) && !s.nodes.has(e.to)), notes: (f.notes || []).filter((n) => !s.notes.has(n.id)), ...(f.pins ? { pins } : {}) }, s.nodes.size + s.notes.size > 1 ? 'Remove steps' : 'Remove');
    }
    setSel(emptySel());
  };
  const removeEdge = (e: FlowEdge) => {
    const f = flowRef.current;
    commit({ ...f, edges: f.edges.filter((x) => edgeKey(x) !== edgeKey(e)) }, 'Unlink');
    setSel(emptySel());
  };
  const connect = (e: FlowEdge) => {
    const f = flowRef.current;
    const why = linkProblem(f, e);
    if (why) return toast(why);
    commit({ ...f, edges: [...f.edges, e] }, 'Link');
  };
  const addNode = (type: string, at: { x: number; y: number }, from?: string, port?: string, extra?: { title?: string; config?: Record<string, any> }) => {
    const f = flowRef.current;
    const node = makeNode(f, type, at, extra?.title, extra?.config);
    const next: Flow = { ...f, nodes: [...f.nodes, node], edges: [...f.edges] };
    if (from) {
      const e: FlowEdge = { from, to: node.id, ...(port && port !== 'out' ? { fromPort: port } : {}) };
      const firstIn = portsOf(node.type, node.config).inputs[0]?.id;
      if (firstIn && firstIn !== 'in') e.toPort = firstIn;
      if (!linkProblem(next, e)) next.edges.push(e);
    }
    commit(next, `Add ${extra?.title || specOf(type)?.title || type}`);
    select([node.id], 'settings');
  };
  const addBlock = (b: BlockEntry, at: { x: number; y: number }, from?: string, port?: string) => addNode('subflow', at, from, port, { title: b.title, config: { file: b.path, values: Object.fromEntries(b.inputs.map((i) => [i.key, i.default ?? ''])) } });
  const addNote = () => {
    const f = flowRef.current;
    const r = document.querySelector(`.pane[data-tab="${CSS.escape(tab.id)}"] .fl-canvas`)?.getBoundingClientRect();
    const c = r && toWorldRef.current ? toWorldRef.current(r.left + r.width / 2 - 130, r.top + 60) : { x: 80, y: 40 };
    let n = (f.notes?.length || 0) + 1;
    while ((f.notes || []).some((x) => x.id === `note${n}`)) n++;
    const note: StickyNote = { id: `note${n}`, x: Math.round(c.x), y: Math.round(c.y), w: 260, h: 140, text: '' };
    commit({ ...f, notes: [...(f.notes || []), note] }, 'Add a note');
    setSel({ nodes: new Set(), notes: new Set([note.id]), edge: null });
  };
  const changeNote = (id: string, patch: Partial<StickyNote>, done: boolean) => {
    const f = flowRef.current;
    commit({ ...f, notes: (f.notes || []).map((n) => (n.id === id ? { ...n, ...patch } : n)) }, 'Change a note', done ? undefined : `note:${id}`);
  };
  const tidy = () => {
    const f = flowRef.current;
    const pos = autoLayout(f, { dx: 350, dy: 170 });
    commit({ ...f, nodes: f.nodes.map((n) => ({ ...n, ...(pos[n.id] || {}) })) }, 'Tidy up');
    setTimeout(() => fitRef.current?.(true), 30);
  };

  // ---------- Copy, paste, duplicate ----------
  const copy = () => {
    if (!sel.nodes.size && !sel.notes.size) return false;
    lastCopy = copyPart(flowRef.current, sel.nodes, sel.notes);
    navigator.clipboard?.writeText(lastCopy).catch(() => {});
    toast(`Copied ${sel.nodes.size + sel.notes.size} item${sel.nodes.size + sel.notes.size === 1 ? '' : 's'}.`);
    return true;
  };
  const pasteText = (text: string, at?: { x: number; y: number }) => {
    const r = pastePart(flowRef.current, text, at);
    if (!r) return toast('What’s on the clipboard isn’t a pipeline or steps from one.');
    commit(r.flow, 'Paste');
    setSel({ nodes: new Set(r.ids), notes: new Set(r.noteIds), edge: null });
  };
  const paste = async () => {
    const text = await navigator.clipboard?.readText().catch(() => '') || lastCopy;
    const m = mouse.current;
    const at = m && toWorldRef.current ? toWorldRef.current(m.x, m.y) : undefined;
    pasteText(text || lastCopy, at);
  };
  const duplicate = () => {
    if (!sel.nodes.size && !sel.notes.size) return;
    const f = flowRef.current;
    const xs = [...f.nodes.filter((n) => sel.nodes.has(n.id)).map((n) => n.x), ...(f.notes || []).filter((n) => sel.notes.has(n.id)).map((n) => n.x)];
    const ys = [...f.nodes.filter((n) => sel.nodes.has(n.id)).map((n) => n.y), ...(f.notes || []).filter((n) => sel.notes.has(n.id)).map((n) => n.y)];
    pasteText(copyPart(f, sel.nodes, sel.notes), { x: Math.min(...xs) + 40, y: Math.min(...ys) + 60 });
  };

  // ---------- Running ----------
  const history$ = () => runHistory(useTabs.getState().tabs.find((x) => x.id === tab.id)?.path || null).then(setHistory);
  const start = async (opts: { resume?: Execution | null; trigger?: string; step?: string; dry?: boolean; dryAi?: 'stub' | 'real'; flow?: Flow; quiet?: boolean } = {}): Promise<Execution | false> => {
    setShowLog(true);
    setViewing(null);
    const f = opts.flow || flowRef.current;
    const errors = blocking(validate(f));
    if (errors.length) {
      toast(errors[0].text, 'error');
      if (errors[0].node) select([errors[0].node], 'settings');
      return false;
    }
    const p = runPipeline(tab.id, f, {
      trigger: opts.trigger || (opts.dry ? 'test' : 'manual'),
      resume: opts.resume,
      step: opts.step,
      dry: opts.dry,
      dryAi: opts.dryAi ?? (setting('pipelines.dryAi') ? 'real' : 'stub'),
      quiet: opts.quiet,
      onChange: (e) => {
        keepRun(e);
        if (e.status !== 'running') setDirty(tab.id, true);
      }
    });
    p.then(history$).catch((e) => toast(String(e?.message || e), 'error'));
    return p.catch(() => false as const);
  };
  const resumable = !running && !!lastRun && (lastRun.status === 'stopped' || lastRun.status === 'failed') && !lastRun.dry && Object.values(lastRun.nodes).some((n) => n.status === 'done');
  useEffect(() => {
    runHistory(tab.path).then((h) => {
      setHistory(h);
      // (Audit 2026-12-09: a run Kea closed in the middle of is in the history (runner.ts keeps it as it goes) but not
      // in the saved pipeline: it becomes the last run, so Continue finishes it.)
      const newest = h[0];
      const last = lastRunRef.current;
      if (newest && !newest.dry && !usePipelineRuns.getState().runs[tab.id] && (newest.status === 'stopped' || newest.status === 'failed') && (!last || (newest.id !== last.id && newest.startedAt > last.startedAt))) keepRun(newest);
    });
    readVersions(tab.path).then(setVersions).catch(() => setVersions(null));
  }, [tab.path]);
  useEffect(() => {
    api.usage
      ?.summary(30)
      .then((s) => {
        const t = s?.byFeature?.['pipeline:ai-step'];
        // (One AI step is several requests: its tool loop. Average cost per request × about 5.)
        if (t?.calls) setStepCost(Math.max(0.005, (t.cost / t.calls) * 5));
      })
      .catch(() => {});
  }, []);
  const runStep = (id: string) => start({ step: id, resume: lastRunRef.current, trigger: 'step' });
  const pin = (id: string, p: Pin | null) => {
    const f = flowRef.current;
    const pins = { ...(f.pins || {}) };
    if (p) pins[id] = p;
    else delete pins[id];
    commit({ ...f, pins }, p ? 'Pin sample data' : 'Unpin');
  };
  const fix = (id: string) => {
    const n = flowRef.current.nodes.find((x) => x.id === id);
    const r = viewing || live?.exec || lastRunRef.current;
    const err = r?.nodes[id]?.error || 'it failed';
    setAssistantOpen(true, tab.id);
    // (One wording for "Fix it", here and from a failure alert: failAlert.ts fixPrompt.)
    setTimeout(() => askAi(tab.id, fixPrompt({ step: n?.title || id, stepId: id, error: err }), { feature: 'pipeline:fix' }), 60);
  };

  // ---------- Saving, versions, publishing ----------
  const build = async () => new TextEncoder().encode(serializeFlow({ ...flowRef.current, lastRun: lastRunRef.current }));
  const save = async (saveAs: boolean) => {
    const ok = await saveTabFile(tab.id, [{ name: 'Kea pipeline', ext: 'keaflow', build }], saveAs, { suggestedName: flowRef.current.name });
    const path = useTabs.getState().tabs.find((x) => x.id === tab.id)?.path || null;
    // (A version history Kea can't read whole is left alone, and the person is told once: audit M2.)
    if (ok && path)
      rememberVersion(path, flowRef.current)
        .then((v) => v && setVersions(v))
        .catch((e) => {
          if (versionWarned.has(path.toLowerCase())) return;
          versionWarned.add(path.toLowerCase());
          toast(String(e?.message || e), 'error');
        });
    return ok;
  };
  const doPublish = async (): Promise<string> => {
    let path = useTabs.getState().tabs.find((x) => x.id === tab.id)?.path || null;
    if (!path || useTabs.getState().tabs.find((x) => x.id === tab.id)?.dirty) {
      await save(false);
      path = useTabs.getState().tabs.find((x) => x.id === tab.id)?.path || null;
    }
    if (!path) throw new Error('Save the pipeline first, then publish it.');
    const errs = blocking(validate(flowRef.current));
    if (errs.length) throw new Error(`Fix this first: ${errs[0].text}`);
    const v = await publishVersion(path, flowRef.current);
    setVersions(v);
    return 'Published. Its triggers now run this version; changes you make stay a draft until you publish again.';
  };
  const published = versions?.published || null;
  const pubState = !published ? 'draft' : sameDesign(published.flow, flow) ? 'published' : 'changed';

  // ---------- The AI ----------
  const aiRef = useRef<AiHooks>(null as any);
  // ---------- The pipeline's hidden memory (Kea 0.167, packs/pipelines/lib/memory.ts): <name>.keamemory.md beside it ----------
  const memRef = useRef<Memory>({ entries: [] });
  const memPath = useRef('');
  const pathNow = () => useTabs.getState().tabs.find((x) => x.id === tab.id)?.path || '';
  const saveMemory = async (m: Memory) => {
    memRef.current = m;
    const p = pathNow();
    if (!p || !/\.keaflow$/i.test(p)) return;
    memPath.current = p;
    await api.writeFile(memoryFile(p), new TextEncoder().encode(writeMemory(flowRef.current.name || 'Pipeline', m))).catch(() => {});
  };
  useEffect(() => {
    const p = tab.path || '';
    if (!p || !/\.keaflow$/i.test(p) || memPath.current === p) return;
    // (A pipeline saved for the first time keeps what was noted while it was unsaved; one opened loads its own.)
    const had = memRef.current;
    memPath.current = p;
    api
      .readFile(memoryFile(p))
      .then((f) => (memRef.current = parseMemory(new TextDecoder().decode(f.data))))
      .catch(() => (had.entries.length ? saveMemory(had) : undefined));
  }, [tab.path]);
  // (A research run that finishes while the pipeline is open: the person is told, and it goes into the memory.)
  // (Kea 0.167.1, the owner: "research should save all it learns relevant to the pipeline so further work can
  // reference it". A finished run's findings, the bullets of its digest, go into the memory as Research entries, also
  // when it finished while the pipeline was closed; the whole report stays readable with research_read.)
  const researchSeen = useRef<Record<string, string>>({});
  const researchLoaded = useRef(false);
  const openedAt = useRef(new Date().toISOString());
  useEffect(() => {
    let alive = true;
    const check = async () => {
      const p = pathNow();
      if (!p) return;
      const reports = await researchList(p);
      researchLoaded.current = true;
      for (const r of reports) {
        const was = researchSeen.current[r.slug];
        researchSeen.current[r.slug] = r.status;
        if (!alive || r.status === 'running') continue;
        const mark = `[research:${r.slug}]`;
        if (r.status === 'done' && !r.imported && !memRef.current.entries.some((e) => e.text.includes(mark))) {
          await saveMemory(applyLines(memRef.current, researchLines(r).join('\n')).memory);
          toast(`Research finished: “${r.topic}”. What it found is in this pipeline’s memory now, and the sidebar can read the whole report.`, 'success');
          continue;
        }
        // (A run that failed or was stopped: said once, while the pipeline is open or since it was opened.)
        if (r.status !== 'done' && (was === 'running' || (was === undefined && r.endedAt > openedAt.current))) toast(`Research “${r.topic}” ${r.status === 'stopped' ? 'was stopped' : `didn’t finish: ${r.error}`}.`, r.status === 'stopped' ? undefined : 'error');
      }
    };
    void check();
    const t = setInterval(() => void check(), 30_000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [tab.id]);
  // The pipeline as it was when the person sent their request (the repair loop checks only what the AI changed).
  const turnStart = useRef<Flow | null>(null);
  const access = {
    get: () => flowRef.current,
    commit: (next: Flow, label: string) => commit(next, label),
    run: async () => {
      if (running) return 'It is already running. The Runs panel shows each step.';
      const ok = start({ trigger: 'ai' });
      if (!(await Promise.race([ok.then((x) => x !== false), new Promise((r) => setTimeout(() => r(true), 400))]))) throw new Error(`It can’t run yet: ${blocking(validate(flowRef.current)).map((p) => p.text).join(' ')}`);
      return 'Started. It runs step by step in the pipeline’s tab; checkpoints wait for the person, and the Runs panel shows each step. Check on it with pipeline_run_status.';
    },
    dryRun: async ({ realAi, flow: f }: { realAi?: boolean; flow?: Flow }) => {
      const r = await start({ dry: true, dryAi: realAi ? 'real' : 'stub', trigger: 'test', flow: f, quiet: true });
      if (!r) throw new Error(`It can’t run yet: ${blocking(validate(f || flowRef.current)).map((p) => p.text).join(' ')}`);
      return r;
    },
    lastRun: () => usePipelineRuns.getState().runs[tab.id]?.exec || lastRunRef.current,
    history: () => runHistory(useTabs.getState().tabs.find((x) => x.id === tab.id)?.path || null),
    saveBlock: (name: string, f: Flow, folder?: string) => saveBlock(name, f, folder),
    stepCost: async () => stepCost,
    publish: doPublish,
    // (Kea 0.147, "Which AI": what's connected here, so "use GPT for this step" finds it.)
    brains: () => brainChoicesNow(),
    // (Audit 2026-12-11 H3: connections, saved APIs, MCP servers and own services, by name, for pipeline_connections.)
    connections: () => connectionsNow(),
    // (Prompt audit 2026-12-14 H5: the AI can't start a real run; it shows this card, and the person's click starts it.)
    confirmRun: (card: { name: string; estimate: string; aiRuns: number; outside: string[]; paid: string[] }, isStopped?: () => boolean) => {
      setAssistantOpen(true, tab.id);
      return askToStart(
        tab.id,
        {
          kind: 'run',
          title: `Run “${card.name || tab.name}” for real?`,
          lines: [card.aiRuns ? `${card.aiRuns} AI request${card.aiRuns === 1 ? '' : 's'}` : '', card.outside.length ? `Reaches outside Kea: ${card.outside.slice(0, 6).join(', ')}${card.outside.length > 6 ? ` and ${card.outside.length - 6} more` : ''}` : '', ...card.paid.slice(0, 6).map((p) => `Paid: ${p}`)],
          note: card.estimate
        },
        isStopped
      );
    },
    // (H1: a step's skill, kept beside the pipeline: electron/pipelines/library.cjs skillSave.)
    saveSkill: async (slug: string, text: string) => {
      const p = pathNow();
      if (!p || !/\.keaflow$/i.test(p)) return null;
      return biz<{ ref: string; versions: number }>('library.skill.save', { path: p, slug, text });
    },
    // (M3: the reports this pipeline has, for the check on [[research:<slug>]]; an unsaved pipeline has none.)
    researchSlugs: () => (researchLoaded.current || !pathNow() ? Object.keys(researchSeen.current) : null)
  };
  aiRef.current = {
    noun: 'pipeline',
    lean: true,
    context: () => `[Open pipeline: “${flowRef.current.name}” (${tab.name}), ${flowRef.current.nodes.length} steps. Use the pipeline_* tools.]`,
    memory: () => memoryBlock(memRef.current),
    // (The planning rules go in the system prompt, cached, rather than in every message: Kea 0.167.)
    guide: PIPELINE_GUIDE,
    memoryTail: { tag: MEMORY_TAG, take: async (body: string) => void (await saveMemory(applyLines(memRef.current, body).memory)) },
    feature: 'pipeline:builder-chat',
    // (A hash of the pipeline's file, never its name: the label goes to KeaC with the usage.)
    conv: () => `pipe-${[...(pathNow() || tab.id)].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) >>> 0, 7).toString(36)}`,
    getDocument: async () => {
      const text = describeFlow(flowRef.current, access.lastRun());
      return { full: text, sections: [{ id: 'pipeline', label: 'Pipeline', text }] };
    },
    beginStep: () => {
      lastCoalesce.current = null;
    },
    beginRun: () => {
      turnStart.current = flowRef.current;
    },
    // The validate → repair loop (Kea 0.146): when the AI changed the pipeline, check it (problems, and a test run with
    // the AI stubbed and nothing sent) and hand back what's still wrong for one more turn.
    afterTurn: async (attempt: number) => {
      const f = flowRef.current;
      if (!turnStart.current || sameDesign(turnStart.current, f) || !f.nodes.length) return null;
      const r = blocking(validate(f)).length ? null : await access.dryRun({}).catch(() => null);
      return repairPrompt(f, r, attempt, { research: access.researchSlugs() });
    },
    tools: [
      ...pipelineTools(access),
      ...plannerTools({
        path: () => pathNow(),
        name: () => flowRef.current.name || tab.name,
        memory: () => memRef.current,
        setMemory: saveMemory,
        canResearch: () => aiProvider() === 'plan' || aiProvider() === 'own',
        // (H5: a research run starts only from the card's Start button.)
        confirmResearch: (p, isStopped) => {
          setAssistantOpen(true, tab.id);
          return askToStart(tab.id, { kind: 'research', title: `Research “${p.topic}”?`, lines: p.angles.length ? p.angles : [p.brief.slice(0, 300)], note: 'Runs in the background on your own Claude plan for about 10 to 40 minutes and uses a large share of the plan’s limits.' }, isStopped);
        },
        started: (slug) => void (researchSeen.current[slug] = 'running')
      })
    ]
  };
  const handlers = useRef({ save });
  handlers.current = { save };
  useEffect(() => {
    editorRegistry.set(tab.id, { save: (a) => handlers.current.save(a), debugBuild: () => build(), ai: proxyAi(aiRef) });
    openFlows.set(tab.id, () => flowRef.current);
    return () => void openFlows.delete(tab.id);
  }, [tab.id]);

  // ---------- Keys ----------
  useEffect(() => {
    if (!active) return;
    const onKey = (e: KeyboardEvent) => {
      // (Typing in a box, or keys meant for another pane or the side panel, are left alone.)
      const t = e.target instanceof Element ? e.target : null;
      if (t && t !== document.body && (t.closest('input, textarea, select, [contenteditable="true"]') || !t.closest(`.pane[data-tab="${CSS.escape(tab.id)}"]`))) return;
      const k = e.key.toLowerCase();
      const mod = e.ctrlKey || e.metaKey;
      // (On the map nothing is changed by hand: no copy, paste, duplicate, add or delete keys.)
      if (!handEdit && (mod ? ['c', 'v', 'd', 'a'].includes(k) : ['tab', 'delete', 'backspace'].includes(k))) return;
      if (mod && k === 'z' && !e.shiftKey) (e.preventDefault(), undo());
      else if (mod && (k === 'y' || (k === 'z' && e.shiftKey))) (e.preventDefault(), redo());
      else if (mod && k === 'c') copy() && e.preventDefault();
      else if (mod && k === 'v') (e.preventDefault(), paste());
      else if (mod && k === 'd') (e.preventDefault(), duplicate());
      else if (mod && k === 'a') (e.preventDefault(), setSel({ nodes: new Set(flowRef.current.nodes.map((n) => n.id)), notes: new Set((flowRef.current.notes || []).map((n) => n.id)), edge: null }));
      else if (!mod && k === 'f') (e.preventDefault(), fitRef.current?.());
      else if (!mod && k === 'tab') {
        e.preventDefault();
        const f = flowRef.current;
        const after = selNode && portsOf(selNode.type, selNode.config).outputs.length ? selNode : null;
        const right = f.nodes.reduce((m, n) => Math.max(m, n.x), -200);
        const r = document.querySelector(`.pane[data-tab="${CSS.escape(tab.id)}"] .fl-canvas`)?.getBoundingClientRect();
        setPicker({ screen: { x: (r?.left || 200) + (r?.width || 600) / 2 - 170, y: (r?.top || 100) + 60 }, at: after ? { x: after.x + CARD_W + 100, y: after.y } : { x: right + 350, y: 160 }, from: after?.id, port: after ? portsOf(after.type, after.config).outputs[0]?.id : undefined });
      } else if (k === 'escape') setSel(emptySel());
      else if ((k === 'delete' || k === 'backspace') && (sel.nodes.size || sel.notes.size || sel.edge)) (e.preventDefault(), removeSelection());
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });
  useEffect(() => {
    if (flow.nodes.length) setTimeout(() => fitRef.current?.(true), 60);
  }, []);
  // "Jump to the waiting run" (Studio, Alerts, the to-do box: Kea P9): the Runs panel open on the live run.
  useEffect(() => {
    const show = (e: Event) => {
      if ((e as CustomEvent).detail?.tabId !== tab.id) return;
      setShowLog(true);
      setViewing(null);
      setTimeout(() => document.querySelector(`.pane[data-tab="${CSS.escape(tab.id)}"] [data-testid="flow-ask"]`)?.scrollIntoView({ block: 'nearest' }), 80);
    };
    window.addEventListener('kea:pipeline-show-run', show);
    return () => window.removeEventListener('kea:pipeline-show-run', show);
  }, [tab.id]);

  const current = live?.exec || lastRun;
  const run = viewing || current;
  const estimate = useMemo(() => estimateRun(flow, current, stepCost), [flow, current, stepCost]);
  // (The mark on steps whose service isn't connected here: the Connections box, NeedsHere.tsx.)
  const connMark = useConnMarks(flow);
  // A click on a step on the map: the sidebar opens on that step, to change it by asking (and its output shows beside it
  // when it has run).
  const openStep = (id: string) => {
    const n = flowRef.current.nodes.find((x) => x.id === id);
    if (!n) return;
    select([id], 'output');
    const sum = specOf(n.type)?.summary?.(n.config) || specOf(n.type)?.title || n.type;
    setFocus(tab.id, { text: sum, where: `the step “${n.title}”` });
    setAssistantOpen(true, tab.id);
  };
  if (loadError)
    return (
      <div className="flow-editor">
        <div className="center-fill">
          <div className="empty-note">{loadError}</div>
        </div>
      </div>
    );
  return (
    <div className="flow-editor" onPointerMove={(e) => (mouse.current = { x: e.clientX, y: e.clientY })}>
      {/* (Made on another computer and using what this one hasn't connected: M7.) */}
      <NeedsHere flow={flow} onFlow={(f, label) => commit(f, label)} />
      <div className="toolbar">
        <button className="icon-btn" title="Undo (Ctrl+Z)" disabled={!past.current.length} onClick={undo}>
          <Undo2 size={18} />
        </button>
        <button className="icon-btn" title="Redo (Ctrl+Y)" disabled={!future.current.length} onClick={redo}>
          <Redo2 size={18} />
        </button>
        {handEdit && (
        <>
        <div className="tb-sep" />
        <button
          className="btn sm"
          title="Add a step (Tab)"
          onClick={(e) => {
            const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
            const f = flowRef.current;
            const after = selNode && portsOf(selNode.type, selNode.config).outputs.length ? selNode : null;
            const right = f.nodes.reduce((m, n) => Math.max(m, n.x), -200);
            setPicker({ screen: { x: r.left, y: r.bottom + 6 }, at: after ? { x: after.x + CARD_W + 100, y: after.y } : { x: right + 350, y: 160 }, from: after?.id, port: after ? portsOf(after.type, after.config).outputs[0]?.id : undefined });
          }}
          data-testid="flow-add"
        >
          <Plus size={15} /> Add step
        </button>
        <button className="btn sm ghost" title="Add a sticky note" onClick={addNote}>
          <NoteIcon size={15} /> Note
        </button>
        <button className="btn sm ghost" title="Put the steps in order, left to right" onClick={tidy} disabled={!flow.nodes.length}>
          <LayoutGrid size={15} /> Tidy up
        </button>
        <button className="btn sm ghost" onClick={() => (setHandEdit(false), setSel(emptySel()))} title="Back to the map: the AI changes the steps" data-testid="flow-map">
          Done editing
        </button>
        </>
        )}
        <div className="tb-sep" />
        {running ? (
          <button className="btn sm danger" data-tb-keep onClick={() => stopPipeline(tab.id)} title="Stop the run (the AI stops too)" data-testid="flow-stop">
            <Square size={14} /> Stop
          </button>
        ) : (
          <>
            <button className="btn primary sm" data-tb-keep onClick={() => start()} disabled={!flow.nodes.length} title={`Run the pipeline. ${estimate.text}`} data-testid="flow-run">
              <Play size={14} /> Run
            </button>
            <button className="btn sm ghost" onClick={() => start({ dry: true })} disabled={!flow.nodes.length} title="A test run: AI steps answer with a placeholder (Settings → Pipelines can make them real), nothing is sent, and files go only to a scratch folder" data-testid="flow-test">
              <FlaskConical size={14} /> Test
            </button>
          </>
        )}
        {resumable && (
          <button className="btn sm tonal" onClick={() => start({ resume: lastRun })} title="Run the steps that didn’t finish; finished steps keep their results">
            <RotateCw size={14} /> Continue
          </button>
        )}
        {flow.nodes.some((n) => n.type === 'chat') && (
          <button className={`btn sm tonal ${showChat ? 'on' : ''}`} onClick={() => setShowChat((s) => !s)} title="Type a message to run this pipeline; the last step’s answer is the reply" data-testid="flow-chat-btn">
            <MessagesSquare size={14} /> Chat
          </button>
        )}
        <SentRunChip flow={flow} path={tab.path || null} />
        <ActiveSwitch tabId={tab.id} flow={flow} />
        {!running && estimate.paid.length > 0 && (
          <span className="fl-est" title={estimate.text} data-testid="flow-spend">
            <BadgeDollarSign size={12} /> {estimate.paid.length} paid · {estimate.spend != null ? `≤ $${estimate.spend.toFixed(2)}` : '$?'}
          </span>
        )}
        {!running && estimate.aiRuns > 0 && (
          <span className="fl-est" title={estimate.text} data-testid="flow-estimate">
            <Sparkles size={12} /> {estimate.aiRuns} AI · ~${estimate.cost != null ? (estimate.cost < 0.01 ? '0.01' : estimate.cost.toFixed(2)) : '?'}
          </span>
        )}
        <button className={`btn sm ghost ${showLog ? 'on' : ''}`} onClick={() => setShowLog((s) => !s)} title="Every run of this pipeline, and each step’s items" data-testid="flow-runs-btn">
          <ListChecks size={15} /> Runs{history.length ? ` (${history.length})` : ''}
        </button>
        <div className="tb-spacer" />
        <ToolbarFit />
        <div className="tb-end">
          <span className={`fl-pub ${pubState}`} title={pubState === 'published' ? 'Triggers run this version.' : pubState === 'changed' ? 'Triggers run the published version; your changes are a draft until you publish them.' : 'Not published yet: triggers don’t run it.'}>
            {pubState === 'published' ? 'Published' : pubState === 'changed' ? 'Draft · changes not published' : 'Draft'}
          </span>
          <button className="btn sm tonal" disabled={!flow.nodes.length || pubState === 'published'} onClick={() => doPublish().then((m) => toast(m, 'success')).catch((e) => toast(String(e?.message || e), 'error'))} title="Publish: triggers (schedules, forms, new files) run the published version" data-testid="flow-publish">
            <Rocket size={14} /> Publish
          </button>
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
                {!handEdit && (
                  <button className="menu-item" onClick={() => (close(), setHandEdit(true))} data-testid="flow-hand-edit">
                    <Workflow size={16} /> Edit by hand
                  </button>
                )}
                <button className="menu-item" onClick={() => (save(true), close())}>
                  <Save size={16} /> Save as… <span className="kbd">Ctrl+Shift+S</span>
                </button>
                <button className="menu-item" onClick={() => (close(), setShowVersions(true), readVersions(useTabs.getState().tabs.find((x) => x.id === tab.id)?.path || null).then(setVersions))}>
                  <History size={16} /> Version history…
                </button>
                {flow.nodes.length > 0 && <RunOnItems flow={flowRef.current} path={useTabs.getState().tabs.find((x) => x.id === tab.id)?.path || null} close={close} />}
                <button
                  className="menu-item"
                  disabled={!flow.nodes.length}
                  data-testid="flow-export"
                  onClick={() => {
                    close();
                    const p = useTabs.getState().tabs.find((x) => x.id === tab.id)?.path || null;
                    exportPipeline(flowRef.current, p)
                      .then((to) => to && toast('Exported. It carries the steps and research reports, never your connections, keys or memory.', 'success'))
                      .catch((e) => toast(String(e?.message || e), 'error'));
                  }}
                >
                  <FileUp size={16} /> Export pipeline file…
                </button>
                <button className="menu-item" onClick={() => (close(), setShowEval(true))} disabled={!flow.nodes.length} data-testid="flow-eval-open">
                  <Scale size={16} /> Test with sample inputs…
                </button>
                <button className="menu-item" onClick={() => (close(), setSel({ nodes: new Set(flowRef.current.nodes.map((n) => n.id)), notes: new Set((flowRef.current.notes || []).map((n) => n.id)), edge: null }), setTimeout(() => copy()))} disabled={!flow.nodes.length}>
                  <Copy size={16} /> Copy the whole pipeline <span className="kbd">Ctrl+A, Ctrl+C</span>
                </button>
                <button className="menu-item" onClick={() => (close(), paste())}>
                  <ClipboardPaste size={16} /> Paste steps or a pipeline <span className="kbd">Ctrl+V</span>
                </button>
                <button className="menu-item" onClick={() => (close(), setPicker(null), commit({ ...flowRef.current, nodes: [], edges: [], notes: [], pins: {} }, 'Clear'))} disabled={!flow.nodes.length}>
                  <Workflow size={16} /> Start over (keeps undo)
                </button>
              </>
            )}
          </MenuButton>
        </div>
      </div>
      <div className={`fl-body ${tight ? 'tight' : ''}`} ref={bodyRef}>
        <div className="fl-main">
          <Canvas
            flow={shown}
            run={run}
            problems={problems}
            sel={sel}
            onSelect={(s) => {
              setSel(s);
              if (s.nodes.size === 1 && run?.nodes[[...s.nodes][0]] && panelTab === 'settings' && !sel.nodes.has([...s.nodes][0])) setPanelTab('settings');
            }}
            view={view}
            setView={setView}
            fitRef={fitRef}
            toWorldRef={toWorldRef}
            onMove={(nodes, notes, done) => {
              if (!done) return setDrag({ nodes, notes });
              setDrag(null);
              const f = flowRef.current;
              commit({ ...f, nodes: f.nodes.map((n) => (nodes[n.id] ? { ...n, ...nodes[n.id] } : n)), notes: (f.notes || []).map((n) => (notes[n.id] ? { ...n, ...notes[n.id] } : n)) }, 'Move');
            }}
            onConnect={connect}
            onRemoveEdge={removeEdge}
            onAddAt={(screen, at, from, port) => setPicker({ screen, at, from, port })}
            onNote={changeNote}
            onOpen={(id) => (handEdit ? select([id], run?.nodes[id] ? 'output' : 'settings') : openStep(id))}
            readOnly={!handEdit}
            cardExtra={(n) => <TriggerCardStatus tabId={tab.id} node={n} />}
            headExtra={connMark}
            nodeChip={(n) => (modelSlotOf(n) ? <ModelChip node={n} flow={flow} onSet={(key, v) => { const cur = flowRef.current.nodes.find((x) => x.id === n.id); if (cur) patchNode(n.id, { config: { ...cur.config, [key]: v } }, 'Which AI'); }} /> : null)}
            coverRight={drawer ? 350 : 0}
            empty={
              !flow.nodes.length &&
              !flow.notes?.length && (
                <div className="fl-empty" onPointerDown={(e) => e.stopPropagation()} data-testid="flow-start">
                  <div className="fl-empty-card wide">
                    <h2>Start a pipeline</h2>
                    <p>Chain steps that run on their own: the AI writes or edits, Kea’s editors do their part, data is sorted and checked, and the pipeline stops when it needs you.</p>
                    <button className="btn primary fl-describe" onClick={() => setAssistantOpen(true, tab.id)}>
                      <Sparkles size={15} /> Describe it to the AI
                    </button>
                    <button className="btn tonal fl-describe" onClick={() => setShowSkill(true)} data-testid="flow-from-skill">
                      <ScrollText size={15} /> From your guidelines or a Claude skill
                    </button>
                    {handEdit && <button className="btn sm ghost fl-blank" onClick={() => addNode('manual', { x: 80, y: 160 })}>
                      Start empty: a Manual start step, then add your own
                    </button>}
                    <p className="fl-help">Or paste a pipeline (Ctrl+V), or ask the AI: “write 3 scripts, wait for me to record, then edit each into a TikTok”.</p>
                  </div>
                </div>
              )
            }
          />
          {showChat && flow.nodes.some((n) => n.type === 'chat') && (
            <ChatDrawer
              tabId={tab.id}
              flow={() => flowRef.current}
              onClose={() => setShowChat(false)}
              onChange={(e) => {
                setShowLog(true);
                keepRun(e);
              }}
            />
          )}
          {showLog && run && (
            <RunLog
              flow={flow}
              run={run}
              current={current}
              ask={!viewing ? live?.ask : undefined}
              history={history}
              onPick={(r) => setViewing(r.id === current?.id ? null : r)}
              onClose={() => setShowLog(false)}
              onShow={(id) => select([id], 'output')}
              onFix={fix}
              shownNode={selNode?.id}
              path={tab.path}
            />
          )}
        </div>
        {handEdit && tight && !drawer && (
          <button className="btn sm fl-side-open" onClick={() => setSideOpen(true)} title="This pipeline’s name, folder and what it needs before it can run">
            <SlidersHorizontal size={14} /> Pipeline settings
          </button>
        )}
        {(handEdit || !!(selNode && run?.nodes[selNode.id])) && (!tight || drawer) && (
        <div className={tight ? 'fl-drawer' : 'fl-side-slot'}>
        <NodePanel
          onClose={
            tight
              ? () => {
                  setSideOpen(false);
                  setSel(emptySel);
                }
              : undefined
          }
          flow={flow}
          node={selNode}
          problems={problems}
          run={run}
          running={running}
          onNode={(patch, label, coalesce) => selNode && patchNode(selNode.id, patch, label, coalesce)}
          onRemove={() => selNode && removeSelection({ nodes: new Set([selNode.id]), notes: new Set(), edge: null })}
          onFlow={(patch, label, coalesce) => commit({ ...flowRef.current, ...patch }, label, coalesce)}
          onRunStep={runStep}
          onPin={pin}
          onFix={fix}
          tab={panelTab}
          setTab={setPanelTab}
          path={tab.path}
          viewOnly={!handEdit}
        />
        </div>
        )}
      </div>
      <div className="statusbar">
        <span>
          {flow.nodes.length} step{flow.nodes.length === 1 ? '' : 's'} · {flow.edges.length} link{flow.edges.length === 1 ? '' : 's'}
          {sel.nodes.size + sel.notes.size > 1 ? ` · ${sel.nodes.size + sel.notes.size} selected` : ''}
        </span>
        <span>{blocking(problems).length ? `${blocking(problems).length} thing${blocking(problems).length === 1 ? '' : 's'} to fix before it can run` : flow.nodes.length ? 'Ready to run' : ''}</span>
        {viewing && (
          <span className="fl-viewing">
            Showing an earlier run{' '}
            <button className="link-btn sm" onClick={() => setViewing(null)}>
              back to the latest
            </button>
          </span>
        )}
        <span className="grow" />
        <span>Pipeline</span>
      </div>
      {picker && (
        <NodePicker
          at={picker.screen}
          noTriggers={!!picker.from}
          onClose={() => setPicker(null)}
          onPick={(type) => {
            addNode(type, picker.at, picker.from, picker.port);
            setPicker(null);
          }}
          onPickBlock={(b) => {
            addBlock(b, picker.at, picker.from, picker.port);
            setPicker(null);
          }}
          onPickPreset={(p) => {
            addNode(p.type, picker.at, picker.from, picker.port, { title: p.title, config: p.config });
            setPicker(null);
          }}
        />
      )}
      {showSkill && (
        <SkillImport
          onClose={() => setShowSkill(false)}
          onMake={(f) => {
            setShowSkill(false);
            commit({ ...f, settings: flowRef.current.settings }, 'Make from your guidelines');
            const now = useTabs.getState().tabs.find((x) => x.id === tab.id);
            if (now && !now.path && isUntitledName('flow', now.name)) useTabs.getState().updateTab(tab.id, { name: `${f.name.replace(/[<>:"/\\|?*]/g, ' ')}.keaflow` });
            setTimeout(() => fitRef.current?.(true), 30);
          }}
          onAi={(text) => {
            setShowSkill(false);
            setAssistantOpen(true, tab.id);
            setTimeout(() => askAi(tab.id, skillBuildPrompt(text), { feature: 'pipeline:from-skill' }), 60);
          }}
        />
      )}
      {showEval && <EvalDialog flow={flow} published={published?.flow || null} history={versions?.history || []} tabId={tab.id} onClose={() => setShowEval(false)} stepCost={stepCost} />}
      {showVersions && (
        <div className="scrim" onMouseDown={(e) => e.target === e.currentTarget && setShowVersions(false)}>
          <div className="dialog fl-versions" data-testid="flow-versions">
            <div className="ai-settings-head">
              <h2>Version history</h2>
              <button className="icon-btn sm" onClick={() => setShowVersions(false)} title="Close" aria-label="Close">
                <X size={16} />
              </button>
            </div>
            <p className="fl-help">Each save that changed the pipeline is kept, with every published version. Restoring one puts it on the canvas (Undo takes it back); triggers keep running the published version until you publish again.</p>
            <div className="fl-versions-list">
              {(versions?.history || []).map((v) => (
                <div key={v.id} className={`fl-version ${published?.id === v.id ? 'pub' : ''}`}>
                  <span className="fl-version-when">{new Date(v.at).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</span>
                  <span className="fl-version-label">
                    {v.label}
                    {published?.id === v.id ? ' (what triggers run)' : ''}
                  </span>
                  <span className="fl-help">
                    {v.flow.nodes.length} step{v.flow.nodes.length === 1 ? '' : 's'}
                    {sameDesign(v.flow, flow) ? ' · same as now' : ''}
                  </span>
                  <button className="btn sm" disabled={sameDesign(v.flow, flow)} onClick={() => (commit({ ...v.flow, settings: v.flow.settings ?? flowRef.current.settings }, 'Restore a version'), setShowVersions(false), toast('Restored. Undo (Ctrl+Z) takes it back.'))}>
                    Restore
                  </button>
                </div>
              ))}
              {!versions?.history.length && <div className="fl-help">No versions yet: they’re kept each time you save.</div>}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
