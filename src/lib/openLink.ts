// Open a web page from the window. A class site's page opens signed in to that site (School's own way, while School is
// on); anything else, and everything without School, opens in the person's browser (the window hands http and https
// links to it: electron/core/app/window.cjs).
import { api } from './api';
import { packOn } from '../core/packs/registry';

export async function openLink(url: string): Promise<void> {
  if (!/^https?:\/\//i.test(String(url))) return;
  if (packOn('school')) {
    try {
      await api.scholar.openLink(url);
      return;
    } catch {}
  }
  window.open(url);
}
