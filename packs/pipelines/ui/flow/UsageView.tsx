// What pipelines spent (Kea 0.143): from the usage ledger on this PC (core/connect/usageLedger.ts, usage.ts). Two sizes:
// - one pipeline (its side panel, no step selected): this month's total, the last 30 days and the services;
// - every pipeline (the Pipelines screen): a period, the totals, spending by day, by pipeline, by service and by month,
//   and (Advanced) clearing the history.
// Dollars are at API prices (what the same requests cost on an API key); a plan or Kea's own AI may bill differently.
import { useMemo, useState } from 'react';
import { BarChart3, ChevronDown, ChevronRight } from 'lucide-react';
import { useUsageLedger, clearLedger } from '../../../../src/core/packs/api/usageLedger';
import { ledgerDay, dollars, summarizeLedger, usageWords, type UsageSummary } from '../../lib/usage';
import { openPaths } from '../../../../src/core/packs/api/open';
import './functions.css';

type Period = 'month' | '30' | 'year' | 'all';
const PERIODS: { id: Period; label: string }[] = [
  { id: 'month', label: 'This month' },
  { id: '30', label: 'Last 30 days' },
  { id: 'year', label: 'This year' },
  { id: 'all', label: 'Everything kept' }
];
function rangeOf(p: Period, now = new Date()): { from?: string; to?: string } {
  if (p === 'month') return { from: ledgerDay(new Date(now.getFullYear(), now.getMonth(), 1)) };
  if (p === '30') return { from: ledgerDay(now.getTime() - 29 * 864e5) };
  if (p === 'year') return { from: `${now.getFullYear()}-01-01` };
  return {};
}
const monthWord = (m: string) => new Date(`${m}-15T12:00:00`).toLocaleDateString(undefined, { month: 'short', year: 'numeric' });
const dayWord = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });

/** Bars for the days in a range (days with nothing show as empty), by cost, else by runs. */
function DayBars({ s, from, days }: { s: UsageSummary; from: string; days: number }) {
  const byDay = new Map(s.byDay.map((d) => [d.day, d]));
  const start = new Date(`${from}T12:00:00`).getTime();
  const list = Array.from({ length: days }, (_, i) => ledgerDay(start + i * 864e5));
  const useCost = s.total.cost > 0;
  const val = (d: string) => (useCost ? byDay.get(d)?.cost || 0 : byDay.get(d)?.runs || 0);
  const max = Math.max(...list.map(val), useCost ? 0.01 : 1);
  return (
    <div className="us-bars" role="img" aria-label={`${useCost ? 'Spending' : 'Runs'} by day`}>
      {list.map((d) => {
        const row = byDay.get(d);
        const v = val(d);
        return (
          <div key={d} className="us-bar" title={`${dayWord(d)}: ${row ? `${row.runs} run${row.runs === 1 ? '' : 's'} · ${usageWords(row)}` : 'no runs'}`}>
            <span style={{ height: `${Math.max(v > 0 ? 6 : 0, Math.round((v / max) * 100))}%` }} />
          </div>
        );
      })}
    </div>
  );
}

function Totals({ s }: { s: UsageSummary }) {
  const t = s.total;
  return (
    <div className="us-tiles">
      <div className="us-tile">
        <b>{dollars(t.cost)}</b>
        <span>spent</span>
      </div>
      <div className="us-tile">
        <b>{t.runs.toLocaleString('en-US')}</b>
        <span>
          run{t.runs === 1 ? '' : 's'}
          {t.failed ? ` · ${t.failed} failed` : ''}
        </span>
      </div>
      <div className="us-tile">
        <b>{t.ai.toLocaleString('en-US')}</b>
        <span>AI requests</span>
      </div>
      <div className="us-tile">
        <b>{t.tokens >= 1e6 ? `${(t.tokens / 1e6).toFixed(1)}M` : t.tokens >= 1e4 ? `${Math.round(t.tokens / 1e3)}k` : t.tokens.toLocaleString('en-US')}</b>
        <span>AI tokens</span>
      </div>
      <div className="us-tile">
        <b>{t.api.toLocaleString('en-US')}</b>
        <span>outside calls</span>
      </div>
    </div>
  );
}

