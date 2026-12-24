// Connections: every outside thing Kea links to, in one place (Settings → Connections, the Kea menu, the account menu,
// and the welcome tour's "Set up your connections"). Search at the top, then Connected (what's on, with its state and
// Manage) and Add a connection (cards by kind). Opening one shows the panel that already does that job (GooglePanel,
// OwnAiPanel, PhonePair, SyncPicker, ControlPanel, the pipelines' Connections, ConnectDrives), so connecting, keys
// and sign-ins work exactly as they do elsewhere. What's shown and in which list: src/lib/connections.ts.
import { useClaudeRoute, chooseRoute } from '../../core/account/plusUi';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Building2, CalendarDays, Check, ChevronDown, Cpu, GraduationCap, KeyRound, Link2, Loader2, Network, Plug, Search, ShieldCheck, Smartphone, Sparkles, Workflow, X } from 'lucide-react';
import { api, DriveId, DriveInfo } from '../../lib/api';
import { CATEGORY_LABEL, CATEGORY_ORDER, ConnFacts, ConnItem, NO_FACTS, connectionItems, isConnected, searchConnections, splitConnections } from '../../lib/connections';
import { openSettings, useSetting, useSettings } from '../../core/settings';
import { useOwnAi } from '../../lib/ownAi';
import { useAiProvider } from '../../core/account/plusUi';
import { clientLabel, deviceLabel } from '../../core/account/pairing';
import { credentials } from '../../core/connect/credentials';
import { Logo } from '../Logo';
import { DriveLogo } from '../home/DriveLogo';
import { ConnectDrives } from '../home/ConnectDrives';
import { accountOf, useHubStatus, refreshHub } from '../../core/account/hubStore';
import { PhonePair } from '../../core/account/PhonePair';
import { SignInStart, signOutAsked } from '../../core/account/HubAccount';
import { PackSlot } from '../../core/packs/PackSlot';
import { GooglePanel } from '../settings/GooglePanel';
import { OwnAiPanel } from '../settings/OwnAiPanel';
import { SyncPicker, useSyncStatus, PlaceIcon } from '../settings/SyncPicker';
import { ControlPanel } from '../control/ControlPanel';
import { PipeConnections as PipelineConnections } from './PipeConnections';
import { KeysPanel, McpPanel, PasteKey, looksPasteable } from './QuickConnect';
import { useMcpServers } from '../../core/connect/mcpServers';
import { useSavedApis } from '../../core/connect/savedApis';
import { apiHost } from '../../core/connect/apiImport';
import { ApiPanel } from './ApiPanel';
import { GenServicePanel } from './GenServicePanel';
import { useGenServices } from '../../core/connect/genServices';
import { Doctor } from './Doctor';
import { ConnectionExtras } from './Limits';
import { goPlace, goPlaceOn } from '../../core/shell/nav';
import { toast } from '../../store';
import './connections.css';

const safe = <T,>(p: Promise<T> | undefined | null, fallback: T): Promise<T> => Promise.resolve(p as Promise<T>).then((v) => (v === undefined ? fallback : v)).catch(() => fallback);
const isPhone = (s: { paired?: boolean; client: string | null }) => !!s.paired || /^Kea-Phone\//.test(String(s.client || ''));

