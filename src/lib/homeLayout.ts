// Home as a board of widgets (Kea 0.137): what's on Home, where, and how big, kept in settings as `home.layout`.
// A 12-column grid of fixed-height rows. Widgets fall upward into free space (like the KeaC dashboard's cards, nothing
// floats with a gap above it), and moving or resizing one pushes the others out of its way. Pure, so the tests run it
// directly; the board itself is components/home/Board.tsx and the widgets components/home/widgets.tsx.
export const COLS = 12;
/** One row's height and the gap between widgets, in pixels (Board.tsx and home.css use the same). */
export const ROW_PX = 46;
export const GAP_PX = 14;
const MAX_ROWS = 400;
export const MAX_WIDGETS = 40;

export type WidgetType = 'greeting' | 'search' | 'upnext' | 'continue' | 'new' | 'pipeline' | 'pipelines' | 'result' | 'note' | 'links' | 'clock' | 'stats' | 'activity' | 'study';
/** How a widget sits on Home: a glass card, a plain card, or no card at all (just its contents). */
export type Frame = 'glass' | 'plain' | 'none';

export interface Widget {
  id: string;
  type: WidgetType;
  x: number;
  y: number;
  w: number;
  h: number;
  /** The name on its card (empty: the type's own name). */
  title?: string;
  frame?: Frame;
  /** The type's own settings (which pipeline, the note's text…). */
  config?: Record<string, any>;
}
export interface HomeLayout {
  v: 1;
  widgets: Widget[];
}

export interface WidgetKind {
  type: WidgetType;
  title: string;
  /** One line for the Add a widget list. */
  what: string;
  /** A lucide icon name. */
  icon: string;
  w: number;
  h: number;
  minW: number;
  minH: number;
  maxH?: number;
  frame: Frame;
  /** Only one on Home. */
  single?: boolean;
  /** Only offered while this part of Kea is on (Settings → Home). */
  area?: 'documents' | 'school';
}

export const WIDGETS: WidgetKind[] = [
  { type: 'greeting', title: 'Greeting', what: 'Good morning, your name and today’s date.', icon: 'Sun', w: 12, h: 1, minW: 3, minH: 1, maxH: 2, frame: 'none', single: true },
  // (The Home box, 'search', was removed in Kea 0.178: the owner wants Kea's AI only inside a document or a project.
  // Saved layouts that still list it lose it when read, and the rest move up.)
  { type: 'upnext', title: 'Up next', what: 'What’s due, your next class or shift, and your to-do.', icon: 'ListChecks', w: 6, h: 8, minW: 3, minH: 3, frame: 'glass', single: true },
  { type: 'continue', title: 'Continue', what: 'Your last files, pinned ones on top.', icon: 'History', w: 6, h: 8, minW: 3, minH: 3, frame: 'glass', single: true, area: 'documents' },
  { type: 'new', title: 'New', what: 'Start a document, spreadsheet, slides or a template.', icon: 'FilePlus', w: 12, h: 1, minW: 4, minH: 1, maxH: 4, frame: 'none', single: true, area: 'documents' },
  { type: 'pipeline', title: 'Pipeline', what: 'One pipeline: Run it, see its last runs and whether its triggers are on.', icon: 'Workflow', w: 4, h: 4, minW: 2, minH: 2, frame: 'glass' },
  { type: 'pipelines', title: 'All pipelines', what: 'Every pipeline with triggers on this PC, at a glance: on, off, failing.', icon: 'LayoutList', w: 4, h: 6, minW: 3, minH: 3, frame: 'glass' },
  { type: 'result', title: 'Pipeline result', what: 'What a pipeline’s “Show on Home” step sent: a number, a list, a table or a chart.', icon: 'ChartColumn', w: 4, h: 4, minW: 2, minH: 2, frame: 'glass' },
  { type: 'note', title: 'Note', what: 'A note you type on Home.', icon: 'StickyNote', w: 4, h: 4, minW: 2, minH: 2, frame: 'glass' },
  { type: 'links', title: 'Links', what: 'Files, folders and web pages you open often.', icon: 'Link', w: 4, h: 4, minW: 2, minH: 2, frame: 'glass' },
  { type: 'stats', title: 'At a glance', what: 'Pipelines on, runs today, problems, the next run, and runs over the last 24 hours.', icon: 'Gauge', w: 12, h: 2, minW: 4, minH: 2, maxH: 3, frame: 'glass', single: true },
  { type: 'activity', title: 'Activity', what: 'A timed log of what your pipelines did: runs, problems, triggers turned on or off.', icon: 'Activity', w: 4, h: 8, minW: 3, minH: 3, frame: 'glass', single: true },
  { type: 'study', title: 'Continue studying', what: 'Pick up where you left off: the class and topic you studied last, or your made class’s next step.', icon: 'GraduationCap', w: 4, h: 8, minW: 3, minH: 3, frame: 'glass', single: true, area: 'school' },
  { type: 'clock', title: 'Clock', what: 'The time and date, and other time zones if you add them.', icon: 'Clock', w: 3, h: 3, minW: 2, minH: 2, frame: 'glass' }
];
export const kindOf = (t: string): WidgetKind | undefined => WIDGETS.find((k) => k.type === t);
const FRAMES: Frame[] = ['glass', 'plain', 'none'];

