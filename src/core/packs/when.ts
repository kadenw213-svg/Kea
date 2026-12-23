// A prompt's condition (pack.json "prompts[].when"): a small expression over facts the chat knows.
//   classes && editor == 'document' && !lean
// Names, 'text', ==, !=, !, &&, ||, brackets. A name that isn't a fact is false. Nothing is run: the text is read into
// a tree once and the tree is walked. Pure, so the tests load it directly.

export type Facts = Record<string, boolean | string | number | null | undefined>;
type Node = { t: 'name'; v: string } | { t: 'text'; v: string } | { t: 'not'; a: Node } | { t: 'and' | 'or' | 'eq' | 'ne'; a: Node; b: Node };

const TOKEN = /\s*(&&|\|\||==|!=|!|\(|\)|'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"|[A-Za-z_][\w.]*)/y;

function tokens(src: string): string[] {
  const out: string[] = [];
  TOKEN.lastIndex = 0;
  let at = 0;
  while (at < src.length) {
    if (/^\s*$/.test(src.slice(at))) break;
    TOKEN.lastIndex = at;
    const m = TOKEN.exec(src);
    if (!m) throw new Error(`A prompt condition can’t be read at “${src.slice(at, at + 12)}”.`);
    out.push(m[1]);
    at = TOKEN.lastIndex;
  }
  return out;
}

/** The condition as a tree. Throws in plain words when it can't be read. */
export function parseWhen(src: string): Node {
  const t = tokens(src);
  let i = 0;
  const unit = (): Node => {
    const x = t[i++];
    if (x === undefined) throw new Error('A prompt condition ends too soon.');
    if (x === '!') return { t: 'not', a: unit() };
    if (x === '(') {
      const n = or();
      if (t[i++] !== ')') throw new Error('A prompt condition is missing a “)”.');
      return n;
    }
    if (x[0] === "'" || x[0] === '"') return { t: 'text', v: x.slice(1, -1).replace(/\\(.)/g, '$1') };
    if (/^[A-Za-z_]/.test(x)) return { t: 'name', v: x };
    throw new Error(`A prompt condition has “${x}” where a name was expected.`);
  };
  const cmp = (): Node => {
    const a = unit();
    if (t[i] === '==' || t[i] === '!=') {
      const op = t[i++] === '==' ? 'eq' : 'ne';
      return { t: op, a, b: unit() };
    }
    return a;
  };
  const and = (): Node => {
    let a = cmp();
    while (t[i] === '&&') (i++, (a = { t: 'and', a, b: cmp() }));
    return a;
  };
  const or = (): Node => {
    let a = and();
    while (t[i] === '||') (i++, (a = { t: 'or', a, b: and() }));
    return a;
  };
  const n = or();
  if (i < t.length) throw new Error(`A prompt condition has “${t[i]}” left over.`);
  return n;
}

function value(n: Node, f: Facts): boolean | string | number | null | undefined {
  switch (n.t) {
    case 'name':
      return n.v === 'true' ? true : n.v === 'false' ? false : f[n.v];
    case 'text':
      return n.v;
    case 'not':
      return !value(n.a, f);
    case 'and':
      return !!value(n.a, f) && !!value(n.b, f);
    case 'or':
      return !!value(n.a, f) || !!value(n.b, f);
    case 'eq':
      return (value(n.a, f) ?? '') === (value(n.b, f) ?? '');
    case 'ne':
      return (value(n.a, f) ?? '') !== (value(n.b, f) ?? '');
  }
}

const parsed = new Map<string, Node | null>();
/** Whether a condition holds for these facts. An empty one always does; one that can't be read never does. */
export function when(src: string, facts: Facts): boolean {
  const s = String(src || '').trim();
  if (!s) return true;
  if (!parsed.has(s)) {
    try {
      parsed.set(s, parseWhen(s));
    } catch {
      parsed.set(s, null);
    }
  }
  const n = parsed.get(s);
  return n ? !!value(n, facts) : false;
}
