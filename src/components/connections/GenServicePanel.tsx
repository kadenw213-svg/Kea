// Your own generation service (Kea 0.152): connect any picture, video, voice, music or sound API Kea doesn't have
// built in, and use it from Generate steps like a built-in provider. Start from a curl example in the service's docs,
// its OpenAPI description, a starting point, or a blank form; "Test it" makes one small real request and shows what
// came back (or the service's own words and what Kea sent). The key is saved as a Connection for the service's own
// site only (credentials.cjs, encrypted); the service keeps just the Connection's name.
import { useMemo, useState } from 'react';
import { Check, FlaskConical, KeyRound, Loader2, Pencil, Sparkles, Trash2 } from 'lucide-react';
import { useGenServices, type ServiceTest } from '../../core/connect/genServices';
import { AUTH_WORDS, KIND_WORDS, SERVICE_PRESETS, TEMPLATE_VARS, UNIT_WORDS, blankService, generateOps, priceCustom, serviceFromCurl, serviceFromOpenApi, serviceProblems, type CustomAuth, type CustomKind, type CustomService, type PriceUnit } from '../../../packs/pipelines/lib/genCustom';
import { isCurl } from '../../core/connect/apiImport';
import { credentials } from '../../core/connect/credentials';
import { useSettings } from '../../core/settings';
import { toast } from '../../store';
import './genservice.css';

const hostOf = (u: string) => {
  try {
    return new URL(u.replace(/\{\{[^}]*\}\}/g, 'x')).hostname.toLowerCase();
  } catch {
    return '';
  }
};
const TEST_PARAMS: Record<CustomKind, Record<string, any>> = { image: { prompt: 'x', aspect: '1:1' }, video: { prompt: 'x', seconds: 2 }, voice: { text: 'Hello, this is a test from Kea.' }, music: { prompt: 'x', seconds: 5 }, sfx: { prompt: 'x', seconds: 1 } };

