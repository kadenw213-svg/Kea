// In a project's notes (docs/contracts/stage11.md, section 9): its playbooks (the person's rules for answering on a
// channel) and the line that says what the project brain last tidied.
//
// A playbook shows where it stands ("Draft-only until Friday", "Live", "Off"), how many replies went out today
// against its limits, a switch (off is the kill switch: its running reply jobs stop), its words, which the person can
// change, and the limits under Advanced. "Turn all off" stops every playbook at once.
import { useEffect, useState } from 'react';
import { toast } from '../../store';
import { brain, playbooks, type BrainStatus, type Playbook } from '../../lib/api/brain';
import { runs } from '../../lib/api/jobs';
import { timeAgo } from '../../lib/util';

const said = (e: any) => toast(String(e?.message || e).replace(/^Error: /, ''), 'error');

/** A project's playbooks, followed. */
export function usePlaybooks(project: string): Playbook[] {
  const [list, setList] = useState<Playbook[]>([]);
  useEffect(() => {
    if (!window.api.playbooks) return;
    let live = true;
    const read = () =>
      void playbooks
        .list({ project })
        .then((l) => live && setList(l))
        .catch(() => {});
    read();
    const off = playbooks.onEvent(read);
    return () => {
      live = false;
      off();
    };
  }, [project]);
  return list;
}

/** "Draft-only until Fri, Dec 27" · "Live" · "Off". */
export function playbookState(p: Playbook): string {
  if (p.state === 'off') return p.on ? 'Off (every playbook is off)' : 'Off';
  if (p.state === 'draft') return `Draft-only until ${new Date(p.draftUntil).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })}`;
  return 'Live';
}
/** Every playbook was switched off at once (each keeps its own switch for when they come back). */
export const allOff = (list: Playbook[]) => list.some((p) => p.on && p.state === 'off');

/** The section's own control: stop every playbook, or let them go again. */
export function AllPlaybooks({ list }: { list: Playbook[] }) {
  const off = allOff(list);
  if (!off && !list.some((p) => p.state !== 'off')) return null;
  return (
    <button className="link-btn" onClick={() => void playbooks.switch({ all: true, on: off }).catch(said)} data-testid="playbooks-all">
      {off ? 'Turn back on' : 'Turn all off'}
    </button>
  );
}

const PARTS: [keyof Pick<Playbook, 'replyWhen' | 'tone' | 'never' | 'handOver' | 'examples'>, string][] = [
  ['replyWhen', 'Reply when'],
  ['tone', 'Tone'],
  ['never', 'Never answer'],
  ['handOver', 'Hand over to you when'],
  ['examples', 'Examples']
];

function Part({ label, text, onSave }: { label: string; text: string; onSave: (t: string) => void }) {
  const [draft, setDraft] = useState(text);
  useEffect(() => setDraft(text), [text]);
  return (
    <label className="pb-part">
      <span>{label}</span>
      <textarea value={draft} rows={Math.min(8, Math.max(2, draft.split('\n').length))} onChange={(e) => setDraft(e.target.value)} onBlur={() => draft.trim() !== text.trim() && onSave(draft)} />
    </label>
  );
}
function Limit({ label, value, min, max, onSave }: { label: string; value: number; min: number; max: number; onSave: (n: number) => void }) {
  const [draft, setDraft] = useState(String(value));
  useEffect(() => setDraft(String(value)), [value]);
  const keep = () => {
    const n = Math.round(Number(draft));
    if (!Number.isFinite(n) || n === value) return setDraft(String(value));
    onSave(Math.min(max, Math.max(min, n)));
  };
  return (
    <label className="pb-limit">
      <span>{label}</span>
      <input type="number" min={min} max={max} value={draft} onChange={(e) => setDraft(e.target.value)} onBlur={keep} />
    </label>
  );
}

