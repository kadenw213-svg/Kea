// Links and quick notes (docs/contracts/stage14.md). They are two ordinary notes in Home's vault, "Links" and
// "Quick notes", one line a thing, so the core already does the rest: they show under Home's Notes, the bar finds
// them, every chat's AI reads and adds to them, and they travel with the vault. What this adds is the quick way in
// and out, from the bar (Ctrl+K): paste an address and "Save link", type "note …" and "Save as a quick note", and a
// saved link opens from the bar by its name.
import { create } from 'zustand';
import { vault } from '../../../src/core/packs/api/vault';

export const LINKS = 'Links';
export const NOTES = 'Quick notes';
export interface Link {
  title: string;
  url: string;
}

const HOME = { project: '' };
export const isUrl = (t: string) => /^(https?:\/\/|www\.)\S+\.\S+$/i.test(t.trim());
const withScheme = (u: string) => (/^https?:\/\//i.test(u) ? u : `https://${u}`);
/** A link's name when none was given: its site, without "www." */
export function siteName(url: string): string {
  try {
    return new URL(withScheme(url)).hostname.replace(/^www\./i, '');
  } catch {
    return url;
  }
}
/** "name https://…", "https://… name" or just the address → the link, or null when there is no address in it. */
export function parseLinkText(text: string): Link | null {
  const words = text.trim().split(/\s+/);
  const at = words.findIndex((w) => isUrl(w));
  if (at < 0) return null;
  const url = withScheme(words[at]);
  const title = words.filter((_, i) => i !== at).join(' ').replace(/[\[\]]/g, '').trim();
  return { title: title || siteName(url), url };
}
/** The links in the note's text: every "- [name](address)" line. */
export function linksIn(body: string): Link[] {
  const out: Link[] = [];
  for (const m of String(body || '').matchAll(/^\s*[-*]\s*\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/gm)) out.push({ title: m[1].trim(), url: m[2] });
  return out;
}
/** "note: buy milk" / "note buy milk" → "buy milk"; anything else → ''. */
export const noteIn = (text: string) => (/^note\b\s*:?\s+(\S[\s\S]*)$/i.exec(text.trim())?.[1] || '').trim();

/** The saved links, kept for the bar (read when the pack starts and whenever Home's notes change). */
export const useLinks = create<{ links: Link[] }>(() => ({ links: [] }));

async function noteBody(title: string): Promise<{ id: string; body: string } | null> {
  const meta = (await vault.notes(HOME)).find((n) => n.title.toLowerCase() === title.toLowerCase());
  if (!meta) return null;
  return { id: meta.id, body: (await vault.note({ ...HOME, note: meta.id })).body };
}
/** Add one line to a Home note, making the note the first time. */
async function addLine(title: string, line: string) {
  const have = await noteBody(title);
  if (have) await vault.writeNote({ ...HOME, note: have.id, body: `${have.body.replace(/\s+$/, '')}\n${line}`, by: 'you' });
  else await vault.writeNote({ ...HOME, title, body: line, by: 'you' });
}
export async function loadLinks(): Promise<void> {
  try {
    useLinks.setState({ links: linksIn((await noteBody(LINKS))?.body || '') });
  } catch {}
}
export async function saveLink(l: Link): Promise<void> {
  await addLine(LINKS, `- [${l.title}](${l.url})`);
  await loadLinks();
}
export const saveNote = (text: string) => addLine(NOTES, `- ${text.replace(/\s*\n+\s*/g, ' ')}`);

/** Keep the links current while the pack is on. Returns the way to stop. */
export function watchLinks(): () => void {
  void loadLinks();
  const off = window.api.onVault?.((ev) => ev.type === 'changed' && ev.project === '' && ev.what === 'notes' && void loadLinks());
  return typeof off === 'function' ? off : () => {};
}
