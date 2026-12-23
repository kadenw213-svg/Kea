// The connection doctor (Kea 0.150, electron/core/connect/doctor.cjs): one button that tests every saved key, sign-in,
// webhook, MCP server and own-AI connection, and lists each with its state in plain words and the fix one click away:
// paste a new key (with the guided steps), sign in again, connect the MCP server again, or refresh its tools.
import { useState } from 'react';
import { AlertTriangle, Check, CircleHelp, Loader2, RefreshCw, Stethoscope, X } from 'lucide-react';
import { credentials, type DoctorResult } from '../../core/connect/credentials';
import { useMcpServers } from '../../core/connect/mcpServers';
import { PasteKey } from './QuickConnect';
import { toast } from '../../store';

const GROUP: Record<DoctorResult['group'], string> = { keys: 'Keys', signins: 'Sign-ins', webhooks: 'Chat webhooks', mcp: 'MCP servers', ai: 'Your own AI' };
const ORDER: DoctorResult['group'][] = ['ai', 'keys', 'signins', 'mcp', 'webhooks'];

export function Doctor({ onOpen, onChanged }: { onOpen?: (key: string) => void; onChanged?: () => void }) {
  const [busy, setBusy] = useState(false);
  const [results, setResults] = useState<DoctorResult[] | null>(null);
  const [error, setError] = useState('');
  const [fixing, setFixing] = useState<string | null>(null);
  const [working, setWorking] = useState('');
  const saveServer = useMcpServers((s) => s.save);
  const servers = useMcpServers((s) => s.servers);
  const run = async () => {
    setBusy(true);
    setError('');
    try {
      const r = await credentials.doctor();
      if (!r?.ok) throw new Error(r?.error || 'Kea couldn’t check the connections.');
      setResults(r.value);
    } catch (e: any) {
      setError(String(e?.message || e));
    } finally {
      setBusy(false);
    }
  };
  const fix = async (r: DoctorResult) => {
    const f = r.fix;
    if (!f) return;
    if (f.kind === 'replace-key') return setFixing(fixing === r.key ? null : r.key);
    if (f.kind === 'open-ai') return onOpen?.(`ai-own:${f.id}`);
    if (f.kind === 'retry') return run();
    setWorking(r.key);
    try {
      if (f.kind === 'sign-in') {
        const x = await credentials.oauthConnect({ id: f.id });
        if (!x?.ok) throw new Error(x?.error || 'The sign-in didn’t finish.');
        toast(`Signed in to ${r.name} again.`, 'success');
      } else if (f.kind === 'refresh-mcp' || f.kind === 'reconnect-mcp') {
        const s = servers.find((x) => x.url === f.url);
        const x = await credentials.mcpConnect({ url: f.url!, ...(f.kind === 'refresh-mcp' && s?.connection ? { connection: s.connection } : {}) });
        if (!x?.ok) throw new Error(x?.error || 'Kea couldn’t connect to that server.');
        saveServer({ url: x.value.url, name: s?.name || x.value.server?.name || r.name, connection: x.value.connection, tools: x.value.tools });
        toast(`${r.name}: ${x.value.tools.length} tools ready.`, 'success');
      }
      onChanged?.();
      await run();
    } catch (e: any) {
      toast(String(e?.message || e), 'error');
    } finally {
      setWorking('');
    }
  };
  const counts = results ? { ok: results.filter((r) => r.state === 'ok').length, bad: results.filter((r) => r.state === 'problem').length, un: results.filter((r) => r.state === 'unchecked').length } : null;
  const fixWord = (r: DoctorResult) => ({ 'replace-key': r.group === 'webhooks' ? 'Paste the new address' : 'Paste a new key', 'sign-in': 'Sign in again', 'reconnect-mcp': 'Connect again', 'refresh-mcp': 'Refresh tools', 'open-ai': 'Open it', retry: 'Try again', none: '' })[r.fix!.kind];
  return (
    <div className="conn-doctor" data-testid="conn-doctor">
      <div className="conn-doctor-head">
        <Stethoscope size={16} />
        <span className="conn-doctor-title">
          {counts ? (
            <>
              {counts.bad ? `${counts.bad} need${counts.bad === 1 ? 's' : ''} a fix` : 'Everything Kea could test works'}
              <span className="conn-doctor-sub">
                {counts.ok} working{counts.un ? ` · ${counts.un} can’t be tested for free` : ''}
              </span>
            </>
          ) : (
            'Check that every connection works'
          )}
        </span>
        <button className={`btn sm ${results ? '' : 'primary'}`} disabled={busy} onClick={run} data-testid="conn-doctor-run">
          {busy ? <Loader2 size={14} className="spin" /> : results ? <RefreshCw size={13} /> : null} {busy ? 'Checking…' : results ? 'Check again' : 'Check all connections'}
        </button>
        {results && (
          <button className="icon-btn sm" title="Close" onClick={() => setResults(null)}>
            <X size={14} />
          </button>
        )}
      </div>
      {error && <span className="qc-err">{error}</span>}
      {results && !results.length && <p className="conn-note">There’s nothing saved to check yet: no keys, sign-ins, webhooks or MCP servers.</p>}
      {results &&
        ORDER.map((g) => {
          const list = results.filter((r) => r.group === g).sort((a, b) => (a.state === 'problem' ? -1 : 0) - (b.state === 'problem' ? -1 : 0));
          if (!list.length) return null;
          return (
            <div key={g} className="conn-doctor-group">
              <div className="conn-cat">{GROUP[g]}</div>
              {list.map((r) => (
                <div key={r.key} className={`conn-doctor-row ${r.state}`} data-doctor={r.name} data-state={r.state}>
                  <span className="conn-doctor-ico">{r.state === 'ok' ? <Check size={14} className="conn-ok" /> : r.state === 'problem' ? <AlertTriangle size={14} className="conn-warn" /> : <CircleHelp size={14} />}</span>
                  <span className="conn-doctor-txt">
                    <b>{r.name}</b>
                    <span>{r.words}</span>
                  </span>
                  {r.fix && r.fix.kind !== 'none' && !(r.fix.soft && r.state !== 'problem') && (
                    <button className={`btn sm ${r.state === 'problem' ? 'primary' : ''}`} disabled={working === r.key} onClick={() => fix(r)}>
                      {working === r.key ? <Loader2 size={14} className="spin" /> : null} {fixWord(r)}
                    </button>
                  )}
                  {fixing === r.key && r.fix?.service && (
                    <div className="conn-doctor-fix">
                      <PasteKey
                        service={r.fix.service}
                        name={r.name}
                        guide
                        autoFocus
                        onSaved={() => {
                          setFixing(null);
                          onChanged?.();
                          run();
                        }}
                      />
                    </div>
                  )}
                </div>
              ))}
            </div>
          );
        })}
    </div>
  );
}