/** Everything the lists need, gathered from the main process and the window's stores; refreshed on focus. */
export function useConnFacts(): [ConnFacts, () => void] {
  const hub = useHubStatus();
  const [sync] = useSyncStatus();
  const aiChoice = useClaudeRoute() as ConnFacts['aiChoice'];
  const connectorsOn = useSetting<boolean>('assistant.connectors') !== false;
  const aiRoute = useAiProvider();
  const own = useOwnAi();
  const mcpServers = useMcpServers((s) => s.servers);
  const savedApis = useSavedApis((s) => s.apis);
  const genSvcs = useGenServices((s) => (s.loaded ? s.list : null));
  const [loaded, setLoaded] = useState<Partial<ConnFacts>>({});
  const [tick, setTick] = useState(0);
  const refresh = useCallback(() => setTick((n) => n + 1), []);

  useEffect(() => {
    let live = true;
    const put = (p: Partial<ConnFacts>) => live && setLoaded((cur) => ({ ...cur, ...p }));
    own.load(true).catch(() => {});
    Promise.all([api.google.status(), safe(api.contacts.status(), { connected: false }), safe(api.mail.status(), { connected: false })])
      .then(([g, c, m]) => put({ google: { configured: g.configured, drive: g.signedIn, contacts: c.connected, mail: m.connected, email: g.email } }))
      .catch(() => put({ google: { configured: false, drive: false, contacts: false, mail: false, email: null } }));
    safe(api.gcal?.status(), null as any).then((g) => put({ gcal: g ? { connected: g.connected, email: g.email, error: g.error } : null }));
    safe(api.calendarShare?.status(), null as any).then((c) => put({ calLink: c ? { enabled: c.enabled, signedIn: c.signedIn } : null }));
    safe(api.detectDrives(), [] as DriveInfo[]).then((d) => put({ drives: d.map((x) => ({ id: x.id, label: x.label, installed: x.installed, accounts: x.accounts.map((a) => ({ label: a.label })) })) }));
    safe(api.scholar?.sites?.(), [] as any[]).then((s) => put({ sites: (s || []).map((x: any) => ({ id: x.id, label: x.label || x.name, home: x.home || '', lastCheck: x.lastCheck ? { ok: !!x.lastCheck.ok, label: x.lastCheck.label || '' } : null })) }));
    safe(api.servers?.list(), { ok: false } as any).then((r: any) => put({ orgs: r?.ok ? r.value.map((o: any) => ({ serverId: o.serverId, name: o.name, url: o.url, signedOut: !!o.signedOut })) : [] }));
    safe(credentials.list(), null as any).then((r: any) => put({ pipe: r?.ok ? r.value.map((c: any) => ({ id: c.id, name: c.name, kind: c.kind, signInAgain: !!c.oauth?.signInAgain })) : [] }));
    safe(api.control?.status(), null as any).then((c) => put({ control: c ? { enabled: c.enabled, clients: c.clients.length } : { enabled: false, clients: 0 } }));
    safe(api.assistant?.status(), { hasKey: false } as any).then((a) => put({ claudeKey: !!a?.hasKey }));
    return () => {
      live = false;
    };
  }, [tick]);

  // (Only asked when the own Claude plan is chosen: it looks for the Claude app on this PC.)
  useEffect(() => {
    if (aiChoice !== 'plan') return;
    let live = true;
    safe(api.assistant.planStatus(), null as any).then((p) => live && setLoaded((cur) => ({ ...cur, plan: p ? { loggedIn: !!p.loggedIn, email: p.email || '' } : null })));
    return () => {
      live = false;
    };
  }, [aiChoice, tick]);

  // Phones signed in to this account (only while the account is online).
  useEffect(() => {
    if (!hub?.signedIn) return setLoaded((cur) => ({ ...cur, phones: [] }));
    let live = true;
    safe(api.hub.sessions(), { ok: false } as any).then((r: any) => live && setLoaded((cur) => ({ ...cur, phones: r?.ok ? r.value.sessions.filter(isPhone).map((s: any) => ({ name: s.paired ? deviceLabel(s.device) : clientLabel(s.client) })) : [] })));
    return () => {
      live = false;
    };
  }, [hub?.signedIn, hub?.account?.id, tick]);

  // Coming back from a browser sign-in, or from another app: look again.
  useEffect(() => {
    const on = () => refresh();
    window.addEventListener('focus', on);
    const off = api.servers?.onChanged?.(on);
    return () => {
      window.removeEventListener('focus', on);
      off?.();
    };
  }, []);

  const acct = accountOf(hub);
  const facts: ConnFacts = {
    ...NO_FACTS,
    ...loaded,
    account: hub ? { state: hub.state, email: acct?.email || null, signedIn: !!hub.signedIn, reachable: !hub.checked || !!hub.reachable, canSignIn: !!(hub.providers?.google || hub.providers?.microsoft) } : null,
    sync: sync ? { kind: sync.place.kind, label: sync.place.label, locked: sync.place.locked, available: sync.place.available } : null,
    aiChoice: aiChoice === 'plan' || aiChoice === 'api' ? aiChoice : 'kea',
    aiRoute,
    connectorsOn,
    plus: own.loaded ? { allowed: own.allowed, claudePlan: own.claudePlan } : null,
    ownAi: own.loaded ? own.connections.map((c) => ({ id: c.id, name: c.name, provider: c.providerLabel })) : null,
    plan: loaded.plan ?? null,
    mcp: mcpServers.map((m) => ({ url: m.url, name: m.name, tools: m.tools.length, connection: m.connection })),
    apis: savedApis.map((a) => ({ name: a.name, ops: a.ops.length, host: apiHost(a) })),
    gensvc: genSvcs ? genSvcs.map((g) => ({ name: g.name, kinds: g.kinds, host: (() => { try { return new URL(g.request.url.replace(/\{\{[^}]*\}\}/g, 'x')).hostname; } catch { return ''; } })() })) : null
  };
  return [facts, refresh];
}

