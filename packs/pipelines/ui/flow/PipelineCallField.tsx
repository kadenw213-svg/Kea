// "Run a pipeline" like calling a function (Kea 0.143): pick the pipeline from My pipelines (its folders), My blocks
// or anywhere on this PC; the values it takes show as boxes on this step (filled in for each item, {{ }} allowed),
// what it gives back is listed, and one click opens it.
import { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronRight, ExternalLink, Folder, FolderOpen, Search, Workflow, Blocks } from 'lucide-react';
import { api } from '../../../../src/core/packs/api/api';
import { openPaths } from '../../../../src/core/packs/api/open';
import { useTabs } from '../../../../src/core/packs/api/store';
import { parseFlow } from '../../lib/format';
import { paramsOf, returnsOf } from '../../lib/params';
import { refreshLibrary, useLibrary, type LibTree } from '../../lib/library';
import { useBlocks } from '../../lib/blocks';
import { openFlows } from '../../lib/runner';
import type { Execution, Flow, FlowNode } from '../../lib/types';
import { ExprField } from './ExprField';
import './functions.css';

const fileName = (p: string) => (p.split(/[\\/]/).pop() || p).replace(/\.keaflow$/i, '');

/** The pipeline a step names, read (an open one as it is on screen). Null while reading or when it can't be read. */
function useCalled(file: string): { flow: Flow | null; error: string } {
  const [state, setState] = useState<{ flow: Flow | null; error: string }>({ flow: null, error: '' });
  useEffect(() => {
    let live = true;
    const p = String(file || '').trim();
    if (!p || !/[\\/]/.test(p)) {
      setState({ flow: null, error: '' });
      return;
    }
    const open = useTabs.getState().tabs.find((t) => t.path && t.path.toLowerCase() === p.toLowerCase());
    const shown = open && openFlows.get(open.id);
    if (shown) {
      setState({ flow: shown(), error: '' });
      return;
    }
    api
      .readFile(p)
      .then((f) => live && setState({ flow: parseFlow(f.data, fileName(p)), error: '' }))
      .catch(() => live && setState({ flow: null, error: 'Kea can’t find this pipeline any more. It may have been moved or renamed: choose it again.' }));
    return () => {
      live = false;
    };
  }, [file]);
  return state;
}

/** The picker: My pipelines by folder, My blocks, and Browse. */
function PipelinePicker({ value, onPick, onClose, self }: { value: string; onPick: (path: string) => void; onClose: () => void; self?: string | null }) {
  const tree = useLibrary((s) => s.tree);
  const error = useLibrary((s) => s.error);
  const blocks = useBlocks((s) => s.blocks);
  const [q, setQ] = useState('');
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    refreshLibrary();
    const away = (e: MouseEvent) => box.current && !box.current.contains(e.target as Node) && onClose();
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    setTimeout(() => document.addEventListener('mousedown', away));
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('mousedown', away);
      document.removeEventListener('keydown', esc);
    };
  }, []);
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const match = (s: string) => words.every((w) => s.toLowerCase().includes(w));
  const notSelf = (p: string) => !self || p.toLowerCase() !== self.toLowerCase();
  const row = (p: { path: string; name: string; folder?: string }, depth: number, icon = <Workflow size={14} />) => (
    <button key={p.path} className={`fl-pp-row ${value.toLowerCase() === p.path.toLowerCase() ? 'on' : ''}`} style={{ paddingLeft: 8 + depth * 14 }} onClick={() => (onPick(p.path), onClose())} title={p.path}>
      {icon}
      <span className="fl-pp-name">{p.name}</span>
      {words.length > 0 && p.folder ? <span className="fl-help">{p.folder}</span> : null}
    </button>
  );
  const folderBlock = (t: LibTree, parent: string, depth: number): JSX.Element[] => {
    const out: JSX.Element[] = [];
    for (const f of t.folders.filter((x) => x.parent === parent)) {
      const shut = open[f.rel] === false;
      const count = t.pipelines.filter((p) => (p.folder === f.rel || p.folder.startsWith(`${f.rel}/`)) && notSelf(p.path)).length;
      out.push(
        <button key={`f:${f.rel}`} className="fl-pp-row fl-pp-folder" style={{ paddingLeft: 8 + depth * 14 }} onClick={() => setOpen((o) => ({ ...o, [f.rel]: shut }))}>
          {shut ? <ChevronRight size={13} /> : <ChevronDown size={13} />}
          <Folder size={14} />
          <span className="fl-pp-name">{f.name}</span>
          <span className="fl-help">{count}</span>
        </button>
      );
      if (!shut) {
        out.push(...folderBlock(t, f.rel, depth + 1));
        for (const p of t.pipelines.filter((x) => x.folder === f.rel && notSelf(x.path))) out.push(row(p, depth + 1));
      }
    }
    return out;
  };
  return (
    <div className="fl-pp" ref={box} data-testid="pipeline-picker">
      <div className="fl-pp-search">
        <Search size={14} />
        <input autoFocus className="input" placeholder="Find a pipeline" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      <div className="fl-pp-list">
        {!tree && !error && <div className="fl-help fl-pp-note">Reading your pipelines…</div>}
        {error && <div className="fl-help fl-pp-note">{error}</div>}
        {tree &&
          (words.length ? (
            tree.pipelines.filter((p) => notSelf(p.path) && match(`${p.name} ${p.folder}`)).map((p) => row(p, 0))
          ) : (
            <>
              <div className="fl-pp-head">My pipelines</div>
              {folderBlock(tree, '', 0)}
              {tree.pipelines.filter((p) => p.folder === '' && notSelf(p.path)).map((p) => row(p, 0))}
              {!tree.pipelines.length && <div className="fl-help fl-pp-note">No pipelines in My pipelines yet.</div>}
            </>
          ))}
        {blocks.filter((b) => notSelf(b.path) && (!words.length || match(b.title))).length > 0 && (
          <>
            <div className="fl-pp-head">My blocks</div>
            {blocks.filter((b) => notSelf(b.path) && (!words.length || match(b.title))).map((b) => row({ path: b.path, name: b.title }, 0, <Blocks size={14} />))}
          </>
        )}
      </div>
      <button
        className="btn sm ghost fl-pp-browse"
        onClick={async () => {
          const picked = await api.context.pickFiles({ title: 'Choose a pipeline (.keaflow)' }).catch(() => []);
          if (picked[0]) {
            onPick(picked[0]);
            onClose();
          }
        }}
      >
        <FolderOpen size={14} /> Browse this PC…
      </button>
    </div>
  );
}

