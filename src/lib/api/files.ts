// Files on this PC: dialogs, reading and writing, recent files, folders, previews, version history, crash recovery,
// printing.
export interface FileEntry {
  path: string;
  name: string;
  data: Uint8Array;
  size?: number;
}
export interface RecentEntry {
  path: string;
  name: string;
  openedAt: number;
}
export interface FileFilter {
  name: string;
  extensions: string[];
}
export interface DirEntry {
  path: string;
  name: string;
  dir: boolean;
  size: number;
  mtime: number;
  /** Cloud file that isn't downloaded to this PC yet. */
  online?: boolean;
}
export interface KnownFolder {
  id: string;
  label: string;
  path: string;
}
export type DriveId = 'onedrive' | 'gdrive' | 'dropbox' | 'icloud';
export interface DriveInfo {
  id: DriveId;
  label: string;
  installed: boolean;
  accounts: { label: string; path: string }[];
}
export interface DriveProgress {
  id: DriveId;
  status: 'downloading' | 'verifying' | 'installing' | 'error';
  received?: number;
  total?: number;
  error?: string;
}
export type FilePreview =
  | {
      type: 'image';
      src: string;
      w: number;
      h: number;
      /** A PDF page's dark version (darkPage.ts: inverted, but a black box saved into the page stays black). */
      dark?: string;
    }
  | { type: 'doc'; html: string }
  | { type: 'text'; text: string }
  | { type: 'grid'; rows: string[][] }
  | { type: 'slide'; slide: any; w: number; h: number; font: string }
  | { type: 'none' };
export interface FileMeta {
  description?: string;
}
export interface VersionInfo {
  id: string;
  ts: number;
  size: number;
  label?: string;
}
export interface RecoveryEntry {
  tabId: string;
  name: string;
  path: string | null;
  kind: string;
  ext: string;
  savedAt: number;
}

/** This module’s part of window.api. */
export interface FilesPart {
  history: {
    list(path: string): Promise<VersionInfo[]>;
    read(path: string, id: string): Promise<Uint8Array>;
    snapshot(path: string, label?: string): Promise<VersionInfo | null>;
    label(path: string, id: string, label: string): Promise<VersionInfo[]>;
    remove(path: string, id: string): Promise<VersionInfo[]>;
    usage(): Promise<number>;
    clear(): Promise<boolean>;
    openFolder(): Promise<string>;
  };
  searchContent(query: string, roots?: string[]): Promise<{ path: string; name: string; snippet: string; nameHit: boolean }[]>;
  recovery: {
    put(meta: Omit<RecoveryEntry, 'savedAt'>, data: Uint8Array): Promise<boolean>;
    drop(tabId: string): Promise<boolean>;
    list(): Promise<RecoveryEntry[]>;
    read(tabId: string): Promise<Uint8Array>;
  };
  openDialog(opts?: { title?: string; multi?: boolean; filters?: FileFilter[] }): Promise<FileEntry[]>;
  saveDialog(opts?: { title?: string; defaultPath?: string; filters?: FileFilter[] }): Promise<string | null>;
  readFile(p: string): Promise<FileEntry>;
  writeFile(p: string, data: Uint8Array): Promise<boolean>;
  /** An installed font's file, for embedding in a PDF (null if the family isn't installed). */
  fontFile(family: string, bold: boolean, italic: boolean): Promise<{ file: string; name: string; data: Uint8Array } | null>;
  fileExists(p: string): Promise<boolean>;
  /** Rename a file in place; fails if the new name is taken. */
  renameFile(from: string, to: string): Promise<boolean>;
  showInFolder(p: string): Promise<void>;
  getRecent(): Promise<RecentEntry[]>;
  addRecent(p: string): Promise<RecentEntry[]>;
  removeRecent(p: string): Promise<RecentEntry[]>;
  clearRecent(): Promise<RecentEntry[]>;
  listDir(dir: string, opts?: { cloud?: boolean; allOnline?: boolean; allTypes?: boolean; hidden?: boolean }): Promise<DirEntry[]>;
  searchDir(dir: string, query: string, opts?: { allTypes?: boolean; hidden?: boolean }): Promise<DirEntry[]>;
  statMany(paths: string[]): Promise<{ path: string; exists: boolean; size?: number; mtime?: number }[]>;
  knownFolders(): Promise<KnownFolder[]>;
  openFolderDialog(): Promise<string | null>;
  openPath(p: string): Promise<string>;
  getPreview(p: string): Promise<FilePreview | null>;
  clearPreviews(): Promise<boolean>;
  clearMeta(): Promise<Record<string, FileMeta>>;
  setPreview(p: string, preview: FilePreview): Promise<boolean>;
  getMeta(): Promise<Record<string, FileMeta>>;
  setMeta(p: string, patch: FileMeta): Promise<Record<string, FileMeta>>;
  detectDrives(): Promise<DriveInfo[]>;
  connectDrive(id: DriveId): Promise<{ action: 'launched' | 'installing' | 'web' }>;
  onDriveProgress(cb: (m: DriveProgress) => void): () => void;
  printHtml(html: string, opts?: { noMargins?: boolean }): Promise<boolean>;
  pdfFromHtml(html: string, opts?: { pageSize?: string; noMargins?: boolean }): Promise<Uint8Array>;
  getPathForFile(file: File): string;
}
