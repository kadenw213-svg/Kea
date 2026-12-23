// The cloud services Kea makes and edits files in (Kea 0.160): one list, so the New menus, the New cloud file dialog,
// a tab's mark and the save path don't name any one service. Google Drive (Kea 0.159, electron/core/connect/google.cjs), Microsoft
// 365 and Dropbox (electron/core/account/cloudFiles.cjs). Each says how people see it, which kinds it makes, and where it saves.
// Pure (no imports but types), so it's tested under plain Node (test/office/cloudProviders.test.mjs); lib/cloudFiles.ts
// wires it to the main process.

export type CloudProviderId = 'google' | 'microsoft' | 'dropbox';
export type CloudKind = 'doc' | 'sheet' | 'slides' | 'form';
/** The mark beside a group, a dialog and a tab (components/home/DriveLogo.tsx). */
export type CloudMark = 'gdrive' | 'onedrive' | 'dropbox';

export interface CloudKindInfo {
  kind: CloudKind;
  /** In a menu, under the service's name ("Word document", "Google Doc"). */
  label: string;
  /** On the dialog's kind chips ("Word", "Doc"). */
  short: string;
  /** Opens in the service's own editor in the browser (Google Forms: Kea has no form editor). */
  browser?: boolean;
}

export interface CloudProviderInfo {
  id: CloudProviderId;
  /** The group's title in the New menus and the dialog's switch. */
  label: string;
  mark: CloudMark;
  /** Where its files are, as people say it: "Google Drive", "OneDrive", "Dropbox". */
  savesTo: string;
  /** The top folder a new file goes in unless another is chosen. */
  root: string;
  kinds: CloudKindInfo[];
  /** What a save over someone else's change says about getting it back. */
  history: string;
  /** The button that connects it. */
  connectLabel: string;
}

const OFFICE: CloudKindInfo[] = [
  { kind: 'doc', label: 'Word document', short: 'Word' },
  { kind: 'sheet', label: 'Excel workbook', short: 'Excel' },
  { kind: 'slides', label: 'PowerPoint presentation', short: 'PowerPoint' }
];

export const CLOUD_PROVIDERS: CloudProviderInfo[] = [
  {
    id: 'google',
    label: 'Google Drive',
    mark: 'gdrive',
    savesTo: 'Google Drive',
    root: 'My Drive',
    kinds: [
      { kind: 'doc', label: 'Google Doc', short: 'Doc' },
      { kind: 'sheet', label: 'Google Sheet', short: 'Sheet' },
      { kind: 'slides', label: 'Google Slides', short: 'Slides' },
      { kind: 'form', label: 'Google Form', short: 'Form', browser: true }
    ],
    history: 'Google keeps the earlier version in its version history.',
    connectLabel: 'Connect Google Drive'
  },
  {
    id: 'microsoft',
    label: 'Microsoft 365',
    mark: 'onedrive',
    savesTo: 'OneDrive',
    root: 'OneDrive',
    // (No Microsoft Forms: Microsoft has no public way to make one, so Kea doesn't pretend to.)
    kinds: OFFICE,
    history: 'OneDrive keeps the earlier version in its version history.',
    connectLabel: 'Connect Microsoft 365'
  },
  {
    id: 'dropbox',
    label: 'Dropbox',
    mark: 'dropbox',
    savesTo: 'Dropbox',
    root: 'Dropbox',
    kinds: OFFICE,
    history: 'Dropbox keeps the earlier version in the file’s version history.',
    connectLabel: 'Set up Dropbox'
  }
];

export const providerInfo = (id: CloudProviderId | string | undefined): CloudProviderInfo => CLOUD_PROVIDERS.find((p) => p.id === id) || CLOUD_PROVIDERS[0];
export const kindInfo = (id: CloudProviderId, kind: CloudKind): CloudKindInfo | undefined => providerInfo(id).kinds.find((k) => k.kind === kind);

/** What Kea knows about each service right now; null while it's being asked (the menus then show what they always did). */
export interface CloudState {
  /** Google: Kea's own Google sign-in is built into this copy. */
  configured: boolean;
  connected: boolean;
  /** The Connections it can use (Microsoft, Dropbox). */
  accounts?: string[];
  /** Why it can't be used yet, in plain words. */
  problem?: string;
}

/**
 * The New menus' groups: a group for each connected service, and the rest behind "Connect another…" (never a wall of
 * services that aren't connected). Google's group also shows when nothing at all is connected yet, so a first New
 * Google Doc works exactly as it did in Kea 0.159 (its dialog offers to connect Drive).
 */
export function menuGroups(states: Partial<Record<CloudProviderId, CloudState | null>>): { shown: CloudProviderInfo[]; others: CloudProviderInfo[] } {
  const on = (id: CloudProviderId) => !!states[id]?.connected;
  const any = CLOUD_PROVIDERS.some((p) => on(p.id));
  const shown = CLOUD_PROVIDERS.filter((p) => on(p.id) || (p.id === 'google' && !any));
  // (Google without a sign-in built into this copy can't be connected, so it isn't offered.)
  const others = CLOUD_PROVIDERS.filter((p) => !shown.includes(p) && !(p.id === 'google' && states.google && !states.google.configured));
  return { shown, others };
}

/** A tab's mark: which service it saves to, and what hovering it says. */
export function tabMark(remote: { provider?: string; canEdit: boolean } | undefined | null): { mark: CloudMark; label: string } | null {
  if (!remote) return null;
  const p = providerInfo(remote.provider || 'google');
  return { mark: p.mark, label: remote.canEdit ? `Saves to ${p.savesTo}` : `View only in ${p.savesTo}` };
}

/** The key a cloud tab's chat and assignment notes are kept under: "google:<id>" as before, "<service>:<id>" for the others. */
export const remoteKey = (remote: { provider?: string; id: string }) => `${remote.provider && remote.provider !== 'google' ? remote.provider : 'google'}:${remote.id}`;
