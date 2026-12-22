import { lazy, memo, Suspense, useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { TitleBar } from './components/TitleBar';
import { HomeScreen } from './components/Home';
import { TourOverlay, Welcome } from './components/Welcome';
import { useSetupDone, watchSchool } from './lib/areas';
import { Overlays } from './components/Overlays';
import { AccountWatch, MovedNotice, ProfileWelcome, TermsGate } from './components/scholar/HubAccount';
import { useAutoModes } from './lib/autoModes';
import { loadWorkScreen } from './lib/modes';
import { openScholar } from './components/scholar/scholarStore';
import { UpdateDialog, initUpdates } from './components/Updates';
import { LookupPanel } from './components/lookup/LookupPanel';
import { AssistantPanel } from './components/assistant/AssistantPanel';
import { ClaudePage } from './components/ClaudePage';
import { ContextFolderDialog } from './components/home/ContextFolder';
import { ClaudeWorking } from './components/assistant/ClaudeWorking';
import { toggleAssistant, askAboutSelection } from './components/assistant/assistantStore';
import { SettingsDialog } from './components/settings/SettingsDialog';
import { VersionHistoryDialog, openHistory } from './components/settings/VersionHistory';
import { openSettings, setting, useSettings } from './lib/settings';
import { initAutosave, restoreOnStart } from './lib/autosave';
import { watchCloudChanges } from './lib/cloudChanges';
import { startControlBridge } from './lib/controlBridge';
import { ControlChip } from './components/control/ControlChip';
import { initControlChip } from './components/control/controlStore';
import { CommandPalette, openPalette } from './components/CommandPalette';
import { toggleLookup } from './components/lookup/lookupStore';
import { useTabs, editorRegistry, Tab } from './store';
import { api } from './lib/api';
// (Work's store listens for kea://join links opened from outside Kea.)
import './components/work/workStore';
import './components/scholar/openLink';
import { openEntry, openPaths, openWithDialog, newFile } from './lib/open';
import { requestCloseTab, requestQuit } from './lib/closing';
import { modKey } from './lib/util';
import { VoiceTypingPanel, toggleVoice } from './components/VoiceTyping';
import { Backdrop } from './components/Backdrop';
import { NavRail, goPlace, type Place } from './components/NavRail';
import { WsFrame } from './components/WsFrame';

const PdfEditor = lazy(() => import('./editors/pdf/PdfEditor'));
const ScholarScreen = lazy(() => import('./components/scholar/ScholarScreen').then((m) => ({ default: m.ScholarScreen })));
const AuditScreen = lazy(() => import('./components/audit/AuditScreen').then((m) => ({ default: m.AuditScreen })));
const WorkScreen = lazy(() => loadWorkScreen().then((m) => ({ default: m.WorkScreen })));
const StudioScreen = lazy(() => import('./components/studio/StudioScreen').then((m) => ({ default: m.StudioScreen })));
// (Claude Code and Codex sessions: only while Settings → AI & tools → Advanced turns them on.)
const SessionsScreen = lazy(() => import('./components/sessions/SessionsScreen').then((m) => ({ default: m.SessionsScreen })));
const SessionPrompts = lazy(() => import('./components/sessions/SessionPrompts').then((m) => ({ default: m.SessionPrompts })));
const DocEditor = lazy(() => import('./editors/doc/DocEditor'));
const SheetEditor = lazy(() => import('./editors/sheet/SheetEditor'));
const CodeEditor = lazy(() => import('./editors/code/CodeEditor'));
const SlidesEditor = lazy(() => import('./editors/slides/SlidesEditor'));
const PhotoEditor = lazy(() => import('./editors/photo/PhotoEditor'));
const VideoEditor = lazy(() => import('./editors/video/VideoEditor'));
const FlowEditor = lazy(() => import('./editors/flow/FlowEditor'));

/** Keys a focused editor documents for itself (its menus list them), which then beat the app-wide shortcut. */
const EDITOR_KEYS: [selector: string, keys: string[]][] = [['.doc-editor .ProseMirror', [',']]];
function ownsShortcut(target: EventTarget | null, key: string) {
  const el = target instanceof Element ? target : null;
  return !!el && EDITOR_KEYS.some(([sel, keys]) => keys.includes(key) && !!el.closest(sel));
}

function EditorFor({ tab, active }: { tab: Tab; active: boolean }) {
  switch (tab.kind) {
    case 'pdf':
      return <PdfEditor tab={tab} active={active} />;
    case 'doc':
      return <DocEditor tab={tab} active={active} />;
    case 'sheet':
      return <SheetEditor tab={tab} active={active} />;
    case 'slides':
      return <SlidesEditor tab={tab} active={active} />;
    case 'code':
      return <CodeEditor tab={tab} active={active} />;
    case 'image':
      return <PhotoEditor tab={tab} active={active} />;
    case 'video':
      return <VideoEditor tab={tab} active={active} />;
    case 'flow':
      return <FlowEditor tab={tab} active={active} />;
    default:
      return null;
  }
}


/** One tab's contents. Memoized: switching tabs re-renders only the two panes whose `active` changed. */
const PaneBody = memo(function PaneBody({ t, active, visible, setupDone }: { t: Tab; active: boolean; visible: boolean; setupDone: boolean }) {
  return (
    <>
            <ClaudeWorking tabId={t.id} />
            <WsFrame kind={t.kind} setupDone={setupDone}>{t.kind === 'home' ? (
              setupDone ? <HomeScreen visible={visible} /> : <Welcome />
            ) : t.kind === 'scholar' ? (
              <Suspense
                fallback={
                  <div className="center-fill">
                    <div className="spinner" />
                  </div>
                }
              >
                <ScholarScreen />
              </Suspense>
            ) : t.kind === 'claude' ? (
              <ClaudePage tab={t} />
            ) : t.kind === 'audit' ? (
              <Suspense
                fallback={
                  <div className="center-fill">
                    <div className="spinner" />
                  </div>
                }
              >
                <AuditScreen />
              </Suspense>
            ) : t.kind === 'studio' ? (
              <Suspense
                fallback={
                  <div className="center-fill">
                    <div className="spinner" />
                  </div>
                }
              >
                <StudioScreen />
              </Suspense>
            ) : t.kind === 'sessions' ? (
              <Suspense
                fallback={
                  <div className="center-fill">
                    <div className="spinner" />
                  </div>
                }
              >
                <SessionsScreen />
              </Suspense>
            ) : t.kind === 'work' ? (
              <Suspense
                fallback={
                  <div className="center-fill">
                    <div className="spinner" />
                  </div>
                }
              >
                <WorkScreen />
              </Suspense>
            ) : (
              <Suspense
                fallback={
                  <div className="center-fill">
                    <div className="spinner" />
                  </div>
                }
              >
                <EditorFor tab={t} active={active} />
              </Suspense>
            )}</WsFrame>
    </>
  );
});

export function App() {
  // School and Work turn on by themselves from what's connected (lib/autoModes.ts); the tour is the only place that asks.
  useAutoModes();
  const tabs = useTabs((s) => s.tabs);
  const activeId = useTabs((s) => s.activeId);
  const split = useTabs((s) => s.split);
  const setupDone = useSetupDone();
  const sessionsOn = useSettings((s) => s.values['sessions.enabled'] === true);
  useEffect(() => (setupDone ? watchSchool() : undefined), [setupDone]);
  const [dragging, setDragging] = useState(false);
  const workspaceRef = useRef<HTMLDivElement>(null);
  const startDivider = (e: React.PointerEvent) => {
    e.preventDefault();
    const box = workspaceRef.current!.getBoundingClientRect();
    document.body.classList.add('col-resizing');
    const move = (ev: PointerEvent) => useTabs.getState().setSplitRatio((ev.clientX - box.left) / box.width);
    const up = () => {
      document.body.classList.remove('col-resizing');
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };
  const paneStyle = (id: string): React.CSSProperties | undefined => {
    if (!split) return undefined;
    if (id === split.left) return { right: `calc(${(1 - split.ratio) * 100}% + 3px)` };
    if (id === split.right) return { left: `calc(${split.ratio * 100}% + 3px)` };
    return undefined;
  };

  // Kea 0.116: a file another device changed reloads in its tab (or keeps both on save, when edited here).
  useEffect(() => watchCloudChanges(), []);
  useEffect(() => {
    initAutosave();
    api.getPendingOpen().then(async (p) => {
      if (p.length) await openPaths(p);
      await restoreOnStart(p.length > 0);
    });
    const offOpen = api.onOpenPaths((p) => openPaths(p));
    const offClose = api.onBeforeClose(() => requestQuit());
    // A class session's reminder clicked: that Kea Hub class, in School.
    const offHubOpen = api.hubClasses.onOpen((classId) => openScholar({ name: 'hub', classId }));
    initUpdates();
    startControlBridge();
    initControlChip();
    // Pipelines whose triggers fire on this PC run here (lib/pipelines/dispatch.ts).
    import('./lib/pipelines/dispatch').then((m) => m.startTriggerDispatch());
    return () => {
      offOpen();
      offClose();
      offHubOpen();
    };
  }, []);

  // Global shortcuts. Capture phase so they work inside editors too, except where the focused editor documents the
  // same keys for itself (ownsShortcut).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // Command palette: Ctrl+Shift+P or Alt+/
      if ((modKey(e) && e.shiftKey && e.key.toLowerCase() === 'p') || (e.altKey && !e.ctrlKey && e.key === '/')) {
        e.preventDefault();
        e.stopPropagation();
        openPalette();
        return;
      }
      if (!modKey(e)) return;
      const k = e.key.toLowerCase();
      if (e.altKey && !e.shiftKey && (k === 'v' || e.code === 'KeyV')) {
        e.preventDefault();
        e.stopPropagation();
        toggleVoice();
        return;
      }
      // The places in the navigation rail: Ctrl+1 Home, 2 Calendar, 3 School, 4 Work, 6 Pipelines (unless the editor uses the keys,
      // like zoom to 100% in the photo editor).
      if (!e.shiftKey && !e.altKey && ['1', '2', '3', '4', '6'].includes(k) && !ownsShortcut(e.target, k) && useTabs.getState().tabs.find((t) => t.id === useTabs.getState().activeId)?.kind !== 'image') {
        e.preventDefault();
        goPlace(k === '6' ? 'studio' : (['home', 'calendar', 'school', 'work'] as Place[])[Number(k) - 1]);
        return;
      }
      if (k === ',') {
        // Typing in a document, Ctrl+, is Subscript (as its menu says): the editor's own shortcut wins there.
        // Settings stays one click away in the Kea menu and the command palette.
        if (ownsShortcut(e.target, ',')) return;
        e.preventDefault();
        openSettings();
        return;
      }
      if (k === 'h' && e.shiftKey) {
        e.preventDefault();
        openHistory();
        return;
      }
      const { activeId, tabs, setActive } = useTabs.getState();
      const handle = editorRegistry.get(activeId);
      if (k === 's') {
        e.preventDefault();
        handle?.save(e.shiftKey);
      } else if (k === 'o') {
        e.preventDefault();
        openWithDialog();
      } else if (k === 'n' && !e.shiftKey) {
        e.preventDefault();
        newFile(setting('general.newKind') || 'doc');
      } else if (k === 'w') {
        e.preventDefault();
        requestCloseTab(activeId);
      } else if (k === 'j' && !e.shiftKey) {
        // The Encyclopedia isn't in the photo and video editors (in the photo editor Ctrl+J is Duplicate layer).
        if (['image', 'video'].includes(tabs.find((t) => t.id === activeId)?.kind || '')) return;
        e.preventDefault();
        toggleLookup();
      } else if (k === 'j' && e.shiftKey) {
        e.preventDefault();
        toggleAssistant();
      } else if (k === 'a' && e.shiftKey) {
        // Send what's highlighted (text, or a range of cells) to Claude, without the mouse.
        const f = handle?.ai?.focusSelection?.();
        if (!f) return;
        e.preventDefault();
        e.stopPropagation();
        askAboutSelection(activeId, f);
      } else if (k === '\\') {
        e.preventDefault();
        const st = useTabs.getState();
        if (st.split) st.closeSplit();
        else st.openSplit();
      } else if (k === 'p') {
        e.preventDefault();
        handle?.print?.();
      } else if (k === 'tab') {
        e.preventDefault();
        const i = tabs.findIndex((t) => t.id === activeId);
        const next = (i + (e.shiftKey ? -1 : 1) + tabs.length) % tabs.length;
        setActive(tabs[next].id);
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);

  // Mouse wheel scrolls toolbars sideways when they're wider than the window.
  useEffect(() => {
    const onWheel = (e: WheelEvent) => {
      const bar = (e.target as HTMLElement)?.closest?.('.toolbar') as HTMLElement | null;
      if (!bar || bar.scrollWidth <= bar.clientWidth || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
      bar.scrollLeft += e.deltaY;
    };
    window.addEventListener('wheel', onWheel, { passive: true });
    return () => window.removeEventListener('wheel', onWheel);
  }, []);

  // Drop files anywhere to open them.
  useEffect(() => {
    let depth = 0;
    const hasFiles = (e: DragEvent) => e.dataTransfer?.types.includes('Files');
    const enter = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      depth++;
      setDragging(true);
    };
    const leave = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      depth = Math.max(0, depth - 1);
      if (depth === 0) setDragging(false);
    };
    const over = (e: DragEvent) => {
      if (hasFiles(e)) e.preventDefault();
    };
    const drop = async (e: DragEvent) => {
      if (!hasFiles(e)) return;
      // Editors that accept file drops (e.g. images into a PDF) stop propagation themselves.
      e.preventDefault();
      depth = 0;
      setDragging(false);
      if ((e as any).keaTaken) return; // dropped on the Claude panel: given to Claude, not opened
      const files = Array.from(e.dataTransfer!.files);
      for (const f of files) {
        const p = api.getPathForFile(f);
        if (p) await openPaths([p]);
        else await openEntry({ path: '', name: f.name, data: new Uint8Array(await f.arrayBuffer()) });
      }
    };
    window.addEventListener('dragenter', enter);
    window.addEventListener('dragleave', leave);
    window.addEventListener('dragover', over);
    window.addEventListener('drop', drop);
    return () => {
      window.removeEventListener('dragenter', enter);
      window.removeEventListener('dragleave', leave);
      window.removeEventListener('dragover', over);
      window.removeEventListener('drop', drop);
    };
  }, []);

  return (
    <div className="app">
      <Backdrop />
      <TitleBar />
      <div className="workspace-row">
      <NavRail />
      <div className={`workspace ${split ? 'is-split' : ''}`} ref={workspaceRef}>
        {tabs.map((t) => (
          <div
            key={`${t.id}:${t.version}`}
            className={`pane ${split && t.id === activeId ? 'focused' : ''}`}
            data-tab={t.id}
            hidden={t.id !== activeId && !(split && (t.id === split.left || t.id === split.right))}
            style={paneStyle(t.id)}
            onPointerDownCapture={() => split && t.id !== activeId && useTabs.getState().setActive(t.id)}
          >
            <PaneBody t={t} active={t.id === activeId} visible={t.id === activeId || !!(split && (t.id === split.left || t.id === split.right))} setupDone={setupDone} />
          </div>
        ))}
        {split && (
          <div className="split-divider" style={{ left: `calc(${split.ratio * 100}% - 3px)` }} onPointerDown={startDivider} onDoubleClick={() => useTabs.getState().setSplitRatio(0.5)} title="Drag to resize · double-click to even out">
            <button className="split-close" title="Close split view (Ctrl+\)" onPointerDown={(e) => e.stopPropagation()} onClick={() => useTabs.getState().closeSplit()}>
              <X size={12} />
            </button>
          </div>
        )}
      </div>
      <LookupPanel />
      <AssistantPanel />
      </div>
      {dragging && (
        <div className="drop-overlay">
          <div>Drop to open</div>
        </div>
      )}
      <UpdateDialog />
      <TourOverlay />
      <SettingsDialog />
      <ContextFolderDialog />
      <CommandPalette />
      <VoiceTypingPanel />
      <VersionHistoryDialog />
      <ControlChip />
      <TermsGate />
      <MovedNotice />
      <ProfileWelcome />
      <AccountWatch />
      {sessionsOn && (
        <Suspense fallback={null}>
          <SessionPrompts />
        </Suspense>
      )}
      <Overlays />
    </div>
  );
}
