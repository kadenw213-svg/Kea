// Connections (Settings → Connections and the welcome tour's "Set up your connections"): every outside thing Kea can
// link to, in one list. This file is the pure part: the catalog, what each one's state is from a snapshot of facts the
// window gathered (components/connections/Connections.tsx), and searching them. Nothing here talks to the main process,
// so the rules are tested in Node (test/connections/connections.test.mjs).
//
// The actual connecting stays in the panels that already do it (GooglePanel, OwnAiPanel, PhonePair, SyncPicker,
// ControlPanel, the pipelines' Connections, ConnectDrives); this only decides what to show and in which group.

export type ConnCategory = 'account' | 'ai' | 'google' | 'files' | 'calendar' | 'school' | 'devices' | 'apps';
export const CATEGORY_LABEL: Record<ConnCategory, string> = {
  account: 'Kea account',
  ai: 'AI',
  google: 'Google',
  files: 'Files and cloud drives',
  calendar: 'Calendar',
  school: 'School and work',
  devices: 'Phone',
  apps: 'Apps and automation'
};
export const CATEGORY_ORDER: ConnCategory[] = ['account', 'ai', 'google', 'files', 'calendar', 'school', 'devices', 'apps'];

/**
 * on: connected and working. problem: connected but something needs a look (shown with the connected ones).
 * off: can be connected. needs-account / needs-plus: needs a Kea account or Kea Plus first. unavailable: not in this
 * copy of Kea or on this PC. loading: not known yet.
 */
export type ConnState = 'on' | 'problem' | 'off' | 'needs-account' | 'needs-plus' | 'unavailable' | 'loading';

export interface ConnDef {
  id: string;
  name: string;
  /** One line: what it does for you. */
  blurb: string;
  category: ConnCategory;
  /** Extra words people may search with. */
  words: string;
  /** Not offered under "Add a connection" (it's shown only while connected). */
  onlyConnected?: boolean;
  /** Can be connected more than once ("Add another"): it stays under "Add a connection" while some are connected. */
  many?: boolean;
}

