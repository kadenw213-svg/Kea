// The pipeline's Connections box, at the top of the editor (2026-12-11; it grew from M7's "what isn't set up on this
// computer" banner, audit 2026-12-11, which it still shows). Two parts:
// - Connections this pipeline needs (core/connect/connPlan.ts): each capability the steps or the goal need (video
//   clips, a voice, posting…), the service for it with its status here (Connected, Not verified, Missing, Not working,
//   Built in), its price with where the price is from and when it was checked, what it costs a run and a month, a
//   Connect button that opens the right existing flow in place (paste a key with the service's guide, sign in with a
//   preset, connect an MCP server, a key for one site), "Get a key" and "Pricing" links, and "Use instead" to switch to
//   an alternative (the steps that use it are rewired; one undo step). After connecting, Kea runs that connection's own
//   check (the doctor, for that one connection) and shows what it said. Nothing is typed or bought for the person.
// - What it uses that this PC doesn't have (packs/pipelines/lib/needsHere.ts): MCP servers, saved APIs, own services and AI
//   connections from another computer, each with its Connect button, as before.
// Collapsed it's one line (what's ready, the cost, the missing services); Details opens the list. It updates when a
// connection is added anywhere (window focus and the "kea:connections-changed" event), and the steps that need a
// missing connection show a mark (useConnMarks).
import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Check, ChevronDown, ExternalLink, Loader2, Plug, X } from 'lucide-react';
import { create } from 'zustand';
import type { Flow, FlowNode } from '../../lib/types';
import { needsHere, needText, type Need } from '../../lib/needsHere';
import { useMcpServers } from '../../../../src/core/packs/api/mcpServers';
import { useSavedApis } from '../../../../src/core/packs/api/savedApis';
import { useGenServices } from '../../../../src/core/packs/api/genServices';
import { useOwnAi } from '../../../../src/core/packs/api/ownAi';
import { openSettings, useSettings } from '../../../../src/core/packs/api/settings';
import { credentials, type Credential, type KeyService } from '../../../../src/core/packs/api/credentials';
import { McpConnect, SiteConnect } from '../../../../src/core/packs/api/ConnectInPlace';
import { PasteKey } from '../../../../src/core/packs/api/QuickConnect';
import { OAuthForm } from '../../../../src/core/packs/api/OAuthForm';
import { capLabel } from '../../../../src/core/packs/api/connCatalog';
import { canSwitch, money, needCost, planNeeds, planSettings, priceFor, priceSourceText, priceStale, priceText, resolveStatus, runsPerMonth, STATUS_WORDS, switchService, type ConnStatus, type HaveConns, type PlanNeed } from '../../../../src/core/packs/api/connPlan';
import './connplan.css';

// ---------- What's connected here (one copy for the box and the steps' marks) ----------
interface ConnState {
  creds: Credential[] | null;
  keyServices: KeyService[];
  checks: Record<string, 'ok' | 'problem' | 'unchecked'>;
  words: Record<string, string>;
  reload(): Promise<void>;
  /** Run one connection's own check (the doctor, for it alone) and keep what it said. */
  check(o: { name?: string; url?: string }): Promise<void>;
}
export const useConnState = create<ConnState>((set, get) => ({
  creds: null,
  keyServices: [],
  checks: {},
  words: {},
  async reload() {
    const [c, k] = await Promise.all([credentials.list().catch(() => null), get().keyServices.length ? null : credentials.services().catch(() => null)]);
    set({ creds: c?.ok ? c.value : get().creds || [], ...(k?.ok ? { keyServices: k.value } : {}) });
  },
  async check(o) {
    const key = (o.name || o.url || '').toLowerCase();
    set({ words: { ...get().words, [key]: 'Checking…' } });
    const r = await credentials.doctor(o).catch(() => null);
    const hit = r?.ok ? r.value[0] : null;
    set({ checks: { ...get().checks, ...(hit && o.name ? { [key]: hit.state } : {}) }, words: { ...get().words, [key]: hit ? hit.words : r && !r.ok ? r.error : 'Kea couldn’t check it right now.' } });
  }
}));
/** Tell every Connections box that a connection was added or removed. */
export const connectionsChanged = () => window.dispatchEvent(new CustomEvent('kea:connections-changed'));

