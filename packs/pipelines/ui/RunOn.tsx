// Run on another of my PCs (owner 2026-12-20: "build pipelines from my laptop and run them on my PC, especially if I
// have to render something"). The pipeline's ⋯ menu lists the PCs that take runs from this one ("Let my other PCs run
// pipelines here" on that PC). What travels is the pipeline's folder: its description, instructions and scripts
// (electron/core/account/pipelineRemote.cjs sendRun), never footage or what it makes. While a sent run is going, a
// small line beside Run says where, with Stop.
import { useEffect, useState } from 'react';
import { Monitor, Square } from 'lucide-react';
import { toast } from '../../../src/core/packs/api/store';
import { remote, type RunnerPc, type SentRun } from '../../../src/core/packs/api/remoteRuns';

type Res<T> = { ok: true; value: T } | { ok: false; error: string };
const val = async <T,>(p: Promise<Res<T>>): Promise<T> => {
  const r = await p;
  if (!r.ok) throw new Error(r.error);
  return r.value;
};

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
export function RunOnItems({ file, name, close }: { file: string; name: string; close: () => void }) {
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
      const r = await val(remote.sendRun({ to: pc.id, path: file, name }));
      going.set(name, r.job);
      listeners.forEach((f) => f());
      poll();
      toast(r.online ? `Sent to ${pc.name}. It runs there with that PC’s files, and what it makes stays there. You’ll get a notice when it ends.` : `${pc.name} is off right now. It runs when ${pc.name} is on (within a day), and you’ll get a notice when it ends.`, 'success');
    } catch (e: any) {
      toast(String(e?.message || e), 'error');
    }
  };
  return (
    <>
      {pcs.map((pc) => (
        <button key={pc.id} className="menu-item" onClick={() => send(pc)} data-testid="pipeline-run-on">
          <Monitor size={16} /> Run on {pc.name}
        </button>
      ))}
    </>
  );
}

/** Beside Run while this pipeline is running on another PC: where, and Stop. */
export function SentRunChip({ name }: { name: string }) {
  const [, tick] = useState(0);
  useEffect(() => {
    const f = () => tick((n) => n + 1);
    listeners.add(f);
    if (!going.size) poll();
    return () => {
      listeners.delete(f);
    };
  }, []);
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
    <span className="pm-sent" title={j.cancel ? 'Stopping…' : j.step ? `Now: ${j.step}` : ''} data-testid="pipeline-sent-run">
      <Monitor size={12} /> {j.status === 'queued' ? `Waiting for ${pcName || '…'}` : `Running on ${pcName || '…'}`}
      <button className="icon-btn sm" title="Stop it there" onClick={stop} aria-label="Stop it there">
        <Square size={11} />
      </button>
    </span>
  );
}
