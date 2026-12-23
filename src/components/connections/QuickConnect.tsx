// Connections, the quick way (Kea 0.143): every key a pipeline can use in one place, and connecting with as little as
// possible to do.
// - PasteKey: paste any key; Kea says which service it's for (from its shape, in the main process), checks it with the
//   service's free call and saves it under the name the steps look for ("ElevenLabs key"), only for that service's
//   addresses. When Kea can't tell, the person picks the service. Used in Connections, and inline in a step that's
//   missing its key (InlineConnect).
// - KeysPanel: the services by kind (AI, Creator tools, Apps, Chat channels), each Connected or with "Paste key" and
//   "Get a key".
// - McpPanel: an MCP server by its address or from a short list; Kea finds its tools and signs in through the browser
//   when the server asks. Its tools then show in the step list (core/connect/mcpServers.ts).
// Keys never come back to the page: the inputs are password fields, and only names and plain words come back.
import { useEffect, useMemo, useState } from 'react';
import { Check, ExternalLink, KeyRound, Loader2, Plug, Trash2 } from 'lucide-react';
import { credentials, must, type Credential, type KeyService } from '../../core/connect/credentials';
import { toolLabel, useMcpServers } from '../../core/connect/mcpServers';
import { toast } from '../../store';
import './quick.css';

const GROUPS: { id: KeyService['group']; label: string }[] = [
  { id: 'create', label: 'Creator tools' },
  { id: 'ai', label: 'AI' },
  { id: 'apps', label: 'Apps' },
  { id: 'chat', label: 'Chat channels' }
];

let servicesCache: KeyService[] | null = null;
export function useKeyServices(): KeyService[] {
  const [list, setList] = useState<KeyService[]>(servicesCache || []);
  useEffect(() => {
    if (servicesCache) return;
    credentials
      .services()
      .then((r) => r?.ok && ((servicesCache = r.value), setList(r.value)))
      .catch(() => {});
  }, []);
  return list;
}
export function useSavedConnections(): [Credential[] | null, () => void] {
  const [list, setList] = useState<Credential[] | null>(null);
  const load = () =>
    credentials
      .list()
      .then((r) => setList(r?.ok ? r.value : []))
      .catch(() => setList([]));
  useEffect(() => {
    load();
  }, []);
  return [list, load];
}
/** Whether a text pasted in a search box is worth treating as a key (long, no spaces), a webhook or an MCP address. */
export const looksPasteable = (t: string) => {
  const s = String(t || '').trim();
  return (/^\S{20,}$/.test(s) && !/^[a-z]+$/i.test(s)) || /^https:\/\/\S+$/.test(s);
};

/**
 * Paste a key and save it. `service`: fixed (a step that needs that service's key). `onSaved` gets the connection's
 * name. `onMcp`: the text was an MCP server's address.
 */
