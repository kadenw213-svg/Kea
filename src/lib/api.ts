import type { AuditApi } from './auditTypes';
/** The Claude plan's usage windows (from Claude Code): used is 0–1, resetsAt a timestamp in ms. */
export interface PlanUsage {
  fiveHour: { used: number; resetsAt: number | null; status: string } | null;
  week: { used: number; resetsAt: number | null; status: string } | null;
  status: string;
  at: number;
}
export type TeamAccess = 'view' | 'edit' | 'manage';
export interface TeamFolder { id: string; orgId: string; name: string; access: TeamAccess; claude: boolean; size: number; fileCount: number; updatedAt: number; here?: TeamFolderHere | null }
export interface TeamFolderGroup { org: { id: string; name: string; src: string }; folders: TeamFolder[]; canCreate: boolean; quota: { limit: number; used: number } | null; error?: string }
export interface TeamFolderHere { src: string; orgId: string; folderId: string; orgName: string; name: string; access: TeamAccess; claude: boolean; root: string; files: number; lastSync: number; lastError: string | null; gone: boolean }
export interface TeamFolderGrant { kind: 'account' | 'role' | 'org'; id?: string | null; access: TeamAccess }
export interface FileEntry {
  path: string;
  name: string;
  data: Uint8Array;
  size?: number;
}
export interface RecentEntry {
  path: string;
  name: string;
  openedAt: number;
}
export interface FileFilter {
  name: string;
  extensions: string[];
}

export interface DirEntry {
  path: string;
  name: string;
  dir: boolean;
  size: number;
  mtime: number;
  /** Cloud file that isn't downloaded to this PC yet. */
  online?: boolean;
}
export interface UsageTotals {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  calls: number;
  cost: number;
}
export interface UsageSummary {
  days: number;
  total: UsageTotals;
  byFeature: Record<string, UsageTotals>;
  byModel: Record<string, UsageTotals>;
}
export type ShareResult<T> = { ok: true; value: T } | { ok: false; error: string; status: number | null };
export interface SharePerson {
  id: string;
  name: string;
  email: string;
  access: 'view' | 'edit' | 'manage';
}
export interface KnownFolder {
  id: string;
  label: string;
  path: string;
}
export type DriveId = 'onedrive' | 'gdrive' | 'dropbox' | 'icloud';
export interface DriveInfo {
  id: DriveId;
  label: string;
  installed: boolean;
  accounts: { label: string; path: string }[];
}
export interface DriveProgress {
  id: DriveId;
  status: 'downloading' | 'verifying' | 'installing' | 'error';
  received?: number;
  total?: number;
  error?: string;
}
export type FilePreview =
  | {
      type: 'image';
      src: string;
      w: number;
      h: number;
      /** A PDF page's dark version (darkPage.ts: inverted, but a black box saved into the page stays black). */
      dark?: string;
    }
  | { type: 'doc'; html: string }
  | { type: 'text'; text: string }
  | { type: 'grid'; rows: string[][] }
  | { type: 'slide'; slide: any; w: number; h: number; font: string }
  | { type: 'none' };
export interface FileMeta {
  description?: string;
}
export interface HomeSettings {
  view?: 'grid' | 'list';
  sort?: 'recent' | 'modified' | 'name';
  tone?: 'dark' | 'light';
  folders?: string[];
  source?: string;
}

export interface VersionInfo {
  id: string;
  ts: number;
  size: number;
  label?: string;
}
export interface RecoveryEntry {
  tabId: string;
  name: string;
  path: string | null;
  kind: string;
  ext: string;
  savedAt: number;
}

