// School and Work decided by what's connected (owner, 2026-12-08). "How do you use Kea?" is asked only in the first-run
// tour, to know which connections to suggest. After that Kea works it out itself:
// - School turns on when a class site is connected, a class exists (from a class site, another device or one you made),
//   or you're in a Kea class (a class code).
// - Work turns on when you've joined an organization (and this copy of Kea has Work).
// Only ever turned ON here: Kea never hides something the person has. Settings → Kea account → Advanced still lets them
// show or hide School and Work by hand, and a part they turned off by hand stays off until something new is connected.
// (An old "Personal" answer, from before 0.153, is turned into School here once: autoModesCore.ts.)
import { useEffect } from 'react';
import { api } from './api';
import { useSettings } from '../core/settings';
import { workAvailable } from './modes';
import { useHubClasses } from './hubClasses';

import { autoModePatch, type ModeSignals } from './autoModesCore';

async function signals(keaClasses: number): Promise<ModeSignals> {
  const safe = async <T>(p: Promise<T> | undefined, d: T) => {
    try {
      return (await p) ?? d;
    } catch {
      return d;
    }
  };
  const [sites, courses, orgs] = await Promise.all([
    safe(api.scholar?.sites?.(), [] as any[]),
    safe(api.scholar?.courses?.(), [] as any[]),
    safe(api.servers?.list?.() as Promise<any>, { ok: false } as any)
  ]);
  return {
    sites: (sites || []).filter((x: any) => x?.home).length,
    courses: (courses || []).filter((c: any) => !c?.withdrawn).length,
    keaClasses,
    orgs: orgs?.ok && Array.isArray(orgs.value) ? orgs.value.length : 0
  };
}

/** Mounted once in App: checks after setup, when Kea comes to the front, when classes change, and every 10 minutes. */
export function useAutoModes() {
  const ready = useSettings((s) => s.loaded && s.values['areas.setupDone'] === true);
  const keaClasses = useHubClasses((s) => s.list.length);
  useEffect(() => {
    if (!ready) return;
    let stop = false;
    const check = async () => {
      const s = await signals(keaClasses);
      if (stop) return;
      const patch = autoModePatch(useSettings.getState().values, s, workAvailable);
      if (patch) useSettings.getState().set(patch);
    };
    void check();
    const onFocus = () => void check();
    window.addEventListener('focus', onFocus);
    const t = setInterval(check, 10 * 60_000);
    const off = api.scholar?.onChanged?.(() => void check());
    return () => {
      stop = true;
      window.removeEventListener('focus', onFocus);
      clearInterval(t);
      if (typeof off === 'function') off();
    };
  }, [ready, keaClasses]);
}
