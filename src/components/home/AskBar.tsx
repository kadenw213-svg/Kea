// Asking Kea's AI from Home (Kea 0.101; since the 2026-12 redesign, from Home's one search box, HomeBox.tsx). The AI
// folder chip (a class, a work team, any folder of files, or none) sits at the right of the box and is also where new AI
// folders are made. Asking opens a chat tab about that folder (src/components/ClaudePage.tsx), which hands the chat to
// the file the AI makes or opens (Kea 0.103).
// Wording: "AI folder" everywhere people see it (it was "context folder" here and "project" in Create).
import { useEffect, useState } from 'react';
import { Briefcase, FolderCog, ChevronDown, Folder, FolderInput, FolderPlus, GraduationCap, Users, X } from 'lucide-react';
import { MenuButton } from '../Popover';
import { api } from '../../lib/api';
import { useSettings } from '../../lib/settings';
import { useAreaOn } from '../../lib/areas';
import { forgetProject, loadProject, rememberProject, type KnownProject } from '../../lib/projects';
import { makeContextFolder } from './NewProject';
import { manageContextFolder } from './ContextFolder';
import { openClaudeChat } from '../ClaudePage';
import { toast } from '../../store';

const NONE: KnownProject[] = []; // (one empty list: a new [] each render would re-render forever)
const KIND_ICON = { class: GraduationCap, work: Briefcase, personal: Folder } as const;

/** Folders other people shared with you (Kea 0.102): add one and it's an AI folder here too. */
function SharedWithMe({ onPick }: { onPick: (dir: string) => void }) {
  const [list, setList] = useState<{ orgId: string; folderId: string; name: string; owner: { name: string; email: string }; access: string }[]>([]);
  const [kept, setKept] = useState<{ orgId: string; folderId: string; root: string }[]>([]);
  useEffect(() => {
    api.contextShare
      ?.available()
      .then((a) => (a.ok && a.value ? api.contextShare.withMe() : null))
      .then((r) => r && r.ok && setList(r.value))
      .catch(() => {});
    api.teamFolders?.here().then(setKept).catch(() => {});
  }, []);
  if (!list.length) return null;
  const open = async (f: (typeof list)[number]) => {
    let root = kept.find((k) => k.orgId === f.orgId && k.folderId === f.folderId)?.root;
    if (!root) {
      const r = await api.contextShare.add({ orgId: f.orgId, folderId: f.folderId });
      if (!r.ok) return toast(r.error, 'error');
      root = r.value.root;
      toast(`Added ${f.name}, shared by ${f.owner.name || f.owner.email}`, 'success');
    }
    const p = await loadProject(root);
    if (p) rememberProject(p, true);
    onPick(root);
  };
  return (
    <>
      <div className="menu-sep" />
      <div className="menu-title">Shared with you</div>
      {list.map((f) => (
        <button key={`${f.orgId}/${f.folderId}`} className="menu-item" title={`From ${f.owner.name || ''} ${f.owner.email}`} onClick={() => open(f)}>
          <Users size={16} /> <span className="menu-grow">{f.name}</span>
          <span className="muted">{f.owner.name?.split(' ')[0] || f.owner.email}</span>
        </button>
      ))}
    </>
  );
}

/** The AI folders Kea knows, and the one chosen for asking from Home. */
export function useAskFolder() {
  const known: KnownProject[] = useSettings((s) => (Array.isArray(s.values['projects.known']) ? s.values['projects.known'] : NONE));
  const chosen: string = useSettings((s) => s.values['home.askFolder']) || '';
  return { known, chosen, current: known.find((k) => k.dir === chosen) };
}
const choose = (dir: string) => useSettings.getState().set({ 'home.askFolder': dir });

