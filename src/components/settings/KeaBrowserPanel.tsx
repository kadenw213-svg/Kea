// Settings → AI & tools → "Kea browser", folded away: Kea's password store (electron/core/logins/vault.cjs; site and
// user name only, passwords are never shown), removing one, and signing out of every site. Under Advanced: the sync
// between the person's PCs (vaultSync.cjs: this PC's sync code, or typing another PC's) and bringing saved passwords
// in from Chrome, Edge or Firefox (passwordImport.cjs).
import { useEffect, useState } from 'react';
import { Globe, Trash2 } from 'lucide-react';
import { api } from '../../lib/api';
import { ask, toast } from '../../store';
import { useSettings } from '../../core/settings';
import './keaBrowser.css';

type Login = { site: string; username: string; saved?: string };
type Sync = { state: 'on' | 'off' | 'signed-out' | 'needs-code' | 'error'; error: string; hasCode: boolean };

/** What the sync is doing, in one line. */
export function syncWords(s: Sync | null, on: boolean): string {
  if (!on) return 'Saved sign-ins stay on this PC only (syncing is switched off above).';
  if (!s || s.state === 'off') return s?.error || 'Saved sign-ins will sync once Kea has checked your Kea account.';
  if (s.state === 'signed-out') return 'Sign in to your Kea account to keep saved sign-ins the same on all your PCs.';
  if (s.state === 'needs-code') return 'Your Kea account already has saved sign-ins from another PC. Type that PC’s sync code here once to share them.';
  if (s.state === 'error') return `Not synced just now: ${s.error}`;
  return 'Synced with your other PCs through your Kea account, which can’t read them.';
}

/** Under Advanced: the sync code and the import. */
function Advanced({ reload }: { reload: () => void }) {
  const [sync, setSync] = useState<Sync | null>(null);
  const [code, setCode] = useState('');
  const [typed, setTyped] = useState('');
  const on = useSettings((s) => s.values['logins.sync'] !== false);
  const check = (now = false) => api.keaBrowser?.('syncStatus', { now }).then((r) => r.ok && setSync(r.value)).catch(() => {});
  useEffect(() => {
    check(true);
  }, []);
  const show = async () => {
    const r = await api.keaBrowser!('syncCode');
    if (r.ok) setCode(r.value || '');
  };
  const use = async () => {
    const r = await api.keaBrowser!('syncUseCode', { code: typed });
    if (!r.ok) return toast(r.error, 'error');
    setTyped('');
    setSync(r.value);
    reload();
    toast('This PC now shares your saved sign-ins.', 'success');
  };
  const bring = async () => {
    const r = await api.keaBrowser!('importPasswords');
    if (!r.ok) return toast(r.error, 'error');
    if (!r.value) return;
    const { added, kept, skipped, removed } = r.value;
    reload();
    toast(`${added} sign-in${added === 1 ? '' : 's'} added${kept ? `, ${kept} Kea already had` : ''}${skipped ? `, ${skipped} skipped (not a website sign-in)` : ''}. ${removed ? 'The file is in the Recycle Bin: empty it, since it holds your passwords in plain text.' : 'Delete the file now: it holds your passwords in plain text.'}`, 'success');
  };
  return (
    <details className="kb-advanced" data-testid="kea-browser-advanced">
      <summary>Advanced</summary>
      <p className="fl-help" data-testid="kea-browser-sync">
        {syncWords(sync, on)}
      </p>
      {on && sync?.state === 'needs-code' && (
        <div className="kb-row">
          <input className="input sm" value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="XXXX-XXXX-XXXX-XXXX-XXXX-XXXX" aria-label="The sync code from your other PC" spellCheck={false} />
          <button className="btn sm" disabled={typed.replace(/[\s-]/g, '').length !== 24} onClick={use}>
            Use this code
          </button>
        </div>
      )}
      {on && sync?.hasCode && (code ? <p className="kb-code">{code}</p> : <button className="btn sm ghost" onClick={show}>Show this PC’s sync code</button>)}
      {code && <p className="fl-help">Type this once on each of your other PCs, in the same place. Anyone with this code and your Kea account could read your saved sign-ins, so keep it to yourself.</p>}
      <button className="btn sm ghost" onClick={bring}>
        Bring in saved passwords from Chrome, Edge or Firefox…
      </button>
      <p className="fl-help">First export them in that browser (its saved passwords page → Export), then pick the file here. Kea moves the file to the Recycle Bin once it has read it.</p>
    </details>
  );
}

export function KeaBrowserPanel() {
  const [list, setList] = useState<Login[] | null>(null);
  const load = () => api.keaBrowser?.('logins').then((r) => setList(r.ok ? r.value : [])).catch(() => setList([]));
  useEffect(() => {
    load();
  }, []);
  if (!api.keaBrowser || !list) return null;
  const remove = async (l: Login) => {
    const r = await api.keaBrowser!('removeLogin', { site: l.site, username: l.username });
    if (!r.ok) toast(r.error, 'error');
    load();
  };
  const signOut = async () => {
    const ok = await ask('Sign out of every site in the Kea browser?', 'Kea forgets the sites it’s signed in to (their cookies). Saved sign-ins stay, so it can sign in again when a task needs it.', [
      { id: 'cancel', label: 'Cancel' },
      { id: 'out', label: 'Sign out', danger: true, primary: true }
    ]);
    if (ok !== 'out') return;
    const r = await api.keaBrowser!('signOutAll');
    toast(r.ok ? 'Signed out of every site in the Kea browser.' : r.error, r.ok ? 'success' : 'error');
  };
  return (
    <details className="settings-fold" data-testid="kea-browser-panel">
      <summary>
        <Globe size={14} /> Kea browser: saved sign-ins ({list.length})
      </summary>
      <p className="fl-help">When you ask the AI to do something on a website, it works in Kea’s own hidden browser, signed in as you. The sign-ins you type in a Kea window, and the accounts Kea opens for you, are kept here, protected by Windows on this PC. The AI never sees the passwords or the two-step codes.</p>
      {list.length ? (
        <ul className="kb-logins">
          {list.map((l) => (
            <li key={`${l.site}|${l.username}`}>
              <span>
                <b>{l.site}</b> · {l.username}
              </span>
              <button className="icon-btn sm" title={`Remove the sign-in for ${l.site}`} aria-label={`Remove the sign-in for ${l.site}`} onClick={() => remove(l)}>
                <Trash2 size={14} />
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="fl-help">None saved yet.</p>
      )}
      <button className="btn sm ghost" onClick={signOut}>
        Sign out of every site
      </button>
      <Advanced reload={load} />
    </details>
  );
}
