// Home and Files (2026-12-03 redesign). Files is a place of its own in the rail, shown in the Home tab (so it needs no
// tab kind of its own): Home is "what's next and what I was working on", Files is the full file browser. Also the keys
// that find things from anywhere: Ctrl+K (the search box on Home, the command palette elsewhere), / on Home, Ctrl+5
// Files and ? on Home (the shortcuts).
import { create } from 'zustand';
import { useTabs } from '../../store';
import { openPalette, usePalette } from '../CommandPalette';

export type HomeView = 'home' | 'files';
/** `customize`: Home's board is being edited (Board.tsx). */
export const useHomeView = create<{ view: HomeView; source: string | null; keys: boolean; customize: boolean }>(() => ({ view: 'home', source: null, keys: false, customize: false }));

/** Files, optionally at one of its places ('recent', 'documents', 'ai:<folder>', 'folder:<path>'…). */
export function openFiles(source?: string) {
  useHomeView.setState({ view: 'files', ...(source ? { source } : {}) });
  useTabs.getState().setActive('home');
}
export function showHome() {
  useHomeView.setState({ view: 'home' });
  useTabs.getState().setActive('home');
}

// The search box on Home registers itself here, so the keys can put the cursor in it.
let box: HTMLInputElement | null = null;
export const registerHomeBox = (el: HTMLInputElement | null) => void (box = el);
/** Put the cursor in Home's search box (after Home has shown). */
export function focusHomeBox(select = false) {
  let n = 0;
  const go = () => {
    if (box && box.getClientRects().length) {
      box.focus();
      if (select) box.select();
    } else if (n++ < 20) requestAnimationFrame(go);
  };
  requestAnimationFrame(go);
}

const homeShowing = () => useTabs.getState().activeId === 'home' && !useTabs.getState().split && useHomeView.getState().view === 'home';
const typing = (el: Element | null) => !!el && (el.closest('input, textarea, select, [contenteditable="true"], [contenteditable=""]') !== null);

/**
 * The keys (installed once, by the navigation rail). Ctrl+K: when the focused editor doesn't use Ctrl+K itself (insert
 * a link in a document, split in the video editor), Home's box on Home, the command palette elsewhere. The editors
 * handle their own Ctrl+K first and mark the key used (preventDefault), so this looks after they've had it.
 */
export function installHomeKeys() {
  const onKey = (e: KeyboardEvent) => {
    const mod = e.ctrlKey || e.metaKey;
    const k = e.key.toLowerCase();
    if (mod && !e.shiftKey && !e.altKey && k === 'k') {
      setTimeout(() => {
        if (e.defaultPrevented || usePalette.getState().open) return;
        // (Home's box was removed in 0.178: Ctrl+K opens the command palette everywhere.)
        openPalette();
      }, 0);
      return;
    }
    if (mod && !e.shiftKey && !e.altKey && k === '5') {
      // (The photo editor uses Ctrl+number for zoom.)
      if (useTabs.getState().tabs.find((t) => t.id === useTabs.getState().activeId)?.kind === 'image') return;
      e.preventDefault();
      openFiles();
      return;
    }
    if (mod || e.altKey || !homeShowing() || typing(document.activeElement) || document.querySelector('.scrim, .popover')) return;
    if (e.key === '/') {
      e.preventDefault();
      openPalette();
    } else if (e.key === '?') {
      e.preventDefault();
      useHomeView.setState({ keys: !useHomeView.getState().keys });
    }
  };
  window.addEventListener('keydown', onKey);
  return () => window.removeEventListener('keydown', onKey);
}
