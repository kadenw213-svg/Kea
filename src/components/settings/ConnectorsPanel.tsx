// Settings → AI → Advanced → "Your Claude connectors" (Kea 0.137): the connectors found for the person's own Claude on
// this PC, each with its own switch. Shown only on their own Claude plan with "Use my Claude connectors" on. The list
// comes from the main process (electron/core/connect/claudeConnectors.cjs): names and where they're from, nothing else.
import { useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { api } from '../../lib/api';
import { useSettings } from '../../core/settings';

type Found = Awaited<ReturnType<NonNullable<typeof api.assistant.connectors>>>;
const NONE: string[] = [];
const WHERE: Record<string, string> = { user: 'Set up on this PC', 'claude.ai': 'From your Claude account', folder: 'Only in one folder' };

export function ConnectorsPanel() {
  const provider = useSettings((s) => String(s.values['assistant.provider'] || 'kea'));
  const on = useSettings((s) => s.values['assistant.connectors'] !== false);
  const advanced = useSettings((s) => !!s.values['ui.showAdvanced']);
  // (One empty list for every render: a new [] each time made zustand 5 re-render forever, React error 185, and Settings
  // → AI went blank in any profile that never switched a connector off.)
  const off = useSettings((s) => (Array.isArray(s.values['assistant.connectorsOff']) ? (s.values['assistant.connectorsOff'] as string[]) : NONE));
  const [found, setFound] = useState<Found | null>(null);
  const load = () => void api.assistant.connectors?.().then(setFound).catch(() => setFound(null));
  useEffect(() => {
    if (provider === 'plan' && on && advanced) load();
  }, [provider, on, advanced]);
  if (provider !== 'plan' || !on || !advanced) return null;
  const toggle = (id: string, use: boolean) => useSettings.getState().set({ 'assistant.connectorsOff': use ? off.filter((x) => x !== id) : [...new Set([...off, id])] });
  const list = found?.connectors || [];
  return (
    <div className="sextras pl-panel" style={{ display: 'block' }} data-testid="connectors-panel">
      <section>
        <h3>Your Claude connectors</h3>
        <p className="pl-sub">
          These are the connectors Kea found for your Claude on this PC. Kea’s AI may look things up with the ones switched on. Anything that changes or sends something is refused unless you allowed it in your own Claude settings. Connectors from your Claude account show up here after Kea’s AI has run once on your plan.
        </p>
        <div className="pl-list">
          {!list.length && <p className="pl-sub">{found ? 'No connectors found yet.' : 'Looking…'}</p>}
          {list.map((c) => (
            <label key={`${c.scope}:${c.folder || ''}:${c.id}`} className="pl-row" style={{ display: 'flex', gap: 8, alignItems: 'center', opacity: c.usable ? 1 : 0.6 }}>
              <input type="checkbox" disabled={!c.usable} checked={c.usable && !off.includes(c.id)} onChange={(e) => toggle(c.id, e.target.checked)} />
              <span>
                <b>{c.name}</b>{' '}
                <span className="muted">
                  {WHERE[c.scope] || ''}
                  {c.scope === 'folder' ? ` (${c.folder}); Kea doesn’t use it` : ''}
                  {c.status && c.status !== 'connected' ? ` · ${c.status === 'needs-auth' ? 'needs signing in' : c.status}` : ''}
                </span>
              </span>
            </label>
          ))}
        </div>
        <div className="pl-row-acts">
          <button className="btn sm" onClick={load}>
            <RefreshCw size={14} /> Look again
          </button>
        </div>
      </section>
    </div>
  );
}
