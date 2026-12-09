// Pipelines, other apps (Kea 0.138, gap audit #21, #22 and P2): ready-made steps for Microsoft 365 (Outlook email,
// Outlook calendar, Excel in OneDrive), Stripe and Shopify (read only), Notion and Airtable. Declared here; what they do
// at run time is in nodes/apps.ts.
//
// Each one is a friendly form over a web request ("Call a web address") with a Connection: the step builds the request
// (appCall below, pure and tested), the main process signs it with the Connection for that site only (electron/
// pipelines/web.cjs), and the answer is turned back into plain items (appRead). Steps that send or change something
// ask first by default ("Ask me before it sends"), like every sending step.
//
// Pure: no app imports, so the tests load it directly.
import { CATEGORIES, registerSpec } from './specs';
import { ASK_FIRST_FIELD } from './approval';
import type { FieldSpec, Item, NodeSpec } from './types';

if (!CATEGORIES.some((c) => c.id === 'apps-out')) CATEGORIES.push({ id: 'apps-out', label: 'Other apps', color: '#a8c7fa' });

const IN = [{ id: 'in', label: 'In' }];
const OUT = [{ id: 'out', label: 'Out' }];
const clip = (s: any, n = 40) => {
  const t = String(s ?? '').replace(/\s+/g, ' ').trim();
  return t.length > n ? `${t.slice(0, n)}…` : t;
};

export const GRAPH = 'https://graph.microsoft.com/v1.0';
const MS_HELP =
  'The name of a “Sign in with a service” connection for Microsoft 365 (Settings → Pipelines → Connections → Sign in with a service → Microsoft 365). Kea signs in with its own Microsoft app, so you only pick your account. A work or school account may need your IT admin to allow Kea.';
const CONN = (placeholder: string, help: string): FieldSpec => ({ key: 'connection', type: 'text', label: 'Connection', default: '', required: true, placeholder, help });
const EACH = (label: string, def: boolean, help: string): FieldSpec => ({ key: 'each', type: 'toggle', label, default: def, help });
const ASK = (help?: string): FieldSpec => ({ ...ASK_FIRST_FIELD, ...(help ? { help } : {}) });
const MAX_ITEMS: FieldSpec = { key: 'maxItems', type: 'number', label: 'At most this many items', default: 100, min: 1, max: 5000, advanced: true, help: 'Kea stops asking for more pages once it has this many.' };
const MAX_WRITES = (what: string): FieldSpec => ({ key: 'maxWrites', type: 'number', label: `At most this many ${what} a run`, default: 50, min: 1, max: 500, advanced: true, help: 'A safety limit: more than this and the step stops before doing any.' });
const needConn = (c: Record<string, any>) => (String(c.connection || '').trim() ? [] : [{ level: 'error' as const, text: 'needs the name of a saved connection (Settings → Pipelines → Connections).' }]);

// ---------- Values ----------
/** "a@x.com, b@y.org" → the addresses, trimmed (checked by the step before anything is sent). */
export const addressList = (s: any): string[] =>
  String(s ?? '')
    .split(/[\n,;]+/)
    .map((x) => (/<([^<>]+)>\s*$/.exec(x)?.[1] || x).trim())
    .filter(Boolean);
const EMAIL = /^[^\s@<>"',;]+@[^\s@<>"',;]+\.[^\s@<>"',;]+$/;
export const badAddresses = (list: string[]) => list.filter((a) => !EMAIL.test(a));

/** A date and time typed by a person or given by an earlier step, as a Date (local time), or throws in plain words. */
export function whenOf(v: any, label: string): Date {
  if (v instanceof Date) return v;
  const s = String(v ?? '').trim();
  if (!s) throw new Error(`${label} is empty.`);
  // (2026-12-10 14:00 and 2026-12-10T14:00 are local times; a date alone is midnight local.)
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?$/.exec(s);
  const d = m ? new Date(+m[1], +m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0), +(m[6] || 0)) : new Date(s);
  if (isNaN(d.getTime())) throw new Error(`${label}: “${clip(s, 40)}” isn’t a date and time Kea understands (for example 2026-12-10 14:00).`);
  return d;
}
/** Graph's dateTimeTimeZone, always in UTC (so the PC's own time zone is applied once, here). */
const graphTime = (d: Date) => ({ dateTime: d.toISOString().replace(/\.\d{3}Z$/, ''), timeZone: 'UTC' });
const dayOf = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** The start and end of a "Which days" choice, from now. */
export function rangeOf(c: Record<string, any>, now = new Date()): { from: Date; to: Date } {
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const days = c.range === 'today' ? 1 : c.range === 'week' ? 7 : c.range === 'month' ? 30 : 0;
  if (days) return { from: c.range === 'today' ? start : now, to: new Date(start.getTime() + days * 86400000) };
  const from = whenOf(c.from, 'From');
  const to = c.to ? whenOf(c.to, 'To') : new Date(from.getTime() + 7 * 86400000);
  if (to <= from) throw new Error('“To” has to be after “From”.');
  return { from, to };
}

