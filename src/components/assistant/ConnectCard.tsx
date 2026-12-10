// The AI's "Connect" card in the chat (Kea 0.150, connect_service in lib/askPerson.ts): when a task needs a service that
// isn't connected, the AI shows this instead of sending the person to Settings. The exact steps on the service's site,
// a button that opens the right page, what the key looks like, and a password box. The key goes from here straight to
// Kea's encrypted store; the AI hears only the connection's name.
import { useState } from 'react';
import { Check, Loader2, LogIn, Plug } from 'lucide-react';
import type { ChatItem } from './assistantStore';
import { answerAsk } from '../../lib/askPerson';
import { McpPanel, PasteKey, useKeyServices } from '../connections/QuickConnect';
import { credentials } from '../../lib/pipelines/triggerApi';
import { useMcpServers } from '../../lib/pipelines/mcpServers';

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
      {error && <span className="qc-err">{error}</span>}
      <p className="as-connect-safe">The key goes straight into Kea’s protected store on this PC. The AI never sees it.</p>
      <button className="as-ask-skip" onClick={() => answerAsk(tabId, it.id, null)}>
        Skip
      </button>
    </div>
  );
}
