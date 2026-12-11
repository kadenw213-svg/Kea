// New Google Doc, Sheet, Slides or Form (Kea 0.159), from Home's New row, the title bar's + and the File menu. The
// file is made in Google Drive (My Drive, or a folder chosen here), so everyone it's shared with sees it. Docs, Sheets
// and Slides open in Kea's editors and every save goes back to Drive; a Form opens in Google's form editor in the
// browser (Kea has no form editor). Not connected: the dialog offers to connect first (lib/google.ts connectDrive).
import { useEffect, useRef, useState, type ReactElement } from 'react';
import { createPortal } from 'react-dom';
import { create } from 'zustand';
import { ChevronRight, FileText, Folder, ListChecks, Loader2, Presentation, Sheet, X } from 'lucide-react';
import { api, type DriveEntry, type GoogleNewKind } from '../../lib/api';
import { connectDrive, createGoogleFile, GOOGLE_NEW, googleNewLabel } from '../../lib/google';
import { DriveLogo } from './DriveLogo';

export const useNewGoogle = create<{ kind: GoogleNewKind | null }>(() => ({ kind: null }));
/** Open the New Google file dialog on one kind. */
export const newGoogleFile = (kind: GoogleNewKind) => useNewGoogle.setState({ kind });

const ICON: Record<GoogleNewKind, (size: number) => ReactElement> = {
  doc: (s) => <FileText size={s} color="#8ab4f8" />,
  sheet: (s) => <Sheet size={s} color="#81c995" />,
  slides: (s) => <Presentation size={s} color="#fcad70" />,
  form: (s) => <ListChecks size={s} color="#c58af9" />
};

/** "Google Drive" and its four New items, for any New menu (each closes the menu first). */
export function GoogleNewItems({ close }: { close(): void }) {
  return (
    <>
      <div className="menu-title gn-menu-title">
        <DriveLogo id="gdrive" size={13} /> Google Drive
      </div>
      {GOOGLE_NEW.map((k) => (
        <button key={k.kind} className="menu-item" data-testid={`new-google-${k.kind}`} onClick={() => (close(), newGoogleFile(k.kind))} title={k.kind === 'form' ? 'Made in your Google Drive; opens in Google’s form editor' : 'Made in your Google Drive; edit it here and saves go back to Drive'}>
          {ICON[k.kind](16)} {k.label}
        </button>
      ))}
    </>
  );
}

type Status = { configured: boolean; signedIn: boolean; email: string | null; picker?: boolean } | null;

export function NewGoogleDialog() {
  const kind = useNewGoogle((s) => s.kind);
  return kind ? <Dialog key="gn" start={kind} /> : null;
}