function useHave(): HaveConns | null {
  const st = useConnState();
  const mcp = useMcpServers();
  useEffect(() => {
    void useConnState.getState().reload();
    if (!useMcpServers.getState().loaded) void useMcpServers.getState().reload().catch(() => {});
    const again = () => void useConnState.getState().reload();
    window.addEventListener('focus', again);
    window.addEventListener('kea:connections-changed', again);
    return () => (window.removeEventListener('focus', again), window.removeEventListener('kea:connections-changed', again));
  }, []);
  return useMemo(
    () => (st.creds && mcp.loaded ? { creds: st.creds.map((c) => ({ name: c.name, kind: c.kind, allowedHosts: c.allowedHosts, ...(c.oauth ? { oauth: { preset: c.oauth.preset, signInAgain: c.oauth.signInAgain } } : {}) })), mcp: mcp.servers.map((s) => s.url), keyServices: st.keyServices, checks: st.checks } : null),
    [st.creds, st.keyServices, st.checks, mcp.loaded, mcp.servers]
  );
}

interface Row {
  need: PlanNeed;
  status: ConnStatus;
  via?: string;
}
function useRows(flow: Flow): Row[] | null {
  const have = useHave();
  return useMemo(() => (have ? planNeeds(flow).map((need) => ({ need, ...resolveStatus(need.service, need.connName, have) })) : null), [flow, have]);
}
const bad = (s: ConnStatus) => s === 'missing' || s === 'problem';

/** The mark on a step that needs a connection this PC doesn't have (in the step's title row). */
export function useConnMarks(flow: Flow): (n: FlowNode) => React.ReactNode {
  const rows = useRows(flow);
  const by = useMemo(() => {
    const m = new Map<string, string>();
    for (const r of rows || []) if (bad(r.status)) for (const u of r.need.steps) m.set(u.nodeId, `${r.need.service.name} isn’t ${r.status === 'problem' ? 'working' : 'connected'} here: connect it in Connections, at the top`);
    return m;
  }, [rows]);
  return (n) =>
    by.has(n.id) ? (
      <span
        className="fl-conn-mark"
        title={by.get(n.id)}
        data-testid="flow-conn-mark"
        onPointerDown={(e) => e.stopPropagation()}
        onClick={(e) => (e.stopPropagation(), window.dispatchEvent(new CustomEvent('kea:flow-conns-open')))}
      >
        <Plug size={12} />
      </span>
    ) : null;
}

// ---------- One service's row ----------
function ConnectFlow({ row, onDone }: { row: Row; onDone(): void }) {
  const how = row.need.service.connect;
  const done = (o: { name?: string; url?: string }) => {
    connectionsChanged();
    void useConnState.getState().reload();
    if (o.name || o.url) void useConnState.getState().check(o);
    onDone();
  };
  if (how.kind === 'key') return <PasteKey service={how.service} name={row.need.connName} guide autoFocus onSaved={(n) => done({ name: n })} />;
  if (how.kind === 'oauth') return <OAuthForm preset={how.preset} onCancel={onDone} onDone={() => done({})} />;
  if (how.kind === 'mcp') return <McpConnect url={how.url} connection="" onConnected={() => done({ url: how.url })} />;
  if (how.kind === 'site') return <SiteConnect name={row.need.connName} url={how.url} authType={how.authType} paramName={how.paramName} onSaved={(n) => done({ name: n })} />;
  return null;
}