export interface KeaApi {
  setZoom(factor: number): void;
  /** The window's caption buttons (Windows): the theme's background and text colours. */
  setTitleOverlay?(color: string, symbolColor: string): void;
  /** Approximate Claude usage on this PC (electron/usageTally.cjs). */
  usage: {
    summary(days: number): Promise<UsageSummary>;
    /** `call`: the run's labels for the per-call report on the person's own plan (Kea 0.126). */
    add(a: { feature: string; ev?: any; byModel?: Record<string, { input: number; output: number; cacheRead: number; cacheWrite: number }>; model?: string; tools?: string[]; calls?: number; call?: { feature?: string; reason?: string; conv?: string; kind?: string; shape?: Record<string, any> } }): Promise<boolean>;
    forget(): Promise<{ ok: boolean; deleted?: number; error?: string }>;
  };
  settings: {
    get(): Promise<Record<string, any>>;
    set(patch: Record<string, any>): Promise<Record<string, any>>;
    onChange(cb: (all: Record<string, any>) => void): () => void;
  };
  history: {
    list(path: string): Promise<VersionInfo[]>;
    read(path: string, id: string): Promise<Uint8Array>;
    snapshot(path: string, label?: string): Promise<VersionInfo | null>;
    label(path: string, id: string, label: string): Promise<VersionInfo[]>;
    remove(path: string, id: string): Promise<VersionInfo[]>;
    usage(): Promise<number>;
    clear(): Promise<boolean>;
    openFolder(): Promise<string>;
  };
  present: {
    screens(): Promise<number>;
    open(html: string, start: number): Promise<boolean>;
    goto(i: number, type: string, duration: number, dir: number): Promise<boolean>;
    close(): Promise<boolean>;
    onClosed(cb: () => void): () => void;
  };
  scholar: {
    status(): Promise<{ hasData: boolean; paths: { dir: string; workspace: string; db: string; textbooks: string } }>;
    courses(): Promise<ScholarCourse[]>;
    courseImages(): Promise<number>;
    items(q: { from: string; to: string; courseId?: string }): Promise<ScholarItem[]>;
    course(id: string): Promise<ScholarCourseDetail | null>;
    setDone(id: string, done: boolean): Promise<boolean>;
    /** The connected class sites, each with its status. */
    sites(): Promise<ScholarSite[]>;
    /** Another class site (another school): its own folder, set up with `site` passed to the calls below. */
    addSite(name?: string): Promise<{ id: string; sites: ScholarSite[] }>;
    renameSite(id: string, name: string): Promise<ScholarSite[]>;
    // (`site`: which class site; the first one when left out.)
    importExisting(folder: string, site?: string): Promise<unknown>;
    /** Make your own class: a whole class built by the person's own AI (electron/scholar/ownClass.cjs). */
    ownClass: {
      ready(): Promise<OwnClassReady>;
      list(): Promise<OwnClassBuild[]>;
      start(req: OwnClassRequest): Promise<OwnClassBuild>;
      continue(id: string): Promise<boolean>;
      remove(id: string): Promise<boolean>;
      /** Build the class as its map shows it. */
      approve(id: string): Promise<boolean>;
      /** Draw the class map again with these changes (in words). */
      redo(id: string, note: string): Promise<boolean>;
    };
    /** A made class on the same engine as a real class (electron/scholar/madeStudy.cjs, Kea 0.174). Older Kea: absent. */
    made?: {
      map(courseId: string): Promise<MadeMap | null>;
      learn(courseId: string, label: string, sub?: string | null): Promise<MadeLearn | null>;
      skipAhead(courseId: string, sub: string): Promise<{ ok: boolean }>;
      /** "What do you already know?": two questions on each concept not started yet (stages through onStage). */
      probe(id: string, courseId: string, label: string, sub: string): Promise<{ concepts: { id: string; name: string; questions: StudyQuestion[] }[]; error?: string; offline?: boolean }>;
      probeDone(courseId: string, label: string, sub: string, r: { results?: MadeAnswer[]; skipped?: boolean; sid?: string }): Promise<{ outcomes: MadeOutcome[] }>;
      /** Two misses on the same check of a lesson: the concept is Learning. */
      lessonDone(courseId: string, conceptId: string): Promise<{ ok: boolean }>;
      practice(id: string, courseId: string, label: string, sub: string): Promise<{ questions: StudyQuestion[]; error?: string; offline?: boolean }>;
      /** Explain it back: saved in the class's notebook under the subchapter. */
      explain(courseId: string, label: string, sub: string, r: { text?: string; skipped?: boolean }): Promise<{ ok: boolean; notebook?: string; error?: string }>;
      test(id: string, courseId: string, label: string): Promise<{ label?: string; title?: string; review?: boolean; size?: number; passMark?: number; questions: StudyQuestion[]; error?: string; offline?: boolean }>;
      testDone(courseId: string, label: string, r: { results: MadeAnswer[]; sid?: string }): Promise<MadeTestResult | null>;
      onStage(cb: (m: { id: string; done: number; total: number }) => void): () => void;
    };
    /** Studying a made class by mastery (electron/scholar/mastery.cjs). */
    mastery: {
      map(courseId: string): Promise<MasteryMap | null>;
      learn(courseId: string, label: string, sub?: string | null, review?: boolean): Promise<MasteryLearn | { locked: true } | null>;
      more(courseId: string, ids: string[]): Promise<Record<string, MasteryVariant[]>>;
      answer(courseId: string, item: string, k: string, outcome: 'right' | 'missed' | 'retry'): Promise<{ state: 'm' | 'f' | 'n'; mark?: MasteryMark; chapter: MasteryProgress; marks?: Marks4; progress: MasterySub[]; testReady: boolean; next?: MasteryNext } | null>;
      test(courseId: string, label: string): Promise<MasteryTest | { locked: true } | { short: number; writing: true } | null>;
      testDone(courseId: string, label: string, results: { item: string; k: string; right: boolean }[]): Promise<MasteryResult | null>;
      /** A cumulative review (every few chapters): its questions, or why it can't open yet. Older Kea: absent. */
      review?(courseId: string, id: string): Promise<MasteryReview | { locked: true; passed?: boolean } | { short: number; writing: true } | null>;
      reviewDone?(courseId: string, id: string, results: { item: string; k: string; right: boolean }[]): Promise<MasteryReviewResult | null>;
      /** Whether new questions can be written on this PC, and if not why. Older Kea: absent. */
      write?(courseId: string): Promise<MasteryWrite>;
      /** Ask the PC that made the class (when it's the primary) to write these chapters' questions. Older Kea: absent. */
      ask?(courseId: string, labels: string[]): Promise<MasteryWrite & { asked: boolean }>;
    };
    school(site?: string): Promise<SchoolInfo>;
    setSchoolHome(home: string, platform?: SchoolPlatform, site?: string): Promise<SchoolInfo>;
    signIn(remember: boolean, site?: string): Promise<SchoolInfo & { signedIn: boolean }>;
    forgetLogin(site?: string): Promise<SchoolInfo>;
    /** Forget the addresses class scans learned (every class site). */
    forgetAddresses?(): Promise<boolean>;
    siteStatus(site?: string): Promise<{ setUp: boolean; signedIn: boolean; home?: string }>;
    check(site?: string): Promise<ScholarSetup>;
    installUv(): Promise<{ code: number; out: string }>;
    installClaude(): Promise<{ code: number; out: string }>;
    signInClaude(): Promise<ClaudeAccount>;
    setupEngine(site?: string): Promise<boolean>;
    /** On a device that isn't the primary, the primary is asked instead: `relayed` names it. Without `site`, a check of everything runs on every class site. */
    run(task: 'daily' | 'import' | 'sync' | 'probe' | 'curriculum' | 'steps', arg?: string, site?: string): Promise<boolean | { relayed: string; online: boolean }>;
    /** Your devices: the drive they sync through, which one is the primary, and what it's running. */
    devices(): Promise<DevicesStatus>;
    /** Classes other devices share, found in every drive on this one, and what's missing when there are none. */
    devicesFind(): Promise<{ found: DeviceShare[]; notes: string[]; me: string }>;
    /** Use one of those here (this device follows the primary). */
    devicesJoin(choice: DeviceShare): Promise<{ ok: boolean; primary?: boolean; from?: string; waiting?: string }>;
    /** Classes withdrawn from (the log), and the ones Kea suspects and asks about. */
    withdrawn(): Promise<WithdrawnState>;
    /** The student withdrew from a class (on), or undoes it / says they're still in it (off). */
    setWithdrawn(courseId: string, on: boolean, code?: string): Promise<WithdrawnState>;
    /** Delete a class from Kea for good (archived by the engine; its study sets go too). */
    deleteClass(courseId: string): Promise<boolean>;
    /** Move a class to Past classes (archived), or back. */
    setArchived(courseId: string, on: boolean): Promise<boolean>;
    /** "No, I'm still in it" for a suspicion. */
    withdrawDismiss(courseId: string): Promise<WithdrawnState>;
    /** Make a device (by id) the one that scans. */
    makePrimary(id: string): Promise<DevicesStatus>;
    /** Sync through this drive: 'auto', 'onedrive', 'google', another drive's id, 'custom' or 'off'. */
    setDrive(choice: string): Promise<DevicesStatus>;
    /** Practice exams and flashcard decks, newest first. */
    studyList(): Promise<StudySet[]>;
    /** One set with its questions or cards. */
    studyGet(id: string): Promise<StudySetFull | null>;
    /** One item's history: created, each change (old → new), replaced or cancelled, with the scan and the reason. */
    itemHistory(id: string): Promise<{ id: string; title: string; sources: { title: string; source_type: string; url: string | null; retrieved_at: string }[]; events: HistoryEvent[] }>;
    curriculum(code: string, fresh?: boolean): Promise<ScholarCurriculum | null>;
    /** What changed on the calendar since a date (default a week ago). */
    changes(opts: { since?: string; course?: string }): Promise<{ since: string; events: (HistoryEvent & { title: string | null; course: string | null })[] }>;
    mailList(): Promise<MailList>;
    mailSync(): Promise<{ inbox: number; sent: number; unreadable?: boolean } | null>;
    /** A message to open in Messages (from its notification); `reply`: with the reply box open. */
    onOpenMail(cb: (id: string, reply: boolean) => void): () => void;
    /** A message in full, read from the class site (cached after the first time). */
    mailRead(id: string, refresh?: boolean): Promise<{ text: string; quoted?: string; at: string | null; noLink?: boolean }>;
    mailDraft(key: string, draft: MailDraft | null): Promise<boolean>;
    /** Send through the class site. sent: confirmed by the class site; otherwise the page was opened to finish there. */
    mailSend(msg: MailDraft & { draftKey?: string }): Promise<{ sent: boolean; shown?: boolean; why?: string }>;
    /** Create or replace a set the student made or imported. Returns its id. */
    studySaveMine(set: { id?: string; title: string; courseId: string; cards: { front: string; back: string; chapter?: string | null }[] }): Promise<string>;
    studyStar(k: string, on: boolean): Promise<boolean>;
    /** Save Learn progress for a set ({ [k]: 0 | 1 | 2 }); null resets it. */
    studyLearn(id: string, levels: Record<string, number> | null): Promise<boolean>;
    /** Record a Match time; returns the best. */
    studyMatch(id: string, ms: number): Promise<number | null>;
    studyReview(opts?: { courseId?: string; chapters?: string[]; sections?: string[]; limit?: number; newPerDay?: number }): Promise<ReviewQueue>;
    studyReviewMark(k: string, grade: 'again' | 'good' | 'easy', ctx: { courseId: string; chapter: string | null }): Promise<{ box: number; due: string }>;
    /** Ask Claude for a new set (for a test or assignment, or for chapters). Resolves with its id once queued. */
    /** mode: 'mix' reuses up to 60% saved questions and has Claude write the rest; 'saved' uses saved ones only (ready at once); 'new' writes them all. */
    studyMake(req: { id?: string; kind: StudyKind; courseId: string; chapters?: string[]; itemId?: string | null; count?: number; mode?: 'mix' | 'saved' | 'new'; /** Exactly these saved questions (keys). */ pick?: string[]; /** An identification set: pictures. */ pictures?: boolean }): Promise<string>;
    /** How many saved questions (or cards) a set on these chapters, or for this test, could reuse. */
    studySaved(req: { kind: StudyKind; courseId: string; chapters?: string[]; itemId?: string | null }): Promise<{ count: number }>;
    studyPool(req: { courseId: string; chapters: string[] }): Promise<PoolItem[]>;
    /** The questions Kea made for one test (its practice exams), by key. */
    testPool(req: { courseId: string; itemId: string }): Promise<{ courseId: string | null; keys: string[]; sets: number }>;
    studyImage(rel: string): Promise<string | null>;
    studyStepsFor(k: string): Promise<{ queued: boolean; courseCode: string; chapter: string }>;
    /** Teach: a new lesson on an answered question, or a follow-up to one (`lessonId` + `ask`). The text streams to onTeach. On the phone: asked of the PC ({ queued }). */
    teach(id: string, req: TeachRequest): Promise<{ lesson?: Lesson; error?: string; stopped?: boolean; queued?: boolean; /** Kea's shared Claude wrote it because this PC's own couldn't. */ note?: string }>;
    teachStop(id: string): Promise<boolean>;
    /** Claude marks a typed answer against the model answer (PC only; none on the phone: the student marks it). */
    markShort?(id: string, req: { question: StudyQuestion; answer: string }): Promise<{ right?: boolean; why?: string; error?: string }>;
    /** Where a lesson is written now: this PC's own Claude, Kea's shared Claude (Kea account), or neither. (PC only.) */
    makeRoute?(): Promise<{ ok: boolean; way: 'kea' | 'key' | 'plan' | 'own'; why?: string; label?: string }>;
    teachRoute?(): Promise<{ via: 'kea' | 'key' | 'own' | 'shared' | 'ai' | 'none'; model?: string; error: string | null; label?: string }>;
    /**
     * One chapter's concept map (Kea 0.171), or null when it isn't written yet. `build`: write it now when it is missing
     * or out of date (online only; `skipped` says why not: offline, nothing to map, off, error). (PC only.)
     */
    conceptMap?(code: string, chapter: string, build?: boolean): Promise<{ map: ConceptMap | null; skipped: string | null; error: string | null }>;
    /** The chapters of a class that have a concept map. (PC only.) */
    conceptMaps?(code: string): Promise<{ chapter: string; label: string; concepts: number; mustKnow: number; built: string | null; source: 'ai' | 'outline'; missing: number }[]>;
    /**
     * "Teach me this": the lesson for a concept of a chapter, opened from a concept or from a question (Kea finds its
     * concept). It opens with the messages the student already got and where they are; the rest is written live,
     * a message at a time (chunkAt; internet needed). Its stage comes through onLesson. `fallback`: not a concept Kea can teach this way. (PC only.)
     */
    lessonOpen?(id: string, target: Record<string, unknown>): Promise<import('../components/scholar/Tutor').TutorResult>;
    /** A note on one idea, kept in the class notebook under the idea's chapter and name (electron/scholar/notes.cjs). (PC only.) */
    noteGet?(target: import('./studyNotes').NoteTarget): Promise<import('./studyNotes').NoteInfo>;
    noteSave?(target: import('./studyNotes').NoteTarget, note: { text?: string; peek?: boolean; drawing?: { png: string; strokes: import('./studyNotes').InkStroke[]; size: [number, number] }; keepDrawing?: string }): Promise<{ ok: boolean; error?: string; notebook?: string; heading?: string; note?: import('./studyNotes').StudyNote | null }>;
    /** "Review your notes": the ideas of a class (in `chapters`, when given) that have a note. */
    noteReviewList?(code: string, chapters?: string[] | null): Promise<import('./studyNotes').NoteListItem[]>;
    /** One note reviewed: "Got it" or "Not quite" (counts on the idea's place on the bar). */
    noteReview?(target: import('./studyNotes').NoteTarget, r: { got: boolean }): Promise<{ ok: boolean }>;
    /** Which concepts of a chapter have a lesson the student has started. Nothing is written. (PC only.) */
    lessonSaved?(code: string, chapter: string): Promise<Record<string, boolean>>;
    /** A lesson being opened: its stage; `chunk`: a message while it is written; `ask`: the chat box's answer so far. */
    onLesson?(cb: (m: { id: string; stage?: string; chunk?: import('./teachChat').TeachEvent; ask?: { n: number; text: string } }) => void): () => void;
    /**
     * The lesson chat, taught live (Kea 0.179): the student is on message `n`. It is written now when it isn't saved
     * (its reading comes through onLesson as `chunk` while it is written); nothing is written ahead. `skipped`: it
     * couldn't be written to Kea's checks, twice, and the lesson goes on to the next point. (PC only.)
     */
    chunkAt?(id: string, target: import('./teachChat').TeachTarget, n: number): Promise<{ chunk?: import('./teachChat').TeachSection; held?: string[]; skipped?: boolean; error?: string; offline?: boolean }>;
    /** Where the student is in a lesson: message `n`'s tries and whether it is passed, or `{ finished: true }`. Kept so the lesson opens there next time. */
    chunkPlace?(target: import('./teachChat').TeachTarget, n: number, st: import('./teachChat').TeachPlaceSave): Promise<{ ok: boolean }>;
    /** "Start over": the lesson's place and the student's own questions are cleared. */
    chunkStartOver?(target: import('./teachChat').TeachTarget): Promise<{ ok: boolean }>;
    /** The chat box under a lesson, on section `n`; `current`: 0 while the section's question is still open, else null. The answer streams through onLesson as `ask`. */
    chunkAsk?(id: string, target: import('./teachChat').TeachTarget, n: number, question: string, current: 0 | null): Promise<{ answer?: string; withheld?: boolean; error?: string }>;
    /**
     * Practice questions written on demand (Kea 0.173): a real class studies the questions written for the must-know
     * ideas of its chapters, one concept at a time. `concept: false`: this class studies its saved sets (a class the
     * student made). (PC only.)
     */
    questionsMode?(courseId: string): Promise<{ concept: boolean }>;
    /** Opening Study on some chapters: the saved questions; with none yet, the first concepts' are written first (stages through onQuestions). */
    questionsOpen?(id: string, req: { courseId: string; chapters: string[]; topics?: string[] | null }): Promise<ConceptStudy>;
    /** The next concept's questions, written while the student works. */
    questionsNext?(req: { courseId: string; chapters: string[]; topics?: string[] | null }): Promise<{ questions: StudyQuestion[]; more: boolean; offline?: boolean }>;
    /** After a miss: one more question on the same must-know line (`k`: the question missed). */
    questionSpare?(req: { courseId: string; chapter: string; conceptId: string; k: string }): Promise<{ question?: StudyQuestion; none?: boolean }>;
    /** "Count it as right": the student's wording joins the question's accept list. */
    questionCountRight?(req: { courseId: string; conceptId: string; k: string; wording: string }): Promise<{ ok: boolean; accept?: string[] }>;
    /** The bar (Kea 0.173): each chapter's must-know ideas by state, for a class that studies by concept. */
    conceptStates?(req: { courseId: string; chapters?: string[] | null }): Promise<ConceptStates>;
    onQuestions?(cb: (m: { id: string; stage?: string; question?: StudyQuestion }) => void): () => void;
    /** The saved lessons on a question, oldest first. */
    lessons(k: string): Promise<Lesson[]>;
    onTeach(cb: (m: { id: string; text: string }) => void): () => void;
    /** Every assignment's step-by-step guide, by item id (written ahead of time by the guides run). */
    guides(): Promise<Record<string, Guide>>;
    /** The Claude tab's class tools (electron/scholar/lookups.cjs). */
    classSearch(q: string, course?: string): Promise<{ ref: string; kind: string; course: string; title: string; snippet: string }[]>;
    classRead(ref: string): Promise<string>;
    lookup(req: { question: string; course?: string; context?: string }): Promise<string>;
    lookupWait(id: string, ms?: number): Promise<{ done: boolean; ok?: boolean; text?: string; summary?: string; progress?: string }>;
    /** Graded work for the Claude tab's assignment picker, soonest due first. */
    assignments(): Promise<AssignmentChoice[]>;
    /** One assignment written out whole for Claude: guide, the class site's instructions and rubric, its files' text. */
    assignmentBrief(id: string): Promise<(AssignmentChoice & { text: string; courseName?: string; instructor?: string; format?: { style?: 'mla' | 'apa' | 'chicago'; font?: string; sizePt?: number; lineHeight?: number; margins?: number; text: string } | null }) | null>;
    /** Write one assignment's guide again now (after the student unlocks its instructions). */
    guideRescan(id: string, code: string): Promise<{ queued: boolean }>;
    /** Write question banks for chapters that have none (on the primary); false when Claude isn't connected. */
    studyBanks(): Promise<boolean>;
    studyDelete(id: string): Promise<boolean>;
    /**
     * Study notebooks (.md files) and the folder they're in, newest change first. `synced`: the folder goes to the other
     * computers and the phone (the default one). `readOnly`: the phone, which only shows them.
     */
    notebookList(): Promise<{ dir: string; list: { name: string; file: string; modified: string; size: number }[]; synced?: boolean; readOnly?: boolean }>;
    notebookRead(name: string): Promise<string>;
    /** `base`: the text this save started from; when the file changed meanwhile, that text is kept too (`kept` names it). */
    notebookWrite(name: string, text: string, base?: string): Promise<{ name: string; file: string; modified: string; kept?: string | null }>;
    notebookCreate(name: string): Promise<{ name: string; file: string }>;
    notebookRename(from: string, to: string): Promise<{ name: string; file: string }>;
    /** items: how each question went, [key, right] (right null for an unmarked written answer). */
    studyAttempt(id: string, a: { score: number; total: number; n: number; items?: ([string, boolean | null] | [string, boolean | null, 'r' | 't'])[]; /** The study session the answers were given in. */ sid?: string }): Promise<boolean>;
    studyKnown(id: string, known: string[]): Promise<boolean>;
    stop(): Promise<boolean>;
    runStatus(): Promise<{ running: ScholarRun | null; queued: QueuedRun[] }>;
    activity(): Promise<ScholarRun[]>;
    news(): Promise<ScholarNews[]>;
    /** Announcements (straight from the class site) and what scans found, newest first. */
    inbox(): Promise<ScholarInboxItem[]>;
    markInboxRead(ids?: string[]): Promise<boolean>;
    deleteInbox(ids: string[]): Promise<boolean>;
    /** Look for new announcements now (no Claude). False when Kea isn't signed in. */
    checkInbox(): Promise<boolean>;
    /** Update the phone's copy now. */
    syncNow(): Promise<{ dir: string; hash: string } | null>;
    /** Every class's assignment folders a file can be handed in to (`peek`: only what is known already, no class-site look). */
    handInTargets(opts?: { peek?: boolean }): Promise<{ code: string; ou: string; folders: { id: number; name: string; due: string | null; closed: boolean; submitted: boolean }[] }[]>;
    /** Open the assignment's hand-in page on the class site with the file in its upload box. The student presses Submit there. */
    handIn(ou: string, folderId: number, file: string): Promise<{ attached: boolean }>;
    /** A class's overall grade and graded items, or null before anything is known. */
    grades(courseId: string, code: string): Promise<ScholarGrades | null>;
    /** Open a link: class-site pages in Kea's signed-in window, anything else in the web browser. */
    openLink(url: string): Promise<boolean>;
    /** A run paused by a Claude usage limit, waiting to continue. */
    pending(): Promise<ScholarPending | null>;
    /** Continue the paused run now, or the last stopped run of a task. */
    resume(task?: string): Promise<boolean>;
    onResume(cb: (p: ScholarPending | null) => void): () => void;
    onRun(cb: (r: ScholarRun & { running: boolean }) => void): () => void;
    onNews(cb: (n: ScholarNews) => void): () => void;
    onSetupLine(cb: (line: string) => void): () => void;
    onChanged(cb: () => void): () => void;
  };
  lookup: {
    search(query: string, lang?: string): Promise<WikiCandidate[]>;
    find(query: string, lang?: string, limit?: number): Promise<WikiCandidate[]>;
    article(title: string, lang?: string): Promise<WikiPage | null>;
    titles(list: string[], lang?: string): Promise<WikiCandidate[]>;
    complete(prefix: string, lang?: string): Promise<string[]>;
    about(list: string[], lang?: string): Promise<Record<string, { intro: string; categories: string[] }>>;
    meanings(title: string, lang?: string): Promise<WikiCandidate[]>;
    define(word: string, maxSenses?: number): Promise<DictEntry | null>;
    wiktionary(word: string): Promise<DictEntry | null>;
  };
  speech: {
    state(): Promise<SpeechModel[]>;
    download(id: string): Promise<boolean>;
    pause(id: string): Promise<boolean>;
    remove(id: string): Promise<boolean>;
    onDownload(cb: (m: SpeechModel) => void): () => void;
  };
  tts: {
    voices(): Promise<string[]>;
    speak(text: string, voice: string, rate: number): Promise<boolean>;
    stop(): Promise<boolean>;
  };
  searchContent(query: string, roots?: string[]): Promise<{ path: string; name: string; snippet: string; nameHit: boolean }[]>;
  citeLookup(query: string): Promise<any>;
  /** The sidebar working in Kea's other windows (the school library, the class site): read the page; click and type only with a yes each time (electron/windowAgent.cjs). */
  windowAgent: {
    read(): Promise<{ error?: string; label?: string; title?: string; url?: string; text?: string; controls?: { kind: string; name: string }[] }>;
    click(text: string): Promise<{ error?: string; ok?: boolean; clicked?: string }>;
    type(label: string, value: string): Promise<{ error?: string; ok?: boolean; filledIn?: string }>;
  };
  /** A real, openly licensed picture for a lesson, with its credit (electron/figures.cjs), or null. */
  figures: { find(search: string): Promise<{ image: string; title: string; credit: string; page: string } | null> };
  /** The school library in its own window (electron/library.cjs). open() rejects with what to do when no address is set. */
  library: { open(): Promise<{ ok: boolean }>; has(): Promise<boolean> };
  /** Real sources only (electron/sources.cjs): search finds articles and books a registry confirms; verify checks one DOI, ISBN or link. */
  sources: {
    search(query: string): Promise<VerifiedSource[]>;
    verify(input: string): Promise<VerifiedSource | null>;
  };
  /** The video editor's main-process helpers (electron/media.cjs): streaming media, export writing, and the index cache. */
  video: {
    mediaUrl(path: string): string;
    openWrite(path: string): Promise<string>;
    writeAt(id: string, position: number, data: Uint8Array): Promise<void>;
    closeWrite(id: string, abort?: boolean): Promise<void>;
    indexGet(key: string): Promise<string | null>;
    indexSet(key: string, json: string): Promise<boolean>;
  };
  /** On-device AI models beyond speech (electron/models.cjs): download/cache/run locally, by type. */
  models: {
    state(type: string): Promise<AiModel[]>;
    download(type: string, id: string): Promise<boolean>;
    pause(type: string, id: string): Promise<boolean>;
    remove(type: string, id: string): Promise<boolean>;
    onDownload(cb: (m: AiModel) => void): () => void;
  };
  /** The Kea engine (electron/engine.cjs): native on-device compute, on the GPU (DirectML) where it can. */
  engine?: {
    status(): Promise<EngineStatus>;
    resetGpu(): Promise<EngineStatus>;
    segment(type: string, id: string, rgba: ArrayBuffer, width: number, height: number, accel: string): Promise<{ alpha: Uint8Array; width: number; height: number; ep: string; ms: number }>;
    faces(id: string, rgba: ArrayBuffer, width: number, height: number, accel: string): Promise<{ faces: { x: number; y: number; w: number; h: number; score: number }[]; ep: string }>;
    transcribe(repo: string, audio: ArrayBuffer, englishOnly: boolean, timestamps: boolean | 'word'): Promise<{ text: string; chunks: { text: string; timestamp: [number, number | null] }[] | null; words?: boolean; ms: number }>;
  };
  /** The MCP control server (electron/mcp + src/lib/controlBridge.ts): lets a connected outside app drive the editors. */
  control: {
    /** Main asks the renderer to run a tool / read a resource for a connected app; the renderer answers via respond(). */
    onRequest(cb: (req: { callId: string; kind: string; [k: string]: any }) => void): () => void;
    respond(callId: string, result: { ok: boolean; result?: any; error?: string }): void;
    status(): Promise<{ enabled: boolean; url: string | null; clients: { id: string; name: string; createdAt: string; lastUsed: string | null }[] }>;
    setEnabled(on: boolean): Promise<{ enabled: boolean; url: string | null }>;
    addClient(name: string): Promise<{ id: string; name: string; config: string; configStdio: string }>;
    revokeClient(id: string): Promise<boolean>;
    onActivity(cb: (ev: { client: string; kind: string; name?: string; ok?: boolean; active: boolean }) => void): () => void;
  };
  /** The Claude Assistant (electron/assistant.cjs): the student's own API key, kept encrypted in the main process. */
  assistant: {
    status(): Promise<{ hasKey: boolean; hint: string; models: string[] }>;
    setKey(key: string): Promise<{ ok: boolean; error?: string }>;
    /** A thumbs up or down on an answer or lesson (Research; Kea's AI only). */
    rate(r: { conv: string; feature: string; rating: 1 | -1 | 0; reason?: string }): Promise<boolean>;
    send(id: string, req: { via?: 'kea' | 'api' | 'own'; kind?: 'panel' | 'teach' | 'mark' | 'questions' | 'steps' | 'other'; tags?: { feature?: string; reason?: string; conv?: string }; model: string; effort: string; system: string; messages: unknown[]; tools: unknown[] }): Promise<{ content?: any[]; stop_reason?: string; usage?: any; model?: string; error?: string; code?: string | null; retryAt?: number | null; stopped?: boolean; retry?: boolean }>;
    stop(id: string): Promise<boolean>;
    capture(rect: { x: number; y: number; width: number; height: number }): Promise<{ dataUrl: string; width: number; height: number }>;
    onEvent(cb: (ev: { id: string; type: 'text' | 'thinking' | 'tool'; text?: string; name?: string }) => void): () => void;
    planStatus(): Promise<{ installed: boolean; loggedIn: boolean; email: string; plan: string; method: string }>;
    planSignIn(): Promise<{ loggedIn: boolean; email?: string; command?: string }>;
    planSend(id: string, req: { tabId: string; /** The folder the chat works in (Kea 0.188): file tools and commands there. */ workspace?: { dir: string }; feature?: string; content: unknown[]; session?: string; fork?: boolean; model?: string; effort?: string; system: string; web?: boolean | 'search'; connectors?: boolean; /** Another call like this one is likely soon: keep a ready spare (M6). */ warmNext?: boolean }): Promise<{ session?: string; error?: string; stopped?: boolean; usage?: any; turns?: number }>;
    planStop(id: string): Promise<boolean>;
    planUsage(): Promise<PlanUsage | null>;
    planUsageRefresh(): Promise<PlanUsage | null>;
    /** The person's own Claude connectors found on this PC (Settings → AI, Advanced): names only. */
    connectors?(): Promise<{ on: boolean; checkedAt: number | null; connectors: { name: string; id: string; scope: 'user' | 'claude.ai' | 'folder'; folder?: string; status?: string; usable: boolean; off: boolean }[] }>;
    onPlanEvent(cb: (e: { id: string; ev: any }) => void): () => void;
    onPlanUsage(cb: (u: PlanUsage) => void): () => void;
  };
  google: {
    /** picker: Drive opens through Google's file picker (drive.file), Kea 0.115+. */
    status(): Promise<{ configured: boolean; signedIn: boolean; email: string | null; name: string | null; picker?: boolean }>;
    /** Google's file picker for a context folder: Docs, Sheets and Slides to link, other files' ids to copy. */
    pickForFolder?(a: { canLink: boolean }): Promise<{ links: { id: string; name: string; kind: 'doc' | 'sheet' | 'slides' }[]; copies: string[] }>;
    signIn(): Promise<{ email?: string; name?: string }>;
    /** Connect Google: Drive, Contacts and Gmail sending in one consent. */
    connectAll(): Promise<{ email?: string; name?: string; contacts: boolean; mail: boolean }>;
    signOut(): Promise<boolean>;
    open(localPath: string): Promise<GoogleOpened>;
    /** A Drive file by its id (Kea 0.159): a Doc, Sheet or Slides to edit, or { browser: true, url } for anything else. */
    openById?(id: string): Promise<GoogleOpened | GoogleInBrowser>;
    /** Make a new Google file (Kea 0.159). Docs, Sheets and Slides come back to open; a Form (or inBrowser) opens Google's editor. */
    create?(a: { kind: GoogleNewKind; name: string; folderId?: string; inBrowser?: boolean }): Promise<(GoogleOpened & { created: true; url: string }) | (GoogleInBrowser & { kind: GoogleNewKind })>;
    /** base (Kea 0.116): the modifiedTime it opened; a newer one in Drive refuses with [CHANGED]. */
    save(id: string, ext: string, data: Uint8Array, base?: string): Promise<{ id: string; modifiedTime: string }>;
    /** A Google Docs/Sheets/Slides link added to a project: its id, name and kind. */
    linkInfo(link: string): Promise<{ id: string; name: string; kind: 'doc' | 'sheet' | 'slides' }>;
    /** That file's text as it is now (a Sheet as CSV). */
    exportText(id: string): Promise<{ name: string; text: string }>;
    /** Browse Drive: My Drive (or a folder in it), Shared with me, Recent, or a search. */
    list?(opts: { view?: 'my' | 'shared' | 'recent'; folderId?: string; query?: string; pageToken?: string }): Promise<{ files: DriveEntry[]; next: string | null }>;
    /** Copy Drive files into a context folder (Docs, Sheets and Slides as .docx/.xlsx/.pptx). */
    copyInto?(a: { ids: string[]; dir: string }): Promise<{ names: string[]; skipped: { name: string; why: string }[] }>;
  };
  /**
   * Kea 0.160 (electron/cloudFiles.cjs): Word, Excel and PowerPoint files in Microsoft 365 (OneDrive) and Dropbox,
   * through the person's own sign-in from Settings → Connections. Tokens never come to the page.
   */
  cloud?: {
    status(): Promise<Record<CloudOtherId, CloudStatus>>;
    create(a: { provider: CloudOtherId; kind: CloudOfficeKind; name: string; folderId?: string; account?: string }): Promise<CloudOpened & { created: true }>;
    open(a: { provider: CloudOtherId; id: string; account?: string }): Promise<CloudOpened | (GoogleInBrowser & { provider: CloudOtherId })>;
    /** base: the eTag (Microsoft) or rev (Dropbox) it opened; changed there since refuses with [CHANGED]. */
    save(a: { provider: CloudOtherId; id: string; ext: string; data: Uint8Array; base?: string; account?: string }): Promise<{ id: string; rev: string }>;
    folders(a: { provider: CloudOtherId; folderId?: string; account?: string }): Promise<{ id: string; name: string }[]>;
  };
  /** Shared work folders (electron/teamFolders.cjs): an organization's folders, kept on this PC download-only. */
  teamFolders: {
    list(): Promise<TeamFolderGroup[]>;
    here(): Promise<TeamFolderHere[]>;
    create(orgId: string, name: string): Promise<TeamFolderHere>;
    open(orgId: string, folderId: string): Promise<TeamFolderHere>;
    forget(orgId: string, folderId: string): Promise<boolean>;
    update(orgId: string, folderId: string, patch: { name?: string; claude?: boolean }): Promise<{ folder: TeamFolder }>;
    remove(orgId: string, folderId: string): Promise<{ ok: true; purgeAt: number }>;
    access(orgId: string, folderId: string, grants?: TeamFolderGrant[]): Promise<{ grants: (TeamFolderGrant & { name: string; member?: boolean })[]; alwaysManage: { owners: { id: string; name: string }[]; roles: { id: string; name: string }[] } }>;
    people(orgId: string): Promise<{ members: { id: string; name: string; you: boolean }[]; roles: { id: string; name: string }[] }>;
    fileClaude(file: string, claude: boolean | null): Promise<unknown>;
    whereIs(file: string): Promise<(TeamFolderHere & { rel: string }) | null>;
    upload(file: string): Promise<{ ok?: boolean; same?: boolean; skipped?: boolean; conflict?: boolean; keptAs?: string }>;
    syncNow(): Promise<TeamFolderHere[]>;
    onNote(cb: (m: string) => void): () => void;
  };
  /** Google Contacts for work projects, read-only (electron/contacts.cjs). */
  contacts: {
    status(): Promise<{ connected: boolean }>;
    connect(): Promise<{ connected: boolean }>;
    disconnect(): Promise<{ connected: boolean }>;
    search(q: string): Promise<{ name: string; emails: string[]; phones: string[]; org: string }[]>;
  };
  /** Messages Claude drafted, sent only after the person approves (electron/mail.cjs). */
  mail: {
    status(): Promise<{ connected: boolean }>;
    connect(): Promise<{ connected: boolean }>;
    disconnect(): Promise<{ connected: boolean }>;
    send(a: { subject: string; body: string; recipients: { name: string; email: string }[] }): Promise<{ sent: string[]; failed: { email: string; error: string }[] }>;
    compose(a: { subject: string; body: string; recipients: { name: string; email: string }[] }): Promise<boolean>;
  };
  recovery: {
    put(meta: Omit<RecoveryEntry, 'savedAt'>, data: Uint8Array): Promise<boolean>;
    drop(tabId: string): Promise<boolean>;
    list(): Promise<RecoveryEntry[]>;
    read(tabId: string): Promise<Uint8Array>;
  };
  platform: string;
  openDialog(opts?: { title?: string; multi?: boolean; filters?: FileFilter[] }): Promise<FileEntry[]>;
  saveDialog(opts?: { title?: string; defaultPath?: string; filters?: FileFilter[] }): Promise<string | null>;
  readFile(p: string): Promise<FileEntry>;
  writeFile(p: string, data: Uint8Array): Promise<boolean>;
  /** Context folders: pick files (paths only), copy them in, move one to the Recycle Bin. */
  context: {
    pickFiles(opts?: { title?: string; from?: string }): Promise<string[]>;
    copyIn(dir: string, paths: string[]): Promise<string[]>;
    trash(p: string): Promise<boolean>;
  };
  /** Sharing context folders with other Kea accounts (electron/contextShares.cjs). */
  contextShare: {
    available(): Promise<ShareResult<boolean>>;
    preview(dir: string): Promise<ShareResult<{ shared: boolean; files: number; bytes: number; refs: number; google: string[] }>>;
    status(dir: string): Promise<ShareResult<{ shared: false } | { shared: true; orgId: string; folderId: string; root: string; people: SharePerson[] }>>;
    share(a: { dir: string; email?: string; access?: 'view' | 'edit' }): Promise<ShareResult<{ orgId: string; folderId: string; root: string; moved: boolean; skipped: string[]; people: SharePerson[] }>>;
    unshare(a: { orgId: string; folderId: string; accountId: string }): Promise<ShareResult<SharePerson[]>>;
    withMe(): Promise<ShareResult<{ orgId: string; folderId: string; name: string; owner: { id: string; name: string; email: string }; access: 'view' | 'edit'; files: number; updatedAt: number }[]>>;
    add(a: { orgId: string; folderId: string }): Promise<ShareResult<TeamFolderHere>>;
    leave(a: { orgId: string; folderId: string }): Promise<ShareResult<boolean>>;
    removeFile(file: string): Promise<ShareResult<boolean>>;
    onProgress(fn: (p: { msg: string; n: number; total: number }) => void): () => void;
  };
  /** An installed font's file, for embedding in a PDF (null if the family isn't installed). */
  fontFile(family: string, bold: boolean, italic: boolean): Promise<{ file: string; name: string; data: Uint8Array } | null>;
  fileExists(p: string): Promise<boolean>;
  /** Paste the clipboard into whatever has focus, exactly as Ctrl+V does. */
  paste(): Promise<boolean>;
  /** Rename a file in place; fails if the new name is taken. */
  renameFile(from: string, to: string): Promise<boolean>;
  /** A pipeline's teleprompter opened (true) or closed (false): the camera is allowed only in between (older Kea: missing). */
  teleprompterCamera?(on: boolean): Promise<boolean>;
  showInFolder(p: string): Promise<void>;
  getRecent(): Promise<RecentEntry[]>;
  addRecent(p: string): Promise<RecentEntry[]>;
  removeRecent(p: string): Promise<RecentEntry[]>;
  clearRecent(): Promise<RecentEntry[]>;
  listDir(dir: string, opts?: { cloud?: boolean; allOnline?: boolean; allTypes?: boolean; hidden?: boolean }): Promise<DirEntry[]>;
  searchDir(dir: string, query: string, opts?: { allTypes?: boolean; hidden?: boolean }): Promise<DirEntry[]>;
  statMany(paths: string[]): Promise<{ path: string; exists: boolean; size?: number; mtime?: number }[]>;
  knownFolders(): Promise<KnownFolder[]>;
  /** A new scratch folder for a pipeline test run (in the system's temp folder). */
  testRunFolder?(): Promise<string>;
  openFolderDialog(): Promise<string | null>;
  openPath(p: string): Promise<string>;
  getPreview(p: string): Promise<FilePreview | null>;
  clearPreviews(): Promise<boolean>;
  clearMeta(): Promise<Record<string, FileMeta>>;
  openDataFolder(): Promise<string>;
  sysinfo(): Promise<{ version: string; os: string; cpu: string; ramGb: number; electron: string; logTail: string }>;
  setPreview(p: string, preview: FilePreview): Promise<boolean>;
  getMeta(): Promise<Record<string, FileMeta>>;
  setMeta(p: string, patch: FileMeta): Promise<Record<string, FileMeta>>;
  homeSettings(): Promise<HomeSettings>;
  setHomeSettings(patch: HomeSettings): Promise<HomeSettings>;
  detectDrives(): Promise<DriveInfo[]>;
  connectDrive(id: DriveId): Promise<{ action: 'launched' | 'installing' | 'web' }>;
  onDriveProgress(cb: (m: DriveProgress) => void): () => void;
  printHtml(html: string, opts?: { noMargins?: boolean }): Promise<boolean>;
  pdfFromHtml(html: string, opts?: { pageSize?: string; noMargins?: boolean }): Promise<Uint8Array>;
  /** Personal events on the Kea calendar: birthdays, appointments, bills, recertifications (electron/personalEvents.cjs). */
  personal: {
    list(): Promise<PersonalEvent[]>;
    save(e: Partial<PersonalEvent>): Promise<PersonalEvent>;
    remove(id: string): Promise<boolean>;
  };
  /** Google Calendar sync: Kea's calendar copied into a "Kea" calendar in Google Calendar (electron/gcal.cjs). */
  gcal: {
    status(): Promise<GcalStatus>;
    connect(): Promise<GcalStatus>;
    disconnect(): Promise<GcalStatus>;
    sync(): Promise<GcalStatus>;
  };
  /** Share the Calendar to Google Calendar (or Apple, Outlook) through a private link (electron/calendarShare.cjs). */
  calendarShare: {
    status(): Promise<CalendarShareStatus>;
    on(): Promise<CalendarShareStatus>;
    off(): Promise<CalendarShareStatus>;
    now(): Promise<CalendarShareStatus>;
  };
  getPendingOpen(): Promise<string[]>;
  getPathForFile(file: File): string;
  onOpenPaths(cb: (paths: string[]) => void): () => void;
  onBeforeClose(cb: () => void): () => void;
  confirmClose(): void;
  getVersion(): Promise<string>;
  checkForUpdates(): Promise<{ status: string; message?: string }>;
  /** The updater's last state (a downloaded update is always "ready"), for a window opened after it spoke. */
  updateStatus(): Promise<UpdateState>;
  /** Whether Kea is staying up to date (electron/updateHealth.cjs); older builds of the bridge don't have it. */
  updateHealth?(): Promise<UpdateHealth>;
  onUpdateHealth?(cb: (h: UpdateHealth) => void): () => void;
  downloadUpdate(): Promise<boolean>;
  installUpdate(): void;
  onUpdateState(cb: (s: UpdateState) => void): () => void;
  account: AccountApi;
  hub: HubApi;
  /** Kea Plus (electron/plus.cjs): this account's Plus, paying and managing it in the browser (Stripe). */
  plus?: PlusApi;
  /** Kea Hub classes, study sets and leaderboards (typed in lib/hubClasses.ts). */
  hubClasses: { call(name: string, arg?: object): Promise<HubResult<any>>; onChanged(cb: () => void): () => void; onOpen(cb: (classId: string) => void): () => void };
  ai: AiApi;
}

