// The phone's stand-in for Kea on the PC's window.api, for the screens the phone shares with the PC (practice exams,
// flashcards, Learn, Match, spaced review, the study hub, the textbook reader): the same calls, answered here from the
// PC's copy and the phone's own progress (study.ts). Teach and marking typed answers go through the Kea account's AI
// (teachPhone.ts); writing new questions and anything on the class site is asked of the PC.
import { Capacitor } from '@capacitor/core';
import { Kea, KeaData } from './kea';
import { askPC, dropRequestFor, expirePlaceholders, placeholder, study } from './study';
import { createPhoneTeach, findFigure } from './teachPhone';
import { hubInfo } from './hub';
import wiki from '../../electron/wikiCore.cjs';

// The Encyclopedia reads Wikipedia straight from the phone (its web view's fetch; only Accept is sent, so no preflight).
wiki.useFetch((url: string, opts: RequestInit = {}) => fetch(url, { signal: opts.signal, headers: { Accept: 'application/json' } }));

let data: KeaData | null = null;
let libraryRoot = '';
const listeners = new Set<() => void>();
const settingsListeners = new Set<(all: Record<string, any>) => void>();

/** The current copy from the PC, and where the library (textbooks, pictures) was unpacked on the phone. */
export function setDesktopData(d: KeaData | null, root?: string) {
  data = d;
  if (root !== undefined) libraryRoot = root;
}
/** Screens showing study sets reload. */
export function studyChanged() {
  listeners.forEach((f) => f());
}
/** A library file ("Textbooks/BIO1112/x.pdf", "study/images/…") as a URL the phone's web view can load, or null. */
export function libraryUrl(rel: string) {
  if (!libraryRoot || !rel) return null;
  return Capacitor.convertFileSrc(`${libraryRoot}/${rel.replace(/^\/+/, '')}`);
}

const SETTINGS = 'kea.settings';
const readSettings = (): Record<string, any> => {
  try {
    return JSON.parse(localStorage.getItem(SETTINGS) || '{}');
  } catch {
    return {};
  }
};

// Teach and marking, through the Kea account (the token stays in native code: Kea.hubRequest adds it).
const phoneTeach = createPhoneTeach({
  request: (o) => Kea.hubRequest(o),
  study,
  signedIn: async () => (await hubInfo()).signedIn,
  setting: <T,>(key: string, fallback: T): T => (readSettings()[key] ?? fallback) as T
});

const notHere = async () => {
  throw new Error('That’s only on Kea on your PC.');
};

