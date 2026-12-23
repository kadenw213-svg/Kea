// Settings › Packs: one switch per pack in this copy of Kea (src/core/packs/registry.ts; the loader in the main process
// does the turning on and off). Advanced adds what each pack brings and, for a pack that is off, deleting what it
// kept on this PC.
import { useState } from 'react';
import { setPackOn, usePacks } from '../../core/packs/registry';
import type { PackInfo } from '../../core/packs/types';
import { api } from '../../lib/api';
import { toast } from '../../store';

/** The day and time a job last ran. */
const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '');

/** What a pack adds, one line each (Advanced). */
export function packAdds(p: PackInfo): string[] {
  const m = p.manifest;
  if (!m) return [];
  const out: string[] = [];
  if (m.workspace) out.push(`Workspace: ${m.workspace.name}`);
  if (m.places.length) out.push(`Places: ${m.places.map((x) => x.label).join(', ')}`);
  if (m.tools.length) out.push(`AI tools: ${m.tools.join(', ')}`);
  for (const j of m.jobs) {
    const ran = p.jobs.find((x) => x.id === j.id);
    out.push(`In the background: ${j.about || j.id}${ran?.error ? ` Last problem: ${ran.error}` : ran?.last ? ` Last ran ${when(ran.last)}.` : ''}`);
  }
  if (m.dates) out.push('Adds its dates to the calendar');
  return out;
}

function PackRow({ p, showAdvanced }: { p: PackInfo; showAdvanced: boolean }) {
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState(false);
  const turn = async () => {
    setBusy(true);
    try {
      await setPackOn(p.id, !p.on);
    } catch (e) {
      toast(String((e as Error)?.message || e), 'error');
    }
    setBusy(false);
  };
  const clear = async () => {
    setAsking(false);
    const r = await api.packs.op('clearData', { id: p.id });
    if (r.ok) toast(`${p.name}: what it kept on this PC is deleted`, 'success');
    else toast(r.error, 'error');
  };
  return (
    <div className="srow" data-pack={p.id}>
      <div className="srow-text">
        <div className="srow-label">{p.name}</div>
        <div className="srow-help open">
          <span className="srow-hint">{p.canRun ? p.about : p.why}</span>
        </div>
        {showAdvanced && (
          <div className="srow-help open" data-pack-adds>
            <span className="srow-hint">
              Version {p.version}
              {packAdds(p).map((line) => (
                <span key={line}>
                  <br />
                  {line}
                </span>
              ))}
            </span>
          </div>
        )}
        {showAdvanced && !p.on && p.hasData && (
          <div className="sextras">
            {asking ? (
              <>
                <span className="muted">Delete what {p.name} kept on this PC and its settings? Files it saved in your folders stay.</span>
                <button className="btn sm danger" onClick={clear}>
                  Delete
                </button>
                <button className="btn sm" onClick={() => setAsking(false)}>
                  Keep
                </button>
              </>
            ) : (
              <button className="btn sm" onClick={() => setAsking(true)}>
                Delete {p.name}’s data on this PC…
              </button>
            )}
          </div>
        )}
      </div>
      <div className="srow-ctl">
        <button role="switch" aria-checked={p.on} aria-label={`${p.name}: ${p.on ? 'on' : 'off'}`} disabled={busy || !p.canRun} className={`switch ${p.on ? 'on' : ''}`} onClick={turn}>
          <span />
        </button>
      </div>
    </div>
  );
}

export function PacksPanel({ showAdvanced }: { showAdvanced: boolean }) {
  const packs = usePacks();
  if (!packs.length) return <p className="sblurb">This copy of Kea has no packs.</p>;
  return (
    <>
      {packs.map((p) => (
        <PackRow key={p.id} p={p} showAdvanced={showAdvanced} />
      ))}
    </>
  );
}
