// The Kea browser's "Sign in" card in the chat (Kea 0.185, askLogin in lib/askPerson.ts): a task needs a site Kea has
// no saved sign-in for. The person types the user name and password here; they go straight into Kea's encrypted store
// on this PC (electron/core/logins/keaBrowserLogins.cjs), and Kea fills them in on that site by itself. The AI hears only that a
// sign-in was saved. "Sign in myself" hands the site's window to the person instead.
import { useState } from 'react';
import { Check, KeyRound, Loader2 } from 'lucide-react';
import { api } from '../../lib/api';
import type { ChatItem } from './assistantStore';
import { answerAsk } from '../../lib/askPerson';
import '../connections/quick.css';

export function LoginCard({ it, tabId }: { it: ChatItem; tabId: string }) {
  const a = it.ask!;
  const l = a.login!;
  const [user, setUser] = useState('');
  const [pass, setPass] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  if (a.state !== 'waiting')
    return (
      <div className="as-ask done as-connect" data-testid="as-login">
        <p className="as-ask-q">
          <KeyRound size={13} /> Sign in to {l.site}
        </p>
        <p className="as-ask-a">{a.state === 'answered' ? <><Check size={13} /> {a.answer}</> : 'Skipped'}</p>
      </div>
    );
  const save = async () => {
    setBusy(true);
    setError('');
    try {
      const r = await api.keaBrowser!('saveLogin', { site: l.site, username: user, password: pass });
      if (!r.ok) throw new Error(r.error);
      setPass('');
      answerAsk(tabId, it.id, `saved for ${r.value.site} (${r.value.username})`);
    } catch (e: any) {
      setError(String(e?.message || e).replace(/^Error: /, ''));
    } finally {
      setBusy(false);
    }
  };
  return (
    <form
      className="as-ask as-connect"
      role="group"
      aria-label={`Sign in to ${l.site}`}
      data-testid="as-login"
      onSubmit={(e) => {
        e.preventDefault();
        if (user.trim() && pass) void save();
      }}
    >
      <p className="as-ask-q">
        <KeyRound size={13} /> Sign in to {l.site}
      </p>
      {l.why ? <p className="as-connect-why">{l.why.charAt(0).toUpperCase() + l.why.slice(1)}</p> : null}
      <input className="input sm" autoFocus autoComplete="off" placeholder="User name or email" value={user} onChange={(e) => setUser(e.target.value)} aria-label="User name or email" />
      <input className="input sm" type="password" autoComplete="new-password" placeholder="Password" value={pass} onChange={(e) => setPass(e.target.value)} aria-label="Password" />
      <div className="as-login-row">
        <button className="btn primary sm" type="submit" disabled={busy || !user.trim() || !pass} data-testid="as-login-save">
          {busy ? <Loader2 size={14} className="spin" /> : <Check size={14} />} Save and sign in
        </button>
        <button className="btn sm ghost" type="button" onClick={() => answerAsk(tabId, it.id, 'myself')}>
          Sign in myself
        </button>
      </div>
      {error && <span className="qc-err">{error}</span>}
      <p className="as-connect-safe">Saved only on this PC, in Windows’ protected store, and used only on {l.site}. The AI never sees the password. Settings → AI &amp; tools lists and removes saved sign-ins.</p>
      <button type="button" className="as-ask-skip" onClick={() => answerAsk(tabId, it.id, null)}>
        Skip
      </button>
    </form>
  );
}
