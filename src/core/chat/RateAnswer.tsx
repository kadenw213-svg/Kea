// Thumbs up or down on one answer or lesson (Kea 0.120, Research): it goes to the Kea account server as a count with a
// reason from a short list, never what was written, so the owner can see which features people find useful before
// making any of them cheaper. Only on Kea's AI. A second press on the same thumb takes it back.
import { useState } from 'react';
import { ThumbsDown, ThumbsUp } from 'lucide-react';
import { api } from '../../lib/api';

const WHY: [string, string][] = [
  ['wrong', 'Wrong'],
  ['missed', 'Missed something'],
  ['off_topic', 'Not what I asked'],
  ['confusing', 'Confusing'],
  ['too_long', 'Too long'],
  ['too_short', 'Too short'],
  ['slow', 'Too slow']
];
// (Remembered for the session, so the thumbs keep their state when the panel redraws.)
const given = new Map<string, { rating: 1 | -1 | 0; reason?: string }>();

export function RateAnswer({ conv, feature }: { conv: string; feature: string }) {
  const [r, setR] = useState(given.get(conv) || { rating: 0 as 1 | -1 | 0 });
  const [asking, setAsking] = useState(false);
  const send = (next: { rating: 1 | -1 | 0; reason?: string }) => {
    given.set(conv, next);
    setR(next);
    api.assistant.rate?.({ conv, feature, ...next }).catch(() => {});
  };
  return (
    <div className="ai-rate">
      <button className={`icon-btn sm ${r.rating === 1 ? 'on' : ''}`} title="Helpful" aria-pressed={r.rating === 1} onClick={() => (setAsking(false), send({ rating: r.rating === 1 ? 0 : 1 }))}>
        <ThumbsUp size={13} />
      </button>
      <button className={`icon-btn sm ${r.rating === -1 ? 'on' : ''}`} title="Not helpful" aria-pressed={r.rating === -1} onClick={() => (r.rating === -1 ? (setAsking(false), send({ rating: 0 })) : (send({ rating: -1 }), setAsking(true)))}>
        <ThumbsDown size={13} />
      </button>
      {asking && (
        <span className="ai-rate-why">
          {WHY.map(([k, label]) => (
            <button key={k} className={`ai-chip sm ${r.reason === k ? 'on' : ''}`} onClick={() => (send({ rating: -1, reason: k }), setAsking(false))}>
              {label}
            </button>
          ))}
        </span>
      )}
      {r.rating === -1 && !asking && r.reason && <span className="muted small">{WHY.find(([k]) => k === r.reason)?.[1]}</span>}
    </div>
  );
}
