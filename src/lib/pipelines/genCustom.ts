// Your own generation service (Kea 0.152): the window's side. A person connects any picture, video, voice, music or
// sound API Kea has no adapter for, and uses it from the Generate steps like a built-in provider (provider "custom",
// the service by name). This file is pure (tests load it directly):
//   - the definition's shape (the main process keeps the saved ones: electron/pipelines/generate/services.cjs, and runs
//     them: adapters/custom.cjs);
//   - a definition from a curl example or an OpenAPI description (apiImport.ts reads both), with the prompt, length,
//     size and picture fields turned into {{prompt}}, {{seconds}}, {{width}}/{{height}} and {{image_url}};
//   - ready-made starting points: generic shapes, and services whose docs were checked;
//   - the price of one job at the service's own price (the same maths as custom.cjs priceOf), for the estimate and the
//     spending limit; and the list of saved services the Generate steps read (setCustomServices).
import { parseCurl, parseOpenApi, type FoundSecret } from './apiImport';

export type CustomKind = 'image' | 'video' | 'voice' | 'music' | 'sfx';
export type PriceUnit = 'request' | 'image' | 'second' | 'minute' | '1k-chars';
export type CustomAuth = 'none' | 'bearer' | 'key' | 'header' | 'query';
export interface CustomService {
  id?: string;
  name: string;
  kinds: CustomKind[];
  request: { method: string; url: string; body: string; headers?: { name: string; value: string }[]; accept?: string };
  auth: { type: CustomAuth; header?: string; param?: string };
  /** The Connection that holds the key (its name). */
  connection: string;
  mode: 'sync' | 'async';
  result: { urlPath?: string; base64Path?: string; withKey?: boolean; max?: number };
  async: { idPath?: string; pollUrl?: string; pollUrlPath?: string; pollMethod?: string; statusPath?: string; done?: string; failed?: string; errorPath?: string; progressPath?: string; resultUrl?: string; everySeconds?: number };
  price: { amount: number | null; unit: PriceUnit };
  defaults?: { longSide?: number; model?: string; voice?: string };
  extraHosts?: string;
  timeoutSeconds?: number;
  preset?: string;
}

export const KIND_WORDS: Record<CustomKind, string> = { image: 'Pictures', video: 'Video clips', voice: 'Voice-over', music: 'Music', sfx: 'Sound effects' };
export const UNIT_WORDS: Record<PriceUnit, string> = { request: 'a request', image: 'a picture', second: 'a second of output', minute: 'a minute of output', '1k-chars': '1,000 characters of text' };
export const AUTH_WORDS: Record<CustomAuth, string> = { none: 'No key', bearer: 'Bearer token (Authorization: Bearer …)', key: 'Key (Authorization: Key …)', header: 'A header of its own', query: 'In the address' };
export const TEMPLATE_VARS = ['prompt', 'text', 'negative', 'seconds', 'width', 'height', 'aspect', 'seed', 'model', 'voice', 'image_url', 'image_base64', 'image_data_uri'];

/** A new, empty definition with sensible defaults. */
export const blankService = (kind: CustomKind = 'image'): CustomService => ({
  name: '',
  kinds: [kind],
  request: { method: 'POST', url: '', body: kind === 'voice' ? '{\n  "text": "{{text}}"\n}' : kind === 'video' ? '{\n  "prompt": "{{prompt}}",\n  "duration": "{{seconds}}",\n  "aspect_ratio": "{{aspect}}"\n}' : kind === 'image' ? '{\n  "prompt": "{{prompt}}",\n  "width": "{{width}}",\n  "height": "{{height}}"\n}' : '{\n  "prompt": "{{prompt}}",\n  "duration": "{{seconds}}"\n}', headers: [] },
  auth: { type: 'bearer' },
  connection: '',
  mode: 'sync',
  result: {},
  async: { statusPath: 'status', done: 'succeeded,completed,done,ready', failed: 'failed,error,canceled', everySeconds: 2 },
  price: { amount: null, unit: kind === 'video' || kind === 'music' || kind === 'sfx' ? 'second' : kind === 'voice' ? '1k-chars' : 'image' },
  defaults: { longSide: 1024 },
  timeoutSeconds: 120
});

// ---------- The saved services the Generate steps use (set by the window's store) ----------
let SAVED: CustomService[] = [];
export const setCustomServices = (list: CustomService[]) => (SAVED = Array.isArray(list) ? list : []);
export const customServices = () => SAVED;
export const customServiceOf = (name: string) => SAVED.find((s) => s.name.trim().toLowerCase() === String(name || '').trim().toLowerCase()) || null;

