// The AI's "Connect" card in the chat (Kea 0.150, connect_service in lib/askPerson.ts): when a task needs a service that
// isn't connected, the AI shows this instead of sending the person to Settings. The exact steps on the service's site,
// a button that opens the right page, what the key looks like, and a password box. The key goes from here straight to
// Kea's encrypted store; the AI hears only the connection's name.
import { useState } from 'react';
import { Check, ExternalLink, Loader2, LogIn, Plug } from 'lucide-react';
import { api } from '../../lib/api';
import { openLink } from '../../lib/openLink';
import type { ChatItem } from './assistantStore';
import { answerAsk } from '../../lib/askPerson';
import { McpPanel, PasteKey, useKeyServices } from '../connections/QuickConnect';
import { credentials } from '../../core/connect/credentials';
import { useMcpServers } from '../../core/connect/mcpServers';

export function ConnectCard({ it, tabId }: { it: ChatItem; tabId: string }) {
  const a = it.ask!;
  const c = a.connect!;
  const services = useKeyServices();
  const servers = useMcpServers((s) => s.servers);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  if (a.state !== 'waiting')
    return (
      <div className="as-ask done as-connect" data-testid="as-connect">
        <p className="as-ask-q">
          <Plug size={13} /> Connect {c.label}
        </p>
        <p className="as-ask-a">
          {a.state === 'answered' ? (
            <>
              <Check size={13} /> {a.answer}
            </>
          ) : (
            'Skipped'
          )}
        </p>
      </div>
    );
  const svc = c.service ? services.find((s) => s.id === c.service) : null;
  const done = (name: string) => answerAsk(tabId, it.id, name);
  const signIn = async () => {
    setBusy(true);
    setError('');
    try {
      const r = await credentials.oauthConnect({ preset: c.oauth, name: c.name || 'Microsoft 365' });
      if (!r?.ok) throw new Error(r?.error || 'The sign-in didn’t finish.');
      done(`“${r.value.name}” (signed in)`);
    } catch (e: any) {
      setError(String(e?.message || e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="as-ask as-connect" role="group" aria-label={`Connect ${c.label}`} data-testid="as-connect" data-connect={c.service || c.oauth || 'mcp'}>
      <p className="as-ask-q">
        <Plug size={13} /> Connect {c.label}
      </p>
      {c.why ? <p className="as-connect-why">{c.why.charAt(0).toUpperCase() + c.why.slice(1)}</p> : null}
      {c.service && svc && <PasteKey service={svc.id} name={c.name} guide autoFocus onSaved={(name) => done(`“${name}”`)} />}
      {c.service && !svc && <Loader2 size={14} className="spin" />}
      {c.mcpUrl && (
        <McpPanel
          initialUrl={c.mcpUrl}
          onConnected={(url) => {
            const s = useMcpServers.getState().servers.find((x) => x.url === url) || servers.find((x) => x.url === url);
            done(`the MCP server ${s?.name || url}${s ? ` (${s.tools.length} tools: ${s.tools.slice(0, 8).map((t) => t.name).join(', ')}${s.tools.length > 8 ? '…' : ''})` : ''}`);
          }}
        />
      )}
      {c.oauth && (
        <div className="as-connect-oauth">
          <p className="conn-note">Your browser opens Microsoft’s sign-in. Choose your account and agree to what Kea may do (read and send mail, calendar, files). A work or school account may need your IT admin to allow it.</p>
          <button className="btn primary sm" disabled={busy} onClick={signIn} data-testid="as-connect-signin">
            {busy ? <Loader2 size={14} className="spin" /> : <LogIn size={14} />} {busy ? 'Waiting for the browser…' : 'Sign in with Microsoft'}
          </button>
        </div>
      )}
      {c.site && <SiteKey c={c} onSaved={(name) => done(`“${name}”, a key for ${c.site!.host}`)} />}
      {error && <span className="qc-err">{error}</span>}
      <p className="as-connect-safe">The key goes straight into Kea’s protected store on this PC. The AI never sees it.</p>
      <button className="as-ask-skip" onClick={() => answerAsk(tabId, it.id, null)}>
        Skip
      </button>
    </div>
  );
}

/** A key for a service Kea has no guided setup for (Kea 0.167): its key page, then a password box; saved for that site only. */
function SiteKey({ c, onSaved }: { c: NonNullable<ChatItem['ask']>['connect'] & {}; onSaved(name: string): void }) {
  const site = c.site!;
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const save = async () => {
    setBusy(true);
    setError('');
    try {
      const r = await credentials.addForSite({ name: c.name || `${c.label} API key`, secret: key.trim(), host: site.host, kind: site.kind === 'header' ? 'header' : site.kind === 'query' ? 'query' : 'bearer', headerName: site.headerName, paramName: site.paramName });
      if (!r?.ok) throw new Error(r?.error || 'Kea couldn’t save it.');
      setKey('');
      onSaved(r.value.credential.name);
    } catch (e: any) {
      setError(String(e?.message || e));
    } finally {
      setBusy(false);
    }
  };
  // (Audit 2026-12-13: where the key goes is shown plainly, and a key page on another site is called out.)
  const siteOf = (u?: string) => {
    try {
      return u ? new URL(u).hostname.replace(/^www\./, '').split('.').slice(-2).join('.') : '';
    } catch {
      return '';
    }
  };
  const goesTo = site.host.split('.').slice(-2).join('.');
  const elsewhere = [site.keyPage, site.docs].map(siteOf).find((d) => d && d !== goesTo);
  return (
    <div className="as-connect-site">
      <p className="as-connect-dest">
        This key will be sent to: <b>{site.host}</b>
      </p>
      {elsewhere && (
        <p className="qc-err">
          The key page is on {elsewhere}, but the key goes to {site.host}. Only continue if you trust {site.host}.
        </p>
      )}
      <p className="conn-note">
        Get an API key from {c.label}
        {site.keyPage ? ' (Get a key opens the page)' : ''} and paste it here. Kea sends it to {site.host} and nowhere else.
      </p>
      <div className="as-connect-links">
        {site.keyPage && (
          <button className="btn sm ghost" onClick={() => openLink(site.keyPage!)}>
            <ExternalLink size={13} /> Get a key
          </button>
        )}
        {site.docs && (
          <button className="btn sm ghost" onClick={() => openLink(site.docs!)}>
            <ExternalLink size={13} /> API docs
          </button>
        )}
      </div>
      <div className="as-connect-row">
        <input className="input" type="password" autoFocus placeholder="Paste the key" value={key} onChange={(e) => setKey(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && key.trim() && void save()} />
        <button className="btn primary sm" disabled={busy || !key.trim()} onClick={() => void save()}>
          {busy ? <Loader2 size={14} className="spin" /> : <Check size={14} />} Save
        </button>
      </div>
      {error && <span className="qc-err">{error}</span>}
    </div>
  );
}