const int = (v: any, d: number) => (Number.isFinite(Number(v)) ? Math.round(Number(v)) : d);
const clampN = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** Keep a widget inside the grid and within its type's sizes. */
export function clampWidget(w: Widget): Widget {
  const k = kindOf(w.type)!;
  const width = clampN(int(w.w, k.w), k.minW, COLS);
  const h = clampN(int(w.h, k.h), k.minH, Math.min(k.maxH ?? 24, 24));
  return { ...w, w: width, h, x: clampN(int(w.x, 0), 0, COLS - width), y: clampN(int(w.y, 0), 0, MAX_ROWS) };
}

export const overlaps = (a: Widget, b: Widget) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/**
 * Settle every widget: `fixed` (the one being moved or resized) stays where it was put; each other widget, in reading
 * order, takes the highest row it fits in its own columns. So nothing overlaps and nothing hangs below a gap.
 */
export function arrange(widgets: Widget[], fixed?: string): Widget[] {
  const list = widgets.map(clampWidget);
  const pinned = fixed ? list.find((w) => w.id === fixed) : undefined;
  const placed: Widget[] = pinned ? [pinned] : [];
  // (Reading order; the fixed one goes first among widgets on its row, so the one it lands on moves aside.)
  const rest = list.filter((w) => w !== pinned).sort((a, b) => a.y - b.y || a.x - b.x);
  for (const w of rest) {
    let y = 0;
    let at = { ...w, y };
    for (; y <= MAX_ROWS; y++) {
      at = { ...w, y };
      // A widget that started above the fixed one may not jump below it and back; it just takes the first free row.
      if (!placed.some((p) => overlaps(p, at))) break;
    }
    placed.push(at);
  }
  // Same order as given, so saving it doesn't reshuffle the file.
  return widgets.map((w) => placed.find((p) => p.id === w.id)!).filter(Boolean);
}

/** Put a widget somewhere new (grid cells); the others move out of its way. */
export function moveWidget(l: HomeLayout, id: string, x: number, y: number): HomeLayout {
  return { ...l, widgets: arrange(l.widgets.map((w) => (w.id === id ? { ...w, x, y } : w)), id) };
}
/** Make a widget bigger or smaller (grid cells, from its top-left corner). */
export function resizeWidget(l: HomeLayout, id: string, w: number, h: number): HomeLayout {
  return { ...l, widgets: arrange(l.widgets.map((x) => (x.id === id ? { ...x, w, h } : x)), id) };
}
export function removeWidget(l: HomeLayout, id: string): HomeLayout {
  return { ...l, widgets: arrange(l.widgets.filter((w) => w.id !== id)) };
}
export function updateWidget(l: HomeLayout, id: string, patch: Partial<Omit<Widget, 'id' | 'type'>>): HomeLayout {
  return { ...l, widgets: arrange(l.widgets.map((w) => (w.id === id ? { ...w, ...patch } : w)), id) };
}

/** The first place (top to bottom, left to right) a w×h widget fits. */
export function firstFree(widgets: Widget[], w: number, h: number): { x: number; y: number } {
  for (let y = 0; y <= MAX_ROWS; y++)
    for (let x = 0; x + w <= COLS; x++) {
      const at = { id: '', type: 'note' as WidgetType, x, y, w, h };
      if (!widgets.some((p) => overlaps(p, at))) return { x, y };
    }
  return { x: 0, y: bottom(widgets) };
}
export const bottom = (widgets: Widget[]) => widgets.reduce((m, w) => Math.max(m, w.y + w.h), 0);

