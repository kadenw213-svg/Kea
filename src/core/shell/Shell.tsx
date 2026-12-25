// The shell (docs/contracts/stage5.md): the left side, a quiet header, and the stage. The stage shows what is open:
// a chat's page; a file's editor with that file's chat as a column on its left; a pack's screen or one of the core's
// places with the same message box under it. One slot beside it holds the project's Context. Every open thing is
// still a tab in the store (src/store.ts); there is no tab strip: chats and open files are listed on the left.
//
// Widths: 1100px and up, everything side by side. Under 1100 the left side folds to its strip and a file's chat
// takes the stage in turns with the file ("Back to the file"). Under 800 the Context panel takes the whole stage.
import { lazy, memo, Suspense, useEffect, useRef, useState } from 'react';
import { ArrowLeft, History, MoreHorizontal, PanelRight, Pencil, Printer, Save, X, FileDown } from 'lucide-react';
import { useTabs, editorRegistry, type Tab } from '../../store';
import { MenuButton } from '../../components/Popover';
import { openHistory } from '../../components/settings/VersionHistory';
import { requestCloseTab } from '../../lib/closing';
import { renameTab } from '../../lib/renameFile';
import { isMac } from '../../lib/util';
import { activeSpaceName } from '../../lib/spaces';
import { ask } from '../../lib/assistant';
import { openSettings } from '../settings';
import { PackScreen, PackSlot } from '../packs/PackSlot';
import { isPackScreen, usePackAsk, usePackEditor, usePacks } from '../packs/registry';
import { Chat } from '../chat/Chat';
import { ChatPage } from '../chat/ChatPage';
import { ClaudeWorking } from '../chat/Working';
import { NOT_A_FILE, ROOM_FOR_BOTH, setAssistantOpen, useAssistant, useAssistantOpen } from '../chat/store';
import { newChatTab, projectName, projectOf, whenReady } from '../chat/keep';
import { ContextPanel } from '../vault/ContextPanel';
import { NotesPage } from '../vault/NotesPage';
import { VoiceButton } from '../voice/VoiceButton';
import { AboutMe } from '../vault/AboutMe';
import { FilesPlace } from './FilesPlace';
import { CalendarPlace } from './CalendarPlace';
import { AlertsPlace } from './AlertsPlace';
import { LeftSide } from './LeftSide';
import { MessageBox } from './MessageBox';
import { toggleContext, useShell } from './shellStore';
import './shell.css';

const PdfEditor = lazy(() => import('../../editors/pdf/PdfEditor'));
const DocEditor = lazy(() => import('../../editors/doc/DocEditor'));
const SheetEditor = lazy(() => import('../../editors/sheet/SheetEditor'));
const CodeEditor = lazy(() => import('../../editors/code/CodeEditor'));
const SlidesEditor = lazy(() => import('../../editors/slides/SlidesEditor'));
const PhotoEditor = lazy(() => import('../../editors/photo/PhotoEditor'));
const VideoEditor = lazy(() => import('../../editors/video/VideoEditor'));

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
    default:
      return <PackEditor tab={tab} active={active} />;
  }
}
/** A file whose editor a pack adds (a pipeline). With that pack off, one line says where to turn it on. */
function PackEditor({ tab, active }: { tab: Tab; active: boolean }) {
  const Editor = usePackEditor(tab.kind);
  const owner = usePacks().find((p) => p.manifest?.editors.some((e) => e.id === tab.kind));
  if (Editor) return <Editor tab={tab} active={active} />;
  if (!owner || owner.loaded) return null;
  return (
    <div className="center-fill">
      <p className="muted">
        {owner.name} is turned off, so this file can’t be opened here.{' '}
        <button className="link-btn" onClick={() => openSettings('packs')}>
          Turn it on in Settings → Packs
        </button>
      </p>
    </div>
  );
}
const Spinner = (
  <div className="center-fill">
    <div className="spinner" />
  </div>
);

/** The window's width, as the shell reads it. */
function useWidth() {
  const [w, setW] = useState(() => window.innerWidth);
  useEffect(() => {
    const on = () => setW(window.innerWidth);
    window.addEventListener('resize', on);
    return () => window.removeEventListener('resize', on);
  }, []);
  return w;
}

