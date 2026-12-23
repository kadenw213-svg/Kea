import { useEffect, useMemo, useState } from 'react';
import { create } from 'zustand';
import { ArrowLeft, ArrowRight, Briefcase, CalendarDays, Check, Cloud, FileText, GraduationCap, Smartphone, Sparkles, Workflow } from 'lucide-react';
import { inferSetup, setAreas } from '../lib/areas';
import { useSettings } from '../core/settings';
import { KeaMode, keaModes, setModes } from '../lib/modes';
import { ModeChoices } from './ModePicker';
import { toast } from '../store';
import { SyncPicker } from './settings/SyncPicker';
import { connectionItems, isConnected, tourKeys } from '../lib/connections';
import { ConnEntry, ConnIcon, openConnections, useConnFacts } from './connections/Connections';
import { useHubStatus } from '../core/account/hubStore';
import './connections/connections.css';

/**
 * The welcome tour (first run, and again from the Kea menu or Settings → Help & about):
 *   1-2. what Kea does, as short cards;
 *   3.   "How do you use Kea?" (School and study, Work: the only place Kea asks; after that they turn on by themselves
 *        from what's connected, lib/autoModes.ts) and where things sync;
 *   4.   "Set up your connections": the Kea account, Google, AI and the phone, one at a time, each skippable, with the
 *        same panels as Settings → Connections.
 * "Skip tour" is always there and keeps what was picked so far (nothing picked: just documents). People who already use
 * Kea (inferSetup) never see it unless they ask for it.
 * Since the 2026-12-13 usability review: the first card leads with classes and studying (office tools and pipelines
 * come second) unless the person already said they don't use School; "Skip for now" leaves the connections step
 * instead of walking every connection; and a signed-out student's last step is one call: "Sign in (free) to bring in
 * your classes".
 * Round 2: on the study-first tour, School and study is ticked already when step 3 opens (it had just been sold on the
 * first card; leaving it unticked offered "Continue with documents only"). Skipping the tour before step 3 still
 * leaves things as they were (nothing picked: just documents).
 */

/** The replayed tour, over whatever is open. */
export const useTour = create<{ open: boolean }>(() => ({ open: false }));
export const openTour = () => {
  useSettings.getState().ui({ open: false });
  useTour.setState({ open: true });
};

