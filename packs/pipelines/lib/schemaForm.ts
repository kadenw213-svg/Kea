// Pipelines: a form from a tool's input schema (Kea 0.138, gap audit #24). The "Use a Kea editor" step (and the MCP-server
// step) used to ask for a tool's settings as JSON; now each setting gets a proper control: a box with plain label,
// a number, a switch, a list to choose from, one-per-line lists, and grouped settings for nested objects. Optional
// settings beyond the first few go under "More settings". Pure, so the tests check it directly; drawn by
// packs/pipelines/ui/flow/SchemaForm.tsx.

export type SchemaKind = 'text' | 'longtext' | 'number' | 'toggle' | 'select' | 'list' | 'json' | 'group';
export interface SchemaField {
  key: string;
  label: string;
  kind: SchemaKind;
  required: boolean;
  help?: string;
  placeholder?: string;
  options?: { value: any; label: string }[];
  default?: any;
  min?: number;
  max?: number;
  /** Integer only (a number field). */
  integer?: boolean;
  /** Under "More settings". */
  advanced: boolean;
  /** A group's own fields (a nested object). */
  fields?: SchemaField[];
}

const WORDS: Record<string, string> = { url: 'address', uri: 'address', id: 'id', ids: 'ids', html: 'HTML', css: 'CSS', json: 'JSON', pdf: 'PDF', csv: 'CSV', svg: 'SVG', png: 'PNG', xlsx: 'Excel', mp4: 'MP4', rgb: 'RGB', hex: 'hex', utc: 'UTC', ai: 'AI', fps: 'frames a second', px: 'pixels', ms: 'milliseconds', db: 'dB' };
/** "start_time" / "startTime" / "max-items" → "Start time" / "Max items"; known short words read plainly ("url" → "Address"). */
export function humanize(key: string): string {
  const parts = String(key || '')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_\-.]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => WORDS[w.toLowerCase()] ?? w.toLowerCase());
  const s = parts.join(' ');
  return s ? s[0].toUpperCase() + s.slice(1) : String(key || '');
}

/** The type a schema means, looking through anyOf / oneOf / a type list (null aside). */
function typeOf(s: any): string {
  if (!s || typeof s !== 'object') return '';
  if (Array.isArray(s.enum)) return 'enum';
  if (s.const !== undefined) return 'enum';
  const t = Array.isArray(s.type) ? s.type.find((x: string) => x !== 'null') : s.type;
  if (t) return t;
  const alt = (s.anyOf || s.oneOf || []).find((x: any) => x && x.type !== 'null');
  if (alt) return typeOf(alt);
  if (s.properties) return 'object';
  return '';
}
const inner = (s: any) => (s?.type || s?.enum ? s : (s?.anyOf || s?.oneOf || []).find((x: any) => x && x.type !== 'null') || s || {});
const LONG = /^(text|content|body|markdown|prompt|html|description|message|notes|instructions|script|query|css|code)$/i;
const short = (s: any) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, 220);

/** One property as a field. `depth` keeps nested groups shallow (deeper objects are JSON). */
function fieldOf(key: string, raw: any, required: boolean, depth: number): SchemaField {
  const s = inner(raw);
  const t = typeOf(raw);
  const base = { key, label: humanize(s.title && s.title.length <= 40 ? s.title : key), required, ...(raw?.description || s.description ? { help: short(raw?.description || s.description) } : {}), ...(s.default !== undefined ? { default: s.default } : {}), advanced: false };
  if (t === 'enum') {
    const vals = Array.isArray(s.enum) ? s.enum : [s.const];
    return { ...base, kind: 'select', options: vals.map((v: any) => ({ value: v, label: typeof v === 'string' ? humanize(v) : String(v) })) };
  }
  if (t === 'boolean') return { ...base, kind: 'toggle' };
  if (t === 'integer' || t === 'number') return { ...base, kind: 'number', integer: t === 'integer', ...(typeof s.minimum === 'number' ? { min: s.minimum } : {}), ...(typeof s.maximum === 'number' ? { max: s.maximum } : {}) };
  if (t === 'array') {
    const it = inner(s.items);
    const itt = typeOf(s.items);
    if (['string', 'number', 'integer', 'enum'].includes(itt)) return { ...base, kind: 'list', placeholder: 'One per line', ...(Array.isArray(it.enum) ? { help: `${base.help ? `${base.help} ` : ''}Each one of: ${it.enum.join(', ')}.` } : {}) };
    return { ...base, kind: 'json', placeholder: '[ … ]' };
  }
  if (t === 'object') {
    if (depth < 2 && s.properties && Object.keys(s.properties).length) return { ...base, kind: 'group', fields: schemaFields(s, { depth: depth + 1, maxShown: 99 }) };
    return { ...base, kind: 'json', placeholder: '{ … }' };
  }
  const long = LONG.test(key) || (typeof s.maxLength === 'number' && s.maxLength > 300) || /multi-?line|paragraph/i.test(String(s.description || ''));
  const fmt = s.format === 'date-time' ? 'e.g. 2026-12-10T14:00' : s.format === 'date' ? 'e.g. 2026-12-10' : s.format === 'uri' || s.format === 'url' ? 'https://…' : s.format === 'email' ? 'name@example.com' : '';
  return { ...base, kind: long ? 'longtext' : 'text', ...(fmt ? { placeholder: fmt } : s.examples?.[0] !== undefined ? { placeholder: `e.g. ${String(s.examples[0]).slice(0, 60)}` } : {}) };
}

