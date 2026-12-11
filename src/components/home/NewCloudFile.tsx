// New cloud file (Kea 0.159 for Google, 0.160 for every connected service), from Home's New row, the title bar's +,
// the File menu and the command palette. Each connected service has its own group in the New menus (lib/cloudProviders.ts
// menuGroups): Google Drive (Doc, Sheet, Slides, Form), Microsoft 365 (Word, Excel, PowerPoint in OneDrive) and Dropbox
// (the same three). The others wait behind one "Connect another…" entry. The file is made in the service (its top
// folder, or one chosen here), so everyone it's shared with sees it; Docs, Sheets, Slides and Office files open in
// Kea's editors and every save goes back there. A Google Form opens in Google's form editor in the browser (Kea has no
// form editor). Not connected: the dialog offers the same connection flow Kea uses everywhere else (lib/cloudFiles.ts).
import { useEffect, useRef, useState, type ReactElement } from 'react';
import { createPortal } from 'react-dom';
import { create } from 'zustand';
import { ChevronRight, FileText, Folder, ListChecks, Loader2, Plug, Presentation, Sheet, X } from 'lucide-react';
import { api } from '../../lib/api';
import { connectDrive } from '../../lib/google';
import { CLOUD_PROVIDERS, kindInfo, menuGroups, providerInfo, type CloudKind, type CloudProviderId } from '../../lib/cloudProviders';
import { connectProvider, createCloudFile, listCloudFolders, refreshCloudStatus, useCloudStatus } from '../../lib/cloudFiles';
import { DriveLogo } from './DriveLogo';

export const useNewCloud = create<{ provider: CloudProviderId | null; kind: CloudKind | null; connect: boolean }>(() => ({ provider: null, kind: null, connect: false }));
/** Open the New cloud file dialog on one service and kind. */
export const newCloudFile = (provider: CloudProviderId, kind: CloudKind) => useNewCloud.setState({ provider, kind, connect: false });
/** Open it on a Google kind (Kea 0.159's entry point). */
export const newGoogleFile = (kind: CloudKind) => newCloudFile('google', kind);
/** The services that aren't connected yet, each with its Connect button. */
export const connectAnother = () => useNewCloud.setState({ provider: null, kind: null, connect: true });

const ICON: Record<CloudKind, (size: number) => ReactElement> = {
  doc: (s) => <FileText size={s} color="#8ab4f8" />,
  sheet: (s) => <Sheet size={s} color="#81c995" />,
  slides: (s) => <Presentation size={s} color="#fcad70" />,
  form: (s) => <ListChecks size={s} color="#c58af9" />
};
const UNTITLED: Record<CloudKind, string> = { doc: 'Untitled document', sheet: 'Untitled workbook', slides: 'Untitled presentation', form: 'Untitled form' };
const placeholderFor = (p: CloudProviderId, k: CloudKind) => (p === 'google' ? `Untitled ${kindInfo(p, k)?.label}` : UNTITLED[k]);
const kindTitle = (p: CloudProviderId, kind: CloudKind) =>
  kindInfo(p, kind)?.browser
    ? `Made in your ${providerInfo(p).savesTo}; opens in Google’s form editor`
    : `Made in your ${providerInfo(p).savesTo}; edit it here and saves go back to ${p === 'google' ? 'Drive' : providerInfo(p).savesTo}`;

/** A group per connected service and its New items, then "Connect another…", for any New menu (each closes it first). */
export function CloudNewItems({ close }: { close(): void }) {
  const states = useCloudStatus((s) => s.states);
  useEffect(() => {
    refreshCloudStatus().catch(() => {});
  }, []);
  const { shown, others } = menuGroups(states);
  return (
    <>
      {shown.map((p) => (
        <div key={p.id} role="group" aria-label={p.label} data-testid={`new-group-${p.id}`}>
          <div className="menu-title gn-menu-title">
            <DriveLogo id={p.mark} size={13} /> {p.label}
          </div>
          {p.kinds.map((k) => (
            <button key={k.kind} className="menu-item" data-testid={`new-${p.id}-${k.kind}`} onClick={() => (close(), newCloudFile(p.id, k.kind))} title={kindTitle(p.id, k.kind)}>
              {ICON[k.kind](16)} {k.label}
            </button>
          ))}
        </div>
      ))}
      {others.length > 0 && (
        <button className="menu-item gn-connect-another" data-testid="new-cloud-connect-another" onClick={() => (close(), connectAnother())} title={`Make and edit files in ${others.map((p) => p.label).join(' or ')}`}>
          <Plug size={16} /> Connect another…
        </button>
      )}
    </>
  );
}