// ---------- The Kea Hub (one account for Kea and KeaS) ----------
/** Every Hub call resolves (never throws): ok + value, or the Hub's error with its status and extra data. */
export type HubResult<T> = { ok: true; value: T } | { ok: false; error: string; status: number | null; data: any };
export interface HubAccount {
  id: string;
  email: string;
  displayName: string;
  owner: boolean;
  emailVerified: boolean;
  verifiedBy: string | null;
  identityVerified: boolean;
  canHost: boolean;
  totpEnabled: boolean;
  /** Backup codes not used yet (a Hub without backup codes leaves it out). */
  backupCodesLeft?: number;
  /** Under 18 (by birth year): a parent's or guardian's sign-off comes before Kea's shared Claude. */
  birthYear?: number | null;
  minor?: boolean;
  parentSignOff?: HubParentSignOff;
  parentEmail?: string | null;
  /** How they show on class leaderboards (the default for every class). */
  leaderboard?: { show: 'name' | 'nickname' | 'hidden'; nickname: string | null };
  /** Supporter (set by Kea's creator as a thank-you): more storage and a badge, until a date. */
  supporter?: { active: boolean; until: number | null; since: number | null };
  /** The optional phone number, and who sees it. */
  phone?: { number: string | null; visibility: HubPhoneVisibility };
}
export type HubPhoneVisibility = 'nobody' | 'classes' | 'orgs' | 'both';
/** Who sees the phone number: people in organizations I join, and classmates. */
export interface HubPhoneShare {
  orgs: boolean;
  classmates: boolean;
}
/** The account's name and optional phone number (+15551234567), as GET /v1/me gives them. */
export interface HubProfile {
  name: string;
  phone: string | null;
  phoneShare: HubPhoneShare;
  queued?: boolean;
}
export interface HubProfilePatch {
  name?: string;
  phone?: string | null;
  phoneShare?: Partial<HubPhoneShare>;
}
/** A notice for this account from the Kea Hub (the owner changed something, an org was approved, a scan finished...). */
export interface HubNotification {
  id: number;
  kind: string;
  title: string;
  body: string;
  /** A line from Kea's creator, when they added one. */
  note: string | null;
  data: any;
  createdAt: number;
  readAt: number | null;
}
export interface HubNotifications {
  notifications: HubNotification[];
  unread: number;
}
export type HubParentSignOff = 'not_needed' | 'needed' | 'pending' | 'approved';
export interface HubConsent {
  minor: boolean;
  parentSignOff: HubParentSignOff;
  parentEmail: string | null;
  /** A link the parent opens (only right after asking). */
  link?: string | null;
  requests?: { id: string; parentEmail: string; status: 'pending' | 'approved' | 'declined' | 'revoked'; method: string | null; createdAt: number; expiresAt: number; decidedAt: number | null }[];
  googleOnWeb?: boolean;
}
export interface HubQuestionChapter {
  courseId: string;
  code: string;
  name: string;
  label: string;
  /** The date of the next test on it, if one is coming. */
  test: string | null;
}
/** A device signed in to this account (client: the app and version that signed in). */
export interface HubSession {
  id: string;
  client: string | null;
  createdAt: number;
  lastSeen: number;
  current: boolean;
  /** A phone signed in from a computer (the account server's devicePairing; an older one doesn't say). */
  paired?: boolean;
  device?: { name: string | null; model: string | null } | null;
}
/** A phone waiting to sign in with a code (POST /v1/pair/check). */
export interface HubPairing {
  device: { name: string | null; model: string | null; client: string | null };
  createdAt: number;
  expiresAt: number;
}
/** A code this computer shows for a phone to scan (POST /v1/pair/offer). */
export interface HubPairOffer {
  id: string;
  /** ABCD-EFGH. */
  code: string;
  /** kea://pair?o=… (the QR). */
  link: string;
  expiresAt: number;
  expiresIn: number;
  wait: number;
}
export interface HubTermsStatus {
  current: number;
  accepted: number | null;
  needsAgreement: boolean;
}
/**
 * Kea Plus as Kea last saw it (electron/plus.cjs). allowed: own AI may be used now. why: 'worker' | 'signedOut' |
 * 'owner' | 'unknown' (not heard from the server yet) | 'oldServer' / 'notSold' (the server doesn't sell Plus, or not
 * yet: own AI works as before) | 'active' | 'notActive'. serverHasPlus / available: null until the server answered for this account.
 */
