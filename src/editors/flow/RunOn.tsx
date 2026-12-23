// Run on another of my PCs (Kea 0.189, owner 2026-12-20: "build pipelines from my laptop and run them on my PC,
// especially if I have to render something"). The pipeline's ⋯ menu lists the PCs that take runs from this one
// ("Let my other PCs run pipelines here" on that PC); only the pipeline's steps travel (electron/core/account/pipelineRemote.cjs
// sendRun), never its files. While a sent run is going, a small chip beside Run says where, with Stop.
import { useEffect, useState } from 'react';
import { Monitor, Square } from 'lucide-react';
import { toast } from '../../store';
import { remote, type RunnerPc, type SentRun } from '../../lib/pipelines/remoteApi';
import { serializeFlow } from '../../lib/pipelines/format';
import type { Flow } from '../../lib/pipelines/types';

type Res<T> = { ok: true; value: T } | { ok: false; error: string };
const val = async <T,>(p: Promise<Res<T>>): Promise<T> => {
  const r = await p;
  if (!r.ok) throw new Error(r.error);
  return r.value;
};
const nameOf = (path: string | null, flow: Flow) => (path ? path.split(/[\\/]/).pop()!.replace(/\.keaflow$/i, '') : flow.name || 'Pipeline');

// The runs this PC sent that are still waiting or going, by pipeline name (shared by every open pipeline).
const going = new Map<string, SentRun>();
const listeners = new Set<() => void>();
let timer: ReturnType<typeof setTimeout> | null = null;
function poll() {
  if (timer) return;
  timer = setTimeout(async () => {
    timer = null;
    try {
      const { jobs } = await val(remote.jobs(20));
      const me = (await val(remote.runners())).me.id;
      for (const [k, j] of [...going]) {
        const now = jobs.find((x) => x.id === j.id);
        if (!now || !['queued', 'running'].includes(now.status)) going.delete(k);
        else going.set(k, now);
      }
      for (const j of jobs) if (j.from === me && ['queued', 'running'].includes(j.status) && !going.has(j.pipelineName)) going.set(j.pipelineName, j);
    } catch {}
    listeners.forEach((f) => f());
    // (Only while something is going: about one small request every 15 seconds; nothing at all otherwise.)
    if (going.size) poll();
  }, 15_000);
}

/** The ⋯ menu's "Run on <PC>" items: nothing when no other PC takes runs. */
export function RunOnItems({ flow, path, close }: { flow: Flow; path: string | null; close: () => void }) {
  const [pcs, setPcs] = useState<RunnerPc[]>([]);
  useEffect(() => {
    let live = true;
    val(remote.runners())
      .then((r) => live && r.jobs && setPcs(r.list.filter((x) => x.id !== r.me.id && x.on && x.jobs)))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, []);
  if (!pcs.length) return null;
  const send = async (pc: RunnerPc) => {
    close();
    try {
      const name = nameOf(path, flow);
      const r = await val(remote.sendRun({ to: pc.id, flow: serializeFlow(flow), path, name }));
      going.set(name, r.job);
      listeners.forEach((f) => f());
      poll();
      toast(r.online ? `Sent to ${pc.name}. It runs there with that PC’s files, and its files stay there. You’ll get a notice when it ends.` : `${pc.name} is off right now. It runs when ${pc.name} is on (within a day), and you’ll get a notice when it ends.`, 'success');
    } catch (e: any) {
      toast(String(e?.message || e), 'error');
    }
  };
  return (
    <>
      {pcs.map((pc) => (
        <button key={pc.id} className="menu-item" onClick={() => send(pc)} data-testid="flow-run-on">
          <Monitor size={16} /> Run on {pc.name}
        </button>
      ))}
    </>
  );
}

/** Beside Run while this pipeline is running on another PC: where, and Stop. */
export function SentRunChip({ flow, path }: { flow: Flow; path: string | null }) {
  const [, tick] = useState(0);
  useEffect(() => {
    const f = () => tick((n) => n + 1);
    listeners.add(f);
    if (!going.size) poll();
    return () => {
      listeners.delete(f);
    };
  }, []);
  const name = nameOf(path, flow);
  const j = going.get(name);
  const [pcName, setPcName] = useState('');
  useEffect(() => {
    if (!j) return;
    val(remote.runners())
      .then((r) => setPcName(r.list.find((x) => x.id === j.to)?.name || 'your other PC'))
      .catch(() => {});
  }, [j?.id]);
  if (!j) return null;
  const stop = () =>
    val(remote.cancelJob(j.id))
      .then(() => toast(j.status === 'queued' ? 'Cancelled.' : `Stopping it on ${pcName}…`))
      .catch((e) => toast(String(e?.message || e), 'error'));
  return (
    <span className="fl-est" title={j.cancel ? 'Stopping…' : j.step ? `Now: ${j.step}` : ''} data-testid="flow-sent-run">
      <Monitor size={12} /> {j.status === 'queued' ? `Waiting for ${pcName || '…'}` : `Running on ${pcName || '…'}`}
      <button className="icon-btn sm" title="Stop it there" onClick={stop} aria-label="Stop it there">
        <Square size={11} />
      </button>
    </span>
  );
}