let seq = 0;
export const newId = (type: string) => `${type}-${Date.now().toString(36)}${(seq++).toString(36)}`;

/** Add a widget in the first free place big enough. Returns the layout unchanged when it can't be added. */
export function addWidget(l: HomeLayout, type: WidgetType, extra: Partial<Widget> = {}, id = newId(type)): HomeLayout {
  const k = kindOf(type);
  if (!k || l.widgets.length >= MAX_WIDGETS) return l;
  if (k.single && l.widgets.some((w) => w.type === type)) return l;
  const size = clampWidget({ id, type, x: 0, y: 0, w: extra.w ?? k.w, h: extra.h ?? k.h });
  const at = firstFree(l.widgets, size.w, size.h);
  return { ...l, widgets: arrange([...l.widgets, { ...extra, ...size, ...at, id, type }]) };
}

/** What can be added now: every type not already there once (when it's single) and whose part of Kea is on. */
export function addable(l: HomeLayout, areas: string[]): WidgetKind[] {
  return WIDGETS.filter((k) => !(k.single && l.widgets.some((w) => w.type === k.type)) && (!k.area || areas.includes(k.area)));
}

// ---------- Starting layouts ----------
/** `pipelines`: whether the person has any pipeline (false: none yet; left out: not known, treated as having some). */
type Areas = { school: boolean; work: boolean; docs: boolean; pipelines?: boolean };
const W = (type: WidgetType, x: number, y: number, w: number, h: number, extra: Partial<Widget> = {}): Widget => ({ id: type, type, x, y, w, h, ...extra });

/** The simpler Home (before 0.137): greeting, the box, Up next | Continue, New. */
export function classicLayout(a: Areas): HomeLayout {
  const left = a.school || a.work || a.docs;
  const out: Widget[] = [W('greeting', 0, 0, 12, 1)];
  if (left && a.docs) out.push(W('upnext', 0, 2, 6, 8), W('continue', 6, 2, 6, 8));
  else if (left) out.push(W('upnext', 0, 2, 12, 8));
  if (a.docs) out.push(W('new', 0, 10, 12, 1));
  return { v: 1, widgets: arrange(out) };
}
/** A dashboard of cards, like the KeaC dashboard: the usual three columns plus pipelines, a note and the clock. */
export function dashboardLayout(a: Areas): HomeLayout {
  const out: Widget[] = [W('greeting', 0, 0, 9, 1), W('clock', 9, 0, 3, 3)];
  const left = a.school || a.work || a.docs;
  if (left) out.push(W('upnext', 0, 2, a.docs ? 4 : 5, 8));
  if (a.docs) out.push(W('continue', left ? 4 : 0, 2, left ? 5 : 9, 8));
  out.push(W('pipelines', 9, 3, 3, 7), W('note', 0, 10, 6, 3, { config: { text: '' } }));
  if (a.docs) out.push(W('new', 6, 10, 6, 3, { frame: 'glass' }));
  return { v: 1, widgets: arrange(out) };
}
/**
 * The starting Home (Kea 0.137): the greeting, a strip of numbers, the box, then Up next | Continue | Activity and
 * New underneath. Clean, but it shows what Kea is doing.
 * A student with no pipelines (2026-12-13 usability review) never sees the pipeline numbers or Activity: their Home is
 * the greeting, the box, then Up next | Continue studying | Continue (files), and New.
 */
export function overviewLayout(a: Areas): HomeLayout {
  const left = a.school || a.work || a.docs;
  if (a.school && a.pipelines === false) {
    const out: Widget[] = [W('greeting', 0, 0, 12, 1)];
    if (a.docs) out.push(W('upnext', 0, 2, 4, 8), W('study', 4, 2, 4, 8), W('continue', 8, 2, 4, 8), W('new', 0, 10, 12, 1));
    else out.push(W('upnext', 0, 2, 7, 8), W('study', 7, 2, 5, 8));
    return { v: 1, widgets: arrange(out) };
  }
  const out: Widget[] = [W('greeting', 0, 0, 12, 1), W('stats', 0, 1, 12, 2)];
  if (left && a.docs) out.push(W('upnext', 0, 4, 4, 8), W('continue', 4, 4, 4, 8), W('activity', 8, 4, 4, 8));
  else if (left) out.push(W('upnext', 0, 4, 7, 8), W('activity', 7, 4, 5, 8));
  else out.push(W('activity', 0, 4, 12, 6));
  if (a.docs) out.push(W('new', 0, 12, 12, 1));
  return { v: 1, widgets: arrange(out) };
}
/**
 * A workspace's starting Home (Kea 0.192): School has what's due, Continue studying and its files; Work what's next
 * and its files; a workspace of the person's own only its files and New (it starts empty).
 */
