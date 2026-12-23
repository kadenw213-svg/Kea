// The app and its window: zoom, the caption buttons, settings, what was opened from outside, closing.
export interface HomeSettings {
  view?: 'grid' | 'list';
  sort?: 'recent' | 'modified' | 'name';
  tone?: 'dark' | 'light';
  folders?: string[];
  source?: string;
}

/** This module’s part of window.api. */
export interface AppPart {
  setZoom(factor: number): void;
  /** The window's caption buttons (Windows): the theme's background and text colours. */
  setTitleOverlay?(color: string, symbolColor: string): void;
  settings: {
    get(): Promise<Record<string, any>>;
    set(patch: Record<string, any>): Promise<Record<string, any>>;
    onChange(cb: (all: Record<string, any>) => void): () => void;
  };
  platform: string;
  /** Paste the clipboard into whatever has focus, exactly as Ctrl+V does. */
  paste(): Promise<boolean>;
  openDataFolder(): Promise<string>;
  sysinfo(): Promise<{ version: string; os: string; cpu: string; ramGb: number; electron: string; logTail: string }>;
  homeSettings(): Promise<HomeSettings>;
  setHomeSettings(patch: HomeSettings): Promise<HomeSettings>;
  getPendingOpen(): Promise<string[]>;
  onOpenPaths(cb: (paths: string[]) => void): () => void;
  onBeforeClose(cb: () => void): () => void;
  confirmClose(): void;
  /** kea://open links (Google Calendar's "Open in Kea", Kea 0.194). */
  openLinks?: { pending(): Promise<string | null>; onLink(cb: (link: string) => void): () => void };
}