/** Rows of { name, value } with a name. */
const pairs = (rows: any): { name: string; value: string }[] => (Array.isArray(rows) ? rows : []).map((r) => ({ name: String(r?.name ?? '').trim(), value: String(r?.value ?? '') })).filter((r) => r.name);
/** A value typed in a form as what it looks like: numbers, true/false, else text. */
export function typed(v: string, as: string = 'auto'): any {
  const s = String(v ?? '');
  if (as === 'text') return s;
  if (as === 'number') return s.trim() === '' ? null : Number(s);
  if (as === 'yesno') return /^(true|yes|1|on|x)$/i.test(s.trim());
  if (as === 'auto') {
    if (/^-?\d+(\.\d+)?$/.test(s.trim()) && s.trim().length < 16) return Number(s);
    if (/^(true|false)$/i.test(s.trim())) return s.trim().toLowerCase() === 'true';
  }
  return s;
}

// ---------- The requests ----------
/** One request a step makes: the HTTP step's settings, plus what it is for people (approval card and activity log). */
export interface AppCall {
  method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  url: string;
  query?: { name: string; value: string }[];
  headers?: { name: string; value: string }[];
  body?: any;
  /** It sends or changes something (asks first by default). */
  writes: boolean;
  /** For the approval card: a title and the fields shown. */
  title: string;
  preview: { label: string; value: string; long?: boolean }[];
  /** Follow the Link header for more pages (Shopify), and where the list is. */
  linkPages?: { itemsPath: string; maxPages: number };
}

const q = (o: Record<string, any>) =>
  Object.entries(o)
    .filter(([, v]) => v !== undefined && v !== null && v !== '')
    .map(([name, value]) => ({ name, value: String(value) }));
const unix = (d: Date) => String(Math.floor(d.getTime() / 1000));

/**
 * The request (or requests: Airtable adds 10 records at a time) a step makes for these values. `c`: the step's
 * settings with {{ }} filled in; `rows`: for steps that add several records at once, each record's values. Throws in
 * plain words for a setting that's wrong.
 */