export interface PlusState {
  signedIn: boolean;
  allowed: boolean;
  why: string;
  claudePlan: boolean;
  owner: boolean;
  serverHasPlus: boolean | null;
  available: boolean | null;
  price: string;
  active: boolean;
  status: 'active' | 'trialing' | 'past_due' | 'canceled' | 'none' | 'owner';
  since: number | null;
  renews: number | null;
  endsAt: number | null;
  checkedAt: number | null;
  unreachable: boolean;
  problem: string;
  /** Waiting for a payment (checked every few seconds until `until`). */
  waiting: { startedAt: number; until: number } | null;
  /** How the last wait ended. */
  lastWait: 'active' | 'timeout' | 'cancelled' | null;
}
export interface PlusApi {
  /** What Kea kept (at once), or after asking the server (refresh). */
  status(a?: { refresh?: boolean }): Promise<HubResult<PlusState>>;
  /** Opens Stripe Checkout in the browser and waits for the payment; or says Plus is on already, or not sold yet. */
  checkout(): Promise<HubResult<{ opened?: boolean; already?: boolean; unavailable?: boolean; state: PlusState }>>;
  /** Opens Stripe's billing page (manage or cancel) in the browser. */
  portal(): Promise<HubResult<{ opened: boolean }>>;
  cancelWait(): Promise<HubResult<PlusState>>;
  onChanged(cb: (s: PlusState) => void): () => void;
  /** Payments setup, the owner's account only (Kea account feature plusRemote). Older copies of Kea's main lack these. */
  owner?(): Promise<HubResult<PlusOwnerResult>>;
  /** Saves or replaces the Stripe secret key on the Kea account server (kept encrypted there; Kea keeps nothing). */
  ownerKey?(a: { key: string }): Promise<HubResult<PlusOwnerResult>>;
  ownerSettings?(a: { checkout?: boolean; priceId?: string | null; quotaGb?: number }): Promise<HubResult<PlusOwnerResult>>;
  ownerWebhook?(a: Record<string, never>): Promise<HubResult<PlusOwnerResult>>;
  ownerForget?(a: Record<string, never>): Promise<HubResult<PlusOwnerResult>>;
  /** Signs in with Google again (in the browser), so payment changes work for 15 minutes (Kea account feature plusReauth). */
  ownerReauth?(): Promise<HubResult<{ ok: boolean }>>;
}
/** Kea Plus payments as the owner's Kea account server has them (never a key or secret: only whether one is saved). */
export interface PlusOwnerView {
  setUp: boolean;
  available: boolean;
  checkout: boolean;
  keySet: boolean;
  mode: 'test' | 'live' | null;
  stripeAccount: string | null;
  checkedAt: number | null;
  price: { text: string; id: string | null; found: string | null; override: string | null };
  webhook: { url: string | null; secretSet: boolean; auto: boolean; problem: string | null; lastEventAt: number | null; lastEventType: string | null };
  /** known: the server reports the manage page (Stripe's billing page) at all. */
  portal: { known: boolean; ready: boolean; isDefault: boolean; problem: string | null };
  quotaBytes: number | null;
  defaultQuotaBytes: number | null;
  counts: { active: number; all: number };
  members: { id: string; name: string | null; email: string | null; deleted: boolean; active: boolean; status: string; since: string | null; renews: string | null; endsAt: string | null }[];
}
/** reauth: the server asks for a recent Google sign-in instead of a two-step code (plusReauth); older servers lack it. */
export type PlusOwnerResult = { supported: false; tooOld?: boolean } | { supported: true; view: PlusOwnerView; reauth?: boolean };
export interface HubMe {
  account: HubAccount;
  /** The name and optional phone (the Kea account server; older servers keep them in account). */
  name?: string;
  phone?: string | null;
  phoneShare?: HubPhoneShare;
  progress: { level: number; xp: number; floor: number; next: number; today: number };
  terms: HubTermsStatus;
  /** over: using more than the limit (after it went down). Nothing is deleted; new files wait. */
  storage: { used: number; quota: number; over?: boolean; custom?: boolean; supporter?: boolean; standard?: number; supporterQuota?: number };
  notifications?: { unread: number; latest: number };
  /** Kea Plus (a server that sells it). */
  plus?: { active: boolean; status: string; renews?: number | string | null; endsAt?: number | string | null };
}
/**
 * The account on this computer, from its files alone (never the network):
 *   none: nobody signed in (everything on this computer works; Sign in with Google makes the account);
 *   offline: an email-only account from Kea 0.82 or older, not online yet;
 *   linked: linked to an online Kea account, signed in here without an online session; online: signed in online.
 */
export type KeaAccountState = 'none' | 'offline' | 'linked' | 'online';
export type KeaSignInProvider = 'google' | 'microsoft';
export interface HubStatus {
  url: string;
  state: KeaAccountState;
  /** The account signed in on this computer (null: nobody). */
  account: { id: string; email: string; name: string; linked: boolean; provider: string | null } | null;
  /** Accounts used on this computer before (to sign in again with one tap). */
  known: { email: string; name: string }[];
  /** Which of Continue with Google / Microsoft this copy of Kea is set up for. */
  providers: { google: boolean; microsoft: boolean };
  /** A Google or Microsoft sign-in waiting for the terms (a new account) or the owner's two-step code. */
  /** code: the owner's two-step code is next (otherwise the terms, for a new account). */
  pending?: { email: string; name: string | null; provider: KeaSignInProvider; code?: boolean } | null;
  onlineNote?: string | null;
  /** Whether the server has been checked yet since Kea started. */
  checked?: boolean;
  /** The address this copy of Kea came with. */
  defaultUrl?: string;
  /** An online session is kept here (online, even while the server can't be reached). */
  signedIn: boolean;
  reachable: boolean;
  me: HubMe | null;
  /**
   * The Kea account server moved to a new address. moved: Kea checked it (same signing key) and uses it now, the
   * person signs in online once there; unchecked: Kea couldn't check it and kept the old address (to: where it said it
   * went, reason: why). seen: the notice was shown.
   */
  moved?: { kind: 'moved' | 'unchecked'; from: string; to: string | null; reason: string | null; at: number; seen: boolean } | null;
  /** The name, phone and who sees it (what Kea last saw; queued: a change that waits for the server). */
  profile?: HubProfile | null;
  /** A change to the name or phone that waited, and the server refused. */
  profileNote?: string | null;
  /** The small "your name and phone" card is due (once, after the first sign-in on this computer). */
  askProfile?: boolean;
  /** What Kea last saw (shown while the Hub is offline). */
  cached: { id?: string; totpEnabled?: boolean; email: string; name: string; emailVerified: boolean; verifiedBy?: string | null; owner?: boolean; canHost?: boolean; leaderboard?: HubAccount['leaderboard'] | null; supporter?: HubAccount['supporter'] | null; progress?: HubMe['progress'] | null; terms: HubTermsStatus | null; at?: number } | null;
}
export interface TermsSection {
  id: string;
  title: string;
  body: string;
}
export interface HubTerms {
  terms: { version: number; label: string; title: string; summary: string; publishedAt: number; sections: TermsSection[] };
  versions: { version: number; label: string; publishedAt: number }[];
}
export interface HubTermsChanges {
  from: number | null;
  to: number;
  summary: string;
  added: TermsSection[];
  changed: { id: string; title: string; before: TermsSection; after: TermsSection }[];
  removed: { id: string; title: string }[];
}
type Agreement = { termsVersion: number; termsSections: string[] };
/** A shared-Claude scan reading this person's class site through this Kea right now (until: when Kea stops answering). */
export interface HubServing {
  id: string;
  since: number;
  until: number;
  calls: number;
}
export interface HubScanJob {
  id: string;
  kind: 'initial_scan' | 'update_scan' | 'more_questions';
  status: 'queued' | 'running' | 'done' | 'failed' | 'cancelled';
  course?: string;
  chapter?: string | null;
  createdAt: number;
  finishedAt: number | null;
  note: string | null;
  position?: number;
  etaMinutes?: number;
}
/**
 * What asking Kea's shared Claude gave. pending: the course section was started by someone else, and someone in it
 * has to let this person in first (or they type the section's code); declined: someone in it said no.
 */
