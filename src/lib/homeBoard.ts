// Home's board in the app (Kea 0.137): the saved layout (`home.layout`, or the Overview one while nothing is saved),
// saving changes to it, and what pipelines send it (`home.feeds`, from the "Show on Home" step). The layout rules are
// in homeLayout.ts and the results' in homeFeeds.ts, both pure.
import { setting, useSettings } from '../core/settings';
import { areaOn } from './areas';
import { packOn } from '../core/packs/registry';
import { keaModes, workAvailable } from './modes';
import { addWidget, overviewLayout, readLayout, type HomeLayout } from './homeLayout';
import { feedKey, mergeFeed, withFeed, type Feed } from './homeFeeds';

export const areasNow = () => {
  const work = keaModes().work && workAvailable && setting('home.showWork') !== false;
  return { school: packOn('school'), work, docs: areaOn('documents') };
};
/** What's on Home now: the saved layout, else the starting one (Overview). */
export const layoutFrom = (raw: any): HomeLayout => readLayout(raw) || overviewLayout(areasNow());
export const currentLayout = () => layoutFrom(setting('home.layout'));
/** Where the showing workspace keeps its Home (Kea 0.192): Everything's is `home.layout`, each workspace its own. */
export const layoutKey = (space: string = String(setting('spaces.active') || '')) => (space ? `home.layout:${space.toLowerCase()}` : 'home.layout');
export const saveLayout = (l: HomeLayout) => useSettings.getState().set({ [layoutKey()]: l });
/** Back to the starting Home (the saved layout is forgotten). */
export const resetLayout = () => useSettings.getState().set({ [layoutKey()]: null });

/**
 * A "Show on Home" step's result: kept under its name, and the first time a name is used, a Pipeline result widget for
 * it is added to Home (once: one the person removed stays removed).
 */
export function postFeed(f: Feed, mode: 'replace' | 'add' = 'replace', keep = 30): Feed {
  const all = (setting('home.feeds') as Record<string, Feed>) || {};
  const key = feedKey(f.name);
  const next = mergeFeed(all[key], f, mode, keep);
  const patch: Record<string, any> = { 'home.feeds': withFeed(all, next) };
  const placed: string[] = Array.isArray(setting('home.feedsPlaced')) ? setting('home.feedsPlaced') : [];
  if (!placed.includes(key)) {
    const l = currentLayout();
    if (!l.widgets.some((w) => w.type === 'result' && feedKey(w.config?.feed || '') === key)) patch['home.layout'] = addWidget(l, 'result', { title: f.name, config: { feed: key } });
    patch['home.feedsPlaced'] = [...placed, key].slice(-200);
  }
  useSettings.getState().set(patch);
  return next;
}
/** Forget a result (its widget then says it's waiting for the pipeline to run). */
export function forgetFeed(name: string) {
  const all = { ...((setting('home.feeds') as Record<string, Feed>) || {}) };
  delete all[feedKey(name)];
  useSettings.getState().set({ 'home.feeds': all });
}