function ServiceRow({ flow, row, onFlow, advanced }: { flow: Flow; row: Row; onFlow(f: Flow, label: string): void; advanced: boolean }) {
  const { need, status, via } = row;
  const svc = need.service;
  const [open, setOpen] = useState(false);
  const checkKey = (svc.connect.kind === 'mcp' ? svc.connect.url : via || need.connName || '').toLowerCase();
  const words = useConnState((s) => s.words[checkKey]);
  const ps = planSettings(flow);
  const price = priceFor(svc, need.cap, ps);
  const stale = priceStale(price, ps);
  const cost = needCost(flow, need);
  const src = priceSourceText(price);
  const where = need.steps.length ? `Used in ${need.steps.slice(0, 3).map((u) => `“${u.title}”`).join(', ')}${need.steps.length > 3 ? ` and ${need.steps.length - 3} more` : ''}.` : need.guessed ? 'Guessed from the goal; no step uses it yet.' : 'No step uses it yet.';
  const runText = cost.perRun === null || cost.perRun === 0 ? `Cost a run: ${cost.perRunText}.` : `About ${money(cost.perRun)} a run (${cost.perRunText}).`;
  const monthText = !cost.monthly ? '' : ` About ${money(cost.monthly)} a month (${cost.monthlyText}).`;
  const alts = need.alternatives.filter((a) => canSwitch(svc, a, need.steps));
  const dismissable = need.guessed || (advanced && !need.steps.length);
  return (
    <li className={`flow-conn st-${status}`} data-testid="flow-conn" data-service={svc.id}>
      <div className="flow-conn-top">
        <span className="flow-conn-cap">{capLabel(need.cap)}</span>
        <span className="flow-conn-svc">{svc.name}</span>
        <span className={`flow-conn-st st-${status}`} data-testid="flow-conn-status" title={via ? `Connection “${via}”` : undefined}>
          {status === 'connected' || status === 'builtin' ? <Check size={11} /> : null}
          {STATUS_WORDS[status]}
          {via && status !== 'builtin' ? <span className="flow-conn-via"> · {via}</span> : null}
        </span>
        <span className="tb-spacer" />
        {bad(status) && svc.connect.kind !== 'builtin' && !open && (
          <button className="btn sm primary" onClick={() => setOpen(true)} data-testid="flow-conn-connect">
            <Plug size={13} /> Connect
          </button>
        )}
        {!bad(status) && status !== 'builtin' && (
          <button className="btn sm ghost" onClick={() => void useConnState.getState().check(svc.connect.kind === 'mcp' ? { url: svc.connect.url } : { name: via || need.connName })} title="Run this connection’s own check (free; nothing is sent or made)" data-testid="flow-conn-check">
            Check
          </button>
        )}
      </div>
      <div className="flow-conn-line">
        {where} {runText}
        {monthText}
      </div>
      <div className="flow-conn-line muted" data-testid="flow-conn-price">
        Price: {priceText(price)}
        {src ? ` (${src})` : ''}
        {stale === 'old' ? '. This price may be out of date' : ''}
        {price.note && price.amount !== null && price.amount !== 0 ? `. ${price.note}` : ''}
      </div>
      {(svc.keyPage || svc.pricing || alts.length > 0 || dismissable) && (
        <div className="flow-conn-acts">
          {svc.keyPage && bad(status) && (
            <a className="btn sm ghost" href={svc.keyPage} target="_blank" rel="noreferrer">
              Get a key <ExternalLink size={12} />
            </a>
          )}
          {svc.pricing && (
            <a className="btn sm ghost" href={svc.pricing} target="_blank" rel="noreferrer" data-testid="flow-conn-pricing">
              Pricing <ExternalLink size={12} />
            </a>
          )}
          {alts.length > 0 && (
            <select
              className="select sm flow-conn-switch"
              value=""
              aria-label={`Use another service for ${capLabel(need.cap).toLowerCase()}`}
              data-testid="flow-conn-switch"
              onChange={(e) => {
                const to = e.target.value;
                if (to) onFlow(switchService(flow, need, to), `Use ${alts.find((a) => a.id === to)?.name} for ${capLabel(need.cap).toLowerCase()}`);
              }}
            >
              <option value="">Use instead…</option>
              {alts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}: {priceText(priceFor(a, need.cap, ps))}
                </option>
              ))}
            </select>
          )}
          {dismissable && (
            <button className="btn sm ghost" onClick={() => onFlow({ ...flow, settings: { ...(flow.settings || {}), connPlan: { ...ps, dismissed: [...new Set([...(ps.dismissed || []), need.cap])] } } }, `Not needed: ${capLabel(need.cap)}`)} data-testid="flow-conn-dismiss">
              Not needed
            </button>
          )}
        </div>
      )}
      {open && (
        <div className="flow-conn-setup" data-testid="flow-conn-setup">
          <p className="flow-conn-line muted">You make the key or sign in on {svc.name}’s own site; Kea never signs you up, types a password or pays for you. {svc.what}</p>
          <ConnectFlow row={row} onDone={() => setOpen(false)} />
          <button className="btn sm ghost" onClick={() => setOpen(false)}>
            Cancel
          </button>
        </div>
      )}
      {words && (
        <div className="flow-conn-line flow-conn-said" data-testid="flow-conn-said">
          {words === 'Checking…' ? <Loader2 size={12} className="spin" /> : null} {words}
        </div>
      )}
    </li>
  );
}