export interface HubScanAnswer {
  status: 'queued' | 'joined' | 'shared' | 'pending' | 'declined';
  message?: string;
  job?: HubScanJob;
  delivered?: number;
  request?: HubSectionRequest;
  allowance: HubAllowance;
}
/** A request to join a course section: incoming ones carry the asker's name. */
export interface HubSectionRequest {
  id: string;
  course: string;
  label: string | null;
  status: 'pending' | 'approved' | 'declined' | 'cancelled';
  createdAt: number;
  decidedAt: number | null;
  name?: string;
}
/** perDay / perWeek are null when Kea's creator lifted this person's limits (trusted). */
export type HubAllowance = { unlimited: true } | { today: number; perDay: number | null; week: number; perWeek: number | null; batchSize: number; trusted?: boolean; blocked?: boolean };
export interface HubSyncState {
  on: boolean;
  last: number | null;
  error: string | null;
  counts: { up: number; down: number; deleted: number; bytesUp: number; bytesDown: number } | null;
}
export interface HubApi {
  /** From this computer alone, at once. */
  local(): Promise<HubResult<HubStatus>>;
  /** After checking the server (a few seconds at most). */
  status(): Promise<HubResult<HubStatus>>;
  terms(): Promise<HubResult<HubTerms>>;
  /** The Hub's donation link, if its owner set one. */
  support(): Promise<HubResult<{ url: string | null; message: string | null }>>;
  /**
   * Settings → Feedback, to the Kea account server's owner (signed in only). 404: the server is too old for it; 429:
   * too many reports (data.until, when sending works again, for the per-minute pause).
   */
  feedback(a: { kind: 'bug' | 'idea' | 'other'; summary: string; details: string; info?: string; log?: string; context?: any }): Promise<HubResult<{ ok: true; id: string }>>;
  /** An anonymous problem report from Kea's AI (src/lib/problemReports.ts). Not sent when signed out or the server is too old. */
  aiReport?(a: { category: string; request: string; problem: string; place?: string; model?: string; via?: string; meta?: boolean; tools?: { name: string; error: string }[] }): Promise<HubResult<{ sent: boolean; why?: string }>>;
  openSupport(): Promise<HubResult<boolean>>;
  changes(): Promise<HubResult<HubTermsChanges>>;
  openTerms(since?: number): Promise<HubResult<void>>;
  /** Opens an account already on this computer again (no connection needed). Never makes one (404 data.noAccount). */
  openHere(a: { email: string }): Promise<HubResult<HubStatus>>;
  /** Sign in with Google or Microsoft: signs in, or (data.needsAccount) asks for the terms first. Waits for the server (data.unreachable). */
  oauthSignIn(a: { provider: KeaSignInProvider }): Promise<HubResult<HubStatus>>;
  /** Takes the account on this computer online with Google or Microsoft (the same email only). */
  link(a: { provider: KeaSignInProvider }): Promise<HubResult<HubStatus>>;
  /** Finishes the waiting sign-in: the terms for a new account, or the owner's two-step code. */
  continueSignIn(a: ({ age13: boolean; name?: string } & Agreement) | { code: string }): Promise<HubResult<HubStatus>>;
  cancelSignIn(): Promise<HubResult<HubStatus>>;
  accept(a: Agreement): Promise<HubResult<HubStatus>>;
  setName(name: string): Promise<HubResult<HubStatus>>;
  sessions(): Promise<HubResult<{ sessions: HubSession[] }>>;
  /** Signs out every other device, after a fresh Google or Microsoft sign-in with this account's email. */
  signOutOthers(a: { provider: KeaSignInProvider }): Promise<HubResult<{ signedOut: number }>>;
  /** Turns the owner's two-step sign-in off after a fresh Google sign-in (no code). Older copies of Kea's main lack it. */
  twoStepOff?(a: { provider: KeaSignInProvider }): Promise<HubResult<HubStatus>>;
  /** Sign in a phone: the account server can do it (devicePairing) and this computer is signed in online. */
  pairInfo(): Promise<HubResult<{ available: boolean }>>;
  /** Which phone is waiting with this code (typed, or a kea://pair link). */
  pairCheck(code: string): Promise<HubResult<{ pairing: HubPairing }>>;
  pairApprove(code: string): Promise<HubResult<{ approved: true; device: HubPairing['device'] }>>;
  pairDeny(code: string): Promise<HubResult<{ denied: true }>>;
  /** Kea 0.138 (feature pairOffer): this computer shows a code and its QR; the phone scans it; Approve here. */
  pairOfferInfo?(): Promise<HubResult<{ offer: boolean }>>;
  pairOffer?(): Promise<HubResult<HubPairOffer>>;
  pairOfferWait?(id: string, wait: number): Promise<HubResult<{ status: 'offered' | 'claimed' | 'done'; device?: HubPairing['device'] }>>;
  pairOfferDecide?(id: string, yes: boolean): Promise<HubResult<{ approved?: true; denied?: true }>>;
  pairOfferCancel?(id: string): Promise<HubResult<{ ok: true }>>;
  /** Signs out one phone signed in from a computer (HubSession.paired). */
  signOutDevice(id: string): Promise<HubResult<{ signedOut: true }>>;
  /** A kea://pair link Kea was opened with (the phone's QR scanned with the computer's camera), once. */
  pendingPair(): Promise<string | null>;
  onPairLink(cb: (link: string) => void): () => void;
  /** Saves everything the Hub keeps about this account as one JSON file; the path, or null when cancelled. */
  exportData(): Promise<HubResult<string | null>>;
  deleteAccount(a: { confirm: 'DELETE'; provider: KeaSignInProvider }): Promise<HubResult<HubStatus>>;
  logout(): Promise<HubResult<HubStatus>>;
  syncNow(): Promise<HubResult<HubSyncState>>;
  /** Ask Kea's shared Claude to set up this profile's classes (queued; runs through this Kea while it's open). */
  requestScan(): Promise<HubResult<HubScanAnswer>>;
  /** `serving`: this device's own scan jobs whose class-site reads it's answering right now. */
  scanJobs(): Promise<HubResult<{ jobs: HubScanJob[]; allowance: HubAllowance | null; paused?: boolean; serving?: HubServing[] }>>;
  /** Chapters (with a textbook) this profile can ask Kea's shared Claude for 25 more questions on. */
  questionChapters(): Promise<HubResult<HubQuestionChapter[]>>;
  /** One batch of new questions for a chapter; it arrives with a later sync. */
  requestQuestions(a: { courseId: string; chapter: string; joinCode?: string }): Promise<HubResult<HubScanAnswer>>;
  /** Requests to join course sections I'm in (to let in or say no to), and my own. */
  sectionRequests(): Promise<HubResult<{ incoming: HubSectionRequest[]; mine: HubSectionRequest[] }>>;
  sectionDecide(a: { id: string; approve: boolean }): Promise<HubResult<{ request: HubSectionRequest }>>;
  /** The join code of the section one of my courses is in (only for people in it); reset makes a new one. */
  sectionCode(a: { courseId: string; reset?: boolean }): Promise<HubResult<{ code: string; course: string }>>;
  /** Set once; under 18 then needs a parent's sign-off for Kea's shared Claude. */
  birthYear(year: number): Promise<HubResult<HubStatus>>;
  consent(): Promise<HubResult<HubConsent>>;
  consentRequest(parentEmail: string): Promise<HubResult<HubConsent>>;
  /** The parent signs in to Google here, as the email given. */
  consentGoogle(): Promise<HubResult<HubStatus>>;
  /** Only once a Hub answers there; moving to another Hub while signed in needs confirm (else 409, switchSignsOut). */
  setUrl(url: string, confirm?: boolean): Promise<HubResult<HubStatus>>;
  /** The notice that the Kea account server moved was seen (it isn't shown again). */
  movedSeen(): Promise<HubResult<HubStatus>>;
  /** This account's notifications (newest first). */
  notifications(): Promise<HubResult<HubNotifications>>;
  /** Marks some (ids) or all read. */
  notificationsRead(a: { ids?: number[]; all?: boolean }): Promise<HubResult<HubNotifications>>;
  /** Deletes some (ids), or every read one (all). */
  notificationsDelete(a: { ids?: number[]; all?: boolean }): Promise<HubResult<HubNotifications>>;
  /** New notifications arrived (the main process polls the Hub). */
  onNotifications(cb: (n: HubNotifications) => void): () => void;
  /** A Windows notification from the Hub was clicked: show the account page. */
  onOpenAccount(cb: () => void): () => void;
  /** The account changed by itself (a background online sign-in, the session ended, the server came back). */
  onChanged(cb: () => void): () => void;
  /**
   * The name, the optional phone number (null clears it) and who sees it (PATCH /v1/me). The server not answering:
   * the change waits on this computer and goes once it answers (profileQueued).
   */
  saveProfile(a: HubProfilePatch): Promise<HubResult<HubStatus & { profileQueued?: boolean }>>;
  /** The "your name and phone" card after the first sign-in was saved or skipped (it isn't shown again). */
  profileAsked(): Promise<HubResult<HubStatus>>;
}

export type AiTier = 'light' | 'balanced' | 'best';
export interface AiSettings {
  slider: number;
  tier: AiTier;
  contextSize: number;
  maxTokens: number;
  gpu: boolean;
  gpuLayers: 'auto' | number;
  threads: number;
  temperature: number;
  keepLoaded: boolean;
  custom: boolean;
}
export interface EngineStatus {
  available: boolean;
  running: boolean;
  gpuSupported: boolean;
  gpuCrashed: boolean;
  lastDevice: '' | 'gpu' | 'cpu';
  lastMs: number;
}

export interface AiModelState {
  tier: AiTier;
  label: string;
  model: string;
  license: string;
  size: number;
  minRam: number;
  blurb: string;
  installed: boolean;
  download: { status: 'downloading' | 'paused' | 'verifying' | 'done' | 'error'; received: number; total: number; error?: string } | null;
}
export interface AiHardware {
  gpu: string | false;
  gpuNames: string[];
  vramTotal: number;
  vramFree: number;
  unified: boolean;
  ramTotal: number;
  ramFree: number;
  cpuThreads: number;
  cpuName: string;
}
export interface AiState {
  hardware: AiHardware;
  settings: AiSettings;
  recommended: { slider: number; tier: AiTier; contextSize: number; maxTokens: number };
  presets: { tier: AiTier; contextSize: number; maxTokens: number }[];
  models: AiModelState[];
}
export type AvatarCrop = { x: number; y: number; zoom: number; w: number; h: number };
/**
 * The Kea account signed in on this computer: its email and name, verified (the online account's email), and the
 * picture kept here.
 */
export interface KeaAccount {
  email: string;
  name: string;
  avatar: string | null;
  /** Where the picture sits in its circle (null: centred). */
  crop: AvatarCrop | null;
  verified: boolean;
  verifiedBy: string | null;
  /** Kea's creator. */
  owner: boolean;
}
export interface AccountApi {
  /** null when signed out of the Kea account. */
  get(): Promise<KeaAccount | null>;
  avatar(clear?: boolean): Promise<KeaAccount | null>;
  crop(c: AvatarCrop | null): Promise<KeaAccount | null>;
}

export interface AiGenerateRequest {
  system?: string;
  history?: { role: 'user' | 'assistant'; text: string }[];
  prompt: string;
  maxTokens?: number;
  temperature?: number;
  jsonSchema?: any;
}
export type AiEvent =
  | { type: 'token'; id: string; text: string }
  | { type: 'done'; id: string; text: string; tokensPerSecond?: number; aborted?: boolean }
  | { type: 'error'; id: string; message: string };
export interface AiApi {
  state(): Promise<AiState>;
  setSettings(patch: Partial<AiSettings>): Promise<AiSettings>;
  resetSettings(): Promise<AiSettings>;
  download(tier: AiTier): Promise<boolean>;
  pauseDownload(tier: AiTier): Promise<boolean>;
  deleteModel(tier: AiTier): Promise<boolean>;
  generate(req: AiGenerateRequest): Promise<string>;
  stop(id: string): Promise<boolean>;
  count(text: string): Promise<number>;
  benchmark(): Promise<{ loadMs: number; tokensPerSecond: number }>;
  onEvent(cb: (e: AiEvent) => void): () => void;
  onDownload(cb: (m: AiModelState) => void): () => void;
}

/** electron/updateHealth.cjs: Kea's own update checks, and what the servers say about versions. Times are ms. */
export interface UpdateHealth {
  version: string;
  lastCheckAt: number | null;
  lastOkAt: number | null;
  /** Checks failed in a row (0 after one works). */
  failures: number;
  lastError: string | null;
  /** A newer version found (and since when), and one downloaded and waiting to install (since when). */
  available: { version: string; at: number } | null;
  downloaded: { version: string; at: number } | null;
  /** The newest Kea a server knows of, when it's newer than this one (from: 'account' or 'org:<address>'). */
  latest: { version: string; from: string; at: number } | null;
  /** A server turned this Kea away as too old (426). */
  tooOld: { error: string; minVersion: string | null; updateUrl: string | null; from: string; at: number } | null;
  canSelfUpdate?: boolean;
  packaged?: boolean;
}

export interface UpdateState {
  /** manual: this copy can't update itself (portable or unzipped); a new version comes from the installer. */
  status: 'idle' | 'checking' | 'available' | 'latest' | 'downloading' | 'ready' | 'error' | 'dev' | 'manual';
  version?: string;
  percent?: number;
  message?: string;
  notes?: string;
}

declare global {
  interface Window {
    api: KeaApi;
  }
}

/** A Wikipedia search result: title, short description, first two sentences. */
// ---------- Kea Scholar ----------
/** The learning platform a school's class site runs on. */
export type SchoolPlatform = 'd2l' | 'canvas';
export interface SchoolInfo {
  home: string;
  host: string;
  platform: SchoolPlatform;
  /** Kea saved a login to sign in with (the login itself never leaves Kea's main process). */
  remembers: boolean;
  loginHost: string;
}
export interface ClaudeAccount {
  loggedIn: boolean;
  email?: string;
  method?: string;
  plan?: string;
  /** From a sign-in: what to type in a terminal when the sign-in window doesn't open. */
  command?: string;
}
/** A profile's classes shared through a drive by the device that scans them (its primary). */
export interface DeviceShare {
  drive: string;
  label: string;
  account: string;
  root: string;
  profile: string;
  primary: string;
  at: string;
  /** This device is the primary for it. */
  mine: boolean;
  /** Its class database has fully arrived on this device. */
  ready: boolean;
  /** Set only once the student has said yes to using that device's classes here (joining refuses without it). */
  confirmed?: boolean;
}

export interface CloudDrive {
  id: string;
  label: string;
  path: string;
  /** The signed-in account (OneDrive's email), or a drive letter. */
  account: string;
}

export interface DeviceInfo {
  id: string;
  name: string;
  at: string;
  version: string;
  drive: { label: string; account: string } | null;
  primary: boolean;
  me: boolean;
  online: boolean;
}

/** A waiting run, with what it usually takes. */
export interface QueuedRun {
  task?: string;
  arg: string;
  label: string;
  expectedMs: number;
}

/** What a run reports for its progress bar (also sent from the primary to the other devices). */
export interface RunProgress {
  label: string;
  /** Other runs going at the same time. */
  others?: number;
  arg: string;
  start: string;
  phase?: 'check' | 'claude';
  claudeStart?: string | null;
  expectedMs?: number;
  expectedTurns?: number;
  turns?: number;
  percent?: number | null;
  batch?: { done: number; total: number } | null;
  step?: string;
}

export interface WithdrawnState {
  log: Record<string, { on: boolean; at: string; by: 'student' | 'grade'; code: string }>;
  ask: { courseId: string; code: string; reason: 'not listed' | 'no access' }[];
}
export interface DevicesStatus {
  on: boolean;
  me: { id: string; name: string };
  drive: CloudDrive | null;
  drives: CloudDrive[];
  choice: string;
  /** offer: another device shares classes in this profile's folder and this one hasn't joined them (it asks first). */
  role: 'primary' | 'follower' | 'alone' | 'offer';
  offer?: DeviceShare;
  folder?: string;
  primary: { id: string; name: string; at: string; online: boolean } | null;
  devices: DeviceInfo[];
  phone: { at: string } | null;
  /** On a device that isn't the primary: what the primary is running now, and what's waiting. */
  run: RunProgress | null;
  queue: QueuedRun[];
  pending?: ScholarPending | null;
  elsewhere: DeviceShare[];
  /** The primary's classes are still arriving: how much of the database is here. */
  waiting: { since: string; have: number; of: number } | null;
  pulledAt?: string | null;
}