/** The "Run a pipeline" step's Pipeline field, its inputs and what it gives back. */
export function PipelineCallField({ node, onChange, flow, run, raw, selfPath }: { node: FlowNode; onChange: (key: string, v: any, coalesce?: boolean) => void; flow: Flow; run: Execution | null; raw: boolean; selfPath?: string | null }) {
  const file = String(node.config.file || '');
  const [picking, setPicking] = useState(false);
  const { flow: called, error } = useCalled(file);
  const params = useMemo(() => paramsOf(called), [called]);
  const gives = useMemo(() => returnsOf(called), [called]);
  const values = node.config.values && typeof node.config.values === 'object' && !Array.isArray(node.config.values) ? node.config.values : {};
  const startsRight = !called || called.nodes.some((n) => n.type === 'flowInput');
  return (
    <div className="fl-call" data-testid="pipeline-call">
      <div className="fl-row fl-call-pick">
        <button className="btn sm fl-call-btn" onClick={() => setPicking((p) => !p)} title={file || 'Choose the pipeline to run'} data-testid="pipeline-call-choose">
          <Workflow size={14} />
          <span className="fl-call-name">{file ? fileName(file) : 'Choose a pipeline…'}</span>
          <ChevronDown size={13} />
        </button>
        {file && (
          <button className="icon-btn sm" title="Open this pipeline" onClick={() => openPaths([file])} data-testid="pipeline-call-open">
            <ExternalLink size={14} />
          </button>
        )}
      </div>
      {picking && <PipelinePicker value={file} self={selfPath} onPick={(p) => onChange('file', p)} onClose={() => setPicking(false)} />}
      {error && <span className="fl-help fl-call-warn">{error}</span>}
      {called && !startsRight && <span className="fl-help fl-call-warn">“{called.name}” doesn’t start with “When used by another pipeline”, so it won’t get what this step sends. Add that step at its start.</span>}
      {called && params.length > 0 && (
        <div className="fl-call-args">
          <span className="fl-label">What it takes</span>
          {params.map((p) => (
            <div key={p.name} className="fl-field">
              <span className="fl-label fl-call-arg">
                {p.name}
                {p.required ? ' *' : ''}
                {p.what && <span className="fl-help"> · {p.what}</span>}
              </span>
              <ExprField
                value={String(values[p.name] ?? '')}
                onChange={(x, co) => onChange('values', { ...values, [p.name]: x }, co)}
                flow={flow}
                run={run}
                node={node}
                raw={raw}
                placeholder={`e.g. {{ $json.${/^[A-Za-z_]\w*$/.test(p.name) ? p.name : 'value'} }}`}
                caretKey={`${node.id}.values.${p.name}`}
              />
            </div>
          ))}
        </div>
      )}
      {called && !params.length && startsRight && <span className="fl-help">It doesn’t list the values it takes, so each item goes to it as it is. To give it named inputs, list them on its “When used by another pipeline” step.</span>}
      {called && <span className="fl-help">{gives.length ? `Gives back: ${gives.join(', ')}.` : 'Gives back what its last steps make (add “Give back to the calling pipeline” at its end to choose).'}</span>}
    </div>
  );
}
