// AI folders (called "projects" and "context folders" in the code): a named folder whose files Kea's AI uses together.
// Made from Home's search box (its folder chip) or Home → New → More → "New AI folder…", or a folder you already have
// is used as one. Wording: "AI folder" wherever people see it.
import { useState } from 'react';
import { create } from 'zustand';
import { FolderPlus, FolderInput, ChevronDown, FileText, Sheet, Users } from 'lucide-react';
import { api } from '../../lib/api';
import { saveProject, findProject, type Project } from '../../lib/projects';
import { newFile } from '../../lib/open';
import { toast } from '../../store';
import { MenuButton } from '../Popover';
import { cloudUsable, useKeaCloud } from '../../core/account/keaCloud';
import { usePackOn } from '../../core/packs/registry';
import { manageContextFolder } from './ContextFolder';
import { SharedFoldersDialog, useSharedFolders } from './SharedFolders';

const useDialog = create<{ mode: 'new' | 'folder' | null; dir: string; onMade?: (p: Project) => void }>(() => ({ mode: null, dir: '' }));

/**
 * Make an AI folder (Home's folder chip, Kea 0.101): a new one, or an existing folder (`dir`). `onMade` gets the
 * folder instead of a new document opening in it.
 */
export function makeContextFolder(onMade: (p: Project) => void, dir?: string) {
  useDialog.setState({ mode: dir ? 'folder' : 'new', dir: dir || '', onMade });
}

/** Home → New → More → "New AI folder…": make one, then a new document or spreadsheet in it. */
export const newAiFolder = () => useDialog.setState({ mode: 'new', dir: '', onMade: undefined });

async function pick(): Promise<string | null> {
  return api.openFolderDialog().catch(() => null);
}

export function ProjectButton() {
  return (
    <>
      <MenuButton
        button={() => (
          <button className="create-btn">
            <span className="create-ic project">
              <FolderPlus size={17} />
            </span>
            AI folder <ChevronDown size={13} />
          </button>
        )}
      >
        {(close) => (
          <>
            <button className="menu-item" onClick={() => (close(), useDialog.setState({ mode: 'new', dir: '' }))}>
              <FolderPlus size={16} /> New AI folder…
            </button>
            <button
              className="menu-item"
              onClick={async () => {
                close();
                const dir = await pick();
                if (!dir) return;
                const p = await findProject(dir);
                if (p && p.dir === dir) return newFile('doc', dir), toast(`New document in ${p.name}`);
                useDialog.setState({ mode: 'folder', dir });
              }}
            >
              <FolderInput size={16} /> Use a folder as an AI folder…
            </button>
            <button
              className="menu-item"
              onClick={async () => {
                close();
                const dir = await pick();
                if (!dir) return;
                const p = await findProject(dir);
                if (!p) return toast('That folder isn’t an AI folder yet. Choose “Use a folder as an AI folder…” first.');
                newFile('doc', p.dir);
              }}
            >
              <FileText size={16} /> New document in an AI folder…
            </button>
            <button
              className="menu-item"
              onClick={async () => {
                close();
                const dir = await pick();
                if (!dir) return;
                const p = await findProject(dir);
                if (!p) return toast('That folder isn’t an AI folder yet. Choose “Use a folder as an AI folder…” first.');
                newFile('sheet', p.dir);
              }}
            >
              <Sheet size={16} /> New spreadsheet in an AI folder…
            </button>
            <div className="menu-sep" />
            <button className="menu-item" onClick={() => (close(), useSharedFolders.setState({ open: true }))}>
              <Users size={16} /> Shared work folders…
            </button>
          </>
        )}
      </MenuButton>
      <SharedFoldersDialog />
    </>
  );
}

