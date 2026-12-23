// Settings → Pipelines (Kea 0.136): "PCs that run my pipelines". Webhook and Kea form calls wait on Kea's server while
// your PCs are off; a PC with this switch on picks them up and runs them (electron/core/account/pipelineRemote.cjs). The list shows
// every such PC of your account, when it was last seen, and lets you remove one.
import { useEffect, useState } from 'react';
import { Monitor, Trash2 } from 'lucide-react';
import { toast } from '../../store';
import { remote, type RemoteRun, type RunnersInfo } from '../../../packs/pipelines/lib/remoteApi';
import { must } from '../../core/connect/credentials';
import '../../../packs/pipelines/ui/flow/remote.css';
import { PackSlot } from '../../core/packs/PackSlot';

const seen = (ms: number | null) => {
  if (!ms) return 'never';
  const m = Math.round((Date.now() - ms) / 60_000);
  return m < 2 ? 'just now' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : new Date(ms).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
};
const RUN_WORDS: Record<string, string> = { ok: 'Ran', running: 'Running', failed: 'Failed', skipped: 'Skipped', duplicate: 'Already ran', released: 'Handed back' };

export function RunnerPcs() {
  const [info, setInfo] = useState<RunnersInfo | null>(null);
  const [runs, setRuns] = useState<RemoteRun[]>([]);
  const [busy, setBusy] = useState(false);
  const load = () =>
    must(remote.runners())
      .then((r) => {
        setInfo(r);
        if (r.available) must(remote.runs(10)).then((x) => setRuns(x.runs || [])).catch(() => {});
      })
      .catch((e) => setInfo({ available: false, text: String(e?.message || e), me: { id: '', name: '', on: false }, list: [] }));
  useEffect(() => {
    load();
  }, []);
  if (!info) return null;
  const flip = async () => {
    setBusy(true);
    try {
      setInfo(await must(remote.setRunner(!info.me.on)));
    } catch (e: any) {
      toast(String(e?.message || e), 'error');
    } finally {
      setBusy(false);
    }
  };
  const flipTake = async () => {
    setBusy(true);
    try {
      setInfo(await must(remote.setTakeRuns(!info.me.takeRuns)));
    } catch (e: any) {
      toast(String(e?.message || e), 'error');
    } finally {
      setBusy(false);
    }
  };
  const others = info.list.filter((r) => r.id !== info.me.id);
  const mine = info.list.find((r) => r.id === info.me.id);
  return (
    <section data-testid="pl-runners">
      <h3>PCs that run my pipelines</h3>
      <p className="pl-sub">Webhooks and Kea forms are answered by Kea’s server, so they take calls while your PCs are off. The calls wait there (up to 7 days) until a PC below is on; it runs them then, with the pipeline’s published version.</p>
      <div className="pl-list">
        <div className="pl-row rp-row">
          <Monitor size={16} />
          <div className="pl-main">
            <span className="pl-name">This PC runs my pipelines when I’m away</span>
            <span className={`pl-sub ${info.me.on && mine?.online ? 'on' : ''}`}>
              {info.me.name}
              {mine ? ` · last seen ${seen(mine.lastSeen)}` : ''}
              {info.lastPoll?.error ? ` · ${info.lastPoll.error}` : ''}
            </span>
          </div>
          <button role="switch" aria-checked={info.me.on} aria-label="This PC runs my pipelines when I’m away" className={`switch ${info.me.on ? 'on' : ''}`} disabled={busy} onClick={flip} data-testid="pl-runner-switch">
            <span />
          </button>
        </div>
        {info.jobs && (
          <div className="pl-row rp-row">
            <Monitor size={16} />
            <div className="pl-main">
              <span className="pl-name">Let my other PCs run pipelines here</span>
              <span className="pl-sub">Then “Run on {info.me.name}” in a pipeline’s ⋯ menu on your other PCs runs it here, with this PC’s files, and what it makes stays here. Only the pipeline’s steps come over the internet.</span>
            </div>
            <button role="switch" aria-checked={!!info.me.takeRuns} aria-label="Let my other PCs run pipelines here" className={`switch ${info.me.takeRuns ? 'on' : ''}`} disabled={busy} onClick={flipTake} data-testid="pl-take-runs">
              <span />
            </button>
          </div>
        )}
        {others.map((r) => (
          <div key={r.id} className="pl-row rp-row">
            <Monitor size={16} />
            <div className="pl-main">
              <span className="pl-name">{r.name}</span>
              <span className={`pl-sub ${r.on && r.online ? 'on' : ''}`}>
                {!r.on ? 'Switched off on that PC' : r.online ? 'On now' : `Off · last seen ${seen(r.lastSeen)}`}
                {r.jobs ? ' · takes runs from your other PCs' : ''}
                {r.appVersion ? ` · Kea ${r.appVersion}` : ''}
              </span>
            </div>
            <button
              className="icon-btn sm"
              title="Remove this PC from the list (it stops running your pipelines until its switch is turned on again there)"
              onClick={() =>
                must(remote.removeRunner(r.id))
                  .then(setInfo)
                  .catch((e) => toast(String(e.message), 'error'))
              }
            >
              <Trash2 size={14} />
            </button>
          </div>
        ))}
      </div>
      {!info.available && info.text && <p className="pl-sub bad">{info.text}</p>}
      {info.available && runs.length > 0 && (
        <div className="pl-log" data-testid="pl-remote-runs">
          {runs.map((r) => (
            <div key={r.id} className={`pl-log-row what-${r.status === 'ok' ? 'done' : r.status}`}>
              <time>{new Date(r.startedAt).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</time>
              <span>
                <b>{r.pipelineName || 'Pipeline'}</b> · {RUN_WORDS[r.status] || r.status}
                {r.runner ? ` on ${r.runner === info.me.id ? 'this PC' : info.list.find((x) => x.id === r.runner)?.name || 'another PC'}` : ''}
                {r.summary && r.status !== 'ok' ? `: ${r.summary}` : ''}
              </span>
            </div>
          ))}
        </div>
      )}
      {/* (An organization's runner PCs, from the pack that has organizations.) */}
      <PackSlot name="settings.runnerPcs" />
    </section>
  );
}
