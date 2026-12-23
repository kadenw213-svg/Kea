// Saved APIs (Kea 0.150): make a service's API usable in Kea from its OpenAPI description or from one curl command,
// without writing any request by hand. A saved API is { name, baseUrl, connection, auth, ops }; each operation becomes
//   - a tool an AI step may call while it works (agentTools.ts), with its parameters as the tool's input;
//   - a ready-made "Call a web address" step in the step list (opStep), with its address, method and body filled in.
// The key never goes in a saved API: a curl command's key is taken out here (secretOf) and saved as a Connection in the
// main process (credentials.cjs, encrypted, for the API's own site only); the API keeps only the Connection's name.
// Pure: no app imports (YAML is parsed by a loader handed in), so the tests run it in Node.

export type ApiAuthType = 'none' | 'bearer' | 'key' | 'header' | 'query' | 'basic';
export interface ApiParam {
  name: string;
  in: 'path' | 'query' | 'header';
  required: boolean;
  description?: string;
  schema?: any;
}
export interface ApiOp {
  /** Unique in the API: operationId, else method + path. */
  id: string;
  method: string;
  /** The path after the base address, with {name} for path parameters. */
  path: string;
  summary: string;
  params: ApiParam[];
  /** A JSON body's schema, when it takes one. */
  body?: any;
  /** An example body (curl's). */
  bodyExample?: any;
  /** Whether it changes or sends something (anything but GET, HEAD and OPTIONS): asks first. */
  changes: boolean;
}
export interface SavedApi {
  name: string;
  baseUrl: string;
  /** The Connection that signs in ('' for none). */
  connection: string;
  auth: { type: ApiAuthType; headerName?: string; paramName?: string };
  ops: ApiOp[];
  source: 'openapi' | 'curl';
  /** Headers every request sends (not secrets: those are taken out). */
  headers?: { name: string; value: string }[];
  addedAt?: number;
}
/** A key found in what was pasted, to save as a Connection instead of keeping it in the API. */
export interface FoundSecret {
  value: string;
  kind: 'bearer' | 'key' | 'header' | 'query' | 'basic';
  headerName?: string;
  paramName?: string;
}

const METHODS = ['get', 'post', 'put', 'patch', 'delete'];
const MAX_OPS = 300;
const clip = (s: any, n: number) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
const changesOf = (m: string) => !/^(GET|HEAD|OPTIONS)$/i.test(m);

/** Follow a local "$ref": "#/components/schemas/X" (a few levels deep; a loop stops). */
function deref(doc: any, v: any, depth = 0): any {
  if (!v || typeof v !== 'object' || depth > 8) return v;
  if (typeof v.$ref === 'string' && v.$ref.startsWith('#/')) {
    const target = v.$ref
      .slice(2)
      .split('/')
      .map((p: string) => p.replace(/~1/g, '/').replace(/~0/g, '~'))
      .reduce((o: any, k: string) => (o && typeof o === 'object' ? o[k] : undefined), doc);
    return deref(doc, target, depth + 1) ?? {};
  }
  if (Array.isArray(v)) return v.map((x) => deref(doc, x, depth + 1));
  const out: any = {};
  for (const [k, x] of Object.entries(v)) out[k] = k === 'example' || k === 'examples' ? x : deref(doc, x, depth + 1);
  return out;
}

