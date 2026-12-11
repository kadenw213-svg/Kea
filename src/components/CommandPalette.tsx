import { useEffect, useMemo, useRef, useState } from 'react';
import { goPlace } from './NavRail';
import { CalendarDays, GraduationCap, Briefcase, Bell, Folders, Sparkles, Workflow } from 'lucide-react';
import { openClaudeChat } from './ClaudePage';
import { create } from 'zustand';
import { toggleVoice } from './VoiceTyping';
import { Search, FileText, Sheet, Presentation, FileCode2, FolderOpen, Settings, History, RefreshCw, BookOpen, Home, LayoutTemplate, FileSearch, Loader2, AppWindow, Columns2, Mic, Save, Printer, FileDown, X } from 'lucide-react';
import { useTabs, editorRegistry, toast } from '../store';
import { requestCloseTab } from '../lib/closing';
import { api, RecentEntry } from '../lib/api';
import { newFile, openWithDialog, openPaths } from '../lib/open';
import { openSettings, SECTIONS, setting, useSettings } from '../lib/settings';
import { openTour } from './Welcome';
import { openHistory } from './settings/VersionHistory';
import { openUpdates } from './Updates';
import { toggleLookup } from './lookup/lookupStore';
import { TEMPLATES } from '../editors/doc/templates';
import { openTemplate } from './home/Templates';
import { newCloudFile, newGoogleFile } from './home/NewCloudFile';
import { DriveLogo } from './home/DriveLogo';
import { GOOGLE_NEW } from '../lib/google';
import { CLOUD_PROVIDERS } from '../lib/cloudProviders';
import { refreshCloudStatus, useCloudStatus } from '../lib/cloudFiles';
import { FileIcon } from './FileIcon';
import { timeAgo } from '../lib/util';

export const usePalette = create<{ open: boolean; set(o: boolean): void }>((set) => ({ open: false, set: (open) => set({ open }) }));
export const openPalette = () => usePalette.getState().set(true);

export interface Item {
  id: string;
  group: string;
  label: string;
  hint?: string;
  icon: React.ReactNode;
  run(): void;
}

export const match = (text: string, q: string) => q.split(/\s+/).every((w) => text.toLowerCase().includes(w));

/**
 * Everything the palette (and Home's search box, src/components/home/HomeBox.tsx) can find for what was typed:
 * commands, places, open tabs, settings, recent files, and files with the words inside them (`hits`). `close` runs
 * before each item's action. `max`: how many before the words-inside-files results.
 */