/** The fixed catalog. Items made per account, drive, site or organization use these ids as their `kind`. */
export const CATALOG: ConnDef[] = [
  { id: 'kea-account', name: 'Kea account', category: 'account', blurb: 'One sign-in with Google or Microsoft for Kea’s AI, your classes, Kea cloud, your phone and organizations.', words: 'sign in login log in google microsoft email account hub profile' },
  { id: 'sync', name: 'Where your things sync', category: 'account', blurb: 'Kea cloud, OneDrive, Google Drive, Dropbox or any synced folder for your classes, documents and phone files.', words: 'sync kea cloud storage onedrive google drive dropbox folder backup devices' },
  { id: 'ai-kea', name: 'Kea’s AI', category: 'ai', blurb: 'The AI in the sidebar, Scholar and pipelines. Included with your Kea account, nothing to set up.', words: 'ai assistant claude chat sidebar included free' },
  { id: 'ai-plan', name: 'Your own Claude plan', category: 'ai', blurb: 'Use your Claude Pro or Max plan for Kea’s AI instead of Kea’s allowance. Part of Kea Plus.', words: 'claude pro max subscription anthropic own plan plus' },
  { id: 'ai-own', name: 'Your own AI keys and models', category: 'ai', blurb: 'OpenAI, Gemini, Claude API, Grok, Mistral, DeepSeek, OpenRouter, or a model on your PC (Ollama, LM Studio). Part of Kea Plus.', words: 'api key openai chatgpt gpt gemini google xai grok mistral deepseek openrouter ollama lm studio local model llama plus own', many: true },
  { id: 'ai-claude-key', name: 'Claude API key', category: 'ai', blurb: 'An Anthropic API key saved for the AI sidebar.', words: 'anthropic api key claude', onlyConnected: true },
  { id: 'ai-connectors', name: 'Your Claude connectors', category: 'ai', blurb: 'Connectors from your own Claude that Kea’s AI may look things up with.', words: 'connectors mcp claude tools', onlyConnected: true },
  { id: 'google', name: 'Google', category: 'google', blurb: 'Open and save Google Docs, Sheets and Slides in Kea, find contacts, and send emails you approve.', words: 'google drive docs sheets slides gmail contacts email' },
  { id: 'gcal', name: 'Google Calendar', category: 'calendar', blurb: 'Kea keeps a “Kea” calendar in your Google Calendar up to date with your classes, due dates and events.', words: 'google calendar sync events schedule' },
  { id: 'cal-link', name: 'Calendar link (Apple, Outlook)', category: 'calendar', blurb: 'A private link that shows your Kea calendar in Apple Calendar, Outlook or any calendar app.', words: 'ical ics apple outlook calendar subscribe link share' },
  { id: 'drive', name: 'Cloud drive', category: 'files', blurb: 'OneDrive, Google Drive, Dropbox or iCloud on this PC: their files show on Home and in Files.', words: 'onedrive google drive dropbox icloud cloud files folder microsoft apple', many: true },
  { id: 'site', name: 'Class site', category: 'school', blurb: 'D2L Brightspace, Canvas, Blackboard, Moodle, Schoology or Google Classroom: Kea keeps your classes and due dates up to date.', words: 'school class canvas d2l brightspace blackboard moodle schoology classroom lms college university', many: true },
  { id: 'org', name: 'Organization (Work)', category: 'school', blurb: 'Join your workplace’s Kea server with its link or code for schedules, time clock and shared folders.', words: 'work job organization employer schedule shifts time clock keas join server', many: true },
  { id: 'phone', name: 'Kea on your phone', category: 'devices', blurb: 'Sign in Kea for Android from this computer by scanning a code. Your classes, calendar and files follow you.', words: 'phone android mobile pair qr code device' },
  { id: 'keys', name: 'API keys for AI and creator tools', category: 'apps', blurb: 'ElevenLabs, OpenAI, Higgsfield, Runway, Replicate, Gemini, Notion and more, for your pipelines.', words: 'api key keys token paste elevenlabs openai chatgpt higgsfield runway replicate fal flux stability gemini google kling luma heygen hedra ideogram recraft sync lipsync upscale anthropic claude openrouter deepseek groq grok xai mistral hugging face github stripe notion airtable slack discord teams zapier make webhook voice image video music creator', many: true },
  { id: 'mcp', name: 'Tools from an MCP server', category: 'apps', blurb: 'Connect Notion, Linear, Canva, GitHub or any MCP server by its address: its tools become steps you can add to pipelines.', words: 'mcp server tools model context protocol notion linear canva github sentry stripe supabase hugging face exa deepwiki agent connector plugin', many: true },
  { id: 'api', name: 'Your own API', category: 'apps', blurb: 'Paste an API’s OpenAPI description or a curl command from its docs: its operations become tools the AI can call and steps you can add.', words: 'api openapi swagger curl rest http endpoint operations tools agent import yaml json', many: true },
  { id: 'gensvc', name: 'Your own generation service', category: 'apps', blurb: 'Any picture, video, voice, music or sound API Kea doesn’t have built in: paste a curl example or its OpenAPI, test it, then use it in Generate steps like a built-in provider.', words: 'generate generation image picture video voice tts music sound sfx api custom service own comfyui stable diffusion automatic1111 flux bfl black forest labs minimax suno provider endpoint curl openapi', many: true },
  { id: 'pipe', name: 'Service for pipelines', category: 'apps', blurb: 'Sign in to Microsoft 365, HubSpot, GitHub, Zoom or Dropbox, or save a key or Slack, Discord or Teams address for pipeline steps.', words: 'pipelines automation api key token webhook slack discord teams zapier make microsoft 365 outlook hubspot github zoom dropbox oauth password', many: true },
  { id: 'control', name: 'Let another app use Kea', category: 'apps', blurb: 'Let an AI app or agent you trust work in Kea’s editors through MCP, with its own key you can take back.', words: 'mcp agent automation app api control desktop connect app' }
];
export const defOf = (id: string) => CATALOG.find((d) => d.id === id)!;

