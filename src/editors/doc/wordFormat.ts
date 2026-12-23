// What a Word or Google Docs file says beyond what Kea's own tools set, kept on the document so the page shows it and a
// save can find its way back into the file (Kea 0.199):
//   - `origin` on every block: the paragraph, table, row or cell of the file it was read from (docxImport.ts). Saving
//     compares the document with the one that was opened and rewrites only the blocks that differ (docxPatch.ts).
//   - `look` on paragraphs, headings and table cells: the style's own space, fill, borders, and for headings its size,
//     colour and font, as CSS. It starts with the kind of block it was read for ("h1|…", "p|…") and shows only on that
//     kind, so a title turned into body text, or the paragraph Enter makes after a heading, doesn't keep the title's look.
//   - on text: capitals (all or small), an underline that isn't one plain line, and letter spacing.
// None of it has a button: it is the file's formatting, shown and left alone.
import { Extension } from '@tiptap/core';

const LOOK_PROPS = new Set([
  'margin-top', 'margin-bottom', 'margin-right', 'background-color', 'color', 'font-size', 'font-family', 'font-weight', 'font-style', 'font-variant', 'text-transform', 'text-decoration', 'vertical-align',
  ...['top', 'left', 'bottom', 'right'].flatMap((s) => [`border-${s}`, `padding-${s}`])
]);

/**
 * A look as safe CSS: only the properties above, and only plain values (sizes, colours, names). A look arrives from a
 * file or from pasted HTML, so nothing in it may load anything (no url(), no variables, no escapes).
 */
export function cleanLook(look: string | null | undefined): string | null {
  const m = /^(p|h[1-4])\|(.*)$/.exec(String(look || ''));
  if (!m) return null;
  const out: string[] = [];
  for (const decl of m[2].split(';')) {
    const at = decl.indexOf(':');
    if (at < 0) continue;
    const prop = decl.slice(0, at).trim().toLowerCase();
    const value = decl.slice(at + 1).trim();
    if (!LOOK_PROPS.has(prop) || !value || value.length > 80 || !/^[#\w\s.,%'-]+$/.test(value)) continue;
    out.push(`${prop}: ${value}`);
  }
  return out.length ? `${m[1]}|${out.join('; ')}` : null;
}
/** The CSS of a look, when it was read for this kind of block (a heading's level, or anything else). */
const lookCss = (look: string | null, level?: number) => {
  const clean = cleanLook(look);
  return clean && clean.startsWith(`${level ? `h${level}` : 'p'}|`) ? clean.slice(clean.indexOf('|') + 1) : null;
};

const CAPS: Record<string, string> = { all: 'text-transform: uppercase', small: 'font-variant: small-caps' };
const ULINES = ['double', 'dotted', 'dashed', 'wavy'];

/** The CSS for text's capitals, underline kind and letter spacing. */
export function runLook(a: { caps?: string | null; uline?: string | null; spacing?: number | string | null }): string {
  const css: string[] = [];
  if (a.caps && CAPS[a.caps]) css.push(CAPS[a.caps]);
  if (a.uline && ULINES.includes(a.uline)) css.push(`text-decoration: underline ${a.uline}`);
  const sp = Number(a.spacing);
  if (sp && Math.abs(sp) <= 50) css.push(`letter-spacing: ${sp}pt`);
  return css.join('; ');
}

const SRC_TYPES = ['paragraph', 'heading', 'table', 'tableRow', 'tableCell', 'tableHeader', 'image', 'pageBreak', 'bibliography', 'toc'];
const LOOK_TYPES = ['paragraph', 'heading', 'tableCell', 'tableHeader'];

export const WordFormat = Extension.create({
  name: 'wordFormat',
  addGlobalAttributes() {
    return [
      {
        types: SRC_TYPES,
        attributes: {
          origin: {
            default: null,
            parseHTML: (el) => {
              const v = el.getAttribute('data-src');
              return v && /^\w{1,8}:[ptrc]\d{1,9}$/.test(v) ? v : null;
            },
            renderHTML: (a) => (a.origin ? { 'data-src': a.origin } : {})
          }
        }
      },
      {
        types: LOOK_TYPES,
        attributes: {
          look: {
            default: null,
            parseHTML: (el) => cleanLook(el.getAttribute('data-look')),
            renderHTML: (a) => {
              const css = lookCss(a.look, a.level);
              return css ? { 'data-look': a.look, style: css } : {};
            }
          }
        }
      },
      {
        types: ['textStyle'],
        attributes: {
          caps: {
            default: null,
            parseHTML: (el) => (CAPS[el.getAttribute('data-caps') || ''] ? el.getAttribute('data-caps') : null),
            renderHTML: (a) => (a.caps && CAPS[a.caps] ? { 'data-caps': a.caps, style: CAPS[a.caps] } : {})
          },
          uline: {
            default: null,
            parseHTML: (el) => (ULINES.includes(el.getAttribute('data-uline') || '') ? el.getAttribute('data-uline') : null),
            renderHTML: (a) => (a.uline && ULINES.includes(a.uline) ? { 'data-uline': a.uline, style: runLook({ uline: a.uline }) } : {})
          },
          spacing: {
            default: null,
            parseHTML: (el) => {
              const v = Number(el.getAttribute('data-spacing'));
              return v && Math.abs(v) <= 50 ? v : null;
            },
            renderHTML: (a) => (a.spacing ? { 'data-spacing': a.spacing, style: runLook({ spacing: a.spacing }) } : {})
          }
        }
      }
    ];
  }
});
