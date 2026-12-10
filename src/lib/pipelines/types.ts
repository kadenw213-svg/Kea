// Pipelines (Kea 0.131): the shapes everything else shares. Pure types, no code.
//
// The design (built to grow into an n8n-style automation studio):
// - A pipeline (.keaflow) is nodes + edges. Each node has a type from the registry (specs.ts); a type declares its
//   category, icon, ports, config fields (with defaults, `advanced`, help) and, at run time, `run(ctx)` (nodes/*.ts).
//   The editor's settings panel and the AI's tools are generated from those declarations, so a new node type needs no
//   editor or AI code of its own.
// - Data moves between nodes as items, like n8n: each node gets the items of every node linked into it and returns its
//   own list of items, each { json, files?, text? }.
// - The first nodes of a pipeline are triggers (category 'trigger'): Manual start, Input. Schedule, Form, Webhook and
//   New file in folder slot in later the same way.
// - Each run is an execution record (id, trigger, per-node status, items, errors). The last one is kept in the file
//   (lastRun) and the last N in a sidecar file beside it (<name>.kearuns).

/** One piece of data passed between nodes. */
export interface Item {
  /** Named values (a file's name, a form's answers, what an AI step was asked). */
  json: Record<string, any>;
  /** Full paths of files this item carries. */
  files?: string[];
  /** Text this item carries (an AI step's answer, typed text). */
  text?: string;
}

export interface FlowNode {
  id: string;
  /** A node type id from the registry ("ai", "checkpoint"…). */
  type: string;
  title: string;
  x: number;
  y: number;
  config: Record<string, any>;
}
export interface FlowEdge {
  from: string;
  to: string;
  /** The output port on `from` ("out" when left out). */
  fromPort?: string;
  /** The input port on `to` ("in" when left out). */
  toPort?: string;
}

export type NodeStatus = 'waiting' | 'running' | 'done' | 'needs' | 'failed' | 'skipped';
export interface NodeExec {
  status: NodeStatus;
  /** What the node gave the next ones (every output together). */
  items: Item[];
  /** A node with more than one output (If, Route by, Loop): what each output gave, by port id. */
  ports?: Record<string, Item[]>;
  /** How many items came in (for the step's input view and the "×12" on links). */
  inCount?: number;
  /** Skipped only because nothing came down its branch (not a failure: the steps after it carry on). */
  empty?: boolean;
  /** Its output was pinned sample data, not a real run. */
  pinned?: boolean;
  /** Why it failed or was skipped, in plain words. */
  error?: string;
  /** What it's doing right now, or what the person is asked to do (a checkpoint). */
  note?: string;
  /** The AI's steps (tool names and short inputs), for the run log. */
  steps?: string[];
  /** How many times it ran (more than 1: it was retried). */
  attempts?: number;
  startedAt?: number;
  endedAt?: number;
  /** A step that tried versions (Variants): how each went, in order. */
  variants?: { label: string; status: 'waiting' | 'running' | 'done' | 'failed' | 'skipped'; ms?: number; cost?: number; error?: string }[];
  /**
   * What it spent (Kea 0.143, usage.ts): dollars, AI tokens, AI requests and outside calls, by service. A "Run a
   * pipeline" step includes what the pipeline it called spent.
   */
  usage?: import('./usage').Usage;
  /** A "Run a pipeline" step: each pipeline it called, with how its steps went (the run log shows them nested). */
  calls?: SubRun[];
}
/** One call of another pipeline from a "Run a pipeline" step (Kea 0.143). */
export interface SubRun {
  /** The pipeline as the step names it (a path, or a name beside the calling pipeline). */
  file: string;
  name: string;
  status: RunStatus;
  ms?: number;
  error?: string;
  /** Its steps in run order: what each did, and (for a step that called a pipeline itself) its own calls. */
  steps: { id: string; title: string; type: string; status: NodeStatus; error?: string; note?: string; inCount?: number; outCount?: number; cost?: number; calls?: SubRun[] }[];
  usage?: import('./usage').Usage;
}
export type RunStatus = 'running' | 'needs' | 'done' | 'failed' | 'stopped';
export interface Execution {
  id: string;
  /** What started it: "manual" (the Run button), "ai" (the AI's run_pipeline), later "schedule", "webhook"… */
  trigger: string;
  /** A test run: AI steps stubbed (or real), nothing sent, files written only to a scratch folder. */
  dry?: boolean;
  /** "Run this step": only these steps ran; the rest are the earlier run's. */
  partial?: string[];
  status: RunStatus;
  startedAt: number;
  endedAt?: number;
  nodes: Record<string, NodeExec>;
}

