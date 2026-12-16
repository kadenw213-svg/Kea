// "Teach me this" as a plain chat (src/lib/teachChat.ts, electron/scholar/chunks.cjs). It is the AI sidebar's chat with
// nothing added: Kea's messages are the teaching, written live (Kea 0.179: each one when the student gets to it, shown
// as it is written, never ahead), one multiple-choice question sits between messages, and the box at the bottom is
// only for the student's own questions.
//   - Right opens the next message. A miss crosses that choice out and Kea says "Not quite" with a hint. A second miss
//     marks the answer, Kea says why in one line, and the lesson waits for Continue.
//   - A message that fails one of Kea's serious checks is written again in its place, once, without a word; if that
//     fails too the lesson goes on to the next point. There is no "Try again" for it (only when Kea's AI can't be
//     reached at all).
//   - Opening the lesson again picks up where the student stopped: what they read and answered is shown, scrolled to
//     the stop. "Start over" is in the ⋯ menu.
//   - The questions never count. Finishing the lesson is the one thing recorded (the idea is Learning).
//   - The panel wears the sidebar's own classes (ai.css, assistant.css) and one small block of its own (teach.css).
import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowUp, Check, MoreHorizontal, RotateCcw, X } from 'lucide-react';
import { api } from '../../lib/api';
import { uid } from '../../lib/util';
import { useSettings } from '../../lib/settings';
import { answerName, askSection, canTry, finished, openQuestion, placeOf, questionOf, questionState, shownCount, type TeachAsk, type TeachQuestion, type TeachSection, type TeachTarget, type TeachTries, type TeachTry } from '../../lib/teachChat';
import { MenuButton } from '../Popover';
import { LessonText } from './lesson/LessonText';
import type { TutorResult, TutorTarget } from './Tutor';
import '../../styles/ai.css';
import '../../styles/assistant.css';
import '../../styles/teach.css';
import '../../styles/conceptBar.css';

export const TEACH_MIN = 340;
export const TEACH_MAX = 760;

/** Drag a side panel's left edge: its width (study.teachWidth), kept apart from the AI sidebar's. The lesson and the
 *  Encyclopedia share it (Kea 0.181). */
export function startTeachResize(e: React.PointerEvent, el: HTMLElement | null) {
  e.preventDefault();
  const startX = e.clientX;
  const startW = el?.getBoundingClientRect().width || 480;
  document.body.classList.add('col-resizing');
  const move = (ev: PointerEvent) => useSettings.getState().set({ 'study.teachWidth': Math.round(Math.min(TEACH_MAX, Math.max(TEACH_MIN, startW + (startX - ev.clientX)))) });
  const up = () => {
    document.body.classList.remove('col-resizing');
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
  };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
}
const NO_HINT = 'Read the message above once more, then try again.';
const NOT_WRITTEN = 'Kea couldn’t write this just now. Try again.';
const NOT_ANSWERED = 'Kea couldn’t answer just now. Try again.';

/** What follows a section's question in the chat, in the order it happened. */
type Entry = { id: string; kind: 'hint' } | { id: string; kind: 'answer' } | { id: string; kind: 'ask'; q: string; a: string; pending?: boolean; error?: string };

