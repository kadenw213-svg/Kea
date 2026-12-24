import { create } from 'zustand';
import { useTabs } from '../../../src/core/packs/api/store';
import type { ScholarItem } from '../../../src/core/packs/api/app';

/** What the Scholar tab shows. */
// 'school': School's own start (the class looked at last, or the first; resolved by ScholarScreen). The Calendar and
// Alerts are not views of this tab: they are the core's places, tabs of their own, where School draws its calendar
// and its inbox (ScholarScreen's `place`; owner, 2026-12-24: "the calendar and school stuff shouldnt be considered
// the same tab"). What is open here, a test or a lesson, stays here until School is picked.
export type ScholarView = { name: 'school' } | { name: 'messages'; id?: string; reply?: boolean } | { name: 'class'; courseId: string; tab?: 'weeks' | 'textbook' } | { name: 'add' } | { name: 'scans' } | { name: 'resources' } | { name: 'hub'; classId?: string; set?: string };

interface ScholarStore {
  view: ScholarView;
  /** Bumped when classes change (after a scan or a checkmark), so views reload. */
  version: number;
  /** Bumped when Inbox items are read or deleted, so the unread count beside Inbox follows. */
  inboxTick: number;
  /** The practice exam or flashcard deck being taken, if any. */
  study: string | null;
  /** An item Home asked to open (its panel on the calendar), taken once by ScholarScreen. */
  focusItem?: ScholarItem | null;
  set(p: Partial<ScholarStore>): void;
}

export const useScholar = create<ScholarStore>((set) => ({
  view: { name: 'school' },
  version: 0,
  inboxTick: 0,
  study: null,
  set: (p) => set(p)
}));

// A burst of changes (a scan saving one thing after another) reloads the screens once, not once per change: every
// reload re-reads the classes, the calendar and the study sets.
let reloadTimer: ReturnType<typeof setTimeout> | null = null;
export const reloadScholar = () => {
  if (reloadTimer) return;
  reloadTimer = setTimeout(() => {
    reloadTimer = null;
    useScholar.getState().set({ version: useScholar.getState().version + 1 });
  }, 400);
};

/** Inbox items were read or deleted: count the unread ones again (only the count, not every screen). */
export const bumpInbox = () => useScholar.getState().set({ inboxTick: useScholar.getState().inboxTick + 1 });

/** School's tab (one per window), brought forward. */
function showSchool() {
  const tabs = useTabs.getState();
  const existing = tabs.tabs.find((t) => t.kind === 'scholar');
  if (existing) {
    if (tabs.activeId !== existing.id) tabs.setActive(existing.id);
  } else tabs.addTab({ kind: 'scholar', name: 'School', path: null, data: null });
}
/** Open the Scholar tab at a view. */
export function openScholar(view: ScholarView = { name: 'school' }) {
  useScholar.getState().set({ view });
  showSchool();
}
// A view asked for, or studying started, from outside School's tab (a class picked on the Calendar, a message opened
// from Alerts, a notification clicked): School's tab shows it.
let settling = false;
useScholar.subscribe((s, prev) => {
  if (settling) return;
  if (s.view !== prev.view || (s.study && s.study !== prev.study)) showSchool();
});
/**
 * School's own start ('school') resolved into the class looked at last: the tab settling, wherever the person is, so
 * it doesn't come forward for it.
 */
export function settleSchool(view: ScholarView) {
  settling = true;
  try {
    useScholar.setState({ view });
  } finally {
    settling = false;
  }
}

// (The screenshot harness, KEA_EVAL, opens School views and study through this: like window.__kea in store.ts.)
(window as any).__keaScholar = { useScholar, openScholar };
