// Study on the phone: each class's questions in the desktop Study stream's order (src/lib/studyQueue.ts: the curriculum
// in order, weak chapters coming back, never stuck on one topic), and its flashcards. Every question type is answered
// here; "I don't know" shows the answer and how to get it, and Teach asks Kea's AI for a lesson (through the Kea account).
// Answers are saved as the desktop saves them (data/study.ts) and go to the computer with phone.json.
import { useEffect, useMemo, useRef, useState } from 'react';
import { BookOpen, Check, GraduationCap, Layers, Loader2, X } from 'lucide-react';
import { MathText } from '../../../src/components/scholar/MathText';
import { createQueue, type Served } from '../../../src/lib/studyQueue';
import { Kea } from '../kea';
import { hubInfo } from '../hub';
import { createPhoneTeach } from '../teachPhone';
import { historyOf, knownOf, lessonsOf, saveAnswers, saveLesson, setKnown, setsOf, type Card, type Question } from '../data/study';
import type { Model } from '../data/model';
import { Empty, Screen } from './parts';

type Pick = { courseId: string; code: string } | { cards: string };

export function Study({ m }: { m: Model }) {
  const [open, setOpen] = useState<Pick | null>(null);
  const sets = useMemo(() => setsOf(m.feed), [m.feed.study]);
  const byClass = useMemo(() => {
    const out = new Map<string, { questions: number; cards: typeof sets }>();
    for (const s of sets) {
      const e = out.get(s.code) || { questions: 0, cards: [] };
      e.questions += s.questions.length;
      if (s.cards.length) e.cards.push(s);
      out.set(s.code, e);
    }
    return out;
  }, [sets]);
  const classes = m.courses.filter((c) => byClass.has(c.code));
  return (
    <>
      <div className="page-head">
        <h1>Study</h1>
      </div>
      {!classes.length && (
        <Empty title="Nothing to study yet">
          Practice questions and flashcards that Kea makes for your classes on your computer show up here.
        </Empty>
      )}
      {classes.map((c) => {
        const e = byClass.get(c.code)!;
        return (
          <div key={c.id} className="card" style={{ ['--c' as any]: m.colors[c.code] }}>
            <div className="class-head" style={{ marginBottom: 10 }}>
              <span className="swatch" style={{ width: 6, height: 40 }} />
              <div style={{ flex: 1, minWidth: 0 }}>
                <b style={{ display: 'block' }}>{c.code}</b>
                <span className="small muted">
                  {e.questions} questions{e.cards.length ? ` · ${e.cards.length} flashcard set${e.cards.length > 1 ? 's' : ''}` : ''}
                </span>
              </div>
            </div>
            <div className="actions" style={{ marginTop: 0 }}>
              {e.questions > 0 && (
                <button className="btn primary" onClick={() => setOpen({ courseId: c.id, code: c.code })}>
                  <GraduationCap size={16} /> Study {c.code}
                </button>
              )}
              {e.cards.map((s) => (
                <button key={s.entry.id} className="btn" onClick={() => setOpen({ cards: s.entry.id })}>
                  <Layers size={16} /> {s.entry.title.replace(/^Flashcards:?\s*/i, '') || 'Flashcards'}
                </button>
              ))}
            </div>
          </div>
        );
      })}
      {open && 'courseId' in open && <Stream m={m} courseId={open.courseId} code={open.code} onClose={() => setOpen(null)} />}
      {open && 'cards' in open && <Cards m={m} setId={open.cards} onClose={() => setOpen(null)} />}
    </>
  );
}

// ---------- Answering ----------
const normText = (s: unknown) => String(s ?? '').toLowerCase().replace(/[^a-z0-9.]+/g, ' ').trim();
function answerText(q: Question): string {
  if (q.type === 'mc') return q.choices?.[q.answer] || '';
  if (q.type === 'multi') return (q.answer as number[]).map((i) => q.choices?.[i]).join('; ');
  if (q.type === 'tf') return q.answer ? 'True' : 'False';
  if (q.type === 'match') return (q.pairs || []).map(([a, b]) => `${a} = ${b}`).join('\n');
  return `${q.answer}${q.unit ? ` ${q.unit}` : ''}`;
}
type Given = { dunno: true } | { value: any; right: boolean | null };