/** The section's question: the sidebar's question card, its choices one to a row. */
function Question({ n, q, tries, onTry }: { n: number; q: TeachQuestion; tries: TeachTry[]; onTry(t: TeachTry): void }) {
  const st = questionState(q, tries);
  const [typed, setTyped] = useState('');
  const done = st.status !== 'open';
  return (
    <div className={`as-ask teach-q ${done ? 'done' : ''}`} role="group" aria-label="Question" data-question={n} data-status={st.status}>
      <LessonText bare className="as-ask-q" text={q.q} />
      {q.type === 'blank' ? (
        done ? (
          <p className="as-ask-a">
            <Check size={13} /> {q.accept[0] || ''}
          </p>
        ) : (
          <form
            className="as-ask-box"
            onSubmit={(e) => {
              e.preventDefault();
              if (!typed.trim()) return;
              onTry({ typed });
              setTyped('');
            }}
          >
            <input className="input sm" value={typed} placeholder="Type your answer" aria-label="Your answer" onChange={(e) => setTyped(e.target.value)} onKeyDown={(e) => e.stopPropagation()} />
            <button className="icon-btn sm" type="submit" title="Send (Enter)" aria-label="Send" disabled={!typed.trim()}>
              <ArrowUp size={15} />
            </button>
          </form>
        )
      ) : (
        <div className="as-ask-choices">
          {q.choices.map((ch, j) => {
            const right = st.reveal && j === q.answer;
            const missed = st.crossed.includes(j);
            return (
              <button key={j} className={`as-ask-choice ${right ? 'right' : ''} ${missed ? 'missed' : ''}`} disabled={done || missed} onClick={() => onTry({ picked: j })}>
                <b>{String.fromCharCode(65 + j)}</b>
                <LessonText bare className="teach-choice" text={ch} />
                {right && <Check size={14} />}
                {missed && <X size={14} />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

/**
 * The panel. `res`: null while the lesson opens. `stage`: what Kea is doing meanwhile. `onRetry`: open it again.
 * The host gives the panel its place and width (an `aside.teach-side`); everything inside is here.
 */
export function TeachChat({ target, res, stage, onRetry, onClose, closeLabel, onFinished }: { target: TutorTarget; res: TutorResult | null; stage?: string; onRetry(): void; onClose(): void; closeLabel?: string; onFinished?(): void }) {
  const first = res?.chunked || null;
  const concept = res?.concept || null;
  const id = useMemo(() => uid(), []);
  const ct: TeachTarget | null = useMemo(() => (concept ? { code: concept.code, chapter: concept.chapter, conceptId: concept.id, ...(target.hide && target.question ? { hide: true, question: target.question } : {}), ...(first?.legacy ? { legacy: true } : {}) } : null), [concept?.code, concept?.chapter, concept?.id, first?.legacy]);
  const [chunks, setChunks] = useState<(TeachSection | null)[]>([]);
  // A section being written: its reading so far.
  const [live, setLive] = useState<Record<number, { text: string; done: boolean }>>({});
  const [errs, setErrs] = useState<Record<number, string>>({});
  const [again, setAgain] = useState(0);
  const [held, setHeld] = useState<string[]>([]);
  const [tries, setTries] = useState<TeachTries>({});
  const [continued, setContinued] = useState<number[]>([]);
  // Messages Kea couldn't write to its own checks (or that were answered on another computer): passed by.
  const [skipped, setSkipped] = useState<number[]>([]);
  const [ready, setReady] = useState(false);
  const [log, setLog] = useState<Record<number, Entry[]>>({});
  const [text, setText] = useState('');
  // The student's question being answered, and one waiting for its section to finish arriving.
  const [asking, setAsking] = useState<{ n: number; id: string } | null>(null);
  const [queued, setQueued] = useState<{ n: number; id: string; q: string } | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  const askingRef = useRef(asking);
  askingRef.current = asking;

  // The lesson opened: the messages the student already got, where they stopped, and what they asked before.
  useEffect(() => {
    if (!first) return;
    setChunks(first.chunks);
    setHeld(first.held || []);
    setTries(first.place?.tries || {});
    setContinued(first.place?.continued || []);
    setSkipped(first.place?.skipped || []);
    setReady(true);
    const old: Record<number, Entry[]> = {};
    // (What Kea said about the tries made before: the hint after one miss, the answer and its why after two.)
    for (const [n, list] of Object.entries(first.place?.tries || {})) {
      const s = first.chunks[Number(n)];
      const q = s ? questionOf(s, first.held || []) : null;
      const st = q ? questionState(q, list) : null;
      if (st?.status === 'shown') old[Number(n)] = [{ id: uid(), kind: 'answer' }];
      else if (st?.status === 'open' && st.misses > 0) old[Number(n)] = [{ id: uid(), kind: 'hint' }];
    }
    for (const [n, asks] of Object.entries(first.asks || {})) old[Number(n)] = [...(old[Number(n)] || []), ...(asks as TeachAsk[]).map((x): Entry => ({ id: uid(), kind: 'ask', q: x.q, a: x.a }))];
    setLog(old);
  }, [first]);

  useEffect(() => {
    return api.scholar.onLesson?.((m) => {
      if (m.id !== id) return;
      if (m.ask) {
        const cur = askingRef.current;
        if (cur && cur.n === m.ask.n) setLog((x) => ({ ...x, [cur.n]: (x[cur.n] || []).map((e) => (e.id === cur.id && e.kind === 'ask' ? { ...e, a: m.ask!.text } : e)) }));
      }
      const ev = m.chunk;
      if (!ev) return;
      if (ev.chunk) setChunks((l) => l.map((c, i) => (i === ev.n ? ev.chunk! : c)));
      // (It failed a serious check and is being written again, quietly: what was shown goes, the new one streams in its place.)
      else if (ev.rewrite) setLive((x) => ({ ...x, [ev.n]: { text: '', done: false } }));
      else if (ev.reading != null) setLive((x) => ({ ...x, [ev.n]: { text: ev.reading!, done: !!ev.done } }));
    });
  }, [id]);

  const shown = first ? shownCount(chunks, tries, held, continued, skipped) : 0;
  const cur = shown - 1;
  // (After the last section there is nothing to continue to: its question settled either way ends the lesson.)
  const last = chunks.length - 1;
  const lastQ = last >= 0 && chunks[last] ? questionOf(chunks[last]!, held) : null;
  const over = !!first && finished(chunks, tries, held, lastQ && questionState(lastQ, tries[last] || []).status === 'shown' ? [...continued, last] : continued, skipped);

  // Where the student is, saved as it changes (never an answer that counts): the lesson opens here next time.
  const keep = (n: number, t: TeachTries = tries, c: number[] = continued, k: number[] = skipped) => {
    if (ct && api.scholar.chunkPlace) void api.scholar.chunkPlace(ct, n, placeOf(n, chunks, t, held, c, k)).catch(() => {});
  };
  // The lesson is finished: saved once (the idea is Learning), and the host is told.
  const ended = useRef(false);
  useEffect(() => {
    if (!over || ended.current || !ct) return;
    ended.current = true;
    void api.scholar.chunkPlace?.(ct, -1, { finished: true }).catch(() => {});
    onFinished?.();
  }, [over, ct]);

  // The student is on message `cur`: it is written now when it isn't there. Nothing is written ahead of them.
  useEffect(() => {
    if (!ct || !ready || cur < 0 || ct.legacy || !api.scholar.chunkAt || skipped.includes(cur)) return;
    let on = true;
    setErrs((x) => ({ ...x, [cur]: '' }));
    api.scholar
      .chunkAt(id, ct, cur)
      .then((r) => {
        if (!on) return;
        if (r?.chunk) {
          setChunks((l) => l.map((c, i) => (i === cur ? r.chunk! : c)));
          if (r.held?.length) setHeld((h) => [...new Set([...h, ...r.held!])]);
        } else if (r?.skipped) {
          // (Written twice and still not fit to show: passed by, and the next point opens. Nobody is stuck here.)
          const next = skipped.includes(cur) ? skipped : [...skipped, cur];
          setLive((x) => ({ ...x, [cur]: { text: '', done: false } }));
          setSkipped(next);
          keep(cur, tries, continued, next);
        } else setErrs((x) => ({ ...x, [cur]: r?.error || NOT_WRITTEN }));
      })
      .catch((e) => on && setErrs((x) => ({ ...x, [cur]: String(e?.message || e) })));
    return () => {
      on = false;
    };
  }, [cur, again, ct, ready]);

  // A new message starts at the top of the panel; a hint, an answer or a reply is brought into view, no further.
  // (Opened again part way through: straight to where the student stopped, without the glide.)
  const seen = useRef(0);
  useEffect(() => {
    if (shown > seen.current && (seen.current > 0 || shown > 1)) list.current?.querySelector(`[data-section="${shown - 1}"]`)?.scrollIntoView({ block: 'start', behavior: seen.current > 0 ? 'smooth' : 'auto' });
    seen.current = shown;
  }, [shown]);
  const entries = Object.values(log).reduce((a, l) => a + l.length, 0);
  const told = useRef(0);
  useEffect(() => {
    if (entries > told.current) [...(list.current?.querySelectorAll('[data-entry]') || [])].pop()?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    told.current = entries;
  }, [entries]);
  useEffect(() => {
    if (over) list.current?.querySelector('[data-end]')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [over]);

  // A display equation never shrinks under three quarters of its size: past that it scrolls inside its own box.
  useEffect(() => {
    const el = list.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const fit = () => {
      for (const svg of el.querySelectorAll<SVGElement>('.tx.display svg')) {
        const ex = parseFloat(svg.getAttribute('width') || '');
        const natural = Number.isFinite(ex) ? ex * parseFloat(getComputedStyle(svg).fontSize) * 0.5 : 0;
        svg.style.minWidth = natural ? `${Math.round(natural * 0.75)}px` : '';
      }
    };
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    const mo = new MutationObserver(fit);
    mo.observe(el, { childList: true, subtree: true });
    fit();
    return () => {
      ro.disconnect();
      mo.disconnect();
    };
  }, [!!first]);

  const add = (n: number, e: Entry) => setLog((x) => ({ ...x, [n]: [...(x[n] || []), e] }));
  const tryIt = (n: number, t: TeachTry) => {
    const s = chunks[n];
    const q = s ? questionOf(s, held) : null;
    if (!q || !canTry(q, tries[n] || [], t)) return;
    const next = [...(tries[n] || []), t];
    setTries((x) => ({ ...x, [n]: next }));
    keep(n, { ...tries, [n]: next });
    const st = questionState(q, next);
    if (st.status === 'open') add(n, { id: uid(), kind: 'hint' });
    else if (st.status === 'shown') add(n, { id: uid(), kind: 'answer' });
  };

  // The chat box: the student's own question on the section in front of them.
  const run = (n: number, entry: string, q: string) => {
    if (!ct || !api.scholar.chunkAsk) return;
    setAsking({ n, id: entry });
    const settle = (patch: { a?: string; error?: string }) => setLog((x) => ({ ...x, [n]: (x[n] || []).map((e) => (e.id === entry && e.kind === 'ask' ? { ...e, pending: false, ...patch } : e)) }));
    api.scholar
      .chunkAsk(id, ct, n, q, openQuestion(chunks[n], tries, held))
      .then((r) => settle(r?.answer ? { a: r.answer } : { a: '', error: r?.error || NOT_ANSWERED }))
      .catch((e) => settle({ a: '', error: String(e?.message || e) }))
      .finally(() => setAsking(null));
  };
  const send = () => {
    const q = text.trim();
    // (About the message in front of them; when that one was passed by, the last one that is there.)
    const at = cur >= 0 && !chunks[cur] && skipped.includes(cur) ? askSection(chunks, shown) : cur;
    if (!q || asking || queued || at < 0) return;
    setText('');
    if (box.current) box.current.style.height = '';
    const entry = uid();
    add(at, { id: entry, kind: 'ask', q, a: '', pending: true });
    // (Asked while the section is still arriving: answered once it is whole.)
    if (chunks[at]) run(at, entry, q);
    else setQueued({ n: at, id: entry, q });
  };
  useEffect(() => {
    if (!queued || asking || !chunks[queued.n]) return;
    setQueued(null);
    run(queued.n, queued.id, queued.q);
  }, [queued, asking, chunks]);

  // A to D (or 1 to 4) pick a choice of the open question, when the keys aren't going into a box.
  const onKey = (e: React.KeyboardEvent) => {
    const el = e.target as HTMLElement;
    if (el.tagName === 'TEXTAREA' || el.tagName === 'INPUT' || e.ctrlKey || e.metaKey || e.altKey) return;
    const s = cur >= 0 ? chunks[cur] : null;
    const q = s ? questionOf(s, held) : null;
    if (!q || q.type === 'blank') return;
    const j = /^[a-d]$/i.test(e.key) ? e.key.toLowerCase().charCodeAt(0) - 97 : /^[1-4]$/.test(e.key) ? Number(e.key) - 1 : -1;
    if (j < 0 || !canTry(q, tries[cur] || [], { picked: j })) return;
    e.preventDefault();
    e.stopPropagation();
    tryIt(cur, { picked: j });
  };

  const startResize = (e: React.PointerEvent) => startTeachResize(e, root.current);

  const goOn = (n: number) => {
    const next = [...continued, n];
    setContinued(next);
    keep(n, tries, next);
  };
  // "Start over" (the ⋯ menu): the place and the student's own questions are cleared, and the lesson opens at its start.
  const startOver = () => {
    if (!ct || !api.scholar.chunkStartOver) return onRetry();
    void api.scholar.chunkStartOver(ct).then(onRetry, onRetry);
  };

  const name = concept?.name || target.name || 'Teach me this';
  const writing = (n: number) => (
    <div className="ai-status" role="status" aria-label="Writing">
      <span className="dot-pulse" /> {!n && stage === 'map' ? 'Finding this idea in your chapter…' : 'Writing…'}
    </div>
  );
  return (
    <div className="teach-chat" ref={root} tabIndex={-1} aria-label="Teach me this" onKeyDown={onKey}>
      <div className="ai-resize" title="Drag to resize" onPointerDown={startResize} onDoubleClick={() => useSettings.getState().set({ 'study.teachWidth': 0 })} />
      <div className="ai-head as-head">
        <b>{name}</b>
        {first && (
          <MenuButton
            align="right"
            title="More"
            button={() => (
              <button className="icon-btn sm" aria-label="More">
                <MoreHorizontal size={15} />
              </button>
            )}
          >
            {(close) => (
              <button className="menu-item" onClick={() => (close(), startOver())}>
                <RotateCcw size={15} /> Start over
              </button>
            )}
          </MenuButton>
        )}
        <button className="icon-btn sm" onClick={onClose} title="Close the lesson">
          <X size={15} />
        </button>
      </div>
      {/* This lesson's own bar (Kea 0.182): a part per message, green as each is passed; all green, the lesson is done. */}
      {first && chunks.length > 0 && (
        <div className="tc-progress" role="progressbar" aria-label="This lesson" aria-valuemin={0} aria-valuemax={chunks.length} aria-valuenow={over ? chunks.length : Math.max(0, cur)}>
          <span className="tc-progress-bar">
            {chunks.map((_c, n) => (
              <span key={n} className={`tc-progress-seg ${over || n < cur ? 'done' : n === cur ? 'on' : ''}`} />
            ))}
          </span>
          <span className="tc-progress-words">{over ? 'Lesson done' : `Part ${Math.max(1, cur + 1)} of ${chunks.length}`}</span>
        </div>
      )}
      <div className="ai-list as-list" ref={list}>
        {!res && writing(0)}
        {res && !first && (
          <div className="ai-msg error">
            <div className="ai-md teach-md">
              <p>{res.error || 'Kea couldn’t open this lesson just now. Close it and choose Teach me this again in a moment.'}</p>
              {!res.offline && (
                <button className="btn sm" onClick={onRetry}>
                  <RotateCcw size={13} /> Try again
                </button>
              )}
            </div>
          </div>
        )}
        {first &&
          chunks.slice(0, shown).map((s, n) => {
            // (A message passed by: nothing of it is shown.)
            if (!s && skipped.includes(n)) return null;
            const q = s ? questionOf(s, held) : null;
            const st = q ? questionState(q, tries[n] || []) : null;
            return (
              <div className="teach-section" key={n} data-section={n}>
                {s ? (
                  <div className="ai-msg assistant">
                    <LessonText bare className="ai-md teach-md" text={s.reading} />
                  </div>
                ) : live[n]?.text ? (
                  <div className="ai-msg assistant" data-live>
                    <LessonText bare className="ai-md teach-md" text={live[n].text} />
                  </div>
                ) : errs[n] ? null : (
                  writing(n)
                )}
                {!s && errs[n] && (
                  <div className="ai-msg error">
                    <div className="ai-md teach-md">
                      <p>{errs[n]}</p>
                      <button className="btn sm" onClick={() => setAgain((x) => x + 1)}>
                        <RotateCcw size={13} /> Try again
                      </button>
                    </div>
                  </div>
                )}
                {/* (The reading is whole and its question is being checked: the same quiet dot, no words.) */}
                {!s && !errs[n] && live[n]?.done && (
                  <div className="ai-status" role="status" aria-label="Writing the question">
                    <span className="dot-pulse" />
                  </div>
                )}
                {s && q && (
                  <div className="ai-msg assistant">
                    <Question n={n} q={q} tries={tries[n] || []} onTry={(t) => tryIt(n, t)} />
                  </div>
                )}
                {(log[n] || []).map((e) =>
                  e.kind === 'ask' ? (
                    <div className="teach-turn" key={e.id} data-entry="ask">
                      <div className="ai-msg user">
                        <div className="ai-bubble">{e.q}</div>
                      </div>
                      {e.error ? (
                        <div className="ai-msg error">
                          <div className="ai-md teach-md">
                            <p>{e.error}</p>
                          </div>
                        </div>
                      ) : e.a ? (
                        <div className="ai-msg assistant">
                          <LessonText bare className="ai-md teach-md" text={e.a} />
                        </div>
                      ) : (
                        <div className="ai-status" role="status" aria-label="Answering">
                          <span className="dot-pulse" />
                        </div>
                      )}
                    </div>
                  ) : !q ? null : e.kind === 'hint' ? (
                    <div className="ai-msg assistant" key={e.id} data-entry="hint">
                      <LessonText bare className="ai-md teach-md" text={`**Not quite.** ${q.hint || NO_HINT}`} />
                    </div>
                  ) : (
                    <div className="ai-msg assistant" key={e.id} data-entry="answer">
                      <LessonText bare className="ai-md teach-md" text={`**The answer is ${answerName(q)}.** ${q.why}`} />
                      {st?.status === 'shown' && n < last && !continued.includes(n) && (
                        <button className="btn sm teach-go" onClick={() => goOn(n)}>
                          Continue
                        </button>
                      )}
                    </div>
                  )
                )}
              </div>
            );
          })}
        {over && (
          <div className="ai-msg assistant" data-end>
            <div className="ai-md teach-md">
              <p>
                That’s all of <em>{name}</em>.
              </p>
            </div>
            <button
              className="btn primary sm teach-go"
              onClick={onClose}
            >
              {closeLabel || (target.k ? 'Back to the question' : 'Done')}
            </button>
          </div>
        )}
      </div>
      <div className="ai-composer">
        <textarea
          ref={box}
          rows={1}
          value={text}
          maxLength={600}
          placeholder="Ask about this"
          aria-label="Ask about this"
          disabled={!first}
          onChange={(e) => {
            setText(e.target.value);
            e.target.style.height = 'auto';
            e.target.style.height = `${e.target.scrollHeight}px`;
          }}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              send();
            }
          }}
        />
        <button className="ai-send" title="Send (Enter)" aria-label="Send" disabled={!text.trim() || !!asking || !!queued || !first} onClick={send}>
          <ArrowUp size={17} />
        </button>
      </div>
    </div>
  );
}