export interface ScholarSetup {
  uv: string | null;
  claude: string | null;
  account: ClaudeAccount;
  engineReady: boolean;
  hasData: boolean;
  /** Kea 0.186: another AI the person connected runs School (no Claude Code needed). */
  ai?: { own: boolean; name?: string; ready?: boolean; why?: string | null };
}
export interface ScholarRun {
  id: string;
  /** Other runs going at the same time (question sets are written several at once). */
  others?: number;
  task: string;
  label: string;
  arg: string;
  why: string;
  start: string;
  end: string | null;
  ok: boolean | null;
  summary: string;
  steps: { at: string; message: string }[];
  /** Set when the run stopped at a Claude usage limit: when Kea continues it. */
  paused?: string;
  phase?: 'check' | 'claude';
  claudeStart?: string | null;
  expectedMs?: number;
  expectedTurns?: number;
  turns?: number;
  percent?: number | null;
  /** Whether Claude was used (false: Kea's own check found nothing to do). */
  claude?: boolean;
  batch?: { id: string; done: number; total: number } | null;
}
export interface ScholarGrades {
  final: { shown: string; percent: number | null } | null;
  items: { id: string; title: string; score: string; percent: number | null; shown: string; comment: string; at: string | null }[];
  url: string;
  checked: string | null;
}
export interface ScholarInboxItem {
  id: string;
  /**
   * One message about one thing. From the class site directly: announcement, grade, feedback, message, update. From a
   * scan: needs_you, attention, missed (and grade/feedback from outside platforms). "news" is an old daily overview.
   */
  kind: 'announcement' | 'grade' | 'feedback' | 'message' | 'update' | 'study' | 'needs_you' | 'attention' | 'missed' | 'news';
  course: string;
  title: string;
  body: string;
  at: string;
  url: string;
  /** Buttons to show (the text itself has no addresses in it). */
  links?: { label: string; url: string }[];
  /** For grades and feedback: the score as shown, and its percent. */
  score?: string;
  percent?: number | null;
  read: boolean;
  updated?: boolean;
}
export interface ScholarPending {
  task: string;
  arg: string;
  label: string;
  until: string;
  /** Why the runs are waiting: the Claude usage limit, a server or connection problem, or Kea closing mid-run. */
  reason?: 'limit' | 'error' | 'closed';
  /** How many more runs wait behind the first. */
  more?: number;
}
/** A class's chapters against its syllabus (Kea's curriculum check). */
export interface ScholarCurriculum {
  course: string;
  textbook: { title?: string; numbering?: 'same' | 'different'; none?: string } | null;
  chapters: { label: string; title: string | null; textbook_ref: string | null; sections: number; objectives: number; missing: string[]; outcomes: string[]; depth?: 'ok' | 'gaps' | null; depth_note?: string | null }[];
  outcomes: { kind: 'course' | 'module' | 'outline' | 'recommended'; ref: string; text: string; chapters: string[]; auto: boolean; not_tested: string | null; source: string | null }[];
  guidelines: { text: string; source: string; chapters: string[] }[];
  problems: { key: string; severity: 'fix' | 'note'; text: string }[];
  ok: boolean;
}
export interface ScholarNews {
  id: string;
  at: string;
  read: boolean;
  course: string;
  title: string;
  body: string;
}
/** A connected class site (each school's own scans and classes; all of them show together). */
export interface ScholarSite {
  id: string;
  name: string;
  /** What it's called beside its classes: its name, or its address. */
  label: string;
  home: string;
  host: string;
  platform: SchoolPlatform;
  hasData: boolean;
  first: boolean;
  lastCheck: { at: string; ok: boolean; label: string } | null;
}
export type StudyKind = 'exam' | 'cards';
export interface HistoryEvent {
  ts: string;
  run: string | null;
  command: string | null;
  reason: string | null;
  op: 'baseline' | 'create' | 'update' | 'supersede' | 'cancel' | 'restore' | 'unsync' | 'dismiss' | 'source';
  table: string;
  id: string | null;
  course_id: string | null;
  changes: Record<string, [unknown, unknown]> | Record<string, unknown> | unknown[] | null;
}
export interface MailDraft {
  course: string;
  to?: string;
  subject?: string;
  body: string;
  /** The Inbox id of the message this replies to. */
  replyTo?: string | null;
}
export interface MailList {
  messages: { id: string; course: string; title: string; from?: string; preview: string; at: string; url: string; canOpen?: boolean; read: boolean; full: string | null; quoted?: string | null }[];
  /** What Kea sent, then the class site's own Sent folder (`fromSite`). */
  sent: { id: string; at: string; course: string; to: string; subject: string; body: string; replyTo: string | null; confirmed: boolean; why: string | null; url?: string; fromSite?: boolean }[];
  drafts: (MailDraft & { key: string; at: string })[];
  /** When Kea last read the class site's mailbox. */
  checked?: string | null;
}
/** A file or folder in someone's Google Drive (the context folder's Drive browser). */
export interface DriveEntry {
  id: string;
  name: string;
  kind: 'folder' | 'doc' | 'sheet' | 'slides' | 'file' | 'other-google';
  size: number | null;
  modifiedTime: string | null;
}
/** A Google Doc, Sheet or Slides opened for editing: its Office export and what saving back needs. */
export interface GoogleOpened {
  id: string;
  name: string;
  ext: string;
  kind: 'doc' | 'sheet' | 'slides';
  google: string;
  canEdit: boolean;
  modifiedTime: string;
  data: Uint8Array;
  browser?: undefined;
}
/** A Google file that opens in Google's own editor in the browser (a Form, or anything Kea can't edit). */
export interface GoogleInBrowser {
  id: string;
  name: string;
  url: string;
  browser: true;
}
export type GoogleNewKind = 'doc' | 'sheet' | 'slides' | 'form';
/** Cloud services other than Google that Kea makes and saves files in (Kea 0.160, electron/cloudFiles.cjs). */
export type CloudOtherId = 'microsoft' | 'dropbox';
export type CloudOfficeKind = 'doc' | 'sheet' | 'slides';
/** One of those services as the New menus see it: no secrets, only the connections' names. */
export interface CloudStatus {
  connected: boolean;
  accounts: string[];
  /** Why a sign-in of this kind can't be used (it can't write files, the store can't be read). */
  problem?: string;
  signInAgain?: boolean;
  /** Microsoft: Kea's own sign-in app is built in, so connecting is one button. */
  builtIn?: boolean;
}
/** A Word, Excel or PowerPoint file opened from OneDrive or Dropbox: its bytes and what saving back needs. */
export interface CloudOpened {
  provider: CloudOtherId;
  account: string;
  id: string;
  name: string;
  ext: string;
  kind: CloudOfficeKind;
  canEdit: boolean;
  /** The version it opened: an eTag (Microsoft) or rev (Dropbox). */
  rev: string;
  url: string;
  data: Uint8Array;
  browser?: undefined;
}
export interface StudySet {
  id: string;
  kind: StudyKind;
  title: string;
  courseId: string;
  courseCode: string;
  chapters: string[];
  itemId: string | null;
  itemTitle: string | null;
  /** The date of the test it is for (YYYY-MM-DD; sets made before 0.109 have none). */
  itemDate?: string;
  count: number;
  createdAt: string;
  status: 'making' | 'ready' | 'failed';
  source: 'claude' | 'saved' | 'library' | 'mine';
  /** A chapter's saved question bank (written by Kea in the background); `pictures`: its identification set. */
  bank?: boolean;
  pictures?: boolean;
  /** Made by Kea by itself, from new material the teacher posted for a test (filed under the class's tests in Study). */
  auto?: boolean;
  editedAt?: string;
  /** How many of its items were reused from saved sets. */
  reused?: number;
  error?: string;
  attempts: number;
  /** Best score as a fraction (0–1), or null before any attempt. */
  best: number | null;
  last: { at: string; score: number; total: number; n: number } | null;
  known: number;
}
/** One saved question and how it has gone (for choosing what to study). */
/** An assignment's step-by-step guide (electron/scholar/guides.cjs, written by Claude ahead of time). */
export interface AssignmentChoice {
  id: string;
  course: string;
  title: string;
  date: string;
  due: string | null;
  points: number | null;
  guide: boolean;
}
export interface GuideFocus {
  research: { question: string; why: string; search: string }[];
  fix: string[];
  /** (Guides written before v0.66 kept the topic and goal here.) */
  topic?: string;
  question?: string;
  goals?: string[];
  builds?: string;
}
/** The class site's rubric for an item, complete: every criterion, with each level's points and wording. */
export interface GuideRubric {
  name: string;
  total: number;
  levels: string[];
  criteria: { name: string; cells: { points: number | null; text: string }[] }[];
}
export interface Guide {
  kind: 'lab' | 'paper' | 'platform-homework' | 'written-homework' | 'discussion' | 'quiz' | 'exam' | 'project' | 'presentation' | 'other';
  title: string;
  /** What it's about (the student's own topic for writing work) and what it must achieve for full marks. */
  topic?: string;
  goal?: string;
  summary: string;
  /** What's easy to miss: announcements, policies, conflicts between sources, what couldn't be found. */
  notes?: string[];
  need: string[];
  /** Labs: the whole procedure (Markdown), and what this lab's notebook pages must hold. */
  procedure?: string;
  notebook?: { item: string; detail: string }[];
  rubric?: GuideRubric | null;
  /** `unlocks`: work the platform wants done before it shows the rest; checking it off asks Kea to read the rest. */
  /** `item`: other work in Kea the step is about (the lab a discussion needs), shown as a button that opens it in Kea. */
  steps: { title: string; text: string; detail?: string; links?: { label: string; url: string }[]; unlocks?: boolean; item?: { id: string; label: string } }[];
  submit: { what: string; where: string; format: string; due: string; url?: string };
  graded: { criterion: string; points: number | null; how: string }[];
  gaps: string[];
  /** What must be done first before the class site shows the instructions (a quiz to take), and where. */
  gate?: { what: string; url: string; label: string } | null;
  sources?: { label: string; url?: string }[];
  /** Writing work: the student's own topic, what this piece must do for it, what to research, what to fix. */
  focus?: GuideFocus | null;
  hash: string;
  at: string;
  model: string;
}
/** One of a lesson's check questions: practice inside the lesson, never saved as an answer. */
export interface TeachCheck {
  q: string;
  choices: string[];
  answer: number;
  why: string;
}
/** Claude's lesson on a question (Teach), with the follow-ups asked in it. */
export interface LessonDrawing {
  caption: string;
  src: string;
}
/** One idea of a chapter (Kea 0.171, electron/scholar/conceptMaps.cjs). `id` never changes and is never reused. */
export interface Concept {
  id: string;
  name: string;
  /** On the teacher's lists or tests (a class Kea made: every concept). Only these count toward "ready for the exam". */
  mustKnow: boolean;
  /** Where the class's own files teach it; empty when it was filled in from general knowledge. */
  sources: { file: string; quote?: string }[];
  /** The ids of concepts to learn first. */
  prereqs: string[];
  subchapter?: string;
  examples?: string[];
}
/** A chapter's concept map: the same shape for a class from a class site and a class Kea made. */
export interface ConceptMap {
  chapter: string;
  label: string;
  concepts: Concept[];
  mustKnow: string[];
  source: 'ai' | 'outline';
  built?: string;
  model?: string;
  /** Must-know lines no concept covers (logged when the map was written). */
  missing?: string[];
}
export interface Lesson {
  id: string;
  /** What was highlighted to be taught ('' for the question as a whole). */
  focus: string;
  model: string;
  at: string;
  session?: string;
  text: string;
  checks: TeachCheck[];
  followups: { ask: string; text: string; checks: TeachCheck[]; at: string; via?: 'shared' | 'kea' | 'key'; drawings?: LessonDrawing[] }[];
  /** Graphs and diagrams the lesson described, drawn by Kea (SVG data URLs), saved with it. */
  drawings?: LessonDrawing[];
  /** Research (Kea 0.120): the lesson's conversation and feature, for its thumbs up or down. */
  conv?: string;
  feature?: string;
  /** How it was asked for: "I don't know", or the answer given (Kea 0.119.1; older lessons don't say). */
  asked?: { dunno: boolean; answer: unknown; right: boolean | null };
  /** Where it was written: Kea's own AI, the person's own key, or Kea's shared Claude. */
  via?: 'shared' | 'kea' | 'key';
}
/** A new lesson (the answer in the question's own choice numbers), or a follow-up (lessonId + ask). */
export interface TeachRequest {
  k: string;
  focus?: string;
  answer?: number | number[] | boolean | string | null;
  right?: boolean | null;
  dunno?: boolean;
  question?: StudyQuestion;
  courseCode?: string;
  lessonId?: string;
  ask?: string;
  /** Teach it a different way. */
  again?: boolean;
}
export interface PoolItem {
  k: string;
  chapter: string | null;
  section: string | null;
  topic: string | null;
  type: string;
  level: string | null;
  seen: number;
  right: number;
  lastRight: boolean | null;
  /** Its colour on the chapter's mastery bar (study.cjs marksFrom): mastered, assisted, missed, or not tried. Older Kea: absent. */
  mark?: 'm' | 'a' | 'x' | 'n';
  box: number | null;
  starred: boolean;
  steps: boolean;
}
/**
 * k: the question's key (the same question in two sets has the same key); section: the textbook section that answers
 * it; steps: its worked solution; answerDisputed: the steps writer found the stored answer may be wrong.
 */
/**
 * One step of a worked solution: plain text (older sets), or a walkthrough step with a heading, its explanation, a
 * formula (LaTeX) and what each symbol in it means, the value it takes and where that comes from.
 */
export type StudyStep = string | { title?: string; text?: string; math?: string; terms?: { sym: string; means: string; value?: string; why?: string }[] };
type QuestionBase = { k?: string; explain: string; chapter: string | null; section?: string | null; topic: string | null; source: string | null; steps?: StudyStep[]; /** What the question is asking, in plain words, with what it gives. */ asks?: string; /** The answer at the end of the walkthrough: LaTeX `math` (boxed) and a sentence. */ final?: { math?: string; text?: string }; answerDisputed?: boolean; image?: string; image_credit?: string; /** For each choice, the mistake it stands for ("" for a right one): shown when the student picks it. */ wrong?: string[]; /** A question written for a concept of the class's concept map (Kea 0.173): its concept, its must-know line, other typed answers that count, the checked arithmetic of a number question, and whether it is a spare written after a miss. Its `tolerance` is relative (0.02: within 2%). */ conceptId?: string; line?: string; accept?: string[]; calc?: string; working?: string[]; spare?: boolean };
/** What Study reads for a real class (questions.cjs open): its concept questions, or why there are none. */
export interface ConceptStudy {
  concept: boolean;
  questions?: StudyQuestion[];
  history?: Record<string, StudyHistory>;
  starred?: string[];
  /** More concepts of these chapters have no questions yet: written while the student works (questionsNext). */
  more?: boolean;
  offline?: boolean;
  error?: string;
}
export type StudyQuestion = QuestionBase &
  (
  | { type: 'mc'; q: string; choices: string[]; answer: number; explain: string; chapter: string | null; topic: string | null; source: string | null }
  | { type: 'multi'; q: string; choices: string[]; answer: number[]; explain: string; chapter: string | null; topic: string | null; source: string | null }
  | { type: 'tf'; q: string; answer: boolean; explain: string; chapter: string | null; topic: string | null; source: string | null }
  | { type: 'num'; q: string; answer: number; tolerance: number; unit: string | null; explain: string; chapter: string | null; topic: string | null; source: string | null }
  | { type: 'short'; q: string; answer: string; explain: string; chapter: string | null; topic: string | null; source: string | null }
  /** Fill in the blank ("____" in q): a word or two; `accept` lists other forms that count (a symbol, a synonym). */
  | { type: 'blank'; q: string; answer: string; accept?: string[]; explain: string; chapter: string | null; topic: string | null; source: string | null }
  /** Matching: each [term, what it matches]; the right sides are shown shuffled, one picked for each term. */
  | { type: 'match'; q: string; pairs: [string, string][]; explain: string; chapter: string | null; topic: string | null; source: string | null }
  );
