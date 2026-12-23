// The values of an item that an AI step is shown (nodes/ai.ts). `path` and `name` are left out only when they just
// repeat one of the item's files (a file step's own fields): a form or sheet row's "name" column is a real value and
// stays (the AI review of 2026-12-06 found every person's name lost from form answers).
const base = (p: string) => String(p).split(/[\\/]/).pop() || '';

export function itemValues(it: { json?: Record<string, any>; files?: string[] }): Record<string, any> {
  const json = it.json || {};
  const files = it.files || [];
  const repeats = (k: string) =>
    (k === 'path' && files.some((p) => p === json.path)) || (k === 'name' && files.some((p) => base(p) === json.name || base(p).replace(/\.[^.]+$/, '') === json.name));
  return Object.fromEntries(Object.keys(json).filter((k) => !repeats(k)).map((k) => [k, json[k]]));
}
