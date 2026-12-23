// Settings → AI & tools → "Kea browser" (Kea 0.185), folded away: Kea's password vault on this PC (electron/core/logins/
// vault.cjs; site and user name only, passwords are never shown), removing one, and signing out of every site.
import { useEffect, useState } from 'react';
import { Globe, Trash2 } from 'lucide-react';
import { api } from '../../lib/api';
import { ask, toast } from '../../store';
import './keaBrowser.css';

type Login = { site: string; username: string; saved?: string };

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
      <p className="fl-help">When you ask the AI to do something on a website, it works in Kea’s own hidden browser, signed in as you. The sign-ins you type in a Kea window, and the accounts Kea opens for you when it connects a service, are kept here, on this PC only, in Windows’ protected store. The AI never sees the passwords.</p>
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
    </details>
  );
}