/** The mark for one connection. */
export function ConnIcon({ item, size = 20 }: { item: ConnItem; size?: number }) {
  const inst = item.key.split(':')[1] || '';
  switch (item.kind) {
    case 'kea-account':
      return <Logo size={size} />;
    case 'sync':
      return <SyncIcon size={size} />;
    case 'ai-kea':
      return <Sparkles size={size - 2} />;
    case 'ai-plan':
    case 'ai-connectors':
      return <Sparkles size={size - 2} />;
    case 'ai-own':
      return <Cpu size={size - 2} />;
    case 'ai-claude-key':
      return <KeyRound size={size - 2} />;
    case 'google':
      return <DriveLogo id="gdrive" size={size} />;
    case 'gcal':
      return <CalendarDays size={size - 2} />;
    case 'cal-link':
      return <Link2 size={size - 2} />;
    case 'drive':
      return inst ? <DriveLogo id={inst} size={size} /> : <DriveLogo id="onedrive" size={size} />;
    case 'site':
      return <GraduationCap size={size - 2} />;
    case 'org':
      return <Building2 size={size - 2} />;
    case 'phone':
      return <Smartphone size={size - 2} />;
    case 'pipe':
      return <Workflow size={size - 2} />;
    case 'keys':
      return <KeyRound size={size - 2} />;
    case 'mcp':
      return <Plug size={size - 2} />;
    case 'api':
      return <Network size={size - 2} />;
    case 'gensvc':
      return <Sparkles size={size - 2} />;
    default:
      return <Plug size={size - 2} />;
  }
}
function SyncIcon({ size }: { size: number }) {
  const [st] = useSyncStatus();
  return st ? <PlaceIcon place={st.place} size={size} /> : <Logo size={size} />;
}

const closeSettings = () => useSettings.getState().ui({ open: false });
/** Leave Settings (or the tour) for a place in Kea. */
const goTo = (fn: () => void, onLeave?: () => void) => () => {
  closeSettings();
  onLeave?.();
  fn();
};

/** The own Claude plan: Kea Plus first, then signing in to Claude, then using it for AI features. */
function PlanDrawer({ facts, refresh }: { facts: ConnFacts; refresh(): void }) {
  const own = useOwnAi();
  const [busy, setBusy] = useState(false);
  const [plan, setPlan] = useState<{ loggedIn: boolean; email: string } | null>(facts.plan);
  const using = facts.aiChoice === 'plan';
  useEffect(() => {
    safe(api.assistant.planStatus(), null as any).then((p) => p && setPlan({ loggedIn: !!p.loggedIn, email: p.email || '' }));
  }, []);
  if (!own.claudePlan) return <p className="conn-note">Using your own Claude plan in Kea is switched off for now, so AI features run on Kea’s AI. You can connect a Claude API key under “Your own AI keys and models” instead.</p>;
  const signIn = async () => {
    setBusy(true);
    try {
      const r = await api.assistant.planSignIn();
      if (r.loggedIn) {
        setPlan({ loggedIn: true, email: r.email || '' });
        toast('Signed in to Claude.', 'success');
      } else toast('Claude sign-in didn’t finish. Try again; a sign-in page opens in your browser.', 'error');
    } catch (e: any) {
      toast(String(e?.message || e), 'error');
    }
    setBusy(false);
    refresh();
  };
  const use = (on: boolean) => {
    chooseRoute(on ? 'plan' : 'kea');
    toast(on ? 'AI features run on your own Claude plan now.' : 'AI features run on Kea’s AI again.', 'success');
    refresh();
  };
  return (
    <div className="conn-drawer-body">
      <p className="conn-note">
        Kea’s AI runs on your Claude Pro or Max plan instead of Kea’s allowance, through Anthropic’s own sign-in. {plan?.loggedIn ? `Signed in${plan.email ? ` as ${plan.email}` : ''}.` : 'A sign-in page opens in your browser; Kea sets up what it needs first.'}
      </p>
      <div className="conn-acts">
        {!plan?.loggedIn && (
          <button className="btn primary sm" disabled={busy} onClick={signIn}>
            {busy && <Loader2 size={14} className="spin" />} {busy ? 'Waiting for Claude…' : 'Sign in to Claude'}
          </button>
        )}
        {plan?.loggedIn && !using && (
          <button className="btn primary sm" onClick={() => use(true)}>
            Use it for AI features
          </button>
        )}
        {using && (
          <button className="btn sm" onClick={() => use(false)}>
            Stop using it
          </button>
        )}
        <button className="btn sm ghost" onClick={() => openSettings('assistant')}>
          AI settings
        </button>
      </div>
    </div>
  );
}