export function workspaceLayout(kind: 'school' | 'work' | 'custom'): HomeLayout {
  const out: Widget[] = [W('greeting', 0, 0, 12, 1)];
  if (kind === 'school') out.push(W('upnext', 0, 2, 4, 8), W('study', 4, 2, 4, 8), W('continue', 8, 2, 4, 8), W('new', 0, 10, 12, 1));
  else if (kind === 'work') out.push(W('upnext', 0, 2, 6, 8), W('continue', 6, 2, 6, 8), W('new', 0, 10, 12, 1));
  else out.push(W('continue', 0, 2, 12, 6), W('new', 0, 8, 12, 1));
  return { v: 1, widgets: arrange(out) };
}
/** Pipeline widgets: never in School or Work. */
export const PIPELINE_WIDGETS = new Set(['pipeline', 'pipelines', 'result', 'stats', 'activity']);
export const PRESETS = [
  { id: 'overview', label: 'Overview', what: 'The starting Home: numbers at a glance, Up next, Continue and Activity side by side.', make: overviewLayout },
  { id: 'classic', label: 'Classic', what: 'Simpler: greeting, Up next and Continue side by side, New underneath.', make: classicLayout },
  { id: 'dashboard', label: 'Dashboard', what: 'Cards for everything, with your pipelines, a note and a clock.', make: dashboardLayout }
] as const;

// ---------- Reading what's saved ----------
/** A saved layout made safe: unknown types and broken values dropped, sizes clamped, overlaps settled. Null: none saved. */
export function readLayout(raw: any): HomeLayout | null {
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.widgets)) return null;
  const ids = new Set<string>();
  const singles = new Set<string>();
  const out: Widget[] = [];
  for (const r of raw.widgets.slice(0, MAX_WIDGETS)) {
    const k = r && typeof r === 'object' ? kindOf(String(r.type)) : undefined;
    if (!k) continue;
    if (k.single) {
      if (singles.has(k.type)) continue;
      singles.add(k.type);
    }
    let id = typeof r.id === 'string' && r.id.trim() ? r.id.slice(0, 60) : newId(k.type);
    if (ids.has(id)) id = newId(k.type);
    ids.add(id);
    const w: Widget = { id, type: k.type, x: r.x, y: r.y, w: r.w, h: r.h };
    if (typeof r.title === 'string' && r.title.trim()) w.title = r.title.slice(0, 80);
    if (FRAMES.includes(r.frame)) w.frame = r.frame;
    if (r.config && typeof r.config === 'object' && !Array.isArray(r.config)) w.config = r.config;
    out.push(clampWidget(w));
  }
  return { v: 1, widgets: arrange(out) };
}

/**
 * Cards that are lists (Up next, Continue studying, Continue): stacked in a narrow window, they're as tall as what's in
 * them, up to their height on the grid (round 2 of the review: at 800 px Up next kept a large empty box under its rows).
 * The rest (a clock, a chart, a note) keep their height.
 */
export const FITS_CONTENT: ReadonlySet<WidgetType> = new Set<WidgetType>(['upnext', 'study', 'continue']);
/** A card's style when stacked in a narrow window. */
export function narrowStyle(w: Pick<Widget, 'type' | 'h'>) {
  const px = w.h * ROW_PX + (w.h - 1) * GAP_PX;
  return FITS_CONTENT.has(w.type) ? { maxHeight: px, minHeight: Math.min(px, 3 * ROW_PX + 2 * GAP_PX) } : { height: px };
}

/** Widgets in reading order (a narrow window shows them one under another). */
export const readingOrder = (widgets: Widget[]) => [...widgets].sort((a, b) => a.y - b.y || a.x - b.x);

/** Grid cells from a pointer movement in pixels (column width and row height include the gap). */
export function cellsFrom(dx: number, dy: number, colPx: number, rowPx = ROW_PX + GAP_PX): { dx: number; dy: number } {
  return { dx: Math.round(dx / colPx), dy: Math.round(dy / rowPx) };
}
