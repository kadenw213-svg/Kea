// Test workbooks written the way Google Sheets and Excel write them (sheetFidelity.test.mjs, and the screenshot
// harness). They are built as raw XML, not with ExcelJS, because what matters is how those two apps store formatting:
//   - Google's export: Arial 10 as the default font, text colour as a theme colour, fills on cells that hold nothing,
//     borders on empty cells, its own default column width (12.63) and row height (15.75pt), conditional formats as dxfs.
//   - Excel: Calibri 11, fills and fonts as theme colours with a tint, indexed and automatic border colours, whole
//     columns and rows with a style, built-in number formats by id.
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const JSZip = require('jszip');

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const NS = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
const colName = (n) => {
  let s = '';
  for (n += 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
};

/** The Office theme's colours, as both apps write them (Google's export carries the same scheme). */
const THEME = `${HEAD}<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="Office Theme"><a:themeElements><a:clrScheme name="Office"><a:dk1><a:sysClr val="windowText" lastClr="000000"/></a:dk1><a:lt1><a:sysClr val="window" lastClr="FFFFFF"/></a:lt1><a:dk2><a:srgbClr val="44546A"/></a:dk2><a:lt2><a:srgbClr val="E7E6E6"/></a:lt2><a:accent1><a:srgbClr val="4472C4"/></a:accent1><a:accent2><a:srgbClr val="ED7D31"/></a:accent2><a:accent3><a:srgbClr val="A5A5A5"/></a:accent3><a:accent4><a:srgbClr val="FFC000"/></a:accent4><a:accent5><a:srgbClr val="5B9BD5"/></a:accent5><a:accent6><a:srgbClr val="70AD47"/></a:accent6><a:hlink><a:srgbClr val="0563C1"/></a:hlink><a:folHlink><a:srgbClr val="954F72"/></a:folHlink></a:clrScheme><a:fontScheme name="Office"><a:majorFont><a:latin typeface="Calibri Light"/><a:ea typeface=""/><a:cs typeface=""/></a:majorFont><a:minorFont><a:latin typeface="Calibri"/><a:ea typeface=""/><a:cs typeface=""/></a:minorFont></a:fontScheme><a:fmtScheme name="Office"><a:fillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:fillStyleLst><a:lnStyleLst><a:ln w="6350"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln w="12700"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln w="19050"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln></a:lnStyleLst><a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle></a:effectStyleLst><a:bgFillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:bgFillStyleLst></a:fmtScheme></a:themeElements></a:theme>`;

/**
 * A workbook from its parts. `sheets`: [{ name, view, format, cols, rows: [{ r, attrs, cells: [[col, style, value]] }],
 * merges, after }] where a value is a number, a string, { f, v } for a formula, { rich } for text in several fonts (the
 * runs' XML), or undefined for a cell that only has a style. `styles` is the whole styles.xml body; `names` the
 * workbook's named ranges (XML); `files` other parts to put in the file as they are ({ path: text }).
 */
async function build({ styles, sheets, names = '', files = {} }) {
  const zip = new JSZip();
  const strings = [];
  const str = (s) => {
    let i = strings.indexOf(s);
    if (i < 0) i = strings.push(s) - 1;
    return i;
  };
  const cellXml = (r, [c, s, v]) => {
    const ref = `${colName(c)}${r}`;
    const st = s === undefined ? '' : ` s="${s}"`;
    if (v === undefined) return `<c r="${ref}"${st}/>`;
    if (typeof v === 'number') return `<c r="${ref}"${st}><v>${v}</v></c>`;
    if (typeof v === 'object' && v.rich) return `<c r="${ref}"${st} t="s"><v>${str(v)}</v></c>`;
    if (typeof v === 'object') return `<c r="${ref}"${st}><f${v.shared || ''}>${esc(v.f)}</f><v>${v.v}</v></c>`;
    return `<c r="${ref}"${st} t="s"><v>${str(v)}</v></c>`;
  };
  sheets.forEach((s, i) => {
    const rows = s.rows.map((row) => `<row r="${row.r}"${row.attrs ? ' ' + row.attrs : ''}>${row.cells.map((c) => cellXml(row.r, c)).join('')}</row>`).join('');
    const merges = s.merges?.length ? `<mergeCells count="${s.merges.length}">${s.merges.map((m) => `<mergeCell ref="${m}"/>`).join('')}</mergeCells>` : '';
    zip.file(`xl/worksheets/sheet${i + 1}.xml`, `${HEAD}<worksheet ${NS}>${s.pr || ''}<sheetViews>${s.view}</sheetViews>${s.format}${s.cols ? `<cols>${s.cols}</cols>` : ''}<sheetData>${rows}</sheetData>${merges}${s.after || ''}</worksheet>`);
  });
  zip.file('[Content_Types].xml', `${HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="bin" ContentType="application/octet-stream"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/><Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/><Override PartName="/xl/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/></Types>`);
  zip.file('_rels/.rels', `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`);
  zip.file('xl/workbook.xml', `${HEAD}<workbook ${NS}><workbookPr/><sheets>${sheets.map((s, i) => `<sheet state="visible" name="${esc(s.name)}" sheetId="${i + 1}" r:id="rId${i + 4}"/>`).join('')}</sheets>${names ? `<definedNames>${names}</definedNames>` : '<definedNames/>'}<calcPr/></workbook>`);
  zip.file('xl/_rels/workbook.xml.rels', `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/theme" Target="theme/theme1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/><Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml"/>${sheets.map((_, i) => `<Relationship Id="rId${i + 4}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}</Relationships>`);
  zip.file('xl/theme/theme1.xml', THEME);
  zip.file('xl/styles.xml', `${HEAD}<styleSheet ${NS}>${styles}</styleSheet>`);
  zip.file('xl/sharedStrings.xml', `${HEAD}<sst ${NS} count="${strings.length}" uniqueCount="${strings.length}">${strings.map((s) => (typeof s === 'object' ? `<si>${s.rich}</si>` : `<si><t>${esc(s)}</t></si>`)).join('')}</sst>`);
  for (const [path, text] of Object.entries(files)) zip.file(path, text);
  return new Uint8Array(await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' }));
}

// ---------- Google Sheets ----------
// Styles (cellXfs index → what it is); the colours are Google's own palette.
//  0 default                       1 title: bold 14 white on #1155CC, centred
//  2 header: bold on #CFE2F3, medium black line below, centred, wrapped
//  3 text                          4 currency               5 percent              6 date
//  7 red italic note               8 input box: #FFF2CC, thin grey lines all round (the cells are empty)
//  9..14 the same six on the grey band (#F3F3F3)
// 15 total label: bold, double line above    16 total: bold currency, double line above
// 17 Georgia 12 underlined         18 struck out, right aligned    19 white on black, middle
const G_FONT = (inner) => `<font>${inner}<name val="Arial"/><scheme val="minor"/></font>`;
const G_ALIGN = (h, wrap = 0, v = 'bottom') => `<alignment${h ? ` horizontal="${h}"` : ''} readingOrder="0" shrinkToFit="0" vertical="${v}" wrapText="${wrap}"/>`;
const G_XF = (font, fill, border, numFmt, align) => `<xf borderId="${border}" fillId="${fill}" fontId="${font}" numFmtId="${numFmt}" xfId="0" applyAlignment="1" applyBorder="1" applyFill="1" applyFont="1" applyNumberFormat="1">${align}</xf>`;
const side = (name, style, rgb) => (style ? `<${name} style="${style}"><color rgb="${rgb}"/></${name}>` : `<${name}/>`);
const G_STYLES = [
  '<numFmts count="3"><numFmt numFmtId="164" formatCode="&quot;$&quot;#,##0.00"/><numFmt numFmtId="165" formatCode="0.0%"/><numFmt numFmtId="166" formatCode="m/d/yyyy"/></numFmts>',
  '<fonts count="8">',
  G_FONT('<sz val="10.0"/><color rgb="FF000000"/>'), // 0
  G_FONT('<b/><sz val="14.0"/><color rgb="FFFFFFFF"/>'), // 1
  G_FONT('<b/><color theme="1"/>'), // 2
  G_FONT('<color theme="1"/>'), // 3
  G_FONT('<i/><color rgb="FFCC0000"/>'), // 4
  '<font><u/><sz val="12.0"/><color theme="1"/><name val="Georgia"/></font>', // 5
  G_FONT('<strike/><color rgb="FF666666"/>'), // 6
  G_FONT('<color rgb="FFFFFFFF"/>'), // 7
  '</fonts>',
  '<fills count="7"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="lightGray"/></fill>',
  ...['FF1155CC', 'FFCFE2F3', 'FFFFF2CC', 'FFF3F3F3', 'FF000000'].map((c) => `<fill><patternFill patternType="solid"><fgColor rgb="${c}"/><bgColor rgb="${c}"/></patternFill></fill>`),
  '</fills>',
  '<borders count="4"><border/>',
  `<border>${side('left')}${side('right')}${side('top')}${side('bottom', 'medium', 'FF000000')}</border>`,
  `<border>${side('left', 'thin', 'FF999999')}${side('right', 'thin', 'FF999999')}${side('top', 'thin', 'FF999999')}${side('bottom', 'thin', 'FF999999')}</border>`,
  `<border>${side('left')}${side('right')}${side('top', 'double', 'FF000000')}${side('bottom')}</border>`,
  '</borders>',
  '<cellStyleXfs count="1"><xf borderId="0" fillId="0" fontId="0" numFmtId="0" applyAlignment="1" applyFont="1"/></cellStyleXfs>',
  '<cellXfs count="20">',
  `<xf borderId="0" fillId="0" fontId="0" numFmtId="0" xfId="0" applyAlignment="1" applyFont="1">${G_ALIGN('')}</xf>`,
  G_XF(1, 2, 0, 0, G_ALIGN('center', 0, 'center')),
  G_XF(2, 3, 1, 0, G_ALIGN('center', 1)),
  ...[0, 5].flatMap((fill) => [G_XF(3, fill, 0, 0, G_ALIGN('')), G_XF(3, fill, 0, 164, G_ALIGN('')), G_XF(3, fill, 0, 165, G_ALIGN('')), G_XF(3, fill, 0, 166, G_ALIGN('')), G_XF(4, fill, 0, 0, G_ALIGN('')), G_XF(3, 4, 2, 0, G_ALIGN(''))]),
  G_XF(2, 0, 3, 0, G_ALIGN('')),
  G_XF(2, 0, 3, 164, G_ALIGN('')),
  G_XF(5, 0, 0, 0, G_ALIGN('')),
  G_XF(6, 0, 0, 0, G_ALIGN('right')),
  G_XF(7, 6, 0, 0, G_ALIGN('center', 0, 'center')),
  '</cellXfs>',
  '<cellStyles count="1"><cellStyle xfId="0" name="Normal" builtinId="0"/></cellStyles>',
  '<dxfs count="1"><dxf><font/><fill><patternFill patternType="solid"><fgColor rgb="FFB7E1CD"/><bgColor rgb="FFB7E1CD"/></patternFill></fill><border/></dxf></dxfs>'
].join('');

/** What a Google Sheet looks like after Google exports it as .xlsx (Kea opens exactly this: google.cjs exportForEditing). */
export function googleWorkbook() {
  const data = [
    ['Rent', 1450, 0.431, 46023, 'Due on the 1st'],
    ['Groceries', 612.4, 0.182, 46027, ''],
    ['Car payment', 389, 0.116, 46036, 'Ends in March'],
    ['Electric and gas', 141.87, 0.042, 46041, ''],
    ['Phone', 65, 0.019, 46044, ''],
    ['Savings', 705, 0.21, 46050, 'Move on payday']
  ];
  const rows = [
    // (The title is merged over A1:F1: Google writes the style on every cell of the merge.)
    { r: 1, attrs: 'ht="30.0" customHeight="1"', cells: [[0, 1, 'Household budget'], [1, 1], [2, 1], [3, 1], [4, 1], [5, 1]] },
    { r: 2, cells: ['Category', 'Amount', 'Share', 'Paid on', 'Note', 'Checked by'].map((t, c) => [c, 2, t]) },
    ...data.map((d, i) => {
      const band = i % 2 ? 6 : 0;
      return { r: i + 3, cells: [[0, 3 + band, d[0]], [1, 4 + band, d[1]], [2, 5 + band, d[2]], [3, 6 + band, d[3]], d[4] ? [4, 7 + band, d[4]] : [4, 7 + band], [5, 8 + band]] };
    }),
    { r: 9, cells: [[0, 15, 'Total'], [1, 16, { f: 'SUM(B3:B8)', v: 3363.27 }], [2, 15], [3, 15], [4, 15], [5, 15]] },
    { r: 11, cells: [[0, 17, 'Georgia, underlined'], [1, 18, 'struck out'], [2, 19, 'on black']] }
  ];
  return build({
    styles: G_STYLES,
    sheets: [
      {
        name: 'Budget',
        pr: '<sheetPr><outlinePr summaryBelow="0" summaryRight="0"/></sheetPr>',
        view: '<sheetView workbookViewId="0"><pane ySplit="2.0" topLeftCell="A3" activePane="bottomLeft" state="frozen"/><selection activeCell="B4" sqref="B4" pane="bottomLeft"/></sheetView>',
        format: '<sheetFormatPr customHeight="1" defaultColWidth="12.63" defaultRowHeight="15.75"/>',
        cols: '<col customWidth="1" min="1" max="1" width="20.38"/><col customWidth="1" min="5" max="5" width="24.0"/>',
        rows,
        merges: ['A1:F1'],
        after: '<conditionalFormatting sqref="B3:B8"><cfRule type="cellIs" dxfId="0" priority="1" operator="greaterThan"><formula>600</formula></cfRule></conditionalFormatting>'
      },
      {
        name: 'No gridlines',
        view: '<sheetView showGridLines="0" workbookViewId="0"/>',
        format: '<sheetFormatPr customHeight="1" defaultColWidth="12.63" defaultRowHeight="15.75"/>',
        rows: [{ r: 2, cells: [[1, 14, undefined], [2, 14, undefined]] }, { r: 3, cells: [[1, 3, 'Only the two boxes above have lines']] }]
      }
    ]
  });
}

// ---------- Excel ----------
// Styles (cellXfs index → what it is):
//  0 default (Calibri 11, theme text)   1 header: bold white (theme 0) on accent 1 (theme 4), centred
//  2 pale band: accent 1 lighter 80% (theme 4, tint 0.8)     3 accounting (built-in 44) on the band
//  4 date (built-in 14)            5 percent (built-in 10)       6 accounting (built-in 44)
//  7 boxed: thin lines in the automatic colour (indexed 64)      8 a column's style: accent 6 lighter 60% fill
//  9 good: dark green text (theme 9, tint -0.5) on accent 6 lighter 80%
// 10 a row's style: bold, thick accent 2 line below
// 11 turned 45 degrees, indented, shrunk to fit (nothing Kea shows; a save must keep it)
// The file also holds what Kea doesn't read at all: a named range, a whole-number rule, page setup, text in two fonts in
// one cell, a shared formula, and a part some other app added.
const X_FILL = (color) => `<fill><patternFill patternType="solid"><fgColor ${color}/><bgColor indexed="64"/></patternFill></fill>`;
const X_SIDE = (name, style, color) => (style ? `<${name} style="${style}"><color ${color}/></${name}>` : `<${name}/>`);
const X_STYLES = [
  '<fonts count="4">',
  '<font><sz val="11"/><color theme="1"/><name val="Calibri"/><family val="2"/><scheme val="minor"/></font>',
  '<font><b/><sz val="11"/><color theme="0"/><name val="Calibri"/><family val="2"/><scheme val="minor"/></font>',
  '<font><sz val="11"/><color theme="9" tint="-0.499984740745262"/><name val="Calibri"/><family val="2"/><scheme val="minor"/></font>',
  '<font><b/><sz val="11"/><color theme="1"/><name val="Calibri"/><family val="2"/><scheme val="minor"/></font>',
  '</fonts>',
  '<fills count="6"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>',
  X_FILL('theme="4"'),
  X_FILL('theme="4" tint="0.79998168889431442"'),
  X_FILL('theme="9" tint="0.59999389629810485"'),
  X_FILL('theme="9" tint="0.79998168889431442"'),
  '</fills>',
  '<borders count="3"><border><left/><right/><top/><bottom/><diagonal/></border>',
  `<border>${X_SIDE('left', 'thin', 'indexed="64"')}${X_SIDE('right', 'thin', 'indexed="64"')}${X_SIDE('top', 'thin', 'indexed="64"')}${X_SIDE('bottom', 'thin', 'auto="1"')}<diagonal/></border>`,
  `<border>${X_SIDE('left')}${X_SIDE('right')}${X_SIDE('top')}${X_SIDE('bottom', 'thick', 'theme="5"')}<diagonal/></border>`,
  '</borders>',
  '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>',
  '<cellXfs count="12">',
  '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>',
  '<xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment horizontal="center"/></xf>',
  '<xf numFmtId="0" fontId="0" fillId="3" borderId="0" xfId="0" applyFill="1"/>',
  '<xf numFmtId="44" fontId="0" fillId="3" borderId="0" xfId="0" applyNumberFormat="1" applyFill="1"/>',
  '<xf numFmtId="14" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>',
  '<xf numFmtId="10" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>',
  '<xf numFmtId="44" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>',
  '<xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1"/>',
  '<xf numFmtId="0" fontId="0" fillId="4" borderId="0" xfId="0" applyFill="1"/>',
  '<xf numFmtId="0" fontId="2" fillId="5" borderId="0" xfId="0" applyFont="1" applyFill="1"/>',
  '<xf numFmtId="0" fontId="3" fillId="0" borderId="2" xfId="0" applyFont="1" applyBorder="1"/>',
  '<xf numFmtId="0" fontId="0" fillId="3" borderId="0" xfId="0" applyFill="1" applyAlignment="1" applyProtection="1"><alignment horizontal="left" textRotation="45" indent="2" shrinkToFit="1"/><protection locked="0"/></xf>',
  '</cellXfs>',
  '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>',
  '<dxfs count="0"/>'
].join('');

/** A workbook as Excel saves it: theme colours with tints, a styled column and row, built-in number formats. */
export function excelWorkbook() {
  const data = [
    ['Avery', 46023, 38.5, 0.92],
    ['Blake', 46024, 40, 1],
    ['Casey', 46025, 22.25, 0.675],
    ['Devon', 46026, 31, 0.8]
  ];
  const rows = [
    { r: 1, attrs: 'spans="1:6"', cells: ['Name', 'Start', 'Pay', 'On time', 'Status', 'Sign-off'].map((t, c) => [c, 1, t]) },
    ...data.map((d, i) => {
      const band = i % 2 === 1;
      // (Column F has a style of its own: Excel writes no cell for it unless the cell holds something.)
      return { r: i + 2, attrs: 'spans="1:6"', cells: [[0, band ? 2 : 0, d[0]], [1, 4, d[1]], [2, band ? 3 : 6, d[2]], [3, 5, d[3]], i === 1 ? [4, 9, 'Good'] : [4, 7]] };
    }),
    // (A whole row with a style: only A7 holds a value, the line runs under the other cells too.)
    { r: 7, attrs: 'spans="1:6" s="10" customFormat="1"', cells: [[0, 10, 'Signed off by the manager']] },
    { r: 9, attrs: 'spans="1:6"', cells: [[0, 11, 'Turned'], [1, 0, { rich: '<r><rPr><b/><sz val="11"/><color rgb="FFFF0000"/><rFont val="Calibri"/></rPr><t>Two </t></r><r><rPr><i/><sz val="11"/><color theme="1"/><rFont val="Calibri"/></rPr><t>fonts</t></r>' }]] },
    // (A shared formula: written once on C10, the cells beside it only point at it.)
    { r: 10, attrs: 'spans="1:6"', cells: [[0, 0, 'Doubled'], [2, 6, { f: 'C2*2', v: 77, shared: ' t="shared" ref="C10:E10" si="0"' }], [3, 0, { f: '', v: 1.84, shared: ' t="shared" si="0"' }], [4, 0, { f: '', v: 0, shared: ' t="shared" si="0"' }]] }
  ];
  return build({
    styles: X_STYLES,
    names: '<definedName name="PayRange">Staff!$C$2:$C$5</definedName>',
    files: { 'customXml/item1.xml': '<?xml version="1.0"?><notes app="another app">kept as it is</notes>', 'xl/printerSettings/printerSettings1.bin': 'PRINTER\u0000SETTINGS' },
    sheets: [
      {
        name: 'Staff',
        view: '<sheetView tabSelected="1" workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft" activeCell="A2" sqref="A2"/></sheetView>',
        format: '<sheetFormatPr defaultRowHeight="15"/>',
        cols: '<col min="1" max="1" width="18.7109375" customWidth="1"/><col min="3" max="3" width="12.5703125" customWidth="1"/><col min="6" max="6" width="14" style="8" customWidth="1"/>',
        rows,
        after: '<dataValidations count="1"><dataValidation type="whole" operator="between" allowBlank="1" showErrorMessage="1" errorTitle="Hours" error="0 to 60" sqref="C2:C5"><formula1>0</formula1><formula2>60</formula2></dataValidation></dataValidations><pageMargins left="0.25" right="0.25" top="0.75" bottom="0.75" header="0.3" footer="0.3"/><pageSetup orientation="landscape" fitToHeight="0"/><headerFooter><oddFooter>&amp;CPage &amp;P</oddFooter></headerFooter>'
      }
    ]
  });
}
