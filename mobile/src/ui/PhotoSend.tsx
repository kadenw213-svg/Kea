// "Send photos to my PC" on the Files screen: the button, then the batch's progress, the size before a big batch, and
// what happened. Photos go full quality to Kea cloud → Documents → Phone photos, which Kea on the PC brings down.
import { useEffect, useState } from 'react';
import { ImageUp, Loader2, X } from 'lucide-react';
import { photoFolder, photoSender, setPhotoFolder, usePhotoSend } from '../photoSend';
import { DEFAULT_FOLDER, sizeText } from '../photoSendCore';

export function PhotoSendCard({ startNow = false }: { startNow?: boolean }) {
  const s = usePhotoSend();
  const [folder, setFolder] = useState(photoFolder());
  useEffect(() => {
    if (startNow) void photoSender.start(photoFolder());
  }, []);
  const sending = s.phase === 'sending';
  const pct = s.bytes > 0 ? Math.min(100, Math.round(((s.sentBytes + s.currentSent) / s.bytes) * 100)) : s.total ? Math.round((s.done / s.total) * 100) : 0;
  return (
    <div className="photo-send">
      {s.phase === 'idle' && (
        <button className="btn" style={{ width: '100%' }} onClick={() => void photoSender.start(photoFolder())}>
          <ImageUp size={18} /> Send photos to my PC
        </button>
      )}
      {s.phase === 'checking' && (
        <div className="note">
          <Loader2 size={14} className="spin" style={{ verticalAlign: -2, marginRight: 6 }} />
          Checking which photos are already on your PC…
        </div>
      )}
      {s.phase === 'confirm' && (
        <div className="note">
          <p style={{ margin: '0 0 8px' }}>{s.message}</p>
          <div className="grid2">
            <button className="btn primary" onClick={() => void photoSender.confirm()}>
              Send
            </button>
            <button className="btn ghost" onClick={() => void photoSender.cancel()}>
              Cancel
            </button>
          </div>
        </div>
      )}
      {sending && (
        <div className="note">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span className="row-main" style={{ minWidth: 0 }}>
              <b>
                Sending photo {Math.min(s.done + 1, s.total)} of {s.total}
              </b>
              <span className="sub" style={{ display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {s.current} · {sizeText(s.sentBytes + s.currentSent)} of {sizeText(s.bytes)}
              </span>
            </span>
            <button className="btn ghost" onClick={() => void photoSender.cancel()}>
              Stop
            </button>
          </div>
          <div className="send-bar" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
            <span style={{ width: `${pct}%` }} />
          </div>
          <p className="muted small" style={{ margin: '6px 0 0' }}>
            Keeps going if you leave this screen.
          </p>
        </div>
      )}
      {(s.phase === 'done' || s.phase === 'failed') && (
        <div className={`note ${s.phase === 'failed' ? 'warn' : 'ok'}`} style={{ display: 'flex', gap: 8, alignItems: 'flex-start' }}>
          <span style={{ flex: 1 }}>{s.message}</span>
          <button className="icon-btn" aria-label="Dismiss" onClick={() => photoSender.dismiss()} style={{ marginTop: -6 }}>
            <X size={16} />
          </button>
        </div>
      )}
      <details className="advanced" style={{ marginTop: 6 }}>
        <summary>Advanced</summary>
        <label className="field">
          <span>Folder for photos (in Kea cloud → Documents)</span>
          <input className="input" value={folder} placeholder={DEFAULT_FOLDER} onChange={(e) => setFolder(e.target.value)} onBlur={() => (setPhotoFolder(folder), setFolder(photoFolder()))} />
        </label>
        <p className="muted small" style={{ margin: '4px 0 0' }}>
          Photos go full quality, one copy each: a photo already in this folder is skipped. Kea on your PC brings them down by itself.
        </p>
      </details>
    </div>
  );
}
