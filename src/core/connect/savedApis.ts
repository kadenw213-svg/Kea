// Pipelines: the person's saved APIs (Kea 0.150, apiImport.ts), kept in the profile folder (electron/pipelines/
// connStore.cjs). Each one's operations are tools an AI step may call and ready-made steps in the step list. Only the
// Connection's name is here; its key is in the main process.
import { create } from 'zustand';
import { credentials } from './credentials';
import type { SavedApi } from './apiImport';

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

export const useSavedApis = create<{ apis: SavedApi[]; loaded: boolean; reload(): Promise<void>; save(a: SavedApi, replaceName?: string): Promise<void>; remove(name: string): Promise<void> }>((set, get) => ({
  apis: [],
  loaded: false,
  reload: async () => {
    try {
      const r = await credentials.storeGet?.('apis');
      if (r?.ok) set({ apis: r.value.list as SavedApi[], loaded: true });
    } catch {}
  },
  save: async (a, replaceName) => {
    const next = [...get().apis.filter((x) => !same(x.name, a.name) && !(replaceName && same(x.name, replaceName))), { ...a, addedAt: a.addedAt || Date.now() }];
    const r = await credentials.storePut?.('apis', next);
    if (r && !r.ok) throw new Error(r.error);
    set({ apis: next });
  },
  remove: async (name) => {
    const next = get().apis.filter((x) => !same(x.name, name));
    await credentials.storePut?.('apis', next);
    set({ apis: next });
  }
}));
if (typeof window !== 'undefined') void useSavedApis.getState().reload();
