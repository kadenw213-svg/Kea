// The daily briefing on the chat home (docs/contracts/stage11.md, sections 4 and 9; design/ui-rebuild `home.html`):
// what is due, what Kea did in the background since the person last looked, and what waits for them. It is text, like
// a message of Kea's: a part with nothing to say isn't there, and with nothing at all the page shows nothing.
// Each thing that ran can be undone here (the run log's Undo); what needs the person is at most three buttons.
import { useEffect, useState } from 'react';
import { toast } from '../../store';
import { briefing as api, type Briefing as Data, type BriefingItem, type BriefingRun } from '../../lib/api/brain';
import { jobs, runs } from '../../lib/api/jobs';
import { outbox } from '../../lib/api/brain';
import { goPlace, goPlaceOn, openNotes } from '../shell/nav';
import { showJob } from './jobLines';
import { projectName } from './keep';

const said = (e: any) => toast(String(e?.message || e).replace(/^Error: /, ''), 'error');
const DUE_MAX = 4;
const RAN_MAX = 5;

// (The last one read, so the page has it at once when it is opened again.)
let last: Data | null = null;

/** Whether a briefing has anything to say. */
export const briefingSays = (b: Data | null) => !!b && (b.due.overdue.length + b.due.today.length + b.due.soon.length + b.ran.length + b.waiting.questions.length + b.waiting.paused.length + b.waiting.outbox > 0);

/** A run as the briefing names it: a pass of the project brain is "Notes tidied", never a chat's title. */
export function ranTitle(r: Pick<BriefingRun, 'kind' | 'title' | 'project'>): string {
  if (r.kind === 'brain') return `Notes tidied${r.project !== undefined ? ` in ${r.project ? projectName(r.project) : 'Home'}` : ''}`;
  return r.title || 'A background job';
}
const firstLine = (s: string) => {
  const t = String(s || '').replace(/\s+/g, ' ').trim();
  const cut = /^(.{20,160}?[.!?])\s/.exec(`${t} `);
  return cut ? cut[1] : t.length > 160 ? `${t.slice(0, 159)}…` : t;
};
const dayOf = (date: string, today: string) => {
  if (date === today) return '';
  const [y, m, d] = date.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
};

function Due({ lead, items, today, more }: { lead: string; items: BriefingItem[]; today: string; more?: boolean }) {
  if (!items.length) return null;
  const shown = items.slice(0, DUE_MAX);
  return (
    <p>
      <b>{lead}</b>{' '}
      {shown.map((it, i) => (
        <span key={`${it.pack}:${it.id}`}>
          {i > 0 && '; '}
          {it.open?.place ? (
            <button className="link-btn" onClick={() => void goPlaceOn(it.open!.place!, it.open!.args)}>
              {it.title}
            </button>
          ) : (
            it.title
          )}
          {it.group ? ` (${it.group})` : ''}
          {more && dayOf(it.date, today) ? `, ${dayOf(it.date, today)}` : ''}
        </span>
      ))}
      {items.length > shown.length && (
        <>
          {' '}
          <button className="link-btn" onClick={() => goPlace('calendar')}>
            and {items.length - shown.length} more
          </button>
        </>
      )}
      .
    </p>
  );
}

export function Briefing() {
  const [b, setB] = useState<Data | null>(last);
  useEffect(() => {
    if (!window.api.briefing) return;
    let live = true;
    let seen = false;
    const read = () =>
      api
        .get()
        .then((d) => {
          last = d;
          if (!live) return;
          setB(d);
          // (Shown: the next briefing starts from here. Today's stays the same all day.)
          if (!seen && briefingSays(d)) (seen = true), void api.seen().catch(() => {});
        })
        .catch(() => {});
    void read();
    const offs = [jobs.onEvent((ev) => ev.type !== 'activity' && void read()), outbox.onEvent(() => void read()), window.api.runs?.onEvent(() => void read())];
    return () => {
      live = false;
      offs.forEach((off) => off?.());
    };
  }, []);
  if (!b || !briefingSays(b)) return null;
  const undo = async (r: BriefingRun) => {
    try {
      const u = await runs.undo(r.run);
      toast(u.text || (u.ok ? 'Undone.' : 'Nothing could be undone.'), u.ok ? 'success' : 'error');
      setB((last = await api.get()));
    } catch (e) {
      said(e);
    }
  };
  const open = async (r: BriefingRun) => {
    if (r.kind === 'brain') return openNotes(r.project ?? '');
    const j = r.job ? (await jobs.list({ all: true }).catch(() => [])).find((x) => x.id === r.job) : null;
    if (j) void showJob(j);
  };
  const w = b.waiting;
  // (A job that waits with a question is the button below, not also a line here.)
  const ran = b.ran.filter((r) => !r.job || !w.questions.some((q) => q.job === r.job)).slice(0, RAN_MAX);
  const asks = w.questions.slice(0, w.outbox ? 2 : 3);
  return (
    <div className="briefing" data-testid="briefing">
      <Due lead="Overdue." items={b.due.overdue} today={b.day} more />
      <Due lead="Due today." items={b.due.today} today={b.day} />
      <Due lead="Coming up." items={b.due.soon} today={b.day} more />
      {ran.length > 0 && (
        <div className="briefing-ran">
          <b>While you were away.</b>
          {ran.map((r) => {
            const tidy = r.kind === 'brain' ? b.notes.tidied.find((t) => t.run === r.run) : null;
            const tail = r.error ? `failed: ${firstLine(r.error)}` : tidy ? `${tidy.changes.length} ${tidy.changes.length === 1 ? 'change' : 'changes'}` : r.result ? firstLine(r.result) : r.state === 'running' ? 'still going' : r.state === 'paused' ? 'paused' : r.state === 'stopped' ? 'stopped' : '';
            return (
              <div key={r.run} className={`briefing-run ${r.undone ? 'undone' : ''}`} data-kind={r.kind} title={tidy ? tidy.changes.join('\n') : undefined}>
                {r.kind === 'pipeline' ? (
                  <span className="briefing-what">{ranTitle(r)}</span>
                ) : (
                  <button className="link-btn briefing-what" onClick={() => void open(r)}>
                    {ranTitle(r)}
                  </button>
                )}
                {tail && <span className="briefing-tail">{tail}</span>}
                {r.undone ? (
                  <span className="briefing-tail">Undone</span>
                ) : (
                  (r.changed > 0 || r.kind === 'brain') && (
                    <button className="link-btn" onClick={() => void undo(r)} data-testid="briefing-undo">
                      Undo
                    </button>
                  )
                )}
              </div>
            );
          })}
        </div>
      )}
      {w.paused.length > 0 && (
        <p>
          <b>Paused.</b> {w.paused.map((p) => `${p.title}${p.why ? `: ${firstLine(p.why)}` : ''}`).join('; ')}
        </p>
      )}
      {(asks.length > 0 || w.outbox > 0) && (
        <div className="briefing-acts">
          {asks.map((q) => (
            <button key={q.job} className="btn sm need" title={q.question} onClick={async () => void showJob((await jobs.list({ all: true })).find((j) => j.id === q.job)!)} data-testid="briefing-answer">
              Answer: {q.title}
            </button>
          ))}
          {w.outbox > 0 && (
            <button className="btn sm" onClick={() => goPlace('alerts')} data-testid="briefing-outbox">
              Review {w.outbox} in the outbox
            </button>
          )}
        </div>
      )}
    </div>
  );
}