type Card = { icon: JSX.Element; title: string; text: string; tryIt?: string };
/** For students (and anyone who hasn't said): classes and studying first. */
const STUDY_FIRST: Card[] = [
  { icon: <GraduationCap size={20} />, title: 'Your classes, kept up to date', text: 'Connect your class site (Canvas, D2L Brightspace, Blackboard, Moodle and others), join a class with a code, or make your own class. Kea keeps due dates, tests and readings current.' },
  { icon: <Sparkles size={20} />, title: 'Study for every test', text: 'Practice questions for each chapter and topic, made for your quizzes and exams, with a short lesson when you miss one. Home always shows what to study next.' },
  { icon: <CalendarDays size={20} />, title: 'One calendar', text: 'Classes, due dates and your own events in one calendar, with reminders. It can show up in Google Calendar too.' },
  { icon: <Smartphone size={20} />, title: 'Kea on your phone', text: 'Kea for Android has your classes, calendar and studying. Sign it in by scanning a code from this computer.' }
];
const STUDY_MORE: Card[] = [
  { icon: <FileText size={20} />, title: 'Documents and editors', text: 'Docs, spreadsheets, slides, PDFs, photos and video in one window. Word, Excel and PowerPoint files open here and save back as they were.', tryIt: 'Ctrl+N makes a new document.' },
  { icon: <Sparkles size={20} />, title: 'An AI that works in your files', text: 'Ask about the file you have open, or have the AI make the change. Each change is one Ctrl+Z.', tryIt: 'Ctrl+Shift+J, or the ✦ button.' },
  { icon: <Cloud size={20} />, title: 'Kea cloud', text: 'Your documents, classes and phone files on every device you sign in on. Or keep syncing through OneDrive, Google Drive, Dropbox or any folder.' },
  { icon: <Workflow size={20} />, title: 'Pipelines and Work', text: 'Automate busywork with pipelines, and join your workplace with its code for schedules and the time clock.' }
];
const WHAT: Card[] = [
  { icon: <FileText size={20} />, title: 'Documents and editors', text: 'Docs, spreadsheets, slides, PDFs, photos and video in one window. Word, Excel and PowerPoint files open here and save back as they were.', tryIt: 'Ctrl+N makes a new document.' },
  { icon: <Sparkles size={20} />, title: 'An AI that works in your files', text: 'Ask about the file you have open, or have the AI make the change. It uses the editor’s own tools, and each change is one Ctrl+Z.', tryIt: 'Ctrl+Shift+J, or the ✦ button.' },
  { icon: <Workflow size={20} />, title: 'Pipelines', text: 'Automate the busywork: a schedule, a new file, a form or an email starts steps that write, sort, file or send things. Build one by hand, or describe it and the AI builds it.', tryIt: 'Pipelines in the left bar (Ctrl+6).' },
  { icon: <Cloud size={20} />, title: 'Kea cloud', text: 'Your documents, classes and phone files on every device you sign in on. Or keep syncing through OneDrive, Google Drive, Dropbox or any folder.' }
];
const MORE: Card[] = [
  { icon: <GraduationCap size={20} />, title: 'Classes and study', text: 'Connect your class site (Canvas, D2L Brightspace, Blackboard, Moodle and others) and Kea keeps your classes, due dates and readings current, with practice questions and assignment guides.' },
  { icon: <CalendarDays size={20} />, title: 'Calendar', text: 'Classes, due dates, shifts and your own events in one calendar, with reminders. It can show up in Google Calendar too.' },
  { icon: <Briefcase size={20} />, title: 'Work', text: 'Join your workplace with its link or code: schedules, availability, the time clock and shared folders.' },
  { icon: <Smartphone size={20} />, title: 'Kea on your phone', text: 'Kea for Android has your classes, calendar and files. Sign it in by scanning a code from this computer.' }
];
const WHY: Record<string, { title: string; text: string }> = {
  'kea-account': { title: 'Your Kea account', text: 'Free, with Google or Microsoft. It turns on Kea’s AI, Kea cloud, your classes on every device, the phone app and organizations. Your files and editors work without it.' },
  google: { title: 'Google', text: 'Open Google Docs, Sheets and Slides in Kea and save them back, find people’s emails, and send emails you approve. You choose what to allow on Google’s own page.' },
  'ai-kea': { title: 'AI', text: 'The AI that answers questions about your files, makes changes in them and builds pipelines.' },
  phone: { title: 'Your phone', text: 'Install Kea on your Android phone and sign it in from here by scanning a code.' },
  site: { title: 'Your class site', text: 'Canvas, D2L Brightspace, Blackboard, Moodle, Schoology or Google Classroom: Kea keeps your classes, due dates and announcements up to date from it.' },
  org: { title: 'Your workplace', text: 'Join your organization with the link or code it gave you, for schedules, the time clock and shared folders.' }
};

const STEPS = ['what', 'more', 'modes', 'connect'] as const;
type Step = (typeof STEPS)[number];

function CardGrid({ cards }: { cards: Card[] }) {
  return (
    <div className="tour-cards">
      {cards.map((c) => (
        <div key={c.title} className="tour-card">
          <span className="tour-card-ico">{c.icon}</span>
          <span>
            <b>{c.title}</b>
            <p>{c.text}</p>
            {c.tryIt && <p className="tour-try">{c.tryIt}</p>}
          </span>
        </div>
      ))}
    </div>
  );
}