/** A place or a pack's screen, with the message box under it: what is typed starts a chat in the picked workspace. */
function Page({ children, kind = '' }: { children: React.ReactNode; kind?: string }) {
  const own = usePackAsk(kind);
  const start = (text: string) => {
    if (own?.send) return own.send(text);
    const id = newChatTab(activeSpaceName());
    whenReady(id, () => void ask(id, text));
  };
  return (
    <div className="page">
      <div className="page-body">{children}</div>
      <MessageBox onSend={start} placeholder={own?.placeholder} />
    </div>
  );
}

/** A file: its chat as a column on the left (while it is open) and its editor. Narrow: one of them at a time. */
function FilePane({ t, active, narrow }: { t: Tab; active: boolean; narrow: boolean }) {
  const open = useAssistant((s) => s.openTabs[t.id] ?? !narrow);
  return (
    <div className={`file-pane ${open ? 'with-chat' : ''} ${narrow ? 'narrow' : ''}`}>
      {open && (
        <div className="file-chat">
          {narrow && (
            <button className="back-btn" onClick={() => setAssistantOpen(false, t.id)} data-testid="back-to-file">
              <ArrowLeft size={15} /> Back to {t.name}
            </button>
          )}
          <Chat tabId={t.id} variant="side" />
        </div>
      )}
      <div className="file-editor">
        <Suspense fallback={Spinner}>
          <EditorFor tab={t} active={active} />
        </Suspense>
      </div>
    </div>
  );
}

/** One tab's contents. Memoized: switching tabs re-renders only the panes whose `active` changed. */
const PaneBody = memo(function PaneBody({ t, active, narrow }: { t: Tab; active: boolean; narrow: boolean }) {
  const body =
    t.kind === 'chat' ? (
      <ChatPage tab={t} />
    ) : t.kind === 'files' ? (
      <Page>
        <FilesPlace visible={active} />
      </Page>
    ) : t.kind === 'calendar' ? (
      <Page>
        <CalendarPlace />
      </Page>
    ) : t.kind === 'alerts' ? (
      <Page>
        <AlertsPlace />
      </Page>
    ) : t.kind === 'notes' ? (
      <NotesPage tab={t} />
    ) : t.kind === 'about-me' ? (
      <AboutMe />
    ) : isPackScreen(t.kind) ? (
      <Page kind={t.kind}>
        <PackScreen tabId={t.id} kind={t.kind} />
      </Page>
    ) : (
      <FilePane t={t} active={active} narrow={narrow} />
    );
  return (
    <>
      {!NOT_A_FILE.has(t.kind) && <ClaudeWorking tabId={t.id} />}
      {body}
    </>
  );
});

/** The open file's own commands: what the Kea menu used to hold for it. */
function FileMenu({ tab }: { tab: Tab }) {
  const handle = editorRegistry.get(tab.id);
  return (
    <MenuButton
      align="right"
      title="This file"
      button={() => (
        <button className="head-btn" aria-label="This file" data-testid="file-menu">
          <MoreHorizontal size={17} />
        </button>
      )}
    >
      {(close) => (
        <div role="menu">
          <button className="menu-item" onClick={() => (close(), void handle?.save(false))}>
            <Save size={16} /> Save <span className="kbd">Ctrl+S</span>
          </button>
          <button className="menu-item" onClick={() => (close(), void handle?.save(true))}>
            <Save size={16} /> Save as… <span className="kbd">Ctrl+Shift+S</span>
          </button>
          <button className="menu-item" onClick={() => (close(), void renameTab(tab.id))} data-testid="menu-rename">
            <Pencil size={16} /> Rename…
          </button>
          {handle?.print && (
            <button className="menu-item" onClick={() => (close(), handle.print!())}>
              <Printer size={16} /> Print… <span className="kbd">Ctrl+P</span>
            </button>
          )}
          {handle?.exportPdf && (
            <button className="menu-item" onClick={() => (close(), handle.exportPdf!())}>
              <FileDown size={16} /> Export as PDF…
            </button>
          )}
          <button className="menu-item" onClick={() => (close(), openHistory())}>
            <History size={16} /> Version history <span className="kbd">Ctrl+Shift+H</span>
          </button>
          <div className="menu-sep" />
          <button className="menu-item" onClick={() => (close(), void requestCloseTab(tab.id))}>
            <X size={16} /> Close <span className="kbd">Ctrl+W</span>
          </button>
        </div>
      )}
    </MenuButton>
  );
}

/**
 * The header: the window's drag bar. What is open is named on the left side (lit there), so its name is here only
 * while the side is folded. On the right: voice, the project's Context, and a file's own menu.
 */
