// Pipelines (Kea 0.133): conditions without code, for If, Route by and Filter. Each condition is a row: a field of the
// item ("status", "answers.email", "text"), an operator ("contains", "is greater than"…) and a value (which may use
// {{ }} references). Rows are joined with "all of" (and) or "any of" (or). Pure, so it's tested directly.
import type { ColumnSpec, Item } from './types';
import { resolveText, type ExprContext } from './expr';

export interface Condition {
  field: string;
  op: string;
  value?: any;
}

export const OPERATORS: { value: string; label: string; noValue?: boolean }[] = [
  { value: 'equals', label: 'is' },
  { value: 'notEquals', label: 'is not' },
  { value: 'contains', label: 'contains' },
  { value: 'notContains', label: 'doesn’t contain' },
  { value: 'startsWith', label: 'starts with' },
  { value: 'endsWith', label: 'ends with' },
  { value: 'gt', label: 'is more than' },
  { value: 'gte', label: 'is at least' },
  { value: 'lt', label: 'is less than' },
  { value: 'lte', label: 'is at most' },
  { value: 'before', label: 'is a date before' },
  { value: 'after', label: 'is a date after' },
  { value: 'matches', label: 'matches the pattern' },
  { value: 'empty', label: 'is empty', noValue: true },
  { value: 'notEmpty', label: 'is not empty', noValue: true },
  { value: 'isTrue', label: 'is true (yes)', noValue: true },
  { value: 'isFalse', label: 'is false (no)', noValue: true }
];
const NO_VALUE = OPERATORS.filter((o) => o.noValue).map((o) => o.value);

/** The columns of a conditions field (If, Filter). */
export const CONDITION_COLUMNS: ColumnSpec[] = [
  { key: 'field', label: 'Field', type: 'text', default: '', placeholder: 'e.g. status, answers.email, text' },
  { key: 'op', label: 'Check', type: 'select', default: 'equals', options: OPERATORS.map((o) => ({ value: o.value, label: o.label })) },
  { key: 'value', label: 'Value', type: 'text', default: '', expressions: true, hideIf: { key: 'op', in: NO_VALUE } }
];

/** A value inside an item by its path: "text", "files", "json.a.b" or just "a.b" (inside json). */
export function fieldOf(item: Item, path: string): any {
  const p = String(path || '').trim().replace(/^\$json\.?/, 'json.').replace(/^\{\{\s*\$?json\.?|\s*\}\}$/g, '');
  if (!p) return undefined;
  if (p === 'text') return item.text;
  if (p === 'files') return item.files;
  const parts = (p.startsWith('json.') ? p.slice(5) : p).split(/\.|\[|\]/).filter(Boolean);
  return parts.reduce<any>((o, k) => (o == null ? undefined : o[k]), item.json);
}

/** Set a value inside an item's json by its path ("a.b" makes { a: { b } }); "text" sets the item's text. */
export function setField(item: Item, path: string, v: any): Item {
  const p = String(path || '').trim().replace(/^json\./, '');
  if (!p) return item;
  if (p === 'text') return { ...item, text: v == null ? '' : String(v) };
  const parts = p.split('.').filter(Boolean);
  const json = { ...item.json };
  let o: any = json;
  for (let i = 0; i < parts.length - 1; i++) {
    o[parts[i]] = o[parts[i]] && typeof o[parts[i]] === 'object' && !Array.isArray(o[parts[i]]) ? { ...o[parts[i]] } : {};
    o = o[parts[i]];
  }
  o[parts[parts.length - 1]] = v;
  return { ...item, json };
}