function Services({ s }: { s: UsageSummary }) {
  if (!s.byService.length) return null;
  const max = Math.max(...s.byService.map((x) => x.cost), 0.0001);
  return (
    <table className="us-table">
      <thead>
        <tr>
          <th>Service</th>
          <th className="num">Spent</th>
          <th className="num">Requests</th>
          <th className="us-hide-narrow" />
        </tr>
      </thead>
      <tbody>
        {s.byService.map((x) => (
          <tr key={x.service}>
            <td>{x.service}</td>
            <td className="num">{dollars(x.cost)}</td>
            <td className="num">{(x.ai + x.api).toLocaleString('en-US')}</td>
            <td className="us-hide-narrow us-meter-cell">
              <span className="us-meter" style={{ width: `${Math.round((x.cost / max) * 100)}%` }} />
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** One pipeline's usage (its side panel). */
export function PipelineUsage({ path }: { path: string | null | undefined }) {
  const rows = useUsageLedger((s) => s.rows);
  const key = (path || 'unsaved').toLowerCase();
  const from30 = ledgerDay(Date.now() - 29 * 864e5);
  const month = useMemo(() => summarizeLedger(rows, { key, ...rangeOf('month') }), [rows, key]);
  const last30 = useMemo(() => summarizeLedger(rows, { key, from: from30 }), [rows, key, from30]);
  const [open, setOpen] = useState(false);
  return (
    <div className="fl-field us-mini" data-testid="pipeline-usage">
      <span className="fl-label">What it spent</span>
      {!last30.total.runs ? (
        <span className="fl-help">No runs in the last 30 days on this PC.</span>
      ) : (
        <>
          <span className="us-mini-line">
            This month: <b>{dollars(month.total.cost)}</b> · {month.total.runs} run{month.total.runs === 1 ? '' : 's'}
          </span>
          <DayBars s={last30} from={from30} days={30} />
          <span className="fl-help">Last 30 days: {usageWords(last30.total)}.</span>
          <button className="fl-adv-head us-more" onClick={() => setOpen((o) => !o)}>
            {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />} By service
          </button>
          {open && <Services s={last30} />}
        </>
      )}
      <span className="fl-help">At API prices, on this PC. Pipelines it runs are counted in it too.</span>
    </div>
  );
}

/** Every pipeline's usage (the Pipelines screen). */
export function UsageOverview() {
  const rows = useUsageLedger((s) => s.rows);
  const [period, setPeriod] = useState<Period>('month');
  const [adv, setAdv] = useState(false);
  const r = rangeOf(period);
  const s = useMemo(() => summarizeLedger(rows, r), [rows, period]);
  const all = useMemo(() => summarizeLedger(rows), [rows]);
  const from = r.from || all.byDay[0]?.day || ledgerDay(Date.now());
  // (This month: every day of the month, so the bars keep their width; longer periods: the last 92 days at most.)
  const now = new Date();
  const days = period === 'month' ? new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate() : Math.min(92, Math.max(14, Math.round((Date.now() - new Date(`${from}T12:00:00`).getTime()) / 864e5) + 1));
  const barsFrom = period === 'month' ? from : ledgerDay(Date.now() - (days - 1) * 864e5);
  return (
    <section className="sd-card us-card" data-testid="studio-usage">
      <div className="us-head">
        <h3 className="sd-h">
          <BarChart3 size={15} /> Usage
        </h3>
        <div className="us-periods" role="tablist" aria-label="Period">
          {PERIODS.map((p) => (
            <button key={p.id} role="tab" aria-selected={period === p.id} className={period === p.id ? 'on' : ''} onClick={() => setPeriod(p.id)}>
              {p.label}
            </button>
          ))}
        </div>
      </div>
      {!s.total.runs ? (
        <p className="fl-help">No pipeline runs {period === 'all' ? 'yet' : 'in this period'} on this PC. What each run spends on AI and other services shows here: by pipeline, by day and by service.</p>
      ) : (
        <>
          <Totals s={s} />
          <DayBars s={s} from={barsFrom} days={days} />
          <div className="us-cols">
            <div>
              <h4 className="us-h">By pipeline</h4>
              <table className="us-table">
                <thead>
                  <tr>
                    <th>Pipeline</th>
                    <th className="num">Runs</th>
                    <th className="num">Spent</th>
                  </tr>
                </thead>
                <tbody>
                  {s.byPipeline.slice(0, 12).map((p) => (
                    <tr key={p.key}>
                      <td>
                        {p.path ? (
                          <button className="link-btn" onClick={() => openPaths([p.path])} title={p.path}>
                            {p.name}
                          </button>
                        ) : (
                          p.name
                        )}
                        {p.failed > 0 && <span className="fl-help"> · {p.failed} failed</span>}
                      </td>
                      <td className="num">{p.runs.toLocaleString('en-US')}</td>
                      <td className="num">{dollars(p.cost)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {s.byPipeline.length > 12 && <p className="fl-help">And {s.byPipeline.length - 12} more.</p>}
            </div>
            <div>
              <h4 className="us-h">By service</h4>
              <Services s={s} />
              {s.byMonth.length > 1 && (
                <>
                  <h4 className="us-h">By month</h4>
                  <table className="us-table">
                    <tbody>
                      {s.byMonth.map((m) => (
                        <tr key={m.month}>
                          <td>{monthWord(m.month)}</td>
                          <td className="num">{m.runs.toLocaleString('en-US')} runs</td>
                          <td className="num">{dollars(m.cost)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </>
              )}
            </div>
          </div>
        </>
      )}
      <p className="fl-help">Dollars are at API prices: what the same requests cost on an API key (your own plan or Kea’s AI may bill differently). Counted on this PC; a pipeline that runs another one includes what that one spent.</p>
      <div className="fl-adv">
        <button className="fl-adv-head" onClick={() => setAdv((a) => !a)}>
          {adv ? <ChevronDown size={15} /> : <ChevronRight size={15} />} Advanced
        </button>
        {adv && (
          <div className="us-adv">
            <span className="fl-help">Kept for about a year, one line per pipeline per day.</span>
            <button
              className="btn sm ghost"
              disabled={!rows.length}
              onClick={() => {
                if (window.confirm('Forget the usage history on this PC? The runs themselves stay in each pipeline’s Runs.')) clearLedger();
              }}
            >
              Clear the usage history
            </button>
          </div>
        )}
      </div>
    </section>
  );
}

export { PipelineUsage as UsageView };
