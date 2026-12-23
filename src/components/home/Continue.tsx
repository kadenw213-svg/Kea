// Home's "Continue" (2026-12-03 redesign): the last few files, as a compact list with why each is there ("Edited 20 min
// ago", "Opened yesterday") and where it lives. No previews by default: they're made on the main thread and made
// scrolling Home stutter (research/2026-12-03-ui-stutter.md, cause 4); Files has them. Pinned files stay on top.
// Each row is a button named by the file; its menu ("More for <name>") opens with the menu key or Shift+F10.
import { memo, useCallback, useEffect, useRef, useState } from 'react';
import { ChevronRight, Copy, FileText, FolderOpen, FolderSearch, MoreVertical, Pin, PinOff, X } from 'lucide-react';
import { api, FileMeta, RecentEntry } from '../../lib/api';
import { newFile, openPaths, openWithDialog } from '../../lib/open';
import { timeAgo } from '../../lib/util';
import { toast } from '../../store';
import { MenuButton } from '../Popover';
import { FileIcon } from '../FileIcon';
import { folderLabel, useKeaCloud } from '../../core/account/keaCloud';
import { useSetting } from '../../core/settings';
import { Preview } from './Preview';
import { Skeleton } from './UpNext';
import { openFiles } from './homeNav';
import { loose, under, useWorkspace } from '../../lib/spaces';

type Meta = FileMeta & { pinned?: number; pinPath?: string; pinName?: string };
interface Row extends RecentEntry {
  mtime?: number;
  pinned?: number;
}

/** Why a file is on the list: pinned, edited since it was opened, or opened. */
export function reasonFor(r: { openedAt: number; mtime?: number; pinned?: number }) {
  const edited = r.mtime && r.mtime > r.openedAt + 60_000 ? r.mtime : 0;
  const base = edited ? `Edited ${timeAgo(edited)}` : `Opened ${timeAgo(r.openedAt)}`;
  return r.pinned ? `Pinned · ${base}` : base;
}

const ContinueRow = memo(function ContinueRow({ r, first, thumbs, where, onPin, onRemove }: { r: Row; first: boolean; thumbs: boolean; where: string; onPin: (r: Row) => void; onRemove: (r: Row) => void }) {
  const more = useRef<HTMLSpanElement>(null);
  return (
    <li className="kh-crow">
      <button
        className="kh-row file"
        data-nav
        tabIndex={first ? 0 : -1}
        title={where ? `${r.name} · ${where}` : r.name}
        onClick={() => openPaths([r.path])}
        onKeyDown={(e) => {
          if (e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey)) {
            e.preventDefault();
            more.current?.querySelector('button')?.click();
          }
        }}
      >
        {thumbs ? (
          <span className="kh-thumb">
            <Preview path={r.path} name={r.name} mtime={r.mtime} />
          </span>
        ) : (
          <span className="kh-ic">
            <FileIcon name={r.name} size={18} />
          </span>
        )}
        <span className="kh-main">
          <span className="kh-name">{r.name}</span>
          <span className="kh-sub">
            {reasonFor(r)}
            {where ? ` · ${where}` : ''}
          </span>
        </span>
      </button>
      <span className="kh-more" ref={more}>
        <MenuButton
          align="right"
          button={() => (
            <button className="icon-btn sm" tabIndex={-1} aria-label={`More for ${r.name}`} title="More">
              <MoreVertical size={15} />
            </button>
          )}
        >
          {(close) => (
            <>
              <button className="menu-item" onClick={() => (close(), onPin(r))}>
                {r.pinned ? <PinOff size={16} /> : <Pin size={16} />} {r.pinned ? 'Unpin' : 'Pin to the top'}
              </button>
              <button className="menu-item" onClick={() => (api.showInFolder(r.path), close())}>
                <FolderSearch size={16} /> Show in folder
              </button>
              <button className="menu-item" onClick={() => (navigator.clipboard.writeText(r.path), toast('Path copied', 'success'), close())}>
                <Copy size={16} /> Copy path
              </button>
              <button className="menu-item" onClick={() => (close(), onRemove(r))}>
                <X size={16} /> Remove from this list
              </button>
            </>
          )}
        </MenuButton>
      </span>
    </li>
  );
});

