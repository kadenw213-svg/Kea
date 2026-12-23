// How an .xlsx file's styles map to Kea's cell styles and back: number formats, and the three ways a file names a colour
// (plain RGB, a theme colour with a tint, a place in the old 56-colour palette). Used by the reader and both writers
// (io.ts, xlsxPatch.ts). No Excel library here, so it is tested on its own.
import type { Border, CellStyle, NumFmt } from './model';

// ---------- Number formats ----------
export function fmtFromCode(code: string | undefined): Partial<CellStyle> {
  if (!code || code === 'General') return {};
  const c = code.toLowerCase();
  const dpMatch = code.match(/\.(0+)/);
  const dp = dpMatch ? dpMatch[1].length : 0;
  if (c === '@') return { fmt: 'text' };
  if (/[ymd]/.test(c.replace(/"[^"]*"/g, '').replace(/\[[^\]]*\]/g, '')) && !/0/.test(c)) {
    return { fmt: /h/.test(c) ? 'datetime' : 'date', numFmt: code };
  }
  if (c.includes('%')) return { fmt: 'percent', dp, numFmt: code };
  if (/[$€£¥]/.test(code)) return { fmt: 'currency', dp, numFmt: code };
  if (/0/.test(c)) return { fmt: dp || c.includes(',') ? 'number' : 'general', dp, numFmt: code };
  return { numFmt: code };
}

export function codeFromFmt(s: CellStyle | undefined): string | undefined {
  if (!s) return undefined;
  // The file's own code, while it still says what the cell shows (accounting formats, other currencies, date layouts).
  if (s.numFmt && s.fmt !== 'text') {
    const was = fmtFromCode(s.numFmt);
    if (was.fmt === s.fmt && was.dp === s.dp) return s.numFmt;
  }
  const zeros = (n: number) => (n > 0 ? '.' + '0'.repeat(n) : '');
  switch (s.fmt as NumFmt | undefined) {
    case 'number':
      return `#,##0${zeros(s.dp ?? 2)}`;
    case 'currency':
      return `"$"#,##0${zeros(s.dp ?? 2)}`;
    case 'percent':
      return `0${zeros(s.dp ?? 0)}%`;
    case 'date':
      return s.numFmt && /[ymd]/i.test(s.numFmt) ? s.numFmt : 'm/d/yyyy';
    case 'datetime':
      return 'm/d/yyyy h:mm';
    case 'text':
      return '@';
    default:
      if (s.dp !== undefined) return `0${zeros(s.dp)}`;
      return s.numFmt;
  }
}

/**
 * Excel's built-in currency and accounting formats (the $ button), which a file names by number only. The Excel
 * library Kea reads with doesn't know them, so the reader adds them to the copy it parses (io.ts withBuiltInFormats).
 */
export const BUILT_IN_FORMATS: Record<number, string> = {
  5: '"$"#,##0_);\\("$"#,##0\\)',
  6: '"$"#,##0_);[Red]\\("$"#,##0\\)',
  7: '"$"#,##0.00_);\\("$"#,##0.00\\)',
  8: '"$"#,##0.00_);[Red]\\("$"#,##0.00\\)',
  41: '_(* #,##0_);_(* \\(#,##0\\);_(* "-"_);_(@_)',
  42: '_("$"* #,##0_);_("$"* \\(#,##0\\);_("$"* "-"_);_(@_)',
  43: '_(* #,##0.00_);_(* \\(#,##0.00\\);_(* "-"??_);_(@_)',
  44: '_("$"* #,##0.00_);_("$"* \\(#,##0.00\\);_("$"* "-"??_);_(@_)'
};

// ---------- Colours ----------
export const hexToArgb = (hex: string) => 'FF' + hex.replace('#', '').toUpperCase().padStart(6, '0').slice(0, 6);
const argbToHex = (argb?: string) => (argb && /^[0-9a-f]{8}$/i.test(argb) ? '#' + argb.slice(2).toLowerCase() : argb && /^[0-9a-f]{6}$/i.test(argb) ? '#' + argb.toLowerCase() : undefined);

/** The Office theme, for a file with none of its own. In the order styles count them: light 1, dark 1, light 2, dark 2, accents 1 to 6, links. */
const OFFICE_THEME = ['ffffff', '000000', 'e7e6e6', '44546a', '4472c4', 'ed7d31', 'a5a5a5', 'ffc000', '5b9bd5', '70ad47', '0563c1', '954f72'];

/** A file's theme colours from its theme part (xl/theme/theme1.xml), in the order styles count them. */
export function themeColors(xml: string | undefined): string[] {
  const scheme = /<a:clrScheme\b[\s\S]*?<\/a:clrScheme>/.exec(xml || '')?.[0];
  if (!scheme) return OFFICE_THEME;
  // (The file lists dark 1, light 1, dark 2, light 2; styles count light 1 as 0 and dark 1 as 1.)
  return ['lt1', 'dk1', 'lt2', 'dk2', 'accent1', 'accent2', 'accent3', 'accent4', 'accent5', 'accent6', 'hlink', 'folHlink'].map((name, i) => {
    const el = new RegExp(`<a:${name}>([\\s\\S]*?)</a:${name}>`).exec(scheme)?.[1] || '';
    const hex = /<a:srgbClr\b[^>]*\bval="([0-9a-fA-F]{6})"/.exec(el)?.[1] || /<a:sysClr\b[^>]*\blastClr="([0-9a-fA-F]{6})"/.exec(el)?.[1];
    return (hex || OFFICE_THEME[i]).toLowerCase();
  });
}

/** The old fixed palette (colour indexes 0 to 63); 64 is "the text colour" and 65 "the page colour". */
const INDEXED =
  '000000 ffffff ff0000 00ff00 0000ff ffff00 ff00ff 00ffff 000000 ffffff ff0000 00ff00 0000ff ffff00 ff00ff 00ffff 800000 008000 000080 808000 800080 008080 c0c0c0 808080 9999ff 993366 ffffcc ccffff 660066 ff8080 0066cc ccccff 000080 ff00ff ffff00 00ffff 800080 800000 008080 0000ff 00ccff ccffff ccffcc ffff99 99ccff ff99cc cc99ff ffcc99 3366ff 33cccc 99cc00 ffcc00 ff9900 ff6600 666699 969696 003366 339966 003300 333300 993300 993366 333399 333333'.split(
    ' '
  );

/** A theme colour made lighter (tint > 0) or darker (tint < 0), the way Excel works it out: on the colour's lightness. */
export function applyTint(hex: string, tint: number): string {
  if (!tint) return hex;
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  let l = (max + min) / 2;
  const d = max - min;
  const s = d === 0 ? 0 : l > 0.5 ? d / (2 - max - min) : d / (max + min);
  const h = d === 0 ? 0 : (max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4) / 6;
  l = tint < 0 ? l * (1 + tint) : l * (1 - tint) + tint;
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const f = (t: number) => {
    if (t < 0) t += 1;
    if (t > 1) t -= 1;
    if (t < 1 / 6) return p + (q - p) * 6 * t;
    if (t < 1 / 2) return q;
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
    return p;
  };
  return (s === 0 ? [l, l, l] : [f(h + 1 / 3), f(h), f(h - 1 / 3)]).map((v) => Math.max(0, Math.min(255, Math.round(v * 255))).toString(16).padStart(2, '0')).join('');
}

/** A colour from a file as "#rrggbb": { argb }, { theme, tint } or { indexed }. Undefined when it names none. */
export function colorHex(c: any, theme: string[]): string | undefined {
  if (!c) return undefined;
  if (typeof c.argb === 'string') return argbToHex(c.argb);
  if (typeof c.theme === 'number' && theme[c.theme]) return '#' + applyTint(theme[c.theme], Number(c.tint) || 0);
  if (typeof c.indexed === 'number') return c.indexed === 64 ? '#000000' : c.indexed === 65 ? '#ffffff' : INDEXED[c.indexed] ? '#' + INDEXED[c.indexed] : undefined;
  return undefined;
}

// ---------- Borders ----------
/** The file's line style as one Kea draws: the dash-dot kinds as dashed, hairlines as dotted. */
export function borderStyle(style: string): Border['style'] {
  if (style === 'thin' || style === 'medium' || style === 'thick' || style === 'dashed' || style === 'dotted' || style === 'double') return style;
  if (style === 'hair') return 'dotted';
  return /dash/i.test(style) ? 'dashed' : 'thin';
}

// ---------- The file's default font ----------
/** The first font in styles.xml: what a cell with no font of its own is written in. */
export function defaultFont(stylesXml: string): { name: string; size: number } {
  const font = /<fonts\b[^>]*>\s*(<font\b[^>]*?(?:\/>|>[\s\S]*?<\/font>))/.exec(stylesXml)?.[1] || '';
  const name = /<name\b[^>]*\bval="([^"]*)"/.exec(font)?.[1];
  const size = Number(/<sz\b[^>]*\bval="([^"]*)"/.exec(font)?.[1]);
  return { name: name || 'Calibri', size: size > 0 ? size : 11 };
}
