// My pipelines (Kea 0.143): the pipelines folder with its folders, on the Pipelines screen. Pick a folder on the left
// (or above, in a narrow window); its pipelines are on the right. Make, rename and delete folders; move a pipeline by
// dragging it onto a folder or with its Move menu; New pipeline saves straight into the folder shown. Pipelines saved
// somewhere else on this PC are listed under it, each with "Move into My pipelines".
import { useEffect, useMemo, useState } from 'react';
import { Check, Layers, Folder, FolderInput, FolderOpen, FolderPlus, MoreHorizontal, Pencil, Plus, Trash2, Workflow, X, Zap } from 'lucide-react';
import { api, type RecentEntry } from '../../../../src/core/packs/api/api';
import { openPaths } from '../../../../src/core/packs/api/open';
import { useSetting } from '../../../../src/core/packs/api/settings';
import { toast } from '../../../../src/core/packs/api/store';
import { createInLibrary, topName, folderChoices, makeFolder, movePipeline, refreshLibrary, removeFolder, renameFolder, useLibrary, type LibPipeline } from '../../lib/library';
import { triggers, type ActivePipeline } from '../../lib/triggerApi';
import type { Flow } from '../../lib/types';
import './library.css';

const errText = (e: any) => String(e?.message || e).replace(/^Error: /, '');
const when = (t: number) => (t ? new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) : '');
const DRAG = 'application/x-kea-pipeline';

/** A one-line name box (new folder, rename): Enter saves, Escape cancels. */
function NameBox({ start, label, onDone, onCancel }: { start: string; label: string; onDone: (name: string) => Promise<void>; onCancel: () => void }) {
  const [v, setV] = useState(start);
  const [busy, setBusy] = useState(false);
  const go = async () => {
    if (!v.trim() || busy) return;
    setBusy(true);
    try {
      await onDone(v.trim());
    } catch (e) {
      toast(errText(e), 'error');
      setBusy(false);
    }
  };
  return (
    <div className="pl-namebox">
      <input
        className="input"
        autoFocus
        aria-label={label}
        placeholder={label}
        value={v}
        onChange={(e) => setV(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') go();
          if (e.key === 'Escape') onCancel();
        }}
      />
      <button className="icon-btn sm" title="Save" disabled={!v.trim() || busy} onClick={go}>
        <Check size={14} />
      </button>
      <button className="icon-btn sm" title="Cancel" onClick={onCancel}>
        <X size={14} />
      </button>
    </div>
  );
}

