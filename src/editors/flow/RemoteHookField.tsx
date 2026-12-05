// Pipelines from anywhere (Kea 0.136): the Webhook and Kea form steps' settings that talk to the Kea account server.
//   - webhook / keaform: make the link (or form page), show it with Copy, how many calls are waiting, Test call.
//   - webhook-signed (Advanced): signed calls only, with the signing key shown once and how to sign.
//   - webhook-secret (Advanced): a new secret (the old link works 24 hours more), or delete the link.
//   - webhook-gform (Advanced): the Google Form script that sends each answer here (so answers are kept while every PC
//     is off; Google's own form checks need this PC's Google sign-in, so they only run while Kea runs).
// An account server without webhooks says so plainly ("needs a newer Kea account server") and nothing is made.
import { useEffect, useState } from 'react';
import { AlertTriangle, Copy, ExternalLink, KeyRound, Link2, Loader2, Send, Trash2 } from 'lucide-react';
import { toast, useTabs } from '../../store';
import { remote, type Availability, type HookInfo } from '../../lib/pipelines/remoteApi';
import { googleFormScript } from '../../lib/pipelines/remoteSpecs';
import { must } from '../../lib/pipelines/triggerApi';
import type { FieldSpec, FlowNode } from '../../lib/pipelines/types';
import './remote.css';