/** Kea's AI: on with the account; the own-AI choices one click away. */
function KeaAiDrawer({ facts, refresh, tour }: { facts: ConnFacts; refresh(): void; tour?: boolean }) {
  const [more, setMore] = useState<'' | 'plan' | 'own'>('');
  const signedIn = !!facts.account && facts.account.state !== 'none';
  return (
    <div className="conn-drawer-body">
      <p className="conn-note">
        {signedIn
          ? 'Kea’s AI is on: press Ctrl+Shift+J in any file, or the ✦ button, to ask about it or have it make changes. It also reads your class sites and makes study questions. Nothing to set up.'
          : 'Kea’s AI comes with a free Kea account: sign in first (the Kea account step). Your documents and editors work without it.'}
      </p>
      {/* (M5, audit 2026-12-11: Kea Plus is never offered as a way to use a Claude subscription (memory kea-plus-own-ai),
          and the tour doesn't suggest the plan route at all; it stays in Settings for the people it's open to.) */}
      <p className="conn-note">Have your own AI key or a local model? Connect it with Kea Plus.</p>
      <div className="conn-acts">
        {!tour && (
          <button className={`btn sm ${more === 'plan' ? 'primary' : ''}`} onClick={() => setMore(more === 'plan' ? '' : 'plan')}>
            Use my own Claude plan
          </button>
        )}
        <button className={`btn sm ${more === 'own' ? 'primary' : ''}`} onClick={() => setMore(more === 'own' ? '' : 'own')}>
          Connect my own AI key or model
        </button>
        {!tour && (
          <button className="btn sm ghost" onClick={() => openSettings('assistant')}>
            AI settings
          </button>
        )}
      </div>
      {more === 'plan' && <PlanDrawer facts={facts} refresh={refresh} />}
      {more === 'own' && <OwnAiPanel />}
    </div>
  );
}

function CalLinkDrawer({ onLeave }: { onLeave?(): void }) {
  return (
    <div className="conn-drawer-body">
      <p className="conn-note">Kea makes a private link your calendar app subscribes to. It’s made from your Calendar: open it and press Share.</p>
      <div className="conn-acts">
        <button className="btn primary sm" onClick={goTo(() => void goPlaceOn('calendar'), onLeave)}>
          Open Calendar
        </button>
      </div>
    </div>
  );
}

function DriveDrawer({ item, onDone }: { item: ConnItem; onDone(): void }) {
  const [drives, setDrives] = useState<DriveInfo[] | null>(null);
  const [open, setOpen] = useState(false);
  const id = item.key.split(':')[1] as DriveId;
  useEffect(() => {
    safe(api.detectDrives(), [] as DriveInfo[]).then(setDrives);
  }, []);
  const d = drives?.find((x) => x.id === id);
  return (
    <div className="conn-drawer-body">
      <p className="conn-note">{isConnected(item) ? `${item.name} is on this PC: its files are on Home and in Files.` : `Kea uses ${item.name}’s own app on this PC. Kea sets it up, then you sign in in its window.`}</p>
      <div className="conn-acts">
        {!isConnected(item) && (
          <button className="btn primary sm" disabled={!drives} onClick={() => setOpen(true)}>
            Set up {item.name}
          </button>
        )}
        {isConnected(item) && (
          <button className="btn sm" onClick={goTo(() => goPlace('files'))}>
            Open Files
          </button>
        )}
      </div>
      {open && drives && (
        <ConnectDrives
          drives={d ? [d] : drives}
          onClose={() => (setOpen(false), onDone())}
          onChange={(next) => {
            setDrives(next);
            onDone();
          }}
        />
      )}
    </div>
  );
}