/** Step 4: one connection at a time, each with its own panel open; the chips jump between them. */
function ConnectStep({ keys, sub, setSub, onDone, classesCall = false }: { keys: string[]; sub: number; setSub(n: number): void; onDone(done: boolean): void; classesCall?: boolean }) {
  const [facts, refresh] = useConnFacts();
  const items = useMemo(() => connectionItems(facts), [facts]);
  const key = keys[Math.min(sub, keys.length - 1)];
  const item = items.find((i) => i.key === key);
  const [open, setOpen] = useState(true);
  useEffect(() => setOpen(true), [sub]);
  // (A class site or organization already joined counts: those come as one item each, keyed site:… / org:….)
  const doneFor = (k: string) => items.some((i) => (i.key === k || i.key.startsWith(`${k}:`)) && isConnected(i));
  const done = doneFor(key);
  useEffect(() => onDone(done), [done]);
  if (classesCall)
    return (
      <>
        <h1>Sign in (free) to bring in your classes</h1>
        <p className="tour-sub">Your free Kea account brings your classes in from your school’s class site, joins a class with a code, and keeps them on your phone and every computer. Your documents work without it.</p>
        <div className="tour-step">
          {item ? <ConnEntry item={item} facts={facts} refresh={refresh} card tour open={open} onToggle={() => setOpen(!open)} /> : <p className="conn-note">Checking…</p>}
          <p className="conn-note">Your class site, Google, the AI and your phone can be connected any time in Settings → Connections.</p>
        </div>
      </>
    );
  return (
    <>
      <h1>Set up your connections</h1>
      <p className="tour-sub">Each one is optional: skip any of them and add it later in Settings → Connections, where you can search every connection Kea has.</p>
      <div className="tour-steplist" role="tablist">
        {keys.map((k, i) => {
          const it = items.find((x) => x.key === k);
          return (
            <button key={k} role="tab" aria-selected={i === sub} className={`tour-chip ${i === sub ? 'on' : ''}`} onClick={() => setSub(i)}>
              {doneFor(k) ? <Check size={13} className="conn-ok" /> : it ? <ConnIcon item={it} size={14} /> : null}
              {WHY[k].title}
            </button>
          );
        })}
      </div>
      <div className="tour-step">
        <p className="tour-sub" style={{ textAlign: 'left', margin: 0 }}>
          {WHY[key].text}
        </p>
        {item ? <ConnEntry item={item} facts={facts} refresh={refresh} card tour open={open} onToggle={() => setOpen(!open)} /> : <p className="conn-note">Checking…</p>}
      </div>
    </>
  );
}

