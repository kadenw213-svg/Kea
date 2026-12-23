// Context cards and the scout in the sidebar (plan: plans/kea/study-teach-context-perf-plan.md §9, phase 1). The
// cards, the directory, the scout's loop and the context pack are in contextCardsCore.ts; this connects them to the
// open file, its context folder, the card files (electron/core/vault/contextCards.cjs) and Kea's AI.
//
// All of it is off unless Settings → AI → Advanced → "Gather what's relevant with a quick model first" is on: then the
// main model gets open_card and save_card, and before each message about material longer than the threshold a quick
// model gathers what the request needs (the API key and Kea's AI routes; on the person's own plan the main model gets
// the directory and the card tools, without a scout run).
//
// What goes where (the owner's note, 2026-12-03: "cards" are internal, but what the AI remembers stays visible):
// - Map cards (the document's parts, the folder's files) are built here without AI and never shown anywhere.
// - save_card keeps working knowledge about the material itself: what each part covers, where things are, key terms,
//   numbers and claims and where they're stated. It's internal too, but it only describes the material, which the
//   person can always see.
// - Anything about the person (preferences, people, rules, decisions agreed with them, how they like things done)
//   keeps going to the places the person can see and delete: "Notes on this file" (update_file_notes, docNotes.ts) and
//   the folder's memory (remember / forget, projectMemory.ts, the context folder window). Hidden memory about a person
//   that's wrong can't be found or fixed, and would quietly steer answers; save_card's description says so.
import { api, type CardScope } from './api';
import { setting } from '../core/settings';
import { uid } from './util';
import { editorRegistry, useTabs, type AssistantTool } from '../store';
import { chatOf, patchChat, setActivity } from '../components/assistant/assistantStore';
import { fileKey } from './assignmentContext';
import { projectOfTab, projectFiles, readProjectText, type Project } from './projects';
import * as C from './contextCardsCore';

/** The whole feature (cards, tools, directory, scout) is on only when the setting is on. */
export const cardsOn = () => setting('assistant.scout') === true;

const sepOf = (p: string) => (p.includes('\\') ? '\\' : '/');
const join = (dir: string, rel: string) => `${dir.replace(/[\\/]+$/, '')}${sepOf(dir)}${rel.split('/').join(sepOf(dir))}`;
const today = () => new Date().toISOString().slice(0, 10);

// ---------- Knowledge cards ----------

/** Where save_card keeps this tab's cards: its context folder, else the file itself (an unsaved file: only in memory). */
function knowledgeScope(tabId: string): CardScope | null {
  const p = projectOfTab(tabId);
  if (p) return { dir: p.dir };
  const k = fileKey(tabId);
  return k.startsWith('tab:') ? null : { file: k };
}
const unsaved = new Map<string, C.Card[]>();

async function knowledgeCards(tabId: string): Promise<C.Card[]> {
  const scope = knowledgeScope(tabId);
  if (!scope || !api.contextCards) return unsaved.get(fileKey(tabId)) || [];
  const list = await api.contextCards.list(scope).catch(() => []);
  return list.map((x) => C.parseCard(x.id, x.text, 'knowledge'));
}

// ---------- The folder map ----------

const FOLDER_MEMO_MS = 20_000; // (a burst of messages lists the folder once)
const folderMemo = new Map<string, { at: number; files: C.FolderFile[] }>();
const TEXT_READ_MAX = 2_000_000; // bytes: a bigger text file isn't opened for its first lines