// ---------- The box ----------
export function NeedsHere({ flow, onFlow }: { flow: Flow; onFlow?: (f: Flow, label: string) => void }) {
  const mcp = useMcpServers();
  const apis = useSavedApis();
  const gen = useGenServices();
  const own = useOwnAi();
  const advancedOn = useSettings((s) => !!s.values['ui.showAdvanced']);
  const [closed, setClosed] = useState(false);
  const [openNeed, setOpenNeed] = useState('');
  const [all, setAll] = useState(false);
  const [details, setDetails] = useState<boolean | null>(null);
  const [adv, setAdv] = useState(false);
  useEffect(() => {
    if (!mcp.loaded) void mcp.reload().catch(() => {});
    if (!apis.loaded) void apis.reload().catch(() => {});
    if (!gen.loaded) void gen.reload().catch(() => {});
    if (!own.loaded) void own.load().catch(() => {});
    const show = () => (setClosed(false), setDetails(true));
    window.addEventListener('kea:flow-conns-open', show);
    return () => window.removeEventListener('kea:flow-conns-open', show);
  }, []);
  const ready = mcp.loaded && apis.loaded && gen.loaded && own.loaded;
  const needs = useMemo(
    () => (ready ? needsHere(flow, { mcp: mcp.servers.map((s) => s.url), apis: apis.apis.map((a) => a.name), services: gen.list.map((s) => s.name), conns: own.connections, providers: own.providers }) : []),
    [ready, flow, mcp.servers, apis.apis, gen.list, own.connections, own.providers]
  );
  const rows = useRows(flow) || [];
  if (closed || (!needs.length && !rows.length)) return null;
  const missing = rows.filter((r) => bad(r.status));
  const unverified = rows.filter((r) => r.status === 'unverified').length;
  const costs = rows.map((r) => needCost(flow, r.need));
  const run = costs.reduce((a, c) => a + (c.perRun || 0), 0);
  const runUnknown = costs.some((c, i) => c.perRun === null && rows[i].need.steps.length > 0);
  const month = costs.reduce((a, c) => a + (c.monthly || 0), 0);
  const monthUnknown = costs.some((c) => c.monthly === null);
  const open = details ?? false;
  const ps = planSettings(flow);
  const showAdv = adv || advancedOn;
  const setPlan = (patch: Record<string, unknown>, label: string) => onFlow?.({ ...flow, settings: { ...(flow.settings || {}), connPlan: { ...ps, ...patch } } }, label);
  const connect = (n: Need) => (n.kind === 'ai' ? openSettings('assistant') : openSettings('connections'));
  const auto = runsPerMonth({ ...flow, settings: { ...(flow.settings || {}), connPlan: { ...ps, runsPerMonth: undefined } } });
  return (
    <div className="flow-conns" role="region" aria-label="Connections this pipeline needs" data-testid="flow-conns">
      {rows.length > 0 && (
        <>
          <div className="flow-conns-head">
            <Plug size={15} className="flow-conns-icon" />
            <b>Connections</b>
            <span className="flow-conns-sum" data-testid="flow-conns-summary">
              {rows.length - missing.length} of {rows.length} ready
              {unverified ? ` (${unverified} not verified)` : ''}
              {run > 0 ? ` · about ${money(run)} a run${runUnknown ? ' so far' : ''}` : ''}
              {month > 0 ? ` · about ${money(month)} a month${monthUnknown ? ' so far' : ''}` : ''}
            </span>
            {!open && missing.length > 0 && (
              <span className="flow-conns-quick" data-testid="flow-conns-missing">
                <span className="flow-conns-miss">{missing.length} missing</span>
                {missing.slice(0, 3).map((r) => (
                  <button key={r.need.cap + r.need.service.id} className="btn sm" onClick={() => setDetails(true)} title={`${capLabel(r.need.cap)}: connect ${r.need.service.name}`}>
                    {r.need.service.name}
                  </button>
                ))}
                {missing.length > 3 && <span className="muted">+{missing.length - 3}</span>}
              </span>
            )}
            <span className="tb-spacer" />
            <button className="btn sm ghost" aria-expanded={open} onClick={() => setDetails(!open)} data-testid="flow-conns-toggle">
              {open ? 'Hide' : 'Details'} <ChevronDown size={12} style={{ transform: open ? 'rotate(180deg)' : undefined }} />
            </button>
            <button className="icon-btn sm" title="Hide this box until the pipeline is opened again" onClick={() => setClosed(true)}>
              <X size={14} />
            </button>
          </div>
          {open && (
            <div className="flow-conns-body" data-testid="flow-conns-body">
              {ps.goal && <p className="flow-conn-line muted">For: {ps.goal}</p>}
              <ul className="flow-conns-list">
                {rows.map((r) => (
                  <ServiceRow key={`${r.need.cap}|${r.need.service.id}`} flow={flow} row={r} advanced={showAdv} onFlow={(f, l) => onFlow?.(f, l)} />
                ))}
              </ul>
              <button className="link-btn flow-conns-adv" aria-expanded={showAdv} onClick={() => setAdv(!adv)} data-testid="flow-conns-advanced">
                Advanced <ChevronDown size={11} style={{ transform: showAdv ? 'rotate(180deg)' : undefined }} />
              </button>
              {showAdv && (
                <div className="flow-conns-advbox" data-testid="flow-conns-advbox">
                  <label className="fl-field">
                    <span className="fl-label">What it’s for</span>
                    <input className="input" defaultValue={ps.goal || ''} placeholder="e.g. an AI influencer that posts a short video every day" onBlur={(e) => e.target.value.trim() !== (ps.goal || '') && setPlan({ goal: e.target.value.trim() }, 'Pipeline goal')} />
                  </label>
                  <label className="fl-field">
                    <span className="fl-label">Runs a month</span>
                    <input className="input" type="number" min={0} defaultValue={ps.runsPerMonth || ''} placeholder={auto ? `${auto} (from the schedule)` : 'Not known (no schedule)'} onBlur={(e) => Number(e.target.value || 0) !== Number(ps.runsPerMonth || 0) && setPlan({ runsPerMonth: Number(e.target.value) > 0 ? Number(e.target.value) : undefined }, 'Runs a month')} />
                  </label>
                  <label className="fl-field">
                    <span className="fl-label">A price is old after (days)</span>
                    <input className="input" type="number" min={1} defaultValue={ps.maxAgeDays || 30} onBlur={(e) => Number(e.target.value) !== (ps.maxAgeDays || 30) && setPlan({ maxAgeDays: Number(e.target.value) > 0 ? Number(e.target.value) : undefined }, 'Price age')} />
                  </label>
                  <label className="flow-conns-check">
                    <input type="checkbox" checked={ps.goalGuess !== false} onChange={(e) => setPlan({ goalGuess: e.target.checked }, 'Guess from the goal')} /> Guess what’s needed from the goal’s words
                  </label>
                  {!!ps.dismissed?.length && (
                    <button className="btn sm ghost" onClick={() => setPlan({ dismissed: [] }, 'Show dismissed connections')}>
                      Show the {ps.dismissed.length} marked “Not needed”
                    </button>
                  )}
                  <p className="flow-conn-line muted">Prices come from Kea’s price list (each with its page and the day it was checked) or from a pricing page the AI read for this pipeline. A cost is an estimate from the steps’ own settings, one item each; each step still stops at its spending limit.</p>
                </div>
              )}
            </div>
          )}
        </>
      )}
      {needs.length > 0 && (
        <div className="flow-needs" role="status" data-testid="flow-needs">
          <AlertTriangle size={16} className="flow-needs-icon" />
          <div className="flow-needs-body">
            <b>This pipeline uses {needs.length === 1 ? 'something that isn’t' : `${needs.length} things that aren’t`} set up on this computer.</b>
            <span className="muted"> Its steps that need {needs.length === 1 ? 'it' : 'them'} stop with this note until {needs.length === 1 ? 'it’s' : 'they’re'} connected here.</span>
            <ul>
              {/* (Two lines at most each, and the first two of a long list: five long lines pushed the canvas down by a
                  third of a small window. UI audit 2026-12-11.) */}
              {(all || needs.length <= 3 ? needs : needs.slice(0, 2)).map((n) => {
                const id = `${n.kind}|${n.name}`;
                return (
                  <li key={id}>
                    <span className="flow-needs-text" title={needText(n)}>
                      {needText(n)}
                    </span>
                    {n.kind === 'mcp' ? (
                      openNeed === id ? (
                        <McpConnect url={n.name} connection="" onConnected={() => (setOpenNeed(''), connectionsChanged())} />
                      ) : (
                        <button className="btn sm" onClick={() => setOpenNeed(id)}>
                          <Plug size={13} /> Connect
                        </button>
                      )
                    ) : (
                      <button className="btn sm" onClick={() => connect(n)}>
                        <Plug size={13} /> {n.kind === 'ai' ? 'Choose or connect an AI' : 'Connect'}
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>
            {!all && needs.length > 3 && (
              <button className="link-btn flow-needs-more" onClick={() => setAll(true)} data-testid="flow-needs-more">
                Show the other {needs.length - 2}
              </button>
            )}
          </div>
          {!rows.length && (
            <button className="icon-btn sm" title="Hide this note" onClick={() => setClosed(true)}>
              <X size={14} />
            </button>
          )}
        </div>
      )}
    </div>
  );
}