/** How a question has gone, across every set and device. */
export interface StudyHistory {
  seen: number;
  right: number;
  last: string;
  lastRight: boolean | null;
}
export interface StudyCard {
  k?: string;
  front: string;
  back: string;
  /** A picture on the front (identify what it shows), with its credit. */
  image?: string;
  image_credit?: string;
  chapter: string | null;
  section?: string | null;
  topic?: string | null;
  /** A card made from a question: its answer choices and explanation (read by Listen). */
  choices?: string[];
  /** Select-all question: several choices are right, so they can't serve as wrong answers. */
  multi?: boolean;
  explain?: string;
}
export type StudySetFull = Omit<StudySet, 'known' | 'attempts' | 'best' | 'last'> & {
  questions?: StudyQuestion[];
  cards?: StudyCard[];
  known: string[];
  history?: Record<string, StudyHistory>;
  /** Keys of starred items. */
  starred?: string[];
  /** Learn progress: { [k]: 0 new | 1 familiar | 2 mastered }. */
  learn?: Record<string, number>;
  matchBest?: number | null;
};
/** One card or question waiting for review. */
export interface ReviewItem {
  k: string;
  kind: 'card' | 'question';
  item: StudyCard | StudyQuestion;
  setId: string;
  courseId: string;
  courseCode: string;
  chapter: string | null;
  test: { date: string; title: string } | null;
  starred: boolean;
  box: number | null;
}
export interface ReviewQueue {
  due: ReviewItem[];
  fresh: ReviewItem[];
  counts: Record<string, { due: number; fresh: number; total: number; learning?: number; mastered?: number; code: string; test?: { date: string; title: string } | null }>;
  newToday: number;
}
export interface VerifiedSource {
  kind: string;
  title: string;
  authors: string[];
  container: string;
  publisher: string;
  year: string;
  doi?: string;
  isbn?: string;
  url: string;
  /** Which registry confirmed the record (Crossref, Open Library, or the page itself). */
  verifiedBy: string;
  /** The link was opened and it leads to the source. */
  linkChecked: boolean;
}
export interface CalendarShareStatus {
  enabled: boolean;
  /** The private link to subscribe to (kept on this computer so it can be copied again). */
  url: string | null;
  count: number;
  updatedAt: number | null;
  error: string | null;
  signedIn: boolean;
}
export interface ScholarReading {
  chapter: string;
  title: string | null;
  /** A two-or-three-sentence description of the chapter. */
  summary?: string | null;
  /** Guessed from the week it falls in (the week's reading), not named by the item itself: never offered as its Study. */
  inferred?: boolean;
  /** The class has no chapter list (no textbook in Kea yet): a chapter its title names, with nothing to read or study. */
  unlisted?: boolean;
}
export interface ScholarLink {
  label: string;
  url: string;
  kind: string;
  chapter?: string | null;
  /** Where the panel lists it, when that isn't what its kind says (a hand-in link that isn't the item's own: More). */
  group?: 'submit' | 'reading' | 'video' | 'slides' | 'practice' | 'study' | 'platform' | 'other';
}
export interface ScholarItem {
  id: string;
  courseId: string;
  courseCode: string;
  type: string;
  title: string;
  date: string;
  dateEnd: string | null;
  start: string | null;
  end: string | null;
  due: string | null;
  module: string | null;
  /** Room or place ("PPSC Rampart Range Campus, E112", "Online"). */
  location: string | null;
  /** The location is the class's usual room for this kind of meeting, not one this item names itself. */
  locationUsual: boolean;
  instructor: string | null;
  contact: string | null;
  description: string | null;
  sourceWording: string | null;
  links: ScholarLink[];
  weeklyLinks: ScholarLink[];
  covered: string[];
  studyFocus: string[];
  points: number | null;
  optional: boolean;
  tentative: boolean;
  /** On the student's own due date from the class site (an extension): the class's date, and whether theirs is later. */
  extended?: { from: string | null; later: boolean | null };
  /** When it was checked off, or null. */
  done: string | null;
  /** What the class site says: graded or handed in, confirmed not handed in, or null when Kea can't tell. */
  handIn: 'graded' | 'submitted' | 'not_submitted' | null;
  /** The score the class site shows when it says graded: "8/10", or "0/10" for a zero. Null when none is known. */
  handScore?: string | null;
  /** The instructor left a comment on this graded work. */
  handComment?: boolean;
  /** The outside platforms it's done on (Science Interactive, ALEKS…), through the class's own link. */
  platformLinks?: ScholarLink[];
  /** The work it goes with: the lab a discussion is built on, or the other half of a discussion. */
  /** Work it goes with: the other half of a discussion (post), the same lab's parts (lab: its pre-lab, handout, session, report, discussion, in that order), or work on the same topic (topic). */
  related?: { id: string; title: string; type: string; date: string; why: 'lab' | 'post' | 'topic'; done?: boolean; group?: string }[];
  /** Past work of a class the student withdrew from: kept as history, never Missing, never studied or guided. */
  withdrawn?: boolean;
  /** When it opens on the class site, while that's still ahead (its link leads to a locked page until then). */
  opensAt?: string | null;
  readings: ScholarReading[];
  /** A Kea Hub class session (from electron/hubClasses.cjs): its class, and the meeting link. */
  hub?: { classId: string; sessionId: string; meetingUrl: string | null; startAt: string; endAt: string };
}
export interface ScholarCourse {
  id: string;
  code: string;
  name: string;
  /** The class site it's from, and what that site is called. */
  site?: string;
  siteName?: string;
  term: string;
  instructor: string | null;
  url: string | null;
  synthetic: boolean;
  start: string | null;
  end: string | null;
  next: { id: string; title: string; type: string; date: string; due: string | null } | null;
  dueThisWeek: number;
  /** The student withdrew from it (for the rest of its term): when, and whether they said so or the class site showed a W. */
  withdrawn?: { at: string; by: 'student' | 'grade' } | null;
  /** Moved to Past classes by the student (archived.cjs, 0.166). */
  archived?: { at: string } | null;
  /** The class's picture from the class site (a small JPEG data address), when it has one. */
  image?: string | null;
}
export interface ScholarChapter {
  label: string;
  title: string | null;
  summary: string | null;
  sections: string[];
  objectives: string[];
  vocabulary: string;
  readingUrl: string | null;
  readingLabel: string | null;
  /** What the reading was built from, in plain words (the class's own objectives, sections, tests...). */
  builtFrom?: string[];
}
/** Make your own class: whether the person's own AI can build one here, and if not why. */
export interface OwnClassReady {
  /** Claude of their own is ready, or (Kea Plus) their own connections may be used. */
  ok: boolean;
  route: 'kea' | 'api' | 'plan' | 'own';
  /** Why Claude of their own isn't ready. own: AI runs on Kea's own AI; nokey: no API key; noclaude / signedout: the Claude plan isn't ready. */
  why?: 'own' | 'nokey' | 'noclaude' | 'signedout';
  /** (Kea 0.155) Claude of their own is ready (their plan, or their Anthropic key in Settings → AI). */
  claude?: boolean;
  /** (Kea 0.155) Kea Plus lets them use their own AI connections (OpenAI, Gemini, local models…). */
  plus?: boolean;
}
export interface OwnClassRequest {
  topic: string;
  notes?: string;
  level?: string;
  /** Total study hours (5–300, 40 when left out). Every made class is self-paced; the AI decides the chapters. */
  hours?: number;
  advanced?: { readings?: boolean; model?: string; itemsModel?: string; mastery?: { typesPerKeyword?: number; spares?: number; testSize?: number; passMark?: number; spacing?: string | [number, number]; reviewEvery?: number; reviewSize?: number; reviewPassMark?: number } };
}
/** Made-by-you classes, studied by mastery: concept × question kind items, chapter tests that open the next chapter. */
export type MasteryVariant = StudyQuestion & { k: string; item: string; kw: string };
/** An item's colour on the bar: mastered, assisted, missed, not tried. */
export type MasteryMark = 'm' | 'a' | 'x' | 'n';
/** A must-know idea's state on the bar: mastered (in a quiz), learning, missed on a real test, not started. */
export type ConceptState = 'm' | 'l' | 'x' | 'n';
/** A made class's path (madeStudy.cjs map). */
export interface MadeSub {
  id: string;
  title: string;
  implicit: boolean;
  concepts: number;
  minutes: number | null;
  counts: Record<ConceptState, number>;
  open: boolean;
  done: boolean;
  probe: 'todo' | 'done' | 'skipped';
}
export interface MadeChapter {
  label: string;
  title: string;
  summary: string;
  minutes: number | null;
  counts: Record<ConceptState, number>;
  total: number;
  done: boolean;
  test: { size: number; passMark: number; passed: string | null; best: number | null; tries: number; last: { pct: number; at: string; missed: string[] } | null };
  subchapters: MadeSub[];
}
export interface MadeMap {
  courseId: string;
  making?: boolean;
  build?: { id: string; status: string; error: string | null };
  code?: string;
  buildId?: string;
  title: string;
  about?: string;
  settings?: { testSize: number; passMark: number; reviewSize?: number; reviewPassMark?: number };
  chapters: MadeChapter[];
  next?: { kind: 'learn'; label: string; sub: string } | { kind: 'done' };
}
export interface MadeLearn {
  courseId: string;
  code: string;
  label: string;
  chapter: string;
  title: string;
  sub: { id: string; title: string; implicit: boolean };
  /** Not open yet: the screen offers Skip ahead. */
  locked: boolean;
  /** 'none': every concept is already started, so there is nothing to probe. */
  probe: 'todo' | 'done' | 'skipped' | 'none';
  concepts: { id: string; name: string; outlineId: string; state: ConceptState; /** What the bar shows (red: last answer wrong). */ shown?: ConceptState; lesson: boolean; probe: number | null }[];
  explained: boolean;
  done: boolean;
  next: { label: string; sub: string; title: string; sameChapter: boolean } | null;
}
export interface MadeAnswer {
  k: string;
  conceptId: string;
  right: boolean;
}
export interface MadeOutcome {
  id: string;
  name: string;
  right: number;
  state: ConceptState;
  lesson: 'skip' | 'offer' | 'first';
}
export interface MadeTestResult {
  passed: boolean;
  score: number;
  total: number;
  pct: number;
  passMark: number;
  missed: { id: string; name: string; outlineId: string; chapter?: string }[];
}
export type ConceptCounts = Record<ConceptState, number>;
export interface ConceptStates {
  /** false: the class studies from saved sets (a class the student made, or study.legacyBanks). */
  concept: boolean;
  chapters: Record<string, { counts: ConceptCounts; total: number; concepts: { id: string; name: string; state: ConceptState; /** What the bar shows (red: last answer wrong). */ shown?: ConceptState; test?: boolean }[] }>;
  /** Questions due for the one re-check of an idea known cold. */
  recheck: string[];
}
/** The four counts on a mastery bar (MasteryBar.tsx). */
export interface Marks4 {
  m: number;
  a: number;
  x: number;
  n: number;
}
export interface MasteryProgress {
  mastered: number;
  total: number;
  /** 0..1 */
  pct: number;
}
export interface MasterySub extends MasteryProgress {
  id: string;
  title: string;
  /** A chapter without subchapters has one, not shown as such. */
  implicit: boolean;
  /** How many concepts it has. */
  keywords?: number;
  /** Open to learn: every subchapter before it is mastered (linear order). Older Kea: absent (open). */
  open?: boolean;
  marks?: Marks4;
}
export interface MasterySettings {
  typesPerKeyword: number;
  spares: number;
  testSize: number;
  passMark: number;
  spacing: [number, number];
  /** A cumulative review after every this many chapters (0: off). */
  reviewEvery?: number;
  reviewSize?: number;
  reviewPassMark?: number;
}
/** A cumulative review on the path, after the chapter it follows. */
export interface MasteryReviewInfo {
  id: string;
  title: string;
  chapters: string[];
  size: number;
  passMark: number;
  ready: boolean;
  passed: string | null;
  best: number | null;
  tries: number;
  last: { pct: number; at: string } | null;
  /** Items a failed try sent back, still to master again. */
  back: number;
  target: string | null;
}
export interface MasteryChapter extends MasteryProgress {
  label: string;
  title: string;
  summary: string;
  unlocked: boolean;
  /** Its questions are written (they're written as the person gets close). */
  written: boolean;
  /** YYYY-MM-DD: the target for its test, from the set time (null when self-paced). */
  target: string | null;
  test: { ready: boolean; passed: string | null; best: number | null; tries: number; last: { pct: number; at: string } | null };
  subchapters: MasterySub[];
  marks?: Marks4;
  /** The cumulative review that follows this chapter, when one does. */
  review?: MasteryReviewInfo;
}
export type MasteryNext = { kind: 'learn'; label: string; sub: string | null; /** Re-mastering what this review's last try missed. */ review?: string } | { kind: 'test'; label: string } | { kind: 'review'; id: string } | { kind: 'done' } | null;
/** Whether new questions can be written for a made class on this PC (mastery.cjs writeState). */
export type MasteryWrite =
  | { can: true; writing?: boolean; error?: string; why?: undefined }
  | { can: false; why: 'otherPc'; madeOn: string | null; ask: boolean; online: boolean }
  | { can: false; why: 'noAi'; /** What's missing, when it's an own connection (Kea 0.155). */ text?: string }
  | { can: false; why: 'stopped'; buildId: string; error: string | null };
export interface MasteryMap {
  courseId: string;
  buildId?: string;
  /** Still being made: what the build is doing (a stopped or failed one says so). */
  build?: { id: string; status: OwnClassBuild['status']; error: string | null };
  write?: MasteryWrite;
  title: string;
  /** The class's description (with the AI's note on what it's for), where the build is. */
  about?: string;
  /** The class is still being made. */
  making?: boolean;
  migrated?: boolean;
  settings?: MasterySettings;
  writing?: boolean;
  /** The person's own AI is set up (new questions can be written). */
  ai?: boolean;
  chapters: MasteryChapter[];
  next?: MasteryNext;
  pace?: { status: 'ahead' | 'on-track' | 'behind'; done: number; expected: number; next: { label: string; title: string; date: string; review?: boolean } | null } | null;
}
export interface MasteryItem {
  id: string;
  sub: string;
  subTitle: string;
  kw: { id: string; term: string; teach: string };
  type: string;
  typeLabel: string;
  state: 'm' | 'f' | 'n';
  mark?: MasteryMark;
  /** Concepts in this batch it builds on, asked first (building order). */
  needs?: string[];
  /** Nothing on its concept tried yet: its first question offers "Learn it first". */
  newConcept?: boolean;
  variants: MasteryVariant[];
}
export interface MasteryLearn {
  label: string;
  title: string;
  summary: string;
  items: MasteryItem[];
  settings: MasterySettings;
  writing: boolean;
  progress: MasterySub[];
  /** The chapter's test is open (everything mastered, not passed yet). */
  testReady: boolean;
  /** The class's code (for Teach). */
  code?: string;
  /** The subchapter this batch is (the first unfinished one when none was asked for). */
  sub?: string | null;
  next?: MasteryNext;
  write?: MasteryWrite;
}
export interface MasteryTest {
  label: string;
  title: string;
  code?: string;
  passMark: number;
  questions: MasteryTestQuestion[];
}
export interface MasteryTestQuestion {
  item: string;
  q: MasteryVariant;
  kw: string;
  /** The concept's id and teaching note, and the subchapter (to open the concept's lesson from the results). */
  kwId?: string;
  teach?: string;
  sub?: string;
  typeLabel: string;
  subTitle: string;
  label?: string;
  chapterTitle?: string;
}
export interface MasteryReview {
  id: string;
  title: string;
  code?: string;
  chapters: string[];
  passMark: number;
  questions: MasteryTestQuestion[];
}
export interface MasteryReviewResult {
  id: string;
  title: string;
  chapters: string[];
  score: number;
  total: number;
  pct: number;
  passed: boolean;
  passMark: number;
  /** The concepts of the questions missed. */
  missed: string[];
  /** Chapters with items sent back to master again (a fail), each with how many and where to start. */
  back: { label: string; title: string; count: number; sub: string | null }[];
  next: string | null;
}
export interface MasteryResult {
  label: string;
  score: number;
  total: number;
  pct: number;
  passed: boolean;
  passMark: number;
  /** The concepts of the questions missed. */
  missed: string[];
  /** Subchapters with something missed (practised again on a fail), and the ones with nothing missed. */
  reset: { id: string; title: string }[];
  kept: { id: string; title: string }[];
  /** A fail: the items missed, each back to practice (everything else keeps its progress). */
  back?: { item: string; term: string; sub: string }[];
  implicit: boolean;
  next: string | null;
  /** Passed into a cumulative review that must be passed before the next chapter. */
  review?: { id: string; title: string; chapters: string[]; size: number; passMark: number };
}
/** A proposed class, as its map shows it (ownClass.cjs mapOf). */
export interface OwnClassMap {
  title: string;
  level: string;
  description: string;
  /** What a longer course would add, when the length couldn't hold the whole subject. */
  beyond: string;
  hours: number;
  chapters: { label: string; title: string; summary: string; hours: number | null; parts: { title: string; topics: string[] }[] }[];
}
export interface OwnClassBuild {
  id: string;
  topic: string;
  title: string;
  code: string | null;
  courseId: string | null;
  status: 'outline' | 'map' | 'questions' | 'done' | 'stopped' | 'failed' | 'needs-ai' | 'removed';
  error: string | null;
  selfPaced: boolean;
  /** Classes made before 0.164 only (since then every made class is self-paced). */
  weeks?: number;
  chapters: number;
  /** Course length in hours (0.164 on). */
  hours?: number | null;
  /** The proposed curriculum, while the build waits on its class map ('map'). */
  map?: OwnClassMap;
  /** Studied by mastery (every class made from Kea 0.145 on). */
  mastery?: boolean;
  createdAt: string;
}
export interface ScholarCourseDetail {
  /** The student withdrew from it (withdrawn.cjs). */
  withdrawn?: { at: string; by: 'student' | 'grade' } | null;
  /** Moved to Past classes by the student (archived.cjs, 0.166). */
  archived?: { at: string } | null;
  id: string;
  code: string;
  name: string;
  /** Made with "Make your own class" (or a library class): no class site, no instructor. */
  synthetic?: boolean;
  term: string;
  instructor: string | null;
  contact: string | null;
  campus: string | null;
  delivery: string | null;
  url: string | null;
  start: string | null;
  end: string | null;
  chapters: ScholarChapter[];
  weeks: ScholarItem[];
  portal: { kind: string; label: string; url: string }[];
  /** How many syllabus outcomes the scan saved for it (not counting ones marked not tested). */
  outcomes?: number;
  /** How many tests and quizzes it has. */
  tests?: number;
}

export interface WikiCandidate {
  title: string;
  description: string;
  intro: string;
  disambiguation: boolean;
  rank: number;
  /** For articles found from a phrase in the reading: that phrase. */
  phrase?: string;
  /** When the term redirects here: the section the redirect points at (may be empty), and the term as redirected. */
  fragment?: string;
  redirectFrom?: string;
  /** When the search matched a section of the article: that section's title. */
  section?: string;
  /** Its place in the results of searching the term with the reading's main words (0 = first). */
  contextRank?: number;
}
/** A Wikipedia article as plain text, split into its lead and sections (reference sections removed). */
export interface WikiPage {
  title: string;
  url: string;
  description: string;
  edited: string | null;
  lead: string;
  sections: { title: string; level: number; text: string }[];
}
/** An offline dictionary entry (WordNet). */
/** A dictionary entry: from Wiktionary when online, or the offline dictionary (WordNet). */
export interface DictEntry {
  word: string;
  entries: {
    pos: string;
    lemma: string;
    senses: {
      def: string;
      examples: string[];
      synonyms: string[];
      antonyms: string[];
      /** Wiktionary only: the subject the sense belongs to ("Chemistry"), its narrower senses, and for an
       * inflected form ("dissolves") the base word. */
      label?: string;
      sub?: string[];
      formOf?: string;
    }[];
  }[];
  synonyms: string[];
  antonyms: string[];
  source?: 'wiktionary' | 'wordnet';
  url?: string;
}

