// The voice button in the header, on every screen (docs/contracts/stage19.md), and the one card voice ever shows:
// the speech model's one-time download, or why the microphone couldn't start. While voice works there is nothing
// but the lit button: what was said shows in the chat (or is typed where the cursor is).
import { useEffect } from 'react';
import { Download, Loader2, Mic, Pause, Settings2, X } from 'lucide-react';
import { api } from '../../lib/api';
import { formatBytes } from '../../lib/util';
import { openSettings, useSettings } from '../settings';
import { refreshVoiceModels, toggleVoice, turnOff, turnOn, useVoice } from './index';
import { holdKeyLabel } from './text';

/** What the button says, by state (the same words as the buttons in Kea's other windows: electron/core/voice/chip.cjs). */
function titleOf(s: { on: boolean; status: string; mode: string; holding: boolean }, key: string) {
  const hold = key ? `, or hold ${key} and talk` : '';
  if (s.status === 'error') return 'Voice couldn’t start. Click to try again.';
  if (s.status === 'setup') return 'Voice needs a one-time download.';
  if (s.status === 'loading') return 'Voice is starting…';
  if (s.holding) return 'Kea is listening. Let go to send.';
  if (!s.on) return `Voice is off. Click to talk to Kea${hold}. (Ctrl+Alt+V)`;
  if (s.status === 'speaking') return 'Kea is answering. Click to turn voice off.';
  return s.mode === 'type' ? 'Voice is on: Kea types what you say. Click to turn it off. (Ctrl+Alt+V)' : 'Voice is on: say what Kea should do. Click to turn it off. (Ctrl+Alt+V)';
}

export function VoiceButton() {
  const on = useVoice((s) => s.on);
  const status = useVoice((s) => s.status);
  const mode = useVoice((s) => s.mode);
  const holding = useVoice((s) => s.holding);
  // (How loud, in a few steps: the ring breathes with the voice without redrawing at every sample.)
  const level = useVoice((s) => (s.status === 'hearing' ? Math.round(s.level * 4) / 4 : 0));
  const key = useSettings((s) => holdKeyLabel(s.values['voice.hotkey']));
  const look = status === 'error' ? 'error' : status === 'loading' || status === 'setup' ? 'loading' : holding || status === 'hearing' ? 'hearing' : status === 'speaking' ? 'speaking' : on ? 'on' : 'off';
  return (
    <button
      className={`head-btn voice-btn is-${look}`}
      style={{ ['--lvl' as any]: level }}
      title={titleOf({ on, status, mode, holding }, key)}
      aria-label="Voice"
      aria-pressed={on}
      onClick={() => toggleVoice()}
      data-testid="voice-button"
      data-voice={look}
    >
      {status === 'loading' ? <Loader2 size={16} className="spin" /> : <Mic size={16} />}
    </button>
  );
}

/** The one-time download of the speech model, or why voice couldn't start. Nothing otherwise. */
export function VoiceNotice() {
  const status = useVoice((s) => s.status);
  const error = useVoice((s) => s.error);
  const models = useVoice((s) => s.models);
  const modelKey = useSettings((s) => (s.values['voice.model'] as string) || 'base');
  const show = status === 'setup' || status === 'error';
  useEffect(() => {
    if (show) void refreshVoiceModels();
  }, [show]);
  if (!show) return null;
  const m = models.find((x) => x.id === modelKey);
  const dl = m?.download;
  return (
    <div className="voice-panel" role="status" data-testid="voice-notice">
      {status === 'error' ? (
        <div className="voice-setup">
          <div className="voice-title">Voice couldn’t start</div>
          <div className="muted">{error}</div>
          <div className="voice-row">
            <button className="btn sm primary" onClick={() => void turnOn()}>
              Try again
            </button>
          </div>
        </div>
      ) : (
        <div className="voice-setup">
          <div className="voice-title">Voice runs on this PC</div>
          <div className="muted">
            {m ? (
              <>
                It needs a one-time download of the speech model: <b>{m.label}</b> ({formatBytes(m.size)}). {m.blurb} What you say is turned into text here and never uploaded.
              </>
            ) : (
              'Choose a speech model in Settings → Voice.'
            )}
          </div>
          {m && dl && dl.status !== 'error' ? (
            <div className="voice-dl">
              <div className="voice-bar">
                <span style={{ width: `${Math.round((dl.received / dl.total) * 100)}%` }} />
              </div>
              <span className="muted">
                {formatBytes(dl.received)} of {formatBytes(dl.total)}
              </span>
              {dl.status === 'downloading' ? (
                <button className="icon-btn sm" title="Pause" onClick={() => api.speech.pause(m.id)}>
                  <Pause size={14} />
                </button>
              ) : (
                <button className="btn sm" onClick={() => api.speech.download(m.id)}>
                  Resume
                </button>
              )}
            </div>
          ) : (
            m && (
              <div className="voice-row">
                <button className="btn sm primary" onClick={() => api.speech.download(m.id)}>
                  <Download size={14} /> Download ({formatBytes(m.size)})
                </button>
                {dl?.error && <span className="drive-err">{dl.error}</span>}
              </div>
            )
          )}
        </div>
      )}
      <div className="voice-actions">
        <button className="icon-btn sm" title="Voice settings" onClick={() => openSettings('voice')}>
          <Settings2 size={15} />
        </button>
        <button className="icon-btn sm" title="Close" onClick={turnOff}>
          <X size={16} />
        </button>
      </div>
    </div>
  );
}
