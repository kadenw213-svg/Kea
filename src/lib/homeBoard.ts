// What pipelines show on the chat home (`home.feeds`, from the "Show on Home" step): each result is kept under its
// name; the pipelines pack draws them as quiet cards under the message box. The results' rules are in homeFeeds.ts.
import { setting, useSettings } from '../core/settings';
import { feedKey, mergeFeed, withFeed, type Feed } from './homeFeeds';

/** A "Show on Home" step's result, kept under its name (replacing the last one, or adding rows to it). */
export function postFeed(f: Feed, mode: 'replace' | 'add' = 'replace', keep = 30): Feed {
  const all = (setting('home.feeds') as Record<string, Feed>) || {};
  const next = mergeFeed(all[feedKey(f.name)], f, mode, keep);
  useSettings.getState().set({ 'home.feeds': withFeed(all, next) });
  return next;
}
/** Take a pipeline's result off the home. */
export function forgetFeed(name: string) {
  const all = { ...((setting('home.feeds') as Record<string, Feed>) || {}) };
  delete all[feedKey(name)];
  useSettings.getState().set({ 'home.feeds': all });
}
