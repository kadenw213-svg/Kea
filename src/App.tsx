// The window: the shell (core/shell), the dialogs that sit over it, and the app-wide shortcuts and file drops.
import { watchNeedsSetup } from './core/chat/AiSetup';
import { useEffect, useState } from 'react';
import { Shell } from './core/shell/Shell';
import { goPlace, goWorkspace, placeForKey } from './core/shell/nav';
import { Overlays } from './components/Overlays';
import { AccountWatch, MovedNotice, ProfileWelcome, TermsGate } from './core/account/HubAccount';
import { UpdateDialog, initUpdates } from './components/Updates';
import { toggleAssistant, askAboutSelection } from './core/chat/store';
import { SettingsDialog } from './components/settings/SettingsDialog';
import { NewCloudDialog } from './components/home/NewCloudFile';
import { VersionHistoryDialog, openHistory } from './components/settings/VersionHistory';
import { openSettings, setting, useSettings } from './core/settings';
import { initAutosave, restoreOnStart } from './lib/autosave';
import { watchCloudChanges } from './lib/cloudChanges';
import { startTools } from './core/tools/families';
import { ControlChip } from './components/control/ControlChip';
import { initControlChip } from './components/control/controlStore';
import { AddBar } from './core/vault/AddBar';
import { openBar, useBar } from './core/vault/bar';
import { watchFilings } from './core/vault/filings';
import { useTabs, editorRegistry } from './store';
import { api } from './lib/api';
import { openEntry, openPaths, openWithDialog, newFile } from './lib/open';
import { requestCloseTab, requestQuit } from './lib/closing';
import { modKey } from './lib/util';
import { initVoice } from './core/voice';
import { VoiceNotice } from './core/voice/VoiceButton';

/** Keys a focused editor documents for itself (its menus list them), which then beat the app-wide shortcut. */
const EDITOR_KEYS: [selector: string, keys: string[]][] = [['.doc-editor .ProseMirror', [',']]];
function ownsShortcut(target: EventTarget | null, key: string) {
  const el = target instanceof Element ? target : null;
  return !!el && EDITOR_KEYS.some(([sel, keys]) => keys.includes(key) && !!el.closest(sel));
}

export function App() {
  const [dragging, setDragging] = useState(false);

  // Kea 0.116: a file another device changed reloads in its tab (or keeps both on save, when edited here).
  useEffect(() => watchCloudChanges(), []);
  // Voice (core/voice, docs/contracts/stage19.md): its keys are read in the main process, in every window Kea has open.
  useEffect(() => initVoice(), []);
  // Kea's included AI only sets things up: what else is asked of it gets the offer to set an AI of one's own up.
  useEffect(() => watchNeedsSetup(), []);
  useEffect(() => {
    initAutosave();
    api.getPendingOpen().then(async (p) => {
      if (p.length) await openPaths(p);
      await restoreOnStart(p.length > 0);
      // A Kea installed for one pack ("Kea for School", electron/core/app/firstRun.cjs): its workspace, so its setup,
      // is the first thing shown, once.
      const first = String(setting('firstRun.open') || '');
      if (first) {
        useSettings.getState().set({ 'firstRun.open': '' });
        if (!p.length) void goWorkspace('', first);
      }
    });
    const offOpen = api.onOpenPaths((p) => openPaths(p));
    const offClose = api.onBeforeClose(() => requestQuit());
    initUpdates();
    startTools();
    // Background jobs show as lines in the chat that started them (core/chat/jobLines.ts).
    void import('./core/chat/jobLines').then((m) => m.startJobLines());
    initControlChip();
    // What Kea saves in a project's notes while answering shows as a line in that chat (core/vault/filings.ts).
    const offFilings = watchFilings();
    // Notes older Keas kept in the window's own storage go to the vault, once (core/vault/handOver.ts).
    void import('./core/vault/handOver').then((m) => m.handOverNotes());
    return () => {
      offOpen();
      offClose();
      offFilings();
    };
  }, []);

  // Global shortcuts. Capture phase so they work inside editors too, except where the focused editor documents the
  // same keys for itself (ownsShortcut).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // The bar: Ctrl+Shift+P or Alt+/ anywhere; Ctrl+K too, unless the focused editor uses it itself (a link in a
      // document, a split in the video editor): the editors handle theirs first and mark the key used.
      if ((modKey(e) && e.shiftKey && e.key.toLowerCase() === 'p') || (e.altKey && !e.ctrlKey && e.key === '/')) {
        e.preventDefault();
        e.stopPropagation();
        openBar();
        return;
      }
      if (modKey(e) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'k') {
        setTimeout(() => {
          if (!e.defaultPrevented && !useBar.getState().open) openBar();
        }, 0);
        return;
      }
      if (!modKey(e)) return;
      const k = e.key.toLowerCase();
      // The places: Ctrl+1 a new chat, 2 Calendar, 5 Files, 6 Pipelines, and the packs' own (3 School, 4 Work), unless
      // the editor uses the keys (like zoom to 100% in the photo editor).
      if (!e.shiftKey && !e.altKey && ['1', '2', '3', '4', '5', '6'].includes(k) && !ownsShortcut(e.target, k) && useTabs.getState().tabs.find((t) => t.id === useTabs.getState().activeId)?.kind !== 'image') {
        e.preventDefault();
        goPlace(placeForKey(k) || '');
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
      <Shell />
      {dragging && (
        <div className="drop-overlay">
          <div>Drop to open</div>
        </div>
      )}
      <UpdateDialog />
      <SettingsDialog />
      <NewCloudDialog />
      <AddBar />
      <VoiceNotice />
      <VersionHistoryDialog />
      <ControlChip />
      <TermsGate />
      <MovedNotice />
      <ProfileWelcome />
      <AccountWatch />
      <Overlays />
    </div>
  );
}
