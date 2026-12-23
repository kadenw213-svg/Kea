// Pipelines: which actions each of Kea's editor modules offers a Module step (Kea 0.131). The list comes from the
// editor itself (its AiHooks tools, the same ones find_tools lists for the file), so a tool an editor gains later (rough_cut,
// social_cut…) shows up here with no change. Lists are cached on this PC; "Find actions" opens a blank file of that
// kind in the background, reads its tools and closes it again.
import { editorRegistry, useTabs, type AiHooks, type AssistantTool } from '../../../src/core/packs/api/store';
import { toolsFor } from '../../../src/core/packs/api/editorTools';
import { hooksOf } from './runtime';

export interface ToolInfo {
  name: string;
  description: string;
  input_schema: AssistantTool['input_schema'];
}

// The file tools every editor has that make sense on their own in a pipeline (the rest are for a conversation).
const GENERIC = new Set(['read_document', 'insert_text', 'replace_text', 'add_comment']);
const NEVER = new Set(['look', 'undo', 'redo', 'apply_edits', 'design_guide']);

/** The actions a Module step may run in this open editor. */
export function moduleTools(hooks: AiHooks, tabId: string): AssistantTool[] {
  const own = new Set((hooks.tools || []).map((t) => t.name));
  // (An editor's own apply_edits is its main action: the batch of edits a step makes.)
  return toolsFor(hooks, tabId).filter((t) => own.has(t.name) ? !NEVER.has(t.name) || t.name === 'apply_edits' : GENERIC.has(t.name));
}

const KEY = 'kea.pipelines.moduleTools';
const read = (): Record<string, ToolInfo[]> => {
  try {
    return JSON.parse(localStorage.getItem(KEY) || '{}') || {};
  } catch {
    return {};
  }
};
const info = (t: AssistantTool): ToolInfo => ({ name: t.name, description: t.description, input_schema: t.input_schema });

/** Remember a module's actions (whenever the runner or the panel has one open). */
export function rememberTools(kind: string, tools: AssistantTool[]) {
  try {
    const all = read();
    all[kind] = tools.map(info);
    localStorage.setItem(KEY, JSON.stringify(all));
  } catch {}
}

/** The actions known for a module: from an open file of that kind, else the cached list. */
export function knownTools(kind: string): ToolInfo[] | null {
  const open = useTabs.getState().tabs.find((t) => t.kind === kind && editorRegistry.get(t.id)?.ai);
  if (open) {
    const tools = moduleTools(editorRegistry.get(open.id)!.ai!, open.id);
    if (tools.length) {
      rememberTools(kind, tools);
      return tools.map(info);
    }
  }
  return read()[kind] || null;
}

/** Find a module's actions by opening a blank file of that kind in the background for a moment. */
export async function discoverTools(kind: string): Promise<ToolInfo[]> {
  const known = knownTools(kind);
  if (known && useTabs.getState().tabs.some((t) => t.kind === kind)) return known;
  if (kind === 'pdf') {
    if (known) return known;
    throw new Error('Open any PDF once so Kea can list what the PDF module can do.');
  }
  const was = useTabs.getState().activeId;
  const split = useTabs.getState().split;
  const id = useTabs.getState().addTab({ kind: kind as any, name: kind === 'code' ? 'Pipeline check.txt' : kind === 'image' ? 'Pipeline check.png' : 'Pipeline check', path: null, data: null });
  useTabs.setState({ activeId: was, split });
  try {
    const hooks = await hooksOf(id, 30000);
    const tools = moduleTools(hooks, id);
    rememberTools(kind, tools);
    return tools.map(info);
  } finally {
    useTabs.getState().closeTab(id);
    if (useTabs.getState().tabs.some((t) => t.id === was)) useTabs.setState({ activeId: was });
  }
}