/** Parse JSON, else YAML with the loader given. Throws in plain words. */
function readDoc(text: string, loadYaml?: (t: string) => any): any {
  const t = String(text || '').trim();
  if (!t) throw new Error('Paste the API’s OpenAPI description (JSON or YAML), or a curl command.');
  if (/^[{[]/.test(t)) {
    try {
      return JSON.parse(t);
    } catch (e: any) {
      throw new Error(`That looks like JSON but isn’t valid JSON (${clip(e?.message, 80)}).`);
    }
  }
  if (!loadYaml) throw new Error('Paste the description as JSON.');
  try {
    return loadYaml(t);
  } catch (e: any) {
    throw new Error(`Kea couldn’t read that as YAML (${clip(e?.message, 100)}).`);
  }
}

/** Whether a pasted text is a curl command. */
export const isCurl = (text: string) => /^\s*curl(\.exe)?\s/i.test(String(text || ''));

/**
 * An OpenAPI 3 or Swagger 2 description → a saved API (without a connection yet). `name`: what to call it (else the
 * description's title). `specUrl`: where it came from, for a relative server address.
 */
export function parseOpenApi(text: string, o: { name?: string; loadYaml?: (t: string) => any; specUrl?: string } = {}): SavedApi {
  const doc = readDoc(text, o.loadYaml);
  if (!doc || typeof doc !== 'object' || (!doc.openapi && !doc.swagger) || !doc.paths) throw new Error('That isn’t an OpenAPI description (it needs “openapi” or “swagger”, and “paths”).');
  // The base address.
  let base = '';
  if (doc.openapi) {
    const s = Array.isArray(doc.servers) ? doc.servers[0] : null;
    base = String(s?.url || '');
    // ({region}-style variables: their defaults.)
    for (const [k, v] of Object.entries<any>(s?.variables || {})) base = base.split(`{${k}}`).join(String(v?.default ?? ''));
  } else {
    const scheme = Array.isArray(doc.schemes) && doc.schemes.includes('https') ? 'https' : String(doc.schemes?.[0] || 'https');
    base = doc.host ? `${scheme}://${doc.host}${doc.basePath || ''}` : '';
  }
  if (base && !/^https?:\/\//i.test(base) && o.specUrl) {
    try {
      base = new URL(base, o.specUrl).href;
    } catch {}
  }
  base = base.replace(/\/+$/, '');
  if (!/^https?:\/\//i.test(base)) throw new Error('The description doesn’t say the API’s address (its “servers”). Paste the description’s web address instead, or add a server to it.');
  // How it signs in: the first security scheme it uses.
  const schemes = doc.components?.securitySchemes || doc.securityDefinitions || {};
  const first = (Array.isArray(doc.security) && doc.security[0] && Object.keys(doc.security[0])[0]) || Object.keys(schemes)[0];
  const sch = first ? deref(doc, schemes[first]) : null;
  let auth: SavedApi['auth'] = { type: 'none' };
  if (sch) {
    if (sch.type === 'apiKey' && sch.in === 'header') auth = /^authorization$/i.test(sch.name) ? { type: 'bearer' } : { type: 'header', headerName: String(sch.name || 'x-api-key') };
    else if (sch.type === 'apiKey' && sch.in === 'query') auth = { type: 'query', paramName: String(sch.name || 'key') };
    else if (sch.type === 'http' && /basic/i.test(sch.scheme)) auth = { type: 'basic' };
    else if (sch.type === 'basic') auth = { type: 'basic' };
    else if (sch.type === 'http' || sch.type === 'oauth2' || sch.type === 'openIdConnect') auth = { type: 'bearer' };
  }
  const ops: ApiOp[] = [];
  const ids = new Set<string>();
  for (const [p, item0] of Object.entries<any>(doc.paths)) {
    const item = deref(doc, item0) || {};
    const shared: any[] = Array.isArray(item.parameters) ? item.parameters : [];
    for (const m of METHODS) {
      const op = item[m];
      if (!op || typeof op !== 'object') continue;
      if (ops.length >= MAX_OPS) break;
      const params: ApiParam[] = [];
      const seen = new Set<string>();
      let body: any;
      for (const prm0 of [...(Array.isArray(op.parameters) ? op.parameters : []), ...shared]) {
        const prm = deref(doc, prm0);
        if (!prm?.name || seen.has(`${prm.in}:${prm.name}`)) continue;
        seen.add(`${prm.in}:${prm.name}`);
        if (prm.in === 'body') {
          body = deref(doc, prm.schema) || { type: 'object' };
          continue;
        }
        if (!['path', 'query', 'header'].includes(prm.in)) continue;
        // (The key itself is never a parameter the AI fills in.)
        if (auth.type === 'header' && prm.in === 'header' && String(prm.name).toLowerCase() === String(auth.headerName).toLowerCase()) continue;
        if (auth.type === 'query' && prm.in === 'query' && prm.name === auth.paramName) continue;
        params.push({ name: String(prm.name), in: prm.in, required: prm.in === 'path' || !!prm.required, ...(prm.description ? { description: clip(prm.description, 300) } : {}), schema: prm.schema ? deref(doc, prm.schema) : { type: prm.type || 'string' } });
      }
      const rb = deref(doc, op.requestBody);
      const json = rb?.content?.['application/json'] || rb?.content?.[Object.keys(rb?.content || {}).find((k) => /json/.test(k)) || ''];
      if (json?.schema) body = deref(doc, json.schema);
      let id = clip(op.operationId || `${m}_${p}`, 80).replace(/[^A-Za-z0-9_]+/g, '_').replace(/_+/g, '_').replace(/^_+|_+$/g, '') || `${m}_op`;
      for (let i = 2; ids.has(id); i++) id = `${id}_${i}`;
      ids.add(id);
      ops.push({ id, method: m.toUpperCase(), path: p, summary: clip(op.summary || op.description || `${m.toUpperCase()} ${p}`, 300), params, ...(body ? { body } : {}), changes: changesOf(m) });
    }
  }
  if (!ops.length) throw new Error('The description has no operations Kea can use (GET, POST, PUT, PATCH or DELETE).');
  const name = clip(o.name || doc.info?.title || new URL(base).hostname, 60);
  return { name, baseUrl: base, connection: '', auth, ops, source: 'openapi' };
}

// ---------- curl ----------
/** A shell command's words: quotes, backslash, caret (Windows) and backtick (PowerShell) line endings handled. */
export function shellWords(cmd: string): string[] {
  const s = String(cmd || '').replace(/[\\^`]\r?\n/g, ' ');
  const out: string[] = [];
  let cur = '';
  let q: '' | '"' | "'" = '';
  let any = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) {
      if (c === q) q = '';
      else if (c === '\\' && q === '"' && /["\\$`]/.test(s[i + 1] || '')) cur += s[++i];
      else cur += c;
      continue;
    }
    if (c === '"' || c === "'") {
      q = c;
      any = true;
      continue;
    }
    if (c === '\\' && i + 1 < s.length) {
      cur += s[++i];
      any = true;
      continue;
    }
    if (/\s/.test(c)) {
      if (cur || any) out.push(cur);
      cur = '';
      any = false;
      continue;
    }
    cur += c;
  }
  if (cur || any) out.push(cur);
  return out;
}

const SECRET_HEADER = /^(authorization|x-api-key|api-key|apikey|x-auth-token|x-access-token|xi-api-key|x-goog-api-key|private-token|x-key)$|key|token|secret/i;
const SECRET_PARAM = /^(key|api_key|apikey|api-key|token|access_token|auth|secret|sig|signature)$/i;

/**
 * One curl command → a saved API with one operation, and the key it held (taken out). Its JSON body's values become
 * the operation's settings with what was there as their defaults; its query values (not the key) too.
 */
export function parseCurl(cmd: string, o: { name?: string } = {}): { api: SavedApi; secret: FoundSecret | null } {
  const w = shellWords(cmd);
  if (!/^curl(\.exe)?$/i.test(w[0] || '')) throw new Error('That isn’t a curl command (it starts with curl).');
  let method = '';
  let url = '';
  const headers: { name: string; value: string }[] = [];
  const data: string[] = [];
  let user = '';
  let getData = false;
  let isJson = false;
  for (let i = 1; i < w.length; i++) {
    const a = w[i];
    const next = () => w[++i] ?? '';
    const eq = /^--[\w-]+=/.test(a) ? a.slice(a.indexOf('=') + 1) : null;
    const flag = eq !== null ? a.slice(0, a.indexOf('=')) : a;
    const val = () => (eq !== null ? eq : next());
    if (flag === '-X' || flag === '--request') method = val().toUpperCase();
    else if (/^-X[A-Z]+$/.test(a)) method = a.slice(2);
    else if (flag === '-H' || flag === '--header') {
      const h = val();
      const k = h.indexOf(':');
      if (k > 0) headers.push({ name: h.slice(0, k).trim(), value: h.slice(k + 1).trim() });
    } else if (['-d', '--data', '--data-raw', '--data-binary', '--data-ascii', '--data-urlencode'].includes(flag)) data.push(val());
    else if (flag === '--json') {
      data.push(val());
      isJson = true;
    } else if (flag === '-u' || flag === '--user') user = val();
    else if (flag === '-G' || flag === '--get') getData = true;
    else if (flag === '--url') url = val();
    else if (['-o', '--output', '-A', '--user-agent', '-e', '--referer', '-m', '--max-time', '--connect-timeout', '-w', '--write-out', '-b', '--cookie', '-x', '--proxy', '--retry'].includes(flag)) val();
    else if (!a.startsWith('-') && !url) url = a;
  }
  if (!/^https?:\/\//i.test(url)) throw new Error('The curl command has no web address (https://…) in it.');
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    throw new Error('The curl command’s web address isn’t valid.');
  }
  if (!method) method = data.length && !getData ? 'POST' : 'GET';
  // The key: taken out of the headers, the user name and password, or the address.
  let secret: FoundSecret | null = null;
  const keep: { name: string; value: string }[] = [];
  for (const h of headers) {
    if (!secret && /^authorization$/i.test(h.name)) {
      const m = /^(bearer|token)\s+(.+)$/i.exec(h.value);
      const b = /^basic\s+(.+)$/i.exec(h.value);
      // ("Authorization: Key …": fal.ai's and Higgsfield's way. Kea 0.152.)
      const kk = /^key\s+(.+)$/i.exec(h.value);
      if (m) secret = { value: m[2].trim(), kind: 'bearer' };
      else if (kk) secret = { value: kk[1].trim(), kind: 'key' };
      else if (b) {
        let dec = '';
        try {
          dec = typeof atob === 'function' ? atob(b[1].trim()) : Buffer.from(b[1].trim(), 'base64').toString('utf8');
        } catch {}
        secret = { value: dec || b[1].trim(), kind: 'basic' };
      } else secret = { value: h.value, kind: 'header', headerName: h.name };
      continue;
    }
    if (!secret && SECRET_HEADER.test(h.name) && !/^(content-type|accept|user-agent)$/i.test(h.name) && h.value.length >= 8) {
      secret = { value: h.value, kind: 'header', headerName: h.name };
      continue;
    }
    if (/^content-type$/i.test(h.name) && /json/i.test(h.value)) isJson = true;
    keep.push(h);
  }
  if (!secret && user) secret = { value: user, kind: 'basic' };
  const params: ApiParam[] = [];
  for (const [k, v] of [...u.searchParams.entries()]) {
    if (!secret && SECRET_PARAM.test(k) && v.length >= 8) {
      secret = { value: v, kind: 'query', paramName: k };
      continue;
    }
    params.push({ name: k, in: 'query', required: false, schema: { type: 'string', default: v } });
  }
  // The body: JSON becomes the operation's settings (each value a default); a form or text stays an example.
  let body: any;
  let bodyExample: any;
  const raw = data.join(isJson ? '' : '&');
  if (raw && !getData) {
    let j: any;
    try {
      j = JSON.parse(raw);
    } catch {}
    if (j && typeof j === 'object') {
      bodyExample = j;
      body = schemaOf(j);
    } else bodyExample = raw;
  } else if (raw && getData) for (const [k, v] of new URLSearchParams(raw)) params.push({ name: k, in: 'query', required: false, schema: { type: 'string', default: v } });
  const base = `${u.protocol}//${u.host}`;
  const path = u.pathname || '/';
  const last = path.split('/').filter(Boolean).pop() || u.hostname;
  const id = `${method.toLowerCase()}_${last}`.replace(/[^A-Za-z0-9_]+/g, '_').slice(0, 60);
  const op: ApiOp = { id, method, path, summary: `${method} ${path}`, params, ...(body ? { body } : {}), ...(bodyExample !== undefined ? { bodyExample } : {}), changes: changesOf(method) };
  const auth: SavedApi['auth'] = secret ? { type: secret.kind, ...(secret.headerName ? { headerName: secret.headerName } : {}), ...(secret.paramName ? { paramName: secret.paramName } : {}) } : { type: 'none' };
  // ("api.mailer.example" → "Mailer".)
  const word = u.hostname.replace(/^(api|www|rest)\./, '').split('.')[0] || u.hostname;
  return { api: { name: clip(o.name || word.charAt(0).toUpperCase() + word.slice(1), 60), baseUrl: base, connection: '', auth, ops: [op], source: 'curl', ...(keep.length ? { headers: keep } : {}) }, secret };
}

/** A JSON value's schema, with its values as defaults (for a curl body). */
function schemaOf(v: any, depth = 0): any {
  if (depth > 5) return {};
  if (Array.isArray(v)) return { type: 'array', items: v.length ? schemaOf(v[0], depth + 1) : {}, default: v };
  if (v && typeof v === 'object') return { type: 'object', properties: Object.fromEntries(Object.entries(v).map(([k, x]) => [k, schemaOf(x, depth + 1)])) };
  const t = typeof v === 'number' ? (Number.isInteger(v) ? 'integer' : 'number') : typeof v === 'boolean' ? 'boolean' : 'string';
  return { type: t, default: v };
}

// ---------- Using a saved API ----------
/** A name an AI tool can have: letters, numbers, _ and -, at most 64. */
export const toolName = (...parts: string[]) =>
  parts
    .join('_')
    .replace(/[^A-Za-z0-9_-]+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 64) || 'tool';

/** An operation's input for the AI: its parameters, and `body` when it takes one. */
export function opSchema(op: ApiOp): any {
  const properties: Record<string, any> = {};
  const required: string[] = [];
  for (const p of op.params) {
    properties[p.name] = { ...(p.schema && typeof p.schema === 'object' ? p.schema : { type: 'string' }), ...(p.description ? { description: p.description } : {}) };
    if (p.required) required.push(p.name);
  }
  if (op.body || op.bodyExample !== undefined) {
    properties.body = op.body && typeof op.body === 'object' ? { ...op.body, description: 'The JSON body to send.' } : { type: 'string', description: 'The body to send.' };
  }
  return { type: 'object', properties, ...(required.length ? { required } : {}) };
}

/** An operation's request from the values given: what the "Call a web address" step (web.cjs httpStep) takes. */
export function opRequest(api: SavedApi, op: ApiOp, args: Record<string, any> = {}) {
  let path = op.path;
  const missing: string[] = [];
  for (const p of op.params.filter((x) => x.in === 'path')) {
    const v = args[p.name];
    if (v === undefined || v === null || String(v) === '') missing.push(p.name);
    path = path.split(`{${p.name}}`).join(encodeURIComponent(String(v ?? '')));
  }
  if (missing.length) throw new Error(`“${op.id}” needs ${missing.map((m) => `“${m}”`).join(', ')}.`);
  const query = op.params
    .filter((p) => p.in === 'query')
    .map((p) => ({ name: p.name, value: args[p.name] !== undefined ? args[p.name] : p.schema?.default }))
    .filter((r) => r.value !== undefined && r.value !== null && String(r.value) !== '')
    .map((r) => ({ name: r.name, value: typeof r.value === 'object' ? JSON.stringify(r.value) : String(r.value) }));
  const headers = [...(api.headers || []), ...op.params.filter((p) => p.in === 'header' && args[p.name] !== undefined).map((p) => ({ name: p.name, value: String(args[p.name]) }))];
  const hasBody = changesOf(op.method) && (op.body || op.bodyExample !== undefined || args.body !== undefined);
  const bodyVal = args.body !== undefined ? args.body : op.bodyExample;
  const body = !hasBody || bodyVal === undefined ? '' : typeof bodyVal === 'string' ? bodyVal : JSON.stringify(bodyVal);
  const jsonBody = hasBody && (typeof bodyVal !== 'string' || /^\s*[[{]/.test(bodyVal));
  return {
    method: op.method,
    url: `${api.baseUrl.replace(/\/+$/, '')}${path.startsWith('/') ? '' : '/'}${path}`,
    query,
    headers,
    bodyType: hasBody ? (jsonBody ? 'json' : 'raw') : 'none',
    body,
    authType: api.connection ? api.auth.type === 'none' ? 'bearer' : api.auth.type : 'none',
    credential: api.connection || '',
    ...(api.auth.headerName ? { authHeader: api.auth.headerName } : {}),
    ...(api.auth.paramName ? { authParam: api.auth.paramName } : {})
  };
}

/** The ready-made step an operation becomes: "Call a web address" filled in, its values as {{ $json.name }}. */
export function opStep(api: SavedApi, op: ApiOp): { type: 'http'; title: string; config: Record<string, any> } {
  const args: Record<string, any> = {};
  for (const p of op.params) args[p.name] = p.in === 'path' || p.schema?.default === undefined ? `{{ $json.${/^[A-Za-z_$][\w$]*$/.test(p.name) ? p.name : `["${p.name}"]`} }}` : p.schema.default;
  const r = opRequest(api, op, args);
  // (Path values go in as written, not escaped, so the {{ }} stays readable and is filled in when it runs.)
  let path = op.path;
  for (const p of op.params.filter((x) => x.in === 'path')) path = path.split(`{${p.name}}`).join(String(args[p.name]));
  return { type: 'http', title: `${api.name}: ${op.summary.length <= 50 ? op.summary : op.id}`.slice(0, 80), config: { ...r, url: `${api.baseUrl.replace(/\/+$/, '')}${path.startsWith('/') ? '' : '/'}${path}`, ...(r.body ? {} : { body: '' }) } };
}

/** The site an API's key is for. */
export const apiHost = (api: Pick<SavedApi, 'baseUrl'>) => {
  try {
    return new URL(api.baseUrl).hostname.toLowerCase();
  } catch {
    return '';
  }
};

/** Search the saved APIs' operations (every word in the API's name, the operation's id, path or summary). */
export function searchApiOps(apis: SavedApi[], q: string): { api: SavedApi; op: ApiOp }[] {
  const words = String(q || '').toLowerCase().split(/\s+/).filter(Boolean);
  const out: { api: SavedApi; op: ApiOp }[] = [];
  for (const api of apis)
    for (const op of api.ops || []) {
      const hay = `${api.name} api ${op.id} ${op.method} ${op.path} ${op.summary}`.toLowerCase();
      if (words.every((w) => hay.includes(w))) out.push({ api, op });
    }
  return out;
}
