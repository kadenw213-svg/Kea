// Home's widgets (Kea 0.137): what each kind on the board shows (Board.tsx places them; lib/homeLayout.ts lists the
// kinds). The first five are Home's own parts as they always were; the rest are new: one pipeline with its Run button
// and last runs, every pipeline at a glance, what a pipeline's "Show on Home" step sent, a note, links and a clock.
import { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronRight, ExternalLink, File, Folder, Globe, Loader2, Play, Plus, X } from 'lucide-react';
import { api } from '../../lib/api';
import { openPaths } from '../../lib/open';
import { timeAgo } from '../../lib/util';
import { toast } from '../../store';
import { useSetting } from '../../core/settings';
import { chartMax, feedKey, type Feed } from '../../lib/homeFeeds';
import type { Widget } from '../../lib/homeLayout';
import { triggers, type ActivePipeline, type PipelineStatus, type TriggerLogEntry } from '../../../packs/pipelines/lib/triggerApi';
import { activityRows, glance, until } from '../../lib/homeStats';
import type { Execution } from '../../../packs/pipelines/lib/types';
import { openFiles } from './homeNav';

/** A card's heading: its name, and an "Open" link like the KeaC dashboard's cards. */
export function WHead({ title, link, onLink }: { title: string; link?: string; onLink?: () => void }) {
  return (
    <div className="kh-head">
      <h2 title={title}>{title}</h2>
      {link && onLink && (
        <button className="kh-link" data-nav onClick={onLink}>
          {link} <ChevronRight size={14} />
        </button>
      )}
    </div>
  );
}

const isWeb = (s: string) => /^https?:\/\//i.test(s.trim());
/** Open what a link names: a web page in the browser, a folder in Files, a file in Kea. */
export function openTarget(target: string, kind?: 'file' | 'folder' | 'web') {
  const t = String(target || '').trim();
  if (!t) return;
  if (kind === 'web' || isWeb(t)) return void window.open(t);
  if (kind === 'folder') return openFiles(`folder:${t}`);
  openPaths([t]);
}
const nameOf = (p: string) => p.split(/[\\/]/).pop()!.replace(/\.keaflow$/i, '');

