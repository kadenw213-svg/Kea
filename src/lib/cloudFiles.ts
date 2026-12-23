// New and edited cloud files, whatever the service (Kea 0.160): the window's side of lib/cloudProviders.ts. Google goes
// through lib/google.ts exactly as in Kea 0.159; Microsoft 365 and Dropbox through electron/core/account/cloudFiles.cjs with the
// person's own Connections (Settings → Connections), so there's no second sign-in for either.
import { create } from 'zustand';
import { api, type CloudOfficeKind, type CloudOpened, type CloudOtherId, type GoogleNewKind } from './api';
import { useTabs, toast } from '../store';
import { openSettings } from '../core/settings';
import { connectDrive, createGoogleFile, saveToGoogle } from './google';
import { credentials } from '../core/connect/credentials';
import { CLOUD_PROVIDERS, providerInfo, type CloudKind, type CloudProviderId, type CloudState } from './cloudProviders';

const cleanError = (err: any) =>
  String(err?.message || err)
    .replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
    .replace(/^\[[A-Z_]+\] /, '');
const codeOf = (err: any) => /\[([A-Z_]+)\]/.exec(String(err?.message || ''))?.[1];

type States = Partial<Record<CloudProviderId, CloudState | null>> & { builtInMicrosoft?: boolean };
/** Each service's state (connected, its Connections), asked when a New menu or the dialog opens. */
export const useCloudStatus = create<{ states: States; loaded: boolean }>(() => ({ states: {}, loaded: false }));

export async function refreshCloudStatus(): Promise<States> {
  const [g, others] = await Promise.all([api.google.status().catch(() => null), api.cloud?.status().catch(() => null) ?? Promise.resolve(null)]);
  const states: States = {
    google: g ? { configured: g.configured, connected: g.configured && g.signedIn } : null,
    microsoft: others?.microsoft ? { configured: true, connected: others.microsoft.connected, accounts: others.microsoft.accounts, problem: others.microsoft.problem } : null,
    dropbox: others?.dropbox ? { configured: true, connected: others.dropbox.connected, accounts: others.dropbox.accounts, problem: others.dropbox.problem } : null,
    builtInMicrosoft: !!others?.microsoft?.builtIn
  };
  useCloudStatus.setState({ states, loaded: true });
  return states;
}

/**
 * Connect a service, the way Kea already does it: Google's own sign-in; Microsoft 365 through the same sign-in as
 * Settings → Connections (Kea's built-in Microsoft app, so one button); Dropbox needs the person's own Dropbox app, so
 * it opens Settings → Connections, where "Sign in with a service" walks through it. True when connected here.
 */
export async function connectProvider(id: CloudProviderId): Promise<boolean> {
  if (id === 'google') return (await connectDrive()) === 'ok';
  const st = useCloudStatus.getState().states;
  if (id === 'microsoft' && st.builtInMicrosoft) {
    toast('Finish in your browser…');
    try {
      const r = await credentials.oauthConnect({ preset: 'microsoft', name: 'Microsoft 365' });
      if (!r?.ok) throw new Error(r?.error || 'The sign-in didn’t finish.');
      toast(`Microsoft 365 connected as “${r.value.name}”.`, 'success');
      await refreshCloudStatus();
      return true;
    } catch (e: any) {
      toast(cleanError(e), 'error');
      return false;
    }
  }
  openSettings('connections');
  toast(`In Service for pipelines, press Sign in with a service and choose ${providerInfo(id).label}.`);
  return false;
}

/** A Word, Excel or PowerPoint file from OneDrive or Dropbox as a tab that saves back there. */
export function openCloudAsTab(f: CloudOpened) {
  const existing = useTabs.getState().tabs.find((t) => t.remote?.provider === f.provider && t.remote.id === f.id);
  if (existing) return useTabs.getState().setActive(existing.id);
  useTabs.getState().addTab({
    kind: f.kind,
    name: `${f.name}.${f.ext}`,
    path: null,
    data: f.data,
    remote: { provider: f.provider, id: f.id, ext: f.ext, canEdit: f.canEdit, rev: f.rev, account: f.account }
  });
}

/** Say what went wrong; a sign-in that needs doing again sends the person to Connections. */
function failed(err: unknown, what: string, id: CloudProviderId) {
  const code = codeOf(err);
  toast(`${what}: ${cleanError(err)}`, 'error');
  if (code === 'NO_ACCOUNT' && id !== 'google') openSettings('connections');
}

