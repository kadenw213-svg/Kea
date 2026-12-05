// The version on this phone and a newer Kea with its Download or Install button (update.ts updateView). On the sign-in
// screen since Kea 0.136, so an update is never out of reach behind signing in.
import { Download, Loader2, RefreshCw } from 'lucide-react';
import { checkForUpdate, installUpdate, updateView, useUpdate, useVersionNotes } from '../update';

/** `onlyAvailable`: shown only while a newer Kea is out (Settings; the sign-in screen always shows it). */
export function UpdateCard({ onlyAvailable = false }: { onlyAvailable?: boolean }) {
  const v = updateView(useUpdate(), useVersionNotes());
  if (onlyAvailable && !v.available) return null;
  const go = () => (v.action === 'install' ? installUpdate() : checkForUpdate(true));
  return (
    <div className={`card update-card${v.available ? ' available' : ''}`} style={{ padding: 14, display: 'flex', alignItems: 'center', gap: 12 }}>
      <div style={{ flex: 1, minWidth: 0 }}>
        <b style={{ display: 'block' }}>{v.title}</b>
        <span className="muted small">{v.line}</span>
      </div>
      {v.action ? (
        <button className={v.available ? 'btn primary' : 'small-btn'} onClick={() => void go()}>
          {v.action === 'check' ? <RefreshCw size={14} /> : <Download size={15} />} {v.label}
        </button>
      ) : (
        <Loader2 size={18} className="spin" />
      )}
    </div>
  );
}