export interface SpeechModel {
  id: string;
  repo: string;
  label: string;
  blurb: string;
  englishOnly: boolean;
  /** Can time every word (timestamped export). */
  words?: boolean;
  size: number;
  installed: boolean;
  download: { status: string; received: number; total: number; error?: string } | null;
}

export interface AiModel {
  type: string;
  id: string;
  repo: string;
  label: string;
  blurb: string;
  license: string;
  task: string;
  dtype: string;
  default: boolean;
  size: number;
  installed: boolean;
  download: { status: string; received: number; total: number; error?: string } | null;
}

export const api: KeaApi = window.api;

// ---------- Work mode: organizations on the Kea Hub (electron/hubOrg.cjs; types in components/work/types.ts) ----------
/** A shift or org class session for the calendar. */
export interface WorkEvent {
  id: string;
  kind: 'shift' | 'class';
  orgId: string;
  orgName: string;
  title: string;
  start: string;
  end: string;
  date: string;
  location?: string | null;
  meetingUrl?: string | null;
}
export interface HubOrgApi {
  /** An org route on the Hub (/v1/orgs..., /v1/todo...), signed in as this Kea's account. */
  call<T = any>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<HubResult<T>>;
  saveCsv(orgId: string, formId: string, format?: 'sheets' | 'long'): Promise<HubResult<string | null>>;
  events(from?: string, to?: string): Promise<HubResult<{ events: WorkEvent[]; offline: boolean; at?: number }>>;
  saveIcs(from?: string, to?: string): Promise<HubResult<string | null>>;
}
export interface KeaApi {
  hubOrg: HubOrgApi;
  servers: ServersApi;
  sync: SyncApi;
  /** The product audit (owner tool, electron/audit.cjs). */
  audit: AuditApi;
  /** kea://join links opened from outside Kea (the installed Kea registers kea://). */
  work: { pendingJoin(): Promise<string | null>; onJoinLink(cb: (link: string) => void): () => void };
  /** kea://open links (Google Calendar's "Open in Kea", Kea 0.194). */
  openLinks?: { pending(): Promise<string | null>; onLink(cb: (link: string) => void): () => void };
}

// ---------- KeaS servers joined with a server pass (electron/servers.cjs) ----------
export interface JoinedServer {
  serverId: string;
  url: string;
  name: string | null;
  joinedAt: number;
  /** The server stopped taking this account's pass ("This organization signed you out"). */
  signedOut: boolean;
  message: string | null;
  passUntil: number | null;
  /** From Work's list of organizations: the server didn't answer just now. */
  offline?: boolean;
  error?: string | null;
}
export interface ServersApi {
  list(): Promise<HubResult<JoinedServer[]>>;
  /** A join link (kea://join?s=...&c=...), or the address and code from Advanced. */
  join(a: { link?: string; address?: string; code?: string }): Promise<HubResult<{ org: any; alreadyMember?: boolean; pending?: boolean; server: JoinedServer }>>;
  again(serverId: string): Promise<HubResult<JoinedServer>>;
  remove(serverId: string): Promise<HubResult<JoinedServer[]>>;
  parse(text: string): Promise<HubResult<{ url: string | null; code: string }>>;
  onChanged(cb: () => void): () => void;
}

// ---------- Where your things sync (electron/syncChoice.cjs) ----------
export type SyncKind = 'kea' | 'drive' | 'folder' | 'keas' | 'off';
export interface SyncPlace {
  id: string;
  kind: SyncKind;
  /** For a drive: google, onedrive or dropbox (its logo). */
  brand?: string;
  label: string;
  detail: string;
  root: string | null;
  available: boolean;
  locked: boolean;
  why?: 'needsOnline' | 'notJoined' | 'signedOut' | 'noFolder' | 'notHere' | null;
}
export interface SyncStatus {
  choice: string;
  place: SyncPlace;
  options: SyncPlace[];
  docsRoot: string | null;
}
export interface SyncPreview {
  from: SyncPlace;
  to: SyncPlace;
  documents: number;
  classes: boolean;
  phone: boolean;
  text: string;
}
export interface SyncApi {
  status(): Promise<HubResult<SyncStatus>>;
  preview(choice: string): Promise<HubResult<SyncPreview>>;
  choose(choice: string, folder?: string): Promise<HubResult<SyncStatus & { copied: { documents: { copied: number; same: number; kept: number } | null; phone: boolean } }>>;
  pickFolder(): Promise<HubResult<string | null>>;
}

// ---------- Kea cloud: documents in the person's Kea storage (electron/keaCloud.cjs) ----------
export type KeaCloudState = 'signedOut' | 'off' | 'offline' | 'full' | 'error' | 'syncing' | 'synced' | 'drive' | 'local';
export type KeaCloudFileState = 'synced' | 'pending' | 'full' | 'local' | 'error';
export interface KeaCloudStatus {
  /** Documents can be used now (Kea cloud: signed in online; a drive: it's on this computer). */
  signedIn: boolean;
  /** Where they sync (Settings → Where your things sync). */
  place?: { id: string; kind: SyncKind; label: string; brand: string | null; why: SyncPlace['why'] };
  enabled: boolean;
  email: string | null;
  /** The folder on this PC that mirrors the person's Kea storage. */
  root: string;
  state: KeaCloudState;
  message: string | null;
  last: number | null;
  pending: number;
  files: number;
  storage: { used: number; quota: number } | null;
  /** Recent clashes: the other device's version was kept as `copy`. */
  conflicts: { rel: string; copy: string; at: number }[];
  /** Kea 0.116: files that couldn't sync and why (each is tried again; the others keep syncing). */
  problems?: { name: string; message: string; at: number }[];
}
export interface KeaCloudApi {
  status(): Promise<HubResult<KeaCloudStatus>>;
  states(paths: string[]): Promise<HubResult<Record<string, KeaCloudFileState>>>;
  /** Where a new document called `name` goes (a free name in Kea cloud's folder). */
  newPath(name: string): Promise<HubResult<string>>;
  rename(path: string, name: string): Promise<HubResult<string>>;
  remove(path: string): Promise<HubResult<boolean>>;
  syncNow(): Promise<HubResult<KeaCloudStatus>>;
  open(): Promise<HubResult<string>>;
  /** Kea 0.116: keep the file as it is on disk beside it, "(from another device)", before saving over it. */
  keepCopy?(path: string): Promise<HubResult<string | null>>;
  /** Kea 0.116: every context folder in Kea cloud, made on any device. */
  projects?(): Promise<HubResult<{ dir: string; name: string; kind: 'class' | 'work' | 'personal'; at: number }[]>>;
  /** Kea 0.116: what sync did lately. */
  log?(): Promise<HubResult<{ at: number; m: string }[]>>;
  /** Kea 0.116: files another device changed came down. Returns an unsubscribe. */
  onChanged?(fn: (p: { files: string[] }) => void): () => void;
}
export interface KeaApi {
  keaCloud: KeaCloudApi;
}

/** Where a set of context cards is kept: a context folder, or one file (by its key: path or google:<id>). */
export type CardScope = { dir: string } | { file: string };
/** Context cards for Kea's AI (electron/contextCards.cjs; src/lib/contextCards.ts). Optional: an older preload has none. */
export interface KeaApi {
  contextCards?: {
    list(scope: CardScope): Promise<{ id: string; text: string }[]>;
    save(scope: CardScope, card: { id: string; text: string; index?: string }): Promise<boolean>;
    remove(scope: CardScope, card: { id: string; index?: string }): Promise<boolean>;
    loadMap(scope: CardScope): Promise<any>;
    saveMap(scope: CardScope, data: any): Promise<boolean>;
  };
}

/**
 * Pipelines' web steps (electron/pipelines/web.cjs): op "http" | "fetch" | "agent-start" | "agent-open" | "agent-click"
 * | "agent-end" | "sign-in" | "stop" | "check-sites". Failures come back as { error } in plain words. Optional: an older
 * preload has none.
 */
export interface KeaApi {
  pipelinesWeb?(op: string, args?: Record<string, any>): Promise<any>;
  /** Pipelines' sending steps (electron/pipelines/outbound.cjs): op "email" | "post"; answers { ok, value } or { ok: false, error }. */
  pipelinesOutbound?(op: 'email' | 'post' | 'reply', args: Record<string, any>): Promise<{ ok: true; value: any } | { ok: false; error: string; code?: string }>;
  /** Pipelines' Generate steps (electron/pipelines/generate/): op "submit" | "wait" | "stop" | "jobs" | "providers". */
  pipelinesGen?(op: string, args?: Record<string, any>): Promise<any>;
  /** Business steps (electron/pipelines/biz.cjs): Google Sheets rows, Drive upload, calendar items, named folders. { ok, value | error }. */
  pipelinesBiz?(op: string, args?: Record<string, any>): Promise<{ ok: true; value: any } | { ok: false; error: string }>;
  spaces?(op: string, args?: Record<string, any>): Promise<{ ok: true; value: any } | { ok: false; error: string }>;
  keaBrowser?(op: string, args?: Record<string, any>): Promise<{ ok: true; value: any } | { ok: false; error: string }>;
  freeSearch?(query: string, o?: { count?: number; sites?: string[] }): Promise<{ ok: true; value: { title: string; url: string; snippet: string }[] } | { ok: false; error: string }>;
  /** Pipelines' "On this PC" models (electron/pipelines/local.cjs): op "catalog" | "state" | "ensure" | "pause" | "remove" | "speak" | "llm". */
  pipelinesLocal?(op: string, args?: Record<string, any>): Promise<any>;
  /** A local model's download progress, while "ensure" runs. */
  onPipelinesLocalState?(cb: (s: { key: string; installed: boolean; size: number; have: number; download: { status: string; received: number; total: number; error?: string } | null }) => void): () => void;
}

/** A personal event on the Kea calendar. `remind`: minutes before (for all-day events, before 9:00 that day). */
export interface PersonalEvent {
  id: string;
  title: string;
  date: string;
  /** The last day of a time that lasts several days (each repeat lasts as long). */
  dateEnd?: string;
  allDay: boolean;
  start?: string;
  end?: string;
  /** 'dates': on the chosen `dates` only. */
  repeat: 'none' | 'daily' | 'weekly' | 'monthly' | 'yearly' | 'years' | 'dates';
  every?: number;
  /** Weekly on these weekdays (0 Sunday … 6 Saturday); none means the event's own weekday. */
  days?: number[];
  /** Every date of a 'dates' event, earliest first (the first is `date`). */
  dates?: string[];
  until?: string;
  remind: number[];
  notes?: string;
  location?: string;
}
export interface GcalStatus {
  connected: boolean;
  email: string | null;
  lastSync: string | null;
  count: number;
  error: string | null;
}

// ---------- Approvals on the phone (electron/approvals/index.cjs) and the post queue (electron/social/index.cjs) ----------
export type ApiResult<T> = { ok: true; value: T } | { ok: false; error: string; notUser?: boolean };
export interface ApprovalRequest {
  id: string;
  kind: string;
  title: string;
  message: string;
  rows: { key: string; title: string; fields: { label: string; value: string }[]; files?: string[] }[];
  urgent: boolean;
  reply: { label: string } | null;
  source: Record<string, any> | null;
  createdAt: number;
  expiresAt: number;
  onTimeout: 'reject' | 'stop' | 'wait';
  status: 'waiting' | 'approved' | 'rejected' | 'timeout' | 'cancelled';
  decided: null | { by: 'pc' | 'phone' | 'timeout' | 'cancel'; decision: string; at: number; reply?: string; answer?: any; device?: string };
}
export interface ApprovalPhones {
  trusted: { id: string; name: string; trustedAt: number }[];
  /** Phones that sent their key and wait to be trusted on this PC (their code). */
  waiting: { id: string; name: string }[];
  ready: boolean;
  why?: string;
}
export interface ApprovalsApi {
  open(input: Record<string, any>): Promise<ApiResult<{ id: string; phone: { ready: boolean; why?: string } }>>;
  decide(id: string, d: { decision: 'approve' | 'reject'; reply?: string; answer?: any }): Promise<ApiResult<{ ok: boolean; why?: string; request: ApprovalRequest | null }>>;
  cancel(id: string): Promise<ApiResult<any>>;
  get(id: string): Promise<ApiResult<ApprovalRequest | null>>;
  list(): Promise<ApiResult<ApprovalRequest[]>>;
  phones(): Promise<ApiResult<ApprovalPhones>>;
  trustPhone(code: string): Promise<ApiResult<any>>;
  forgetPhone(code: string): Promise<ApiResult<any>>;
  onDecided(cb: (r: ApprovalRequest) => void): () => void;
  onChanged(cb: () => void): () => void;
}
export type SocialStatus = 'waiting' | 'approved' | 'posting' | 'posted' | 'failed' | 'rejected';
export interface SocialQueueItem {
  id: string;
  kind: 'post' | 'reply';
  platform: string;
  account: string;
  format: string;
  caption: string;
  title?: string;
  media: string[];
  mediaUrls?: string[];
  scheduledAt: string;
  madeBy: { kind: string; name: string };
  status: SocialStatus;
  createdAt: string;
  device: string;
  approval?: { by: string; at: string } | null;
  result?: { id?: string; url?: string; at?: string; error?: string } | null;
  replyTo?: { postId: string; commentId: string; text: string; author?: string } | null;
  /** Main process: whether the approval's seal holds (a file edit makes it false). */
  approvedOk?: boolean;
  /** Main process: what blocks posting now, in plain words. */
  problem?: string;
}
export interface SocialPlatformInfo {
  id: string;
  name: string;
  formats: { id: string; label: string }[];
  connected: { name: string; signInAgain?: boolean }[];
  status: 'connected' | 'missing' | 'problem';
  limits: string[];
  needs: string;
  setup: string;
  stats: boolean;
  comments: boolean;
}
export interface SocialAutoGrant {
  id: string;
  pipeline: string;
  platform: string;
  account: string;
  perDay: number;
  at: string;
}
export interface SocialApi {
  platforms(): Promise<ApiResult<SocialPlatformInfo[]>>;
  folders(): Promise<ApiResult<string[]>>;
  list(folder?: string): Promise<ApiResult<{ folder: string; items: SocialQueueItem[] }[]>>;
  add(folder: string, item: Record<string, any>): Promise<ApiResult<SocialQueueItem>>;
  approve(folder: string, id: string): Promise<ApiResult<SocialQueueItem>>;
  approveDay(folder: string, day: string): Promise<ApiResult<SocialQueueItem[]>>;
  reject(folder: string, id: string): Promise<ApiResult<SocialQueueItem>>;
  editCaption(folder: string, id: string, caption: string): Promise<ApiResult<SocialQueueItem>>;
  reschedule(folder: string, id: string, at: string): Promise<ApiResult<SocialQueueItem>>;
  retry(folder: string, id: string): Promise<ApiResult<SocialQueueItem>>;
  /** Posting without asking (Kea 0.167): a real click only; stopping needs none. */
  allowAuto?(folder: string, id: string, perDay: number): Promise<ApiResult<SocialAutoGrant>>;
  stopAuto?(id: string): Promise<ApiResult<boolean>>;
  autoList?(): Promise<ApiResult<SocialAutoGrant[]>>;
  stats(folder: string): Promise<ApiResult<any>>;
  pollNow(folder?: string): Promise<ApiResult<any>>;
  onChanged(cb: (p: { folder: string }) => void): () => void;
}
export interface KeaApi {
  approvals?: ApprovalsApi;
  social?: SocialApi;
}
