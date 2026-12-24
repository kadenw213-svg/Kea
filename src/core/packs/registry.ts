// Packs in the window (docs/contracts/stage4.md, section 4). The main process's loader says which packs are loaded
// (window.api.packs); for each one this loads its window entry (packs/<id>/ui/index.tsx, found by listing the packs
// folder at build time, so nothing here names a pack) and offers what it adds: screens, places, home cards, Settings
// sections, prompts. When a pack is turned off its entry is stopped and everything it added goes at once.
import { useMemo, useSyncExternalStore } from 'react';
import { create } from 'zustand';
import type { ComponentType } from 'react';
import { api } from '../../lib/api';
import { useTabs } from '../../store';
import { addSection, removeSection } from '../settings/registry';
import { when, type Facts } from './when';
import type { Live, PackDef, PackInfo, PackManifest } from './types';

// Every pack's window entry, each loaded only when its pack is. (A build with no packs folder finds none. Outside
// Vite, in the tests' own bundles, there is no glob and no packs.)
let entries: Record<string, () => Promise<{ default: PackDef }>> = {};
try {
  entries = import.meta.glob('../../../packs/*/ui/index.{ts,tsx}') as typeof entries;
} catch {}
const entryOf = (id: string) => Object.entries(entries).find(([p]) => new RegExp(`/packs/${id}/ui/index\\.tsx?$`).test(p))?.[1] || null;

interface PackState {
  /** Every pack in this copy of Kea, as the loader lists them. */
  list: PackInfo[];
  /** The window entries of the loaded packs. */
  defs: Record<string, PackDef>;
  ready: boolean;
}
export const usePackStore = create<PackState>(() => ({ list: [], defs: {}, ready: false }));
const stops = new Map<string, () => void>();

function begin(def: PackDef) {
  for (const s of def.settings || []) {
    try {
      addSection(s, { after: s.after });
    } catch (e) {
      console.error('packs', def.id, e);
    }
  }
  try {
    const stop = def.start?.();
    if (typeof stop === 'function') stops.set(def.id, stop);
  } catch (e) {
    console.error('packs', def.id, 'start', e);
  }
}

function end(def: PackDef, m: PackManifest | null) {
  try {
    stops.get(def.id)?.();
  } catch (e) {
    console.error('packs', def.id, 'stop', e);
  }
  stops.delete(def.id);
  for (const s of def.settings || []) removeSection(s.id);
  // Its screens' tabs close; files stay open (an editor a pack added shows them again when it is back on).
  const kinds = new Set((m?.screens || []).map((s) => s.id));
  const tabs = useTabs.getState();
  for (const t of tabs.tabs) if (kinds.has(t.kind)) tabs.closeTab(t.id);
}

let applying: Promise<void> = Promise.resolve();
/** Follow the loader's list: load the entries of packs that came on, stop the ones that went off. */
function apply(list: PackInfo[]): Promise<void> {
  applying = applying.then(async () => {
    const before = usePackStore.getState();
    const defs = { ...before.defs };
    for (const p of list) {
      if (!p.loaded || defs[p.id]) continue;
      let def: PackDef = { id: p.id };
      const load = entryOf(p.id);
      if (load) {
        try {
          def = { ...(await load()).default, id: p.id };
        } catch (e) {
          console.error('packs', p.id, 'window entry', e);
        }
      }
      defs[p.id] = def;
      begin(def);
    }
    for (const id of Object.keys(defs)) {
      if (list.some((p) => p.id === id && p.loaded)) continue;
      end(defs[id], before.list.find((p) => p.id === id)?.manifest || null);
      delete defs[id];
    }
    usePackStore.setState({ list, defs, ready: true });
  });
  return applying;
}

/** main.tsx, after the settings load and before the first render. */
export async function loadPacks(): Promise<void> {
  let list: PackInfo[] = [];
  try {
    const r = await api.packs?.op('list');
    if (r?.ok) list = r.value as PackInfo[];
  } catch {}
  await apply(list);
  api.packs?.onChanged?.((l) => void apply(l));
}

// ---------- Which packs ----------
export const packList = () => usePackStore.getState().list;
export const usePacks = () => usePackStore((s) => s.list);
/** Loaded in this window. */
export const packOn = (id: string) => !!usePackStore.getState().defs[id];
export const usePackOn = (id: string) => usePackStore((s) => !!s.defs[id]);
const manifestOf = (s: PackState, id: string) => s.list.find((p) => p.id === id)?.manifest || null;
/** A pack is in this copy of Kea (on or off). */
export const packHere = (id: string) => usePackStore.getState().list.some((p) => p.id === id && p.canRun);
export const usePackHere = (id: string) => usePackStore((s) => s.list.some((p) => p.id === id && p.canRun));