export function Welcome({ replay = false, onClose }: { replay?: boolean; onClose?(): void } = {}) {
  const loaded = useSettings((s) => s.loaded);
  const [checking, setChecking] = useState(!replay);
  const start = useMemo<Record<KeaMode, boolean>>(() => {
    if (!replay) return { school: false, work: false };
    const m = keaModes();
    return { school: m.school, work: m.work };
  }, [replay]);
  // Nothing is ticked for a new person: leaving all of them off is "just documents".
  const [picked, setPicked] = useState<Record<KeaMode, boolean>>(start);
  // (The connections walked through follow the answer: a class site for School, an organization for Work.)
  const keys = useMemo(() => tourKeys(picked), [picked]);
  const [step, setStep] = useState<Step>('what');
  const [sub, setSub] = useState(0);
  // (Whether the connection on screen is connected: the button says Next, otherwise Skip for now.)
  const [subDone, setSubDone] = useState(false);
  const [busy, setBusy] = useState(false);
  const [modesSeen, setModesSeen] = useState(false);
  const hub = useHubStatus();
  const signedIn = !!hub?.signedIn;
  // (Study first unless they already said they don't use School: a replay with School off.)
  const studyFirst = !replay || start.school;
  // A signed-out student's connections step is one call, the Kea account, for their classes (the rest are in Settings).
  const classesCall = picked.school && !signedIn;
  const steps = classesCall ? ['kea-account'] : keys;

  useEffect(() => {
    if (!loaded || replay) return;
    // People who used Kea before this screen existed skip it.
    inferSetup().then((done) => !done && setChecking(false));
  }, [loaded]);

  // Esc closes a replayed tour.
  useEffect(() => {
    if (!replay) return;
    const key = (e: KeyboardEvent) => e.key === 'Escape' && !document.querySelector('.scrim') && onClose?.();
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [replay]);

  if (!loaded || checking) return <div className="center-fill" />;

  const changed = (['school', 'work'] as KeaMode[]).some((m) => picked[m] !== start[m]);
  /** Save the modes picked (a replay only when they changed). */
  const saveModes = async () => {
    if (replay && !changed) return;
    setAreas({ documents: true, school: picked.school });
    await setModes(picked);
  };
  const finish = async () => {
    setBusy(true);
    try {
      await saveModes();
      if (!replay) useSettings.getState().set({ 'areas.setupDone': true });
    } catch (e: any) {
      toast(String(e?.message || e), 'error');
    }
    setBusy(false);
    onClose?.();
  };
  const idx = STEPS.indexOf(step);
  const go = async (to: number) => {
    if (step === 'modes' && to > idx) await saveModes().catch(() => {});
    const dest = STEPS[Math.max(0, Math.min(STEPS.length - 1, to))];
    // (First time at step 3 on a new person's study-first tour: School and study ticked, Work left to them.)
    if (dest === 'modes' && !replay && studyFirst && !modesSeen) setPicked((p) => (p.school || p.work ? p : { ...p, school: true }));
    if (dest === 'modes') setModesSeen(true);
    setStep(dest);
  };
  const next = () => {
    if (step === 'connect') return sub < steps.length - 1 ? setSub(sub + 1) : finish();
    go(idx + 1);
  };
  /** "Skip for now" leaves the connections step (and the tour): every one is also in Settings → Connections. */
  const skipConnections = () => finish();
  const back = () => {
    if (step === 'connect' && sub > 0) return setSub(sub - 1);
    go(idx - 1);
  };
  const any = picked.school || picked.work;
  const last = step === 'connect' && sub === steps.length - 1;

  return (
    <div className={`tour ${replay ? 'overlay' : ''}`} role={replay ? 'dialog' : undefined} aria-label="Welcome to Kea">
      <div className="tour-top">
        <span className="tour-top-side" />
        <div className="tour-dots" aria-label={`Step ${idx + 1} of ${STEPS.length}`}>
          {STEPS.map((s, i) => (
            <button key={s} className={`tour-dot ${i === idx ? 'on' : i < idx ? 'done' : ''}`} title={`Step ${i + 1}`} onClick={() => go(i)} />
          ))}
        </div>
        <span className="tour-top-side">
        <button className="btn sm ghost tour-skip" disabled={busy} onClick={finish} title={replay ? 'Close the tour' : 'Start using Kea now. Everything here is also in Settings.'}>
          {replay ? 'Close' : 'Skip tour'}
        </button>
        </span>
      </div>

      <div className="tour-body">
        {step === 'what' && (
          <>
            <h1>Welcome to Kea</h1>
            <p className="tour-sub">{studyFirst ? 'Your classes, studying and calendar in one place, with documents and an office suite too. Skip any time: everything is also in Settings.' : 'A study app and office suite in one. Here’s what it does, in four cards. Skip any time: everything is also in Settings.'}</p>
            <CardGrid cards={studyFirst ? STUDY_FIRST : WHAT} />
          </>
        )}
        {step === 'more' && (
          <>
            <h1>{studyFirst ? 'Documents, AI and more' : 'For school, work and on the go'}</h1>
            <p className="tour-sub">{studyFirst ? 'Always here when you need them. School and Work turn on in the next step.' : 'These parts show up when you turn them on in the next step.'}</p>
            <CardGrid cards={studyFirst ? STUDY_MORE : MORE} />
          </>
        )}
        {step === 'modes' && (
          <>
            <h1>How do you use Kea?</h1>
            <p className="tour-sub">Documents, spreadsheets, slides and PDFs are always here. Add any of these, or none. You can change it later in Settings.</p>
            <ModeChoices value={picked} onChange={setPicked} />
            <div className="welcome-sync">
              <h2>Where your things sync</h2>
              <p className="welcome-sub">Your classes, Kea cloud documents and your phone’s files go here. Kea cloud needs a Kea account; you can change this any time.</p>
              <SyncPicker compact />
            </div>
          </>
        )}
        {step === 'connect' && <ConnectStep keys={steps} sub={sub} setSub={setSub} onDone={setSubDone} classesCall={classesCall} />}
      </div>

      <div className="tour-foot">
        {idx > 0 || sub > 0 ? (
          <button className="btn sm ghost" disabled={busy} onClick={back}>
            <ArrowLeft size={14} /> Back
          </button>
        ) : (
          <span />
        )}
        {step === 'connect' && (
          <button className="btn sm link" onClick={() => (finish(), openConnections())}>
            All connections
          </button>
        )}
        <div className="tour-foot-r">
          {step === 'connect' && !subDone && !last && (
            <button className="btn sm ghost" disabled={busy} onClick={skipConnections} title="Start using Kea now. Every connection is also in Settings → Connections.">
              Skip for now
            </button>
          )}
          {/* (On the classes call, Sign in is the main action: leaving is the quiet button.) */}
          <button className={`btn ${last && classesCall && !subDone ? 'ghost' : 'primary'} sm`} disabled={busy} onClick={next}>
            {last ? (replay ? 'Done' : step === 'connect' && !subDone ? 'Not now, start using Kea' : 'Start using Kea') : step === 'modes' && !any && !replay ? 'Continue with documents only' : 'Next'} {!last && <ArrowRight size={14} />}
          </button>
        </div>
      </div>
    </div>
  );
}

/** The replayed tour (openTour). */
export function TourOverlay() {
  const open = useTour((s) => s.open);
  if (!open) return null;
  return <Welcome replay onClose={() => useTour.setState({ open: false })} />;
}