/** What the window knows right now. null: not known (yet), or this copy of Kea can't say. */
export interface ConnFacts {
  account: { state: 'none' | 'offline' | 'linked' | 'online' | string; email: string | null; signedIn: boolean; reachable: boolean; canSignIn: boolean } | null;
  sync: { kind: string; label: string; locked?: boolean; available?: boolean } | null;
  aiRoute: 'kea' | 'plan' | 'api';
  /** assistant.provider as set (the route above is what really runs). */
  aiChoice: 'kea' | 'plan' | 'api';
  /** Kea Plus allows own AI now (null: not known, or this Kea has no Plus). */
  plus: { allowed: boolean; claudePlan: boolean } | null;
  plan: { loggedIn: boolean; email: string } | null;
  ownAi: { id: string; name: string; provider: string }[] | null;
  claudeKey: boolean;
  connectorsOn: boolean;
  google: { configured: boolean; drive: boolean; contacts: boolean; mail: boolean; email: string | null } | null;
  gcal: { connected: boolean; email: string | null; error: string | null } | null;
  calLink: { enabled: boolean; signedIn: boolean } | null;
  drives: { id: string; label: string; installed: boolean; accounts: { label: string }[] }[] | null;
  sites: { id: string; label: string; home: string; lastCheck: { ok: boolean; label: string } | null }[] | null;
  orgs: { serverId: string; name: string | null; url: string; signedOut: boolean }[] | null;
  phones: { name: string }[] | null;
  pipe: { id: string; name: string; kind: string; signInAgain: boolean }[] | null;
  /** MCP servers connected for pipelines (Kea 0.143, pipelines/mcpServers.ts). */
  mcp?: { url: string; name: string; tools: number; connection: string }[] | null;
  /** Saved APIs (Kea 0.150, pipelines/savedApis.ts). */
  apis?: { name: string; ops: number; host: string }[] | null;
  /** Your own generation services (Kea 0.152, pipelines/genServices.ts). */
  gensvc?: { name: string; kinds: string[]; host: string }[] | null;
  control: { enabled: boolean; clients: number } | null;
}
export const NO_FACTS: ConnFacts = { account: null, sync: null, aiRoute: 'kea', aiChoice: 'kea', plus: null, plan: null, ownAi: null, claudeKey: false, connectorsOn: false, google: null, gcal: null, calLink: null, drives: null, sites: null, orgs: null, phones: null, pipe: null, control: null };

export interface ConnItem {
  /** Unique: the catalog id, or kind:instance ("drive:onedrive", "pipe:3f9a"). */
  key: string;
  /** The catalog entry it belongs to. */
  kind: string;
  name: string;
  blurb: string;
  category: ConnCategory;
  words: string;
  state: ConnState;
  /** Plain words for its state: "Signed in as sam@example.com", "Needs Kea Plus". */
  detail: string;
}

