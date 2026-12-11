import { api, type GoogleInBrowser, type GoogleNewKind, type GoogleOpened } from './api';
import { useTabs, toast, ask } from '../store';
import { setting, openSettings } from './settings';
import { extOf } from './fileTypes';

export const GOOGLE_EXTS = new Set(['gdoc', 'gsheet', 'gslides']);
export const isGoogleShortcut = (p: string) => GOOGLE_EXTS.has(extOf(p));

const cleanError = (err: any) =>
  String(err?.message || err)
    .replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
    .replace(/^\[[A-Z_]+\] /, '');
const codeOf = (err: any) => /\[([A-Z_]+)\]/.exec(String(err?.message || ''))?.[1];

/**
 * Asks Google once for access to Drive, in the browser, with Kea's built-in client (the Google account the person
 * signed in to Kea with comes first). 'ok', 'refused' (Google said no: Kea isn't reviewed for Drive yet, so only its
 * test users get through), or 'failed' (said in a toast).
 */
export async function connectDrive(): Promise<'ok' | 'refused' | 'failed'> {
  try {
    toast('Finish in your browser…');
    const who = await api.google.signIn();
    toast(`Google Drive connected${who.email ? ` as ${who.email}` : ''}.`, 'success');
    return 'ok';
  } catch (err) {
    if (codeOf(err) === 'REFUSED') return 'refused';
    toast(cleanError(err), 'error');
    return 'failed';
  }
}

/** Google said no: plainly, with the browser one click away. */
async function refusedAsk(name: string, localPath: string) {
  const choice = await ask('Google didn’t allow it yet', `Kea can’t open “${name}” from your Drive right now. It opens in your browser instead.`, [
    { id: 'cancel', label: 'Close' },
    { id: 'browser', label: 'Open in browser instead', primary: true }
  ]);
  if (choice === 'browser') api.openPath(localPath);
}

/** Make sure Drive is connected; 'browser' when the person picked that (or Drive isn't available here). */
async function ensureConnected(name: string, localPath: string): Promise<boolean | 'browser'> {
  const st = await api.google.status();
  if (st.signedIn && st.configured) return true;
  // (No built-in Google client in this copy of Kea: the browser, without a question.)
  if (!st.configured) return 'browser';
  const choice = await ask('Open in Kea?', `“${name}” is in your Google Drive. Kea asks Google once for access, then it opens here and saves back to Drive.`, [
    { id: 'browser', label: 'Open in browser instead' },
    { id: 'cancel', label: 'Cancel' },
    { id: 'go', label: 'Connect Google Drive', primary: true }
  ]);
  if (choice === 'browser') return 'browser';
  if (choice !== 'go') return false;
  const r = await connectDrive();
  if (r === 'refused') await refusedAsk(name, localPath);
  return r === 'ok';
}

/** Open a Google Drive for desktop shortcut (.gdoc/.gsheet/.gslides) as a real document in Kea. */
export async function openGoogleShortcut(localPath: string) {
  const name = localPath.split(/[\\/]/).pop()!.replace(/\.(gdoc|gsheet|gslides)$/i, '');
  if (setting('google.openWith') === 'browser') {
    api.openPath(localPath);
    return;
  }
  const ready = await ensureConnected(name, localPath);
  if (ready === 'browser') return void api.openPath(localPath);
  if (!ready) return;
  const existing = useTabs.getState().tabs.find((t) => t.remote?.localPath?.toLowerCase() === localPath.toLowerCase());
  if (existing) return useTabs.getState().setActive(existing.id);
  toast(`Opening ${name} from Google Drive…`);
  try {
    const f = await api.google.open(localPath);
    openAsTab(f, localPath);
    api.addRecent(localPath);
  } catch (err) {
    const code = codeOf(err);
    if (code === 'NO_CLIENT') return void api.openPath(localPath);
    if (code === 'NO_ACCOUNT') {
      toast('Connect Google Drive again.', 'error');
      openSettings('google');
      return;
    }
    if (code === 'REFUSED') return refusedAsk(name, localPath);
    // (Google's file picker closed without choosing the file: the person decided not to.)
    if (code === 'NOT_PICKED') return;
    const choice = await ask(`Couldn't open ${name}`, cleanError(err), [
      { id: 'cancel', label: 'Close' },
      { id: 'browser', label: 'Open in browser instead', primary: true }
    ]);
    if (choice === 'browser') api.openPath(localPath);
  }
}

/** A Google Doc, Sheet or Slides as a tab that saves back to Drive (shortcut, id or new file alike). */
function openAsTab(f: GoogleOpened, localPath?: string) {
  useTabs.getState().addTab({
    kind: f.kind,
    name: `${f.name}.${f.ext}`,
    path: null,
    data: f.data,
    remote: { provider: 'google', id: f.id, ext: f.ext, ...(localPath ? { localPath } : {}), canEdit: f.canEdit, modifiedTime: f.modifiedTime }
  });
  if (!f.canEdit) toast("You can only view this file in Google Drive, so changes will be saved as a copy on this PC.");
}