/** Ask Kea's AI `text` about the chosen AI folder (or none): a new chat tab. */
export async function askKea(text: string) {
  const q = text.trim();
  if (!q) return;
  const { current } = (() => {
    const v = useSettings.getState().values;
    const known: KnownProject[] = Array.isArray(v['projects.known']) ? v['projects.known'] : [];
    return { current: known.find((k) => k.dir === (v['home.askFolder'] || '')) };
  })();
  let dir: string | null = current?.dir || null;
  if (dir) {
    let p = await loadProject(dir).catch(() => null);
    // Shared, so it moved to Kea cloud: use the shared copy from now on.
    if (p?.movedTo && p.dir === dir) {
      const moved = p.movedTo;
      forgetProject(dir);
      p = await loadProject(moved).catch(() => null);
      dir = moved;
      if (p) choose(moved);
    }
    if (!p) {
      toast(`${current!.name} isn’t there any more, so Kea will answer without it.`, 'error');
      forgetProject(dir);
      dir = null;
    } else rememberProject(p, true);
  }
  openClaudeChat(dir, q);
}

/** The AI folder chip: which folder's files Kea's AI uses when you ask from Home. */
export function FolderChip() {
  const { known, chosen, current } = useAskFolder();
  const [shared, setShared] = useState<Set<string>>(new Set());
  const school = useAreaOn('school');

  // Shared work folders (Kea 0.99) are AI folders too.
  useEffect(() => {
    api.teamFolders
      ?.here()
      .then((list) => {
        for (const f of list) if (f.root && !f.gone) rememberProject({ dir: f.root, name: `${f.orgName} · ${f.name}`, kind: 'work' });
        setShared(new Set(list.map((f) => f.root)));
      })
      .catch(() => {});
  }, []);

  const useFolder = async () => {
    const dir = await api.openFolderDialog().catch(() => null);
    if (!dir) return;
    const p = await loadProject(dir);
    if (p) {
      rememberProject(p, true);
      choose(p.dir);
    } else makeContextFolder((made) => choose(made.dir), dir);
  };

  // (A student who has never used an AI folder isn't shown "No AI folder" on Home: it means nothing to them yet. Once
  // they have one, from a class's files or Settings, the chip is back. 2026-12-13 usability review.)
  if (school && !current && !known.length && !shared.size) return null;
  const Icon = current ? (shared.has(current.dir) ? Users : KIND_ICON[current.kind] || Folder) : Folder;
  return (
    <MenuButton
      align="right"
      title={current ? `Kea’s AI uses the files in ${current.name}` : 'Choose a folder whose files Kea’s AI uses'}
      button={() => (
        <button className={`hb-folder ${current ? 'on' : ''}`} aria-label={current ? `AI folder: ${current.name}` : 'AI folder: none'}>
          <Icon size={14} />
          <span>{current ? current.name : 'No AI folder'}</span>
          <ChevronDown size={13} />
        </button>
      )}
    >
      {(close) => (
        <>
          <div className="menu-title">Use files from</div>
          <div className="menu-note">Kea’s AI can read the files in an AI folder: a class’s syllabus and rubrics, or a team’s sheets and notes.</div>
          {known.slice(0, 14).map((k) => {
            const I = shared.has(k.dir) ? Users : KIND_ICON[k.kind] || Folder;
            return (
              <button key={k.dir} className={`menu-item ${k.dir === chosen ? 'checked' : ''}`} title={k.name} onClick={() => (choose(k.dir), close())}>
                <I size={16} /> <span className="menu-grow">{k.name}</span>
                <span
                  className="menu-x"
                  title="Remove from this list (the folder stays)"
                  onClick={(e) => {
                    e.stopPropagation();
                    forgetProject(k.dir);
                    if (k.dir === chosen) choose('');
                  }}
                >
                  <X size={12} />
                </span>
              </button>
            );
          })}
          <SharedWithMe onPick={(dir) => (choose(dir), close())} />
          <div className="menu-sep" />
          {current && (
            <button className="menu-item" onClick={() => (close(), manageContextFolder(current.dir))}>
              <FolderCog size={16} /> Files in {current.name}…
            </button>
          )}
          <button className="menu-item" onClick={() => (close(), makeContextFolder((p) => choose(p.dir)))}>
            <FolderPlus size={16} /> New AI folder…
          </button>
          <button className="menu-item" onClick={() => (close(), useFolder())}>
            <FolderInput size={16} /> Use a folder I have…
          </button>
          {current && (
            <button className="menu-item" onClick={() => (choose(''), close())}>
              <X size={16} /> Don’t use a folder
            </button>
          )}
        </>
      )}
    </MenuButton>
  );
}
