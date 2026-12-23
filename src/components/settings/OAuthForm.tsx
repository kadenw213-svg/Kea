// Settings → Connections → "Sign in with a service" (Kea 0.138): choose a service (Microsoft 365, HubSpot,
// Dropbox, GitHub, Zoom, or another one), paste your own app's client id where the service needs one, and sign in in
// your browser. The tokens stay in the main process (electron/core/connect/credentials.cjs, electron/core/connect/oauth.cjs).
import { useEffect, useState } from 'react';
import { Loader2, LogIn } from 'lucide-react';
import { toast } from '../../store';
import { credentials, must, type Credential, type OAuthPreset } from '../../core/connect/credentials';

export function OAuthForm({ again, preset: start, onDone, onCancel }: { again?: Credential; /** Open on this preset (the Connections box). */ preset?: string; onDone: () => void; onCancel: () => void }) {
  const [presets, setPresets] = useState<OAuthPreset[]>([]);
  const [preset, setPreset] = useState(again?.oauth?.preset || start || 'microsoft');
  const [name, setName] = useState(again?.name || '');
  const [clientId, setClientId] = useState(again?.oauth?.clientId || '');
  const [clientSecret, setClientSecret] = useState('');
  const [scopes, setScopes] = useState(again?.oauth?.scopes || '');
  const [authUrl, setAuthUrl] = useState(again?.oauth?.authUrl || '');
  const [tokenUrl, setTokenUrl] = useState(again?.oauth?.tokenUrl || '');
  const [hosts, setHosts] = useState(again?.allowedHosts.join(', ') || '');
  const [more, setMore] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    must(credentials.oauthPresets())
      .then((l) => setPresets(l || []))
      .catch(() => setPresets([]));
  }, []);
  const p = presets.find((x) => x.id === preset);
  // (A new choice of service fills in its addresses, what it may do and its websites.)
  useEffect(() => {
    if (!p || again) return;
    setScopes(p.scopes);
    setAuthUrl(p.authUrl);
    setTokenUrl(p.tokenUrl);
    setHosts(p.hosts.join(', '));
    if (!name || presets.some((x) => x.label.split(' (')[0] === name)) setName(p.id === 'custom' ? '' : p.label.split(' (')[0]);
  }, [preset, presets.length]);
  const custom = preset === 'custom';
  const go = async () => {
    setBusy(true);
    try {
      await must(
        credentials.oauthConnect(
          again && !more && preset === again.oauth?.preset
            ? { id: again.id, name }
            : { ...(again ? { id: again.id } : {}), name, preset, clientId, clientSecret, scopes, authUrl, tokenUrl, allowedHosts: hosts }
        )
      );
      toast('Signed in. Kea keeps the sign-in on this PC and renews it by itself.', 'success');
      onDone();
    } catch (e: any) {
      toast(String(e?.message || e), 'error');
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="pl-form" data-testid="pl-oauth-form">
      <div className="pl-two">
        <label className="fl-field">
          <span className="fl-label">Service</span>
          <select className="select" value={preset} onChange={(e) => setPreset(e.target.value)} disabled={busy}>
            {presets.map((x) => (
              <option key={x.id} value={x.id}>
                {x.label}
              </option>
            ))}
          </select>
        </label>
        <label className="fl-field">
          <span className="fl-label">Name</span>
          <input className="input" value={name} placeholder="e.g. Work Outlook" onChange={(e) => setName(e.target.value)} />
        </label>
      </div>
      {p?.help && (
        <span className="pl-sub">
          {p.help}
          {p.setupUrl && (
            <>
              {' '}
              <a href={p.setupUrl} target="_blank" rel="noreferrer" data-testid="pl-oauth-setup">
                Open the setup page
              </a>
            </>
          )}
        </span>
      )}
      {(!p?.builtIn || more || custom) && (
        <div className="pl-two">
          <label className="fl-field">
            <span className="fl-label">Client id{p?.builtIn ? ' (optional)' : ''}</span>
            <input className="input" value={clientId} placeholder={p?.builtIn ? 'Kea’s own app' : 'From the service’s developer console'} onChange={(e) => setClientId(e.target.value)} data-testid="pl-oauth-client" />
          </label>
          {(p?.needsSecret || custom || more) && (
            <label className="fl-field">
              <span className="fl-label">Client secret{p?.needsSecret ? '' : ' (if it has one)'}</span>
              <input className="input" type="password" value={clientSecret} placeholder={again ? 'Leave empty to keep the old one' : ''} onChange={(e) => setClientSecret(e.target.value)} />
            </label>
          )}
        </div>
      )}
      {p?.clientHelp && (more || !p.builtIn) && <span className="pl-sub">{p.clientHelp}</span>}
      {(custom || more) && (
        <>
          <div className="pl-two">
            <label className="fl-field">
              <span className="fl-label">Sign-in address</span>
              <input className="input" value={authUrl} placeholder="https://…/authorize" onChange={(e) => setAuthUrl(e.target.value)} data-testid="pl-oauth-auth" />
            </label>
            <label className="fl-field">
              <span className="fl-label">Token address</span>
              <input className="input" value={tokenUrl} placeholder="https://…/token" onChange={(e) => setTokenUrl(e.target.value)} data-testid="pl-oauth-token" />
            </label>
          </div>
          <div className="pl-two">
            <label className="fl-field">
              <span className="fl-label">What Kea may do (scopes)</span>
              <input className="input" value={scopes} placeholder="Separated by spaces" onChange={(e) => setScopes(e.target.value)} />
            </label>
            <label className="fl-field">
              <span className="fl-label">Only for these websites</span>
              <input className="input" value={hosts} placeholder="e.g. api.example.com" onChange={(e) => setHosts(e.target.value)} data-testid="pl-oauth-hosts" />
            </label>
          </div>
        </>
      )}
      {!custom && (
        <button className="link-btn" onClick={() => setMore(!more)}>
          {more ? 'Fewer settings' : 'Advanced'}
        </button>
      )}
      <span className="pl-sub">Your browser opens to sign in. Kea never sees your password, keeps the sign-in encrypted on this PC, sends it only to {hosts || 'the service’s own websites'}, and renews it by itself.</span>
      <div className="fl-ask-actions">
        <button className="btn sm ghost" onClick={onCancel} disabled={busy}>
          Cancel
        </button>
        <button className="btn primary sm" onClick={go} disabled={busy || !name.trim()} data-testid="pl-oauth-go">
          {busy ? <Loader2 size={14} className="spin" /> : <LogIn size={14} />} {busy ? 'Waiting for the browser…' : again ? 'Sign in again' : 'Sign in'}
        </button>
      </div>
    </div>
  );
}