/** What a tab's Google Drive mark says when hovered (TitleBar). */
export const googleTabTitle = (t: { name: string; remote?: { canEdit: boolean } }) =>
  t.remote ? `${t.name}: ${t.remote.canEdit ? 'saves to Google Drive' : 'view only in Google Drive (saving makes a copy on this PC)'}` : t.name;

/** Google's editor in the browser (a Form, or any file Kea can't edit). */
function openInBrowser(f: GoogleInBrowser, made = false) {
  window.open(f.url);
  toast(made ? `Made “${f.name}”. Forms open in Google’s editor in your browser.` : `“${f.name}” opens in Google’s editor in your browser.`, made ? 'success' : undefined);
}

/** The Drive connection for a new or linked file: connected, or the person is asked to connect. */
async function driveReady(what: string): Promise<boolean> {
  const st = await api.google.status();
  if (!st.configured) {
    toast('Google Drive isn’t available in this copy of Kea.', 'error');
    return false;
  }
  if (st.signedIn) return true;
  const choice = await ask('Connect Google Drive?', `Kea asks Google once for access, then ${what} opens here and saves back to Drive.`, [
    { id: 'cancel', label: 'Cancel' },
    { id: 'go', label: 'Connect Google Drive', primary: true }
  ]);
  if (choice !== 'go') return false;
  const r = await connectDrive();
  if (r === 'refused') toast('Google didn’t allow Kea into your Drive yet. Open the file in your browser instead.', 'error');
  return r === 'ok';
}

/** Say what went wrong opening or making a Google file; [NO_ACCOUNT] sends the person to Settings. */
function googleFailed(err: unknown, what: string) {
  const code = codeOf(err);
  if (code === 'NOT_PICKED') return;
  if (code === 'NO_ACCOUNT') {
    toast('Connect Google Drive again.', 'error');
    return openSettings('google');
  }
  toast(`${what}: ${cleanError(err)}`, 'error');
}

/**
 * Open a Drive file by its id in place (a linked file, one from the Drive browser): Docs, Sheets and Slides in Kea's
 * editors, saving back to Drive; anything else in Google's editor in the browser.
 */
export async function openGoogleById(id: string, name = 'this file') {
  if (!api.google.openById) return toast('Update Kea to open Google files here.', 'error');
  const existing = useTabs.getState().tabs.find((t) => t.remote?.id === id);
  if (existing) return useTabs.getState().setActive(existing.id);
  if (!(await driveReady(`“${name}”`))) return;
  toast(`Opening ${name} from Google Drive…`);
  try {
    const f = await api.google.openById(id);
    if (f.browser) return openInBrowser(f);
    openAsTab(f);
  } catch (err) {
    googleFailed(err, `Couldn't open ${name}`);
  }
}

/** The kinds of new Google file, as people see them (menus, the New Google file dialog). */
export const GOOGLE_NEW: { kind: GoogleNewKind; label: string }[] = [
  { kind: 'doc', label: 'Google Doc' },
  { kind: 'sheet', label: 'Google Sheet' },
  { kind: 'slides', label: 'Google Slides' },
  { kind: 'form', label: 'Google Form' }
];
export const googleNewLabel = (kind: GoogleNewKind) => GOOGLE_NEW.find((k) => k.kind === kind)!.label;

/**
 * Make a new Google file in Drive (My Drive, or `folderId`). A Doc, Sheet or Slides opens as a tab that saves back to
 * Drive (or in the browser when Settings say Google files open there); a Form opens in Google's editor. True when made.
 */
export async function createGoogleFile(kind: GoogleNewKind, name: string, folderId = ''): Promise<boolean> {
  if (!api.google.create) {
    toast('Update Kea to make Google files here.', 'error');
    return false;
  }
  try {
    const f = await api.google.create({ kind, name, folderId, inBrowser: kind !== 'form' && setting('google.openWith') === 'browser' });
    if (f.browser) {
      if (kind === 'form') openInBrowser(f, true);
      else toast(`Made “${f.name}” in Google Drive. It opens in your browser.`, 'success');
      return true;
    }
    openAsTab(f);
    toast(`Made “${f.name}” in Google Drive. Saves go back there.`, 'success');
    return true;
  } catch (err) {
    googleFailed(err, `Couldn't make the ${googleNewLabel(kind)}`);
    return false;
  }
}

/** Upload a tab's contents back to Google Drive. */
/**
 * Save a tab back to its Google file. Kea 0.116: only over the version it opened (or last saved), so edits made in
 * Google Docs or on another PC meanwhile aren't replaced without asking: then it throws with code CHANGED, unless
 * `replace` (the person chose to replace them).
 */
export async function saveToGoogle(tabId: string, data: Uint8Array, { replace = false } = {}) {
  const t = useTabs.getState().tabs.find((x) => x.id === tabId);
  if (!t?.remote) throw new Error('Not a Google file');
  try {
    const r = await api.google.save(t.remote.id, t.remote.ext, data, replace ? undefined : t.remote.modifiedTime);
    const now = useTabs.getState().tabs.find((x) => x.id === tabId);
    if (now?.remote && r?.modifiedTime) useTabs.getState().updateTab(tabId, { remote: { ...now.remote, modifiedTime: r.modifiedTime } });
  } catch (err) {
    throw Object.assign(new Error(cleanError(err)), { code: codeOf(err) });
  }
}
