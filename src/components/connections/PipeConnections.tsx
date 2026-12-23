// Settings → Connections → "Service for pipelines" (moved from Settings → Pipelines by the 2026-12-11 audit, M2): the
// saved connections (each can be replaced or removed), "Sign in with a service", and, under Advanced, "Add by hand" for
// odd sign-ins that pasting a key (QuickConnect's PasteKey) can't recognize: a key for any site, a secret web address.
// A connection's value is never shown again once saved.
import { useEffect, useState } from 'react';
import { ChevronDown, KeyRound, Plus, Trash2 } from 'lucide-react';
import { toast } from '../../store';
import { credentials, must, type Credential } from '../../core/connect/credentials';
import { useSettings } from '../../core/settings';
import { OAuthForm } from '../settings/OAuthForm';
import '../../../packs/pipelines/ui/flow/triggers.css';

const KIND_WORDS: Record<Credential['kind'], string> = { bearer: 'API key or token (Bearer)', key: 'Key (Authorization: Key …, fal.ai and Higgsfield)', header: 'Key in a header of its own', basic: 'User name and password', query: 'Key in the address', address: 'Secret web address (Slack, Discord, Teams, Zapier, Make)', oauth: 'Sign in with a service' };
export function PipeConnections() {
  const advanced = useSettings((s) => !!s.values['ui.showAdvanced']);
  const [list, setList] = useState<Credential[]>([]);
  const [problem, setProblem] = useState('');
  // (Sign in with a service: a new one, or signing in again to one.)
  const [oauth, setOauth] = useState<null | { again?: Credential }>(null);
  // (Advanced, "Add by hand": open on its own when Settings → Advanced is on.)
  const [byHand, setByHand] = useState(false);
  const [form, setForm] = useState<null | { id?: string; name: string; kind: Credential['kind']; secret: string; user: string; password: string; hosts: string; headerName: string; paramName: string }>(null);
  const load = () =>
    credentials
      .list()
      .then((r) => (r?.ok ? (setList(r.value), setProblem('')) : setProblem(r?.error || '')))
      .catch(() => {});
  useEffect(() => {
    load();
  }, []);
  const save = async () => {
    if (!form) return;
    try {
      await must(
        credentials.set({
          id: form.id,
          name: form.name,
          kind: form.kind,
          secret: form.kind === 'basic' ? (form.user || form.password ? { user: form.user, password: form.password } : undefined) : form.secret || undefined,
          allowedHosts: form.hosts,
          headerName: form.headerName || undefined,
          paramName: form.paramName || undefined
        })
      );
      setForm(null);
      load();
      toast('Saved. Kea won’t show the value again; you can replace it.', 'success');
    } catch (e: any) {
      toast(String(e?.message || e), 'error');
    }
  };
  return (
    <section data-testid="pipe-connections">
      <p className="pl-sub">Keys and passwords for pipeline steps that call other services. Saved on this PC with Windows’ protection, used only for the websites you name, and never shown again. A pipeline file only names the connection, so sharing a pipeline never shares a key.</p>
      {problem && <p className="pl-sub bad">{problem}</p>}
      <div className="pl-list" data-testid="pl-connections">
        {list.map((c) => (
          <div key={c.id} className="pl-row">
            <KeyRound size={16} />
            <div className="pl-main">
              <span className="pl-name">{c.name}</span>
              <span className="pl-sub">
                {KIND_WORDS[c.kind]} · {c.hint}{c.kind === 'address' ? '' : ` · only for ${c.allowedHosts.join(', ')}`}
              </span>
              {c.oauth?.signInAgain && <span className="pl-sub bad">The service no longer accepts this sign-in. Sign in again.</span>}
            </div>
            {c.kind === 'oauth' ? (
              <button className="btn sm ghost" onClick={() => (setForm(null), setOauth({ again: c }))}>
                Sign in again…
              </button>
            ) : (
            <button className="btn sm ghost" onClick={() => setForm({ id: c.id, name: c.name, kind: c.kind, secret: '', user: '', password: '', hosts: c.allowedHosts.join(', '), headerName: c.headerName || '', paramName: c.paramName || '' })}>
              Replace…
            </button>
            )}
            <button className="icon-btn sm" title="Remove" onClick={() => must(credentials.remove(c.id)).then(load).catch((e) => toast(String(e.message), 'error'))}>
              <Trash2 size={14} />
            </button>
          </div>
        ))}
      </div>
      {oauth ? (
        <OAuthForm again={oauth.again} onCancel={() => setOauth(null)} onDone={() => (setOauth(null), load())} />
      ) : form ? (
        <div className="pl-form" data-testid="pl-connection-form">
          <div className="pl-two">
            <label className="fl-field">
              <span className="fl-label">Name</span>
              <input className="input" value={form.name} placeholder="e.g. Shopify key" onChange={(e) => setForm({ ...form, name: e.target.value })} />
            </label>
            {form.kind !== 'address' && (
              <label className="fl-field">
                <span className="fl-label">Only for these websites</span>
                <input className="input" value={form.hosts} placeholder="e.g. api.example.com" onChange={(e) => setForm({ ...form, hosts: e.target.value })} />
              </label>
            )}
          </div>
          {(advanced || byHand || form.kind !== 'bearer') && (
            <label className="fl-field">
              <span className="fl-label">Kind</span>
              <select className="select" value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value as Credential['kind'] })}>
                {Object.entries(KIND_WORDS).filter(([k]) => k !== 'oauth').map(([k, w]) => (
                  <option key={k} value={k}>
                    {w}
                  </option>
                ))}
              </select>
            </label>
          )}
          {form.kind === 'basic' ? (
            <div className="pl-two">
              <input className="input" value={form.user} placeholder={form.id ? 'User name (leave empty to keep)' : 'User name'} onChange={(e) => setForm({ ...form, user: e.target.value })} />
              <input className="input" type="password" value={form.password} placeholder={form.id ? 'Password (leave empty to keep)' : 'Password'} onChange={(e) => setForm({ ...form, password: e.target.value })} />
            </div>
          ) : (
            <input className="input" type="password" value={form.secret} placeholder={form.kind === 'address' ? (form.id ? 'New address (leave empty to keep the old one)' : 'Paste the webhook address (https://…)') : form.id ? 'New key (leave empty to keep the old one)' : 'Paste the key or token'} onChange={(e) => setForm({ ...form, secret: e.target.value })} />
          )}
          {form.kind === 'address' && <span className="pl-sub">The whole address is the secret: anyone who has it can post to your channel. Kea keeps it encrypted on this PC, sends to nothing else, and never puts it in a pipeline file or a log.</span>}
          {form.kind === 'header' && <input className="input" value={form.headerName} placeholder="Header name (default X-API-Key)" onChange={(e) => setForm({ ...form, headerName: e.target.value })} />}
          {form.kind === 'query' && <input className="input" value={form.paramName} placeholder="Name in the address (default key)" onChange={(e) => setForm({ ...form, paramName: e.target.value })} />}
          <div className="fl-ask-actions">
            <button className="btn sm ghost" onClick={() => setForm(null)}>
              Cancel
            </button>
            <button className="btn primary sm" onClick={save}>
              Save
            </button>
          </div>
        </div>
      ) : (
        <>
          <div className="pl-row-acts">
            <button className="btn sm" onClick={() => setOauth({})} data-testid="pl-add-oauth">
              <Plus size={14} /> Sign in with a service
            </button>
            <button className="btn sm ghost" aria-expanded={advanced || byHand} onClick={() => setByHand(!byHand)} data-testid="pl-by-hand">
              Advanced <ChevronDown size={12} style={{ transform: advanced || byHand ? 'rotate(180deg)' : undefined }} />
            </button>
          </div>
          {(advanced || byHand) && (
            <div data-testid="pl-by-hand-acts">
              <p className="pl-sub">Add by hand: for a key Kea doesn’t recognize when you paste it, or a web address a service gave you.</p>
              <div className="pl-row-acts">
              <button className="btn sm" onClick={() => setForm({ name: '', kind: 'bearer', secret: '', user: '', password: '', hosts: '', headerName: '', paramName: '' })} data-testid="pl-add-by-hand">
                <Plus size={14} /> Add a key by hand
              </button>
              <button className="btn sm" onClick={() => setForm({ name: '', kind: 'address', secret: '', user: '', password: '', hosts: '', headerName: '', paramName: '' })} data-testid="pl-add-address">
                <Plus size={14} /> Add a secret web address
              </button>
              </div>
            </div>
          )}
        </>
      )}
    </section>
  );
}
