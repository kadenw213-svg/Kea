// The class site from the phone itself (signed in on the phone, KeaPlugin.java): telling the background check which
// classes to watch, so announcements, grades and messages come straight to the phone between computer scans.
import { Kea } from './kea';
import type { Feed } from './data/model';

export const ouOf = (url: string | null | undefined) => (String(url || '').match(/\/d2l\/home\/(\d+)|\/courses\/(\d+)/) || []).slice(1).find(Boolean) || '';
export const platformOf = (f: Pick<Feed, 'home' | 'platform'>): 'd2l' | 'canvas' => f.platform || (/instructure\.com/i.test(f.home || '') ? 'canvas' : 'd2l');

async function api(home: string, rel: string) {
  const r = await Kea.get({ url: new URL(rel, home).href });
  if (r.status !== 200) throw new Error(`The class site answered ${r.status}.`);
  return JSON.parse(String(r.body).replace(/^while\(1\);/, ''));
}
let versions: { le: string; lp: string } | null = null;
async function d2lVersions(home: string) {
  if (versions) return versions;
  const v = { le: '1.74', lp: '1.47' };
  try {
    for (const p of await api(home, '/d2l/api/versions/')) if (p.ProductCode in v) (v as any)[p.ProductCode] = p.LatestVersion;
  } catch {}
  versions = v;
  return v;
}

/** Tell the background check which classes to watch (after the classes or the sign-in change). */
export async function watchClasses(f: Feed) {
  if (!f.home) return;
  const platform = platformOf(f);
  const v = platform === 'canvas' ? {} : await d2lVersions(f.home);
  const courses = f.details.map((c) => ({ code: c.code, ou: ouOf(c.url) })).filter((c) => c.ou);
  if (courses.length) await Kea.watch({ ...v, platform, courses });
}

/** Sign in to the class site on this phone (its own sign-in page, in Kea). */
export async function signInClassSite(f: Feed) {
  await Kea.setup({ home: f.home });
  const r = await Kea.signIn({ show: true });
  if (r.signedIn) await watchClasses(f).catch(() => {});
  return r.signedIn;
}
