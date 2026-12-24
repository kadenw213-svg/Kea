// What a pack is to the window (docs/contracts/stage4.md, sections 2 and 4).
import type { ComponentType, ReactNode } from 'react';
import type { Section } from '../settings/types';

/** pack.json, as the main process's loader made it whole (electron/core/packs/manifest.cjs). */
export interface PackManifest {
  id: string;
  name: string;
  version: string;
  needsCore: string;
  about: string;
  /** Its name where the person chooses what they use Kea for ('' = its name). */
  label: string;
  defaultOn: boolean;
  main: string;
  ui: string;
  workspace: { name: string; icon: string; title: string; tabs: string[]; plain: boolean } | null;
  screens: { id: string }[];
  editors: { id: string }[];
  places: { id: string; label: string; in: 'workspace' | 'rail' | 'rail-end'; icon: string; title: string; key: string }[];
  homeCards: { id: string; slot: string }[];
  tools: string[];
  prompts: { id: string; file: string; when: string }[];
  settings: { sections: string[]; keys: string[] };
  jobs: { id: string; about: string }[];
  connectors: { id: string; kind: string; label: string; optional: boolean }[];
  contextKinds: { id: string; label: string }[];
  dates: boolean;
  modes: string[];
  data: { machine: boolean };
}

/** One pack as `packs:op list` gives it. */
export interface PackInfo {
  id: string;
  name: string;
  version: string;
  about: string;
  on: boolean;
  loaded: boolean;
  canRun: boolean;
  why: string;
  hasData: boolean;
  jobs: { id: string; every: number; about: string; last: string | null; error: string }[];
  manifest: PackManifest | null;
}

/** A value the core reads and follows (React's useSyncExternalStore): a zustand store's selector fits. */
export interface Live<T> {
  get(): T;
  subscribe(changed: () => void): () => void;
}

/** A Settings section a pack adds; `after` names the section it follows (else it goes last). */
export type PackSection = Section & { after?: string };

/** A pack's window entry: what packs/<id>/ui/index.tsx exports by default. Each part is found by its manifest id. */
export interface PackDef {
  id: string;
  /** Tab kinds it draws: the whole pane of a tab of that kind. */
  screens?: Record<string, ComponentType<any>>;
  /** Editors it adds, for file tabs of that kind (drawn with { tab, active }). */
  editors?: Record<string, ComponentType<any>>;
  /** Its places in the navigation: what opening one does, and a count to show on it. */
  places?: Record<string, { open: (args?: any) => void; badge?: Live<number> }>;
  /**
   * What it adds to the count on one of the core's own places, by that place's id ('alerts': School's unread news).
   * A pack adds to a core place (its count, a piece in one of its slots); it never stands in for it.
   */
  badges?: Record<string, Live<number>>;
  /**
   * Things it opens by name that are not places in the navigation ('event': one of the person's own events, in its
   * form). A dated item's `open.place` may name one; so may another pack, through the core's goPlace.
   */
  opens?: Record<string, (args?: any) => void>;
  /**
   * Rows it adds to the bar (Ctrl+K, while finding) for what is typed: `run` does one, after the bar has closed.
   * Answered at once, from what the pack already holds.
   */
  finds?: (q: string) => { id: string; group: string; label: string; hint?: string; icon: ReactNode; run(): void | Promise<void> }[];
  /** Which of its places its screen is showing now (null: none of them). */
  place?: Live<string | null>;
  /** Whether the workspace bar shows above its screen now. */
  framed?: Live<boolean>;
  homeCards?: Record<string, ComponentType<any>>;
  /**
   * Pieces it puts into a named slot of the core's own screens ("editor.handIn": beside a document's toolbar). The
   * core draws every loaded pack's piece for a slot with <PackSlot name=… />, handing it the slot's props.
   */
  parts?: Record<string, ComponentType<any>>;
  /**
   * What the message box under one of its screens does with what is typed, by the screen's tab kind (Pipelines: a new
   * pipeline, built from those words). A screen without one starts an ordinary chat.
   */
  asks?: Record<string, { placeholder: string; send?(text: string): void }>;
  settings?: PackSection[];
  /** The text of each manifest prompt. */
  prompts?: Record<string, string>;
  /** Facts for prompt conditions ("classes": the person has classes). */
  facts?: () => Promise<Record<string, boolean | string>> | Record<string, boolean | string>;
  /** Start listening; what it returns runs when the pack is unloaded. */
  start?: () => void | (() => void);
}