/** Rendered once, by Home. */
export function NewProjectDialog() {
  const { mode, dir, onMade } = useDialog();
  const [name, setName] = useState('');
  // (A class only when School is on: someone at work never sees "For: A class" first.)
  const school = usePackOn('school');
  const [kindPicked, setKind] = useState<Project['kind'] | null>(null);
  const kind: Project['kind'] = kindPicked ?? (school ? 'class' : 'work');
  const [busy, setBusy] = useState(false);
  // Where a new one lives (Kea 0.101.2): Kea cloud unless you choose otherwise (on this PC when Kea cloud isn't set up).
  const cloud = useKeaCloud((s) => s.status);
  const [place, setPlace] = useState<'cloud' | 'pc' | 'choose' | null>(null);
  const where = place ?? (cloudUsable(cloud) ? 'cloud' : 'pc');
  if (!mode) return null;
  const close = () => (useDialog.setState({ mode: null, dir: '', onMade: undefined }), setName(''), setPlace(null), setKind(null));
  const shown = name || (mode === 'folder' ? dir.split(/[\\/]/).pop() || '' : '');
  const go = async (then: 'doc' | 'sheet' | null) => {
    const n = shown.trim();
    if (!n) return;
    setBusy(true);
    try {
      let folder = dir;
      if (mode === 'new') {
        // (Kea 0.116: Kea cloud's status not loaded yet is asked for now, so a new folder doesn't land on this PC only
        // just because the dialog opened before it loaded.)
        let st = cloud;
        if (!st) {
          const r = await api.keaCloud.status().catch(() => null);
          st = r?.ok ? r.value : null;
        }
        const w = place ?? (cloudUsable(st) ? 'cloud' : 'pc');
        let parent: string | null = null;
        if (w === 'cloud' && cloudUsable(st)) parent = `${st.root.replace(/[\\/]+$/, '')}\\Context folders`;
        else if (w === 'choose') parent = await pick();
        else {
          const docs = (await api.knownFolders().catch(() => [])).find((k) => k.id === 'documents')?.path;
          parent = docs ? `${docs}\\Kea\\Context folders` : await pick();
        }
        if (!parent) return;
        const sep = parent.includes('\\') ? '\\' : '/';
        const base = `${parent.replace(/[\\/]+$/, '')}${sep}${n.replace(/[<>:"/\\|?*]+/g, '-').trim()}`;
        folder = base;
        for (let i = 2; i < 50 && (await api.fileExists(`${folder}${sep}.kea-project.json`).catch(() => false)); i++) folder = `${base} (${i})`;
      }
      const p = await saveProject({ dir: folder, name: n, kind, exclude: [] });
      toast(onMade ? `${p.name} is ready. Add its files here.` : `${p.name} is an AI folder. Kea’s AI can use the files you make or open in it.`, 'success');
      if (onMade) onMade(p);
      else if (then) newFile(then, p.dir);
      close();
      // A new one starts empty: its files are added in Kea, not in File Explorer.
      if (mode === 'new' && !then) manageContextFolder(p.dir);
    } catch (err: any) {
      toast(String(err?.message || err), 'error');
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="scrim" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className="dialog pe-dialog" role="dialog" aria-label="AI folder">
        <h2>{mode === 'new' ? 'New AI folder' : 'Use this folder as an AI folder'}</h2>
        <p>An AI folder holds files Kea’s AI can use together: a class’s syllabus, rubrics and earlier papers, or a team’s contact sheet, availability and templates. Ask “using the contact sheet…” or “build on my Essay 1” and Kea reads those files as they are now.</p>
        <label className="field-label">Name</label>
        <input className="input" autoFocus value={shown} placeholder="ENG 102, Front desk team…" onChange={(e) => setName(e.target.value)} />
        <div className="pe-row">
          <div>
            <label className="field-label">For</label>
            <select className="select" value={kind} onChange={(e) => setKind(e.target.value as Project['kind'])}>
              {school && <option value="class">A class</option>}
              <option value="work">Work</option>
              {!school && kind === 'class' && <option value="class">A class</option>}
              <option value="personal">Something else</option>
            </select>
          </div>
        </div>
        {mode === 'new' && (
          <div className="pe-row">
            <div>
              <label className="field-label">Keep it</label>
              <select className="select" value={where} onChange={(e) => setPlace(e.target.value as 'cloud' | 'pc' | 'choose')}>
                <option value="cloud" disabled={!cloudUsable(cloud)}>
                  In Kea cloud{cloudUsable(cloud) ? ' (on all your devices)' : ' (sign in to your Kea account first)'}
                </option>
                <option value="pc">Only on this PC (Documents › Kea): not on your other devices</option>
                <option value="choose">In a folder I choose…</option>
              </select>
            </div>
          </div>
        )}
        {mode === 'folder' && <p className="muted" title={dir}>{dir.split(/[\\/]/).filter(Boolean).slice(-2).join(' › ')}</p>}
        <div className="dialog-actions">
          <button className="btn sm" onClick={close}>
            Cancel
          </button>
          {onMade ? (
            <button className="btn primary sm" disabled={busy || !shown.trim()} onClick={() => go(null)}>
              {mode === 'new' ? 'Make it' : 'Use this folder'}
            </button>
          ) : (
          <>
          <button className="btn sm" disabled={busy || !shown.trim()} onClick={() => go('sheet')}>
            <Sheet size={13} /> {mode === 'new' ? 'Make it, with a spreadsheet' : 'Save, new spreadsheet'}
          </button>
          <button className="btn primary sm" disabled={busy || !shown.trim()} onClick={() => go('doc')}>
            {mode === 'new' ? 'Make it, with a document' : 'Save, new document'}
          </button>
          </>
          )}
        </div>
      </div>
    </div>
  );
}