type GoogleStatus = { configured: boolean; signedIn: boolean; email: string | null; picker?: boolean } | null;

export function NewCloudDialog() {
  const { provider, kind, connect } = useNewCloud();
  if (connect) return <ConnectDialog />;
  return provider && kind ? <Dialog key="gn" start={provider} startKind={kind} /> : null;
}

const closeAll = () => useNewCloud.setState({ provider: null, kind: null, connect: false });
function useEscape() {
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === 'Escape' && closeAll();
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, []);
}

function Dialog({ start, startKind }: { start: CloudProviderId; startKind: CloudKind }) {
  const [provider, setProvider] = useState<CloudProviderId>(start);
  const [kind, setKind] = useState<CloudKind>(startKind);
  const [name, setName] = useState('');
  const [gst, setGst] = useState<GoogleStatus>(null);
  const states = useCloudStatus((s) => s.states);
  const loaded = useCloudStatus((s) => s.loaded);
  const [account, setAccount] = useState('');
  const [folder, setFolder] = useState<{ id: string; name: string } | null>(null);
  const [choosing, setChoosing] = useState(false);
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const p = providerInfo(provider);
  const isGoogle = provider === 'google';

  const refreshGoogle = () =>
    api.google
      .status()
      .then(setGst)
      .catch(() => setGst({ configured: false, signedIn: false, email: null }));
  useEffect(() => {
    refreshGoogle();
    refreshCloudStatus().catch(() => {});
    input.current?.focus();
  }, []);
  useEscape();

  // (The switch: the connected services, and the one this was opened on.)
  const { shown } = menuGroups(states);
  const switchable = CLOUD_PROVIDERS.filter((x) => shown.includes(x) || x.id === provider);
  const pick = (id: CloudProviderId) => {
    if (id === provider) return;
    setProvider(id);
    if (!kindInfo(id, kind)) setKind('doc');
    setFolder(null);
    setChoosing(false);
    setAccount('');
  };

  const other = isGoogle ? null : states[provider];
  const accounts = other?.accounts || [];
  const ready = isGoogle ? !!gst?.signedIn && gst.configured : !!other?.connected;

  const connect = async () => {
    setBusy(true);
    if (isGoogle) {
      await connectDrive();
      await refreshGoogle();
    } else if (!(await connectProvider(provider))) {
      setBusy(false);
      // (Dropbox, or Microsoft without Kea's own app: Settings → Connections is open now.)
      if (provider === 'dropbox' || !useCloudStatus.getState().states.builtInMicrosoft) closeAll();
      return;
    }
    await refreshCloudStatus().catch(() => {});
    setBusy(false);
  };
  const make = async () => {
    if (!ready || busy) return;
    setBusy(true);
    const ok = await createCloudFile(provider, kind, name.trim(), folder?.id || '', account || accounts[0] || '');
    setBusy(false);
    if (ok) closeAll();
  };
  const k = kindInfo(provider, kind)!;
  const canChoose = ready && (isGoogle ? !gst?.picker : true);

  return createPortal(
    <div className="scrim" onMouseDown={(e) => e.target === e.currentTarget && closeAll()}>
      <div className="dialog gn-dialog" role="dialog" aria-label={`New ${k.label}`} data-testid="new-cloud-dialog" data-provider={provider}>
        <div className="gn-head">
          <DriveLogo id={p.mark} size={18} />
          <h2>New {k.label}</h2>
          <span className="cf-grow" />
          <button className="icon-btn sm" title="Close" onClick={closeAll}>
            <X size={15} />
          </button>
        </div>

        {switchable.length > 1 && (
          <div className="gn-kinds gn-providers" role="radiogroup" aria-label="Where it’s made" data-testid="new-cloud-providers">
            {switchable.map((x) => (
              <button key={x.id} role="radio" aria-checked={provider === x.id} className={`gn-kind ${provider === x.id ? 'on' : ''}`} onClick={() => pick(x.id)}>
                <DriveLogo id={x.mark} size={14} /> {x.label}
              </button>
            ))}
          </div>
        )}

        <div className="gn-kinds" role="radiogroup" aria-label="Kind of file">
          {p.kinds.map((x) => (
            <button key={x.kind} role="radio" aria-checked={kind === x.kind} className={`gn-kind ${kind === x.kind ? 'on' : ''}`} onClick={() => setKind(x.kind)}>
              {ICON[x.kind](15)} {x.short}
            </button>
          ))}
        </div>

        <label className="field-label" htmlFor="gn-name">
          Name
        </label>
        <input
          id="gn-name"
          ref={input}
          className="input"
          value={name}
          maxLength={200}
          placeholder={placeholderFor(provider, kind)}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && make()}
        />

        {!isGoogle && accounts.length > 1 && (
          <>
            <label className="field-label gn-where-label" htmlFor="gn-account">
              Connection
            </label>
            <select id="gn-account" className="select" value={account || accounts[0]} onChange={(e) => (setAccount(e.target.value), setFolder(null), setChoosing(false))}>
              {accounts.map((a) => (
                <option key={a} value={a}>
                  {a}
                </option>
              ))}
            </select>
          </>
        )}

        <span className="field-label gn-where-label">In</span>
        <div className="gn-where">
          <span className="gn-chip" title={folder ? folder.name : p.root}>
            <Folder size={14} /> {folder ? folder.name : p.root}
          </span>
          {canChoose && (
            <button className="link-btn" onClick={() => setChoosing(!choosing)}>
              {choosing ? 'Done' : 'Choose a folder…'}
            </button>
          )}
          {folder && (
            <button className="link-btn" onClick={() => setFolder(null)}>
              Back to {p.root}
            </button>
          )}
        </div>
        {isGoogle && ready && gst?.picker && <div className="muted small gn-note">It goes in My Drive. You can move it to another folder in Google Drive.</div>}
        {choosing && canChoose && <FolderPicker key={`${provider}:${account}`} provider={provider} account={account || accounts[0] || ''} root={p.root} onPick={(f) => (setFolder(f), setChoosing(false))} />}

        <div className="gn-note muted small" data-testid="new-cloud-note">
          {k.browser
            ? 'Forms open in Google’s form editor in your browser. Kea doesn’t edit forms itself.'
            : `It opens here in Kea, and every save goes back to ${p.savesTo}, so everyone it’s shared with sees the changes.`}
        </div>

        {isGoogle && gst && !gst.configured && <div className="gn-notice">Google Drive isn’t available in this copy of Kea.</div>}
        {isGoogle && gst && gst.configured && !gst.signedIn && (
          <div className="gn-notice">
            <span>Connect Google Drive so Kea can make files there.</span>
            <button className="btn sm" disabled={busy} onClick={connect} data-testid="new-cloud-connect">
              Connect Google Drive
            </button>
          </div>
        )}
        {!isGoogle && loaded && !ready && (
          <div className="gn-notice">
            <span>{other?.problem || (provider === 'dropbox' ? 'Set up Dropbox in Settings → Connections (Sign in with a service) so Kea can make files there.' : `Connect ${p.label} so Kea can make files in your OneDrive.`)}</span>
            <button className="btn sm" disabled={busy} onClick={connect} data-testid="new-cloud-connect">
              {other?.problem ? 'Open Connections' : p.connectLabel}
            </button>
          </div>
        )}

        <div className="dialog-actions">
          <button className="btn" onClick={closeAll}>
            Cancel
          </button>
          <button className="btn primary" disabled={!ready || busy} onClick={make} data-testid="new-cloud-create">
            {busy && ready ? <Loader2 size={14} className="spin" /> : null} {k.browser ? 'Make and open in browser' : 'Make and open'}
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}

