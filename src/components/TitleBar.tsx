import { usePackEditor } from '../core/packs/registry';
import { Logo } from './Logo';
import { useEffect, useRef, useState } from 'react';
import './titlebar.css';
import { Popover } from './Popover';
import { Columns2, PanelRightClose, XSquare, Pencil } from 'lucide-react';
import { renameTab } from '../lib/renameFile';
import { Plus, X } from 'lucide-react';
import { useSetupDone } from '../lib/areas';
import { useTabs, editorRegistry } from '../store';
import { FileIcon } from './FileIcon';
import { MenuButton } from './Popover';
import { newFile, openWithDialog } from '../lib/open';
import { FileText, Sheet, FileCode2, FolderOpen, Presentation, Workflow } from 'lucide-react';
import { requestCloseTab } from '../lib/closing';
import { isMac } from '../lib/util';
import { useUpdates, openUpdates, installNow, UpdatePill } from './Updates';
import { RefreshCw, Info, Github } from 'lucide-react';
import { openSettings } from '../core/settings';
import { friendlyPath } from '../core/account/keaCloud';
import { openPalette } from './CommandPalette';
import { Search } from 'lucide-react';
import { openHistory } from './settings/VersionHistory';
import { Settings as SettingsIcon, History, Keyboard, Save, Printer } from 'lucide-react';
import { AccountButton } from '../core/account/AccountButton';
import { openAccount } from '../core/account/hubStore';
import { UserCircle, Plug, Compass } from 'lucide-react';
import { openTour } from './Welcome';
import { CloudNewItems } from './home/NewCloudFile';
import { DriveLogo } from './home/DriveLogo';
import { cloudTabTitle } from '../lib/cloudFiles';
import { tabMark } from '../lib/cloudProviders';

// Places (Home, School, Work, the audit) are in the navigation rail; the tabs are only open files.
const PLACE_KINDS = new Set(['home', 'scholar', 'work', 'studio', 'sessions']);