const item = (d: ConnDef, state: ConnState, detail: string, over: Partial<ConnItem> = {}): ConnItem => ({ key: d.id, kind: d.id, name: d.name, blurb: d.blurb, category: d.category, words: d.words, state, detail, ...over });
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** Every connection with its state, in catalog order (per-instance items next to their kind). */
export function connectionItems(f: ConnFacts): ConnItem[] {
  const out: ConnItem[] = [];
  const signedIn = !!f.account && f.account.state !== 'none';
  const online = !!f.account?.signedIn;
  const needAccount = (d: ConnDef, s: ConnState, detail: string) => (f.account == null ? item(d, 'loading', '') : !signedIn ? item(d, 'needs-account', 'Sign in to your Kea account first') : item(d, s, detail));
  for (const d of CATALOG) {
    switch (d.id) {
      case 'kea-account': {
        const a = f.account;
        if (!a) out.push(item(d, 'loading', 'Checking…'));
        else if (a.state === 'none') out.push(item(d, a.canSignIn ? 'off' : 'unavailable', a.canSignIn ? (a.reachable ? 'Not signed in' : 'Not signed in. Sign-in works once Kea can reach your Kea account.') : 'Sign-in isn’t available in this copy of Kea'));
        else if (a.state === 'online') out.push(item(d, 'on', a.email ? `Signed in as ${a.email}` : 'Signed in'));
        else out.push(item(d, 'problem', `${a.email ? `${a.email}: ` : ''}${a.state === 'offline' ? 'on this computer only. Sign in online to sync.' : 'not online right now. Kea tries again by itself.'}`));
        break;
      }
      case 'sync': {
        const s = f.sync;
        if (!s) out.push(item(d, 'loading', ''));
        else if (s.kind === 'off') out.push(item(d, 'off', 'Syncing is off: everything stays on this PC'));
        else out.push(item(d, s.locked || s.available === false ? 'problem' : 'on', s.locked ? `${s.label}: waits until your Kea account is online` : s.available === false ? `${s.label} isn’t on this PC` : `Syncs through ${s.label}`));
        break;
      }
      case 'ai-kea':
        if (!f.account) out.push(item(d, 'loading', ''));
        else if (!signedIn) out.push(item(d, 'needs-account', 'Sign in to your Kea account to use it'));
        else out.push(item(d, 'on', f.aiRoute === 'kea' ? (f.aiChoice === 'kea' ? 'Runs AI features' : 'Runs AI features until Kea Plus is on') : 'Ready if your own AI isn’t'));
        break;
      case 'ai-plan': {
        const using = f.aiChoice === 'plan';
        if (f.plus && !f.plus.claudePlan) out.push(item(d, using ? 'problem' : 'unavailable', 'Switched off for now: connect an API key instead'));
        else if (f.plus && !f.plus.allowed) out.push(item(d, using ? 'problem' : 'needs-plus', using ? 'Waiting for Kea Plus: AI runs on Kea’s AI meanwhile' : 'Needs Kea Plus'));
        else if (using && f.plan?.loggedIn) out.push(item(d, 'on', `Runs AI features${f.plan.email ? ` (${f.plan.email})` : ''}`));
        else if (using) out.push(item(d, 'problem', 'Not signed in to Claude yet'));
        else out.push(item(d, 'off', f.plan?.loggedIn ? 'Signed in to Claude, not in use' : 'Not set up'));
        break;
      }
      case 'ai-own': {
        const list = f.ownAi || [];
        const blocked = !!f.plus && !f.plus.allowed;
        for (const c of list) out.push(item(d, blocked ? 'problem' : 'on', blocked ? `${c.provider}: waits for Kea Plus` : c.provider, { key: `ai-own:${c.id}`, name: c.name }));
        out.push(item(d, f.ownAi == null ? 'loading' : blocked ? 'needs-plus' : 'off', blocked ? 'Needs Kea Plus' : list.length ? `Add another (${plural(list.length, 'connected')})` : 'Not set up'));
        break;
      }
      case 'ai-claude-key':
        out.push(item(d, f.claudeKey ? (f.aiChoice === 'api' ? 'on' : 'off') : 'off', f.claudeKey ? (f.aiChoice === 'api' ? 'Runs the AI sidebar' : 'Saved, not in use') : ''));
        break;
      case 'ai-connectors':
        out.push(item(d, f.aiChoice === 'plan' && f.connectorsOn ? 'on' : 'off', 'Used with your own Claude plan'));
        break;
      case 'google': {
        const g = f.google;
        if (!g) out.push(item(d, 'loading', ''));
        else if (!g.configured) out.push(item(d, 'unavailable', 'Not available in this copy of Kea'));
        else {
          const parts = [g.drive && 'Drive', g.contacts && 'Contacts', g.mail && 'Gmail sending'].filter(Boolean) as string[];
          if (!parts.length) out.push(item(d, 'off', ''));
          else out.push(item(d, parts.length === 3 ? 'on' : 'problem', `${g.email ? `${g.email} · ` : ''}${parts.join(', ')}${parts.length < 3 ? ' (not everything)' : ''}`));
        }
        break;
      }
      case 'gcal': {
        const g = f.gcal;
        if (!g) out.push(item(d, f.google && !f.google.configured ? 'unavailable' : 'loading', f.google && !f.google.configured ? 'Not available in this copy of Kea' : ''));
        else if (!g.connected) out.push(item(d, 'off', ''));
        else out.push(item(d, g.error ? 'problem' : 'on', g.error || `Syncing to the Kea calendar${g.email ? ` in ${g.email}` : ''}`));
        break;
      }
      case 'cal-link': {
        const c = f.calLink;
        if (!c) out.push(item(d, 'loading', ''));
        else if (c.enabled) out.push(item(d, 'on', 'Your private link is on'));
        else out.push(needAccount(d, 'off', ''));
        break;
      }
      case 'drive': {
        if (f.drives == null) {
          out.push(item(d, 'loading', ''));
          break;
        }
        for (const dr of f.drives) {
          const on = dr.accounts.length > 0;
          const names = dr.accounts.map((a) => a.label).filter((l) => l && l !== dr.label);
          out.push(item(d, on ? 'on' : 'off', on ? `On this PC${names.length ? `: ${names.join(', ')}` : ''}` : dr.installed ? 'Installed, not signed in' : 'Not on this PC', { key: `drive:${dr.id}`, name: dr.label, blurb: `${dr.label}’s own app on this PC: its files show on Home and in Files, and Kea can sync through it.` }));
        }
        break;
      }
      case 'site':
        for (const s of f.sites || []) {
          if (!s.home) continue;
          out.push(item(d, s.lastCheck && !s.lastCheck.ok ? 'problem' : 'on', s.lastCheck ? `Last checked: ${s.lastCheck.label}` : 'Set up', { key: `site:${s.id}`, name: s.label || d.name }));
        }
        out.push(item(d, f.sites == null ? 'loading' : 'off', (f.sites || []).some((s) => s.home) ? 'Add another school' : 'Add your classes in School'));
        break;
      case 'org':
        for (const o of f.orgs || []) out.push(item(d, o.signedOut ? 'problem' : 'on', o.signedOut ? 'This organization signed you out' : 'Joined', { key: `org:${o.serverId}`, name: o.name || o.url }));
        out.push(f.orgs == null ? item(d, 'loading', '') : needAccount(d, 'off', 'Join with a link or code'));
        break;
      case 'phone': {
        const p = f.phones;
        if (p && p.length) out.push(item(d, online ? 'on' : 'problem', online ? p.map((x) => x.name).join(', ') : `${p.map((x) => x.name).join(', ')} · your Kea account is offline`));
        else if (!f.account) out.push(item(d, 'loading', ''));
        else if (!signedIn) out.push(item(d, 'needs-account', 'Sign in to your Kea account first'));
        else out.push(item(d, 'off', online ? 'No phone signed in yet' : 'Needs your Kea account online'));
        break;
      }
      case 'keys':
        out.push(item(d, f.pipe == null ? 'loading' : 'off', 'Paste a key to connect it'));
        break;
      case 'mcp':
        for (const m of f.mcp || []) out.push(item(d, 'on', `${plural(m.tools, 'tool')}${m.connection ? ' · signed in' : ''}`, { key: `mcp:${m.url}`, name: m.name }));
        out.push(item(d, f.mcp == null ? 'loading' : 'off', (f.mcp || []).length ? 'Add another server' : 'Pick one or paste its address'));
        break;
      case 'gensvc':
        for (const g of f.gensvc || []) out.push(item(d, 'on', `${g.kinds.join(', ')}${g.host ? ` · ${g.host}` : ''}`, { key: `gensvc:${g.name}`, name: g.name }));
        out.push(item(d, f.gensvc == null ? 'loading' : 'off', (f.gensvc || []).length ? 'Add another service' : 'Paste a curl example, its OpenAPI, or fill in a form'));
        break;
      case 'api':
        for (const a of f.apis || []) out.push(item(d, 'on', `${plural(a.ops, 'operation')}${a.host ? ` · ${a.host}` : ''}`, { key: `api:${a.name}`, name: a.name }));
        out.push(item(d, f.apis == null ? 'loading' : 'off', (f.apis || []).length ? 'Add another API' : 'Paste its OpenAPI description or a curl command'));
        break;
      case 'pipe':
        for (const c of f.pipe || []) out.push(item(d, c.signInAgain ? 'problem' : 'on', c.signInAgain ? 'Sign in again: the service no longer accepts it' : c.kind === 'oauth' ? 'Signed in, for pipelines' : 'Saved key, for pipelines', { key: `pipe:${c.id}`, name: c.name }));
        out.push(item(d, f.pipe == null ? 'loading' : 'off', (f.pipe || []).length ? 'Add another' : ''));
        break;
      case 'control': {
        const c = f.control;
        if (!c) out.push(item(d, 'loading', ''));
        else out.push(item(d, c.enabled ? 'on' : 'off', c.enabled ? (c.clients ? `On · ${plural(c.clients, 'app')}` : 'On · no apps yet') : ''));
        break;
      }
    }
  }
  return out;
}

