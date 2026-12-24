// A background job's line in the chat (core/chat/jobLines.ts; docs/contracts/stage10.md): its title and where it
// stands, what it is doing this second under it, its question with the choices as buttons (typing in the message box
// answers it too), its result, and a small stop while it is going. A click on the title shows what it has reported.
import { useState } from 'react';
import { Check, AlertCircle, Square, Pause, ChevronRight } from 'lucide-react';
import type { ChatItem } from './store';
import { answerJob, jobReports, stopJob } from './jobLines';

const at = (ms?: number | null) => (ms ? new Date(ms).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }) : '');

export function JobLine({ it }: { it: ChatItem }) {
  const j = it.job;
  const [reports, setReports] = useState<string[] | null>(null);
  if (!j) return null;
  const going = j.state === 'running' || j.state === 'queued' || j.state === 'paused';
  const asking = j.state === 'running' && j.waiting && !!j.question;
  const note =
    j.state === 'running'
      ? j.waiting
        ? 'Waiting for your answer'
        : j.line
      : j.state === 'queued'
        ? `Waiting to start${j.why ? `: ${j.why}` : ''}`
        : j.state === 'paused'
          ? `Paused: ${j.why || ''}${j.resumeAt ? ` Carries on about ${at(j.resumeAt)}.` : ''}`
          : j.state === 'failed'
            ? j.error || 'It failed.'
            : j.state === 'stopped'
              ? 'Stopped'
              : '';
  const toggle = async () => setReports(reports ? null : await jobReports(j.id));
  return (
    <div className={`as-step as-job ${j.state === 'done' ? 'ok' : j.state === 'failed' ? 'bad' : ''} ${asking ? 'asks' : ''}`} data-job={j.id} data-testid="job-line">
      <div className="as-step-head as-job-head" title={note}>
        {j.state === 'running' ? <span className={`dot-pulse ${asking ? 'need' : ''}`} /> : j.state === 'done' ? <Check size={13} /> : j.state === 'failed' ? <AlertCircle size={13} /> : j.state === 'stopped' ? <Square size={11} /> : <Pause size={12} />}
        <button className="as-job-title" onClick={toggle} title="What it has reported so far">
          <span className="as-step-name">{it.text}</span>
          <ChevronRight size={12} className={`chev ${reports ? 'open' : ''}`} />
        </button>
        {note && <span className={j.state === 'failed' ? 'as-step-err' : 'as-job-note'}>{note}</span>}
        {going && (
          <button className="icon-btn sm as-job-stop" title="Stop this job" aria-label="Stop this job" onClick={() => void stopJob(j.id)}>
            <Square size={10} />
          </button>
        )}
      </div>
      {j.state === 'running' && !j.waiting && j.activity && <div className="as-job-activity">{j.activity}</div>}
      {reports && <div className="as-job-reports">{reports.length ? reports.map((r, i) => <div key={i}>{r}</div>) : 'Nothing reported yet.'}</div>}
      {asking && (
        <div className="as-job-say" data-testid="job-question">
          {j.question}
          {!!j.options?.length && (
            <div className="as-job-choices">
              {j.options.map((o) => (
                <button key={o} className="btn sm" onClick={() => void answerJob(j.id, o)}>
                  {o}
                </button>
              ))}
            </div>
          )}
        </div>
      )}
      {j.state === 'done' && j.result && <div className="as-job-say">{j.result}</div>}
    </div>
  );
}
