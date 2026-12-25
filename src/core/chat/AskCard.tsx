// A question the AI asked in the chat (ask_person, lib/askPerson.ts): the question, a few choices to click, and an
// answer box. Quiet on purpose: it reads like part of the conversation, not a popup. The message box below answers it
// too, so the person can just type.
import { useState } from 'react';
import { ArrowUp, Check } from 'lucide-react';
import type { ChatItem } from './store';
import { answerAsk } from '../../lib/askPerson';
import { ConnectCard } from './ConnectCard';
import { PurchaseCard } from '../pay/PurchaseCard';

export function AskCard({ it, tabId }: { it: ChatItem; tabId: string }) {
  const a = it.ask;
  const [text, setText] = useState('');
  if (!a) return null;
  if (a.connect) return <ConnectCard it={it} tabId={tabId} />;
  if (a.purchase) return <PurchaseCard id={a.purchase} ended={a.state !== 'waiting' ? a.answer || 'Not bought' : undefined} />;
  if (a.questions) return <AskMany it={it} tabId={tabId} />;
  if (a.state !== 'waiting')
    return (
      <div className="as-ask done">
        <p className="as-ask-q">{a.question}</p>
        <p className="as-ask-a">
          {a.state === 'answered' ? (
            <>
              <Check size={13} /> {a.answer}
            </>
          ) : (
            'Skipped'
          )}
        </p>
      </div>
    );
  const send = () => text.trim() && answerAsk(tabId, it.id, text.trim());
  return (
    <div className="as-ask" role="group" aria-label="A question for you">
      <p className="as-ask-q">{a.question}</p>
      {!!a.choices?.length && (
        <div className="as-ask-choices">
          {a.choices.map((c) => (
            <button key={c} className="as-ask-choice" onClick={() => answerAsk(tabId, it.id, c)}>
              {c}
            </button>
          ))}
        </div>
      )}
      {!a.choicesOnly && (
        <div className="as-ask-box">
          <input
            className="input sm"
            autoFocus
            value={text}
            placeholder={a.placeholder || 'Type your answer'}
            aria-label="Your answer"
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                send();
              }
            }}
          />
          <button className="icon-btn sm" title="Send (Enter)" aria-label="Send" disabled={!text.trim()} onClick={send}>
            <ArrowUp size={15} />
          </button>
        </div>
      )}
      <button className="as-ask-skip" onClick={() => answerAsk(tabId, it.id, null)}>
        Skip
      </button>
    </div>
  );
}

/** Two or three questions together: each with its choices and box, one Send for all (Skip leaves a question out). */
function AskMany({ it, tabId }: { it: ChatItem; tabId: string }) {
  const a = it.ask!;
  const qs = a.questions!;
  const [vals, setVals] = useState<string[]>(() => qs.map(() => ''));
  const set = (i: number, v: string) => setVals((x) => x.map((y, j) => (j === i ? v : y)));
  if (a.state !== 'waiting')
    return (
      <div className="as-ask done">
        {qs.map((q, i) => (
          <div key={i} className="as-ask-pair">
            <p className="as-ask-q">{q.question}</p>
            <p className="as-ask-a">{a.answers?.[i] ? <><Check size={13} /> {a.answers[i]}</> : a.state === 'skipped' || !a.answers?.[i] ? 'Skipped' : ''}</p>
          </div>
        ))}
      </div>
    );
  const send = () => answerAsk(tabId, it.id, vals.map((v) => v.trim() || null));
  return (
    <div className="as-ask" role="group" aria-label="Questions for you">
      {qs.map((q, i) => (
        <div key={i} className="as-ask-one">
          <p className="as-ask-q">
            <span className="as-ask-n">{i + 1}</span> {q.question}
          </p>
          {!!q.choices?.length && (
            <div className="as-ask-choices">
              {q.choices.map((c) => (
                <button key={c} className={`as-ask-choice ${vals[i] === c ? 'on' : ''}`} aria-pressed={vals[i] === c} onClick={() => set(i, vals[i] === c ? '' : c)}>
                  {c}
                </button>
              ))}
            </div>
          )}
          {!q.choicesOnly && (
            <input
              className="input sm"
              autoFocus={i === 0}
              value={q.choices?.includes(vals[i]) ? '' : vals[i]}
              placeholder={q.placeholder || (q.choices?.length ? 'Or type your own' : 'Type your answer')}
              aria-label={`Answer ${i + 1}`}
              onChange={(e) => set(i, e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), send())}
            />
          )}
        </div>
      ))}
      <div className="as-ask-actions">
        <button className="btn primary sm" disabled={!vals.some((v) => v.trim())} onClick={send}>
          Send answers
        </button>
        <button className="as-ask-skip" onClick={() => answerAsk(tabId, it.id, null)}>
          Skip, you decide
        </button>
      </div>
    </div>
  );
}