const copy = (text: string, what = 'Copied') => navigator.clipboard.writeText(text).then(() => toast(what, 'success'));
const ago = (ms?: number | null) => {
  if (!ms) return '';
  const m = Math.round((Date.now() - ms) / 60_000);
  return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} days ago`;
};

/** The link's state, shared by the step's fields (one request per step id, refreshed on demand). */
const cache = new Map<string, { at: number; p: Promise<HookInfo> }>();
function loadInfo(id: string, force = false): Promise<HookInfo> {
  const c = cache.get(id);
  if (c && !force && Date.now() - c.at < 10_000) return c.p;
  const p = must(remote.info(id)).catch((e) => ({ available: false, text: String(e?.message || e) }) as HookInfo);
  cache.set(id, { at: Date.now(), p });
  return p;
}
function useHook(id: string) {
  const [info, setInfo] = useState<HookInfo | null>(null);
  const [n, setN] = useState(0);
  useEffect(() => {
    let live = true;
    if (!id) return setInfo(null);
    loadInfo(id, n > 0).then((i) => live && setInfo(i));
    return () => {
      live = false;
    };
  }, [id, n]);
  return { info, reload: () => setN((x) => x + 1), set: (i: HookInfo) => (cache.set(id, { at: Date.now(), p: Promise.resolve(i) }), setInfo(i)) };
}
function useAvailability() {
  const [a, setA] = useState<Availability | null>(null);
  useEffect(() => {
    let live = true;
    must(remote.availability())
      .then((x) => live && setA(x))
      .catch((e) => live && setA({ ok: false, state: 'error', text: String(e?.message || e) }));
    return () => {
      live = false;
    };
  }, []);
  return a;
}

function Problem({ text }: { text: string }) {
  return (
    <span className="fl-help bad rh-problem" data-testid="remote-problem">
      <AlertTriangle size={13} /> {text}
    </span>
  );
}

export function RemoteHookField({ f, node, onChange }: { f: FieldSpec; node: FlowNode; onChange: (key: string, v: any, coalesce?: boolean) => void }) {
  if (f.picker === 'webhook-signed') return <SignedField node={node} onChange={onChange} />;
  if (f.picker === 'webhook-secret') return <SecretTools node={node} onChange={onChange} />;
  if (f.picker === 'webhook-gform') return <GoogleFormScript node={node} />;
  return <LinkField node={node} onChange={onChange} />;
}

/** The pipeline file open in the active tab (a pipeline in an organization's shared folder makes its links there). */
const activePath = () => {
  const s = useTabs.getState() as any;
  return String(s.tabs.find((t: any) => t.id === s.activeId)?.path || '');
};

function LinkField({ node, onChange }: { node: FlowNode; onChange: (key: string, v: any) => void }) {
  const id = String(node.config.hookId || '');
  const isForm = node.type === 'keaform';
  const isEvent = node.type === 'org-event';
  const avail = useAvailability();
  const { info, reload } = useHook(id);
  const [busy, setBusy] = useState('');
  const [said, setSaid] = useState('');
  const make = async () => {
    setBusy('make');
    try {
      const r = await must(remote.create({ kind: node.type, title: node.title, config: node.config, path: activePath() }));
      onChange('hookId', r.hookId);
      // (An organization's: remembered in the step, so any PC with the pipeline knows where its trigger lives.)
      if (r.orgId) onChange('orgId', r.orgId);
      if (r.orgName) onChange('orgName', r.orgName);
      if (isEvent) {
        toast('Connected. Save the pipeline and turn it on (Active) on the organization’s runner PC.', 'success');
        return;
      }
      if (!r.kept) toast('Windows can’t protect saved secrets on this PC, so copy the link now: Kea can’t show its secret again.', 'error');
      toast(isForm ? 'Form page made. Save the pipeline and turn it on (Active) to take answers.' : 'Link made. Save the pipeline and turn it on (Active) to take calls.', 'success');
    } catch (e: any) {
      toast(String(e?.message || e), 'error');
    } finally {
      setBusy('');
    }
  };
  const test = async () => {
    setBusy('test');
    setSaid('');
    try {
      const r = await must(remote.test(id));
      setSaid(r.text);
      reload();
    } catch (e: any) {
      setSaid(String(e?.message || e));
    } finally {
      setBusy('');
    }
  };
  if (!avail) return <span className="fl-help">Checking with your Kea account…</span>;
  if (!avail.ok && !isEvent && (avail.state !== 'offline' || !id)) return <Problem text={avail.text} />;
  if (!id && isEvent)
    return (
      <div className="rh-box" data-testid="remote-make">
        <button className="btn sm primary" disabled={!!busy} onClick={make}>
          {busy ? <Loader2 size={14} className="spin-slow" /> : <Link2 size={14} />} Connect to the organization
        </button>
        <span className="fl-help">Save this pipeline in one of the organization’s shared folders first. The organization’s server keeps its events while its PCs are off.</span>
      </div>
    );
  if (!id)
    return (
      <div className="rh-box" data-testid="remote-make">
        <button className="btn sm primary" disabled={!!busy} onClick={make}>
          {busy ? <Loader2 size={14} className="spin-slow" /> : <Link2 size={14} />} {isForm ? 'Make the form page' : 'Make the link'}
        </button>
        <span className="fl-help">{isForm ? 'A page anyone with the link can fill in, kept by your Kea account.' : 'An address other apps can call, kept by your Kea account.'} It works while this PC is off; a PC that runs your pipelines picks the calls up.</span>
      </div>
    );
  if (!info) return <span className="fl-help">Loading the link…</span>;
  if (!info.available) return <Problem text={info.text || ''} />;
  if (info.missing)
    return (
      <div className="rh-box">
        <Problem text={info.text || ''} />
        <button className="btn sm" onClick={() => onChange('hookId', '')}>
          Forget it
        </button>
      </div>
    );
  const on = info.status === 'active';
  const orgNote = (info as any).org ? (
    <span className="fl-help" data-testid="remote-org">
      {(info as any).needsApproval ? 'Waiting for approval: this pipeline uses saved connections and was changed by someone who doesn’t run the organization’s pipelines. ' : ''}Runs on the organization’s runner PC (Settings → Pipelines).
    </span>
  ) : null;
  if (isEvent)
    return (
      <div className="rh-box" data-testid="remote-link">
        <span className={`rh-state ${on ? 'on' : ''}`} data-testid="remote-state">
          <span className="fl-trig-dot" />
          {on ? 'Listening for the event' : 'Off: turn the pipeline on (Active) on the organization’s runner PC'}
          {info.queued ? ` · ${info.queued} waiting for a PC` : ''}
          {info.lastEventAt ? ` · last ${ago(info.lastEventAt)}` : ''}
        </span>
        {orgNote}
        <button className="btn sm ghost" onClick={reload}>
          Refresh
        </button>
      </div>
    );
  return (
    <div className="rh-box" data-testid="remote-link">
      {orgNote}
      <div className="rh-url">
        <input className="input rh-url-text" readOnly value={info.url || ''} onFocus={(e) => e.currentTarget.select()} aria-label={isForm ? 'Form page link' : 'Webhook link'} data-testid="remote-url" />
        <button className="btn sm" title="Copy the link" onClick={() => copy(info.url || '', 'Link copied')} data-testid="remote-copy">
          <Copy size={14} /> Copy
        </button>
      </div>
      {!isForm && !info.hasSecret && !info.signed && <span className="fl-help">This PC doesn’t have the secret end of this link (it was made on another PC). Make a new secret under Advanced to see the whole link here.</span>}
      {!isForm && info.signed && <span className="fl-help">Signed calls only (Advanced): callers sign each call with the signing key.</span>}
      <span className={`rh-state ${on ? 'on' : ''}`} data-testid="remote-state">
        <span className="fl-trig-dot" />
        {on ? (isForm ? 'Taking answers' : 'Taking calls') : isForm ? 'Off: turn the pipeline on (Active) to take answers' : 'Off: turn the pipeline on (Active) to take calls'}
        {info.queued ? ` · ${info.queued} waiting for a PC` : ''}
        {info.running ? ` · ${info.running} running` : ''}
        {info.lastEventAt ? ` · last ${ago(info.lastEventAt)}` : ''}
      </span>
      <div className="rh-actions">
        {isForm ? (
          <a className="btn sm" href={info.url} target="_blank" rel="noreferrer">
            <ExternalLink size={14} /> Open the form
          </a>
        ) : (
          <button className="btn sm tonal" disabled={!!busy} onClick={test} title="Sends one example call to the link, the way another app would" data-testid="remote-test">
            {busy === 'test' ? <Loader2 size={14} className="spin-slow" /> : <Send size={14} />} Test call
          </button>
        )}
        <button className="btn sm ghost" onClick={reload}>
          Refresh
        </button>
      </div>
      {said && <span className="fl-help" role="status">{said}</span>}
      {!isForm && <span className="fl-help">Send a POST with JSON, a form or text (up to 256 KB). The call is answered at once (“queued”); the pipeline’s results never go back to the caller.</span>}
      {avail.state === 'offline' && <span className="fl-help">{avail.text}</span>}
    </div>
  );
}

function SignedField({ node, onChange }: { node: FlowNode; onChange: (key: string, v: any) => void }) {
  const id = String(node.config.hookId || '');
  const { info, set } = useHook(id);
  const [busy, setBusy] = useState(false);
  if (!id) return <span className="fl-help">Make the link first.</span>;
  const signed = !!info?.signed;
  const flip = async () => {
    setBusy(true);
    try {
      const i = await must(remote.setSigned(id, !signed));
      set(i);
      onChange('signed', !!i.signed);
    } catch (e: any) {
      toast(String(e?.message || e), 'error');
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="rh-box">
      <label className="fl-field inline">
        <button role="switch" aria-checked={signed} aria-label="Signed calls only" className={`switch ${signed ? 'on' : ''}`} disabled={busy || !info?.available} onClick={flip} data-testid="remote-signed">
          <span />
        </button>
        <span className="fl-help">For senders that can sign: each call must carry X-Kea-Signature, and a call more than 5 minutes old or sent twice is refused.</span>
      </label>
      {signed && (
        <>
          {info?.signingKey ? (
            <div className="rh-url">
              <input className="input rh-url-text" readOnly value={info.signingKey} aria-label="Signing key" />
              <button className="btn sm" onClick={() => copy(info.signingKey!, 'Signing key copied')}>
                <KeyRound size={14} /> Copy key
              </button>
            </div>
          ) : (
            <span className="fl-help">This PC doesn’t have the signing key. Turn this off and on again for a new one.</span>
          )}
          <span className="fl-help">
            How to sign: X-Kea-Signature: t=&lt;unix seconds&gt;,v1=&lt;hex HMAC-SHA256 of “t.body” with the key (base64url-decoded)&gt;. The link’s secret isn’t needed then.
          </span>
        </>
      )}
    </div>
  );
}

function SecretTools({ node, onChange }: { node: FlowNode; onChange: (key: string, v: any) => void }) {
  const id = String(node.config.hookId || '');
  const { set } = useHook(id);
  const [busy, setBusy] = useState(false);
  if (!id) return <span className="fl-help">Make the link first.</span>;
  const isForm = node.type === 'keaform';
  return (
    <div className="rh-actions">
      {!isForm && (
        <button
          className="btn sm"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            try {
              set(await must(remote.rotate(id)));
              toast('New secret made. Give the new link to the services that call it: the old one works for 24 hours more.', 'success');
            } catch (e: any) {
              toast(String(e?.message || e), 'error');
            } finally {
              setBusy(false);
            }
          }}
        >
          <KeyRound size={14} /> Make a new secret
        </button>
      )}
      <button
        className="btn sm ghost"
        disabled={busy}
        onClick={async () => {
          if (!window.confirm(isForm ? 'Delete this form page? Its link stops working at once, and answers waiting for a PC are dropped.' : 'Delete this link? It stops working at once, and calls waiting for a PC are dropped.')) return;
          setBusy(true);
          try {
            await must(remote.remove(id));
            onChange('hookId', '');
          } catch (e: any) {
            toast(String(e?.message || e), 'error');
          } finally {
            setBusy(false);
          }
        }}
      >
        <Trash2 size={14} /> {isForm ? 'Delete the form page' : 'Delete the link'}
      </button>
    </div>
  );
}

function GoogleFormScript({ node }: { node: FlowNode }) {
  const id = String(node.config.hookId || '');
  const { info } = useHook(id);
  const [open, setOpen] = useState(false);
  if (!id) return <span className="fl-help">Make the link first.</span>;
  const url = info?.url && info.hasSecret ? info.url : '';
  return (
    <div className="rh-box">
      <span className="fl-help">
        The Google Form step checks for answers with your Google sign-in, which stays on this PC, so it only checks while Kea is running (answers sent while it’s off are picked up when it’s back). To have every answer kept even while all your PCs are off, add this
        script to the form: it sends each answer to this webhook.
      </span>
      <button className="btn sm" onClick={() => setOpen((o) => !o)} disabled={!url}>
        {open ? 'Hide the script' : 'Show the script'}
      </button>
      {!url && <span className="fl-help">This PC doesn’t have the whole link: make a new secret first (above).</span>}
      {open && url && (
        <>
          <pre className="rh-code">{googleFormScript(url)}</pre>
          <button className="btn sm" onClick={() => copy(googleFormScript(url), 'Script copied')}>
            <Copy size={14} /> Copy the script
          </button>
          <ol className="fl-help rh-steps">
            <li>In the Google Form, click ⋮ and then Apps Script.</li>
            <li>Delete what’s there, paste the script, and save.</li>
            <li>Choose “setup” in the list of functions and click Run.</li>
            <li>Click Review permissions and choose your account. Google says it hasn’t checked the app: it’s your own script, so click Advanced, then Go to the project, then Allow.</li>
            <li>Send a test answer. It shows here as a call.</li>
          </ol>
        </>
      )}
    </div>
  );
}
