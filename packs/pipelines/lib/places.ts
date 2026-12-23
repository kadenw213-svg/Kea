// Pipelines (Kea biz2): the window's side of electron/core/tools/builtin/biz.cjs, and folders by name. A folder setting can be a
// path on this PC, or a named place: "kea-cloud:Reports" (in Kea cloud) or "shared:<org>/<folder>:Sub" (a shared work
// folder), so a pipeline file opened on another PC still finds the same folder. Save, the spreadsheet steps and the
// folder trigger resolve them; folder pickers offer them by name.
import { api } from '../../../src/core/packs/api/api';

export interface Place {
  value: string;
  label: string;
  path: string;
  kind: 'cloud' | 'shared';
  readOnly?: boolean;
}
export interface Resolved {
  path: string;
  kind: 'cloud' | 'shared' | 'local';
  orgId?: string;
  folderId?: string;
}

/** One business operation in the main process: its value, or throws its plain error. */
export async function biz<T = any>(op: string, args: Record<string, any> = {}): Promise<T> {
  if (!api.pipelinesBiz) throw new Error('This step needs a newer Kea. Update Kea, then run it again.');
  const r = await api.pipelinesBiz(op, args);
  if (!r) throw new Error('This step needs a newer Kea. Update Kea, then run it again.');
  if (!r.ok) throw new Error(r.error);
  return r.value as T;
}

export const isPlace = (v: string) => /^(kea-cloud:|shared:[\w-]+\/[\w-]+:)/.test(String(v || ''));
/** A folder setting as a path on this PC (a named place is looked up; a plain path is kept). */
export async function resolveFolder(v: string): Promise<Resolved> {
  const s = String(v || '').trim();
  if (!isPlace(s)) return { path: s, kind: 'local' };
  return biz<Resolved>('places.resolve', { value: s });
}
/** The folders offered by name (Kea cloud, shared work folders kept on this PC). */
export const listPlaces = () => biz<Place[]>('places.list').catch(() => [] as Place[]);
/** How a folder setting reads on a step's card ("Kea cloud › Reports"). */
export function placeLabel(v: string, places: Place[] = []): string {
  const s = String(v || '');
  if (s.startsWith('kea-cloud:')) return `Kea cloud${s.slice(10) ? ` › ${s.slice(10)}` : ''}`;
  const m = /^shared:([\w-]+)\/([\w-]+):(.*)$/.exec(s);
  if (m) {
    const p = places.find((x) => x.value === `shared:${m[1]}/${m[2]}:`);
    return `${p?.label || 'Shared folder'}${m[3] ? ` › ${m[3]}` : ''}`;
  }
  return s;
}
