// Settings → Pipelines (Kea 0.133): the pipelines whose triggers are on (each with its switch), the trigger log, and
// Connections: keys and passwords pipeline steps use, saved with Windows' protection. A connection's value is never
// shown again once saved; it can be replaced or removed.
import { useEffect, useState } from 'react';
import { KeyRound, Plus, Trash2, Workflow } from 'lucide-react';
import { toast } from '../../store';
import { ago, credentials, must, triggers, type ActivePipeline, type Credential, type TriggerLogEntry } from '../../lib/pipelines/triggerApi';
import { useSettings } from '../../lib/settings';
import '../../editors/flow/triggers.css';
import { RunnerPcs } from './RunnerPcs';
import { LocalModels } from './LocalModels';
import { OAuthForm } from './OAuthForm';

const TYPE_WORDS: Record<string, string> = { schedule: 'Schedule', folder: 'File in folder', gform: 'Google Form', gsheet: 'Google Sheet', school: 'School', calendar: 'Calendar', webhook: 'Webhook', keaform: 'Kea form', 'work-trigger': 'Work', 'pipeline-failed': 'When another pipeline fails' };
const when = (iso: string) => new Date(iso).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

function ActiveList() {
  const [list, setList] = useState<ActivePipeline[] | null>(null);
  const load = () => triggers.list().then((l) => setList(l || [])).catch(() => setList([]));
  useEffect(() => {
    load();
    const off = triggers.onChanged(load);
    return off;
  }, []);
  if (!list) return null;
  return (
    <section>
      <h3>Pipelines with triggers</h3>
      {!list.length && <p className="pl-sub">None yet. Open a pipeline with a Schedule, File in folder, Google Form, Google Sheet, School, Calendar, Webhook or Kea form step and turn on “Active” in its toolbar.</p>}
      <div className="pl-list" data-testid="pl-active-list">
        {list.map((p) => (
          <div key={p.path} className="pl-row">
            <Workflow size={16} />
            <div className="pl-main">
              <button className="link-btn pl-name" title={p.path} onClick={() => import('../../lib/open').then((m) => m.openPaths([p.path]))}>
                {p.name}
              </button>
              {p.triggers.map((t) => (
                <span key={t.node} className={`pl-sub ${t.lastError ? 'bad' : ''}`}>
                  {TYPE_WORDS[t.type] || t.type}
                  {t.note ? `: ${t.note}` : ''}
                  {t.lastFired ? ` · ran ${ago(t.lastFired)}` : ''}
                  {p.active && t.nextRun ? ` · next ${ago(t.nextRun)}` : ''}
                  {t.lastError ? ` · ${t.lastError}` : ''}
                </span>
              ))}
              {p.missing && <span className="pl-sub bad">Kea can’t find this file any more.</span>}
            </div>
            <button
              role="switch"
              aria-checked={p.active}
              title={p.active ? 'Turn its triggers off' : 'Turn its triggers on'}
              className={`switch ${p.active ? 'on' : ''}`}
              onClick={async () => {
                try {
                  await must(triggers.setActive(p.path, !p.active));
                } catch (e: any) {
                  toast(String(e?.message || e), 'error');
                }
                load();
              }}
            >
              <span />
            </button>
            {!p.active && (
              <button className="icon-btn sm" title="Remove from this list" onClick={() => must(triggers.forget(p.path)).then(load)}>
                <Trash2 size={14} />
              </button>
            )}
          </div>
        ))}
      </div>
    </section>
  );
}

function TriggerLog() {
  const [log, setLog] = useState<TriggerLogEntry[]>([]);
  useEffect(() => {
    const load = () => triggers.log(100).then((l) => setLog(l || []));
    load();
    return triggers.onChanged(load);
  }, []);
  return (
    <section>
      <h3>Trigger log</h3>
      {!log.length ? (
        <p className="pl-sub">Nothing yet. Each time a trigger starts a run, skips one or hits a problem, it’s listed here.</p>
      ) : (
        <div className="pl-log" data-testid="pl-log">
          {log.map((e, i) => (
            <div key={i} className={`pl-log-row what-${e.what}`}>
              <time>{when(e.at)}</time>
              <span>
                <b>{e.name || 'Pipeline'}</b> · {e.text}
              </span>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

const KIND_WORDS: Record<Credential['kind'], string> = { bearer: 'API key or token (Bearer)', key: 'Key (Authorization: Key …, fal.ai and Higgsfield)', header: 'Key in a header of its own', basic: 'User name and password', query: 'Key in the address', address: 'Secret web address (Slack, Discord, Teams, Zapier, Make)', oauth: 'Sign in with a service' };
export function Connections() {
  const advanced = useSettings((s) => !!s.values['ui.showAdvanced']);
  const [list, setList] = useState<Credential[]>([]);
  const [problem, setProblem] = useState('');
  // (Sign in with a service: a new one, or signing in again to one.)
  const [oauth, setOauth] = useState<null | { again?: Credential }>(null);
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
    <section>
      <h3>Connections</h3>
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
          {(advanced || form.kind !== 'bearer') && (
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
        <div className="pl-row-acts">
          <button className="btn sm" onClick={() => setForm({ name: '', kind: 'bearer', secret: '', user: '', password: '', hosts: '', headerName: '', paramName: '' })}>
            <Plus size={14} /> Add a connection
          </button>
          <button className="btn sm" onClick={() => setForm({ name: '', kind: 'address', secret: '', user: '', password: '', hosts: '', headerName: '', paramName: '' })} data-testid="pl-add-address">
            <Plus size={14} /> Add a secret web address
          </button>
          <button className="btn sm" onClick={() => setOauth({})} data-testid="pl-add-oauth">
            <Plus size={14} /> Sign in with a service
          </button>
        </div>
      )}
    </section>
  );
}

export function PipelinesPanel() {
  const advanced = useSettings((s) => !!s.values['ui.showAdvanced']);
  return (
    <div className="pl-panel">
      <ActiveList />
      <RunnerPcs />
      <TriggerLog />
      <Connections />
      {/* (Models on this PC: Advanced, Kea 0.137.) */}
      {advanced && <LocalModels />}
    </div>
  );
}