function Header({ tab, folded }: { tab: Tab | undefined; folded: boolean }) {
  const beside = useShell((s) => s.beside);
  const chatProject = useAssistant((s) => (tab ? s.chats[tab.id]?.project : undefined));
  const isFile = !!tab && !NOT_A_FILE.has(tab.kind);
  const isChat = tab?.kind === 'chat';
  const chatOpen = useAssistantOpen();
  void chatProject;
  return (
    <header className={`head ${isMac() ? 'mac' : ''}`} data-testid="header">
      {/* (A place and a pack's screen have their own title on the page: naming them here would say it twice.) */}
      {folded && tab && (isChat || isFile) && (
        <div className="head-crumb">
          <span>{projectName(projectOf(tab.id))}</span>
          <span className="head-sep">/</span>
          <b>{tab.name}</b>
        </div>
      )}
      <span className="head-fill" />
      {/* (Voice, on every screen: docs/contracts/stage19.md.) */}
      <VoiceButton />
      {isFile && !chatOpen && (
        <button className="head-chip" onClick={() => setAssistantOpen(true, tab!.id)} title="Chat about this file (Ctrl+Shift+J)" data-testid="open-chat">
          Chat
        </button>
      )}
      {(isChat || isFile) && (
        <button className={`head-btn ${beside === 'context' ? 'on' : ''}`} title="Context: what this project knows and what is attached to it" aria-label="Context" aria-pressed={beside === 'context'} onClick={toggleContext} data-testid="toggle-context">
          <PanelRight size={17} />
        </button>
      )}
      {isFile && <FileMenu tab={tab!} />}
      {!isMac() && <span className="head-win" />}
    </header>
  );
}

/** Below this width a file, its chat and the Context panel don't fit side by side: Context shows in the chat's place. */
const ROOM_FOR_THREE = 1560;

export function Shell() {
  const tabs = useTabs((s) => s.tabs);
  const activeId = useTabs((s) => s.activeId);
  const split = useTabs((s) => s.split);
  const userFolded = useShell((s) => s.folded);
  const beside = useShell((s) => s.beside);
  const width = useWidth();
  const narrow = width < ROOM_FOR_BOTH;
  const tiny = width < 800;
  const folded = userFolded || narrow;
  const active = tabs.find((t) => t.id === activeId);
  const stageRef = useRef<HTMLDivElement>(null);
  // A chat showing the file it is working on: the chat as the column, the file beside it (lib/fileTools.ts openSplit).
  const kindOf = (id: string) => tabs.find((t) => t.id === id)?.kind;
  const pair = split && [split.left, split.right].some((id) => kindOf(id) === 'chat') && [split.left, split.right].some((id) => kindOf(id) !== 'chat') ? split : null;
  const pairChat = pair ? (kindOf(pair.left) === 'chat' ? pair.left : pair.right) : '';
  const shown = (id: string) => id === activeId || (!!pair && (id === pair.left || id === pair.right));
  const contextFor = active && (active.kind === 'chat' || !NOT_A_FILE.has(active.kind)) ? (pair ? pairChat : active.id) : '';
  const showContext = beside === 'context' && !!contextFor;
  return (
    <div className={`shell ${folded ? 'side-folded' : ''} ${narrow ? 'narrow' : ''} ${tiny ? 'tiny' : ''} ${showContext && width < ROOM_FOR_THREE ? 'crowded' : ''}`}>
      <LeftSide folded={folded} />
      <div className="main">
        <Header tab={active} folded={folded} />
        <div className={`stage ${showContext ? 'has-beside' : ''}`}>
          <div className={`stage-main workspace ${pair ? 'is-pair' : ''}`} ref={stageRef}>
            {tabs.map((t) => (
              <div
                key={`${t.id}:${t.version}`}
                className={`pane ${pair && t.id === pairChat ? 'pair-chat' : pair && shown(t.id) ? 'pair-file' : ''}`}
                data-tab={t.id}
                data-kind={t.kind}
                hidden={!shown(t.id)}
                onPointerDownCapture={() => pair && t.id !== activeId && shown(t.id) && useTabs.getState().setActive(t.id)}
              >
                <PaneBody t={t} active={t.id === activeId} narrow={narrow || (!!pair && t.id !== pairChat)} />
              </div>
            ))}
          </div>
          {showContext && <ContextPanel chat={contextFor} onClose={toggleContext} back={tiny} />}
        </div>
      </div>
      {/* (Dialogs a pack opens from anywhere: Personal's event form.) */}
      <PackSlot name="app.dialogs" />
    </div>
  );
}