export function PipelineLibrary({ folder, setFolder, blank }: { folder: string; setFolder: (rel: string) => void; blank: () => Flow }) {
  const tree = useLibrary((s) => s.tree);
  const error = useLibrary((s) => s.error);
  const [naming, setNaming] = useState<null | { kind: 'new' | 'rename'; rel: string }>(null);
  const [over, setOver] = useState<string | null>(null);
  const [menu, setMenu] = useState<string | null>(null);
  const [active, setActive] = useState<ActivePipeline[]>([]);
  const [recent, setRecent] = useState<RecentEntry[]>([]);
  useEffect(() => {
    refreshLibrary();
    triggers.list().then(setActive).catch(() => {});
    api.getRecent().then((r) => setRecent(r.filter((x) => /\.keaflow$/i.test(x.path)))).catch(() => {});
    const off = triggers.onChanged?.(() => triggers.list().then(setActive).catch(() => {}));
    // (Pipelines saved or synced while this screen is open show up when the window comes back.)
    const back = () => document.visibilityState === 'visible' && refreshLibrary();
    document.addEventListener('visibilitychange', back);
    window.addEventListener('focus', back);
    return () => {
      off?.();
      document.removeEventListener('visibilitychange', back);
      window.removeEventListener('focus', back);
    };
  }, []);
  // (Another space picked: its pipelines, from the top. Kea 0.184.)
  const spaceName = useSetting<string>('spaces.active') || '';
  const [seenSpace, setSeenSpace] = useState(spaceName);
  useEffect(() => {
    if (spaceName === seenSpace) return;
    setSeenSpace(spaceName);
    setFolder('');
    refreshLibrary();
  }, [spaceName]);
  // (A folder that's gone, renamed elsewhere or on another PC: back to the top.)
  useEffect(() => {
    if (tree && folder && !tree.folders.some((f) => f.rel === folder)) setFolder('');
  }, [tree, folder]);
  const choices = useMemo(() => folderChoices(tree), [tree]);
  const on = new Set(active.filter((p) => p.active).map((p) => p.path.toLowerCase()));
  const here = (tree?.pipelines || []).filter((p) => p.folder === folder);
  const subfolders = (tree?.folders || []).filter((f) => f.parent === folder);
  const countIn = (rel: string) => (tree?.pipelines || []).filter((p) => p.folder === rel || p.folder.startsWith(`${rel}/`)).length;
  const inLib = (p: string) => !!tree && Object.values(tree.roots || { '': tree.root }).some((r) => p.toLowerCase().startsWith(`${r.toLowerCase()}${r.includes('\\') ? '\\' : '/'}`));
  const elsewhere = recent.filter((r) => tree && !inLib(r.path)).slice(0, 6);
  const crumbs = folder ? folder.split('/').map((name, i, all) => ({ name, rel: all.slice(0, i + 1).join('/') })) : [];

  const move = async (path: string, to: string) => {
    try {
      const now = await movePipeline(path, to);
      toast(`Moved ${now.split(/[\\/]/).pop()!.replace(/\.keaflow$/i, '')} to ${to === ':' ? 'Not in a space' : to ? to.split('/').pop()!.replace(/^:/, '') : topName(tree)}.`, 'success');
      setRecent((r) => r.filter((x) => x.path.toLowerCase() !== path.toLowerCase()));
    } catch (e) {
      toast(errText(e), 'error');
    }
  };
  const dropOn = (rel: string) => ({
    onDragOver: (e: React.DragEvent) => {
      if (!e.dataTransfer.types.includes(DRAG)) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      setOver(rel);
    },
    onDragLeave: () => setOver((o) => (o === rel ? null : o)),
    onDrop: (e: React.DragEvent) => {
      const p = e.dataTransfer.getData(DRAG);
      setOver(null);
      if (!p) return;
      e.preventDefault();
      const cur = tree?.pipelines.find((x) => x.path === p);
      if (cur && cur.folder === rel) return;
      move(p, rel);
    }
  });
  const folderRow = (rel: string, name: string, depth: number) => (
    <li key={rel || '(top)'}>
      {naming?.kind === 'rename' && naming.rel === rel ? (
        <NameBox
          start={name}
          label="Folder name"
          onCancel={() => setNaming(null)}
          onDone={async (n) => {
            const to = await renameFolder(rel, n);
            setNaming(null);
            if (folder === rel || folder.startsWith(`${rel}/`)) setFolder(to + folder.slice(rel.length));
          }}
        />
      ) : (
        <button className={`pl-folder ${folder === rel ? 'on' : ''} ${over === rel ? 'drop' : ''}`} style={{ paddingLeft: 8 + depth * 14 }} onClick={() => setFolder(rel)} {...dropOn(rel)} data-folder={rel}>
          {folder === rel ? <FolderOpen size={15} /> : <Folder size={15} />}
          <span className="pl-folder-name" title={name}>{name}</span>
          <span className="fl-help">{rel ? countIn(rel) : tree?.pipelines.length || 0}</span>
        </button>
      )}
    </li>
  );
  const pipelineRow = (p: LibPipeline) => (
    <li key={p.path} className="pl-item" draggable onDragStart={(e) => (e.dataTransfer.setData(DRAG, p.path), (e.dataTransfer.effectAllowed = 'move'))} data-pipeline={p.name}>
      <button className="sd-row pl-open" onClick={() => openPaths([p.path])} title={`Open ${p.path}`}>
        <Workflow size={15} />
        <span className="sd-row-main">
          <b>{p.name}</b>
          <span className="fl-help">
            {on.has(p.path.toLowerCase()) ? (
              <span className="pl-on">
                <Zap size={11} /> On
              </span>
            ) : null}
            {on.has(p.path.toLowerCase()) ? ' · ' : ''}
            Changed {when(p.mtime)}
          </span>
        </span>
      </button>
      <div className="pl-actions">
        <button className="icon-btn sm" title="Move to another folder" aria-label={`Move ${p.name}`} aria-expanded={menu === p.path} onClick={() => setMenu(menu === p.path ? null : p.path)}>
          <MoreHorizontal size={15} />
        </button>
        {menu === p.path && (
          <div className="pl-menu" role="menu" onMouseLeave={() => setMenu(null)}>
            <div className="pl-menu-h">Move to</div>
            {choices
              .filter((c) => c.rel !== p.folder)
              .map((c) => (
                <button key={c.rel || '(top)'} role="menuitem" className="pl-menu-item" style={{ paddingLeft: 10 + c.depth * 12 }} onClick={() => (setMenu(null), move(p.path, c.rel))}>
                  <Folder size={13} /> <span className="pl-menu-label" title={c.label}>{c.label}</span>
                </button>
              ))}
            {choices.length <= 1 && !tree?.spaces?.length && <div className="fl-help pl-menu-note">Make a folder first.</div>}
            {tree?.space && (
              <>
                <div className="pl-menu-h">Move to space</div>
                {(tree.spaces || [])
                  .filter((n) => n !== tree.space)
                  .map((n) => (
                    <button key={n} role="menuitem" className="pl-menu-item" onClick={() => (setMenu(null), move(p.path, `:${n}`))}>
                      <Layers size={13} /> <span className="pl-menu-label" title={n}>{n}</span>
                    </button>
                  ))}
                <button role="menuitem" className="pl-menu-item" onClick={() => (setMenu(null), move(p.path, ':'))}>
                  <Layers size={13} /> <span className="pl-menu-label">Not in a space</span>
                </button>
              </>
            )}
            <button role="menuitem" className="pl-menu-item" onClick={() => (setMenu(null), api.showInFolder(p.path))}>
              <FolderInput size={13} /> Show in File Explorer
            </button>
          </div>
        )}
      </div>
    </li>
  );
  const tops = (parent: string, depth: number): JSX.Element[] => (tree?.folders || []).filter((f) => f.parent === parent).flatMap((f) => [folderRow(f.rel, f.name, depth), ...tops(f.rel, depth + 1)]);

  return (
    <section className="sd-card pl" data-testid="studio-library">
      <div className="pl-head">
        <h3 className="sd-h">
          <Folder size={15} /> {topName(tree)}
        </h3>
        <span className="tb-spacer" />
        <button className="btn sm ghost" onClick={() => setNaming({ kind: 'new', rel: folder })} data-testid="library-new-folder">
          <FolderPlus size={14} /> New folder
        </button>
        <button
          className="btn sm tonal"
          data-testid="library-new"
          onClick={async () => {
            try {
              const p = await createInLibrary(folder, 'New pipeline', blank());
              await openPaths([p]);
            } catch (e) {
              toast(errText(e), 'error');
            }
          }}
        >
          <Plus size={14} /> New pipeline
        </button>
      </div>
      {error ? (
        <p className="fl-help">{error}</p>
      ) : !tree ? (
        <p className="fl-help">Reading your pipelines…</p>
      ) : (
        <div className="pl-body">
          <nav className="pl-tree" aria-label="Folders">
            <ul className="sd-list">
              {folderRow('', topName(tree), 0)}
              {tops('', 1)}
            </ul>
            {naming?.kind === 'new' && (
              <NameBox
                start=""
                label={`New folder in ${naming.rel ? naming.rel.split('/').pop()?.replace(/^:/, '') : topName(tree)}`}
                onCancel={() => setNaming(null)}
                onDone={async (n) => {
                  const rel = await makeFolder(naming.rel, n);
                  setNaming(null);
                  setFolder(rel);
                }}
              />
            )}
          </nav>
          <div className="pl-main">
            <div className="pl-crumbs">
              <button className="link-btn sm" onClick={() => setFolder('')}>
                {topName(tree)}
              </button>
              {crumbs.map((c) => (
                <span key={c.rel}>
                  {' › '}
                  <button className="link-btn sm" onClick={() => setFolder(c.rel)}>
                    {c.name.replace(/^:/, '')}
                  </button>
                </span>
              ))}
              <span className="tb-spacer" />
              {folder && !/^:[^/]*$/.test(folder) && (
                <>
                  <button className="icon-btn sm" title="Rename this folder" aria-label="Rename this folder" onClick={() => setNaming({ kind: 'rename', rel: folder })}>
                    <Pencil size={14} />
                  </button>
                  <button
                    className="icon-btn sm"
                    title="Delete this folder (its pipelines move up a level)"
                    aria-label="Delete this folder"
                    onClick={async () => {
                      const n = countIn(folder);
                      const up = folder.includes('/') ? folder.split('/').slice(-2, -1)[0].replace(/^:/, '') : topName(tree);
                      if (!window.confirm(n ? `Delete the folder “${folder.split('/').pop()}”? Its ${n} pipeline${n === 1 ? '' : 's'} move to “${up}”; nothing is deleted but the folder.` : `Delete the empty folder “${folder.split('/').pop()}”?`)) return;
                      try {
                        await removeFolder(folder);
                        setFolder(folder.includes('/') ? folder.slice(0, folder.lastIndexOf('/')) : '');
                      } catch (e) {
                        toast(errText(e), 'error');
                      }
                    }}
                  >
                    <Trash2 size={14} />
                  </button>
                </>
              )}
            </div>
            {subfolders.length > 0 && (
              <ul className="pl-subs">
                {subfolders.map((f) => (
                  <li key={f.rel}>
                    <button className={`pl-sub ${over === f.rel ? 'drop' : ''}`} onClick={() => setFolder(f.rel)} {...dropOn(f.rel)}>
                      <Folder size={15} /> {f.name} <span className="fl-help">{countIn(f.rel)}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {here.length ? (
              <ul className="sd-list pl-list">{here.map(pipelineRow)}</ul>
            ) : (
              <p className="fl-help pl-empty">{folder ? 'No pipelines in this folder yet. Drag one here, use a pipeline’s ⋯ menu, or press New pipeline.' : 'No pipelines here yet. New pipeline saves one here, and an imported pipeline file goes here too.'}</p>
            )}
            <p className="fl-help pl-tip">Drag a pipeline onto a folder to move it. Folders are real folders {tree.space ? `in the ${tree.space} space’s Pipelines folder${tree.cloud ? ', in Kea cloud' : ''}.` : <>{tree.cloud ? 'in Kea cloud, so they’re on every PC you sign in on' : `in ${tree.root}`} (Settings → Pipelines → Advanced chooses where).</>}</p>
          </div>
        </div>
      )}
      {elsewhere.length > 0 && (
        <div className="pl-elsewhere">
          <h4 className="us-h">Saved elsewhere on this PC</h4>
          <ul className="sd-list">
            {elsewhere.map((r) => (
              <li key={r.path} className="pl-item">
                <button className="sd-row pl-open" onClick={() => openPaths([r.path])} title={r.path}>
                  <Workflow size={15} />
                  <span className="sd-row-main">
                    <b>{r.path.split(/[\\/]/).pop()!.replace(/\.keaflow$/i, '')}</b>
                    <span className="fl-help">{r.path.replace(/[\\/][^\\/]*$/, '')}</span>
                  </span>
                </button>
                <button className="btn sm ghost" onClick={() => move(r.path, folder)} title={`Move it into ${folder ? folder.split('/').pop()!.replace(/^:/, '') : topName(tree)}`}>
                  <FolderInput size={14} /> Move into {folder ? folder.split('/').pop()!.replace(/^:/, '') : topName(tree)}
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