/** The switch. The window follows when the loader says what changed. */
export async function setPackOn(id: string, on: boolean): Promise<void> {
  const r = await api.packs.op('set', { id, on });
  if (!r.ok) throw new Error(r.error);
}

/** Resolves once a pack's window entry is loaded here (true), or after `ms` without it (false). */
export function whenPackOn(id: string, ms = 8000): Promise<boolean> {
  if (packOn(id)) return Promise.resolve(true);
  return new Promise((resolve) => {
    const done = (v: boolean) => (clearTimeout(t), off(), resolve(v));
    const off = usePackStore.subscribe((s) => s.defs[id] && done(true));
    const t = setTimeout(() => done(false), ms);
  });
}

// ---------- Screens and editors ----------
function partOf<K extends 'screens' | 'editors'>(s: PackState, part: K, kind: string): ComponentType<any> | null {
  for (const d of Object.values(s.defs)) {
    const c = d[part]?.[kind];
    if (c) return c;
  }
  return null;
}
/** The component for a tab kind that is a loaded pack's screen, or null. */
export const usePackScreen = (kind: string) => usePackStore((s) => partOf(s, 'screens', kind));
/** Whether a loaded pack draws this tab kind now. */
export const packScreenOn = (kind: string) => !!partOf(usePackStore.getState(), 'screens', kind);
export const usePackEditor = (kind: string) => usePackStore((s) => partOf(s, 'editors', kind));
/** Whether a loaded pack has the editor for this kind of file now (so "New pipeline" is offered only then). */
export const packEditorOn = (kind: string) => !!partOf(usePackStore.getState(), 'editors', kind);
/** What the message box under a pack's screen does (PackDef.asks), or null: an ordinary chat. */
export const usePackAsk = (kind: string) => usePackStore((s) => Object.values(s.defs).find((d) => d.asks?.[kind])?.asks?.[kind] || null);
/** Whether a tab kind is a pack's screen (a place, not a file), for any pack in this copy of Kea. */
export const isPackScreen = (kind: string) => usePackStore.getState().list.some((p) => p.manifest?.screens.some((x) => x.id === kind));
const ownerOfScreen = (s: PackState, kind: string | undefined) => (kind ? Object.values(s.defs).find((d) => d.screens?.[kind]) || null : null);

// ---------- Live values ----------
const NEVER = () => () => {};
/** Follow a pack's live value; `fallback` while there is none. */
export function useLive<T>(live: Live<T> | undefined | null, fallback: T): T {
  return useSyncExternalStore(live ? live.subscribe : NEVER, live ? live.get : () => fallback);
}

