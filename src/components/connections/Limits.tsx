// In Connections (docs/contracts/stage7.md, section 6): what each connection may do and spend, the tools Kea built
// and saved, and what Kea couldn't do. Each part shows only when it has something: a new Kea shows none of them.
import { useCallback, useEffect, useState } from 'react';
import { FolderOpen, Loader2, RefreshCw, Trash2, Wrench } from 'lucide-react';
import { api } from '../../lib/api';
import { connectionLimits, gaps as gapsApi, savedTools, type ConnectionLimits, type Gap, type SavedTool } from '../../lib/api/savedTools';
import { useSetting, useSettings } from '../../core/settings';
import { confirmDanger, toast } from '../../store';
import { timeAgo } from '../../lib/util';

const said = (e: unknown) => toast(String((e as Error)?.message || e));
const usd = (n: number) => `$${n.toFixed(n % 1 ? 2 : 0)}`;

/** A list from the main process, kept current by its event. */
function useList<T>(load: () => Promise<T>, watch: (cb: () => void) => () => void, start: T): [T, () => void] {
  const [v, setV] = useState<T>(start);
  const refresh = useCallback(
    () =>
      void Promise.resolve()
        .then(load)
        .then(setV)
        .catch(() => {}),
    []
  );
  useEffect(() => {
    refresh();
    return watch(refresh);
  }, []);
  return [v, refresh];
}

const MAY: { value: ConnectionLimits['may']; label: string }[] = [
  { value: 'read', label: 'Look things up' },
  { value: 'change', label: 'Also make and change things' },
  { value: 'public', label: 'Also send, post and delete (Kea asks each time)' }
];
const PER = { day: 'a day', month: 'a month', total: 'in all' } as const;

function LimitRow({ c, onChanged }: { c: ConnectionLimits; onChanged(): void }) {
  const [amount, setAmount] = useState(c.cap ? String(c.cap.usd) : '');
  useEffect(() => setAmount(c.cap ? String(c.cap.usd) : ''), [c.cap?.usd]);
  const set = (change: Parameters<typeof connectionLimits.set>[1]) => connectionLimits.set(c.name, change).then(onChanged).catch(said);
  const saveCap = (per = c.cap?.per || 'month') => {
    const n = Number(amount);
    if (!amount.trim() || !(n > 0)) return c.cap ? void set({ cap: null }) : undefined;
    if (n !== c.cap?.usd || per !== c.cap?.per) void set({ cap: { usd: n, per } });
  };
  return (
    <div className="lim-row" data-testid="limit-row">
      <div className="lim-name">{c.name}</div>
      <select className="input sm" value={c.may} aria-label={`What ${c.name} may do`} onChange={(e) => void set({ may: e.target.value as ConnectionLimits['may'] })} data-testid="limit-may">
        {MAY.map((m) => (
          <option key={m.value} value={m.value}>
            {m.label}
          </option>
        ))}
      </select>
      <div className="lim-cap">
        <span>May spend $</span>
        <input className="input sm lim-amount" inputMode="decimal" placeholder="0" value={amount} aria-label={`Spending cap for ${c.name}, in dollars`} onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, ''))} onBlur={() => saveCap()} onKeyDown={(e) => e.key === 'Enter' && saveCap()} data-testid="limit-cap" />
        <select className="input sm" value={c.cap?.per || 'month'} aria-label="Over" disabled={!c.cap && !amount.trim()} onChange={(e) => saveCap(e.target.value as 'day' | 'month' | 'total')}>
          {(Object.keys(PER) as (keyof typeof PER)[]).map((p) => (
            <option key={p} value={p}>
              {PER[p]}
            </option>
          ))}
        </select>
        <span className="lim-spent">{c.cap ? `${usd(c.spent)} spent, ${usd(c.left ?? 0)} left` : 'Nothing can be spent through it'}</span>
      </div>
    </div>
  );
}