export function GenServicePanel() {
  const { list, save, remove, test } = useGenServices();
  const showAdvanced = useSettings((s) => !!s.values['ui.showAdvanced']);
  const [draft, setDraft] = useState<CustomService | null>(null);
  const [editing, setEditing] = useState('');
  const [pasted, setPasted] = useState('');
  const [ops, setOps] = useState<{ id: string; label: string }[] | null>(null);
  const [key, setKey] = useState('');
  const [advanced, setAdvanced] = useState(false);
  const [busy, setBusy] = useState<'' | 'read' | 'save' | 'test'>('');
  const [error, setError] = useState('');
  const [result, setResult] = useState<ServiceTest | null>(null);
  const problems = useMemo(() => (draft ? serviceProblems({ ...draft, connection: draft.connection || (key.trim() ? 'x' : '') }) : []), [draft, key]);
  const set = (patch: Partial<CustomService>) => draft && setDraft({ ...draft, ...patch });
  const setIn = <K extends 'request' | 'async' | 'result' | 'price' | 'defaults' | 'auth'>(k: K, patch: Partial<CustomService[K]>) => draft && setDraft({ ...draft, [k]: { ...(draft[k] as any), ...patch } });

  const start = (s: CustomService, editName = '') => {
    setDraft(s);
    setEditing(editName);
    setResult(null);
    setError('');
    setKey('');
    setOps(null);
  };
  const read = async (opId?: string) => {
    setBusy('read');
    setError('');
    try {
      const t = pasted.trim();
      if (isCurl(t)) {
        const r = serviceFromCurl(t);
        start(r.service);
        // (A key found in the example is kept only until it's saved, and never shown again.)
        if (r.secret) {
          setKey(r.secret.value);
          setPasted(t.split(r.secret.value).join('••••'));
        }
      } else {
        const yaml = /^[{[]/.test(t) ? undefined : ((await import('js-yaml')).load as any);
        const g = generateOps(t, yaml);
        setOps(g.ops.map((o) => ({ id: o.id, label: `${o.method} ${o.path}${o.summary && o.summary !== `${o.method} ${o.path}` ? ` · ${o.summary.slice(0, 60)}` : ''}` })));
        start(serviceFromOpenApi(t, opId, { loadYaml: yaml }));
        setOps(g.ops.map((o) => ({ id: o.id, label: `${o.method} ${o.path}${o.summary && o.summary !== `${o.method} ${o.path}` ? ` · ${o.summary.slice(0, 60)}` : ''}` })));
      }
    } catch (e: any) {
      setError(String(e?.message || e));
    } finally {
      setBusy('');
    }
  };
  /** Save a pasted key as a Connection for the service's own site (once). */
  const keepKey = async (s: CustomService): Promise<CustomService> => {
    if (s.auth.type === 'none' || !key.trim()) return s;
    const name = s.connection.trim() || `${s.name.trim() || hostOf(s.request.url)} key`;
    const r = await credentials.addForSite({ name, secret: key.trim(), host: hostOf(s.request.url), kind: s.auth.type === 'key' ? 'key' : s.auth.type === 'header' ? 'header' : s.auth.type === 'query' ? 'query' : 'bearer', ...(s.auth.type === 'header' ? { headerName: s.auth.header || 'x-api-key' } : {}), ...(s.auth.type === 'query' ? { paramName: s.auth.param || 'key' } : {}) });
    if (!r?.ok) throw new Error(r?.error || 'Kea couldn’t save the key.');
    setKey('');
    const next = { ...s, connection: r.value.credential.name };
    setDraft(next);
    return next;
  };
  const doSave = async () => {
    if (!draft) return;
    setBusy('save');
    setError('');
    try {
      const s = await keepKey(draft);
      await save(s, editing || undefined);
      toast(`${s.name} is ready: choose “Your own service” as the provider in a ${s.kinds.map((k) => KIND_WORDS[k]).join(' or ')} step.`, 'success');
      setDraft(null);
      setPasted('');
    } catch (e: any) {
      setError(String(e?.message || e));
    } finally {
      setBusy('');
    }
  };
  const doTest = async (s: CustomService | string) => {
    setBusy('test');
    setError('');
    setResult(null);
    try {
      const svc = typeof s === 'string' ? s : await keepKey(s);
      setResult(await test(svc));
    } catch (e: any) {
      setError(String(e?.message || e));
    } finally {
      setBusy('');
    }
  };
  const cost = draft ? priceCustom(draft, TEST_PARAMS[draft.kinds[0] || 'image']) : null;

  return (
    <div className="gs-panel" data-testid="gs-panel">
      <p className="conn-note">Any picture, video, voice, music or sound service Kea doesn’t have built in. Once it’s here, choose “Your own service” as the provider in a Generate step: it gets an estimate and a spending limit like the built-in ones. Your key stays encrypted on this PC and goes only to the service’s own site.</p>
      {list.length > 0 && (
        <div className="qc-svc-list">
          {list.map((s) => (
            <div key={s.name} className="qc-svc on" data-gensvc={s.name}>
              <div className="qc-svc-head">
                <span className="qc-svc-mark" aria-hidden>
                  <Sparkles size={14} />
                </span>
                <span className="qc-svc-name">
                  {s.name}
                  <span className="qc-svc-state">
                    <Check size={12} className="conn-ok" /> {s.kinds.map((k) => KIND_WORDS[k]).join(', ')} · {hostOf(s.request.url)} · {typeof s.price.amount === 'number' ? (s.price.amount === 0 ? 'free' : `$${s.price.amount} for ${UNIT_WORDS[s.price.unit]}`) : 'no price yet'}
                  </span>
                </span>
                <button className="icon-btn sm" title={`Test ${s.name}`} disabled={!!busy} onClick={() => (setDraft(null), doTest(s.name))}>
                  <FlaskConical size={14} />
                </button>
                <button className="icon-btn sm" title={`Change ${s.name}`} onClick={() => start(JSON.parse(JSON.stringify(s)), s.name)}>
                  <Pencil size={14} />
                </button>
                <button className="icon-btn sm" title={`Remove ${s.name}`} onClick={() => remove(s.name).catch((e) => toast(String(e.message), 'error'))}>
                  <Trash2 size={14} />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
      {!draft && (
        <>
          <textarea className="input qc-api-text" rows={4} spellCheck={false} placeholder={'curl https://api.example.com/v1/generate -H "Authorization: Bearer …" -d \'{"prompt":"a red apple"}\'\nor the service’s OpenAPI description (JSON or YAML)'} value={pasted} onChange={(e) => setPasted(e.target.value)} aria-label="curl example or OpenAPI description" data-testid="gs-paste" />
          <div className="qc-row end">
            <button className="btn primary sm" disabled={!pasted.trim() || !!busy} onClick={() => read()} data-testid="gs-read">
              {busy === 'read' ? <Loader2 size={14} className="spin" /> : null} Read it
            </button>
          </div>
          <span className="qc-help">Or start from:</span>
          <div className="gs-presets">
            {SERVICE_PRESETS.map((p) => (
              <button key={p.id} className="gs-preset" onClick={() => start({ ...p.make(), preset: p.id })} title={p.checked ? `Checked ${p.checked}` : undefined} data-preset={p.id}>
                <b>{p.title}</b>
                <span>{p.what}</span>
              </button>
            ))}
            <button className="gs-preset" onClick={() => start(blankService('image'))} data-preset="blank">
              <b>A blank form</b>
              <span>Fill in the address, the body and where the answer’s file is.</span>
            </button>
          </div>
        </>
      )}
      {draft && (
        <div className="gs-form" data-testid="gs-form">
          {ops && ops.length > 1 && (
            <label className="gs-line">
              <span>Operation</span>
              <select className="select" onChange={(e) => read(e.target.value)}>
                {ops.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.label}
                  </option>
                ))}
              </select>
            </label>
          )}
          <label className="gs-line">
            <span>Name</span>
            <input className="input" value={draft.name} placeholder="e.g. My image service" onChange={(e) => set({ name: e.target.value })} aria-label="Service name" />
          </label>
          <div className="gs-line">
            <span>It makes</span>
            <div className="gs-kinds">
              {(Object.keys(KIND_WORDS) as CustomKind[]).map((k) => (
                <label key={k} className="gs-check">
                  <input type="checkbox" checked={draft.kinds.includes(k)} onChange={(e) => set({ kinds: e.target.checked ? [...draft.kinds, k] : draft.kinds.filter((x) => x !== k) })} /> {KIND_WORDS[k]}
                </label>
              ))}
            </div>
          </div>
          <label className="gs-line">
            <span>Address</span>
            <div className="gs-two">
              <select className="select gs-method" value={draft.request.method} onChange={(e) => setIn('request', { method: e.target.value })} aria-label="Method">
                {['POST', 'GET', 'PUT'].map((m) => (
                  <option key={m}>{m}</option>
                ))}
              </select>
              <input className="input" value={draft.request.url} placeholder="https://api.example.com/v1/generate" onChange={(e) => setIn('request', { url: e.target.value })} aria-label="Request address" />
            </div>
          </label>
          <label className="gs-line top">
            <span>Body</span>
            <div>
              <textarea className="input gs-body" rows={6} spellCheck={false} value={draft.request.body} onChange={(e) => setIn('request', { body: e.target.value })} aria-label="Body template" />
              <span className="qc-help">Kea fills in {TEMPLATE_VARS.map((v) => `{{${v}}}`).join(' ')}. A value that is only "{'{{seconds}}'}" stays a number; one with nothing to fill is left out.</span>
            </div>
          </label>
          <label className="gs-line">
            <span>The key</span>
            <div className="gs-two">
              <select className="select" value={draft.auth.type} onChange={(e) => setIn('auth', { type: e.target.value as CustomAuth })} aria-label="How the key is sent">
                {(Object.keys(AUTH_WORDS) as CustomAuth[]).map((a) => (
                  <option key={a} value={a}>
                    {AUTH_WORDS[a]}
                  </option>
                ))}
              </select>
              {draft.auth.type === 'header' && <input className="input gs-small" value={draft.auth.header || ''} placeholder="Header, e.g. x-api-key" onChange={(e) => setIn('auth', { header: e.target.value })} aria-label="Header name" />}
              {draft.auth.type === 'query' && <input className="input gs-small" value={draft.auth.param || ''} placeholder="Name, e.g. key" onChange={(e) => setIn('auth', { param: e.target.value })} aria-label="Address value name" />}
            </div>
          </label>
          {draft.auth.type !== 'none' && (
            <div className="gs-line">
              <span />
              {draft.connection && !key ? (
                <span className="qc-said ok">
                  <KeyRound size={12} /> Uses the Connection “{draft.connection}” (only for {hostOf(draft.request.url) || 'its site'}).{' '}
                  <button className="gs-link" onClick={() => set({ connection: '' })}>
                    Use another key
                  </button>
                </span>
              ) : (
                <input className="input" type="password" autoComplete="off" value={key} placeholder={`Paste the key for ${hostOf(draft.request.url) || 'the service'}`} onChange={(e) => setKey(e.target.value)} aria-label="Service key" />
              )}
            </div>
          )}
          <label className="gs-line">
            <span>It answers</span>
            <select className="select" value={draft.mode} onChange={(e) => set({ mode: e.target.value as 'sync' | 'async' })} aria-label="Sync or async">
              <option value="sync">At once, with the file (or its address, or base64)</option>
              <option value="async">With a job: Kea checks on it until it’s done</option>
            </select>
          </label>
          {draft.mode === 'async' && (
            <>
              <label className="gs-line">
                <span>Status address</span>
                <input className="input" value={draft.async.pollUrl || ''} placeholder="https://api.example.com/v1/jobs/{{id}}" onChange={(e) => setIn('async', { pollUrl: e.target.value })} aria-label="Status address" />
              </label>
              <div className="gs-line">
                <span>Status</span>
                <div className="gs-three">
                  <input className="input" value={draft.async.statusPath || ''} placeholder="where: status" onChange={(e) => setIn('async', { statusPath: e.target.value })} aria-label="Where the status is" />
                  <input className="input" value={draft.async.done || ''} placeholder="done: succeeded,completed" onChange={(e) => setIn('async', { done: e.target.value })} aria-label="Done values" />
                  <input className="input" value={draft.async.failed || ''} placeholder="failed: failed,error" onChange={(e) => setIn('async', { failed: e.target.value })} aria-label="Failed values" />
                </div>
              </div>
            </>
          )}
          <label className="gs-line">
            <span>Price</span>
            <div className="gs-two">
              <input className="input gs-small" type="number" min={0} step={0.001} value={draft.price.amount ?? ''} placeholder="$ e.g. 0.04" onChange={(e) => setIn('price', { amount: e.target.value === '' ? null : Number(e.target.value) })} aria-label="Price" />
              <select className="select" value={draft.price.unit} onChange={(e) => setIn('price', { unit: e.target.value as PriceUnit })} aria-label="Price per">
                {(Object.keys(UNIT_WORDS) as PriceUnit[]).map((u) => (
                  <option key={u} value={u}>
                    for {UNIT_WORDS[u]}
                  </option>
                ))}
              </select>
            </div>
          </label>
          {(showAdvanced || advanced) && (
            <div className="gs-adv" data-testid="gs-advanced">
              <label className="gs-line">
                <span>Connection name</span>
                <input className="input" value={draft.connection} placeholder={`${draft.name || 'Service'} key`} onChange={(e) => set({ connection: e.target.value })} />
              </label>
              <label className="gs-line">
                <span>File’s address at</span>
                <input className="input" value={draft.result.urlPath || ''} placeholder="Found by itself, or e.g. data[0].url" onChange={(e) => setIn('result', { urlPath: e.target.value })} />
              </label>
              <label className="gs-line">
                <span>File in base64 at</span>
                <input className="input" value={draft.result.base64Path || ''} placeholder="e.g. images[0] or data[0].b64_json" onChange={(e) => setIn('result', { base64Path: e.target.value })} />
              </label>
              <label className="gs-check">
                <input type="checkbox" checked={!!draft.result.withKey} onChange={(e) => setIn('result', { withKey: e.target.checked })} /> The file’s address needs the key too
              </label>
              {draft.mode === 'async' && (
                <>
                  <label className="gs-line">
                    <span>Job id at</span>
                    <input className="input" value={draft.async.idPath || ''} placeholder="id (or request_id, task_id…)" onChange={(e) => setIn('async', { idPath: e.target.value })} />
                  </label>
                  <label className="gs-line">
                    <span>Or status address at</span>
                    <input className="input" value={draft.async.pollUrlPath || ''} placeholder="e.g. polling_url, urls.get" onChange={(e) => setIn('async', { pollUrlPath: e.target.value })} />
                  </label>
                  <label className="gs-line">
                    <span>Error at</span>
                    <input className="input" value={draft.async.errorPath || ''} placeholder="e.g. error.message" onChange={(e) => setIn('async', { errorPath: e.target.value })} />
                  </label>
                  <label className="gs-line">
                    <span>Result address</span>
                    <input className="input" value={draft.async.resultUrl || ''} placeholder="Only when the result is elsewhere: …/files/{{poll.file_id}}" onChange={(e) => setIn('async', { resultUrl: e.target.value })} />
                  </label>
                  <label className="gs-line">
                    <span>Check every (s)</span>
                    <input className="input gs-small" type="number" min={1} value={draft.async.everySeconds || 2} onChange={(e) => setIn('async', { everySeconds: Number(e.target.value) || 2 })} />
                  </label>
                </>
              )}
              <label className="gs-line">
                <span>Also its sites</span>
                <input className="input" value={draft.extraHosts || ''} placeholder="Other sites of the service that need the key, e.g. api.eu.example.com" onChange={(e) => set({ extraHosts: e.target.value })} />
              </label>
              <div className="gs-line">
                <span>Defaults</span>
                <div className="gs-three">
                  <input className="input" type="number" value={draft.defaults?.longSide || 1024} title="Long side in pixels for {{width}} and {{height}}" onChange={(e) => setIn('defaults', { longSide: Number(e.target.value) || 1024 })} aria-label="Long side" />
                  <input className="input" value={draft.defaults?.model || ''} placeholder="{{model}}" onChange={(e) => setIn('defaults', { model: e.target.value })} aria-label="Default model" />
                  <input className="input" value={draft.defaults?.voice || ''} placeholder="{{voice}}" onChange={(e) => setIn('defaults', { voice: e.target.value })} aria-label="Default voice" />
                </div>
              </div>
              <label className="gs-line">
                <span>Time limit (s)</span>
                <input className="input gs-small" type="number" min={5} value={draft.timeoutSeconds || 120} onChange={(e) => set({ timeoutSeconds: Number(e.target.value) || 120 })} />
              </label>
            </div>
          )}
          {!showAdvanced && (
            <button className="gs-link gs-advtoggle" onClick={() => setAdvanced(!advanced)}>
              {advanced ? 'Hide Advanced' : 'Advanced: where the answer’s values are, headers, sites, defaults'}
            </button>
          )}
          {problems.length > 0 && <span className="qc-help gs-todo">Still to do: {problems[0]}</span>}
          <div className="qc-row end">
            <button className="btn sm ghost" onClick={() => setDraft(null)}>
              Cancel
            </button>
            <button className="btn sm" disabled={!!busy || problems.length > 0} onClick={() => doTest(draft)} data-testid="gs-test" title="One small real request on your account">
              {busy === 'test' ? <Loader2 size={14} className="spin" /> : <FlaskConical size={14} />} Test it{cost ? ` (about $${cost.toFixed(cost < 0.1 ? 3 : 2)})` : cost === 0 ? ' (free)' : ''}
            </button>
            <button className="btn primary sm" disabled={!!busy || problems.length > 0} onClick={doSave} data-testid="gs-save">
              {busy === 'save' ? <Loader2 size={14} className="spin" /> : null} Save
            </button>
          </div>
        </div>
      )}
      {result && <TestResult r={result} />}
      {error && <span className="qc-err">{error}</span>}
    </div>
  );
}

function TestResult({ r }: { r: ServiceTest }) {
  return (
    <div className={`gs-result ${r.ok ? 'ok' : 'bad'}`} data-testid="gs-result">
      <b>{r.ok ? `It works: ${r.kind === 'image' ? 'a picture' : r.kind === 'video' ? 'a video' : 'a sound file'} in ${r.ms < 1000 ? `${r.ms} ms` : `${(r.ms / 1000).toFixed(1)} s`}${r.polls ? ` (${r.polls} check${r.polls === 1 ? '' : 's'})` : ''}${typeof r.cost === 'number' ? `, about $${r.cost.toFixed(3)} at your price` : ''}.` : 'The test didn’t work.'}</b>
      {r.ok && r.preview && r.kind === 'image' && <img src={r.preview} alt="What the service made" className="gs-preview" />}
      {r.ok && r.preview && r.kind === 'audio' && <audio controls src={r.preview} />}
      {r.ok && r.preview && r.kind === 'video' && <video controls src={r.preview} className="gs-preview" />}
      {r.ok && <span className="qc-help">Saved as {r.file} ({Math.round((r.bytes || 0) / 1024)} KB{r.seconds ? `, ${r.seconds} s` : ''}).</span>}
      {!r.ok && <span className="qc-err">{r.error}</span>}
      {r.sent && (
        <details className="gs-sent" open={!r.ok}>
          <summary>What Kea sent (never the key)</summary>
          <code>
            {r.sent.method} {r.sent.url}
          </code>
          {r.sent.body && <pre>{r.sent.body}</pre>}
        </details>
      )}
    </div>
  );
}