/** One job's price at the service's own price, in dollars (null: no price set). Same maths as custom.cjs priceOf. */
export function priceCustom(svc: Pick<CustomService, 'price'> | null, p: Record<string, any> = {}): number | null {
  const pr = svc?.price;
  if (!pr || typeof pr.amount !== 'number' || !(pr.amount >= 0)) return null;
  const secs = Math.max(1, Number(p.seconds) || 0);
  const chars = String(p.text || p.prompt || '').length;
  const n = ({ request: 1, image: 1, second: secs, minute: secs / 60, '1k-chars': Math.max(1, chars) / 1000 } as Record<string, number>)[pr.unit || 'request'] ?? 1;
  return Math.round(pr.amount * n * 10000) / 10000;
}

/** The job price for priceJob (genPrices.ts): the params carry the service's price (planJobs puts it there). */
export function customJobPrice(p: Record<string, any>): { dollars: number | null; how: string } {
  const unit = (p.unit || 'request') as PriceUnit;
  if (typeof p.unitPrice !== 'number') return { dollars: null, how: `“${p.service || 'your service'}” has no price yet: set it in its settings (0 when it’s free)` };
  const d = priceCustom({ price: { amount: p.unitPrice, unit } }, p);
  return { dollars: d, how: `$${p.unitPrice} for ${UNIT_WORDS[unit] || unit}, your price for ${p.service || 'your service'}` };
}

/** Plain-words problems ([] when it can be saved). The main process checks the same before it sends anything. */
export function serviceProblems(s: CustomService): string[] {
  const p: string[] = [];
  if (!s.name.trim()) p.push('Give the service a name.');
  if (!s.kinds.length) p.push('Say what it makes.');
  let u: URL | null = null;
  try {
    u = new URL(s.request.url.replace(/\{\{[^}]*\}\}/g, 'x'));
  } catch {}
  const local = !!u && /^(localhost|127\.\d+\.\d+\.\d+|\[::1\])$/i.test(u.hostname);
  if (!u || !/^https?:$/.test(u.protocol)) p.push('Type the address Kea sends the request to (https://…).');
  else if (u.protocol === 'http:' && !local) p.push('Only a service on this PC (localhost) may use http://; any other needs https://.');
  if (s.auth.type !== 'none' && !s.connection.trim()) p.push('Name the Connection that holds the key (or paste the key).');
  if (s.request.body.trim()) {
    try {
      JSON.parse(s.request.body);
    } catch (e: any) {
      p.push(`The body template isn’t valid JSON (${String(e?.message || e).slice(0, 80)}). Put each {{…}} inside quotes: "{{prompt}}".`);
    }
  }
  if (s.mode === 'async' && !s.async.pollUrl?.trim() && !s.async.pollUrlPath?.trim()) p.push('An async service needs its status address (with {{id}}), or where its answer gives one.');
  if (s.mode === 'async' && !s.async.statusPath?.trim()) p.push('Say where the status is in the status answer (e.g. status).');
  if (typeof s.price.amount !== 'number' || !(s.price.amount >= 0)) p.push('Give its price (0 when it’s free), so Kea can keep to the spending limit.');
  return p;
}

// ---------- From a curl example or an OpenAPI description ----------
const PROMPT_KEYS = /^(prompt|text|input|description|caption|positive_prompt|query)$/i;
const SECONDS_KEYS = /^(duration|seconds|length|duration_seconds|audio_length|video_length|total_seconds|length_seconds)$/i;
const IMAGE_KEYS = /^(image_url|image|init_image|first_frame|first_frame_image|start_image|image_uri|input_image|reference_image)$/i;
const VAR_FOR = (k: string): string | null =>
  PROMPT_KEYS.test(k) ? 'prompt' : SECONDS_KEYS.test(k) ? 'seconds' : /^width$/i.test(k) ? 'width' : /^height$/i.test(k) ? 'height' : /^(aspect_ratio|aspect|ratio)$/i.test(k) ? 'aspect' : /^seed$/i.test(k) ? 'seed' : /^negative_prompt$/i.test(k) ? 'negative' : /^voice(_id)?$/i.test(k) ? 'voice' : IMAGE_KEYS.test(k) ? 'image_url' : null;