function Answer({ q, onDone }: { q: Question; onDone(g: Given): void }) {
  const [multi, setMulti] = useState<number[]>([]);
  const [text, setText] = useState('');
  const [match, setMatch] = useState<Record<number, string>>({});
  const rights = useMemo(() => (q.pairs ? [...q.pairs.map(([, b]) => b)].sort(() => Math.random() - 0.5) : []), [q]);
  const dunno = (
    <button className="btn ghost block" onClick={() => onDone({ dunno: true })}>
      I don’t know
    </button>
  );
  if (q.type === 'mc' || q.type === 'tf') {
    const opts = q.type === 'tf' ? ['True', 'False'] : q.choices || [];
    return (
      <div className="study-opts">
        {opts.map((c, i) => (
          <button key={i} className="btn block study-opt" onClick={() => onDone({ value: i, right: q.type === 'tf' ? (i === 0) === q.answer : i === q.answer })}>
            <MathText text={c} />
          </button>
        ))}
        {dunno}
      </div>
    );
  }
  if (q.type === 'multi')
    return (
      <div className="study-opts">
        {(q.choices || []).map((c, i) => (
          <button key={i} className={`btn block study-opt ${multi.includes(i) ? 'picked' : ''}`} onClick={() => setMulti((l) => (l.includes(i) ? l.filter((x) => x !== i) : [...l, i]))}>
            <MathText text={c} />
          </button>
        ))}
        <button className="btn primary block" disabled={!multi.length} onClick={() => onDone({ value: multi, right: JSON.stringify([...multi].sort((a, b) => a - b)) === JSON.stringify([...(q.answer as number[])].sort((a, b) => a - b)) })}>
          Check
        </button>
        {dunno}
      </div>
    );
  if (q.type === 'match')
    return (
      <div className="study-opts">
        {(q.pairs || []).map(([a], i) => (
          <label key={i} className="field">
            <span>
              <MathText text={a} />
            </span>
            <select className="input" value={match[i] || ''} onChange={(e) => setMatch((x) => ({ ...x, [i]: e.target.value }))}>
              <option value="">Choose…</option>
              {rights.map((r) => (
                <option key={r} value={r}>
                  {r}
                </option>
              ))}
            </select>
          </label>
        ))}
        <button className="btn primary block" disabled={Object.keys(match).length < (q.pairs || []).length} onClick={() => onDone({ value: match, right: (q.pairs || []).every(([, b], i) => match[i] === b) })}>
          Check
        </button>
        {dunno}
      </div>
    );
  // num, blank, short: typed.
  const check = () => {
    if (q.type === 'num') {
      const x = Number(text.replace(/[^0-9.eE+-]/g, ''));
      return onDone({ value: text, right: Number.isFinite(x) && Math.abs(x - Number(q.answer)) <= (q.tolerance ?? Math.abs(Number(q.answer)) * 0.01) });
    }
    if (q.type === 'blank') return onDone({ value: text, right: [q.answer, ...(q.accept || [])].some((a) => normText(a) === normText(text)) });
    onDone({ value: text, right: null });
  };
  return (
    <div className="study-opts">
      {q.type === 'short' ? (
        <textarea className="input" rows={4} value={text} onChange={(e) => setText(e.target.value)} placeholder="Your answer" />
      ) : (
        <input className="input" value={text} onChange={(e) => setText(e.target.value)} placeholder={q.type === 'num' ? `Your answer${q.unit ? ` (${q.unit})` : ''}` : 'Your answer'} inputMode={q.type === 'num' ? 'decimal' : 'text'} />
      )}
      <button className="btn primary block" disabled={!text.trim()} onClick={check}>
        Check
      </button>
      {dunno}
    </div>
  );
}

// ---------- Teach: a lesson from Kea's AI (the Kea account relay) ----------
let teachFeed: Model['feed'] | null = null;
let teachQ = new Map<string, { item: Question; courseCode: string; chapter: string | null }>();
const phoneTeach = createPhoneTeach({
  request: (o) => Kea.hubRequest(o),
  study: { questionOf: (k) => teachQ.get(k) || null, lessons: (k) => (teachFeed ? lessonsOf(teachFeed, k) : []), saveLesson },
  signedIn: async () => (await hubInfo()).signedIn,
  setting: <T,>(_key: string, fallback: T): T => fallback
});

