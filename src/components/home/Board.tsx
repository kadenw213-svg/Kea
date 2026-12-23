// Home as a board of widgets (Kea 0.137, lib/homeLayout.ts): a 12-column grid of cards, like the KeaC dashboard.
// "Customize Home" turns on editing: drag a card to move it, drag its corner to resize it, the gear for its settings,
// × to remove it, "Add a widget", and starting layouts (Overview, Classic, Dashboard). With the keyboard: Tab to a card, arrows
// move it, Shift+arrows resize it, Delete removes it. Nothing is saved until you edit: an unsaved Home is the Overview one.
// In a narrow window the cards stack one under another in reading order, each keeping its height (list cards: as tall
// as what's in them, up to that height; homeLayout.narrowStyle).
import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { Activity, ChartColumn, Clock, Gauge, FilePlus, GraduationCap, GripVertical, History, LayoutGrid, LayoutList, Link, ListChecks, Plus, RotateCcw, Search, Settings2, StickyNote, Sun, Workflow, X } from 'lucide-react';
import { useSetting } from '../../core/settings';
import { useAreas } from '../../lib/areas';
import { usePackEditor, usePackOn } from '../../core/packs/registry';
import { PackHomeCards, usePackSlotFilled } from '../../core/packs/PackSlot';
import { api } from '../../lib/api';
import { addWidget, addable, cellsFrom, COLS, GAP_PX, kindOf, moveWidget, narrowStyle, overviewLayout, PIPELINE_WIDGETS, workspaceLayout, PRESETS, readingOrder, readLayout, removeWidget, resizeWidget, ROW_PX, updateWidget, type Frame, type HomeLayout, type Widget, type WidgetType } from '../../lib/homeLayout';
import { feedKey, feedList, type Feed } from '../../lib/homeFeeds';
import { areasNow, forgetFeed, layoutKey, resetLayout, saveLayout } from '../../lib/homeBoard';
import { useWorkspace } from '../../lib/spaces';
import { triggers } from '../../../packs/pipelines/lib/triggerApi';
import { MenuButton } from '../Popover';
import { UpNext } from './UpNext';
import { Continue } from './Continue';
import { CreateBar } from './Create';
import { ActivityWidget, AddLink, ClockWidget, StatsWidget, LinksWidget, linksOf, NoteWidget, PipelinesWidget, PipelineWidget, ResultWidget, type LinkItem } from './widgets';

function greeting() {
  const h = new Date().getHours();
  if (h < 5) return 'Working late';
  if (h < 12) return 'Good morning';
  if (h < 18) return 'Good afternoon';
  return 'Good evening';
}
function Greeting() {
  const userName = useSetting<string>('user.name');
  const firstName = String(userName || '').trim().split(/\s+/)[0];
  const today = new Date().toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' });
  return (
    <h1 className="kh-hello">
      {greeting()}
      {firstName ? `, ${firstName}` : ''}
      <span className="kh-date"> · {today}</span>
    </h1>
  );
}

const ICONS: Record<string, typeof Sun> = { GraduationCap, Activity, Gauge, Sun, Search, ListChecks, History, FilePlus, Workflow, LayoutList, ChartColumn, StickyNote, Link, Clock };
const icon = (name: string, size = 15) => {
  const I = ICONS[name] || LayoutGrid;
  return <I size={size} />;
};

/**
 * Whether the person has any pipeline with triggers on this PC: a student with none gets a Home without the pipeline
 * numbers and Activity (homeLayout.ts overviewLayout). Read once per run; unknown (null) until the answer comes.
 */
let pipelinesKnown: boolean | null = null;
function useHasPipelines() {
  const [has, setHas] = useState<boolean | null>(pipelinesKnown);
  useEffect(() => {
    if (pipelinesKnown !== null) return;
    let live = true;
    Promise.resolve()
      .then(() => triggers.list())
      .then((l) => (pipelinesKnown = Array.isArray(l) && l.length > 0))
      .catch(() => (pipelinesKnown = false))
      .then(() => live && setHas(pipelinesKnown));
    return () => {
      live = false;
    };
  }, []);
  return has;
}
/** The areas for a starting layout, with whether there are pipelines (unknown counts as none for a student). */
const startAreas = (has: boolean | null) => ({ ...areasNow(), pipelines: has === true });