export function TitleBar() {
  // (New pipeline: only while the pack with the pipeline editor is on.)
  const pipelinesOn = !!usePackEditor('flow');
  const setupDone = useSetupDone();
  const { tabs, activeId, setActive, moveTab, split } = useTabs();
  const dragFrom = useRef<number | null>(null);
  const [tabMenu, setTabMenu] = useState<{ x: number; y: number; id: string } | null>(null);
  const [tabMenuAnchor, setTabMenuAnchor] = useState<HTMLDivElement | null>(null);
  const closeTabMenu = () => (setTabMenu(null), setTabMenuAnchor(null));
  const inSplit = (id: string) => !!split && (split.left === id || split.right === id);
  const upd = useUpdates();
  const hasUpdate = ['available', 'downloading', 'ready'].includes(upd.state.status);
  // The open file's commands (Save, Print, Close) in the Kea menu too.
  const handle = activeId !== 'home' ? editorRegistry.get(activeId) : undefined;
  // Tabs shrink before they scroll (titlebar.css); past that, the active tab is scrolled into view and the mouse
  // wheel scrolls the row sideways.
  const tabsRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    tabsRef.current?.querySelector<HTMLElement>('.tab.active')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [activeId, tabs.length]);
  const onTabsWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    const el = e.currentTarget;
    if (el.scrollWidth > el.clientWidth && Math.abs(e.deltaY) > Math.abs(e.deltaX)) el.scrollLeft += e.deltaY;
  };

  return (
    <div className={`titlebar ${isMac() ? 'mac' : ''}`}>
      {!isMac() && (
        <MenuButton
          title="Kea menu"
          button={() => (
            <button className="brand">
              <Logo size={22} />
              {hasUpdate && <span className="update-dot" />}
            </button>
          )}
        >
          {(close) => (
            <>
              <div className="menu-title">Kea {upd.version}</div>
              <button className="menu-item" onClick={() => (upd.state.status === 'ready' ? installNow() : openUpdates(), close())}>
                <RefreshCw size={16} /> {upd.state.status === 'ready' ? 'Restart to update' : hasUpdate ? 'Update available' : 'Check for updates'}
                {hasUpdate && <span className="kbd" style={{ color: 'var(--accent)' }}>●</span>}
              </button>
              <button className="menu-item" onClick={() => (openPalette(), close())}>
                <Search size={16} /> Search everything <span className="kbd">Ctrl+Shift+P</span>
              </button>
              <button className="menu-item" onClick={() => (openSettings(), close())}>
                <SettingsIcon size={16} /> Settings <span className="kbd">Ctrl+,</span>
              </button>
              <button className="menu-item" onClick={() => (openAccount(), close())}>
                <UserCircle size={16} /> Your Kea account
              </button>
              <button className="menu-item" onClick={() => (openSettings('connections'), close())}>
                <Plug size={16} /> Connections
              </button>
              <button className="menu-item" onClick={() => (openHistory(), close())}>
                <History size={16} /> Version history <span className="kbd">Ctrl+Shift+H</span>
              </button>
              <button className="menu-item" onClick={() => (openSettings('shortcuts'), close())}>
                <Keyboard size={16} /> Keyboard shortcuts
              </button>
              <button className="menu-item" onClick={() => (openTour(), close())}>
                <Compass size={16} /> Welcome tour
              </button>
              {handle && (
                <>
                  <div className="menu-sep" />
                  <button className="menu-item" onClick={() => (handle.save(false), close())}>
                    <Save size={16} /> Save <span className="kbd">Ctrl+S</span>
                  </button>
                  <button className="menu-item" onClick={() => (handle.save(true), close())}>
                    <Save size={16} /> Save as… <span className="kbd">Ctrl+Shift+S</span>
                  </button>
                  <button className="menu-item" onClick={() => (close(), void renameTab(activeId))} data-testid="menu-rename">
                    <Pencil size={16} /> Rename…
                  </button>
                  {handle.print && (
                    <button className="menu-item" onClick={() => (handle.print!(), close())}>
                      <Printer size={16} /> Print… <span className="kbd">Ctrl+P</span>
                    </button>
                  )}
                  <button className="menu-item" onClick={() => (requestCloseTab(activeId), close())}>
                    <X size={16} /> Close tab <span className="kbd">Ctrl+W</span>
                  </button>
                </>
              )}
              <div className="menu-sep" />
              <button className="menu-item" onClick={() => (newFile('doc'), close())}>
                <FileText size={16} color="#8ab4f8" /> New document <span className="kbd">Ctrl+N</span>
              </button>
              <button className="menu-item" onClick={() => (newFile('sheet'), close())}>
                <Sheet size={16} color="#81c995" /> New spreadsheet
              </button>
              <button className="menu-item" onClick={() => (newFile('slides'), close())}>
                <Presentation size={16} color="#fcad70" /> New presentation
              </button>
              <button className="menu-item" onClick={() => (newFile('code'), close())}>
                <FileCode2 size={16} color="#c58af9" /> New text file
              </button>
              {pipelinesOn && (
                <button className="menu-item" onClick={() => (newFile('flow'), close())}>
                  <Workflow size={16} color="#78d9ec" /> New pipeline
                </button>
              )}
              <div className="menu-sep" />
              <CloudNewItems close={close} />
              <div className="menu-sep" />
              <button className="menu-item" onClick={() => (openWithDialog(), close())}>
                <FolderOpen size={16} /> Open file… <span className="kbd">Ctrl+O</span>
              </button>
              <div className="menu-sep" />
              <button className="menu-item" onClick={() => (window.open('https://github.com/kadenw213-svg/kea'), close())}>
                <Github size={16} /> Source code on GitHub
              </button>
              <button className="menu-item" onClick={() => (window.open('https://github.com/kadenw213-svg/kea/releases'), close())}>
                <Info size={16} /> Release notes
              </button>
            </>
          )}
        </MenuButton>
      )}
      {/* (School and Work are in the navigation rail since Kea 0.100: NavRail.tsx.) */}
      <div className="tabs" ref={tabsRef} onWheel={onTabsWheel}>
        {tabs.map((t, i) => PLACE_KINDS.has(t.kind) || t.background ? null : (
          <div
            key={t.id}
            className={`tab ${t.id === activeId ? 'active' : ''} ${inSplit(t.id) && t.id !== activeId ? 'split-other' : ''}`}
            onContextMenu={(e) => {
              e.preventDefault();
              setTabMenu({ x: e.clientX, y: e.clientY, id: t.id });
            }}
            onMouseDown={(e) => {
              if (e.button === 1) {
                e.preventDefault();
                requestCloseTab(t.id);
              } else setActive(t.id);
            }}
            draggable={t.kind !== 'home'}
            onDragStart={(e) => {
              dragFrom.current = i;
              e.dataTransfer.effectAllowed = 'move';
              e.dataTransfer.setData('application/x-kea-tab', String(i));
            }}
            onDragOver={(e) => {
              if (dragFrom.current !== null) e.preventDefault();
            }}
            onDrop={(e) => {
              if (dragFrom.current !== null && dragFrom.current !== i) moveTab(dragFrom.current, i);
              dragFrom.current = null;
            }}
            onDragEnd={() => (dragFrom.current = null)}
            title={t.path ? friendlyPath(t.path) : cloudTabTitle(t)}
          >
            <FileIcon name={t.name} kind={t.kind as any} size={15} />
            {t.kind !== 'home' && <span className="tab-label">{t.name}</span>}
            {t.remote && (
              // (Which service it saves to: Google Drive, OneDrive or Dropbox. lib/cloudProviders.ts tabMark.)
              <span className="tab-drive" aria-label={tabMark(t.remote)!.label} data-testid={`tab-${t.remote.provider || 'google'}`}>
                <DriveLogo id={tabMark(t.remote)!.mark} size={12} />
              </span>
            )}
            {t.kind !== 'home' && (
              <button
                className={`tab-close ${t.dirty ? 'has-dirty' : ''}`}
                onMouseDown={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation();
                  requestCloseTab(t.id);
                }}
                title="Close (Ctrl+W)"
              >
                {t.dirty && <span className="tab-dirty" />}
                <X size={14} />
              </button>
            )}
          </div>
        ))}
      </div>
      {/* (The + sits outside the scrolling tabs, so it stays in view however many tabs are open.) */}
      <MenuButton
        title="New"
        button={() => (
          <button className="icon-btn sm new-tab">
            <Plus size={18} />
          </button>
        )}
      >
        {(close) => (
          <>
            <button className="menu-item" onClick={() => (newFile('doc'), close())}>
              <FileText size={16} color="#8ab4f8" /> Document <span className="kbd">Ctrl+N</span>
            </button>
            <button className="menu-item" onClick={() => (newFile('sheet'), close())}>
              <Sheet size={16} color="#81c995" /> Spreadsheet
            </button>
            <button className="menu-item" onClick={() => (newFile('slides'), close())}>
              <Presentation size={16} color="#fcad70" /> Presentation
            </button>
            <button className="menu-item" onClick={() => (newFile('code'), close())}>
              <FileCode2 size={16} color="#c58af9" /> Text file
            </button>
            {pipelinesOn && (
              <button className="menu-item" onClick={() => (newFile('flow'), close())}>
                <Workflow size={16} color="#78d9ec" /> Pipeline
              </button>
            )}
            <div className="menu-sep" />
            <CloudNewItems close={close} />
            <div className="menu-sep" />
            <button className="menu-item" onClick={() => (openWithDialog(), close())}>
              <FolderOpen size={16} /> Open file… <span className="kbd">Ctrl+O</span>
            </button>
          </>
        )}
      </MenuButton>
      <span className="titlebar-fill" />
      <UpdatePill />
      {!setupDone && <AccountButton />}
      {tabMenu && (
        <>
          <div ref={setTabMenuAnchor} style={{ position: 'fixed', left: tabMenu.x, top: tabMenu.y, width: 1, height: 1 }} />
          <Popover anchor={tabMenuAnchor} open={!!tabMenuAnchor} onClose={closeTabMenu}>
            {inSplit(tabMenu.id) ? (
              <button className="menu-item" onClick={() => (useTabs.getState().closeSplit(), closeTabMenu())}>
                <PanelRightClose size={16} /> Close split view
              </button>
            ) : (
              tabMenu.id !== activeId && (
                <button className="menu-item" onClick={() => (useTabs.getState().closeSplit(), useTabs.getState().openSplit(tabMenu.id), closeTabMenu())}>
                  <Columns2 size={16} /> Open beside {tabs.find((x) => x.id === activeId)?.kind === 'home' ? 'Home' : 'this tab'}
                  <span className="kbd">Ctrl+\</span>
                </button>
              )
            )}
            {tabMenu.id === activeId && !split && tabs.length > 1 && (
              <button className="menu-item" onClick={() => (useTabs.getState().openSplit(), closeTabMenu())}>
                <Columns2 size={16} /> Split view with the next tab
                <span className="kbd">Ctrl+\</span>
              </button>
            )}
            {tabMenu.id !== 'home' && (
              <>
                <div className="menu-sep" />
                {!PLACE_KINDS.has(tabs.find((x) => x.id === tabMenu.id)?.kind || '') && (
                  <button className="menu-item" onClick={() => (closeTabMenu(), void renameTab(tabMenu.id))} data-testid="tab-rename">
                    <Pencil size={16} /> Rename…
                  </button>
                )}
                <button className="menu-item" onClick={() => (requestCloseTab(tabMenu.id), closeTabMenu())}>
                  <X size={16} /> Close
                  <span className="kbd">Ctrl+W</span>
                </button>
                <button
                  className="menu-item"
                  onClick={async () => {
                    const keep = tabMenu.id;
                    closeTabMenu();
                    for (const t of useTabs.getState().tabs) if (t.id !== keep && t.id !== 'home') await requestCloseTab(t.id);
                  }}
                >
                  <XSquare size={16} /> Close other tabs
                </button>
              </>
            )}
          </Popover>
        </>
      )}
    </div>
  );
}
