// The Start card in the chat (packs/pipelines/lib/startCard.ts): what the AI wants to start, a pipeline run with its estimate
// or a research run with its topic and angles, and the button that starts it. Nothing starts until the person clicks
// Start; the AI can only put the card here. Quiet like a question card: part of the conversation, not a popup.
import { Check, Play } from 'lucide-react';
import type { ChatItem } from '../../../src/core/packs/api/assistantStore';
import { answerStart, startWaiting } from '../lib/startCard';
import './startCard.css';

export function StartCard({ it, tabId }: { it: ChatItem; tabId: string }) {
  const s = it.start;
  if (!s) return null;
  const open = s.state === 'waiting' && startWaiting(it.id);
  return (
    <div className={`as-ask as-start ${open ? '' : 'done'}`} role="group" aria-label={s.kind === 'research' ? 'A research run to start' : 'A run to start'} data-testid="start-card">
      <p className="as-ask-q">{s.title}</p>
      {!!s.lines.length && (
        <ul className="as-start-lines">
          {s.lines.map((l, i) => (
            <li key={i}>{l}</li>
          ))}
        </ul>
      )}
      {s.note && <p className="as-start-note">{s.note}</p>}
      {open ? (
        <div className="as-start-actions">
          <button className="btn primary sm" onClick={(e) => answerStart(tabId, it.id, 'start', e.nativeEvent.isTrusted)}>
            <Play size={13} /> {s.kind === 'research' ? 'Start the research' : 'Start the run'}
          </button>
          <button className="as-ask-skip" onClick={() => answerStart(tabId, it.id, 'cancel', true)}>
            Not now
          </button>
        </div>
      ) : (
        <p className="as-ask-a">
          {s.state === 'started' ? (
            <>
              <Check size={13} /> Started
            </>
          ) : s.state === 'cancelled' ? (
            'Not started'
          ) : (
            'Not started (the card wasn’t answered)'
          )}
        </p>
      )}
    </div>
  );
}