export interface FlowSettings {
  /** Where steps put new files, and where Save puts files by default. Empty: the pipeline's own folder. */
  folder?: string;
  /** "When this pipeline fails, tell me" (failAlert.ts): on for triggered runs unless turned off. */
  failAlert?: { off?: boolean; manual?: boolean; email?: string; chat?: { type: 'slack' | 'discord' | 'teams' | 'hookout'; connection: string } };
  /** The most the pipeline spends in a day, all runs together (dollars at API prices; 0: no limit; missing: the default). */
  dailySpend?: number;
  /** Settings from a newer Kea are kept as they are. */
  [key: string]: unknown;
}

export interface Flow {
  v: 1;
  name: string;
  nodes: FlowNode[];
  edges: FlowEdge[];
  /** What the pipeline asks for when it starts (reserved for form-style triggers; phase 1 uses Input nodes). */
  inputs?: { id: string; label: string; kind: 'file' | 'text' }[];
  settings?: FlowSettings;
  /** The last run, so a reopened pipeline still shows what happened. */
  lastRun?: Execution | null;
  /** Sticky notes on the canvas (they don't run). */
  notes?: StickyNote[];
  /** Pinned sample output, by step id: runs use it instead of running that step (n8n's pinned data). */
  pins?: Record<string, Pin>;
  /** This pipeline is a reusable block ("My blocks"): what it asks for and what it gives back. */
  block?: BlockInfo;
}

export interface StickyNote {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
  text: string;
  /** One of NOTE_COLORS ("yellow", "blue", "green", "pink", "purple", "grey"). */
  color?: string;
}
export interface Pin {
  items: Item[];
  /** For a step with several outputs: what each gave. */
  ports?: Record<string, Item[]>;
  /** When it was pinned. */
  at?: number;
}
export interface BlockInfo {
  /** One line on what the block does (the node picker). */
  what: string;
  /** Values it asks for: each becomes a value on the block's step, filled in for each item. */
  inputs: { key: string; label: string; default?: any }[];
  /** Values each item it gives back has (for people and the AI). */
  outputs: { key: string; label: string }[];
}

// ---------- The registry's declarations ----------
export type FieldType =
  | 'text'
  | 'longtext'
  | 'number'
  | 'toggle'
  | 'select'
  /** File paths the person picks. */
  | 'files'
  | 'folder'
  /** One of the AI models (or "default"). */
  | 'model'
  /** One of Kea's editor modules (doc, sheet, video…). */
  | 'module'
  /** One of the chosen module's tools (its list comes from the editor itself). */
  | 'tool'
  /** A JSON object (a tool's input: drawn as a form from that tool's own schema). */
  | 'json'
  /** A list of rows, each with the `columns` given (conditions, fields to set, headers, CSS fields…). */
  | 'rows'
  /** Code (JavaScript), shown in a monospace box. */
  | 'code'
  /** One file path (a pipeline to run as a step). */
  | 'file'
  /** A button (no value): runs the field's `action` (fieldActions.ts), e.g. "Sign in to these sites…". */
  | 'action'
  /** Something chosen in a picker of its own (`picker`: gform, gsheet), kept as its id. */
  | 'picker'
  /** A model that runs on this PC (localModels.ts), kept as its key; shown with its size and a Download button. */
  | 'localmodel';

