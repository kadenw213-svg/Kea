// The AI's "Connect" card in the chat (connect_service in lib/askPerson.ts): a task needs a service that isn't
// connected, so Kea connects it, in its own browser window, starting at once (core/connect/ConnectRun.tsx). The card
// shows one short line of what Kea is doing, or the one thing it is waiting on the person for. The key goes straight
// to Kea's encrypted store; the AI hears only the connection's name.
import { Check, Plug } from 'lucide-react';
import type { ChatItem } from './store';
import { answerAsk } from '../../lib/askPerson';
import { KeyBox } from '../../components/connections/QuickConnect';
import { SiteKeyBox } from '../../components/connections/ConnectInPlace';
import { ConnectRun } from '../connect/ConnectRun';
import type { ConnectInput, ConnectResult } from '../connect/connectFlow';

// (A card drawn again while its run is under way doesn't start a second one.)
const started = new Set<string>();

export function ConnectCard({ it, tabId }: { it: ChatItem; tabId: string }) {
  const a = it.ask!;
  const c = a.connect!;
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
  const done = (name: string) => answerAsk(tabId, it.id, name);
  const input: ConnectInput = { ...(c.service ? { service: c.service } : c.mcpUrl ? { mcpUrl: c.mcpUrl } : c.oauth ? { oauth: c.oauth } : { site: c.site, label: c.label }), ...(c.name ? { name: c.name } : {}), ...(c.why ? { why: c.why } : {}) };
  const said = (r: ConnectResult & { ok: true }) => {
    if (r.mcp) return done(`the MCP server ${r.mcp.name} (${r.mcp.tools.length} tools: ${r.mcp.tools.slice(0, 8).map((t: any) => t.name).join(', ')}${r.mcp.tools.length > 8 ? '…' : ''})`);
    done(`“${r.connection}”${r.route === 'oauth' ? ' (signed in)' : c.site ? `, a key for ${c.site.host}` : ''}`);
  };
  const auto = !started.has(it.id);
  started.add(it.id);
  const byHand = c.service ? <KeyBox service={c.service} name={c.name} autoFocus onSaved={(name) => done(`“${name}”`)} /> : c.site ? <SiteKeyBox name={c.name || `${c.label} API key`} host={c.site.host} authType={c.site.kind} headerName={c.site.headerName} paramName={c.site.paramName} onSaved={(name) => done(`“${name}”, a key for ${c.site!.host}`)} /> : undefined;
  return (
    <div className="as-ask as-connect" role="group" aria-label={`Connect ${c.label}`} data-testid="as-connect" data-connect={c.service || c.oauth || (c.mcpUrl ? 'mcp' : 'site')}>
      <p className="as-ask-q">
        <Plug size={13} /> Connect {c.label}
      </p>
      {c.why ? <p className="as-connect-why">{c.why.charAt(0).toUpperCase() + c.why.slice(1)}</p> : null}
      <ConnectRun input={input} label={c.label} autoStart={auto} onDone={said} byHand={byHand} />
      <button className="as-ask-skip" onClick={() => answerAsk(tabId, it.id, null)}>
        Skip
      </button>
    </div>
  );
}