export function Board({ visible, onTemplates, editing, setEditing }: { visible: boolean; onTemplates: () => void; editing: boolean; setEditing: (on: boolean) => void }) {
  const ws = useWorkspace();
  // (Each workspace has its own Home, Kea 0.192.)
  const raw = useSetting(layoutKey(ws.space?.name || ''));
  const areas = useAreas();
  const workOn = useSetting<boolean>('home.showWork') !== false;
  const ask = useSetting<boolean>('home.askBar') !== false;
  const showNew = useSetting<boolean>('home.showStart') !== false;
  const showGreeting = useSetting<boolean>('home.greeting') !== false;
  const showTools = useSetting<boolean>('home.showTools') !== false;
  const school = usePackOn('school');
  const pipelinesOn = !!usePackEditor('flow');
  const docs = areas.includes('documents');
  // (Work on Home: whichever pack fills Up next's slot, unless Settings → Home hides it.)
  const work = usePackSlotFilled('home.upnext') && workOn;
  const hasPipelines = useHasPipelines();
  // (With nothing saved, the Overview Home for the parts of Kea that are on; a student without pipelines gets theirs.)
  const layout = useMemo(() => readLayout(raw) || (ws.kind === 'everything' ? overviewLayout({ ...startAreas(hasPipelines), school: false }) : workspaceLayout(ws.kind)), [raw, school, docs, work, hasPipelines, ws.kind]);
  const [draft, setDraft] = useState<HomeLayout | null>(null);
  const draftRef = useRef<HomeLayout | null>(null);
  const shown = draft || layout;
  const grid = useRef<HTMLDivElement>(null);
  const [narrow, setNarrow] = useState(false);
  const [settingsFor, setSettingsFor] = useState<string | null>(null);

  useEffect(() => {
    const el = grid.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setNarrow(el.clientWidth < 720));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  useEffect(() => {
    if (!editing) return;
    // (The search box keeps no cursor behind the cards while they're being arranged.)
    if (grid.current?.contains(document.activeElement)) (document.activeElement as HTMLElement).blur();
    const k = (e: KeyboardEvent) => e.key === 'Escape' && !settingsFor && !document.querySelector('.scrim') && setEditing(false);
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [editing, settingsFor]);

  /** Which widgets show: a part of Kea that's off hides its widgets (they come back when it's on again). */
  const hidden = (w: Widget) => {
    const k = kindOf(w.type)!;
    // (School and Work stay simple: no pipelines there. In a workspace its files always show.)
    if ((ws.kind === 'school' || ws.kind === 'work') && PIPELINE_WIDGETS.has(w.type)) return true;
    // (Pipelines turned off: its widgets wait for it.)
    if (!pipelinesOn && PIPELINE_WIDGETS.has(w.type)) return true;
    // (Studying is School's.)
    if (w.type === 'study' && ws.kind !== 'school') return true;
    if (k.area === 'documents' && !docs && ws.kind === 'everything') return true;
    if (k.area === 'school' && !school) return true;
    if (w.type === 'upnext' && !(school || work || docs)) return true;
    if (w.type === 'new' && !showNew) return true;
    if (w.type === 'greeting' && !showGreeting) return true;
    return false;
  };
  const save = (l: HomeLayout) => saveLayout(l);

  // ---------- Dragging ----------
  const drag = (e: React.PointerEvent, w: Widget, mode: 'move' | 'size') => {
    if (e.button !== 0 || narrow) return;
    e.preventDefault();
    e.stopPropagation();
    const el = grid.current!;
    const colPx = (el.clientWidth + GAP_PX) / COLS;
    const sx = e.clientX;
    const sy = e.clientY;
    const base = shown;
    const move = (ev: PointerEvent) => {
      const d = cellsFrom(ev.clientX - sx, ev.clientY - sy, colPx);
      const next = mode === 'move' ? moveWidget(base, w.id, w.x + d.dx, w.y + d.dy) : resizeWidget(base, w.id, w.w + d.dx, w.h + d.dy);
      draftRef.current = next;
      setDraft(next);
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      if (draftRef.current) save(draftRef.current);
      draftRef.current = null;
      setDraft(null);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };
  const keys = (e: React.KeyboardEvent, w: Widget) => {
    if (e.target !== e.currentTarget) return;
    const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (d) {
      e.preventDefault();
      save(e.shiftKey ? resizeWidget(shown, w.id, w.w + d[0], w.h + d[1]) : moveWidget(shown, w.id, w.x + d[0], w.y + d[1]));
      requestAnimationFrame(() => (document.querySelector(`[data-widget="${w.id}"] .kw-edit`) as HTMLElement | null)?.focus());
    } else if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault();
      save(removeWidget(shown, w.id));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      setSettingsFor(w.id);
    }
  };

  const content = (w: Widget): ReactNode => {
    const k = kindOf(w.type)!;
    const title = w.title || '';
    const patch = (config: Record<string, any>) => save(updateWidget(layout, w.id, { config: { ...(w.config || {}), ...config } }));
    switch (w.type) {
      case 'greeting':
        return <Greeting />;
      case 'upnext':
        return <UpNext school={school} work={work} />;
      case 'continue':
        return <Continue visible={visible} />;
      case 'new':
        return (
          <section className="kh-new" aria-label="New">
            <h2>{title || 'New'}</h2>
            <CreateBar tools={showTools} onTemplates={onTemplates} />
          </section>
        );
      case 'pipeline':
        return <PipelineWidget w={w} title={title} visible={visible} />;
      case 'pipelines':
        return <PipelinesWidget title={title || k.title} visible={visible} />;
      case 'result':
        return <ResultWidget w={w} title={title} />;
      case 'note':
        return <NoteWidget w={w} title={title} onText={(text) => patch({ text })} />;
      case 'links':
        return <LinksWidget w={w} title={title || k.title} onLinks={(links) => patch({ links })} />;
      case 'clock':
        return <ClockWidget w={w} title={title} />;
      case 'stats':
        return <StatsWidget w={w} title={title} visible={visible} />;
      case 'activity':
        return <ActivityWidget w={w} title={title || k.title} visible={visible} />;
      case 'study':
        return <PackHomeCards slot="study" title={title || k.title} visible={visible} />;
    }
  };

  const list = (narrow ? readingOrder(shown.widgets) : shown.widgets).filter((w) => !hidden(w));
  const rows = list.reduce((m, w) => Math.max(m, w.y + w.h), 0);
  const gridStyle: CSSProperties = narrow ? {} : { gridTemplateColumns: `repeat(${COLS}, minmax(0, 1fr))`, gridAutoRows: `${ROW_PX}px`, gap: `${GAP_PX}px`, minHeight: editing ? (rows + 3) * (ROW_PX + GAP_PX) : undefined };
  const editingWidget = settingsFor ? layout.widgets.find((w) => w.id === settingsFor) : null;

  return (
    <>
      {editing && <EditBar layout={layout} areas={areas} onDone={() => setEditing(false)} />}
      <div ref={grid} className={`kw-grid ${narrow ? 'narrow' : ''} ${editing ? 'editing' : ''} ${draft ? 'dragging' : ''}`} style={gridStyle}>
        {list.map((w) => {
          const k = kindOf(w.type)!;
          const frame: Frame = w.frame || k.frame;
          const style: CSSProperties = narrow ? narrowStyle(w) : { gridColumn: `${w.x + 1} / span ${w.w}`, gridRow: `${w.y + 1} / span ${w.h}` };
          return (
            <div key={w.id} data-widget={w.id} className={`kw kw-${w.type} frame-${frame}`} style={style}>
              <div className="kw-body" aria-hidden={editing || undefined}>
                {content(w)}
              </div>
              {editing && (
                <div className="kw-edit" tabIndex={0} role="group" aria-label={`${w.title || k.title}: arrows move it, Shift+arrows resize it, Enter for its settings, Delete removes it`} onPointerDown={(e) => drag(e, w, 'move')} onKeyDown={(e) => keys(e, w)}>
                  <div className="kw-edit-bar">
                    <GripVertical size={14} />
                    <span className="kw-grow">{w.title || k.title}</span>
                    <button className="icon-btn sm" title="Settings" aria-label="Settings" onPointerDown={(e) => e.stopPropagation()} onClick={() => setSettingsFor(w.id)}>
                      <Settings2 size={13} />
                    </button>
                    <button className="icon-btn sm" title="Remove" aria-label="Remove" onPointerDown={(e) => e.stopPropagation()} onClick={() => save(removeWidget(shown, w.id))}>
                      <X size={13} />
                    </button>
                  </div>
                  <span className="kw-size">
                    {w.w} × {w.h}
                  </span>
                  {!narrow && <span className="kw-resize" title="Drag to resize" onPointerDown={(e) => drag(e, w, 'size')} />}
                </div>
              )}
            </div>
          );
        })}
        {editing && !list.length && <p className="kh-note">Home is empty. Add a widget, or start from a layout above.</p>}
      </div>
      {editingWidget && <WidgetSettings w={editingWidget} layout={layout} onClose={() => setSettingsFor(null)} />}
    </>
  );
}

// ---------- The bar while customizing ----------
/** Cards with the person's own things in them, kept when they start from a layout. */
const KEEP: WidgetType[] = ['note', 'links', 'pipeline', 'result'];
function EditBar({ layout, areas, onDone }: { layout: HomeLayout; areas: string[]; onDone: () => void }) {
  const can = addable(layout, areas);
  return (
    <div className="kw-editbar" role="toolbar" aria-label="Customize Home">
      <span className="kw-grow">
        <b>Customize Home</b> <span className="kw-faint">Drag cards to move them, drag a corner to resize.</span>
      </span>
      <MenuButton
        title="Add a widget"
        align="right"
        button={() => (
          <span className="btn sm">
            <Plus size={14} /> Add a widget
          </span>
        )}
      >
        {(close) => (
          <div className="kw-menu">
            {can.map((k) => (
              <button
                key={k.type}
                className="menu-item kw-menu-item"
                onClick={() => {
                  close();
                  const next = addWidget(layout, k.type as WidgetType, k.type === 'note' ? { config: { text: '' } } : {});
                  saveLayout(next);
                  const added = next.widgets.find((w) => !layout.widgets.some((o) => o.id === w.id));
                  if (added) requestAnimationFrame(() => document.querySelector(`[data-widget="${added.id}"]`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }));
                }}
              >
                {icon(k.icon)}
                <span>
                  <b>{k.title}</b>
                  <small>{k.what}</small>
                </span>
              </button>
            ))}
          </div>
        )}
      </MenuButton>
      <MenuButton
        title="Start from a layout"
        align="right"
        button={() => (
          <span className="btn sm">
            <LayoutGrid size={14} /> Layouts
          </span>
        )}
      >
        {(close) => (
          <div className="kw-menu">
            {PRESETS.map((p) => (
              <button
                key={p.id}
                className="menu-item kw-menu-item"
                onClick={() => {
                  close();
                  // (Widgets with their own settings, a note, links or a pipeline, are kept: added after the layout's.)
                  let next = p.make(startAreas(pipelinesKnown));
                  for (const w of layout.widgets) if (KEEP.includes(w.type) && !next.widgets.some((x) => x.id === w.id)) next = addWidget(next, w.type, w, w.id);
                  saveLayout(next);
                }}
              >
                <span>
                  <b>{p.label}</b>
                  <small>{p.what} Your notes, links and pipeline cards stay.</small>
                </span>
              </button>
            ))}
            <div className="menu-sep" />
            <button
              className="menu-item"
              onClick={() => {
                close();
                resetLayout();
              }}
            >
              <RotateCcw size={14} /> Back to the starting Home (removes every widget you added)
            </button>
          </div>
        )}
      </MenuButton>
      <button className="btn primary sm" onClick={onDone}>
        Done
      </button>
    </div>
  );
}

// ---------- One widget's settings ----------
const FRAME_WORDS: { value: Frame; label: string }[] = [
  { value: 'glass', label: 'Glass card' },
  { value: 'plain', label: 'Plain card' },
  { value: 'none', label: 'No card' }
];
function WidgetSettings({ w, layout, onClose }: { w: Widget; layout: HomeLayout; onClose: () => void }) {
  const k = kindOf(w.type)!;
  const feeds = feedList(useSetting('home.feeds'));
  const set = (patch: Partial<Widget>) => saveLayout(updateWidget(layout, w.id, patch));
  const cfg = (c: Record<string, any>) => set({ config: { ...(w.config || {}), ...c } });
  const titled = !['greeting', 'search', 'upnext', 'continue'].includes(w.type);
  const choosePipeline = async () => {
    const picked = await api.openDialog({ title: 'Choose a pipeline', filters: [{ name: 'Pipelines', extensions: ['keaflow'] }] }).catch(() => []);
    if (picked?.[0]) set({ config: { ...(w.config || {}), path: picked[0].path }, ...(w.title ? {} : { title: picked[0].name.replace(/\.keaflow$/i, '') }) });
  };
  const links = linksOf(w);
  return (
    <div className="scrim" onMouseDown={(e) => e.target === e.currentTarget && onClose()} onKeyDown={(e) => e.key === 'Escape' && (e.stopPropagation(), onClose())}>
      <div className="dialog kw-settings" role="dialog" aria-label={`${k.title} settings`}>
        <h2>
          {icon(k.icon, 18)} {k.title}
        </h2>
        {titled && (
          <label className="kw-field">
            <span className="field-label">Name on the card</span>
            <input className="input" value={w.title || ''} placeholder={w.type === 'note' || w.type === 'clock' || w.type === 'stats' ? 'None' : k.title} maxLength={80} onChange={(e) => set({ title: e.target.value })} />
          </label>
        )}
        {w.type === 'pipeline' && (
          <div className="kw-field">
            <span className="field-label">Pipeline</span>
            <div className="kw-pick">
              <span className="kw-grow kw-path" title={w.config?.path || ''}>
                {w.config?.path || 'None chosen'}
              </span>
              <button className="btn sm" autoFocus onClick={choosePipeline}>
                Choose…
              </button>
            </div>
          </div>
        )}
        {w.type === 'result' && (
          <label className="kw-field">
            <span className="field-label">Which result (the widget name in a pipeline’s “Show on Home” step)</span>
            <select className="input" value={feedKey(w.config?.feed || '')} onChange={(e) => set({ config: { ...(w.config || {}), feed: e.target.value }, ...(w.title ? {} : { title: feeds.find((f: Feed) => feedKey(f.name) === e.target.value)?.name }) })}>
              {!feeds.some((f: Feed) => feedKey(f.name) === feedKey(w.config?.feed || '')) && <option value={feedKey(w.config?.feed || '')}>{w.config?.feed ? `${w.config.feed} (nothing sent yet)` : 'Choose one'}</option>}
              {feeds.map((f: Feed) => (
                <option key={feedKey(f.name)} value={feedKey(f.name)}>
                  {f.name}
                  {f.pipeline ? ` (from ${f.pipeline})` : ''}
                </option>
              ))}
            </select>
            <small className="kw-faint">Or type a new name here and use it in a pipeline:</small>
            <input className="input sm" placeholder="e.g. Sales today" defaultValue="" onKeyDown={(e) => e.key === 'Enter' && (e.currentTarget.value.trim() ? cfg({ feed: e.currentTarget.value.trim() }) : undefined)} onBlur={(e) => e.currentTarget.value.trim() && cfg({ feed: e.currentTarget.value.trim() })} />
          </label>
        )}
        {w.type === 'links' && (
          <div className="kw-field">
            <span className="field-label">Links</span>
            <ul className="kw-list">
              {links.map((l: LinkItem, i: number) => (
                <li key={i} className="kw-row">
                  <input className="input sm kw-grow" value={l.label} aria-label="Name" onChange={(e) => cfg({ links: links.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)) })} />
                  <button className="icon-btn sm" aria-label="Remove" title="Remove" onClick={() => cfg({ links: links.filter((_, j) => j !== i) })}>
                    <X size={13} />
                  </button>
                </li>
              ))}
            </ul>
            <AddLink onAdd={(l) => cfg({ links: [...links, l] })} />
          </div>
        )}
        {w.type === 'clock' && (
          <>
            <label className="check">
              <input type="checkbox" checked={w.config?.h24 === true} onChange={(e) => cfg({ h24: e.target.checked })} /> 24-hour time
            </label>
            <details className="kw-adv">
              <summary>Advanced</summary>
              <label className="check">
                <input type="checkbox" checked={w.config?.seconds === true} onChange={(e) => cfg({ seconds: e.target.checked })} /> Show seconds
              </label>
              <label className="kw-field">
                <span className="field-label">Other time zones (with commas between)</span>
                <input className="input sm" defaultValue={w.config?.zones || ''} placeholder="e.g. America/New_York, Europe/London, Asia/Tokyo" onBlur={(e) => cfg({ zones: e.target.value })} />
              </label>
            </details>
          </>
        )}
        <details className="kw-adv">
          <summary>Advanced</summary>
          <label className="kw-field">
            <span className="field-label">Card</span>
            <select className="input sm" value={w.frame || k.frame} onChange={(e) => set({ frame: e.target.value as Frame })}>
              {FRAME_WORDS.map((f) => (
                <option key={f.value} value={f.value}>
                  {f.label}
                  {f.value === k.frame ? ' (usual)' : ''}
                </option>
              ))}
            </select>
          </label>
          <div className="kw-sizes">
            <label className="kw-field">
              <span className="field-label">Width (of {COLS} columns)</span>
              <input className="input sm" type="number" min={k.minW} max={COLS} value={w.w} onChange={(e) => saveLayout(resizeWidget(layout, w.id, Number(e.target.value) || w.w, w.h))} />
            </label>
            <label className="kw-field">
              <span className="field-label">Height (rows)</span>
              <input className="input sm" type="number" min={k.minH} max={k.maxH ?? 24} value={w.h} onChange={(e) => saveLayout(resizeWidget(layout, w.id, w.w, Number(e.target.value) || w.h))} />
            </label>
          </div>
          {w.type === 'pipeline' && (
            <label className="kw-field">
              <span className="field-label">Last runs shown</span>
              <input className="input sm" type="number" min={1} max={30} value={Number(w.config?.runs) || 12} onChange={(e) => cfg({ runs: Math.max(1, Math.min(30, Number(e.target.value) || 12)) })} />
            </label>
          )}
          {w.type === 'activity' && (
            <>
              <label className="check">
                <input type="checkbox" checked={w.config?.onlyRuns === true} onChange={(e) => cfg({ onlyRuns: e.target.checked })} /> Only runs and problems (leave out triggers turned on or off)
              </label>
              <label className="kw-field">
                <span className="field-label">Lines shown</span>
                <input className="input sm" type="number" min={5} max={100} value={Number(w.config?.max) || 40} onChange={(e) => cfg({ max: Math.max(5, Math.min(100, Number(e.target.value) || 40)) })} />
              </label>
            </>
          )}
          {w.type === 'result' && w.config?.feed && (
            <button className="btn sm" onClick={() => forgetFeed(w.config!.feed)}>
              Clear what it shows
            </button>
          )}
        </details>
        <div className="dialog-actions">
          <button
            className="btn sm"
            onClick={() => {
              saveLayout(removeWidget(layout, w.id));
              onClose();
            }}
          >
            Remove
          </button>
          <button className="btn primary sm" onClick={onClose}>
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