function AccountDrawer({ facts, onDone }: { facts: ConnFacts; onDone(): void }) {
  const hub = useHubStatus();
  if (!hub) return <p className="conn-note">Checking…</p>;
  if (hub.state === 'none')
    return (
      <div className="conn-drawer-body conn-signin">
        <SignInStart onDone={onDone} />
      </div>
    );
  return (
    <div className="conn-drawer-body">
      <p className="conn-note">{facts.account?.state === 'online' ? `Signed in${facts.account.email ? ` as ${facts.account.email}` : ''}. Your classes, Kea cloud and organizations follow you to every device.` : 'Your account is on this computer. Sign in online on the account page to sync it.'}</p>
      <div className="conn-acts">
        <button className="btn primary sm" onClick={() => openSettings('account')}>
          Account page
        </button>
        <button className="btn sm ghost" onClick={() => signOutAsked().then(onDone)}>
          Sign out
        </button>
      </div>
    </div>
  );
}

/** What opens under a connection: the panel that does that job. */
export function ConnDrawer({ item, facts, refresh, tour, onLeave }: { item: ConnItem; facts: ConnFacts; refresh(): void; tour?: boolean; onLeave?(): void }) {
  const hub = useHubStatus();
  if (item.state === 'unavailable') return <p className="conn-note">{item.detail || 'Not available in this copy of Kea or on this PC.'}</p>;
  if (item.state === 'needs-account' && item.kind !== 'ai-kea')
    return (
      <div className="conn-drawer-body">
        <p className="conn-note">This needs your Kea account. Sign in first: it’s free, with Google or Microsoft.</p>
        {hub?.state === 'none' && <SignInStart onDone={refresh} />}
      </div>
    );
  switch (item.kind) {
    case 'kea-account':
      return <AccountDrawer facts={facts} onDone={() => (refreshHub(), refresh())} />;
    case 'sync':
      return <SyncPicker compact />;
    case 'ai-kea':
      return <KeaAiDrawer facts={facts} refresh={refresh} tour={tour} />;
    case 'ai-plan':
      return <PlanDrawer facts={facts} refresh={refresh} />;
    case 'ai-own':
      return <OwnAiPanel />;
    case 'ai-claude-key':
    case 'ai-connectors':
      return (
        <div className="conn-drawer-body">
          <p className="conn-note">{item.kind === 'ai-connectors' ? 'Each of your Claude connectors has its own switch in AI settings, under Advanced.' : 'Your Claude API key is kept in AI settings, under Advanced.'}</p>
          <div className="conn-acts">
            <button className="btn primary sm" onClick={() => (item.kind === 'ai-connectors' && useSettings.getState().set({ 'ui.showAdvanced': true }), openSettings('assistant'))}>
              AI settings
            </button>
          </div>
        </div>
      );
    case 'google':
      return <GooglePanel />;
    case 'gcal':
      return <PackSlot name="connections.gcal" />;
    case 'cal-link':
      return <CalLinkDrawer onLeave={onLeave} />;
    case 'drive':
      return item.key.includes(':') ? <DriveDrawer item={item} onDone={refresh} /> : null;
    case 'site':
      return (
        <div className="conn-drawer-body">
          <p className="conn-note">{isConnected(item) ? 'Kea checks this class site in the background and keeps your classes, due dates and readings current.' : 'Add your classes in School: pick your school’s class site and sign in once. Kea keeps your classes and due dates up to date from then on.'}</p>
          <div className="conn-acts">
            <button className="btn primary sm" onClick={goTo(() => void goPlaceOn('school'), onLeave)}>
              Open School
            </button>
          </div>
        </div>
      );
    case 'org':
      return (
        <div className="conn-drawer-body">
          <p className="conn-note">{isConnected(item) ? 'Schedules, the time clock and shared folders from this organization are in Work.' : 'Your workplace gives you a join link or a code. Open Work and press Join.'}</p>
          <div className="conn-acts">
            <button className="btn primary sm" onClick={goTo(() => void goPlaceOn('work'), onLeave)}>
              Open Work
            </button>
          </div>
        </div>
      );
    case 'phone':
      return hub && hub.state !== 'none' ? (
        <div className="conn-drawer-body">
          <p className="conn-note">Install Kea on your Android phone, choose “Use my computer instead”, then scan the code shown here. No typing passwords on the phone.</p>
          <PhonePair status={hub} onChanged={refresh} />
        </div>
      ) : null;
    case 'pipe':
      return <PipelineConnections />;
    case 'keys':
      return <KeysPanel />;
    case 'mcp':
      return <McpPanel />;
    case 'api':
      return <ApiPanel />;
    case 'gensvc':
      return <GenServicePanel />;
    case 'control':
      return <ControlPanel />;
  }
  return null;
}