/** A body with the values Kea fills in replaced by {{…}} (prompt, length, size, seed, picture). Pure. */
export function templateOf(body: any, kind: CustomKind): any {
  const walk = (x: any, depth: number): any => {
    if (depth > 6 || !x || typeof x !== 'object') return x;
    if (Array.isArray(x)) return x.map((y) => walk(y, depth + 1));
    const o: any = {};
    for (const [k, v] of Object.entries(x)) {
      const name = VAR_FOR(k);
      if (name && (typeof v !== 'object' || v === null)) o[k] = `{{${name === 'prompt' && kind === 'voice' ? 'text' : name}}}`;
      else o[k] = walk(v, depth + 1);
    }
    return o;
  };
  return walk(body, 0);
}
const guessKind = (text: string): CustomKind => (/video|clip|animate|i2v|t2v/i.test(text) ? 'video' : /speech|tts|voice/i.test(text) ? 'voice' : /music|song/i.test(text) ? 'music' : /sfx|sound[-_ ]?effect|audio/i.test(text) ? 'sfx' : 'image');

/** A definition from a curl example in a service's docs, and the key it held (taken out, saved as a Connection). */
export function serviceFromCurl(cmd: string, kind?: CustomKind): { service: CustomService; secret: FoundSecret | null } {
  const { api, secret } = parseCurl(cmd);
  const op = api.ops[0];
  const k = kind || guessKind(`${api.baseUrl}${op.path} ${JSON.stringify(op.bodyExample ?? '')}`);
  const s = blankService(k);
  s.name = api.name;
  const q = op.params.filter((p) => p.in === 'query').map((p) => `${encodeURIComponent(p.name)}=${encodeURIComponent(String(p.schema?.default ?? ''))}`);
  s.request = { method: op.method, url: `${api.baseUrl}${op.path}${q.length ? `?${q.join('&')}` : ''}`, body: op.bodyExample && typeof op.bodyExample === 'object' ? JSON.stringify(templateOf(op.bodyExample, k), null, 2) : '', headers: (api.headers || []).filter((h) => !/^content-type$/i.test(h.name)) };
  s.auth = secret ? { type: secret.kind === 'basic' ? 'bearer' : (secret.kind as CustomAuth), ...(secret.headerName ? { header: secret.headerName } : {}), ...(secret.paramName ? { param: secret.paramName } : {}) } : { type: 'none' };
  s.connection = secret ? `${api.name} key` : '';
  return { service: s, secret };
}

/** The POST operations of an OpenAPI description that look like they make something (most likely first). */
export function generateOps(text: string, loadYaml?: (t: string) => any) {
  const api = parseOpenApi(text, { loadYaml });
  const score = (o: (typeof api.ops)[number]) => (/generat|create|synth|text-to|image|video|speech|music|sound|render/i.test(`${o.id} ${o.path} ${o.summary}`) ? 2 : 0) + (o.method === 'POST' ? 1 : 0);
  return { api, ops: api.ops.filter((o) => o.method === 'POST').sort((a, b) => score(b) - score(a)) };
}
/** A definition from one operation of an OpenAPI description (its body's example, else its schema's properties). */
export function serviceFromOpenApi(text: string, opId?: string, o: { kind?: CustomKind; loadYaml?: (t: string) => any } = {}): CustomService {
  const { api, ops } = generateOps(text, o.loadYaml);
  const op = ops.find((x) => x.id === opId) || ops[0];
  if (!op) throw new Error('The description has no POST operation to send requests to.');
  const k = o.kind || guessKind(`${op.path} ${op.summary}`);
  const s = blankService(k);
  s.name = api.name;
  const example = (schema: any, depth = 0): any => {
    if (!schema || depth > 4) return undefined;
    if (schema.example !== undefined) return schema.example;
    if (schema.default !== undefined) return schema.default;
    if (schema.type === 'object' || schema.properties) {
      const req = new Set<string>(Array.isArray(schema.required) ? schema.required : []);
      const out: any = {};
      for (const [key, v] of Object.entries<any>(schema.properties || {})) if (req.has(key) || VAR_FOR(key)) out[key] = example(v, depth + 1) ?? (v?.type === 'integer' || v?.type === 'number' ? 0 : '');
      return out;
    }
    return undefined;
  };
  const body = op.bodyExample ?? example(op.body);
  s.request = { method: 'POST', url: `${api.baseUrl}${op.path}`, body: body && typeof body === 'object' ? JSON.stringify(templateOf(body, k), null, 2) : '', headers: [] };
  s.auth = api.auth.type === 'basic' ? { type: 'bearer' } : { type: api.auth.type as CustomAuth, ...(api.auth.headerName ? { header: api.auth.headerName } : {}), ...(api.auth.paramName ? { param: api.auth.paramName } : {}) };
  s.connection = api.auth.type !== 'none' ? `${api.name} key` : '';
  return s;
}