/**
 * Make a new file in a service (its top folder, or `folderId`) and open it. Google: exactly lib/google.ts's
 * createGoogleFile. The others: a blank Office file is uploaded, then opens as a tab whose saves go back there. True
 * when made.
 */
export async function createCloudFile(provider: CloudProviderId, kind: CloudKind, name: string, folderId = '', account = ''): Promise<boolean> {
  if (provider === 'google') return createGoogleFile(kind as GoogleNewKind, name, folderId);
  const p = providerInfo(provider);
  const k = p.kinds.find((x) => x.kind === kind);
  if (!k) {
    toast(`${p.label} can’t make that kind of file.`, 'error');
    return false;
  }
  if (!api.cloud) {
    toast(`Update Kea to make ${p.label} files here.`, 'error');
    return false;
  }
  try {
    const f = await api.cloud.create({ provider: provider as CloudOtherId, kind: kind as CloudOfficeKind, name, folderId, account: account || undefined });
    openCloudAsTab(f);
    toast(`Made “${f.name}” in ${p.savesTo}. Saves go back there.`, 'success');
    return true;
  } catch (err) {
    failed(err, `Couldn't make the ${k.label}`, provider);
    return false;
  }
}

/** Open a OneDrive or Dropbox file by its id, in place (Word, Excel and PowerPoint; anything else in the browser). */
export async function openCloudById(provider: CloudOtherId, id: string, name = 'this file', account = '') {
  const existing = useTabs.getState().tabs.find((t) => t.remote?.provider === provider && t.remote.id === id);
  if (existing) return useTabs.getState().setActive(existing.id);
  if (!api.cloud) return toast('Update Kea to open these files here.', 'error');
  toast(`Opening ${name} from ${providerInfo(provider).savesTo}…`);
  try {
    const f = await api.cloud.open({ provider, id, account: account || undefined });
    if (f.browser) return void window.open(f.url);
    openCloudAsTab(f);
  } catch (err) {
    failed(err, `Couldn't open ${name}`, provider);
  }
}

/**
 * Save a tab back to the service it came from, only over the version it opened (or last saved): changed there since,
 * it throws with code CHANGED, unless `replace`. Google: lib/google.ts's saveToGoogle, unchanged.
 */
export async function saveToCloud(tabId: string, data: Uint8Array, { replace = false } = {}) {
  const t = useTabs.getState().tabs.find((x) => x.id === tabId);
  if (!t?.remote) throw new Error('Not a cloud file');
  if (!t.remote.provider || t.remote.provider === 'google') return saveToGoogle(tabId, data, { replace });
  if (!api.cloud) throw new Error('Update Kea to save here.');
  try {
    const r = await api.cloud.save({ provider: t.remote.provider, id: t.remote.id, ext: t.remote.ext, data, base: replace ? undefined : t.remote.rev, account: t.remote.account });
    const now = useTabs.getState().tabs.find((x) => x.id === tabId);
    if (now?.remote && r?.rev) useTabs.getState().updateTab(tabId, { remote: { ...now.remote, rev: r.rev } });
  } catch (err) {
    throw Object.assign(new Error(cleanError(err)), { code: codeOf(err) });
  }
}

/** A cloud tab's tooltip: "Notes.docx: saves to OneDrive". */
export const cloudTabTitle = (t: { name: string; remote?: { provider?: string; canEdit: boolean } }) => {
  if (!t.remote) return t.name;
  const where = providerInfo(t.remote.provider).savesTo;
  return `${t.name}: ${t.remote.canEdit ? `saves to ${where}` : `view only in ${where} (saving makes a copy on this PC)`}`;
};

/** The folders in a service's folder (for "Choose a folder…"). Google through its Drive browser list. */
export async function listCloudFolders(provider: CloudProviderId, folderId: string, account = ''): Promise<{ id: string; name: string }[]> {
  if (provider === 'google') {
    if (!api.google.list) throw new Error('This copy of Kea can’t browse Google Drive.');
    const r = await api.google.list({ view: 'my', folderId });
    return r.files.filter((f) => f.kind === 'folder').map((f) => ({ id: f.id, name: f.name }));
  }
  if (!api.cloud) throw new Error('Update Kea to browse this service.');
  return api.cloud.folders({ provider, folderId, account: account || undefined }).catch((e) => {
    throw new Error(cleanError(e));
  });
}

export { CLOUD_PROVIDERS };
