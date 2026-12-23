// Connect in place (Kea 0.150): where a step needs a connection that isn't on this PC, it offers "Connect" right there,
// and the step carries on with it, no trip to Settings.
//   - SiteConnect: an HTTP step (or a saved API) names a saved sign-in that isn't here: Connect opens a Kea window on
//     that site and Kea gets a key itself (core/connect/ConnectRun.tsx), saved under that name for the step's own site
//     only. Typing a key in is the quiet fallback (SiteKeyBox, credentials:add-for-site). A key Kea recognizes (an
//     OpenAI key, a Notion token…) is saved for that service, with its check and its own sites.
//   - McpConnect: an MCP step's server isn't connected: Connect finds its tools (signing in, in a Kea window, when the
//     server asks) and fills in the step's sign-in.
// The key goes straight to the main process; nothing comes back but names and plain words.
import { useEffect, useState } from 'react';
import { Check, KeyRound, Loader2, Plug } from 'lucide-react';
import { credentials } from '../../core/connect/credentials';
import { mcpKeyOf, useMcpServers } from '../../core/connect/mcpServers';
import { useSavedConnections } from './QuickConnect';
import { ConnectRun } from '../../core/connect/ConnectRun';
import { toast } from '../../store';

const hostOf = (u: string) => {
  try {
    return new URL(String(u || '').replace(/\{\{[^}]*\}\}/g, 'x')).hostname.toLowerCase();
  } catch {
    return '';
  }
};

export function SiteConnect({ name, url, authType = 'bearer', headerName, paramName, onSaved }: { name: string; url: string; authType?: string; headerName?: string; paramName?: string; onSaved?: (name: string) => void }) {
  const [saved, reload] = useSavedConnections();
  const [open, setOpen] = useState(false);
  const host = hostOf(url);
  const n = name.trim();
  if (!n || saved == null) return null;
  const has = saved.find((c) => c.name.toLowerCase() === n.toLowerCase());
  if (has)
    return (
      <span className="qc-inline ok" data-testid="site-connect">
        <Check size={12} className="conn-ok" /> “{has.name}” is connected{has.allowedHosts?.length ? ` (for ${has.allowedHosts.join(', ')})` : ''}
      </span>
    );
  const kept = (nm: string) => {
    setOpen(false);
    reload();
    onSaved?.(nm);
  };
  return (
    <div className="qc-inline" data-testid="site-connect">
      {!open ? (
        <span className="qc-inline-row">
          <span>No “{n}” on this PC yet.</span>
          <button className="btn sm primary" onClick={() => setOpen(true)} disabled={!host} title={host ? '' : 'Type the address first'} data-testid="site-connect-open">
            Connect
          </button>
        </span>
      ) : (
        <ConnectRun
          input={{ site: { host, kind: authType, headerName, paramName }, label: host.replace(/^(api|www)\./, ''), name: n }}
          label={host}
          autoStart
          onDone={(r) => (toast(r.words, 'success'), kept(r.connection))}
          byHand={<SiteKeyBox name={n} host={host} authType={authType} headerName={headerName} paramName={paramName} onSaved={kept} />}
        />
      )}
    </div>
  );
}

