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
  /** What the node gave the next ones. */
  items: Item[];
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
}
export type RunStatus = 'running' | 'needs' | 'done' | 'failed' | 'stopped';
export interface Execution {
  id: string;
  /** What started it: "manual" (the Run button), "ai" (the AI's run_pipeline), later "schedule", "webhook"… */
  trigger: string;
  status: RunStatus;
  startedAt: number;
  endedAt?: number;
  nodes: Record<string, NodeExec>;
}

export interface FlowSettings {
  /** Where steps put new files, and where Save puts files by default. Empty: the pipeline's own folder. */
  folder?: string;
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
  /** A small table of rows (each an object with the field's `columns`): headers, CSS fields, what to collect. */
  | 'rows'
  /** A button (no value): runs the field's `action` (fieldActions.ts), e.g. "Sign in to these sites…". */
  | 'action'
  /** Something chosen in a picker of its own (`picker`: gform, gsheet), kept as its id. */
  | 'picker';

/** One column of a 'rows' field. */
export interface ColumnSpec {
  key: string;
  label: string;
  placeholder?: string;
  options?: { value: any; label: string }[];
  /** A yes/no column. */
  toggle?: boolean;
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
}
