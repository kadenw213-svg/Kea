// Going places (docs/contracts/stage5.md). The chat is the home; beside it are the core's own places (Files,
// Calendar, Alerts, a project's Notes, What Kea knows about you) and the packs' screens (School, Work, Pipelines).
// Each place is one tab, opened or brought forward; a pack's place opens through the pack (core/packs/registry.ts).
// The left side, the bar (Ctrl+K), the shortcuts and the AI's own "open this" all go through goPlace.
import { create } from 'zustand';
import { useTabs, type Tab } from '../../store';
import { noteAction } from '../../lib/activity';
import { activeSpaceName, pickBuiltin, pickSpace } from '../../lib/spaces';
import { goPackPlace, packList, packOpen, packPlaces, packScreenOn, setPackOn, usePackPlace, whenPackOn } from '../packs/registry';
import { chatOf, moveChat, NOT_A_FILE, setAssistantOpen } from '../chat/store';
import { newChatTab } from '../chat/keep';

/** The core's own places, then any pack's place by its id. */
export type Place = 'home' | 'files' | 'calendar' | 'alerts' | 'notes' | 'about-me' | 'studio' | (string & {});

const CORE: Record<string, { kind: Tab['kind']; name: string }> = {
  files: { kind: 'files', name: 'Files' },
  calendar: { kind: 'calendar', name: 'Calendar' },
  alerts: { kind: 'alerts', name: 'Alerts' },
  notes: { kind: 'notes', name: 'Notes' },
  'about-me': { kind: 'about-me', name: 'What Kea knows about you' }
};
/**
 * What a core place was asked to show (the Calendar: `{ item, day }`, one dated item on its day), taken once by
 * whoever draws the place: the core's own page, or the piece a pack put in its slot.
 */
export const usePlaceAsk = create<Record<string, { args: any; n: number } | undefined>>(() => ({}));

/** Where Files opens: one of its places ('recent', 'documents', 'folder:<path>'…), taken once by the Files page. */
export const useFilesView = create<{ source: string | null }>(() => ({ source: null }));

function openTab(kind: Tab['kind'], name: string, extra: Partial<Tab> = {}) {
  const tabs = useTabs.getState();
  const have = tabs.tabs.find((t) => t.kind === kind);
  if (have) {
    if (Object.keys(extra).length) tabs.updateTab(have.id, extra);
    tabs.setActive(have.id);
  } else tabs.addTab({ kind, name, path: null, data: null, ...extra });
}

/**
 * A new chat in the picked workspace: the home page. A conversation already on it moves to a tab of its own first
 * (it stays in the list), so the page is empty again.
 */
export function showHome() {
  const tabs = useTabs.getState();
  const c = chatOf('home');
  if (c.items.length) {
    if (c.busy) return void newChatTab();
    const home = tabs.tabs.find((t) => t.id === 'home');
    const id = tabs.addTab({ kind: 'chat', name: home?.name && home.name !== 'New chat' ? home.name : 'Chat', path: null, data: null, project: c.project ?? '', background: true, ...(home?.folder ? { folder: home.folder } : {}) });
    moveChat('home', id);
    tabs.updateTab('home', { name: 'New chat', folder: undefined });
  }
  if (useTabs.getState().split) useTabs.getState().closeSplit();
  useTabs.getState().setActive('home');
}
/**
 * Where an AI of the person's own is set up: the chat, whose first card does it (core/chat/AiSetup.tsx). With a file
 * in front, the chat beside it; from a place (School, the Calendar…), which has no chat of its own, the new-chat page.
 */
export function openAiSetup() {
  const tabs = useTabs.getState();
  const t = tabs.tabs.find((x) => x.id === tabs.activeId);
  if (t && !NOT_A_FILE.has(t.kind)) setAssistantOpen(true, t.id);
  else showHome();
}
/** Files, optionally at one of its places. */
export function openFiles(source?: string) {
  if (source) useFilesView.setState({ source });
  openTab('files', 'Files');
}
/** A project's notes ('' Home; left out: the picked workspace), optionally at one note. */
export function openNotes(project = activeSpaceName(), note?: string) {
  openTab('notes', 'Notes', { project, note });
}

/**
 * Go to a place. False: no such place (its pack is off). `args`: what to show there, for the pack's place to read
 * (an approval to open in Work).
 */
export function goPlace(p: Place, args?: any): boolean {
  noteAction(`went to ${p}`);
  if (p === 'home') return showHome(), true;
  if (p === 'files') return openFiles(typeof args === 'string' ? args : undefined), true;
  if (p === 'notes') return openNotes(), true;
  if (p === 'studio') return packScreenOn('studio') ? (openTab('studio', 'Pipelines'), true) : false;
  // The core's own places are the core's, whichever packs are on. Each is a tab of its own with its own state: a
  // pack adds to one through its slots (School's month and week views on the Calendar) and never stands in for it,
  // so what is open in a pack's screen (a School test) stays there until that pack's place is picked.
  const core = CORE[p];
  if (core) {
    if (args !== undefined) usePlaceAsk.setState((s) => ({ [p]: { args, n: (s[p]?.n || 0) + 1 } }));
    openTab(core.kind, core.name);
    return true;
  }
  const place = packPlaces().find((x) => x.id === p);
  if (place) {
    // (A place inside a pack's workspace: that workspace becomes the one showing.)
    if (place.in === 'workspace') void pickBuiltin(place.pack).then(() => place.open(args));
    else place.open(args);
    return true;
  }
  // (Something a pack opens by name: one of the person's own events.)
  return packOpen(p, args);
}
/**
 * Go to a place the person asked for by name ("Open School" in Connections): when it is a pack's and that pack is
 * off, the pack is turned on first.
 */
export async function goPlaceOn(p: Place, args?: any): Promise<void> {
  if (goPlace(p, args)) return;
  const owner = packList().find((x) => x.canRun && !x.loaded && x.manifest?.places.some((pl) => pl.id === p));
  if (!owner) return;
  await setPackOn(owner.id, true).catch(() => {});
  if (await whenPackOn(owner.id)) goPlace(p, args);
}
/** The place a shortcut key (Ctrl+2…) goes to. */
export const placeForKey = (key: string): Place | null => (key === '1' ? 'home' : key === '2' ? 'calendar' : key === '5' ? 'files' : key === '6' ? 'studio' : packPlaces().find((x) => x.key === key)?.id || null);

/** Which place is showing (null: a chat or a file). */
export function usePlace(): Place | null {
  const kind = useTabs((s) => s.tabs.find((t) => t.id === s.activeId)?.kind);
  // (A pack's screen says which of its places it is showing.)
  const packPlace = usePackPlace(kind);
  if (kind && CORE[kind]) return kind;
  if (kind === 'studio') return 'studio';
  return packPlace;
}

/** Pick a workspace ('' Home) and start in it: a pack's premade one opens its own page, any other a new chat. */
export async function goWorkspace(name: string, pack?: string) {
  if (pack) {
    await pickBuiltin(pack);
    const place = packPlaces().find((x) => x.pack === pack && x.in === 'workspace');
    if (place) return void place.open();
  } else await pickSpace(name);
  showHome();
}
export { goPackPlace };