/**
 * A schema's top-level properties as fields: required ones first, in the schema's order; optional ones after, under
 * "More settings" once there are more than `maxShown` fields in all.
 */
export function schemaFields(schema: any, o: { maxShown?: number; depth?: number } = {}): SchemaField[] {
  const props = schema && typeof schema === 'object' && schema.properties && typeof schema.properties === 'object' ? schema.properties : {};
  const req = new Set<string>(Array.isArray(schema?.required) ? schema.required : []);
  const all = Object.entries<any>(props).map(([k, v]) => fieldOf(k, v, req.has(k), o.depth || 0));
  const ordered = [...all.filter((f) => f.required), ...all.filter((f) => !f.required)];
  const max = o.maxShown ?? 6;
  return ordered.map((f, i) => ({ ...f, advanced: !f.required && ordered.length > max && i >= Math.max(max, ordered.filter((x) => x.required).length) }));
}

/** A value typed into a field as what the tool expects (numbers, lists, JSON). `undefined`: leave the setting out. */
export function coerce(f: SchemaField, raw: any): any {
  if (raw === '' || raw === undefined || raw === null) return undefined;
  // ({{ }} references stay text: they're filled in for each item before the tool runs.)
  if (typeof raw === 'string' && raw.includes('{{') && f.kind !== 'list') return raw;
  if (f.kind === 'number') {
    const n = Number(raw);
    return Number.isFinite(n) ? (f.integer ? Math.round(n) : n) : raw;
  }
  if (f.kind === 'toggle') return !!raw;
  if (f.kind === 'list') {
    const list = (Array.isArray(raw) ? raw : String(raw).split(/\r?\n/)).map((x) => (typeof x === 'string' ? x.trim() : x)).filter((x) => x !== '');
    return list.length ? list : undefined;
  }
  if (f.kind === 'json' && typeof raw === 'string') {
    try {
      return JSON.parse(raw);
    } catch {
      return raw;
    }
  }
  return raw;
}

/** How a value shows in its field (a list one per line, JSON as text). */
export function shown(f: SchemaField, v: any): any {
  if (v === undefined || v === null) return f.kind === 'toggle' ? !!f.default : '';
  if (f.kind === 'list') return Array.isArray(v) ? v.join('\n') : String(v);
  if (f.kind === 'json') return typeof v === 'string' ? v : JSON.stringify(v, null, 1);
  return v;
}

/** The required settings left empty, as labels (a group's own required ones too, as "Group → Field"). */
export function missingRequired(fields: SchemaField[], value: Record<string, any> | undefined, prefix = ''): string[] {
  const out: string[] = [];
  for (const f of fields) {
    const v = value?.[f.key];
    if (f.kind === 'group') {
      if (f.required || (v && typeof v === 'object')) out.push(...missingRequired(f.fields || [], v, `${prefix}${f.label} → `));
      continue;
    }
    if (f.required && (v === undefined || v === '' || (Array.isArray(v) && !v.length))) out.push(`${prefix}${f.label}`);
  }
  return out;
}