/** The services that aren't connected, each with the button that connects it the usual way. */
function ConnectDialog() {
  const states = useCloudStatus((s) => s.states);
  const [busy, setBusy] = useState<CloudProviderId | null>(null);
  useEffect(() => {
    refreshCloudStatus().catch(() => {});
  }, []);
  useEscape();
  const { others } = menuGroups(states);
  const what: Record<CloudProviderId, string> = {
    google: 'Docs, Sheets, Slides and Forms in your Google Drive.',
    microsoft: 'Word, Excel and PowerPoint files in your OneDrive (personal, work or school).',
    dropbox: 'Word, Excel and PowerPoint files in your Dropbox. Needs a Dropbox app of your own; Settings walks you through it.'
  };
  const go = async (id: CloudProviderId) => {
    setBusy(id);
    const ok = await connectProvider(id);
    setBusy(null);
    if (ok) {
      await refreshCloudStatus().catch(() => {});
      newCloudFile(id, 'doc');
    } else if (id === 'dropbox' || (id === 'microsoft' && !useCloudStatus.getState().states.builtInMicrosoft)) closeAll();
  };
  return createPortal(
    <div className="scrim" onMouseDown={(e) => e.target === e.currentTarget && closeAll()}>
      <div className="dialog gn-dialog" role="dialog" aria-label="Connect another service" data-testid="new-cloud-connect-dialog">
        <div className="gn-head">
          <Plug size={18} />
          <h2>Connect another service</h2>
          <span className="cf-grow" />
          <button className="icon-btn sm" title="Close" onClick={closeAll}>
            <X size={15} />
          </button>
        </div>
        <p className="muted small gn-lead">Make files there from Kea’s New menus, edit them here, and every save goes back.</p>
        {!others.length && <div className="gd-empty muted">Every service Kea works with is connected.</div>}
        <div className="gn-services">
          {others.map((p) => (
            <div key={p.id} className="gn-service" data-testid={`connect-${p.id}`}>
              <DriveLogo id={p.mark} size={22} />
              <div className="gn-service-main">
                <span className="gn-service-name">{p.label}</span>
                <span className="muted small">{states[p.id]?.problem || what[p.id]}</span>
              </div>
              <button className="btn sm" disabled={!!busy} onClick={() => go(p.id)}>
                {busy === p.id ? <Loader2 size={14} className="spin" /> : null} {p.connectLabel}
              </button>
            </div>
          ))}
        </div>
        <div className="dialog-actions">
          <button className="btn" onClick={closeAll}>
            Close
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}

/** A service's folders, to choose where the new file goes (Google: a whole-Drive connection only; drive.file can't list them). */
function FolderPicker({ provider, account, root, onPick }: { provider: CloudProviderId; account: string; root: string; onPick(f: { id: string; name: string } | null): void }) {
  const [trail, setTrail] = useState<{ id: string; name: string }[]>([]);
  const [folders, setFolders] = useState<{ id: string; name: string }[] | null>(null);
  const [error, setError] = useState('');
  const here = trail[trail.length - 1];
  useEffect(() => {
    setFolders(null);
    setError('');
    listCloudFolders(provider, here?.id || '', account)
      .then(setFolders)
      .catch((e) => (setFolders([]), setError(String(e?.message || e).replace(/^.*?\[\w+\]\s*|^Error invoking remote method '[^']+': (Error: )?/g, ''))));
  }, [here?.id]);
  return (
    <div className="gn-folders" data-testid="new-cloud-folders">
      <div className="gd-trail muted">
        <button className="link-btn" onClick={() => setTrail([])}>
          {root}
        </button>
        {trail.map((t, i) => (
          <span key={t.id}>
            <ChevronRight size={12} />
            <button className="link-btn" onClick={() => setTrail(trail.slice(0, i + 1))}>
              {t.name}
            </button>
          </span>
        ))}
        <span className="cf-grow" />
        <button className="btn sm" onClick={() => onPick(here || null)}>
          Use {here ? 'this folder' : root}
        </button>
      </div>
      <div className="gn-folder-list">
        {error ? (
          <div className="gd-empty gd-error">{error}</div>
        ) : folders === null ? (
          <div className="gd-empty">
            <Loader2 size={16} className="spin" />
          </div>
        ) : !folders.length ? (
          <div className="gd-empty muted">No folders here.</div>
        ) : (
          folders.map((f) => (
            <div key={f.id} className="gd-row">
              <span className="gd-ic">
                <Folder size={15} />
              </span>
              <button className="gd-name" onClick={() => setTrail([...trail, { id: f.id, name: f.name }])}>
                {f.name}
              </button>
              <ChevronRight size={14} className="muted" />
            </div>
          ))
        )}
      </div>
    </div>
  );
}