const STATE_WORD: Partial<Record<ConnItem['state'], string>> = { 'needs-account': 'Kea account', 'needs-plus': 'Kea Plus', unavailable: 'Not available' };

/** One connection: a row (Connected) or a card (Add a connection); opening it shows its drawer below. */
export function ConnEntry({ item, facts, refresh, open, onToggle, card = false, tour = false, onLeave }: { item: ConnItem; facts: ConnFacts; refresh(): void; open: boolean; onToggle(): void; card?: boolean; tour?: boolean; onLeave?(): void }) {
  const on = isConnected(item);
  const badge = STATE_WORD[item.state];
  const action = on ? 'Manage' : item.state === 'needs-plus' ? 'Learn more' : item.state === 'needs-account' ? 'Sign in first' : item.state === 'unavailable' ? 'Details' : item.key.includes(':') || item.kind === 'kea-account' ? 'Connect' : item.kind === 'sync' ? 'Choose' : 'Connect';
  return (
    <div className={`conn-entry ${card ? 'card' : 'row'} ${open ? 'open' : ''} ${item.state}`} data-conn={item.key}>
      <button className="conn-head" onClick={onToggle} aria-expanded={open}>
        <span className="conn-ico">
          <ConnIcon item={item} />
        </span>
        <span className="conn-txt">
          <span className="conn-name">
            {item.name}
            {badge && <span className={`conn-badge ${item.state}`}>{badge}</span>}
          </span>
          <span className="conn-detail">
            {on && (item.state === 'problem' ? <AlertTriangle size={12} className="conn-warn" /> : <Check size={12} className="conn-ok" />)}
            {badge ? '' : on ? item.detail || 'Connected' : item.detail}
          </span>
          {!tour && (card || !on) && <span className="conn-blurb">{item.blurb}</span>}
        </span>
        <span className="conn-act">
          {action} <ChevronDown size={14} className="conn-chev" />
        </span>
      </button>
      {open && (
        <div className="conn-drawer">
          <ConnDrawer item={item} facts={facts} refresh={refresh} tour={tour} onLeave={onLeave} />
        </div>
      )}
    </div>
  );
}