// ---------- Starting points ----------
export interface ServicePreset {
  id: string;
  title: string;
  what: string;
  /** Where its settings were checked (none for the generic shapes). */
  checked?: string;
  make(): CustomService;
}
const preset = (base: Partial<CustomService>, kind: CustomKind = 'image'): CustomService => {
  const b = blankService(kind);
  return { ...b, ...base, request: { ...b.request, ...(base.request || {}) }, async: { ...b.async, ...(base.async || {}) }, result: { ...b.result, ...(base.result || {}) }, price: { ...b.price, ...(base.price || {}) }, defaults: { ...b.defaults, ...(base.defaults || {}) } };
};
export const SERVICE_PRESETS: ServicePreset[] = [
  { id: 'sync-url', title: 'Answers at once with the file’s address', what: 'One request; the answer is JSON with a link to the finished file (Kea finds it, or say where).', make: () => preset({ mode: 'sync' }) },
  { id: 'sync-b64', title: 'Answers at once with the file in base64', what: 'One request; the answer is JSON with the file inside it as base64 (say where, e.g. data[0].b64_json).', make: () => preset({ mode: 'sync', result: { base64Path: 'data[0].b64_json' } }) },
  { id: 'sync-file', title: 'Answers with the file itself', what: 'One request; the answer is the picture, sound or video file.', make: () => preset({ mode: 'sync', request: { method: 'POST', url: '', body: '{\n  "text": "{{text}}"\n}', headers: [], accept: '*/*' } }, 'voice') },
  { id: 'async', title: 'Starts a job, then Kea checks on it', what: 'The answer is a job id; Kea checks a status address until it’s done, then fetches the file.', make: () => preset({ mode: 'async', async: { idPath: 'id', pollUrl: 'https://api.example.com/v1/jobs/{{id}}', statusPath: 'status', done: 'succeeded,completed', failed: 'failed,canceled', errorPath: 'error', everySeconds: 3 }, result: { urlPath: 'output[0]' } }, 'video') },
  {
    id: 'bfl',
    title: 'Black Forest Labs (FLUX 3.1, its own API)',
    what: 'FLUX straight from Black Forest Labs: a job, then its polling address until “Ready”. The picture’s link lasts 10 minutes (Kea downloads it at once). BFL bills in credits ($0.01 each) and its price table didn’t load: type your own price per picture.',
    checked: '2026-12-10: docs.bfl.ai quick start, docs.bfl.ml api-reference generate-an-image-with-flux-3-1 and get-result',
    make: () =>
      preset({
        name: 'Black Forest Labs',
        request: { method: 'POST', url: 'https://api.bfl.ai/v1/flux-3.1-image', body: '{\n  "prompt": "{{prompt}}",\n  "aspect_ratio": "{{aspect}}",\n  "output_format": "png"\n}', headers: [] },
        auth: { type: 'header', header: 'x-key' },
        connection: 'Black Forest Labs key',
        mode: 'async',
        async: { pollUrlPath: 'polling_url', statusPath: 'status', done: 'Ready', failed: 'Error,Failed,Request Moderated,Content Moderated,Task not found,No Card Generated', errorPath: 'details', everySeconds: 1 },
        result: { urlPath: 'result.sample' },
        extraHosts: 'api.eu.bfl.ai, api.us.bfl.ai',
        price: { amount: null, unit: 'image' }
      })
  },
  {
    id: 'a1111',
    title: 'Stable Diffusion on this PC (AUTOMATIC1111 or Forge)',
    what: 'Your own Stable Diffusion WebUI started with --api, on this PC: free, nothing leaves the computer. The pictures come back as base64.',
    checked: '2026-12-10: github.com/AUTOMATIC1111/stable-diffusion-webui/wiki/API (POST /sdapi/v1/txt2img, images[] base64; the page says to check /docs for every field)',
    make: () =>
      preset({
        name: 'Stable Diffusion on this PC',
        request: { method: 'POST', url: 'http://127.0.0.1:7860/sdapi/v1/txt2img', body: '{\n  "prompt": "{{prompt}}",\n  "negative_prompt": "{{negative}}",\n  "width": "{{width}}",\n  "height": "{{height}}",\n  "seed": "{{seed}}",\n  "steps": 28\n}', headers: [] },
        auth: { type: 'none' },
        mode: 'sync',
        result: { base64Path: 'images' },
        price: { amount: 0, unit: 'image' },
        defaults: { longSide: 1024 },
        timeoutSeconds: 600
      })
  }
];