/** The folder's files as map entries, brought up to date by size, date and content hash (no AI; cached in app data). */
async function folderFiles(p: Project): Promise<C.FolderFile[]> {
  const memo = folderMemo.get(p.dir);
  if (memo && Date.now() - memo.at < FOLDER_MEMO_MS) return memo.files;
  const listed = (await projectFiles(p).catch(() => [])).filter((f) => f.used).map((f) => ({ rel: f.rel, size: f.size, mtime: f.mtime }));
  const scope = { dir: p.dir };
  const cache = await api.contextCards?.loadMap(scope).catch(() => null);
  const cached: C.FolderFile[] = cache?.v === 1 && Array.isArray(cache.files) ? cache.files : [];
  const { files, changed } = await C.refreshFolder(listed, cached, async (rel) => {
    if (/^(Google|Linked): /.test(rel)) return null;
    const f = listed.find((x) => x.rel === rel);
    if (!f || f.size > TEXT_READ_MAX) return null;
    const e = await api.readFile(join(p.dir, rel));
    return new TextDecoder().decode(e.data);
  });
  if (changed) await api.contextCards?.saveMap(scope, { v: 1, files }).catch(() => false);
  folderMemo.set(p.dir, { at: Date.now(), files });
  return files;
}

// ---------- Everything in reach ----------

export interface World extends C.ScoutWorld {
  files: C.FolderFile[];
  project: Project | null;
  /** The material in reach, in characters (the open document plus the folder's files). */
  size: number;
}

/** The cards, the open document's parts and the folder's files for this tab, as they are now. */
export async function worldOf(tabId: string): Promise<World> {
  const hooks = editorRegistry.get(tabId)?.ai;
  let parts: C.Part[] = [];
  let docChars = 0;
  if (hooks && !hooks.workspace) {
    const d = await hooks.getDocument().catch(() => null);
    if (d) {
      parts = C.docParts(d.sections);
      docChars = d.full.length;
    }
  }
  const project = projectOfTab(tabId);
  const tab = useTabs.getState().tabs.find((t) => t.id === tabId);
  // (The open file is left out of the folder's list: its parts are already there, card by card.)
  const open = tab?.path && project ? tab.path.slice(project.dir.length).replace(/^[\\/]+/, '').replace(/\\/g, '/') : '';
  const files = project ? (await folderFiles(project)).filter((f) => f.rel !== open) : [];
  const knowledge = C.markStale(await knowledgeCards(tabId), parts, fileKey(tabId));
  const cards = [...knowledge, ...C.partCards(parts), ...C.fileCards(files)];
  return { cards, parts, files, project, size: C.materialSize(docChars, files) };
}

/** What a ref the scout picked holds: a part's text, a saved card's body, or a folder file read now. */
function resolver(world: World): C.Resolve {
  return async (ref) => {
    const m = /^p(\d+)$/.exec(ref);
    if (m) {
      const n = Number(m[1]);
      const p = world.parts[n - 1];
      return p ? { title: `Part ${n}: ${p.title}`, text: p.text, more: `read_document({parts: [${n}]})` } : null;
    }
    const c = world.cards.find((x) => x.id === ref);
    if (!c) return null;
    if (c.kind === 'file' && world.project) {
      const text = await readProjectText(join(world.project.dir, c.title)).catch(() => '');
      return { title: c.title, text: text || c.body || c.summary, more: `read_project_file({file: "${c.title}"})` };
    }
    return { title: c.title, text: `${c.summary}\n${c.body}`.trim(), more: `open_card(["${c.id}"])` };
  };
}

// ---------- The main model's tools ----------

/** open_card and save_card (none unless the setting is on). */
export function contextCardTools(tabId: string): AssistantTool[] {
  if (!cardsOn() || !editorRegistry.get(tabId)?.ai) return [];
  return [
    {
      ...C.OPEN_CARD,
      async run({ ids }) {
        return C.openCards((await worldOf(tabId)).cards, ids);
      }
    },
    {
      ...C.SAVE_CARD,
      async run(input) {
        const world = await worldOf(tabId);
        const existing = world.cards.filter((c) => c.kind === 'knowledge');
        const card = C.knowledgeCard(input || {}, world.parts, existing, today(), fileKey(tabId));
        const all = [...existing.filter((c) => c.id !== card.id), card];
        const scope = knowledgeScope(tabId);
        if (scope && api.contextCards) await api.contextCards.save(scope, { id: card.id, text: C.cardText(card), index: C.indexMd(all) });
        else unsaved.set(fileKey(tabId), all);
        return `Saved as ${card.id}. It’s in the directory from now on.`;
      }
    }
  ];
}