export function Continue({ visible }: { visible: boolean }) {
  const max = Math.max(1, Math.min(12, Number(useSetting('home.continueRows')) || 6));
  const thumbs = useSetting<boolean>('home.continueThumbs') === true;
  const cloud = useKeaCloud((s) => s.status);
  const [rows, setRows] = useState<Row[] | null>(null);
  const seq = useRef(0);
  // (Each workspace continues its own files; Everything those in no workspace. Kea 0.192.)
  const ws = useWorkspace();
  const wsDir = ws.space?.dir || '';
  const mine = useCallback((p: string) => (wsDir ? under(p, wsDir) : loose(p)), [wsDir]);

  const load = useCallback(async () => {
    const n = ++seq.current;
    try {
      const [recent, meta] = await Promise.all([api.getRecent(), api.getMeta().catch(() => ({}) as Record<string, Meta>)]);
      const m = meta as Record<string, Meta>;
      // Pinned files that dropped off Recent stay too.
      const pinned = Object.entries(m)
        .filter(([, v]) => v.pinned)
        .map(([k, v]) => recent.find((r) => r.path.toLowerCase() === k) || { path: v.pinPath || k, name: v.pinName || k.split(/[\\/]/).pop() || k, openedAt: v.pinned! });
      const seen = new Set<string>();
      const list = [...pinned, ...recent].filter((r) => mine(r.path) && (seen.has(r.path.toLowerCase()) ? false : (seen.add(r.path.toLowerCase()), true))).slice(0, max + 6);
      const stats = await api.statMany(list.map((r) => r.path)).catch(() => list.map(() => ({ exists: true }) as any));
      const out: Row[] = [];
      list.forEach((r, i) => {
        if (stats[i] && stats[i].exists === false) return;
        out.push({ ...r, mtime: stats[i]?.mtime, pinned: m[r.path.toLowerCase()]?.pinned });
      });
      out.sort((a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0));
      if (n === seq.current) setRows(out.slice(0, max));
    } catch {
      if (n === seq.current) setRows([]);
    }
  }, [max, mine]);

  useEffect(() => {
    if (visible) load();
  }, [visible, load]);

  const onPin = useCallback(
    async (r: Row) => {
      await api.setMeta(r.path, (r.pinned ? { pinned: null, pinPath: null, pinName: null } : { pinned: Date.now(), pinPath: r.path, pinName: r.name }) as any);
      load();
    },
    [load]
  );
  const onRemove = useCallback(
    async (r: Row) => {
      if (r.pinned) await api.setMeta(r.path, { pinned: null, pinPath: null, pinName: null } as any);
      await api.removeRecent(r.path);
      load();
    },
    [load]
  );

  return (
    <>
      <div className="kh-head">
        <h2>Continue</h2>
      </div>
      {!rows ? (
        <Skeleton rows={Math.min(max, 6)} />
      ) : rows.length ? (
        <ul className="kh-list files" aria-label="Continue">
          {rows.map((r, i) => (
            <ContinueRow key={r.path} r={r} first={i === 0} thumbs={thumbs} where={folderLabel(r.path, cloud)} onPin={onPin} onRemove={onRemove} />
          ))}
        </ul>
      ) : (
        <div className="kh-empty">
          <p>{ws.space ? `Files you make or open in ${ws.space.name} show here.` : 'Your recent files show here.'}</p>
          <div className="kh-empty-acts">
            <button className="btn sm" data-nav onClick={() => newFile('doc')}>
              <FileText size={14} /> New document
            </button>
            <button className="btn sm" data-nav onClick={() => openWithDialog()}>
              <FolderOpen size={14} /> Open a file…
            </button>
          </div>
          <p className="muted">or drop files on this window</p>
        </div>
      )}
      <button className="kh-link end" data-nav onClick={() => openFiles()}>
        All files <ChevronRight size={14} />
      </button>
    </>
  );
}
