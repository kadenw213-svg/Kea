// Your own API (Kea 0.150): paste an API's OpenAPI description (JSON or YAML), the web address of one, or a single curl
// command, and Kea makes a saved API of it (lib/pipelines/apiImport.ts). Its operations become tools an AI step may call
// and ready-made steps. A key in what was pasted (curl's Authorization header, an api_key in the address) is taken out
// and saved as a Connection for the API's own site only; the saved API keeps just its name.
import { useState } from 'react';
import { Check, KeyRound, Loader2, Network, Trash2 } from 'lucide-react';
import { api as kea } from '../../lib/api';
import { apiHost, isCurl, parseCurl, parseOpenApi, type FoundSecret, type SavedApi } from '../../lib/pipelines/apiImport';
import { useSavedApis } from '../../lib/pipelines/savedApis';
import { credentials } from '../../lib/pipelines/triggerApi';
import { toast } from '../../store';

const AUTH_WORDS: Record<string, string> = { none: 'No sign-in', bearer: 'A token (Authorization: Bearer)', key: 'A key (Authorization: Key …)', header: 'A key in a header', query: 'A key in the address', basic: 'User name and password' };

/** Read a pasted text (or the description at a web address) as a saved API. */
async function readPasted(text: string): Promise<{ api: SavedApi; secret: FoundSecret | null }> {
  const t = text.trim();
  if (isCurl(t)) return parseCurl(t);
  let body = t;
  let specUrl: string | undefined;
  if (/^https?:\/\/\S+$/.test(t)) {
    specUrl = t;
    if (!kea.pipelinesWeb) throw new Error('This copy of Kea can’t fetch the description. Paste its text instead.');
    const r = await kea.pipelinesWeb('http', { method: 'GET', url: t, timeout: 30, maxMB: 10, run: 'api-import', failOnError: true });
    if (r?.error) throw new Error(String(r.error));
    const it = r?.items?.[0];
    if (it?.text) body = it.text;
    else if (it?.json) {
      const { _response, ...rest } = it.json;
      body = JSON.stringify(rest);
    } else throw new Error('That address didn’t give back an OpenAPI description.');
  }
  const yaml = /^[{[]/.test(body.trim()) ? undefined : (await import('js-yaml')).load;
  return { api: parseOpenApi(body, { loadYaml: yaml as any, specUrl }), secret: null };
}

export function ApiPanel({ onSaved }: { onSaved?: (name: string) => void }) {
  const apis = useSavedApis((s) => s.apis);
  const saveApi = useSavedApis((s) => s.save);
  const removeApi = useSavedApis((s) => s.remove);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [draft, setDraft] = useState<SavedApi | null>(null);
  const [found, setFound] = useState<FoundSecret | null>(null);
  const [key, setKey] = useState('');
  const [name, setName] = useState('');
  const read = async () => {
    setBusy(true);
    setError('');
    try {
      const r = await readPasted(text);
      setDraft(r.api);
      setName(r.api.name);
      setFound(r.secret);
      // (A key found in a curl command is kept only until it's saved, and never shown again.)
      setText(r.secret ? text.split(r.secret.value).join('••••') : text);
    } catch (e: any) {
      setError(String(e?.message || e));
      setDraft(null);
    } finally {
      setBusy(false);
    }
  };
  const save = async () => {
    if (!draft) return;
    setBusy(true);
    setError('');
    try {
      const nm = name.trim() || draft.name;
      if (apis.some((a) => a.name.toLowerCase() === nm.toLowerCase())) throw new Error(`There’s already an API called “${nm}”. Give this one another name, or remove the old one first.`);
      // (An API that signs in always names its Connection, so a step using it offers "Connect" until the key is there.)
      let connection = draft.auth.type !== 'none' ? `${nm} key` : '';
      const secret = key.trim() || found?.value || '';
      if (secret && draft.auth.type !== 'none') {
        const r = await credentials.addForSite({ name: `${nm} key`, secret, host: apiHost(draft), kind: draft.auth.type as any, ...(draft.auth.headerName ? { headerName: draft.auth.headerName } : {}), ...(draft.auth.paramName ? { paramName: draft.auth.paramName } : {}) });
        if (!r?.ok) throw new Error(r?.error || 'Kea couldn’t save the key.');
        connection = r.value.credential.name;
      }
      await saveApi({ ...draft, name: nm, connection });
      toast(`${nm}: ${draft.ops.length} operation${draft.ops.length === 1 ? '' : 's'} ready. Tick them under “Outside tools it may use” in an AI step, or find them in the step list.`, 'success');
      setDraft(null);
      setFound(null);
      setKey('');
      setText('');
      onSaved?.(nm);
    } catch (e: any) {
      setError(String(e?.message || e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="qc-api" data-testid="qc-api">
      <p className="conn-note">Paste the OpenAPI description (JSON or YAML), its web address, or a curl command. Kea only reads it: nothing is called until a step or the AI uses an operation.</p>
      {apis.length > 0 && (
        <div className="qc-svc-list">
          {apis.map((a) => (
            <div key={a.name} className="qc-svc on" data-api={a.name}>
              <div className="qc-svc-head">
                <span className="qc-svc-mark" aria-hidden>
                  <Network size={14} />
                </span>
                <span className="qc-svc-name">
                  {a.name}
                  <span className="qc-svc-state">
                    <Check size={12} className="conn-ok" /> {a.ops.length} operation{a.ops.length === 1 ? '' : 's'} · {apiHost(a)}
                    {a.connection ? ` · signs in as “${a.connection}”` : ''}
                  </span>
                </span>
                <button className="icon-btn sm" title={`Remove ${a.name}`} onClick={() => removeApi(a.name)}>
                  <Trash2 size={14} />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
      {!draft && (
        <>
          <textarea className="input qc-api-text" rows={4} spellCheck={false} placeholder={'curl https://api.example.com/v1/items -H "Authorization: Bearer …"\nor https://api.example.com/openapi.json\nor the description itself'} value={text} onChange={(e) => setText(e.target.value)} aria-label="OpenAPI description or curl command" data-testid="qc-api-text" />
          <div className="qc-row end">
            <button className="btn primary sm" disabled={!text.trim() || busy} onClick={read} data-testid="qc-api-read">
              {busy ? <Loader2 size={14} className="spin" /> : null} Read it
            </button>
          </div>
        </>
      )}
      {draft && (
        <div className="qc-api-draft" data-testid="qc-api-draft">
          <label className="qc-api-line">
            <span>Name</span>
            <input className="input" value={name} onChange={(e) => setName(e.target.value)} aria-label="API name" />
          </label>
          <span className="qc-help">
            {draft.baseUrl} · {AUTH_WORDS[draft.auth.type]}
            {draft.auth.headerName ? ` (${draft.auth.headerName})` : draft.auth.paramName ? ` (${draft.auth.paramName})` : ''} · {draft.ops.length} operation{draft.ops.length === 1 ? '' : 's'}
          </span>
          <ul className="qc-tools">
            {draft.ops.slice(0, 8).map((o) => (
              <li key={o.id}>
                <b>
                  {o.method} {o.path}
                </b>
                {o.changes ? <span className="qc-tag">changes things · asks first</span> : <span className="qc-tag ro">reads only</span>}
                {o.summary !== `${o.method} ${o.path}` && <span>{o.summary}</span>}
              </li>
            ))}
            {draft.ops.length > 8 && <li className="qc-help">…and {draft.ops.length - 8} more</li>}
          </ul>
          {draft.auth.type !== 'none' && (
            <>
              {found ? (
                <span className="qc-said ok">
                  <KeyRound size={12} /> Kea found a key in the command. It’s saved as “{name.trim() || draft.name} key”, only for {apiHost(draft)}, never in the API or the pipeline.
                </span>
              ) : (
                <div className="qc-row">
                  <KeyRound size={15} className="qc-ico" />
                  <input className="input" type="password" autoComplete="off" placeholder={`Paste the key for ${apiHost(draft)} (you can add it later)`} value={key} onChange={(e) => setKey(e.target.value)} aria-label="API key" />
                </div>
              )}
            </>
          )}
          <div className="qc-row end">
            <button className="btn sm ghost" onClick={() => (setDraft(null), setFound(null))}>
              Back
            </button>
            <button className="btn primary sm" disabled={busy} onClick={save} data-testid="qc-api-save">
              {busy ? <Loader2 size={14} className="spin" /> : null} Save the API
            </button>
          </div>
        </div>
      )}
      {error && <span className="qc-err">{error}</span>}
    </div>
  );
}