// ---------- One pipeline ----------
const RUN_WORDS: Record<string, string> = { done: 'Finished', failed: 'Failed', stopped: 'Stopped', needs: 'Needs you', running: 'Running' };
type RunnerModule = typeof import('../../../packs/pipelines/lib/runner');
export function PipelineWidget({ w, title, visible }: { w: Widget; title: string; visible: boolean }) {
  const path: string = w.config?.path || '';
  const [mod, setMod] = useState<RunnerModule | null>(null);
  // (The runner and every step type load only when a Pipeline widget is on Home.)
  useEffect(() => {
    if (path) import('../../../packs/pipelines/lib/runner').then(setMod);
  }, [path]);
  if (!path)
    return (
      <>
        <WHead title={title} />
        <p className="kw-empty">Choose a pipeline in this widget’s settings (Customize Home, then its gear).</p>
      </>
    );
  if (!mod)
    return (
      <>
        <WHead title={title || nameOf(path)} />
        <p className="kw-empty">Loading…</p>
      </>
    );
  return <PipelineInner w={w} title={title} visible={visible} path={path} mod={mod} />;
}
function PipelineInner({ w, title, visible, path, mod }: { w: Widget; title: string; visible: boolean; path: string; mod: RunnerModule }) {
  const [runs, setRuns] = useState<Execution[] | null>(null);
  const [status, setStatus] = useState<PipelineStatus | null>(null);
  const [tick, setTick] = useState(0);
  const key = `bg:${path.toLowerCase()}`;
  const live = mod.usePipelineRuns((s) => s.runs[key]);
  const running = !!live && (live.exec.status === 'running' || live.exec.status === 'needs');
  useEffect(() => {
    if (!visible) return;
    let gone = false;
    mod.runHistory(path).then((r) => !gone && setRuns(r)).catch(() => !gone && setRuns([]));
    triggers.status(path).then((s) => !gone && setStatus(s)).catch(() => {});
    const t = setInterval(() => setTick((n) => n + 1), 60_000);
    return () => {
      gone = true;
      clearInterval(t);
    };
  }, [path, visible, tick, running]);

  const last = live?.exec || runs?.[0];
  const trig = status ? Object.values(status.triggers || {}) : [];
  const failing = trig.find((t) => t.lastError);
  const run = async () => {
    try {
      await mod.runFile(path, { trigger: 'manual' });
    } catch (e: any) {
      toast(e?.message || String(e), 'error');
    }
  };
  return (
    <>
      <WHead title={title || nameOf(path)} link="Open" onLink={() => openPaths([path])} />
      <div className="kw-pipe">
        <button className="btn primary sm" disabled={running} onClick={run}>
          {running ? <Loader2 size={14} className="spin" /> : <Play size={14} />} {running ? 'Running…' : 'Run'}
        </button>
        <span className="kw-pipe-state">
          {last ? (
            <>
              <span className={`kh-dot ${last.status === 'failed' ? 'bad' : ''} ${last.status === 'done' ? 'ok' : ''}`} />
              {RUN_WORDS[last.status] || last.status} · {timeAgo(last.endedAt || last.startedAt)}
              {last.dry ? ' · test run' : ''}
            </>
          ) : runs ? (
            'Not run yet'
          ) : (
            'Loading…'
          )}
        </span>
      </div>
      {live?.ask && (
        <button className="kh-line warn" onClick={() => openPaths([path])}>
          It’s waiting for you: open it to answer.
        </button>
      )}
      <ul className="kw-lines">
        {status?.missing && <li className="warn">The file is gone or was moved.</li>}
        {status && !status.missing && (
          <li>
            <span className={`kh-dot ${status.active ? 'ok' : ''} ${failing ? 'bad' : ''}`} />
            {!trig.length ? 'No triggers: it runs when you press Run.' : status.active ? `Triggers on (${trig.length})${failing ? ': one is failing' : ''}` : 'Triggers off'}
          </li>
        )}
        {trig
          .filter((t) => t.nextRun)
          .slice(0, 1)
          .map((t) => (
            <li key="next">Next run {new Date(t.nextRun!).toLocaleString(undefined, { weekday: 'short', hour: 'numeric', minute: '2-digit' })}</li>
          ))}
      </ul>
      {!!runs?.length && (
        <div className="kw-runs" aria-label="Last runs">
          {runs
            .slice(0, Math.max(1, Math.min(30, Number(w.config?.runs) || 12)))
            .reverse()
            .map((r) => (
              <span key={r.id} className={`kw-run ${r.status}`} title={`${RUN_WORDS[r.status] || r.status}, ${new Date(r.startedAt).toLocaleString()}${r.dry ? ' (test run)' : ''}`} />
            ))}
        </div>
      )}
    </>
  );
}