/** One column of a 'rows' field. */
export interface ColumnSpec {
  key: string;
  label: string;
  /** 'text' when left out ('select' when it has options; a yes/no column with `toggle`). */
  type?: 'text' | 'number' | 'select';
  options?: { value: any; label: string }[];
  default?: any;
  placeholder?: string;
  /** A yes/no column. */
  toggle?: boolean;
  /** `{{ }}` references allowed (filled in for each item). */
  expressions?: boolean;
  /** Hidden when another column has one of these values (e.g. no value box for "is empty"). */
  hideIf?: { key: string; in: any[] };
}

export interface FieldSpec {
  key: string;
  type: FieldType;
  label: string;
  default: any;
  help?: string;
  placeholder?: string;
  /** Under Advanced in the settings panel. */
  advanced?: boolean;
  /** A run can't start while this is empty. */
  required?: boolean;
  options?: { value: any; label: string }[];
  min?: number;
  max?: number;
  /** Shown only while another field has this value (serializable, so the AI can read it too). */
  showIf?: { key: string; equals: any };
  /** `{{ }}` references are filled in before the node runs. */
  expressions?: boolean;
  /** A 'rows' field's columns. */
  columns?: ColumnSpec[];
  /** An 'action' field's handler name (fieldActions.ts). */
  action?: string;
  /** For a 'picker' field: which picker (gform: a Google Form, gsheet: a Google Sheet). */
  picker?: string;
  /** For a 'localmodel' field: what the model does (localModels.ts LocalTask). */
  task?: string;
}

export interface PortSpec {
  id: string;
  label: string;
}

export interface CategorySpec {
  id: string;
  label: string;
  /** The category's colour on the canvas (a CSS colour). */
  color: string;
}

export interface NodeSpec {
  /** Stable id stored in files ("ai"). */
  type: string;
  title: string;
  /** One line on what it does (the node picker, and what the AI is told). */
  what: string;
  /** A lucide icon name ("Sparkles"). */
  icon: string;
  category: string;
  inputs: PortSpec[];
  outputs: PortSpec[];
  fields: FieldSpec[];
  /** Extra checks before a run, in plain words: errors stop the run, warnings don't. */
  check?(config: Record<string, any>, ctx: { inputs: number }): { level: 'error' | 'warning'; text: string }[];
  /** A one-line summary of the node's settings for its card ("Write 3 TikTok scripts…"). */
  summary?(config: Record<string, any>): string;
  /** Ports that depend on the settings (Route by: one output per rule; Merge: 2–4 inputs). */
  portsFor?(config: Record<string, any>): { inputs?: PortSpec[]; outputs?: PortSpec[] };
  /**
   * "For each item, or once with all?" The setting that holds the choice (a toggle: on = once for each item), so the
   * card can show it. `iterate`: the engine runs the step once per item itself (filling {{ }} for each); otherwise the
   * step's run handles it (the AI step).
   */
  each?: { key: string; iterate?: boolean; parallel?: boolean };
  // (`parallel`, Kea 0.137: several items may run at once, up to the step's "Items at once" setting (`parallel`, 1–8).
  // Only for steps whose runs don't share anything: one AI request each, nothing opened in Kea's editors.)
  /** What running it can cost or touch: 'ai' (AI requests), 'outside' (sends or fetches outside Kea). */
  cost?: 'ai' | 'outside';
  /** Its usual time limit in seconds (the step's Advanced "Time limit" overrides it; 0 = none). */
  timeout?: number;
  /**
   * Money it spends on the person's own outside accounts (Generate steps, Kea 0.136), before it runs: dollars (null:
   * unknown), in plain words. `times`: how many times it runs (once per item).
   */
  spend?(config: Record<string, any>, times: number): { dollars: number | null; text: string; guessed?: boolean; live?: boolean };
  /**
   * Left out of the step picker and the AI's step list while this says so (a feature that's turned off: "Ask Claude
   * Code" without Claude Code and Codex sessions). A pipeline that already has the step still opens and runs it.
   */
  hidden?(): boolean;
}