// ---------- Before each message ----------

/** A fingerprint of the directory's shape (ids and titles), so it's sent again only when cards come or go. */
const shapeSig = (cards: C.Card[]) => C.hashOf(cards.map((c) => `${c.id}\u0001${c.title}${c.stale ? '!' : ''}`).join('\u0002'));

export interface MessageOpts {
  /** The person's request (and the passage they highlighted, when there is one). */
  request: string;
  /** On the person's own plan: the directory and card tools, but no scout run (phase 1). */
  plan: boolean;
  /** Which route the scout's call goes by: Kea's AI or the person's API key. */
  via: 'kea' | 'api';
  /** This request's research labels: the scout's call shares its conversation id. */
  conv?: string;
  stopped: () => boolean;
}

/**
 * What to add to the message before the main model's first step: nothing when the setting is off (as before). Below
 * the threshold, nothing new either, except a short list of saved cards (once per conversation) so they aren't lost.
 * Above it, the directory (once per conversation, and again when cards come or go) and, off the plan, the scout's
 * context pack.
 */
export async function cardsForMessage(tabId: string, o: MessageOpts): Promise<any[]> {
  if (!cardsOn() || !editorRegistry.get(tabId)?.ai) return [];
  const world = await worldOf(tabId);
  const over = C.shouldScout({ on: true, size: world.size, over: Number(setting('assistant.scoutOver')) || C.SCOUT_OVER });
  if (!over) {
    const saved = world.cards.filter((c) => c.kind === 'knowledge');
    const sig = `k:${shapeSig(saved)}`;
    if (!saved.length || chatOf(tabId).cardsSent === sig) return [];
    patchChat(tabId, { cardsSent: sig });
    return [{ type: 'text', text: `[Notes you saved earlier about this material: open_card(ids) opens one, save_card keeps more.]\n${C.directory(saved)}` }];
  }
  const dir = C.directory(world.cards);
  const sig = `d:${shapeSig(world.cards)}`;
  const fresh = chatOf(tabId).cardsSent !== sig;
  const shownDir = fresh ? dir : '(The same as earlier in this conversation: open_card(["index"]) shows it again.)';
  if (o.plan) {
    if (!fresh) return [];
    patchChat(tabId, { cardsSent: sig });
    return [{ type: 'text', text: C.contextMessage({ directory: dir, scouted: false }) }];
  }
  setActivity(tabId, 'Finding what’s relevant…');
  const model = String(setting('assistant.scoutModel') || C.SCOUT_MODEL);
  const send: C.ScoutSend = async ({ system, messages, tools }) => {
    const reqId = uid();
    // (Stop works on it like on any other step: the panel stops the request in reqId.)
    patchChat(tabId, { reqId, via: 'api' });
    return api.assistant.send(reqId, { via: o.via, kind: 'panel', tags: { feature: 'scout', reason: 'scout - gathering context', conv: o.conv }, model, effort: 'low', system, messages, tools });
  };
  const r = await C.runScout({ request: o.request, world, directory: dir, send, stopped: o.stopped });
  setActivity(tabId, undefined);
  if (r.calls) api.usage?.add({ feature: 'assistant.scout', byModel: { [model]: r.usage }, calls: r.calls }).catch(() => {});
  if (o.stopped()) return [];
  const pack = r.answer ? await C.assemblePack(r.answer, resolver(world), Number(setting('assistant.scoutPack')) || C.PACK_MAX) : null;
  patchChat(tabId, { cardsSent: sig });
  return [{ type: 'text', text: C.contextMessage({ pack: pack?.text || null, directory: shownDir, scouted: true, failed: !pack?.text }) }];
}