const isEmpty = (v: any) => v == null || (typeof v === 'string' && !v.trim()) || (Array.isArray(v) && !v.length) || (typeof v === 'object' && !Array.isArray(v) && !Object.keys(v).length);
const asNum = (v: any): number | null => {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v === 'string' && v.trim() && Number.isFinite(Number(v.replace(/,/g, '')))) return Number(v.replace(/,/g, ''));
  return null;
};
const asDate = (v: any): number | null => {
  if (v instanceof Date) return v.getTime();
  if (typeof v === 'number') return v;
  const t = Date.parse(String(v ?? ''));
  return Number.isFinite(t) ? t : null;
};
const asText = (v: any) => (v == null ? '' : typeof v === 'string' ? v : typeof v === 'object' ? JSON.stringify(v) : String(v));
const truthy = (v: any) => v === true || (typeof v === 'string' && /^(true|yes|y|1|on)$/i.test(v.trim())) || v === 1;
const falsy = (v: any) => v === false || v == null || (typeof v === 'string' && /^(false|no|n|0|off|)$/i.test(v.trim())) || v === 0;

/** Does one condition hold for a value? Text checks ignore case; numbers compare as numbers when both are numbers. */
export function check(left: any, op: string, right: any): boolean {
  switch (op) {
    case 'empty':
      return isEmpty(left);
    case 'notEmpty':
      return !isEmpty(left);
    case 'isTrue':
      return truthy(left);
    case 'isFalse':
      return falsy(left);
    case 'equals':
    case 'notEquals': {
      const a = asNum(left);
      const b = asNum(right);
      const same = a !== null && b !== null ? a === b : Array.isArray(left) ? left.map(asText).some((x) => x.toLowerCase() === asText(right).toLowerCase()) : asText(left).trim().toLowerCase() === asText(right).trim().toLowerCase();
      return op === 'equals' ? same : !same;
    }
    case 'contains':
    case 'notContains': {
      const has = Array.isArray(left) ? left.some((x) => asText(x).toLowerCase().includes(asText(right).toLowerCase())) : asText(left).toLowerCase().includes(asText(right).toLowerCase());
      return op === 'contains' ? has : !has;
    }
    case 'startsWith':
      return asText(left).toLowerCase().startsWith(asText(right).toLowerCase());
    case 'endsWith':
      return asText(left).toLowerCase().endsWith(asText(right).toLowerCase());
    case 'gt':
    case 'gte':
    case 'lt':
    case 'lte': {
      const a = asNum(left);
      const b = asNum(right);
      if (a === null || b === null) return false;
      return op === 'gt' ? a > b : op === 'gte' ? a >= b : op === 'lt' ? a < b : a <= b;
    }
    case 'before':
    case 'after': {
      const a = asDate(left);
      const b = asDate(right);
      if (a === null || b === null) return false;
      return op === 'before' ? a < b : a > b;
    }
    case 'matches': {
      try {
        return new RegExp(asText(right), 'i').test(asText(left));
      } catch {
        return false;
      }
    }
    default:
      return false;
  }
}

/** Do an item's conditions hold? `combine`: 'all' (and) or 'any' (or). No conditions: true. */
export function itemMatches(item: Item, conditions: Condition[], combine: string, expr?: ExprContext, problems?: string[]): boolean {
  const rows = (Array.isArray(conditions) ? conditions : []).filter((c) => c && String(c.field ?? '').trim());
  if (!rows.length) return true;
  const one = (c: Condition) => {
    let right = c.value;
    if (typeof right === 'string' && right.includes('{{') && expr) {
      const r = resolveText(right, { ...expr, items: [item] });
      problems?.push(...r.problems);
      right = r.text;
    }
    return check(fieldOf(item, c.field), String(c.op || 'equals'), right);
  };
  return combine === 'any' ? rows.some(one) : rows.every(one);
}

/** A condition in words, for a step's card: "status is paid". */
export function describeCondition(c: Condition): string {
  const op = OPERATORS.find((o) => o.value === c.op);
  return `${String(c.field || '?')} ${op?.label || c.op}${op?.noValue ? '' : ` ${JSON.stringify(c.value ?? '')}`}`;
}
export function describeConditions(rows: Condition[], combine: string): string {
  const list = (Array.isArray(rows) ? rows : []).filter((c) => c && String(c.field ?? '').trim());
  if (!list.length) return 'No conditions yet';
  return list.map(describeCondition).join(combine === 'any' ? ' or ' : ' and ');
}