function Dialog({ start }: { start: GoogleNewKind }) {
  const [kind, setKind] = useState<GoogleNewKind>(start);
  const [name, setName] = useState('');
  const [st, setSt] = useState<Status>(null);
  const [folder, setFolder] = useState<{ id: string; name: string } | null>(null);
  const [choosing, setChoosing] = useState(false);
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const close = () => useNewGoogle.setState({ kind: null });

  const refresh = () =>
    api.google
      .status()
      .then(setSt)
      .catch(() => setSt({ configured: false, signedIn: false, email: null }));
  useEffect(() => {
    refresh();
    input.current?.focus();
    const k = (e: KeyboardEvent) => e.key === 'Escape' && close();
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, []);

  const connect = async () => {
    setBusy(true);
    await connectDrive();
    await refresh();
    setBusy(false);
  };
  const make = async () => {
    if (!st?.signedIn || busy) return;
    setBusy(true);
    const ok = await createGoogleFile(kind, name.trim(), folder?.id || '');
    setBusy(false);
    if (ok) close();
  };
  const label = googleNewLabel(kind);
  const ready = !!st?.signedIn && st.configured;

  return createPortal(
    <div className="scrim" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className="dialog gn-dialog" role="dialog" aria-label={`New ${label}`} data-testid="new-google-dialog">
        <div className="gn-head">
          <DriveLogo id="gdrive" size={18} />
          <h2>New {label}</h2>
          <span className="cf-grow" />
          <button className="icon-btn sm" title="Close" onClick={close}>
            <X size={15} />
          </button>
        </div>

        <div className="gn-kinds" role="radiogroup" aria-label="Kind of file">
          {GOOGLE_NEW.map((k) => (
            <button key={k.kind} role="radio" aria-checked={kind === k.kind} className={`gn-kind ${kind === k.kind ? 'on' : ''}`} onClick={() => setKind(k.kind)}>
              {ICON[k.kind](15)} {k.label.replace('Google ', '')}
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
          placeholder={`Untitled ${label}`}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && make()}
        />

        <span className="field-label gn-where-label">In</span>
        <div className="gn-where">
          <span className="gn-chip" title={folder ? folder.name : 'My Drive'}>
            <Folder size={14} /> {folder ? folder.name : 'My Drive'}
          </span>
          {ready && !st?.picker && (
            <button className="link-btn" onClick={() => setChoosing(!choosing)}>
              {choosing ? 'Done' : 'Choose a folder…'}
            </button>
          )}
          {folder && (
            <button className="link-btn" onClick={() => setFolder(null)}>
              Back to My Drive
            </button>
          )}
        </div>
        {ready && st?.picker && <div className="muted small gn-note">It goes in My Drive. You can move it to another folder in Google Drive.</div>}
        {choosing && ready && <FolderPicker onPick={(f) => (setFolder(f), setChoosing(false))} />}

        <div className="gn-note muted small" data-testid="new-google-note">
          {kind === 'form'
            ? 'Forms open in Google’s form editor in your browser. Kea doesn’t edit forms itself.'
            : 'It opens here in Kea, and every save goes back to Google Drive, so everyone it’s shared with sees the changes.'}
        </div>

        {st && !st.configured && <div className="gn-notice">Google Drive isn’t available in this copy of Kea.</div>}
        {st && st.configured && !st.signedIn && (
          <div className="gn-notice">
            <span>Connect Google Drive so Kea can make files there.</span>
            <button className="btn sm" disabled={busy} onClick={connect} data-testid="new-google-connect">
              Connect Google Drive
            </button>
          </div>
        )}

        <div className="dialog-actions">
          <button className="btn" onClick={close}>
            Cancel
          </button>
          <button className="btn primary" disabled={!ready || busy} onClick={make} data-testid="new-google-create">
            {busy && ready ? <Loader2 size={14} className="spin" /> : null} {kind === 'form' ? 'Make and open in browser' : 'Make and open'}
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}

/** My Drive's folders, to choose where the new file goes (a whole-Drive connection only; drive.file can't list them). */
function FolderPicker({ onPick }: { onPick(f: { id: string; name: string } | null): void }) {
  const [trail, setTrail] = useState<{ id: string; name: string }[]>([]);
  const [folders, setFolders] = useState<DriveEntry[] | null>(null);
  const [error, setError] = useState('');
  const here = trail[trail.length - 1];
  useEffect(() => {
    if (!api.google.list) return setError('This copy of Kea can’t browse Google Drive.');
    setFolders(null);
    api.google
      .list({ view: 'my', folderId: here?.id || '' })
      .then((r) => setFolders(r.files.filter((f) => f.kind === 'folder')))
      .catch((e) => (setFolders([]), setError(String(e?.message || e).replace(/^.*?\[\w+\]\s*|^Error invoking remote method '[^']+': (Error: )?/g, ''))));
  }, [here?.id]);
  return (
    <div className="gn-folders" data-testid="new-google-folders">
      <div className="gd-trail muted">
        <button className="link-btn" onClick={() => setTrail([])}>
          My Drive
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
          Use {here ? 'this folder' : 'My Drive'}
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