const api: any = {
  settings: {
    get: async () => readSettings(),
    set: async (patch: Record<string, any>) => {
      const all = { ...readSettings(), ...patch };
      for (const [k, v] of Object.entries(all)) if (v === null) delete all[k];
      try {
        localStorage.setItem(SETTINGS, JSON.stringify(all));
      } catch {}
      settingsListeners.forEach((f) => f(all));
      return all;
    },
    onChange: (cb: (all: Record<string, any>) => void) => (settingsListeners.add(cb), () => settingsListeners.delete(cb))
  },
  setZoom: () => {},
  // Pictures for lessons, from Wikimedia Commons.
  figures: { find: (search: string) => findFigure(search) },
  // The textbook PDFs, read from the library the phone unpacked.
  readFile: async (p: string) => {
    // (A file opened with Kea from another app is a full path on the phone.)
    const url = p.startsWith('/') ? Capacitor.convertFileSrc(p) : libraryUrl(p);
    if (!url) throw new Error('This chapter isn’t on the phone yet. It arrives with the next library from your PC.');
    const r = await fetch(url);
    if (!r.ok) throw new Error('This chapter isn’t on the phone yet. It arrives with the next library from your PC.');
    const name = p.split('/').pop() || p;
    return { path: p, name, ext: name.split('.').pop() || '', data: new Uint8Array(await r.arrayBuffer()) };
  },
  // The Encyclopedia: Wikipedia and Wiktionary online. (The offline dictionary is on the PC only.)
  lookup: {
    search: (q: string, lang: string) => wiki.search(q, lang),
    find: (q: string, lang: string, limit: number) => wiki.find(q, lang, limit),
    article: (title: string, lang: string) => wiki.article(title, lang),
    titles: (list: string[], lang: string) => wiki.titles(list, lang),
    complete: (prefix: string, lang: string) => wiki.complete(prefix, lang),
    about: (list: string[], lang: string) => wiki.about(list, lang),
    meanings: (title: string, lang: string) => wiki.meanings(title, lang),
    define: async () => null,
    wiktionary: (word: string) => wiki.wiktionary(word)
  },
  // No local model on the phone: written answers are marked by Kea's matching, or by the student.
  ai: {
    state: async () => ({ models: [], settings: { tier: '' } }),
    generate: notHere,
    stop: () => {},
    onEvent: () => () => {}
  },
  scholar: {
    courses: async () => data?.courses || [],
    courseImages: async () => 0,
    course: async (id: string) => data?.details.find((c) => c.id === id || c.code === id) || null,
    openLink: async (url: string) => (Kea.open({ url }), true),
    // Claude writes on the PC: from here, asking always works (the PC does it when it's on).
    check: async () => ({ claude: true, account: { loggedIn: true }, engineReady: true }),
    runStatus: async () => ({ running: null, queued: [] }),
    devices: async () => null,
    onRun: () => () => {},
    onChanged: (cb: () => void) => (listeners.add(cb), () => listeners.delete(cb)),
    // (Sets asked of the PC that waited out their request show as failed, with Delete.)
    studyList: async () => (expirePlaceholders(), study.list()),
    studyGet: async (id: string) => study.get(id),
    studySaved: async (req: any) => study.saved(req),
    studyPool: async ({ courseId, chapters }: { courseId: string; chapters: string[] }) => study.pool(courseId, chapters),
    studyImage: async (rel: string) => libraryUrl(`study/${rel}`),
    studyDelete: async (id: string) => (dropRequestFor(id), study.remove(id)),
    studyAttempt: async (id: string, a: any) => study.saveAttempt(id, a),
    studyKnown: async (id: string, known: string[]) => study.setKnown(id, known),
    studySaveMine: async (set: any) => study.saveMine(set),
    studyStar: async (k: string, on: boolean) => study.star(k, on),
    studyLearn: async (id: string, levels: any) => study.learnSet(id, levels),
    studyMatch: async (id: string, ms: number) => study.matchBest(id, ms),
    studyReview: async (opts: any) => study.reviewQueue(opts || {}),
    studyReviewMark: async (k: string, grade: string, ctx: any) => study.reviewMark(k, grade, ctx || {}),
    // From saved questions: made here, at once. New questions: the PC writes them (it has the class files), and the set
    // shows as waiting for it (with Delete) until the PC's copy brings it, or as failed once the request runs out.
    studyMake: async (req: any) => {
      if (req.mode === 'saved') {
        const { id } = await study.request(req);
        studyChanged();
        return id;
      }
      const id = req.id || `${req.kind}-${Date.now().toString(36)}`;
      askPC('practice', { req: { ...req, id } });
      const c = data?.courses.find((x) => x.id === req.courseId);
      placeholder({ id, kind: req.kind, title: `${req.kind === 'exam' ? 'Practice exam' : 'Flashcards'}: ${(req.chapters || []).join(', ') || 'being written'}`, courseId: req.courseId, courseCode: c?.code || '', chapters: req.chapters || [], itemId: req.itemId || null, itemTitle: null, count: req.count || 25, reused: 0, createdAt: new Date().toISOString(), status: 'making', source: 'claude' });
      studyChanged();
      return id;
    },
    studyStepsFor: async (k: string) => {
      const w = study.whereIs(k);
      if (!w?.courseCode || !w.chapter) throw new Error('Kea couldn’t find which chapter this question is from.');
      askPC('steps', { arg: `${w.courseCode} ${w.chapter}` });
      return { queued: true, ...w };
    },
    studyBanks: async () => (askPC('banks'), true),
    // Teach: one call to Kea's AI through the Kea account per lesson or follow-up, saved with the question like the PC's
    // (teach.json, which reaches the PC in phone.json). teachRoute says whether it's available (signed in).
    teach: (id: string, req: any) => phoneTeach.teach(id, req),
    teachStop: async (id: string) => phoneTeach.stopTeach(id),
    teachRoute: () => phoneTeach.route(),
    // A typed answer marked by Kea's AI (failing that, the student marks it).
    markShort: (id: string, req: any) => phoneTeach.mark(id, req),
    lessons: async (k: string) => study.lessons(k),
    // Each assignment's guide, written on the PC and sent in its copy.
    guides: async () => study.guidesAll(),
    // Rescan: the PC does it (it has Claude and the class site); the new guide comes with its next copy.
    guideRescan: async (id: string, code: string) => (askPC('guides', { arg: `${code} ${id} force` }), { queued: true }),
    onTeach: () => () => {},
    textbookOf: async () => null,
    // Study notebooks, from the PC's copy: shown, not changed, on the phone (the panel sees `readOnly`).
    notebookList: async () => ({
      dir: '',
      readOnly: true,
      list: notebookCopies().map((n) => ({ name: n.name, file: '', modified: n.modified, size: n.text?.length || 0 }))
    }),
    notebookRead: async (name: string) => {
      const n = notebookCopies().find((x) => x.name === name);
      if (!n) return '';
      return n.text ?? 'This notebook is too big for the phone. Read it in Kea on your PC.';
    },
    notebookWrite: notebooksReadOnly,
    notebookCreate: notebooksReadOnly,
    notebookRename: notebooksReadOnly
  }
};

/** The notebooks in the PC's copy (only well-formed entries). */
function notebookCopies() {
  const list = Array.isArray(data?.notebooks) ? data!.notebooks : [];
  return list.filter((n) => n && typeof n.name === 'string' && (typeof n.text === 'string' || n.text === null));
}
async function notebooksReadOnly(): Promise<never> {
  throw new Error('Notebooks can only be read on the phone. Write in them in Kea on your PC.');
}

/** Install it before any shared screen loads (they read window.api when they're imported). */
export function installDesktopApi() {
  (window as any).api = api;
}
