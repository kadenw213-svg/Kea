// Work decided by what's connected (owner, 2026-12-08; until its pack, stage4-b). "How do you use Kea?" is asked only
// in the first-run tour, to know which connections to suggest. After that Work turns on when you've joined an
// organization (and this copy of Kea has Work). Only ever turned ON here: Kea never hides something the person has.
// Settings → Kea account → Advanced still lets them show or hide it by hand, and turned off by hand it stays off until
// a new organization is joined. (School is a pack: on unless the person turns it off.)
import { useEffect } from 'react';
import { api } from './api';
import { useSettings } from '../core/settings';
import { workAvailable } from './modes';

import { autoModePatch, type ModeSignals } from './autoModesCore';

async function signals(): Promise<ModeSignals> {
  let orgs: any = { ok: false };
  try {
    orgs = (await api.servers?.list?.()) ?? orgs;
  } catch {}
  return { orgs: orgs?.ok && Array.isArray(orgs.value) ? orgs.value.length : 0 };
}

/** Mounted once in App: checks after setup, when Kea comes to the front, and every 10 minutes. */
export function useAutoModes() {
  const ready = useSettings((s) => s.loaded && s.values['areas.setupDone'] === true);
  useEffect(() => {
    if (!ready) return;
    let stop = false;
    const check = async () => {
      const s = await signals();
      if (stop) return;
      const patch = autoModePatch(useSettings.getState().values, s, workAvailable);
      if (patch) useSettings.getState().set(patch);
    };
    void check();
    const onFocus = () => void check();
    window.addEventListener('focus', onFocus);
    const t = setInterval(check, 10 * 60_000);
    return () => {
      stop = true;
      window.removeEventListener('focus', onFocus);
      clearInterval(t);
    };
  }, [ready]);
}