export function paletteItems(q: string, { recent, hits, close, max = 60 }: { recent: RecentEntry[]; hits: { path: string; name: string; snippet: string }[] | null; close: () => void; max?: number }): Item[] {
  const tabs = useTabs.getState().tabs;
  const activeId = useTabs.getState().activeId;
  const handle = editorRegistry.get(activeId);
  const act = (fn: () => void) => () => (close(), fn());
  const list: Item[] = [
    { id: 'new-doc', group: 'Create', label: 'New document', hint: 'Ctrl+N', icon: <FileText size={16} color="#8ab4f8" />, run: act(() => newFile('doc')) },
    { id: 'new-sheet', group: 'Create', label: 'New spreadsheet', icon: <Sheet size={16} color="#81c995" />, run: act(() => newFile('sheet')) },
    { id: 'new-slides', group: 'Create', label: 'New presentation', icon: <Presentation size={16} color="#fcad70" />, run: act(() => newFile('slides')) },
    { id: 'new-text', group: 'Create', label: 'New text file', icon: <FileCode2 size={16} color="#c58af9" />, run: act(() => newFile('code')) },
    { id: 'new-flow', group: 'Create', label: 'New pipeline', icon: <Workflow size={16} color="#78d9ec" />, run: act(() => newFile('flow')) },
    ...GOOGLE_NEW.map((k) => ({ id: `new-google-${k.kind}`, group: 'Create', label: `New ${k.label}`, hint: k.kind === 'form' ? 'Google Drive, opens in browser' : 'Google Drive', icon: <DriveLogo id="gdrive" size={16} />, run: act(() => newGoogleFile(k.kind)) })),
    // (Kea 0.160: the other connected services' new files, as the New menus last saw them.)
    ...CLOUD_PROVIDERS.filter((p) => p.id !== 'google' && useCloudStatus.getState().states[p.id]?.connected).flatMap((p) =>
      p.kinds.map((k) => ({ id: `new-${p.id}-${k.kind}`, group: 'Create', label: `New ${k.label}`, hint: p.id === 'microsoft' ? 'Microsoft 365 (OneDrive)' : p.label, icon: <DriveLogo id={p.mark} size={16} />, run: act(() => newCloudFile(p.id, k.kind)) }))
    ),
    ...TEMPLATES.map((t) => ({ id: 'tpl-' + t.id, group: 'Create', label: `New from template: ${t.name}`, hint: t.group, icon: <LayoutTemplate size={16} />, run: act(() => openTemplate(t)) })),
    // The open file's own commands first: what people reach for most.
    ...(handle
      ? [
          { id: 'save', group: 'This file', label: 'Save', hint: 'Ctrl+S', icon: <Save size={16} />, run: act(() => handle.save(false)) },
          { id: 'save-as', group: 'This file', label: 'Save as…', hint: 'Ctrl+Shift+S', icon: <Save size={16} />, run: act(() => handle.save(true)) },
          ...(handle.print ? [{ id: 'print', group: 'This file', label: 'Print…', hint: 'Ctrl+P', icon: <Printer size={16} />, run: act(() => handle.print!()) }] : []),
          ...(handle.exportPdf ? [{ id: 'export-pdf', group: 'This file', label: 'Export as PDF…', icon: <FileDown size={16} />, run: act(() => handle.exportPdf!()) }] : []),
          { id: 'close-tab', group: 'This file', label: 'Close tab', hint: 'Ctrl+W', icon: <X size={16} />, run: act(() => requestCloseTab(activeId)) }
        ]
      : []),
    { id: 'open', group: 'Files', label: 'Open a file…', hint: 'Ctrl+O', icon: <FolderOpen size={16} />, run: act(() => openWithDialog()) },
    { id: 'home', group: 'Go to', label: 'Go to Home', hint: 'Ctrl+1', icon: <Home size={16} />, run: act(() => goPlace('home')) },
    { id: 'calendar', group: 'Go to', label: 'Go to Calendar', hint: 'Ctrl+2', icon: <CalendarDays size={16} />, run: act(() => goPlace('calendar')) },
    { id: 'school', group: 'Go to', label: 'Go to School', hint: 'Ctrl+3', icon: <GraduationCap size={16} />, run: act(() => goPlace('school')) },
    { id: 'work', group: 'Go to', label: 'Go to Work', hint: 'Ctrl+4', icon: <Briefcase size={16} />, run: act(() => goPlace('work')) },
    { id: 'files', group: 'Go to', label: 'Go to Files: all your folders and drives', hint: 'Ctrl+5', icon: <Folders size={16} />, run: act(() => goPlace('files')) },
    { id: 'pipelines', group: 'Go to', label: 'Go to Pipelines: automations, what’s running and waiting', hint: 'Ctrl+6', icon: <Workflow size={16} />, run: act(() => goPlace('studio')) },
    { id: 'alerts', group: 'Go to', label: 'Go to Alerts', icon: <Bell size={16} />, run: act(() => goPlace('notifications')) },
    { id: 'history', group: 'Files', label: 'Version history of this file', hint: 'Ctrl+Shift+H', icon: <History size={16} />, run: act(() => openHistory()) },
    // (Not offered in the photo and video editors.)
    ...(['image', 'video'].includes(tabs.find((t) => t.id === useTabs.getState().activeId)?.kind || '')
      ? []
      : [{ id: 'lookup', group: 'Tools', label: 'Encyclopedia: explain or define a word', hint: 'Ctrl+J', icon: <BookOpen size={16} />, run: act(() => toggleLookup()) }]),
    useTabs.getState().split
      ? { id: 'split-close', group: 'Tools', label: 'Close split view', hint: 'Ctrl+\\', icon: <Columns2 size={16} />, run: act(() => useTabs.getState().closeSplit()) }
      : { id: 'split', group: 'Tools', label: 'Split view: two tabs side by side', hint: 'Ctrl+\\', icon: <Columns2 size={16} />, run: act(() => useTabs.getState().openSplit()) },
    ...tabs
      .filter((t) => t.kind !== 'home')
      .map((t) => ({ id: 'tab-' + t.id, group: 'Open tabs', label: t.name, hint: 'Switch to tab', icon: <AppWindow size={16} />, run: act(() => useTabs.getState().setActive(t.id)) })),
    ...tabs
      .filter((t) => t.id !== useTabs.getState().activeId)
      .map((t) => ({ id: 'beside-' + t.id, group: 'Open tabs', label: `Open beside: ${t.name}`, hint: 'Split view', icon: <Columns2 size={16} />, run: act(() => (useTabs.getState().closeSplit(), useTabs.getState().openSplit(t.id))) })),
    { id: 'feedback', group: 'Tools', label: 'Send feedback: report a bug or request a feature', icon: <Settings size={16} />, run: act(() => openSettings('feedback')) },
    { id: 'voice', group: 'Tools', label: 'Voice typing', hint: 'Ctrl+Alt+V', icon: <Mic size={16} />, run: act(() => toggleVoice()) },
    { id: 'updates', group: 'Tools', label: 'Check for updates', icon: <RefreshCw size={16} />, run: act(() => openUpdates()) },
    { id: 'settings', group: 'Settings', label: 'Settings', hint: 'Ctrl+,', icon: <Settings size={16} />, run: act(() => openSettings()) },
    { id: 'tour', group: 'Tools', label: 'Welcome tour: what Kea does, and set up your connections', icon: <Settings size={16} />, run: act(() => openTour()) },
    ...SECTIONS.map((s) => ({ id: 'set-' + s.id, group: 'Settings', label: `Settings: ${s.label}`, icon: <Settings size={16} />, run: act(() => openSettings(s.id)) })),
    // A switch is flipped right here ("Spell check: turn off"); other settings open their page.
    ...SECTIONS.flatMap((s) =>
      s.fields.map((f) => {
        if (f.type !== 'toggle') return { id: 'opt-' + f.key, group: 'Settings', label: f.label, hint: s.label, icon: <Settings size={16} />, run: act(() => openSettings(s.id)) };
        const on = setting(f.key) !== false;
        return {
          id: 'opt-' + f.key,
          group: 'Settings',
          label: `${f.label}: turn ${on ? 'off' : 'on'}`,
          hint: s.label,
          icon: <Settings size={16} />,
          run: act(() => {
            useSettings.getState().set({ [f.key]: !on });
            toast(`${f.label}: ${on ? 'off' : 'on'}`);
          })
        };
      })
    ),
    ...recent.map((r) => ({ id: 'rec-' + r.path, group: 'Recent files', label: r.name, hint: timeAgo(r.openedAt), icon: <FileIcon name={r.name} size={16} />, run: act(() => openPaths([r.path])) }))
  ];
  const query = q.trim().toLowerCase();
  const shown = query ? list.filter((i) => match(`${i.label} ${i.group} ${i.hint || ''}`, query)) : list.filter((i) => !i.id.startsWith('opt-') && !i.id.startsWith('tpl-')).slice(0, 40);
  const content = (hits || []).map((h) => ({ id: 'in-' + h.path, group: 'Inside files', label: h.name, hint: h.snippet, icon: <FileSearch size={16} />, run: act(() => openPaths([h.path])) }));
  return [...shown.slice(0, max), ...content];
}