export function PlaybookView({ p }: { p: Playbook }) {
  const save = (change: Record<string, string | number>) => void playbooks.save({ project: p.project, name: p.title, ...change }).catch(said);
  return (
    <article data-testid="playbook-open">
      <div className="note-head">
        <h1>{p.title}</h1>
        <button role="switch" aria-checked={p.on} aria-label={`${p.title}: ${p.on ? 'on' : 'off'}`} className={`switch ${p.on ? 'on' : ''}`} onClick={() => void playbooks.switch({ project: p.project, name: p.title, on: !p.on }).catch(said)} data-testid="playbook-switch">
          <span />
        </button>
      </div>
      <p className="note-meta" data-testid="playbook-state">
        {playbookState(p)}
        {p.channel ? ` · ${p.channel}` : ''} · {p.counts.day} of {p.perDay} today, {p.counts.hour} of {p.perHour} this hour
        {p.state === 'draft' ? ' · every reply waits in the outbox for your yes' : p.state === 'live' && p.visible === 'everyone' ? ' · everyone can see its replies, so each still waits for your yes' : ''}
      </p>
      {PARTS.map(([k, label]) => (
        <Part key={k} label={label} text={p[k]} onSave={(t) => save({ [k]: t })} />
      ))}
      <details className="pb-adv">
        <summary>Advanced</summary>
        <div className="pb-limits">
          <Limit label="Replies an hour, at most" value={p.perHour} min={1} max={200} onSave={(n) => save({ perHour: n })} />
          <Limit label="Replies a day, at most" value={p.perDay} min={1} max={2000} onSave={(n) => save({ perDay: n })} />
          <Limit label="Draft-only days (can only be made longer)" value={p.draftDays} min={p.draftDays} max={60} onSave={(n) => save({ draftDays: n })} />
          <label className="pb-limit">
            <span>Who sees a reply</span>
            <select value={p.visible} onChange={(e) => save({ visible: e.target.value })}>
              <option value="everyone">Everyone (always approved first)</option>
              <option value="one">Only the person it answers</option>
            </select>
          </label>
        </div>
      </details>
      <p className="note-file">Stored as a plain file: {p.path}</p>
    </article>
  );
}

/** "Tidied 2 hr ago: 3 changes · Undo", with the changes on a click, and "Tidy now". */
export function BrainLine({ project }: { project: string }) {
  const [st, setSt] = useState<BrainStatus | null>(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [undone, setUndone] = useState('');
  useEffect(() => {
    if (!window.api.brain) return;
    let live = true;
    const read = () =>
      void brain
        .status({ project })
        .then((s) => live && setSt(s))
        .catch(() => {});
    read();
    const off = brain.onEvent((ev) => ev.project === project && read());
    return () => {
      live = false;
      off();
    };
  }, [project]);
  if (!window.api.brain) return null;
  const last = st?.last || null;
  const tidy = async () => {
    setBusy(true);
    try {
      const pass = await brain.tidy({ project });
      // (What could be tidied without the AI was; why the AI wasn't asked matters only when nothing was.)
      if (!pass.changes.length) toast(pass.error || 'Nothing needed tidying.', pass.error ? 'error' : 'success');
      setSt(await brain.status({ project }));
    } catch (e) {
      said(e);
    }
    setBusy(false);
  };
  const undo = async () => {
    if (!last) return;
    try {
      const r = await runs.undo(last.run);
      toast(r.text || (r.ok ? 'The notes are back as they were.' : 'Nothing could be undone.'), r.ok ? 'success' : 'error');
      if (r.ok) setUndone(last.run);
    } catch (e) {
      said(e);
    }
  };
  return (
    <div className="brain-line" data-testid="brain-line">
      <div className="brain-row">
        {last ? (
          <button className="brain-what" onClick={() => setOpen(!open)} aria-expanded={open}>
            Tidied {timeAgo(last.at)}: {last.changes.length} {last.changes.length === 1 ? 'change' : 'changes'}
          </button>
        ) : (
          <span className="brain-what">{st?.at ? `Checked ${timeAgo(st.at)}: nothing to tidy` : 'Kea keeps these notes tidy'}</span>
        )}
        {last &&
          (undone === last.run ? (
            <span className="brain-what">Undone</span>
          ) : (
            <button className="link-btn" onClick={() => void undo()} data-testid="brain-undo">
              Undo
            </button>
          ))}
        <button className="link-btn" disabled={busy} onClick={() => void tidy()} data-testid="brain-tidy">
          {busy ? 'Tidying…' : 'Tidy now'}
        </button>
      </div>
      {open && last && (
        <ul className="brain-changes">
          {last.changes.map((c, i) => (
            <li key={i}>{c}</li>
          ))}
        </ul>
      )}
    </div>
  );
}
