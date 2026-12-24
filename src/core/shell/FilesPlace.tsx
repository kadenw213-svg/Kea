// Files (docs/contracts/stage5.md): a core place. First, everything grouped by workspace: Home (files that are in no
// workspace), then each workspace with its newest files, each row with its type's icon, its name, where it lives
// (this PC, Kea cloud, a drive) and when it changed. "All files" under a group opens the full browser for that
// workspace: its folders, the drives, search, previews, New and Upload (components/home/FilesPage.tsx).
import { useEffect, useState } from 'react';
import { ArrowLeft, ChevronRight, Folder, Home as HomeIcon } from 'lucide-react';
import { api, type DirEntry, type RecentEntry } from '../../lib/api';
import { FileIcon } from '../../components/FileIcon';
import { FilesPage } from '../../components/home/FilesPage';
import { openPaths } from '../../lib/open';
import { timeAgo } from '../../lib/util';
import { loose, pickSpace, useSpaces, useWorkspace, type Space } from '../../lib/spaces';
import { inKeaCloud, useKeaCloud } from '../account/keaCloud';
import { packIcon } from '../packs/icons';
import { usePackWorkspaces } from '../packs/registry';
import { useFilesView } from './nav';
import './shell.css';

interface Row {
  path: string;
  name: string;
  at: number;
}
const sourceOf = (p: string) => (inKeaCloud(p) ? 'Kea cloud' : /onedrive/i.test(p) ? 'OneDrive' : /google ?drive/i.test(p) ? 'Google Drive' : /dropbox/i.test(p) ? 'Dropbox' : 'This PC');
const HIDE = /^(\.|~\$)|\.(keamemory\.md|tmp)$/i;

/** A workspace's newest files: its own folder and one level of folders under it. */
async function newest(s: Space, n: number): Promise<Row[]> {
  const out: Row[] = [];
  const top: DirEntry[] = await api.listDir(s.dir, {}).catch(() => []);
  for (const e of top) if (!e.dir && !HIDE.test(e.name)) out.push({ path: e.path, name: e.name, at: e.mtime });
  for (const d of top.filter((e) => e.dir && !HIDE.test(e.name)).slice(0, 12)) {
    const inner: DirEntry[] = await api.listDir(d.path, {}).catch(() => []);
    for (const e of inner) if (!e.dir && !HIDE.test(e.name)) out.push({ path: e.path, name: e.name, at: e.mtime });
  }
  return out.sort((a, b) => b.at - a.at).slice(0, n);
}

function Group({ name, icon, rows, onAll, testid }: { name: string; icon: React.ReactNode; rows: Row[] | null; onAll: () => void; testid: string }) {
  return (
    <section className="files-group" data-testid={testid}>
      <h2>
        <span className="files-group-icon">{icon}</span>
        {name}
      </h2>
      <div className="files-rows">
        {rows?.map((r) => (
          <button key={r.path} className="files-row" title={r.path} onClick={() => void openPaths([r.path])} data-testid="files-row">
            <FileIcon name={r.name} size={18} />
            <span className="files-name">{r.name}</span>
            <span className="files-source">{sourceOf(r.path)}</span>
            <span className="files-when">{timeAgo(r.at)}</span>
          </button>
        ))}
        {rows && !rows.length && <div className="files-none">No files yet</div>}
        <button className="files-all" onClick={onAll} data-testid={`${testid}-all`}>
          All files <ChevronRight size={14} />
        </button>
      </div>
    </section>
  );
}

export function FilesPlace({ visible }: { visible: boolean }) {
  const spaces = useSpaces((s) => s.spaces);
  const ws = useWorkspace();
  const packWs = usePackWorkspaces();
  const wanted = useFilesView((s) => s.source);
  useKeaCloud((s) => s.status?.root);
  // (The full browser, for the picked workspace; null: the groups.)
  const [browsing, setBrowsing] = useState(false);
  const [recent, setRecent] = useState<RecentEntry[] | null>(null);
  const [bySpace, setBySpace] = useState<Record<string, Row[]>>({});
  useEffect(() => {
    if (wanted) setBrowsing(true);
  }, [wanted]);
  useEffect(() => {
    if (!visible || browsing) return;
    let live = true;
    void api.getRecent().then((r) => live && setRecent(r));
    for (const s of spaces) void newest(s, 6).then((rows) => live && setBySpace((all) => ({ ...all, [s.name]: rows })));
    return () => {
      live = false;
    };
  }, [visible, browsing, spaces]);
  const browse = async (name: string) => {
    await pickSpace(name);
    setBrowsing(true);
  };
  if (browsing)
    return (
      <div className="files-place browsing" data-testid="files-place">
        <button className="back-btn" onClick={() => setBrowsing(false)} data-testid="files-back">
          <ArrowLeft size={15} /> All workspaces
        </button>
        <h1>{ws.space ? ws.space.name : 'Home'}</h1>
        <FilesPage visible={visible} />
      </div>
    );
  const iconOf = (s: Space) => {
    const Icon = s.builtin ? packIcon(packWs.find((w) => w.pack === s.builtin)?.icon) : Folder;
    return <Icon size={17} />;
  };
  const home = recent ? recent.filter((r) => loose(r.path)).slice(0, 8).map((r) => ({ path: r.path, name: r.name, at: r.openedAt })) : null;
  return (
    <div className="files-place" data-testid="files-place">
      <div className="files-in">
        <h1>Files</h1>
        <Group name="Home" icon={<HomeIcon size={17} />} rows={home} onAll={() => void browse('')} testid="files-home" />
        {spaces.map((s) => (
          <Group key={s.name} name={s.name} icon={iconOf(s)} rows={bySpace[s.name] || null} onAll={() => void browse(s.name)} testid={`files-ws`} />
        ))}
      </div>
    </div>
  );
}
