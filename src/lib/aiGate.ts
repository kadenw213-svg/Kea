// What Kea's AI may reach without asking (Kea 0.116.3, after the security audit). Text the AI reads (a class page, a
// shared document, a Drive file, an email) can carry instructions written by someone else. So the AI's tools:
// - open files only inside the chat's context folder, its linked files, or files already open; anything else on this
//   PC is asked about first, naming the file;
// - contact a web address (checking a source's link) or open one in the browser only after the person allowed that
//   site, once per site per session.
// The person's own clicks are never gated: only what the AI asks for.
import { ask, useTabs } from '../store';

const norm = (p: string) => p.replace(/\//g, '\\').replace(/\\+$/, '').toLowerCase();

/** Whether `path` is inside one of `roots`, exactly one of `files`, or a file already open (pure; tested). */
export function insideAllowed(path: string, roots: string[], files: string[] = [], open: string[] = []): boolean {
  const p = norm(path);
  if (!p || p.split('\\').includes('..')) return false;
  if (open.some((o) => norm(o) === p) || files.some((f) => norm(f) === p)) return true;
  return roots.filter(Boolean).some((r) => p.startsWith(`${norm(r)}\\`));
}

const allowedPaths = new Set<string>();
/** May the AI open this file? Asks the person when it's outside what this chat works on. */
export async function allowOpen(path: string, roots: string[], files: string[] = []): Promise<boolean> {
  const open = useTabs.getState().tabs.map((t) => t.path || '').filter(Boolean);
  if (insideAllowed(path, roots, files, open) || allowedPaths.has(norm(path))) return true;
  const name = path.split(/[\\/]/).pop() || path;
  const choice = await ask('Let Kea’s AI open this file?', `Kea’s AI wants to open “${name}”, which isn’t in this chat’s folder:\n${path}\n\nOnly allow it if you asked for this file.`, [
    { id: 'no', label: 'Don’t allow' },
    { id: 'yes', label: 'Allow', primary: true }
  ]);
  if (choice !== 'yes') return false;
  allowedPaths.add(norm(path));
  return true;
}

const allowedHosts = new Set<string>();
/** May the AI contact (or open) this web address? Asked once per site per session. */
export async function allowSite(url: string, what: 'check' | 'open'): Promise<boolean> {
  let host = '';
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return false;
  }
  if (allowedHosts.has(host)) return true;
  const choice = await ask(
    what === 'open' ? 'Open this website?' : 'Let Kea’s AI check this website?',
    `${what === 'open' ? 'Kea’s AI wants to open' : 'Kea’s AI wants to check a link at'} ${host}:\n${url.slice(0, 300)}\n\nOnly allow it if this is a site you expect.`,
    [
      { id: 'no', label: 'Don’t allow' },
      { id: 'yes', label: 'Allow', primary: true }
    ]
  );
  if (choice !== 'yes') return false;
  allowedHosts.add(host);
  return true;
}
