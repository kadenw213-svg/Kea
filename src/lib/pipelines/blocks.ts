// Pipelines: "My blocks" (Kea 0.133). A custom block is a small pipeline file (starting with "When used by another
// pipeline", with a block description: what it does, the values it asks for, what it gives back), kept in the blocks
// folder and listed here, so the step picker can offer it like any step. Using one adds a "Run a pipeline" step that
// runs that file; its values are set on the step.
import { create } from 'zustand';
import { api } from '../api';
import { setting } from '../settings';
import { safeFileName } from '../fileNames';
import { serializeFlow } from './format';
import { documentsFolder } from './runtime';
import type { BlockInfo, Flow } from './types';

export interface BlockEntry extends BlockInfo {
  path: string;
  title: string;
}
const KEY = 'kea.pipelines.blocks';
const load = (): BlockEntry[] => {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) || '[]');
    return Array.isArray(v) ? v.filter((b) => b && typeof b.path === 'string') : [];
  } catch {
    return [];
  }
};
export const useBlocks = create<{ blocks: BlockEntry[] }>(() => ({ blocks: load() }));
const keep = (blocks: BlockEntry[]) => {
  useBlocks.setState({ blocks });
  try {
    localStorage.setItem(KEY, JSON.stringify(blocks));
  } catch {}
};

/** Where blocks are kept: Settings → Pipelines, else Documents\Kea blocks. */
export async function blocksFolder(): Promise<string> {
  const set = String(setting('pipelines.blocksFolder') || '').trim();
  if (set) return set;
  const docs = await documentsFolder();
  return `${docs.replace(/[\\/]+$/, '')}${docs.includes('/') && !docs.includes('\\') ? '/' : '\\'}Kea blocks`;
}

/** Save a block's pipeline and list it under "My blocks" (replacing one with the same file). Returns its path. */
export async function saveBlock(name: string, flow: Flow, folder?: string): Promise<string> {
  const dir = folder || (await blocksFolder());
  await api.context.copyIn(dir, []).catch(() => null); // (makes the folder)
  const sep = dir.includes('\\') ? '\\' : '/';
  const path = `${dir.replace(/[\\/]+$/, '')}${sep}${safeFileName(name) || 'Block'}.keaflow`;
  await api.writeFile(path, new TextEncoder().encode(serializeFlow({ ...flow, name })));
  const entry: BlockEntry = { path, title: name, what: flow.block?.what || '', inputs: flow.block?.inputs || [], outputs: flow.block?.outputs || [] };
  keep([entry, ...useBlocks.getState().blocks.filter((b) => b.path.toLowerCase() !== path.toLowerCase())]);
  return path;
}

/** Forget a block (its file stays). */
export function forgetBlock(path: string) {
  keep(useBlocks.getState().blocks.filter((b) => b.path.toLowerCase() !== path.toLowerCase()));
}

export const blockOf = (path: string) => useBlocks.getState().blocks.find((b) => b.path.toLowerCase() === String(path || '').toLowerCase()) || null;
