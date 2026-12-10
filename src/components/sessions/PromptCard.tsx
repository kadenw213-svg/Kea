// A permission prompt from a running Claude Code session, as a card: what it wants to do, then Allow, Allow always
// (Claude Code's own suggested rule, saved in its settings) or Deny. Kea never answers one by itself.
import { useState } from 'react';
import { ShieldQuestion } from 'lucide-react';
import { sessionsApi, type Run, type RunPrompt, CLI_NAME } from '../../lib/sessions';
import { toast } from '../../store';

export function PromptCard({ run, prompt, compact, onOpen }: { run: Run; prompt: RunPrompt; compact?: boolean; onOpen?: () => void }) {
  const [busy, setBusy] = useState(false);
  const [more, setMore] = useState(false);
  const answer = async (d: 'allow' | 'always' | 'deny') => {
    setBusy(true);
    try {
      await sessionsApi.answer(run.id, prompt.requestId, d);
    } catch (err: any) {
      toast(String(err?.message || err), 'error');
      setBusy(false);
    }
  };
  return (
    <div className="ss-prompt" role="alertdialog" aria-label={`${CLI_NAME[run.cli]} asks to use ${prompt.tool}`} data-testid="session-prompt">
      <div className="ss-prompt-head">
        <ShieldQuestion size={16} />
        <span>
          <b>{CLI_NAME[run.cli]}</b> asks to use <b>{prompt.tool}</b>
          {compact && run.name ? <span className="muted"> in “{run.name}”</span> : null}
        </span>
      </div>
      {prompt.summary && <code className="ss-prompt-what">{prompt.summary}</code>}
      {prompt.reason && <div className="muted ss-small">{prompt.reason}</div>}
      {more && <pre className="ss-pre">{prompt.detail}</pre>}
      <div className="ss-prompt-btns">
        <button className="btn sm primary" disabled={busy} onClick={() => answer('allow')}>
          Allow
        </button>
        {prompt.suggestions.length > 0 && (
          <button className="btn sm" disabled={busy} onClick={() => answer('always')} title="Claude Code saves this as an allow rule in its own settings, as it does when you pick “don’t ask again” in a terminal.">
            Allow always
          </button>
        )}
        <button className="btn sm" disabled={busy} onClick={() => answer('deny')}>
          Deny
        </button>
        <span className="ss-fill" />
        <button className="link-btn ss-small" onClick={() => setMore(!more)}>
          {more ? 'Less' : 'Details'}
        </button>
        {onOpen && (
          <button className="link-btn ss-small" onClick={onOpen}>
            Open
          </button>
        )}
      </div>
    </div>
  );
}