/** A key for one site, typed in by hand: saved under `name`, for `host` only. */
export function SiteKeyBox({ name: n, host, authType = 'bearer', headerName, paramName, onSaved }: { name: string; host: string; authType?: string; headerName?: string; paramName?: string; onSaved?: (name: string) => void }) {
  const [secret, setSecret] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const save = async () => {
    setBusy(true);
    setError('');
    try {
      const kind = ['bearer', 'key', 'header', 'query', 'basic'].includes(authType) ? authType : 'bearer';
      const r = await credentials.addForSite({ name: n, secret: secret.trim(), host, kind: kind as any, ...(kind === 'header' && headerName ? { headerName } : {}), ...(kind === 'query' && paramName ? { paramName } : {}) });
      if (!r?.ok) return setError(r?.error || 'Kea couldn’t save it.');
      setSecret('');
      toast(`${r.value.credential.name} connected. ${r.value.note}`.trim(), 'success');
      onSaved?.(r.value.credential.name);
    } catch (e: any) {
      setError(String(e?.message || e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="qc-paste">
      <div className="qc-row">
        <KeyRound size={15} className="qc-ico" />
        <input className="input" type="password" autoComplete="off" spellCheck={false} autoFocus placeholder={authType === 'basic' ? 'user:password' : `Paste the key for ${host}`} value={secret} onChange={(e) => setSecret(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && secret.trim() && !busy && save()} aria-label="Key to connect" />
        <button className="btn primary sm" disabled={!secret.trim() || busy} onClick={save} data-testid="site-connect-save">
          {busy ? <Loader2 size={14} className="spin" /> : null} Save
        </button>
      </div>
      <span className="qc-help">Saved as “{n}”, only for {host || 'this step’s site'}, protected by Windows. The pipeline file never holds it.</span>
      {error && <span className="qc-err">{error}</span>}
    </div>
  );
}

/** An MCP step whose server isn't connected yet: Connect, then the step's sign-in is filled in. */
export function McpConnect({ url, connection, onConnected }: { url: string; connection: string; onConnected: (connection: string) => void }) {
  const servers = useMcpServers((s) => s.servers);
  const saveServer = useMcpServers((s) => s.save);
  const [busy, setBusy] = useState(false);
  const [needsKey, setNeedsKey] = useState(false);
  const [key, setKey] = useState('');
  const [error, setError] = useState('');
  const [valid, setValid] = useState(false);
  useEffect(() => {
    try {
      const u = new URL(url);
      setValid(/^https?:$/.test(u.protocol));
    } catch {
      setValid(false);
    }
  }, [url]);
  if (!valid) return null;
  const known = servers.find((s) => mcpKeyOf(s.url) === mcpKeyOf(url));
  if (known)
    return (
      <span className="qc-inline ok" data-testid="mcp-connect">
        <Check size={12} className="conn-ok" /> {known.name} is connected · {known.tools.length} tools{known.connection ? ` · signs in as “${known.connection}”` : ''}
        {known.connection && known.connection !== connection && (
          <button className="btn link sm" onClick={() => onConnected(known.connection)}>
            Use its sign-in
          </button>
        )}
      </span>
    );
  const go = async () => {
    setBusy(true);
    setError('');
    try {
      const r = await credentials.mcpConnect({ url, ...(key.trim() ? { key: key.trim() } : {}), ...(connection && !key.trim() ? { connection } : {}) });
      if (!r?.ok) {
        setNeedsKey(!!r?.needsKey);
        return setError(r?.error || 'Kea couldn’t connect to that server.');
      }
      saveServer({ url: r.value.url, name: r.value.server?.name || new URL(r.value.url).hostname, connection: r.value.connection, tools: r.value.tools });
      setKey('');
      setNeedsKey(false);
      onConnected(r.value.connection);
      toast(`${r.value.server?.name || 'The server'}: ${r.value.tools.length} tools ready.`, 'success');
    } catch (e: any) {
      setError(String(e?.message || e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="qc-inline" data-testid="mcp-connect">
      <span className="qc-inline-row">
        <span>This server isn’t connected on this PC yet.</span>
        {!needsKey && (
          <button className="btn sm primary" disabled={busy} onClick={go} data-testid="mcp-connect-go">
            {busy ? <Loader2 size={14} className="spin" /> : <Plug size={13} />} Connect
          </button>
        )}
      </span>
      {needsKey && (
        <div className="qc-row">
          <KeyRound size={15} className="qc-ico" />
          <input className="input" type="password" autoComplete="off" autoFocus placeholder="Paste the server’s API key" value={key} onChange={(e) => setKey(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && key.trim() && go()} aria-label="Server key" />
          <button className="btn primary sm" disabled={!key.trim() || busy} onClick={go}>
            Connect
          </button>
        </div>
      )}
      {error && <span className="qc-err">{error}</span>}
    </div>
  );
}