function Teach({ m, q, code, given }: { m: Model; q: Question; code: string; given: Given }) {
  const [lesson, setLesson] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const ask = async () => {
    teachFeed = m.feed;
    teachQ.set(q.k, { item: q, courseCode: code, chapter: q.chapter || null });
    setBusy(true);
    setErr('');
    const dunno = 'dunno' in given;
    const r = await phoneTeach.teach(`t-${q.k}`, { k: q.k, dunno, answer: dunno ? null : String(typeof given.value === 'object' ? JSON.stringify(given.value) : given.value), right: dunno ? false : given.right, courseCode: code, question: q });
    setBusy(false);
    if (r?.lesson) setLesson(r.lesson);
    else if (r?.error) setErr(r.error);
  };
  if (lesson)
    return (
      <div className="card" style={{ marginTop: 12 }}>
        <div className="kicker">Lesson</div>
        {String(lesson.text)
          .split(/\n{2,}/)
          .map((p: string, i: number) => (
            <p key={i} className="small" style={{ marginBottom: 8, whiteSpace: 'pre-wrap' }}>
              <MathText text={p.replace(/^#+\s*/, '')} />
            </p>
          ))}
      </div>
    );
  return (
    <>
      <button className="btn block" disabled={busy} onClick={ask} style={{ marginTop: 10 }}>
        {busy ? <Loader2 size={16} className="spin" /> : <BookOpen size={16} />} {busy ? 'Writing a lesson…' : 'Teach me this'}
      </button>
      {err && <p className="note warn">{err}</p>}
    </>
  );
}

function Feedback({ m, q, code, given, onSelfMark }: { m: Model; q: Question; code: string; given: Given; onSelfMark(ok: boolean): void }) {
  const dunno = 'dunno' in given;
  const right = !dunno && given.right;
  const wrongWhy = !dunno && q.type === 'mc' && q.wrong?.[given.value];
  // A right answer just says Right (the owner, 2026-12-02): the answer and its walkthrough are one tap away. A miss or
  // "I don't know" shows it all.
  const [why, setWhy] = useState(false);
  useEffect(() => setWhy(false), [q.k]);
  const hasWhy = !!(q.explain || (q.steps || []).length || q.final?.text);
  if (right && !why)
    return (
      <div>
        <div className="note ok">Right.</div>
        {hasWhy && (
          <button className="btn ghost" onClick={() => setWhy(true)}>
            Show why
          </button>
        )}
      </div>
    );
  return (
    <div>
      {!dunno && given.right != null && <div className={`note ${right ? 'ok' : 'warn'}`}>{right ? 'Right.' : 'Not quite.'}</div>}
      {!dunno && given.right == null && (
        <div className="note">
          <p style={{ marginBottom: 8 }}>Compare with the model answer, then mark it.</p>
          <div className="actions" style={{ marginTop: 0 }}>
            <button className="btn" onClick={() => onSelfMark(true)}>
              <Check size={16} /> I had it
            </button>
            <button className="btn" onClick={() => onSelfMark(false)}>
              <X size={16} /> I missed it
            </button>
          </div>
        </div>
      )}
      <div className="kicker">Answer</div>
      <p style={{ marginBottom: 10, whiteSpace: 'pre-wrap' }}>
        <b>
          <MathText text={answerText(q)} />
        </b>
      </p>
      {wrongWhy && <p className="small" style={{ marginBottom: 10 }}>Your choice: <MathText text={wrongWhy} /></p>}
      {q.asks && <p className="small muted" style={{ marginBottom: 8 }}><MathText text={q.asks} /></p>}
      {(q.steps || []).map((s: any, i: number) => (
        <p key={i} className="small" style={{ marginBottom: 6 }}>
          <b>{typeof s === 'string' ? `${i + 1}.` : s.title || `${i + 1}.`}</b> <MathText text={typeof s === 'string' ? s : [s.text, s.math].filter(Boolean).join(' ')} />
        </p>
      ))}
      {q.final?.text && <p className="small" style={{ marginBottom: 8 }}><MathText text={q.final.text} /></p>}
      {q.explain && (
        <p className="small" style={{ marginBottom: 6, color: 'var(--text-2)' }}>
          <MathText text={q.explain} />
        </p>
      )}
      {(dunno || given.right === false) && <Teach m={m} q={q} code={code} given={given} />}
    </div>
  );
}

function Stream({ m, courseId, code, onClose }: { m: Model; courseId: string; code: string; onClose(): void }) {
  const questions = useMemo(() => setsOf(m.feed).filter((s) => s.code === code).flatMap((s) => s.questions), []);
  const detail = m.details.find((d) => d.code === code);
  const queue = useMemo(() => {
    // (One copy of a question asked in two sets.)
    const seen = new Set<string>();
    const list = questions.filter((q) => !seen.has(q.k) && !!seen.add(q.k));
    return createQueue(list, { history: historyOf(m.feed), chapters: (detail?.chapters || []).map((c) => c.label), progression: true });
  }, []);
  const [cur, setCur] = useState<Served<Question> | null>(() => queue.next());
  const [given, setGiven] = useState<Given | null>(null);
  const [n, setN] = useState({ seen: 0, right: 0 });
  const log = useRef<([string, boolean | null] | [string, boolean | null, 'r'])[]>([]);
  const flush = () => {
    saveAnswers(courseId, log.current);
    log.current = [];
  };
  useEffect(() => flush, []);
  const record = (ok: boolean | null) => {
    if (!cur) return;
    queue.answer(cur, ok);
    log.current.push(cur.relearn ? [cur.item.k, ok, 'r'] : [cur.item.k, ok]);
    if (log.current.length >= 10) flush();
    setN((x) => ({ seen: x.seen + 1, right: x.right + (ok ? 1 : 0) }));
  };
  const done = (g: Given) => {
    setGiven(g);
    if ('dunno' in g) record(false);
    else if (g.right != null) record(g.right);
  };
  const next = () => {
    setGiven(null);
    setCur(queue.next());
  };
  const q = cur?.item;
  return (
    <Screen title={`Study ${code}`} sub={`${n.seen} answered${n.seen ? ` · ${n.right} right` : ''}${queue.current() ? ` · ${queue.current()}` : ''}`} onClose={() => (flush(), onClose())}>
      {!q ? (
        <Empty title="No questions">This class has no practice questions yet.</Empty>
      ) : (
        <>
          <div className="card">
            <div className="kicker">{[q.chapter, q.topic, cur!.relearn ? 'Again' : ''].filter(Boolean).join(' · ')}</div>
            <p style={{ font: 'var(--t-subtitle)', fontWeight: 500, marginBottom: 14, whiteSpace: 'pre-wrap' }}>
              <MathText text={q.q} />
            </p>
            {!given ? <Answer key={`${q.k}-${cur!.at}`} q={q} onDone={done} /> : <Feedback m={m} q={q} code={code} given={given} onSelfMark={(ok) => (record(ok), setGiven({ value: (given as any).value, right: ok }))} />}
          </div>
          {given && !('value' in given && given.right == null) && (
            <button className="btn primary block" onClick={next}>
              Next question
            </button>
          )}
        </>
      )}
    </Screen>
  );
}

function Cards({ m, setId, onClose }: { m: Model; setId: string; onClose(): void }) {
  const set = useMemo(() => setsOf(m.feed).find((s) => s.entry.id === setId), []);
  const [known, setKnownState] = useState(() => knownOf(m.feed, setId));
  const cards: Card[] = set?.cards || [];
  const [order, setOrder] = useState(() => cards.filter((c) => !known.has(c.k)).concat(cards.filter((c) => known.has(c.k))));
  const [i, setI] = useState(0);
  const [flip, setFlip] = useState(false);
  const c = order[i];
  const mark = (ok: boolean) => {
    const next = new Set(known);
    if (ok) next.add(c.k);
    else next.delete(c.k);
    setKnownState(next);
    setKnown(m.feed, setId, [...next]);
    setFlip(false);
    if (i + 1 < order.length) setI(i + 1);
    else {
      setOrder(cards.filter((x) => !next.has(x.k)));
      setI(0);
    }
  };
  return (
    <Screen title={set?.entry.title || 'Flashcards'} sub={`${known.size} of ${cards.length} known`} onClose={onClose}>
      {!c ? (
        <Empty title="All known">Every card in this set is marked known.</Empty>
      ) : (
        <>
          <button className="card study-card" onClick={() => setFlip(!flip)}>
            <span className="kicker">{flip ? 'Back' : 'Front'} · {i + 1} of {order.length}</span>
            <span className="study-card-text">
              <MathText text={flip ? c.back : c.front} />
            </span>
            {!flip && <span className="small muted">Tap to turn over</span>}
          </button>
          {flip && (
            <div className="grid2">
              <button className="btn" onClick={() => mark(false)}>
                Still learning
              </button>
              <button className="btn primary" onClick={() => mark(true)}>
                I know it
              </button>
            </div>
          )}
        </>
      )}
    </Screen>
  );
}