export const isConnected = (i: ConnItem) => i.state === 'on' || i.state === 'problem';

/**
 * The two lists: Connected (on, or on with a problem) and Add a connection (the rest that can be offered). A kind that
 * can be added again ("many") stays offered; one shown only while connected never is. Each list keeps catalog order.
 */
export function splitConnections(items: ConnItem[]): { connected: ConnItem[]; available: ConnItem[] } {
  const connected: ConnItem[] = [];
  const available: ConnItem[] = [];
  for (const i of items) {
    const d = defOf(i.kind);
    if (isConnected(i)) connected.push(i);
    else if (!d.onlyConnected && i.state !== 'loading') available.push(i);
  }
  // (A per-instance kind's "add" item is offered even while some are connected: "Add another".)
  return { connected, available };
}

const norm = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[’']/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

/**
 * Search: every word typed must start a word in the name, blurb, extra words, category or state (so "drive" finds
 * Google Drive and OneDrive, "canvas" finds Class site). Name matches rank first. An empty search returns all.
 */
export function searchConnections(items: ConnItem[], q: string): ConnItem[] {
  const words = norm(q).split(' ').filter(Boolean);
  if (!words.length) return items;
  const scored: { i: ConnItem; s: number; n: number }[] = [];
  items.forEach((i, n) => {
    const name = ` ${norm(i.name)}`;
    const rest = ` ${norm([i.blurb, i.words, CATEGORY_LABEL[i.category], i.detail].join(' '))}`;
    let s = 0;
    for (const w of words) {
      if (name.includes(` ${w}`)) s += 3;
      else if (rest.includes(` ${w}`)) s += 1;
      else if (w.length >= 4 && (name + rest).includes(w)) s += 0.5;
      else return;
    }
    scored.push({ i, s, n });
  });
  return scored.sort((a, b) => b.s - a.s || a.n - b.n).map((x) => x.i);
}

/** The ones the welcome tour walks through, in order. */
export const TOUR_KEYS = ['kea-account', 'google', 'ai-kea', 'phone'] as const;
/**
 * The connections the first-run tour walks through, from how the person said they use Kea: the four everyone gets,
 * plus their class site for School and their organization for Work. (The only place Kea asks; after that School and
 * Work turn on by themselves from what's connected: lib/autoModes.ts.)
 */
export function tourKeys(m: { school?: boolean; personal?: boolean; work?: boolean }): string[] {
  return ['kea-account', ...(m.school ? ['site'] : []), ...(m.work ? ['org'] : []), 'google', 'ai-kea', 'phone'];
}

/** For a badge: how many are connected, and how many of those need a look. */
export function connectionCounts(items: ConnItem[]) {
  const c = items.filter(isConnected);
  return { connected: c.length, problems: c.filter((i) => i.state === 'problem').length };
}
