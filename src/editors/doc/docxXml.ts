// A reader for the XML inside a Word file that remembers where every element sits in the text, so the part of a
// document nobody changed can be written back exactly as it was (docxPatch.ts). Nothing is normalised: an element is a
// name and four offsets into the original string.

export interface XNode {
  /** The tag name with its prefix ("w:p"). */
  name: string;
  /** Where "<" of the opening tag is. */
  start: number;
  /** Just past ">" of the opening tag. */
  openEnd: number;
  /** Where "</" of the closing tag is (= openEnd for <a/>). */
  closeStart: number;
  /** Just past the element. */
  end: number;
  kids: XNode[];
}

export const W_NS = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';

/** The elements of `xml` as a tree. Null when the text isn't well-formed enough to trust. */
export function scanXml(xml: string): XNode | null {
  const root: XNode = { name: '', start: 0, openEnd: 0, closeStart: xml.length, end: xml.length, kids: [] };
  const stack: XNode[] = [root];
  let i = 0;
  const n = xml.length;
  while (i < n) {
    const lt = xml.indexOf('<', i);
    if (lt < 0) break;
    const c = xml.charCodeAt(lt + 1);
    if (c === 63 /* ? */) {
      const e = xml.indexOf('?>', lt);
      if (e < 0) return null;
      i = e + 2;
    } else if (c === 33 /* ! */) {
      const e = xml.startsWith('<!--', lt) ? xml.indexOf('-->', lt) + 3 : xml.startsWith('<![CDATA[', lt) ? xml.indexOf(']]>', lt) + 3 : xml.indexOf('>', lt) + 1;
      if (e < 3) return null;
      i = e;
    } else if (c === 47 /* / */) {
      const e = xml.indexOf('>', lt);
      const top = stack.pop();
      if (e < 0 || !top || stack.length === 0 || xml.slice(lt + 2, e).trim() !== top.name) return null;
      top.closeStart = lt;
      top.end = e + 1;
      i = e + 1;
    } else {
      // An opening tag: its end is the first ">" outside a quoted attribute value.
      let j = lt + 1;
      let quote = 0;
      for (; j < n; j++) {
        const ch = xml.charCodeAt(j);
        if (quote) {
          if (ch === quote) quote = 0;
        } else if (ch === 34 || ch === 39) quote = ch;
        else if (ch === 62) break;
      }
      if (j >= n) return null;
      let k = lt + 1;
      while (k < j && !/[\s/>]/.test(xml[k])) k++;
      const node: XNode = { name: xml.slice(lt + 1, k), start: lt, openEnd: j + 1, closeStart: j + 1, end: j + 1, kids: [] };
      stack[stack.length - 1].kids.push(node);
      if (xml.charCodeAt(j - 1) !== 47) stack.push(node);
      i = j + 1;
    }
  }
  return stack.length === 1 ? root : null;
}

export const esc = (s: string) =>
  s
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
export const escAttr = (s: string) => esc(s).replace(/"/g, '&quot;');
export const unesc = (s: string) =>
  s.replace(/&(#x[0-9a-fA-F]+|#\d+|lt|gt|quot|apos|amp);/g, (_, e: string) =>
    e === 'lt' ? '<' : e === 'gt' ? '>' : e === 'quot' ? '"' : e === 'apos' ? "'" : e === 'amp' ? '&' : String.fromCodePoint(e[1] === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10))
  );

/** An attribute's value from an opening tag's text (unescaped), or undefined. */
export function attrOf(tag: string, name: string): string | undefined {
  const m = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`).exec(tag);
  return m ? unesc(m[1] ?? m[2]) : undefined;
}
/** An opening tag's text with an attribute set, or taken out with null. */
export function setAttr(tag: string, name: string, value: string | null): string {
  const re = new RegExp(`\\s${name}\\s*=\\s*(?:"[^"]*"|'[^']*')`);
  if (re.test(tag)) return tag.replace(re, () => (value === null ? '' : ` ${name}="${escAttr(value)}"`));
  if (value === null) return tag;
  const end = /\s*\/?>\s*$/.exec(tag)!;
  return `${tag.slice(0, end.index)} ${name}="${escAttr(value)}"${end[0].trim()}`;
}

/** Helpers over one scanned text. */
export class Xml {
  root: XNode;
  constructor(public text: string, root: XNode) {
    this.root = root;
  }
  static read(text: string | null | undefined): Xml | null {
    if (!text) return null;
    const root = scanXml(text);
    return root ? new Xml(text, root) : null;
  }
  /** The whole element. */
  of(n: XNode) {
    return this.text.slice(n.start, n.end);
  }
  /** The opening tag. */
  open(n: XNode) {
    return this.text.slice(n.start, n.openEnd);
  }
  /** What is between the opening and the closing tag. */
  inner(n: XNode) {
    return this.text.slice(n.openEnd, n.closeStart);
  }
  /** The closing tag ('' for <a/>). */
  close(n: XNode) {
    return this.text.slice(n.closeStart, n.end);
  }
  attr(n: XNode | null | undefined, name: string) {
    return n ? attrOf(this.open(n), name) : undefined;
  }
  kid(n: XNode | null | undefined, name: string): XNode | null {
    return n?.kids.find((k) => k.name === name) || null;
  }
  kids(n: XNode | null | undefined, name: string): XNode[] {
    return n ? n.kids.filter((k) => k.name === name) : [];
  }
  /** Every element called `name` under `n`, in the order they are written. */
  all(n: XNode, name: string, out: XNode[] = []): XNode[] {
    for (const k of n.kids) {
      if (k.name === name) out.push(k);
      if (k.kids.length) this.all(k, name, out);
    }
    return out;
  }
  /** The text an element holds, without tags. */
  plain(n: XNode) {
    return unesc(this.inner(n).replace(/<[^>]*>/g, ''));
  }
}