/** Settings → Connections. Search filters both lists; a category heading groups the cards to add. */
export function ConnectionsPanel({ autoFocus = false }: { autoFocus?: boolean }) {
  const [facts, refresh] = useConnFacts();
  const [q, setQ] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  // (Kea 0.143: a key, webhook or MCP address pasted into the search box goes to "Paste a key" instead, hidden.)
  const [pasted, setPasted] = useState<{ text: string; mcp: boolean } | null>(null);
  const advanced = useSettings((s) => !!s.values['ui.showAdvanced']);
  const items = useMemo(() => connectionItems(facts), [facts]);
  const shown = useMemo(() => searchConnections(items, q), [items, q]);
  const { connected, available } = splitConnections(shown);
  // Without Advanced, the "can't" ones (not in this copy) stay out of the way; searching shows them.
  const offer = available.filter((i) => advanced || q.trim() || i.state !== 'unavailable');
  const hidden = available.length - offer.length;
  const toggle = (k: string) => setOpen((cur) => (cur === k ? null : k));
  const searching = !!q.trim();
  const groups = CATEGORY_ORDER.map((c) => ({ c, list: offer.filter((i) => i.category === c) })).filter((g) => g.list.length);

  return (
    <div className="conn" data-testid="connections">
      <div className="conn-search">
        <Search size={16} />
        <input
          autoFocus={autoFocus}
          placeholder="Search, or paste any API key: Google, Canvas, OpenAI, ElevenLabs, Slack…"
          value={q}
          onChange={(e) => (looksPasteable(e.target.value) && e.target.value.length - q.length > 12 ? (setPasted({ text: e.target.value.trim(), mcp: false }), setQ('')) : setQ(e.target.value))}
          onPaste={(e) => {
            const t = e.clipboardData.getData('text').trim();
            if (!looksPasteable(t)) return;
            e.preventDefault();
            setPasted({ text: t, mcp: false });
          }}
          aria-label="Search connections"
        />
        {q && (
          <button className="icon-btn sm" title="Clear" onClick={() => setQ('')}>
            <X size={14} />
          </button>
        )}
      </div>

      {/* (The doctor shows once there's something of the person's own to test: keys, sign-ins, MCP servers, APIs, own AI.) */}
      {!searching && !!((facts.pipe || []).length || (facts.mcp || []).length || (facts.apis || []).length || (facts.ownAi || []).length) && <Doctor onOpen={(k) => setOpen(k)} onChanged={refresh} />}

      {pasted && (
        <div className="conn-quick" data-testid="conn-quick">
          <div className="conn-quick-head">
            {pasted.mcp ? <Plug size={15} /> : <KeyRound size={15} />} {pasted.mcp ? 'Connect this MCP server' : 'Connect what you pasted'}
            <span className="grow" />
            <button className="icon-btn sm" title="Close" onClick={() => setPasted(null)}>
              <X size={14} />
            </button>
          </div>
          {pasted.mcp ? (
            <McpPanel initialUrl={pasted.text} />
          ) : (
            <PasteKey key={pasted.text} initial={pasted.text} autoFocus onSaved={() => (setPasted(null), refresh())} onMcp={(url) => setPasted({ text: url, mcp: true })} />
          )}
        </div>
      )}

      <section className="conn-sec">
        <h3 className="conn-h">
          Connected <span className="conn-count">{connected.length}</span>
        </h3>
        {connected.length ? (
          <div className="conn-list">
            {connected.map((i) => (
              <ConnEntry key={i.key} item={i} facts={facts} refresh={refresh} open={open === i.key} onToggle={() => toggle(i.key)} />
            ))}
          </div>
        ) : (
          <p className="conn-empty">{searching ? 'Nothing connected matches that.' : 'Nothing yet. Pick one below to start.'}</p>
        )}
      </section>

      {/* (What each connection may do and spend, the tools Kea built, what it couldn't do: docs/contracts/stage7.md.) */}
      {!searching && <ConnectionExtras />}

      <section className="conn-sec">
        <h3 className="conn-h">Add a connection</h3>
        {!offer.length && <p className="conn-empty">{searching ? `Nothing to add matches “${q.trim()}”.` : 'Everything is connected.'}</p>}
        {groups.map((g) => (
          <div key={g.c} className="conn-group">
            {!searching && <div className="conn-cat">{CATEGORY_LABEL[g.c]}</div>}
            <div className="conn-grid">
              {g.list.map((i) => (
                <ConnEntry key={i.key} item={i} facts={facts} refresh={refresh} card open={open === i.key} onToggle={() => toggle(i.key)} />
              ))}
            </div>
          </div>
        ))}
        {hidden > 0 && (
          <p className="conn-empty">
            {hidden} more {hidden === 1 ? 'isn’t' : 'aren’t'} available in this copy of Kea or on this PC.{' '}
            <button className="btn link sm" onClick={() => useSettings.getState().set({ 'ui.showAdvanced': true })}>
              Show {hidden === 1 ? 'it' : 'them'}
            </button>
          </p>
        )}
      </section>
      <p className="conn-foot">
        <ShieldCheck size={12} /> Kea only connects what you turn on. Keys you add stay on this PC, protected by Windows, and go only to the service they’re for.
      </p>
    </div>
  );
}

/** Open Settings → Connections (the Kea menu, the account menu, Home). */
export const openConnections = () => openSettings('connections');