/** The last row when something was typed: ask Kea's AI about it (in a new chat tab). */
export const askItem = (q: string, close: () => void, folder: string | null = null, run?: () => void): Item => ({
  id: 'ask',
  group: 'Ask Kea',
  label: `Ask Kea: “${q.trim()}”`,
  hint: 'Ctrl+Enter',
  icon: <Sparkles size={16} />,
  run: () => (close(), run ? run() : openClaudeChat(folder, q.trim()))
});

/** Ctrl+K (or Ctrl+Shift+P, Alt+/): run any command, switch tabs, open recent files, or search inside files. */
export function CommandPalette() {
  const open = usePalette((s) => s.open);
  const [q, setQ] = useState('');
  const [sel, setSel] = useState(0);
  const [recent, setRecent] = useState<RecentEntry[]>([]);
  const [hits, setHits] = useState<{ path: string; name: string; snippet: string }[] | null>(null);
  const [searching, setSearching] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);
  const tabs = useTabs((s) => s.tabs);
  const active = useTabs((s) => s.activeId);

  useEffect(() => {
    if (!open) return;
    setQ('');
    setSel(0);
    setHits(null);
    api.getRecent().then(setRecent);
    // (Which cloud services are connected, for their New entries.)
    refreshCloudStatus().catch(() => {});
  }, [open]);

  // Search inside files once the query is long enough (after a short pause).
  useEffect(() => {
    if (!open || q.trim().length < 3) {
      setHits(null);
      return;
    }
    let alive = true;
    const t = setTimeout(async () => {
      setSearching(true);
      try {
        const r = await api.searchContent(q.trim());
        if (alive) setHits(r);
      } finally {
        if (alive) setSearching(false);
      }
    }, 450);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [q, open]);

  const items = useMemo<Item[]>(() => {
    const close = () => usePalette.getState().set(false);
    const list = paletteItems(q, { recent, hits, close });
    const ask = q.trim() ? askItem(q, close) : null;
    return ask ? [...list, ask] : list;
  }, [q, tabs, active, open, recent, hits]);

  useEffect(() => setSel(0), [q]);
  useEffect(() => {
    listRef.current?.querySelector('.cp-item.on')?.scrollIntoView({ block: 'nearest' });
  }, [sel]);

  if (!open) return null;
  const close = () => usePalette.getState().set(false);
  let lastGroup = '';
  return (
    <div className="scrim cp-scrim" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className="cp" role="dialog" aria-label="Command palette">
        <div className="cp-input">
          <Search size={18} />
          <input
            autoFocus
            placeholder="Search files, run a command, or ask Kea…"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') (e.preventDefault(), setSel((s) => Math.min(items.length - 1, s + 1)));
              else if (e.key === 'ArrowUp') (e.preventDefault(), setSel((s) => Math.max(0, s - 1)));
              else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && q.trim()) (e.preventDefault(), items.find((i) => i.id === 'ask')?.run());
              else if (e.key === 'Enter') (e.preventDefault(), items[sel]?.run());
              else if (e.key === 'Escape') (e.preventDefault(), e.stopPropagation(), close());
            }}
          />
          {searching && <Loader2 size={16} className="spin muted" />}
        </div>
        <div className="cp-list" ref={listRef}>
          {items.map((it, i) => {
            const head = it.group !== lastGroup ? it.group : null;
            lastGroup = it.group;
            return (
              <div key={it.id}>
                {head && <div className="cp-group">{head}</div>}
                <button className={`cp-item ${i === sel ? 'on' : ''}`} onMouseMove={() => setSel(i)} onClick={() => it.run()}>
                  <span className="cp-icon">{it.icon}</span>
                  <span className="cp-label">{it.label}</span>
                  {it.hint && <span className="cp-hint">{it.hint}</span>}
                </button>
              </div>
            );
          })}
          {!items.length && !searching && <div className="cp-empty">Nothing found{q.trim().length >= 3 ? ', not even inside your files' : ''}.</div>}
        </div>
        <div className="cp-foot">
          <span>↑↓ to move · Enter to run · Ctrl+Enter to ask Kea · Esc to close</span>
          <span title="Kea also looks for your words inside the files in Desktop, Documents and Downloads.">Also searches inside files in Desktop, Documents and Downloads</span>
        </div>
      </div>
    </div>
  );
}
