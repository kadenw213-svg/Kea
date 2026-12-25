// Settings → Voice, under its own options: which microphone, which Windows voice reads Kea's answers, and the speech
// models (download, delete).
import { useEffect, useState } from 'react';
import { Download } from 'lucide-react';
import { api } from '../../lib/api';
import { formatBytes } from '../../lib/util';
import { useSettings } from '../settings';
import { refreshVoiceModels, useVoice } from './index';

export function VoiceSettingsExtras() {
  const models = useVoice((s) => s.models);
  const sel = useSettings((s) => (s.values['voice.model'] as string) || 'base');
  const mic = useSettings((s) => (s.values['voice.mic'] as string) || '');
  const speaker = useSettings((s) => (s.values['voice.speakVoice'] as string) || '');
  const speaks = useSettings((s) => s.values['voice.speak'] !== false);
  const [mics, setMics] = useState<MediaDeviceInfo[]>([]);
  const [voices, setVoices] = useState<string[]>([]);
  useEffect(() => {
    void refreshVoiceModels();
    navigator.mediaDevices
      ?.enumerateDevices()
      .then((d) => setMics(d.filter((x) => x.kind === 'audioinput' && x.deviceId !== 'default' && x.deviceId !== 'communications')))
      .catch(() => {});
    void api.tts
      .voices()
      .then(setVoices)
      .catch(() => {});
  }, []);
  return (
    <div className="voice-models">
      <div className="srow">
        <div className="srow-text">
          <div className="srow-label">Microphone</div>
        </div>
        <div className="srow-ctl">
          <select className="select" value={mic} onChange={(e) => useSettings.getState().set({ 'voice.mic': e.target.value })}>
            <option value="">Windows default</option>
            {mics.map((d, i) => (
              <option key={d.deviceId} value={d.deviceId}>
                {d.label || `Microphone ${i + 1}`}
              </option>
            ))}
          </select>
        </div>
      </div>
      {speaks && voices.length > 0 && (
        <div className="srow">
          <div className="srow-text">
            <div className="srow-label">Kea’s voice</div>
            <div className="srow-help">The voices installed in Windows. More can be added in Windows Settings → Time & language → Speech.</div>
          </div>
          <div className="srow-ctl">
            <select className="select" value={speaker} onChange={(e) => useSettings.getState().set({ 'voice.speakVoice': e.target.value })} data-testid="voice-speaker">
              <option value="">Windows default</option>
              {voices.map((v) => (
                <option key={v} value={v}>
                  {v}
                </option>
              ))}
            </select>
          </div>
        </div>
      )}
      <div className="sgroup-title" style={{ marginTop: 14 }}>
        Speech models
      </div>
      {models.map((m) => (
        <div key={m.id} className={`voice-model ${sel === m.id ? 'on' : ''}`}>
          <label>
            <input type="radio" name="voice-model" checked={sel === m.id} onChange={() => useSettings.getState().set({ 'voice.model': m.id })} />
            <span>
              <b>{m.label}</b> · {formatBytes(m.size)}
              <div className="muted">{m.blurb}</div>
            </span>
          </label>
          {m.installed ? (
            <button className="btn sm" onClick={() => api.speech.remove(m.id).then(refreshVoiceModels)}>
              Delete
            </button>
          ) : m.download && m.download.status === 'downloading' ? (
            <span className="muted">{Math.round((m.download.received / m.download.total) * 100)}%</span>
          ) : (
            <button className="btn sm" onClick={() => api.speech.download(m.id)}>
              <Download size={13} /> {m.download ? 'Resume' : 'Download'}
            </button>
          )}
        </div>
      ))}
      <p className="muted" style={{ fontSize: 12 }}>
        Speech recognition uses OpenAI Whisper (MIT licence) and runs on this PC. Your voice is never uploaded.
      </p>
    </div>
  );
}