// ---------- Every pipeline ----------
export function PipelinesWidget({ title, visible }: { title: string; visible: boolean }) {
  const [list, setList] = useState<ActivePipeline[] | null>(null);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!visible) return;
    let gone = false;
    triggers
      .list()
      .then((l) => !gone && setList(Array.isArray(l) ? l : []))
      .catch(() => !gone && setList([]));
    const t = setInterval(() => setTick((n) => n + 1), 60_000);
    return () => {
      gone = true;
      clearInterval(t);
    };
  }, [visible, tick]);
  const on = list?.filter((p) => p.active).length ?? 0;
  const bad = list?.filter((p) => p.error || p.missing || p.triggers.some((t) => t.lastError)).length ?? 0;
  return (
    <>
      <WHead title={title} link="Settings" onLink={() => import('../../core/settings').then((m) => m.openSettings('pipelines'))} />
      <div className="kw-nums">
        <div>
          <b>{list ? on : '–'}</b>
          <span>on</span>
        </div>
        <div>
          <b>{list ? list.length - on : '–'}</b>
          <span>off</span>
        </div>
        <div className={bad ? 'bad' : ''}>
          <b>{list ? bad : '–'}</b>
          <span>need a look</span>
        </div>
      </div>
      {list && !list.length ? (
        <p className="kw-empty">No pipeline has triggers on this PC yet. Make one from New, or ask Kea to build one.</p>
      ) : (
        <ul className="kw-list">
          {(list || []).map((p) => {
            const last = p.triggers.map((t) => t.lastFired).filter(Boolean).sort().pop();
            const err = p.error || (p.missing ? 'The file is gone or was moved.' : p.triggers.find((t) => t.lastError)?.lastError);
            return (
              <li key={p.path}>
                <button className="kw-row" data-nav onClick={() => openPaths([p.path])} title={err || p.path}>
                  <span className={`kh-dot ${err ? 'bad' : p.active ? 'ok' : ''}`} />
                  <span className="kw-grow">{p.name || nameOf(p.path)}</span>
                  <span className="kw-faint">{err ? 'Failing' : !p.active ? 'Off' : last ? timeAgo(Date.parse(last)) : 'On'}</span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}

// ---------- What a pipeline sent ----------
export function ResultWidget({ w, title }: { w: Widget; title: string }) {
  const feeds = useSetting<Record<string, Feed>>('home.feeds');
  const key = feedKey(w.config?.feed || w.title || '');
  const f = feeds && typeof feeds === 'object' ? feeds[key] : undefined;
  const name = title || f?.name || 'Pipeline result';
  const open = f?.link ? () => openTarget(f.link!) : f?.path ? () => openPaths([f.path!]) : undefined;
  if (!f)
    return (
      <>
        <WHead title={name} />
        <p className="kw-empty">{key ? `Waiting for a pipeline to show something here. In a pipeline, add a “Show on Home” step with the widget name “${w.config?.feed || name}”.` : 'Pick which result to show in this widget’s settings.'}</p>
      </>
    );
  return (
    <>
      <WHead title={name} link={open ? 'Open' : undefined} onLink={open} />
      <div className="kw-result">
        {(f.kind === 'number' || f.kind === 'count') && (
          <div className="kw-big">
            <b>{f.value}</b>
            {f.caption && <span>{f.caption}</span>}
          </div>
        )}
        {f.kind === 'text' && <p className="kw-text">{f.text}</p>}
        {f.kind === 'list' && (
          <ul className="kw-list">
            {(f.rows || []).map((r, i) => (
              <li key={i}>
                {r.link ? (
                  <button className="kw-row" data-nav onClick={() => openTarget(r.link!)}>
                    <span className="kw-grow">{r.title}</span>
                    {r.detail && <span className="kw-faint">{r.detail}</span>}
                  </button>
                ) : (
                  <div className="kw-row">
                    <span className="kw-grow">{r.title}</span>
                    {r.detail && <span className="kw-faint">{r.detail}</span>}
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
        {f.kind === 'table' && (
          <table className="kw-table">
            <thead>
              <tr>
                {(f.columns || []).map((c) => (
                  <th key={c}>{c}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {(f.cells || []).map((row, i) => (
                <tr key={i}>
                  {row.map((c, j) => (
                    <td key={j} title={c}>
                      {c}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {f.kind === 'chart' && <Bars bars={f.bars || []} />}
      </div>
      <div className="kw-foot">
        {f.test && <span className="kw-tag">Test run</span>}
        {f.pipeline ? `${f.pipeline} · ` : ''}
        {timeAgo(f.at)}
      </div>
    </>
  );
}
function Bars({ bars }: { bars: { label: string; value: number }[] }) {
  const max = chartMax(bars);
  if (!bars.length) return <p className="kw-empty">No numbers came in.</p>;
  return (
    <div className="kw-bars" role="img" aria-label={bars.map((b) => `${b.label}: ${b.value}`).join(', ')}>
      {bars.map((b, i) => (
        <div key={i} className="kw-bar" title={`${b.label}: ${b.value.toLocaleString()}`}>
          <span className="kw-bar-v">{b.value.toLocaleString(undefined, { notation: 'compact' })}</span>
          <span className="kw-bar-fill" style={{ height: `${Math.max(2, Math.round((Math.abs(b.value) / max) * 82))}%` }} />
          <span className="kw-bar-l">{b.label}</span>
        </div>
      ))}
    </div>
  );
}

// ---------- A note ----------
export function NoteWidget({ w, title, onText }: { w: Widget; title: string; onText: (t: string) => void }) {
  const [text, setText] = useState<string>(w.config?.text || '');
  useEffect(() => setText(w.config?.text || ''), [w.config?.text]);
  // (Saved a moment after typing stops, and when the box loses focus.)
  useEffect(() => {
    if (text === (w.config?.text || '')) return;
    const t = setTimeout(() => onText(text), 600);
    return () => clearTimeout(t);
  }, [text]);
  return (
    <>
      {title && <WHead title={title} />}
      <textarea className="kw-note" value={text} placeholder="Type a note…" aria-label={title || 'Note'} maxLength={4000} onChange={(e) => setText(e.target.value)} onBlur={() => text !== (w.config?.text || '') && onText(text)} />
    </>
  );
}

// ---------- Links ----------
export interface LinkItem {
  label: string;
  target: string;
  kind: 'file' | 'folder' | 'web';
}
export const linksOf = (w: Widget): LinkItem[] => (Array.isArray(w.config?.links) ? w.config!.links.filter((l: any) => l && typeof l.target === 'string') : []);
const LINK_ICON = { file: File, folder: Folder, web: Globe };
export function LinksWidget({ w, title, onLinks }: { w: Widget; title: string; onLinks: (l: LinkItem[]) => void }) {
  const links = linksOf(w);
  return (
    <>
      <WHead title={title} />
      {!links.length && <p className="kw-empty">Nothing here yet.</p>}
      <ul className="kw-list">
        {links.map((l, i) => {
          const I = LINK_ICON[l.kind] || File;
          return (
            <li key={i}>
              <button className="kw-row" data-nav onClick={() => openTarget(l.target, l.kind)} title={l.target}>
                <I size={14} className="kw-ic" />
                <span className="kw-grow">{l.label || l.target}</span>
                {l.kind === 'web' && <ExternalLink size={12} className="kw-faint" />}
              </button>
            </li>
          );
        })}
      </ul>
      <AddLink onAdd={(l) => onLinks([...links, l])} />
    </>
  );
}
/** Add a file, a folder or a web page to a Links widget. */
export function AddLink({ onAdd }: { onAdd: (l: LinkItem) => void }) {
  const [web, setWeb] = useState<string | null>(null);
  const file = async () => {
    const picked = await api.openDialog({ title: 'Add a file to Links' }).catch(() => []);
    for (const f of picked || []) onAdd({ label: f.name || nameOf(f.path), target: f.path, kind: 'file' });
  };
  const folder = async () => {
    const p = await api.openFolderDialog().catch(() => null);
    if (p) onAdd({ label: p.split(/[\\/]/).filter(Boolean).pop() || p, target: p, kind: 'folder' });
  };
  const addWeb = () => {
    let u = String(web || '').trim();
    if (!u) return setWeb(null);
    if (!/^https?:\/\//i.test(u)) u = `https://${u}`;
    try {
      const host = new URL(u).hostname.replace(/^www\./, '');
      onAdd({ label: host, target: u, kind: 'web' });
      setWeb(null);
    } catch {
      toast('That isn’t a web address.', 'error');
    }
  };
  if (web !== null)
    return (
      <div className="kw-addweb">
        <input className="input sm" autoFocus value={web} placeholder="example.com/page" aria-label="Web address" onChange={(e) => setWeb(e.target.value)} onKeyDown={(e) => (e.key === 'Enter' ? addWeb() : e.key === 'Escape' ? setWeb(null) : undefined)} />
        <button className="btn sm" onClick={addWeb}>
          Add
        </button>
        <button className="icon-btn sm" aria-label="Cancel" onClick={() => setWeb(null)}>
          <X size={13} />
        </button>
      </div>
    );
  return (
    <div className="kw-add">
      <Plus size={13} />
      <button className="kh-link" onClick={file}>
        File
      </button>
      <button className="kh-link" onClick={folder}>
        Folder
      </button>
      <button className="kh-link" onClick={() => setWeb('')}>
        Web page
      </button>
    </div>
  );
}

// ---------- Clock ----------
export function zonesOf(w: Widget): string[] {
  return String(w.config?.zones || '')
    .split(',')
    .map((z) => z.trim())
    .filter((z) => {
      try {
        new Intl.DateTimeFormat(undefined, { timeZone: z });
        return !!z;
      } catch {
        return false;
      }
    })
    .slice(0, 6);
}
export function ClockWidget({ w, title }: { w: Widget; title: string }) {
  const seconds = w.config?.seconds === true;
  const h24 = w.config?.h24 === true;
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), seconds ? 1000 : 15_000);
    return () => clearInterval(t);
  }, [seconds]);
  const zones = useMemo(() => zonesOf(w), [w.config?.zones]);
  const fmt = (tz?: string) => now.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit', ...(seconds ? { second: '2-digit' } : {}), hour12: !h24, ...(tz ? { timeZone: tz } : {}) });
  return (
    <>
      {title && <WHead title={title} />}
      <div className="kw-clock">
        <b>{fmt()}</b>
        <span>{now.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })}</span>
      </div>
      {!!zones.length && (
        <ul className="kw-lines">
          {zones.map((z) => (
            <li key={z}>
              <span className="kw-grow">{z.split('/').pop()!.replace(/_/g, ' ')}</span>
              <span className="kw-faint">{fmt(z)}</span>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

// ---------- At a glance, and Activity ----------
/** The pipelines with triggers on this PC and the trigger log, kept fresh while Home shows (and when either changes). */
function usePipelineWatch(visible: boolean, logLines = 300) {
  const [list, setList] = useState<ActivePipeline[] | null>(null);
  const [log, setLog] = useState<TriggerLogEntry[] | null>(null);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!visible) return;
    let gone = false;
    triggers.list().then((l) => !gone && setList(Array.isArray(l) ? l : [])).catch(() => !gone && setList([]));
    triggers.log(logLines).then((l) => !gone && setLog(Array.isArray(l) ? l : [])).catch(() => !gone && setLog([]));
    const t = setInterval(() => setTick((n) => n + 1), 60_000);
    let off: (() => void) | undefined;
    try {
      // (A burst of changes reads the lists once.)
      let wait: ReturnType<typeof setTimeout> | undefined;
      off = triggers.onChanged(() => {
        clearTimeout(wait);
        wait = setTimeout(() => setTick((n) => n + 1), 800);
      });
    } catch {}
    return () => {
      gone = true;
      clearInterval(t);
      off?.();
    };
  }, [visible, tick, logLines]);
  return { list, log };
}

export function StatsWidget({ w, title, visible }: { w: Widget; title: string; visible: boolean }) {
  const { list, log } = usePipelineWatch(visible);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);
  const g = useMemo(() => glance(list, log, now), [list, log, now]);
  const ready = !!list && !!log;
  const peak = Math.max(1, ...g.hourly);
  // (Never squeezed: as the card gets narrower the graph goes, then the next run; what's left stays readable.)
  const box = useRef<HTMLDivElement>(null);
  const [fit, setFit] = useState<'full' | 'mid' | 'small'>('full');
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setFit(el.clientWidth >= 760 ? 'full' : el.clientWidth >= 540 ? 'mid' : 'small'));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const settings = () => import('../../core/settings').then((m) => m.openSettings('pipelines'));
  return (
    <>
      {title && <WHead title={title} link="Pipelines" onLink={settings} />}
      <div ref={box} className={`kw-glance fit-${fit}`}>
        <div className="kw-stat">
          <span className="kw-stat-l">Pipelines on</span>
          <b className="kw-mono">
            {ready ? g.on : '–'}
            <small>/{ready ? g.total : '–'}</small>
          </b>
        </div>
        <div className="kw-stat">
          <span className="kw-stat-l">Runs today</span>
          <b className="kw-mono">{ready ? g.runsToday : '–'}</b>
        </div>
        <div className={`kw-stat ${g.problems ? 'bad' : ''}`}>
          <span className="kw-stat-l">Problems</span>
          <b className="kw-mono">{ready ? g.problems : '–'}</b>
        </div>
        <div className="kw-stat">
          <span className="kw-stat-l">Next run</span>
          <b className="kw-mono kw-stat-sm" title={g.next ? `${g.next.name}, ${new Date(g.next.at).toLocaleString()}` : undefined}>
            {g.next ? until(g.next.at, now) : ready ? 'none set' : '–'}
          </b>
          {g.next && <span className="kw-stat-sub">{g.next.name}</span>}
        </div>
        <div className="kw-stat kw-stat-spark">
          <span className="kw-stat-l">Runs, last 24 hours</span>
          {ready && !g.total ? (
            <span className="kw-stat-sub">
              Nothing runs by itself yet.{' '}
              <button className="kh-link kw-inline" data-nav onClick={() => import('../NavRail').then((m) => m.goPlace('studio'))}>
                Build your first pipeline <ChevronRight size={13} />
              </button>
            </span>
          ) : (
            <div className="kw-spark" role="img" aria-label={`Runs in each of the last 24 hours: ${g.hourly.join(', ')}`}>
              {g.hourly.map((n, i) => (
                <span key={i} className={n ? 'on' : ''} style={{ height: `${n ? Math.max(14, Math.round((n / peak) * 100)) : 6}%` }} title={`${n} run${n === 1 ? '' : 's'}, ${23 - i ? `${23 - i} h ago` : 'this hour'}`} />
              ))}
            </div>
          )}
        </div>
      </div>
    </>
  );
}

export function ActivityWidget({ w, title, visible }: { w: Widget; title: string; visible: boolean }) {
  const { log } = usePipelineWatch(visible, 120);
  const rows = useMemo(() => activityRows(log, Math.max(5, Math.min(100, Number(w.config?.max) || 40)), w.config?.onlyRuns === true), [log, w.config?.max, w.config?.onlyRuns]);
  return (
    <>
      <WHead title={title} link="Pipelines" onLink={() => import('../../core/settings').then((m) => m.openSettings('pipelines'))} />
      {log && !rows.length ? (
        <p className="kw-empty">Nothing yet. When a pipeline’s trigger starts a run, or something goes wrong, it’s listed here with the time.</p>
      ) : (
        <ol className="kw-log" aria-label="Pipeline activity, newest first">
          {rows.map((r, i) => (
            <li key={`${r.at}-${i}`}>
              <button className={`kw-log-row ${r.tone}`} data-nav disabled={!r.path} onClick={() => r.path && openPaths([r.path])} title={r.text}>
                <span className="kw-mono kw-log-t">{r.time}</span>
                <span className="kw-log-dot" />
                <span className="kw-log-x">
                  <b>{r.name}</b> {r.text}
                </span>
              </button>
            </li>
          ))}
        </ol>
      )}
    </>
  );
}