// ---------- Places ----------
export interface PackPlace {
  pack: string;
  id: string;
  label: string;
  icon: string;
  title: string;
  key: string;
  in: 'workspace' | 'rail' | 'rail-end';
  open: (args?: any) => void;
  badge?: Live<number>;
}
function placesOf(s: PackState): PackPlace[] {
  const out: PackPlace[] = [];
  for (const p of s.list) {
    const def = s.defs[p.id];
    if (!def || !p.manifest) continue;
    for (const pl of p.manifest.places) {
      const mine = def.places?.[pl.id];
      if (mine) out.push({ pack: p.id, ...pl, open: mine.open, badge: mine.badge });
    }
  }
  return out;
}
/** The loaded packs' places, in pack and manifest order; `where` narrows them. */
export function usePackPlaces(where?: PackPlace['in']): PackPlace[] {
  const list = usePackStore((s) => s.list);
  const defs = usePackStore((s) => s.defs);
  return useMemo(() => placesOf({ list, defs, ready: true }).filter((p) => !where || p.in === where), [list, defs, where]);
}
export const packPlaces = () => placesOf(usePackStore.getState());
/** Open a pack's place; false when no loaded pack has it. */
export function goPackPlace(id: string): boolean {
  const p = packPlaces().find((x) => x.id === id);
  if (!p) return false;
  p.open();
  return true;
}
/** Open something a loaded pack opens by name (PackDef.opens); false when no loaded pack does. */
export function packOpen(name: string, args?: any): boolean {
  for (const d of Object.values(usePackStore.getState().defs)) {
    const open = d.opens?.[name];
    if (open) return open(args), true;
  }
  return false;
}
/** The rows the loaded packs add to the bar for what is typed (PackDef.finds). A pack that throws adds none. */
export type PackFind = ReturnType<NonNullable<PackDef['finds']>>[number];
export function packFinds(q: string): PackFind[] {
  const out: PackFind[] = [];
  for (const d of Object.values(usePackStore.getState().defs)) {
    try {
      out.push(...(d.finds?.(q) || []));
    } catch (e) {
      console.error('packs', d.id, 'finds', e);
    }
  }
  return out;
}
/** What the loaded packs add to the count on one of the core's places (PackDef.badges), summed. */
export function usePackBadge(place: string): number {
  const defs = usePackStore((s) => s.defs);
  const lives = useMemo(() => Object.values(defs).flatMap((d) => (d.badges?.[place] ? [d.badges[place]] : [])), [defs, place]);
  const subscribe = useMemo(() => (changed: () => void) => {
    const offs = lives.map((l) => l.subscribe(changed));
    return () => offs.forEach((off) => off());
  }, [lives]);
  return useSyncExternalStore(subscribe, () => lives.reduce((n, l) => n + (Number(l.get()) || 0), 0));
}
/** The pack place showing in a tab of this kind (null: the tab isn't a pack's screen, or shows none of its places). */
export function usePackPlace(kind: string | undefined): string | null {
  const def = usePackStore((s) => ownerOfScreen(s, kind));
  return useLive(def?.place, null);
}
/** Whether the workspace bar shows above a pack's screen now. */
export function usePackFramed(kind: string | undefined): boolean {
  const def = usePackStore((s) => ownerOfScreen(s, kind));
  return useLive(def?.framed, false);
}

// ---------- Workspaces ----------
/** A pack's premade workspace (its manifest's), while the pack is loaded. */
export const packWorkspace = (id: string) => (packOn(id) ? manifestOf(usePackStore.getState(), id)?.workspace || null : null);
export interface PackWorkspace {
  pack: string;
  name: string;
  icon: string;
  title: string;
  tabs: string[];
  plain: boolean;
}
/** The loaded packs' premade workspaces. */
export function usePackWorkspaces(): PackWorkspace[] {
  const list = usePackStore((s) => s.list);
  const defs = usePackStore((s) => s.defs);
  return useMemo(() => list.filter((p) => defs[p.id] && p.manifest?.workspace).map((p) => ({ pack: p.id, ...p.manifest!.workspace! })), [list, defs]);
}

// ---------- Home cards ----------
/** The packs' cards for one slot of the chat home. `only`: one pack's (its own workspace); '' none; left out: every pack's (Home). */
export function usePackHomeCards(slot: string, only?: string): { key: string; Card: ComponentType<any> }[] {
  const list = usePackStore((s) => s.list);
  const defs = usePackStore((s) => s.defs);
  return useMemo(() => {
    const out: { key: string; Card: ComponentType<any> }[] = [];
    for (const p of list) for (const c of p.manifest?.homeCards || []) if (c.slot === slot && (only === undefined || only === p.id) && defs[p.id]?.homeCards?.[c.id]) out.push({ key: `${p.id}:${c.id}`, Card: defs[p.id].homeCards![c.id] });
    return out;
  }, [list, defs, slot, only]);
}

// ---------- Slots ----------
/** The loaded packs' pieces for one of the core's slots. */
export function usePackParts(slot: string): { key: string; Part: ComponentType<any> }[] {
  const defs = usePackStore((s) => s.defs);
  return useMemo(() => Object.values(defs).flatMap((d) => (d.parts?.[slot] ? [{ key: d.id, Part: d.parts[slot] }] : [])), [defs, slot]);
}

// ---------- Prompts ----------
/** What the loaded packs know for prompt conditions ("classes": the person has classes). */
export async function packFacts(): Promise<Facts> {
  const out: Facts = {};
  for (const d of Object.values(usePackStore.getState().defs)) {
    try {
      Object.assign(out, await d.facts?.());
    } catch {}
  }
  return out;
}
/** The loaded packs' prompts whose condition holds, in pack and manifest order. */
export function packPrompts(facts: Facts): string[] {
  const s = usePackStore.getState();
  const out: string[] = [];
  for (const p of s.list) {
    const def = s.defs[p.id];
    if (!def) continue;
    for (const pr of p.manifest?.prompts || []) {
      const text = def.prompts?.[pr.id];
      if (text && when(pr.when, facts)) out.push(text);
    }
  }
  return out;
}
