// Connections: Google (Drive, Docs, Gmail, Contacts, Calendar) and the other cloud services.
/** A file or folder in someone's Google Drive (the context folder's Drive browser). */
export interface DriveEntry {
  id: string;
  name: string;
  kind: 'folder' | 'doc' | 'sheet' | 'slides' | 'file' | 'other-google';
  size: number | null;
  modifiedTime: string | null;
}
/** A Google Doc, Sheet or Slides opened for editing: its Office export and what saving back needs. */
export interface GoogleOpened {
  id: string;
  name: string;
  ext: string;
  kind: 'doc' | 'sheet' | 'slides';
  google: string;
  canEdit: boolean;
  modifiedTime: string;
  data: Uint8Array;
  browser?: undefined;
}
/** A Google file that opens in Google's own editor in the browser (a Form, or anything Kea can't edit). */
export interface GoogleInBrowser {
  id: string;
  name: string;
  url: string;
  browser: true;
}
export type GoogleNewKind = 'doc' | 'sheet' | 'slides' | 'form';
/** Cloud services other than Google that Kea makes and saves files in (Kea 0.160, electron/core/account/cloudFiles.cjs). */
export type CloudOtherId = 'microsoft' | 'dropbox';
export type CloudOfficeKind = 'doc' | 'sheet' | 'slides';
/** One of those services as the New menus see it: no secrets, only the connections' names. */
export interface CloudStatus {
  connected: boolean;
  accounts: string[];
  /** Why a sign-in of this kind can't be used (it can't write files, the store can't be read). */
  problem?: string;
  signInAgain?: boolean;
  /** Microsoft: Kea's own sign-in app is built in, so connecting is one button. */
  builtIn?: boolean;
}
/** A Word, Excel or PowerPoint file opened from OneDrive or Dropbox: its bytes and what saving back needs. */
export interface CloudOpened {
  provider: CloudOtherId;
  account: string;
  id: string;
  name: string;
  ext: string;
  kind: CloudOfficeKind;
  canEdit: boolean;
  /** The version it opened: an eTag (Microsoft) or rev (Dropbox). */
  rev: string;
  url: string;
  data: Uint8Array;
  browser?: undefined;
}
export interface GcalStatus {
  connected: boolean;
  email: string | null;
  lastSync: string | null;
  count: number;
  error: string | null;
}

/** This module’s part of window.api. */
export interface ConnectPart {
  google: {
    /** picker: Drive opens through Google's file picker (drive.file), Kea 0.115+. */
    status(): Promise<{ configured: boolean; signedIn: boolean; email: string | null; name: string | null; picker?: boolean }>;
    /** Google's file picker for a context folder: Docs, Sheets and Slides to link, other files' ids to copy. */
    pickForFolder?(a: { canLink: boolean }): Promise<{ links: { id: string; name: string; kind: 'doc' | 'sheet' | 'slides' }[]; copies: string[] }>;
    signIn(): Promise<{ email?: string; name?: string }>;
    /** Connect Google: Drive, Contacts and Gmail sending in one consent. */
    connectAll(): Promise<{ email?: string; name?: string; contacts: boolean; mail: boolean }>;
    signOut(): Promise<boolean>;
    open(localPath: string): Promise<GoogleOpened>;
    /** A Drive file by its id (Kea 0.159): a Doc, Sheet or Slides to edit, or { browser: true, url } for anything else. */
    openById?(id: string): Promise<GoogleOpened | GoogleInBrowser>;
    /** Make a new Google file (Kea 0.159). Docs, Sheets and Slides come back to open; a Form (or inBrowser) opens Google's editor. */
    create?(a: { kind: GoogleNewKind; name: string; folderId?: string; inBrowser?: boolean }): Promise<(GoogleOpened & { created: true; url: string }) | (GoogleInBrowser & { kind: GoogleNewKind })>;
    /** base (Kea 0.116): the modifiedTime it opened; a newer one in Drive refuses with [CHANGED]. */
    save(id: string, ext: string, data: Uint8Array, base?: string): Promise<{ id: string; modifiedTime: string }>;
    /** A Google Docs/Sheets/Slides link added to a project: its id, name and kind. */
    linkInfo(link: string): Promise<{ id: string; name: string; kind: 'doc' | 'sheet' | 'slides' }>;
    /** That file's text as it is now (a Sheet as CSV). */
    exportText(id: string): Promise<{ name: string; text: string }>;
    /** Browse Drive: My Drive (or a folder in it), Shared with me, Recent, or a search. */
    list?(opts: { view?: 'my' | 'shared' | 'recent'; folderId?: string; query?: string; pageToken?: string }): Promise<{ files: DriveEntry[]; next: string | null }>;
    /** Copy Drive files into a context folder (Docs, Sheets and Slides as .docx/.xlsx/.pptx). */
    copyInto?(a: { ids: string[]; dir: string }): Promise<{ names: string[]; skipped: { name: string; why: string }[] }>;
  };
  /**
   * Kea 0.160 (electron/core/account/cloudFiles.cjs): Word, Excel and PowerPoint files in Microsoft 365 (OneDrive) and Dropbox,
   * through the person's own sign-in from Settings → Connections. Tokens never come to the page.
   */
  cloud?: {
    status(): Promise<Record<CloudOtherId, CloudStatus>>;
    create(a: { provider: CloudOtherId; kind: CloudOfficeKind; name: string; folderId?: string; account?: string }): Promise<CloudOpened & { created: true }>;
    open(a: { provider: CloudOtherId; id: string; account?: string }): Promise<CloudOpened | (GoogleInBrowser & { provider: CloudOtherId })>;
    /** base: the eTag (Microsoft) or rev (Dropbox) it opened; changed there since refuses with [CHANGED]. */
    save(a: { provider: CloudOtherId; id: string; ext: string; data: Uint8Array; base?: string; account?: string }): Promise<{ id: string; rev: string }>;
    folders(a: { provider: CloudOtherId; folderId?: string; account?: string }): Promise<{ id: string; name: string }[]>;
  };
  /** Google Contacts for work projects, read-only (electron/core/connect/contacts.cjs). */
  contacts: {
    status(): Promise<{ connected: boolean }>;
    connect(): Promise<{ connected: boolean }>;
    disconnect(): Promise<{ connected: boolean }>;
    search(q: string): Promise<{ name: string; emails: string[]; phones: string[]; org: string }[]>;
  };
  /** Messages Claude drafted, sent only after the person approves (electron/core/connect/mail.cjs). */
  mail: {
    status(): Promise<{ connected: boolean }>;
    connect(): Promise<{ connected: boolean }>;
    disconnect(): Promise<{ connected: boolean }>;
    send(a: { subject: string; body: string; recipients: { name: string; email: string }[] }): Promise<{ sent: string[]; failed: { email: string; error: string }[] }>;
    compose(a: { subject: string; body: string; recipients: { name: string; email: string }[] }): Promise<boolean>;
  };
  /** Google Calendar sync: Kea's calendar copied into a "Kea" calendar in Google Calendar (electron/core/connect/gcal.cjs). */
  gcal: {
    status(): Promise<GcalStatus>;
    connect(): Promise<GcalStatus>;
    disconnect(): Promise<GcalStatus>;
    sync(): Promise<GcalStatus>;
  };
}
