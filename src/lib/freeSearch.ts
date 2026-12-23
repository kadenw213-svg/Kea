// Kea's own web search (Kea 0.186, electron/core/tools/builtin/freeSearch.cjs): for an AI that can't search the web by itself.
import { api } from './api';

export interface FreeResult {
  title: string;
  url: string;
  snippet: string;
}
export async function freeSearch(query: string, o: { count?: number; sites?: string[] } = {}): Promise<FreeResult[]> {
  if (!api.freeSearch) throw new Error('Web search needs a newer Kea.');
  const r = await api.freeSearch(query, o);
  if (!r.ok) throw new Error(r.error);
  return r.value;
}