function ToolRow({ t, onChanged }: { t: SavedTool; onChanged(): void }) {
  const [testing, setTesting] = useState(false);
  const uses = [...(t.hosts || []), ...(t.connections || []).map((c) => `your ${c} connection`)];
  const retest = async () => {
    setTesting(true);
    await savedTools.retest(t.id).catch(said);
    setTesting(false);
    onChanged();
  };
  const remove = async () => {
    if (!(await confirmDanger(`Remove “${t.title || t.id}”?`, 'Kea stops using this tool and its folder is deleted. Kea can build it again when it is needed.', 'Remove'))) return;
    await savedTools.remove(t.id).catch(said);
    onChanged();
  };
  return (
    <div className="lim-row" data-testid="saved-tool">
      <div className="lim-name">
        <Wrench size={14} /> {t.title || t.id}
        <span className={`lim-state ${t.state}`}>{t.stateWords}</span>
      </div>
      {t.description && <div className="lim-about">{t.description}</div>}
      {uses.length > 0 && <div className="lim-about">Uses {uses.join(', ')}</div>}
      <div className="lim-acts">
        {(t.state === 'failed' || t.state === 'untested') && (
          <button className="btn sm" disabled={testing} onClick={() => void retest()} data-testid="tool-retest">
            {testing ? <Loader2 size={13} className="spin" /> : <RefreshCw size={13} />} Test again
          </button>
        )}
        <button className="btn sm" onClick={() => void api.openPath(t.folder)}>
          <FolderOpen size={13} /> Open folder
        </button>
        <button className="btn sm" onClick={() => void remove()} data-testid="tool-remove">
          <Trash2 size={13} /> Remove
        </button>
      </div>
    </div>
  );
}

const SHARING = {
  owner: 'These go to Kea’s developer as written, so the missing piece gets built.',
  optin: 'These go to Kea’s developer with personal details taken out, so the missing piece gets built.',
  off: 'These stay on this PC.'
} as const;

/** Under Connected: limits, saved tools, gaps. */
export function ConnectionExtras() {
  const [limits, refreshLimits] = useList(connectionLimits.list, connectionLimits.onEvent, [] as ConnectionLimits[]);
  const [tools, refreshTools] = useList(savedTools.list, savedTools.onEvent, [] as SavedTool[]);
  const [found, refreshGaps] = useList(() => gapsApi.list({ limit: 30 }), gapsApi.onEvent, { gaps: [] as Gap[], sharing: 'off' as 'owner' | 'optin' | 'off' });
  const share = useSetting<boolean>('assistant.gapReports');
  if (!window.api.savedTools || !window.api.connectionLimits || !window.api.gaps) return null;
  return (
    <>
      {limits.length > 0 && (
        <section className="conn-sec" data-testid="conn-limits">
          <h3 className="conn-h">What each connection may do</h3>
          <div className="conn-list">
            {limits.map((c) => (
              <LimitRow key={c.name} c={c} onChanged={refreshLimits} />
            ))}
          </div>
        </section>
      )}
      {tools.length > 0 && (
        <section className="conn-sec" data-testid="conn-tools">
          <h3 className="conn-h">
            Tools Kea built <span className="conn-count">{tools.length}</span>
          </h3>
          <div className="conn-list">
            {tools.map((t) => (
              <ToolRow key={t.id} t={t} onChanged={refreshTools} />
            ))}
          </div>
        </section>
      )}
      {found.gaps.length > 0 && (
        <section className="conn-sec" data-testid="conn-gaps">
          <h3 className="conn-h">What Kea couldn’t do</h3>
          <div className="conn-list">
            {found.gaps.map((g) => (
              <div key={g.id} className="lim-row gap" data-testid="gap-row">
                <div className="lim-name">{g.wanted}</div>
                <div className="lim-about">
                  Missing: {g.missing} · {timeAgo(g.at)}
                </div>
                <button className="icon-btn sm lim-x" title="Remove" aria-label="Remove" onClick={() => void gapsApi.remove(g.id).then(refreshGaps).catch(said)}>
                  <Trash2 size={14} />
                </button>
              </div>
            ))}
          </div>
          <p className="conn-empty">
            {SHARING[found.sharing]}{' '}
            {found.sharing !== 'owner' && (
              <button className="btn link sm" onClick={() => (useSettings.getState().set({ 'assistant.gapReports': !share }), setTimeout(refreshGaps, 300))} data-testid="gap-share">
                {share ? 'Stop sharing' : 'Share them'}
              </button>
            )}
          </p>
        </section>
      )}
    </>
  );
}
