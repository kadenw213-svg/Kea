// Your own generation services (Kea 0.152): the window's list. The main process keeps them (generate/services.cjs);
// this mirrors them for the setup panel, the Generate steps' "Your service" picker and the estimate (genCustom.ts
// setCustomServices). No key is ever here: a service names its Connection.
import { create } from 'zustand';
import { api } from '../../lib/api';
import { setCustomServices, type CustomService } from '../../../packs/pipelines/lib/genCustom';

async function gen(op: string, args: Record<string, any> = {}): Promise<any> {
  if (!api.pipelinesGen) throw new Error('This copy of Kea can’t set up services yet. Restart Kea to finish its update.');
  const r = await api.pipelinesGen(op, args);
  if (r && typeof r === 'object' && !Array.isArray(r) && typeof r.error === 'string') throw new Error(r.error);
  return r;
}

export interface ServiceTest {
  ok: boolean;
  error?: string;
  file?: string;
  kind?: string;
  mime?: string;
  bytes?: number;
  seconds?: number | null;
  preview?: string;
  ms: number;
  polls?: number;
  cost?: number | null;
  sent?: { method: string; url: string; body: string };
}

export const useGenServices = create<{
  list: CustomService[];
  loaded: boolean;
  reload(): Promise<void>;
  save(s: CustomService, replaceName?: string): Promise<CustomService>;
  remove(name: string): Promise<void>;
  test(s: CustomService | string, kind?: string): Promise<ServiceTest>;
}>((set, get) => ({
  list: [],
  loaded: false,
  reload: async () => {
    try {
      const list = (await gen('services')) as CustomService[];
      setCustomServices(list);
      set({ list, loaded: true });
    } catch {
      set({ loaded: true });
    }
  },
  save: async (s, replaceName) => {
    const saved = (await gen('service-save', { service: s, replaceName })) as CustomService;
    await get().reload();
    return saved;
  },
  remove: async (name) => {
    await gen('service-remove', { name });
    await get().reload();
  },
  test: async (s, kind) => (await gen('service-test', { service: s, kind })) as ServiceTest
}));
if (typeof window !== 'undefined') void useGenServices.getState().reload();