export function appCall(type: string, c: Record<string, any>, now = new Date()): AppCall {
  switch (type) {
    case 'ms-mail-send': {
      const to = addressList(c.to);
      const cc = addressList(c.cc);
      const bcc = addressList(c.bcc);
      const bad = badAddresses([...to, ...cc, ...bcc]);
      if (bad.length) throw new Error(`${bad.map((b) => `“${clip(b, 60)}”`).join(', ')} ${bad.length === 1 ? 'isn’t an email address' : 'aren’t email addresses'}.`);
      if (!to.length) throw new Error('The email has no one to send to.');
      const rcpt = (l: string[]) => l.map((address) => ({ emailAddress: { address } }));
      return {
        method: 'POST',
        url: `${GRAPH}/me/sendMail`,
        body: { message: { subject: String(c.subject ?? ''), body: { contentType: c.format === 'html' ? 'HTML' : 'Text', content: String(c.body ?? '') }, toRecipients: rcpt(to), ...(cc.length ? { ccRecipients: rcpt(cc) } : {}), ...(bcc.length ? { bccRecipients: rcpt(bcc) } : {}) }, saveToSentItems: c.saveSent !== false },
        writes: true,
        title: `Email to ${clip(to.join(', '), 60)}`,
        preview: [{ label: 'To', value: to.join(', ') }, ...(cc.length ? [{ label: 'Cc', value: cc.join(', ') }] : []), { label: 'Subject', value: String(c.subject ?? '') }, { label: 'Body', value: String(c.body ?? ''), long: true }]
      };
    }
    case 'ms-cal-add': {
      const title = String(c.title ?? '').trim();
      if (!title) throw new Error('The event has no title.');
      const start = whenOf(c.start, 'Starts');
      const allDay = !!c.allDay;
      const end = c.end ? whenOf(c.end, 'Ends') : new Date(start.getTime() + (allDay ? 1440 : Math.max(5, Number(c.minutes) || 60)) * 60000);
      if (end <= start) throw new Error('The event ends before it starts.');
      const people = addressList(c.attendees);
      const bad = badAddresses(people);
      if (bad.length) throw new Error(`People to invite: ${bad.map((b) => `“${clip(b, 60)}”`).join(', ')} ${bad.length === 1 ? 'isn’t an email address' : 'aren’t email addresses'}.`);
      const s = allDay ? { dateTime: `${dayOf(start)}T00:00:00`, timeZone: 'UTC' } : graphTime(start);
      const e = allDay ? { dateTime: `${dayOf(new Date(Math.max(end.getTime(), start.getTime() + 86400000)))}T00:00:00`, timeZone: 'UTC' } : graphTime(end);
      const cal = String(c.calendar || '').trim();
      return {
        method: 'POST',
        url: cal ? `${GRAPH}/me/calendars/${encodeURIComponent(cal)}/events` : `${GRAPH}/me/events`,
        body: { subject: title, ...(String(c.notes ?? '').trim() ? { body: { contentType: 'Text', content: String(c.notes) } } : {}), start: s, end: e, isAllDay: allDay, ...(String(c.location ?? '').trim() ? { location: { displayName: String(c.location).trim() } } : {}), ...(people.length ? { attendees: people.map((address) => ({ emailAddress: { address }, type: 'required' })) } : {}) },
        writes: true,
        title: `Event “${clip(title, 50)}”`,
        preview: [{ label: 'Title', value: title }, { label: 'When', value: allDay ? `${dayOf(start)} (all day)` : `${start.toLocaleString()} – ${end.toLocaleTimeString()}` }, ...(people.length ? [{ label: 'Invites', value: people.join(', ') }] : []), ...(String(c.location ?? '').trim() ? [{ label: 'Where', value: String(c.location) }] : [])]
      };
    }
    case 'ms-cal-read': {
      const { from, to } = rangeOf(c, now);
      return {
        method: 'GET',
        url: `${GRAPH}/me/calendarView`,
        query: q({ startDateTime: from.toISOString(), endDateTime: to.toISOString(), $top: Math.min(100, Math.max(1, Number(c.maxItems) || 100)), $orderby: 'start/dateTime', $select: 'subject,start,end,location,organizer,webLink,bodyPreview,isAllDay,attendees' }),
        headers: [{ name: 'Prefer', value: 'outlook.timezone="UTC"' }],
        writes: false,
        title: 'Read the calendar',
        preview: []
      };
    }
    case 'ms-mail-read': {
      const folder = String(c.folder || 'inbox').trim() || 'inbox';
      const filters = [...(c.unread !== false ? ['isRead eq false'] : []), ...(String(c.from || '').trim() ? [`from/emailAddress/address eq '${String(c.from).trim().replace(/'/g, "''")}'`] : [])];
      return {
        method: 'GET',
        url: `${GRAPH}/me/mailFolders/${encodeURIComponent(folder)}/messages`,
        query: q({ $top: Math.min(50, Math.max(1, Number(c.maxItems) || 25)), $select: 'subject,from,receivedDateTime,bodyPreview,isRead,webLink,hasAttachments', ...(filters.length ? { $filter: filters.join(' and ') } : { $orderby: 'receivedDateTime desc' }) }),
        writes: false,
        title: 'Read email',
        preview: []
      };
    }
    case 'ms-excel-add': {
      const file = String(c.file || '').trim().replace(/^\/+/, '');
      if (!file) throw new Error('Say which workbook in your OneDrive (for example Documents/Leads.xlsx).');
      if (!/\.xlsx$/i.test(file)) throw new Error('The workbook has to be an .xlsx file in your OneDrive.');
      const table = String(c.table || '').trim();
      if (!table) throw new Error('Say which table in the workbook (Excel: Insert → Table; its name is on the Table Design tab).');
      const values = (Array.isArray(c.values) ? c.values : []).map((r: any) => typed(String(r?.value ?? ''), 'auto'));
      if (!values.length) throw new Error('Add the values for each column of the table, in order.');
      return {
        method: 'POST',
        url: `${GRAPH}/me/drive/root:/${file.split('/').map(encodeURIComponent).join('/')}:/workbook/tables/${encodeURIComponent(table)}/rows`,
        body: { values: [values] },
        writes: true,
        title: `Row in ${clip(file.split('/').pop(), 40)}`,
        preview: [{ label: 'Table', value: `${file} → ${table}` }, { label: 'Row', value: values.map((v: any) => String(v)).join(' | ') }]
      };
    }
    case 'stripe': {
      const what = ['charges', 'customers', 'payouts', 'invoices', 'balance_transactions', 'refunds'].includes(c.what) ? c.what : 'charges';
      const since = String(c.since || '').trim() ? whenOf(c.since, 'Since') : null;
      return {
        method: 'GET',
        url: `https://api.stripe.com/v1/${what}`,
        query: q({ limit: Math.min(100, Math.max(1, Number(c.maxItems) || 100)), ...(since ? { 'created[gte]': unix(since) } : {}) }),
        writes: false,
        title: `Read ${what.replace('_', ' ')} from Stripe`,
        preview: []
      };
    }
    case 'shopify': {
      const shop = String(c.shop || '')
        .trim()
        .replace(/^https?:\/\//, '')
        .replace(/\/.*$/, '')
        .toLowerCase();
      if (!/^[a-z0-9][a-z0-9-]*\.myshopify\.com$/.test(shop)) throw new Error('Type your shop’s address, like my-shop.myshopify.com.');
      const what = ['orders', 'products', 'customers'].includes(c.what) ? c.what : 'orders';
      const since = String(c.since || '').trim() ? whenOf(c.since, 'Since') : null;
      const maxItems = Math.max(1, Number(c.maxItems) || 100);
      return {
        method: 'GET',
        url: `https://${shop}/admin/api/2025-07/${what}.json`,
        query: q({ limit: Math.min(250, maxItems), ...(what === 'orders' ? { status: c.status || 'any' } : {}), ...(since ? { created_at_min: since.toISOString() } : {}) }),
        writes: false,
        title: `Read ${what} from Shopify`,
        preview: [],
        linkPages: { itemsPath: what, maxPages: Math.min(40, Math.ceil(maxItems / 250)) }
      };
    }
    case 'notion': {
      const db = String(c.database || '')
        .trim()
        .replace(/^.*notion\.so\/(?:[^/]+\/)?/, '')
        .replace(/\?.*$/, '')
        .replace(/^.*-([0-9a-f]{32})$/i, '$1');
      if (!/^[0-9a-f]{32}$|^[0-9a-f-]{36}$/i.test(db)) throw new Error('Paste the database’s link or id (open the database in Notion → Share → Copy link).');
      const headers = [{ name: 'Notion-Version', value: '2022-06-28' }];
      if (c.action === 'add') {
        const props: Record<string, any> = {};
        const titleProp = String(c.titleProp || 'Name').trim() || 'Name';
        props[titleProp] = { title: [{ text: { content: String(c.titleValue ?? '').slice(0, 2000) } }] };
        for (const r of Array.isArray(c.props) ? c.props : []) {
          const name = String(r?.name ?? '').trim();
          if (!name) continue;
          const v = String(r?.value ?? '');
          const kind = String(r?.kind || 'text');
          props[name] =
            kind === 'number' ? { number: v.trim() === '' ? null : Number(v) } : kind === 'select' ? { select: v.trim() ? { name: v.trim() } : null } : kind === 'date' ? { date: v.trim() ? { start: v.trim() } : null } : kind === 'checkbox' ? { checkbox: typed(v, 'yesno') } : kind === 'url' ? { url: v.trim() || null } : kind === 'email' ? { email: v.trim() || null } : { rich_text: [{ text: { content: v.slice(0, 2000) } }] };
        }
        return { method: 'POST', url: 'https://api.notion.com/v1/pages', headers, body: { parent: { database_id: db }, properties: props }, writes: true, title: `Page “${clip(c.titleValue, 50)}” in Notion`, preview: [{ label: titleProp, value: String(c.titleValue ?? '') }, ...pairs(c.props).map((p) => ({ label: p.name, value: p.value }))] };
      }
      return { method: 'POST', url: `https://api.notion.com/v1/databases/${db}/query`, headers, body: { page_size: Math.min(100, Math.max(1, Number(c.maxItems) || 100)) }, writes: false, title: 'Read the Notion database', preview: [] };
    }
    case 'airtable': {
      const base = String(c.base || '').trim().replace(/^.*airtable\.com\/(app\w+).*$/, '$1');
      if (!/^app\w{10,}$/.test(base)) throw new Error('Paste the base’s id (it starts with “app”: open the base, it’s in the address).');
      const table = String(c.table || '').trim();
      if (!table) throw new Error('Say which table.');
      const url = `https://api.airtable.com/v0/${base}/${encodeURIComponent(table)}`;
      if (c.action === 'add') {
        const fields = Object.fromEntries(pairs(c.fields).map((p) => [p.name, typed(p.value, 'auto')]));
        if (!Object.keys(fields).length) throw new Error('Add at least one field to fill in.');
        return { method: 'POST', url, body: { records: [{ fields }], typecast: true }, writes: true, title: `Record in ${clip(table, 40)}`, preview: Object.entries(fields).map(([label, v]) => ({ label, value: String(v) })) };
      }
      return { method: 'GET', url, query: q({ pageSize: Math.min(100, Math.max(1, Number(c.maxItems) || 100)), view: String(c.view || '').trim(), filterByFormula: String(c.formula || '').trim() }), writes: false, title: `Read ${table} from Airtable`, preview: [] };
    }
  }
  throw new Error(`“${type}” isn’t one of the app steps.`);
}

/**
 * What an app's answer gives: plain items, and the next page's request (or null). `body` is the JSON answer; `call`
 * the request that got it.
 */
export function appRead(type: string, body: any, call: AppCall, c: Record<string, any> = {}): { items: Item[]; next: AppCall | null } {
  const b = body && typeof body === 'object' ? body : {};
  const graphNext = (): AppCall | null => (typeof b['@odata.nextLink'] === 'string' ? { ...call, url: b['@odata.nextLink'], query: [] } : null);
  switch (type) {
    case 'ms-cal-read':
      return {
        items: (Array.isArray(b.value) ? b.value : []).map((e: any) => ({
          json: { title: e.subject || '', start: e.start?.dateTime ? `${e.start.dateTime.replace(/\.\d+$/, '')}Z` : '', end: e.end?.dateTime ? `${e.end.dateTime.replace(/\.\d+$/, '')}Z` : '', allDay: !!e.isAllDay, location: e.location?.displayName || '', organizer: e.organizer?.emailAddress?.address || '', attendees: (e.attendees || []).map((a: any) => a?.emailAddress?.address).filter(Boolean).join(', '), link: e.webLink || '', id: e.id || '' },
          ...(e.bodyPreview ? { text: String(e.bodyPreview) } : {})
        })),
        next: graphNext()
      };
    case 'ms-mail-read':
      return {
        items: (Array.isArray(b.value) ? b.value : []).map((m: any) => ({ json: { subject: m.subject || '', from: m.from?.emailAddress?.address || '', fromName: m.from?.emailAddress?.name || '', received: m.receivedDateTime || '', unread: m.isRead === false, attachments: !!m.hasAttachments, link: m.webLink || '', id: m.id || '' }, ...(m.bodyPreview ? { text: String(m.bodyPreview) } : {}) })),
        next: graphNext()
      };
    case 'stripe': {
      const list = Array.isArray(b.data) ? b.data : [];
      const money = (n: any, cur: any) => (typeof n === 'number' ? Math.round(n) / 100 : n);
      const items = list.map((x: any) => ({ json: { ...x, ...(typeof x.amount === 'number' ? { amountMajor: money(x.amount, x.currency) } : {}), ...(typeof x.created === 'number' ? { createdAt: new Date(x.created * 1000).toISOString() } : {}) } }));
      const last = list[list.length - 1]?.id;
      return { items, next: b.has_more && last ? { ...call, query: [...(call.query || []).filter((p) => p.name !== 'starting_after'), { name: 'starting_after', value: String(last) }] } : null };
    }
    case 'notion': {
      if (c.action === 'add') return { items: [{ json: { id: b.id || '', url: b.url || '', created: b.created_time || '' } }], next: null };
      const flat = (p: any): any => {
        if (!p || typeof p !== 'object') return p;
        const t = p.type;
        const v = p[t];
        if (t === 'title' || t === 'rich_text') return (v || []).map((x: any) => x.plain_text ?? x.text?.content ?? '').join('');
        if (t === 'select' || t === 'status') return v?.name ?? '';
        if (t === 'multi_select') return (v || []).map((x: any) => x.name).join(', ');
        if (t === 'date') return v?.start ?? '';
        if (t === 'people') return (v || []).map((x: any) => x.name || x.id).join(', ');
        if (t === 'formula') return v?.[v?.type] ?? '';
        if (t === 'relation') return (v || []).map((x: any) => x.id).join(', ');
        if (t === 'files') return (v || []).map((x: any) => x.name).join(', ');
        return v ?? '';
      };
      const items = (Array.isArray(b.results) ? b.results : []).map((pg: any) => ({ json: { ...Object.fromEntries(Object.entries(pg.properties || {}).map(([k, v]) => [k, flat(v)])), _id: pg.id, url: pg.url || '' } }));
      return { items, next: b.has_more && b.next_cursor ? { ...call, body: { ...(call.body || {}), start_cursor: b.next_cursor } } : null };
    }
    case 'airtable': {
      if (c.action === 'add') return { items: (Array.isArray(b.records) ? b.records : []).map((r: any) => ({ json: { id: r.id, ...(r.fields || {}) } })), next: null };
      const items = (Array.isArray(b.records) ? b.records : []).map((r: any) => ({ json: { id: r.id, createdTime: r.createdTime, ...(r.fields || {}) } }));
      return { items, next: b.offset ? { ...call, query: [...(call.query || []).filter((p) => p.name !== 'offset'), { name: 'offset', value: String(b.offset) }] } : null };
    }
    case 'ms-excel-add':
      return { items: [{ json: { added: true, index: b.index ?? null, values: b.values?.[0] ?? [] } }], next: null };
    case 'ms-mail-send':
    case 'ms-cal-add':
      return { items: [{ json: b && Object.keys(b).length ? { id: b.id || '', link: b.webLink || '', sent: true } : { sent: true } }], next: null };
  }
  return { items: [{ json: b }], next: null };
}

/** A service's "no" in plain words: the status Kea's web request reports, and the service. */
export function appError(service: string, message: string): string {
  const m = /answered (\d{3})/.exec(message);
  const status = m ? Number(m[1]) : 0;
  // (The HTTP step's own advice after the server's words, electron/pipelines/web.cjs httpErrorText, is replaced by the
  // service's below.)
  const rest = message
    .replace(/^The server answered \d{3}:?\s*/, '')
    .replace(/\.?\s*(Check the address|Check the sign-in|The sign-in (was refused|works but)|The problem is on the server|The server took too long|Too many requests\. Wait)[\s\S]*$/, '')
    .replace(/\.$/, '');
  if (status === 401) return `${service} didn’t accept the sign-in (401). Check the connection in Settings → Pipelines → Connections${service === 'Microsoft 365' ? ', or sign in again' : ''}.`;
  if (status === 403) return `${service} says the connection isn’t allowed to do this (403)${rest ? `: ${rest}` : ''}. ${service === 'Stripe' ? 'A restricted key needs read access to this.' : service === 'Notion' ? 'Share the database with your Notion integration (… → Connections).' : 'Check what the connection may do.'}`;
  if (status === 404) return `${service} couldn’t find it (404)${rest ? `: ${rest}` : ''}. Check the name or id in this step.`;
  if (status === 429) return `${service} says too many requests too fast (429). Try again in a minute, or raise the wait between requests.`;
  if (status >= 500) return `${service} had a problem on its side (${status}). Try again later.`;
  return status ? `${service} answered ${status}${rest ? `: ${rest}` : ''}.` : message;
}

export const APP_SERVICE: Record<string, string> = { 'ms-mail-send': 'Microsoft 365', 'ms-cal-add': 'Microsoft 365', 'ms-cal-read': 'Microsoft 365', 'ms-mail-read': 'Microsoft 365', 'ms-excel-add': 'Microsoft 365', stripe: 'Stripe', shopify: 'Shopify', notion: 'Notion', airtable: 'Airtable' };
/** Steps that write when this action is chosen (the rest only read). */
export const appWrites = (type: string, c: Record<string, any>) => ['ms-mail-send', 'ms-cal-add', 'ms-excel-add'].includes(type) || ((type === 'notion' || type === 'airtable') && c.action === 'add');

// ---------- The steps ----------
const RANGE: FieldSpec = {
  key: 'range',
  type: 'select',
  label: 'Which days',
  default: 'week',
  options: [
    { value: 'today', label: 'Today' },
    { value: 'week', label: 'The next 7 days' },
    { value: 'month', label: 'The next 30 days' },
    { value: 'custom', label: 'From and to dates I choose' }
  ]
};
const APP_SPECS: NodeSpec[] = [
  {
    type: 'ms-mail-send',
    title: 'Send an Outlook email',
    what: 'Sends an Outlook email. To, Subject and Body are filled in from earlier steps, once for each item or one email for all. Asks you before it sends; a test run only shows what it would send.',
    icon: 'Mail',
    category: 'apps-out',
    inputs: IN,
    outputs: OUT,
    fields: [
      CONN('e.g. Work Outlook', MS_HELP),
      { key: 'to', type: 'text', label: 'To', default: '', required: true, expressions: true, placeholder: 'e.g. {{ $json.Email }}', help: 'One or more addresses, separated by commas.' },
      { key: 'subject', type: 'text', label: 'Subject', default: '', expressions: true },
      { key: 'body', type: 'longtext', label: 'Body', default: '{{ $text }}', expressions: true },
      EACH('Send one email for each item', true, 'Off: one email for everything that comes in.'),
      ASK(),
      { key: 'cc', type: 'text', label: 'Cc', default: '', advanced: true, expressions: true },
      { key: 'bcc', type: 'text', label: 'Bcc', default: '', advanced: true, expressions: true },
      { key: 'format', type: 'select', label: 'Body is', default: 'text', advanced: true, options: [{ value: 'text', label: 'Plain text' }, { value: 'html', label: 'Formatted (HTML)' }] },
      { key: 'saveSent', type: 'toggle', label: 'Keep a copy in Sent Items', default: true, advanced: true },
      MAX_WRITES('emails')
    ],
    each: { key: 'each' },
    cost: 'outside',
    timeout: 600,
    check: (c) => [...needConn(c), ...(String(c.to || '').trim() ? [] : [{ level: 'error' as const, text: 'doesn’t say who the email goes to.' }])],
    summary: (c) => `${c.to ? `To ${clip(c.to, 30)}` : 'No recipient yet'}${c.subject ? ` · ${clip(c.subject, 30)}` : ''}${c.askFirst === false ? '' : ' · asks first'}`
  },
  {
    type: 'ms-mail-read',
    title: 'Read Outlook email',
    what: 'Reads the newest Outlook emails. One item each (unread ones by default): subject, sender, time and the start of the message. To start a pipeline when a new email comes in, use the New email trigger instead.',
    icon: 'Inbox',
    category: 'apps-out',
    inputs: IN,
    outputs: OUT,
    fields: [
      CONN('e.g. Work Outlook', `${MS_HELP} Reading email needs the connection made after Kea 0.138 (it asks for “read your mail”).`),
      { key: 'unread', type: 'toggle', label: 'Only unread emails', default: true },
      { key: 'from', type: 'text', label: 'Only from', default: '', expressions: true, placeholder: 'Any sender', help: 'One email address.' },
      { key: 'folder', type: 'text', label: 'Folder', default: 'inbox', advanced: true, help: 'inbox, sentitems, drafts, archive, or a folder’s id.' },
      { ...MAX_ITEMS, default: 25, max: 50 }
    ],
    cost: 'outside',
    timeout: 120,
    check: needConn,
    summary: (c) => `${c.unread !== false ? 'Unread' : 'Newest'} email${c.from ? ` from ${clip(c.from, 30)}` : ''}`
  },
  {
    type: 'ms-cal-add',
    title: 'Add an Outlook calendar event',
    what: 'Adds Outlook calendar events. One for each item: title, start, length or end, place and notes from earlier steps. Can invite people (they get an invitation email). Asks you first by default.',
    icon: 'CalendarPlus',
    category: 'apps-out',
    inputs: IN,
    outputs: OUT,
    fields: [
      CONN('e.g. Work Outlook', MS_HELP),
      { key: 'title', type: 'text', label: 'Title', default: '', required: true, expressions: true, placeholder: 'e.g. Call with {{ $json.Name }}' },
      { key: 'start', type: 'text', label: 'Starts', default: '', required: true, expressions: true, placeholder: 'e.g. 2026-12-10 14:00 or {{ $json.Date }}', help: 'A date and time on this PC’s clock.' },
      { key: 'minutes', type: 'number', label: 'How long (minutes)', default: 60, min: 5, max: 1440 },
      { key: 'location', type: 'text', label: 'Where', default: '', expressions: true },
      { key: 'notes', type: 'longtext', label: 'Notes', default: '', expressions: true },
      EACH('One event for each item', true, 'Off: one event, with the first item’s values.'),
      ASK('On: each real run shows you every event to approve, change or reject first. Off: it adds them without asking.'),
      { key: 'end', type: 'text', label: 'Ends', default: '', advanced: true, expressions: true, placeholder: 'Instead of “How long”' },
      { key: 'allDay', type: 'toggle', label: 'All-day event', default: false, advanced: true },
      { key: 'attendees', type: 'text', label: 'Invite people', default: '', advanced: true, expressions: true, placeholder: 'Email addresses, separated by commas', help: 'They get an invitation from your account.' },
      { key: 'calendar', type: 'text', label: 'Calendar id', default: '', advanced: true, placeholder: 'Your main calendar', help: 'Leave empty for your main calendar.' },
      MAX_WRITES('events')
    ],
    each: { key: 'each' },
    cost: 'outside',
    timeout: 300,
    check: (c) => [...needConn(c), ...(String(c.title || '').trim() ? [] : [{ level: 'error' as const, text: 'has no title.' }]), ...(String(c.start || '').trim() ? [] : [{ level: 'error' as const, text: 'doesn’t say when the event starts.' }])],
    summary: (c) => `${clip(c.title, 30) || 'No title yet'}${c.start ? ` · ${clip(c.start, 24)}` : ''}${c.askFirst === false ? '' : ' · asks first'}`
  },
  {
    type: 'ms-cal-read',
    title: 'Read Outlook calendar',
    what: 'Reads Outlook calendar events. One item each, for the days you choose: title, start and end (UTC), place, organizer, people invited and the start of the notes.',
    icon: 'CalendarDays',
    category: 'apps-out',
    inputs: IN,
    outputs: OUT,
    fields: [
      CONN('e.g. Work Outlook', MS_HELP),
      RANGE,
      { key: 'from', type: 'text', label: 'From', default: '', expressions: true, placeholder: 'e.g. 2026-12-01', showIf: { key: 'range', equals: 'custom' } },
      { key: 'to', type: 'text', label: 'To', default: '', expressions: true, placeholder: 'e.g. 2026-12-31', showIf: { key: 'range', equals: 'custom' } },
      MAX_ITEMS
    ],
    cost: 'outside',
    timeout: 120,
    check: needConn,
    summary: (c) => (c.range === 'custom' ? `${c.from || '?'} to ${c.to || '?'}` : RANGE.options!.find((o) => o.value === (c.range || 'week'))?.label || '')
  },
  {
    type: 'ms-excel-add',
    title: 'Add rows to an Excel workbook (OneDrive)',
    what: 'Adds rows to an Excel table in OneDrive. One row for each item: you fill in each column’s value from earlier steps, in the table’s column order.',
    icon: 'Sheet',
    category: 'apps-out',
    inputs: IN,
    outputs: OUT,
    fields: [
      CONN('e.g. Work Outlook', MS_HELP),
      { key: 'file', type: 'text', label: 'Workbook in OneDrive', default: '', required: true, placeholder: 'e.g. Documents/Leads.xlsx', help: 'Its place in your OneDrive, with folders.' },
      { key: 'table', type: 'text', label: 'Table', default: 'Table1', required: true, help: 'In Excel: select the rows, Insert → Table. Its name is on the Table Design tab.' },
      { key: 'values', type: 'rows', label: 'Values, one per column in order', default: [{ value: '{{ $json.Name }}' }, { value: '{{ $json.Email }}' }], expressions: true, columns: [{ key: 'value', label: 'Value', expressions: true, placeholder: 'e.g. {{ $json.Name }}' }] },
      EACH('One row for each item', true, 'Off: one row, with the first item’s values.'),
      ASK('On: each real run shows you every row to approve first. Off: it adds them without asking.'),
      MAX_WRITES('rows')
    ],
    each: { key: 'each' },
    cost: 'outside',
    timeout: 300,
    check: (c) => [...needConn(c), ...(String(c.file || '').trim() ? [] : [{ level: 'error' as const, text: 'doesn’t say which workbook.' }])],
    summary: (c) => `${c.file ? clip(String(c.file).split('/').pop(), 30) : 'No workbook yet'}${c.table ? ` → ${clip(c.table, 20)}` : ''}`
  },
  {
    type: 'stripe',
    title: 'Read from Stripe',
    what: 'Reads Stripe payments, customers, payouts and more. One item each, with amounts also in dollars, not cents: charges, customers, payouts, invoices, refunds or balance changes. Read only: it never changes anything in Stripe.',
    icon: 'CreditCard',
    category: 'apps-out',
    inputs: IN,
    outputs: OUT,
    fields: [
      CONN(
        'e.g. Stripe (read only)',
        'The name of a connection with a Stripe key (Settings → Pipelines → Connections: “API key or token”, for api.stripe.com). Use a restricted key with read access only (Stripe → Developers → API keys → Create restricted key), never your secret key.'
      ),
      {
        key: 'what',
        type: 'select',
        label: 'Read',
        default: 'charges',
        options: [
          { value: 'charges', label: 'Payments (charges)' },
          { value: 'customers', label: 'Customers' },
          { value: 'payouts', label: 'Payouts to your bank' },
          { value: 'invoices', label: 'Invoices' },
          { value: 'refunds', label: 'Refunds' },
          { value: 'balance_transactions', label: 'Balance changes' }
        ]
      },
      { key: 'since', type: 'text', label: 'Made since', default: '', expressions: true, placeholder: 'Any time (e.g. 2026-12-01)' },
      MAX_ITEMS
    ],
    cost: 'outside',
    timeout: 300,
    check: needConn,
    summary: (c) => `${String(c.what || 'charges').replace('_', ' ')}${c.since ? ` since ${clip(c.since, 20)}` : ''}`
  },
  {
    type: 'shopify',
    title: 'Read from Shopify',
    what: 'Reads Shopify orders, products or customers. One item each. Read only: it never changes your shop.',
    icon: 'ShoppingBag',
    category: 'apps-out',
    inputs: IN,
    outputs: OUT,
    fields: [
      { key: 'shop', type: 'text', label: 'Shop address', default: '', required: true, placeholder: 'my-shop.myshopify.com' },
      CONN(
        'e.g. Shopify',
        'The name of a connection with your shop’s Admin API access token (Settings → Pipelines → Connections: “Key in a header of its own”, header X-Shopify-Access-Token, for your-shop.myshopify.com). Make it in Shopify: Settings → Apps → Develop apps, with read access only.'
      ),
      {
        key: 'what',
        type: 'select',
        label: 'Read',
        default: 'orders',
        options: [
          { value: 'orders', label: 'Orders' },
          { value: 'products', label: 'Products' },
          { value: 'customers', label: 'Customers' }
        ]
      },
      {
        key: 'status',
        type: 'select',
        label: 'Orders',
        default: 'any',
        showIf: { key: 'what', equals: 'orders' },
        options: [
          { value: 'any', label: 'All' },
          { value: 'open', label: 'Open' },
          { value: 'closed', label: 'Closed' },
          { value: 'cancelled', label: 'Cancelled' }
        ]
      },
      { key: 'since', type: 'text', label: 'Made since', default: '', expressions: true, placeholder: 'Any time (e.g. 2026-12-01)' },
      MAX_ITEMS
    ],
    cost: 'outside',
    timeout: 300,
    check: (c) => [...needConn(c), ...(String(c.shop || '').trim() ? [] : [{ level: 'error' as const, text: 'needs your shop’s address.' }])],
    summary: (c) => `${c.what || 'orders'}${c.shop ? ` · ${clip(c.shop, 30)}` : ''}`
  },
  {
    type: 'notion',
    title: 'Notion database',
    what: 'Reads or adds pages in a Notion database. Reading gives one item per page, with its properties as plain values; adding makes a page for each item.',
    icon: 'BookOpen',
    category: 'apps-out',
    inputs: IN,
    outputs: OUT,
    fields: [
      {
        key: 'action',
        type: 'select',
        label: 'Do',
        default: 'query',
        options: [
          { value: 'query', label: 'Read the pages' },
          { value: 'add', label: 'Add a page for each item' }
        ]
      },
      CONN(
        'e.g. Notion',
        'The name of a connection with your Notion integration’s secret (Settings → Pipelines → Connections: “API key or token”, for api.notion.com). Make the integration at notion.so/my-integrations, then share the database with it (… → Connections).'
      ),
      { key: 'database', type: 'text', label: 'Database', default: '', required: true, placeholder: 'Its link or id', help: 'Open the database in Notion → Share → Copy link.' },
      { key: 'titleProp', type: 'text', label: 'Title column', default: 'Name', showIf: { key: 'action', equals: 'add' } },
      { key: 'titleValue', type: 'text', label: 'Title', default: '{{ $json.Name }}', expressions: true, showIf: { key: 'action', equals: 'add' } },
      {
        key: 'props',
        type: 'rows',
        label: 'Other columns',
        default: [],
        expressions: true,
        showIf: { key: 'action', equals: 'add' },
        columns: [
          { key: 'name', label: 'Column' },
          { key: 'value', label: 'Value', expressions: true },
          {
            key: 'kind',
            label: 'Kind',
            default: 'text',
            options: [
              { value: 'text', label: 'Text' },
              { value: 'number', label: 'Number' },
              { value: 'select', label: 'Select' },
              { value: 'date', label: 'Date' },
              { value: 'checkbox', label: 'Checkbox' },
              { value: 'url', label: 'Link' },
              { value: 'email', label: 'Email' }
            ]
          }
        ]
      },
      { ...ASK('On: each real run shows you every page to approve first. Off: it adds them without asking.'), showIf: { key: 'action', equals: 'add' } },
      { ...MAX_ITEMS, showIf: { key: 'action', equals: 'query' } },
      { ...MAX_WRITES('pages'), showIf: { key: 'action', equals: 'add' } }
    ],
    cost: 'outside',
    timeout: 300,
    check: (c) => [...needConn(c), ...(String(c.database || '').trim() ? [] : [{ level: 'error' as const, text: 'needs the database’s link or id.' }])],
    summary: (c) => `${c.action === 'add' ? 'Add pages' : 'Read pages'}${c.database ? ` · ${clip(c.database, 24)}` : ''}`
  },
  {
    type: 'airtable',
    title: 'Airtable table',
    what: 'Reads or adds records in an Airtable table. Reading gives one item per record; adding makes a record for each item.',
    icon: 'Table',
    category: 'apps-out',
    inputs: IN,
    outputs: OUT,
    fields: [
      {
        key: 'action',
        type: 'select',
        label: 'Do',
        default: 'list',
        options: [
          { value: 'list', label: 'Read the records' },
          { value: 'add', label: 'Add a record for each item' }
        ]
      },
      CONN('e.g. Airtable', 'The name of a connection with an Airtable personal access token (Settings → Pipelines → Connections: “API key or token”, for api.airtable.com). Make it at airtable.com/create/tokens with access to this base.'),
      { key: 'base', type: 'text', label: 'Base', default: '', required: true, placeholder: 'appXXXXXXXXXXXXXX or the base’s link' },
      { key: 'table', type: 'text', label: 'Table', default: '', required: true, placeholder: 'e.g. Leads' },
      {
        key: 'fields',
        type: 'rows',
        label: 'Fields to fill in',
        default: [{ name: 'Name', value: '{{ $json.Name }}' }],
        expressions: true,
        showIf: { key: 'action', equals: 'add' },
        columns: [
          { key: 'name', label: 'Field' },
          { key: 'value', label: 'Value', expressions: true }
        ]
      },
      { ...ASK('On: each real run shows you every record to approve first. Off: it adds them without asking.'), showIf: { key: 'action', equals: 'add' } },
      { key: 'view', type: 'text', label: 'Only this view', default: '', advanced: true, showIf: { key: 'action', equals: 'list' } },
      { key: 'formula', type: 'text', label: 'Only records where (Airtable formula)', default: '', advanced: true, showIf: { key: 'action', equals: 'list' }, placeholder: "e.g. {Status} = 'New'" },
      { ...MAX_ITEMS, showIf: { key: 'action', equals: 'list' } },
      { ...MAX_WRITES('records'), showIf: { key: 'action', equals: 'add' } }
    ],
    cost: 'outside',
    timeout: 300,
    check: (c) => [...needConn(c), ...(String(c.base || '').trim() && String(c.table || '').trim() ? [] : [{ level: 'error' as const, text: 'needs the base and the table.' }])],
    summary: (c) => `${c.action === 'add' ? 'Add records' : 'Read records'}${c.table ? ` · ${clip(c.table, 24)}` : ''}`
  }
];
for (const s of APP_SPECS) registerSpec(s);
export const APP_TYPES = new Set(APP_SPECS.map((s) => s.type));