export function PasteKey({ service, name, initial = '', onSaved, onMcp, autoFocus, guide = false }: { service?: string; name?: string; initial?: string; onSaved?: (name: string) => void; onMcp?: (url: string) => void; autoFocus?: boolean; guide?: boolean }) {
  const services = useKeyServices();
  const [secret, setSecret] = useState(initial);
  const [what, setWhat] = useState<{ kind: string; candidates: { id: string; name: string; sure: boolean }[] } | null>(null);
  const [pick, setPick] = useState(service || '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const fixed = service ? services.find((s) => s.id === service) : null;
  useEffect(() => {
    setError('');
    const t = secret.trim();
    if (!t || service) return setWhat(null);
    let live = true;
    const id = setTimeout(() => {
      credentials
        .recognize(t)
        .then((r) => {
          if (!live || !r?.ok) return;
          setWhat(r.value);
          const sure = r.value.candidates.filter((c) => c.sure);
          setPick(sure.length === 1 ? sure[0].id : r.value.candidates[0]?.id || '');
        })
        .catch(() => {});
    }, 150);
    return () => {
      live = false;
      clearTimeout(id);
    };
  }, [secret, service]);
  const chosen = services.find((s) => s.id === pick);
  const isMcp = what?.kind === 'mcp';
  const save = async () => {
    if (isMcp) return onMcp?.(secret.trim());
    setBusy(true);
    setError('');
    try {
      const r = await credentials.quickAdd({ secret: secret.trim(), ...(pick ? { service: pick } : {}), ...(name ? { name } : {}) });
      if (!r?.ok) {
        if (r?.mcp) return onMcp?.(secret.trim());
        setError(r?.error || 'Kea couldn’t save it.');
        return;
      }
      setSecret('');
      setWhat(null);
      toast(`${r.value.credential.name} connected.${r.value.note ? ` ${r.value.note}` : ''}`, 'success');
      onSaved?.(r.value.credential.name);
    } catch (e: any) {
      setError(String(e?.message || e));
    } finally {
      setBusy(false);
    }
  };
  // What Kea thinks it is, in plain words.
  const said = fixed
    ? ''
    : isMcp
      ? 'That’s an MCP server’s address: Kea will find its tools.'
      : what?.kind === 'address'
        ? `That’s a ${chosen?.name || 'chat channel'} web address.`
        : what && what.candidates.some((c) => c.sure)
          ? `Looks like your ${chosen?.name || ''} key.`
          : what && secret.trim()
            ? what.candidates.length
              ? 'This shape fits more than one service. Which is it for?'
              : 'Which service is this key for?'
            : '';
  const needPick = !fixed && !isMcp && !!what && secret.trim() && !what.candidates.some((c) => c.sure);
  return (
    <div className="qc-paste" data-testid="qc-paste">
      {guide && fixed && <GuideBox svc={fixed} />}
      <div className="qc-row">
        <KeyRound size={15} className="qc-ico" />
        <input
          className="input"
          type="password"
          autoComplete="off"
          spellCheck={false}
          autoFocus={autoFocus}
          placeholder={fixed ? `Paste your ${fixed.name} key${fixed.help ? ' (id:secret)' : ''}` : 'Paste any API key, webhook or MCP address'}
          value={secret}
          onChange={(e) => setSecret(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && secret.trim() && !busy && save()}
          aria-label="Key to connect"
        />
        <button className="btn primary sm" disabled={!secret.trim() || busy || (!!needPick && !pick)} onClick={save} data-testid="qc-save">
          {busy ? <Loader2 size={14} className="spin" /> : null} {busy ? 'Checking…' : isMcp ? 'Find its tools' : chosen?.kind === 'address' ? 'Save' : 'Check and save'}
        </button>
      </div>
      {said && <span className={`qc-said ${needPick ? '' : 'ok'}`}>{said}</span>}
      {needPick && (
        <select className="select qc-pick" value={pick} onChange={(e) => setPick(e.target.value)} aria-label="Service">
          <option value="">Choose the service…</option>
          {(what!.candidates.length ? services.filter((s) => what!.candidates.some((c) => c.id === s.id)) : services).map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
      )}
      {(fixed?.help || (chosen && needPick && chosen.help)) && <span className="qc-help">{(fixed || chosen)!.help}</span>}
      {error && <span className="qc-err">{error}</span>}
    </div>
  );
}

/**
 * Guided setup (Kea 0.150): the exact steps on the service's own site, a button that opens the right page, what the key
 * looks like and which permissions to pick (electron/core/connect/keyServices.cjs GUIDES).
 */
export function GuideBox({ svc, compact = false }: { svc: KeyService; compact?: boolean }) {
  const g = svc.guide;
  if (!g && !svc.getKey) return null;
  return (
    <div className={`qc-guide ${compact ? 'compact' : ''}`} data-testid="qc-guide" data-guide={svc.id}>
      {g?.steps?.length ? (
        <ol className="qc-guide-steps">
          {g.steps.map((t, i) => (
            <li key={i}>{t}</li>
          ))}
        </ol>
      ) : null}
      <div className="qc-guide-meta">
        {svc.getKey && (
          <a className="btn sm tonal" href={svc.getKey} target="_blank" rel="noreferrer" data-testid="qc-guide-open">
            {svc.kind === 'address' ? 'Open the how-to' : `Open ${svc.name.replace(/ \(.*\)$/, '')}’s key page`} <ExternalLink size={12} />
          </a>
        )}
        {g?.looks && <span className="qc-guide-looks">Looks like: {g.looks}</span>}
      </div>
      {g?.perms && <span className="qc-guide-perms">{g.perms}</span>}
    </div>
  );
}

/** Every service a key connects, grouped, each Connected or ready to paste. */
export function KeysPanel() {
  const services = useKeyServices();
  const [saved, reload] = useSavedConnections();
  const [open, setOpen] = useState<string | null>(null);
  const have = (s: KeyService) => (saved || []).filter((c) => c.name.toLowerCase() === s.connName.toLowerCase() || (s.kind === 'address' && c.kind === 'address' && c.name.toLowerCase().startsWith(s.connName.toLowerCase())));
  return (
    <div className="qc-keys" data-testid="qc-keys">
      <p className="conn-note">Kea checks each key with its service (for free) and keeps it on this PC, protected by Windows, for that service only. Steps find it by themselves.</p>
      <PasteKey onSaved={reload} />
      {GROUPS.map((g) => {
        const list = services.filter((s) => s.group === g.id);
        if (!list.length) return null;
        return (
          <div key={g.id} className="qc-group">
            <div className="conn-cat">{g.label}</div>
            <div className="qc-svc-list">
              {list.map((s) => {
                const mine = have(s);
                const isOpen = open === s.id;
                return (
                  <div key={s.id} className={`qc-svc ${mine.length ? 'on' : ''} ${isOpen ? 'open' : ''}`} data-service={s.id}>
                    <div className="qc-svc-head">
                      <span className="qc-svc-mark" aria-hidden>
                        {s.name.charAt(0)}
                      </span>
                      <span className="qc-svc-name">
                        {s.name}
                        <span className="qc-svc-state">
                          {mine.length ? (
                            <>
                              <Check size={12} className="conn-ok" /> {mine.length > 1 ? `${mine.length} connected` : `Connected · ${mine[0].hint}`}
                            </>
                          ) : (
                            'Not connected'
                          )}
                        </span>
                      </span>
                      {s.getKey && (
                        <a className="btn sm ghost qc-get" href={s.getKey} target="_blank" rel="noreferrer" title={s.kind === 'address' ? `How to make a ${s.name} address` : `Make a key on ${s.name}’s site`}>
                          {s.kind === 'address' ? 'How to' : 'Get a key'} <ExternalLink size={12} />
                        </a>
                      )}
                      <button className="btn sm" onClick={() => setOpen(isOpen ? null : s.id)}>
                        {mine.length ? (s.kind === 'address' ? 'Add another' : 'Replace') : s.kind === 'address' ? 'Paste address' : 'Paste key'}
                      </button>
                      {mine.length > 0 && (
                        <button className="icon-btn sm" title={`Remove ${mine[0].name}`} onClick={() => must(credentials.remove(mine[0].id)).then(reload).catch((e) => toast(String(e.message), 'error'))}>
                          <Trash2 size={14} />
                        </button>
                      )}
                    </div>
                    {isOpen && (
                      <PasteKey
                        service={s.id}
                        guide
                        autoFocus
                        onSaved={() => {
                          setOpen(null);
                          reload();
                        }}
                      />
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        );
      })}
    </div>
  );
}

type Known = { id: string; name: string; url: string; auth: 'oauth' | 'key' | 'none'; what: string; keyService?: string };
/** Connect an MCP server: pick one or paste its address; Kea finds its tools and signs in when asked. */
export function McpPanel({ initialUrl = '', onConnected }: { initialUrl?: string; onConnected?: (url: string) => void }) {
  const services = useKeyServices();
  const servers = useMcpServers((s) => s.servers);
  const saveServer = useMcpServers((s) => s.save);
  const removeServer = useMcpServers((s) => s.remove);
  const markSafe = useMcpServers((s) => s.markSafe);
  const [known, setKnown] = useState<Known[]>([]);
  const [url, setUrl] = useState(initialUrl);
  const [name, setName] = useState('');
  const [key, setKey] = useState('');
  const [needsKey, setNeedsKey] = useState(false);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [showAll, setShowAll] = useState<string | null>(null);
  useEffect(() => {
    credentials
      .mcpKnown()
      .then((r) => r?.ok && setKnown(r.value))
      .catch(() => {});
  }, []);
  const connectedUrls = useMemo(() => new Set(servers.map((s) => s.url.replace(/\/+$/, '').toLowerCase())), [servers]);
  const connect = async (target: { url: string; name?: string; key?: string }) => {
    setBusy(target.url);
    setError('');
    try {
      const r = await credentials.mcpConnect({ url: target.url, ...(target.name ? { name: target.name } : {}), ...(target.key ? { key: target.key } : {}) });
      if (!r?.ok) {
        setNeedsKey(!!r?.needsKey);
        if (r?.needsKey) setUrl(target.url);
        setError(r?.error || 'Kea couldn’t connect to that server.');
        return;
      }
      const v = r.value;
      saveServer({ url: v.url, name: target.name || v.server?.name || new URL(v.url).hostname, connection: v.connection, tools: v.tools });
      setUrl('');
      setKey('');
      setName('');
      setNeedsKey(false);
      onConnected?.(v.url);
      toast(`${target.name || v.server?.name}: ${v.tools.length} tool${v.tools.length === 1 ? '' : 's'} ready. They’re in the step list under “Your MCP tools”.`, 'success');
    } catch (e: any) {
      setError(String(e?.message || e));
    } finally {
      setBusy('');
    }
  };
  return (
    <div className="qc-mcp" data-testid="qc-mcp">
      <p className="conn-note">Pick a server or paste its address. If it needs you to sign in, your browser opens once.</p>
      {servers.length > 0 && (
        <div className="qc-svc-list">
          {servers.map((s) => (
            <div key={s.url} className="qc-svc on" data-mcp-server={s.name}>
              <div className="qc-svc-head">
                <span className="qc-svc-mark" aria-hidden>
                  <Plug size={14} />
                </span>
                <span className="qc-svc-name">
                  {s.name}
                  <span className="qc-svc-state">
                    <Check size={12} className="conn-ok" /> {s.tools.length} tool{s.tools.length === 1 ? '' : 's'}
                    {s.connection ? ` · signs in as “${s.connection}”` : ' · no sign-in needed'}
                  </span>
                </span>
                <button className="btn sm ghost" onClick={() => setShowAll(showAll === s.url ? null : s.url)}>
                  {showAll === s.url ? 'Hide tools' : 'Tools'}
                </button>
                <button className="btn sm" disabled={!!busy} onClick={() => connect({ url: s.url, name: s.name })} title="Look for new tools">
                  {busy === s.url ? <Loader2 size={14} className="spin" /> : null} Refresh
                </button>
                <button className="icon-btn sm" title="Remove" onClick={() => removeServer(s.url)}>
                  <Trash2 size={14} />
                </button>
              </div>
              {showAll === s.url && (
                <ul className="qc-tools">
                  {s.tools.map((t) => (
                    <li key={t.name}>
                      <b>{toolLabel(t)}</b>
                      {t.changes ? <span className="qc-tag">may change things · asks first</span> : <span className="qc-tag ro">{(s.safe || []).includes(t.name) ? 'you marked it safe' : 'reads only'}</span>}
                      {/* (Audit 2026-12-11: only Kea decides; what the server says about a tool is never trusted.) */}
                      {(t.changes || (s.safe || []).includes(t.name)) && (
                        <button className="link-btn" title={t.changes ? 'It runs without asking you first. Only for tools you know only read.' : 'Ask you before each call again'} onClick={() => markSafe(s.url, t.name, t.changes)}>
                          {t.changes ? 'Mark safe' : 'Ask first again'}
                        </button>
                      )}
                      {t.description && <span>{t.description.slice(0, 160)}</span>}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ))}
        </div>
      )}
      <div className="qc-chips" aria-label="Well-known MCP servers">
        {known
          .filter((k) => !connectedUrls.has(k.url.replace(/\/+$/, '').toLowerCase()))
          .map((k) => (
            <button key={k.id} className="qc-chip" disabled={!!busy} title={`${k.what}${k.auth === 'oauth' ? ' You sign in in your browser.' : k.auth === 'key' ? ' Needs its API key.' : ' No sign-in.'}`} onClick={() => (k.auth === 'key' ? (setUrl(k.url), setName(k.name), setNeedsKey(true), setError('')) : connect({ url: k.url, name: k.name }))}>
              {busy === k.url ? <Loader2 size={13} className="spin" /> : null}
              {k.name}
            </button>
          ))}
      </div>
      <div className="qc-row">
        <Plug size={15} className="qc-ico" />
        <input className="input" placeholder="Or paste a server’s address: https://…/mcp" value={url} onChange={(e) => (setUrl(e.target.value), setNeedsKey(false), setError(''))} onKeyDown={(e) => e.key === 'Enter' && url.trim() && !needsKey && connect({ url: url.trim(), name: name.trim() || undefined })} aria-label="MCP server address" />
        {!needsKey && (
          <button className="btn primary sm" disabled={!url.trim() || !!busy} onClick={() => connect({ url: url.trim(), name: name.trim() || undefined })} data-testid="qc-mcp-connect">
            {busy && busy === url.trim() ? <Loader2 size={14} className="spin" /> : null} Connect
          </button>
        )}
      </div>
      {needsKey && (() => {
        const svc = services.find((x) => x.id === known.find((k) => k.url === url.trim())?.keyService);
        return svc ? <GuideBox svc={svc} compact /> : null;
      })()}
      {needsKey && (
        <div className="qc-row">
          <KeyRound size={15} className="qc-ico" />
          <input className="input" type="password" autoComplete="off" placeholder={`Paste ${name || 'the server'}’s API key`} value={key} onChange={(e) => setKey(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && key.trim() && connect({ url: url.trim(), name: name.trim() || undefined, key: key.trim() })} aria-label="Server key" autoFocus />
          <button className="btn primary sm" disabled={!key.trim() || !url.trim() || !!busy} onClick={() => connect({ url: url.trim(), name: name.trim() || undefined, key: key.trim() })}>
            {busy ? <Loader2 size={14} className="spin" /> : null} Connect
          </button>
        </div>
      )}
      {error && <span className="qc-err">{error}</span>}
      <p className="qc-help">Kea connects to MCP servers over the internet (https). It never starts a program on this PC for a pipeline, so servers that only run as a local command aren’t offered here.</p>
    </div>
  );
}

/**
 * A step that needs a service's key (a Generate step, or a step whose connection isn't there yet): "Connected", or a
 * paste box right in the step. `name`: the connection the step names.
 */
export function InlineConnect({ service, name, onSaved }: { service: string; name: string; onSaved?: (name: string) => void }) {
  const services = useKeyServices();
  const [saved, reload] = useSavedConnections();
  const [open, setOpen] = useState(false);
  const svc = services.find((s) => s.id === service);
  if (!svc || saved == null) return null;
  const has = saved.some((c) => c.name.toLowerCase() === name.trim().toLowerCase());
  if (has)
    return (
      <span className="qc-inline ok" data-testid="qc-inline">
        <Check size={12} className="conn-ok" /> {name} is connected
      </span>
    );
  return (
    <div className="qc-inline" data-testid="qc-inline">
      {!open ? (
        <span className="qc-inline-row">
          <span>No “{name}” on this PC yet.</span>
          <button className="btn sm primary" onClick={() => setOpen(true)} data-testid="qc-inline-connect">
            Connect {svc.name}
          </button>
          {svc.getKey && (
            <a className="btn sm ghost" href={svc.getKey} target="_blank" rel="noreferrer">
              Get a key <ExternalLink size={12} />
            </a>
          )}
        </span>
      ) : (
        <PasteKey
          service={svc.id}
          name={name}
          guide
          autoFocus
          onSaved={(n) => {
            setOpen(false);
            reload();
            onSaved?.(n);
          }}
        />
      )}
    </div>
  );
}
