// Word documents written the way Word and Google Docs write them, for the document fidelity tests (docFidelity.test.mjs)
// and for looking at by eye (scripts/doc-fixtures.cjs writes them to a folder). Each holds formatting Kea shows, formatting
// Kea doesn't model, and parts Kea never reads: a save must keep all three.
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const JSZip = require('jszip');

const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const NS_W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const CT = 'application/vnd.openxmlformats-officedocument.wordprocessingml';

/** A 2×2 red PNG. */
export const PNG = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAEklEQVR4nGP4z8DAAMIM/4EYAB/uA/0lDWJXAAAAAElFTkSuQmCC'), (c) => c.charCodeAt(0));

async function pack(files) {
  const zip = new JSZip();
  for (const [path, data] of Object.entries(files)) zip.file(path, data);
  return new Uint8Array(await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' }));
}
const t = (s) => `<w:t xml:space="preserve">${s}</w:t>`;
const r = (text, rPr = '') => `<w:r>${rPr ? `<w:rPr>${rPr}</w:rPr>` : ''}${t(text)}</w:r>`;

// ---------- A report as Word writes it ----------
// Title and custom styles, small caps, double underline, character spacing, a tab stop with a leader, a list that counts
// IV, V… with lettered sub-items, a table with coloured borders, shading, a merged cell and a centred cell, a footnote, a
// tracked insertion and deletion, a comment, a paragraph border, a DATE field, a two-column section, a landscape section
// with its own header and footer, and a part another app added.
const WORD_BODY = [
  `<w:p><w:pPr><w:pStyle w:val="Title"/></w:pPr>${r('Quarterly pool report')}</w:p>`,
  `<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:bookmarkStart w:id="1" w:name="attendance"/>${r('Attendance')}<w:bookmarkEnd w:id="1"/></w:p>`,
  `<w:p><w:pPr><w:spacing w:before="120" w:after="240" w:line="360" w:lineRule="auto"/><w:ind w:left="720" w:firstLine="360"/><w:jc w:val="both"/></w:pPr>${r('Justified, indented, 1.5 spacing. ')}${r('Small caps', '<w:smallCaps/>')}${r(' and ')}${r('Georgia 14 green', '<w:rFonts w:ascii="Georgia" w:hAnsi="Georgia"/><w:color w:val="38761D"/><w:sz w:val="28"/>')}${r(' and ')}${r('highlighted', '<w:highlight w:val="yellow"/>')}${r(' and ')}${r('double underline', '<w:u w:val="double"/>')}${r(' and ')}${r('character spacing', '<w:spacing w:val="40"/>')}</w:p>`,
  `<w:p><w:pPr><w:pStyle w:val="Callout"/></w:pPr>${r('A paragraph in a custom style: shaded, boxed, navy.')}</w:p>`,
  `<w:p><w:pPr><w:tabs><w:tab w:val="right" w:leader="dot" w:pos="9000"/></w:tabs></w:pPr>${r('Lessons')}<w:r><w:tab/></w:r>${r('412')}</w:p>`,
  `<w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr></w:pPr>${r('Roman numbered item')}</w:p>`,
  `<w:p><w:pPr><w:numPr><w:ilvl w:val="1"/><w:numId w:val="1"/></w:numPr></w:pPr>${r('Lettered sub-item')}</w:p>`,
  '<w:tbl><w:tblPr><w:tblStyle w:val="TableGrid"/><w:tblW w:w="9000" w:type="dxa"/><w:tblBorders><w:top w:val="single" w:sz="12" w:space="0" w:color="1155CC"/><w:bottom w:val="single" w:sz="12" w:space="0" w:color="1155CC"/><w:insideH w:val="dotted" w:sz="4" w:space="0" w:color="999999"/></w:tblBorders></w:tblPr><w:tblGrid><w:gridCol w:w="5000"/><w:gridCol w:w="2000"/><w:gridCol w:w="2000"/></w:tblGrid>' +
    `<w:tr><w:trPr><w:tblHeader/></w:trPr><w:tc><w:tcPr><w:tcW w:w="5000" w:type="dxa"/><w:shd w:val="clear" w:color="auto" w:fill="CFE2F3"/></w:tcPr><w:p>${r('Program')}</w:p></w:tc><w:tc><w:tcPr><w:tcW w:w="4000" w:type="dxa"/><w:gridSpan w:val="2"/><w:shd w:val="clear" w:color="auto" w:fill="CFE2F3"/></w:tcPr><w:p>${r('Merged heading')}</w:p></w:tc></w:tr>` +
    `<w:tr><w:tc><w:tcPr><w:tcW w:w="5000" w:type="dxa"/></w:tcPr><w:p>${r('Swim lessons')}</w:p></w:tc><w:tc><w:tcPr><w:tcW w:w="2000" w:type="dxa"/><w:vAlign w:val="center"/><w:shd w:val="clear" w:color="auto" w:fill="FFF2CC"/></w:tcPr><w:p><w:pPr><w:jc w:val="right"/></w:pPr>${r('412', '<w:b/><w:color w:val="7F6000"/>')}</w:p></w:tc><w:tc><w:tcPr><w:tcW w:w="2000" w:type="dxa"/></w:tcPr><w:p>${r('+8%')}</w:p></w:tc></w:tr></w:tbl>`,
  `<w:p>${r('A sentence with a footnote')}<w:r><w:rPr><w:vertAlign w:val="superscript"/></w:rPr><w:footnoteReference w:id="2"/></w:r>${r(' and a ')}<w:ins w:id="5" w:author="Reviewer" w:date="2026-12-01T10:00:00Z">${r('tracked insertion')}</w:ins><w:del w:id="6" w:author="Reviewer" w:date="2026-12-01T10:00:00Z"><w:r><w:delText>tracked deletion</w:delText></w:r></w:del>${r('.')}</w:p>`,
  `<w:p><w:commentRangeStart w:id="0"/>${r('Commented text')}<w:commentRangeEnd w:id="0"/><w:r><w:commentReference w:id="0"/></w:r></w:p>`,
  `<w:p><w:pPr><w:pBdr><w:bottom w:val="single" w:sz="6" w:space="1" w:color="auto"/></w:pBdr><w:keepNext/></w:pPr>${r('Paragraph with a rule below, kept with next.')}</w:p>`,
  String.raw`<w:p><w:r><w:t xml:space="preserve">Printed </w:t></w:r><w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve"> DATE \@ "MMMM d, yyyy" </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:t xml:space="preserve">December 22, 2026</w:t></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r></w:p>`,
  `<w:p><w:pPr><w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="708" w:footer="708" w:gutter="0"/><w:cols w:num="2" w:space="708"/></w:sectPr></w:pPr>${r('End of the two-column section.')}</w:p>`,
  `<w:p><w:pPr><w:pStyle w:val="Heading2"/></w:pPr>${r('Landscape section')}</w:p>`,
  `<w:p>${r('Text on a landscape page.')}</w:p>`,
  '<w:sectPr><w:headerReference w:type="default" r:id="rId8"/><w:footerReference w:type="default" r:id="rId9"/><w:pgSz w:w="15840" w:h="12240" w:orient="landscape"/><w:pgMar w:top="720" w:right="1080" w:bottom="720" w:left="1080" w:header="360" w:footer="360" w:gutter="0"/><w:pgNumType w:start="5"/></w:sectPr>'
];

const WORD_STYLES =
  `${XML}<w:styles ${NS_W}><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:cs="Arial"/><w:sz w:val="22"/><w:lang w:val="en"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:line="276" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>` +
  '<w:style w:type="paragraph" w:styleId="Normal" w:default="1"><w:name w:val="Normal"/><w:qFormat/></w:style>' +
  '<w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:basedOn w:val="Normal"/><w:qFormat/><w:pPr><w:spacing w:after="60"/><w:jc w:val="center"/></w:pPr><w:rPr><w:caps/><w:color w:val="134F5C"/><w:sz w:val="52"/></w:rPr></w:style>' +
  '<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:spacing w:before="400" w:after="120"/><w:outlineLvl w:val="0"/></w:pPr><w:rPr><w:rFonts w:ascii="Georgia" w:hAnsi="Georgia"/><w:color w:val="1155CC"/><w:sz w:val="40"/></w:rPr></w:style>' +
  '<w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/><w:basedOn w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:spacing w:before="360" w:after="120"/><w:outlineLvl w:val="1"/></w:pPr><w:rPr><w:b/><w:color w:val="CC0000"/><w:sz w:val="32"/></w:rPr></w:style>' +
  '<w:style w:type="paragraph" w:styleId="Callout"><w:name w:val="Callout"/><w:basedOn w:val="Normal"/><w:qFormat/><w:pPr><w:pBdr><w:left w:val="single" w:sz="24" w:space="8" w:color="1F3864"/></w:pBdr><w:shd w:val="clear" w:color="auto" w:fill="E8F0FE"/><w:ind w:left="360" w:right="360"/></w:pPr><w:rPr><w:i/><w:color w:val="1F3864"/></w:rPr></w:style>' +
  '<w:style w:type="table" w:styleId="TableGrid"><w:name w:val="Table Grid"/><w:tblPr><w:tblBorders><w:top w:val="single" w:sz="4" w:space="0" w:color="auto"/><w:left w:val="single" w:sz="4" w:space="0" w:color="auto"/><w:bottom w:val="single" w:sz="4" w:space="0" w:color="auto"/><w:right w:val="single" w:sz="4" w:space="0" w:color="auto"/><w:insideH w:val="single" w:sz="4" w:space="0" w:color="auto"/><w:insideV w:val="single" w:sz="4" w:space="0" w:color="auto"/></w:tblBorders></w:tblPr></w:style></w:styles>';

/** The parts of the Word report: path → text. */
export function wordReportParts() {
  return {
    '[Content_Types].xml': `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="${CT}.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="${CT}.styles+xml"/><Override PartName="/word/numbering.xml" ContentType="${CT}.numbering+xml"/><Override PartName="/word/footnotes.xml" ContentType="${CT}.footnotes+xml"/><Override PartName="/word/comments.xml" ContentType="${CT}.comments+xml"/><Override PartName="/word/header1.xml" ContentType="${CT}.header+xml"/><Override PartName="/word/footer1.xml" ContentType="${CT}.footer+xml"/></Types>`,
    '_rels/.rels': `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="word/document.xml"/></Relationships>`,
    'word/document.xml': `${XML}<w:document ${NS_W}><w:body>${WORD_BODY.join('')}</w:body></w:document>`,
    'word/styles.xml': WORD_STYLES,
    'word/numbering.xml': `${XML}<w:numbering ${NS_W}><w:abstractNum w:abstractNumId="0"><w:lvl w:ilvl="0"><w:start w:val="4"/><w:numFmt w:val="upperRoman"/><w:lvlText w:val="%1)"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="720" w:hanging="360"/></w:pPr></w:lvl><w:lvl w:ilvl="1"><w:start w:val="1"/><w:numFmt w:val="lowerLetter"/><w:lvlText w:val="(%2)"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="1440" w:hanging="360"/></w:pPr></w:lvl></w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num></w:numbering>`,
    'word/footnotes.xml': `${XML}<w:footnotes ${NS_W}><w:footnote w:type="separator" w:id="0"><w:p><w:r><w:separator/></w:r></w:p></w:footnote><w:footnote w:type="continuationSeparator" w:id="1"><w:p><w:r><w:continuationSeparator/></w:r></w:p></w:footnote><w:footnote w:id="2"><w:p><w:r><w:rPr><w:vertAlign w:val="superscript"/></w:rPr><w:footnoteRef/></w:r><w:r><w:t xml:space="preserve"> Counted at the front desk.</w:t></w:r></w:p></w:footnote></w:footnotes>`,
    'word/comments.xml': `${XML}<w:comments ${NS_W}><w:comment w:id="0" w:author="Reviewer" w:date="2026-12-01T10:00:00Z" w:initials="R"><w:p><w:r><w:t xml:space="preserve">Is this number final?</w:t></w:r></w:p></w:comment></w:comments>`,
    'word/header1.xml': `${XML}<w:hdr ${NS_W}><w:p><w:pPr><w:jc w:val="right"/></w:pPr><w:r><w:rPr><w:color w:val="999999"/></w:rPr><w:t xml:space="preserve">Pool report — confidential</w:t></w:r></w:p></w:hdr>`,
    'word/footer1.xml': `${XML}<w:ftr ${NS_W}><w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:t xml:space="preserve">Page </w:t></w:r><w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText> PAGE </w:instrText></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r></w:p></w:ftr>`,
    'word/_rels/document.xml.rels': `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/styles" Target="styles.xml"/><Relationship Id="rId2" Type="${REL}/numbering" Target="numbering.xml"/><Relationship Id="rId3" Type="${REL}/footnotes" Target="footnotes.xml"/><Relationship Id="rId4" Type="${REL}/comments" Target="comments.xml"/><Relationship Id="rId8" Type="${REL}/header" Target="header1.xml"/><Relationship Id="rId9" Type="${REL}/footer" Target="footer1.xml"/></Relationships>`,
    // (A part some other app added: nothing in Kea reads it.)
    'customXml/item1.xml': '<?xml version="1.0"?><reviewState xmlns="urn:example:review">approved</reviewState>'
  };
}
export const wordReport = () => pack(wordReportParts());

// ---------- A document as Google Docs exports it (File › Download › Microsoft Word) ----------
// Google writes every run with its own properties (w:rtl, fonts for four scripts), paragraphs with ids, highlights as
// shading, links with their own colour and underline, borders on each table cell, and pictures as drawings.
const G_P = 'w:rsidR="00000000" w:rsidDel="00000000" w:rsidP="00000000" w:rsidRDefault="00000000" w:rsidRPr="00000000"';
const G_R = 'w:rsidDel="00000000" w:rsidR="00000000" w:rsidRPr="00000000"';
const gr = (text, rPr = '') => `<w:r ${G_R}><w:rPr>${rPr}<w:rtl w:val="0"/></w:rPr>${t(text)}</w:r>`;
let gid = 0;
const gp = (pPr, runs) => `<w:p ${G_P} w14:paraId="${String(++gid).padStart(8, '0')}"><w:pPr>${pPr}<w:rPr/></w:pPr>${runs}</w:p>`;
const gBorder = (c = '000000') => ['top', 'left', 'bottom', 'right'].map((s) => `<w:${s} w:color="${c}" w:space="0" w:sz="8" w:val="single"/>`).join('');
const gCell = (text, fill, rPr = '') =>
  `<w:tc><w:tcPr>${fill ? `<w:shd w:fill="${fill}" w:val="clear"/>` : '<w:shd w:fill="auto" w:val="clear"/>'}<w:tcBorders>${gBorder(fill ? '38761d' : '000000')}</w:tcBorders><w:tcMar><w:top w:w="100.0" w:type="dxa"/><w:left w:w="100.0" w:type="dxa"/><w:bottom w:w="100.0" w:type="dxa"/><w:right w:w="100.0" w:type="dxa"/></w:tcMar><w:vAlign w:val="top"/></w:tcPr>${gp('<w:keepNext w:val="0"/><w:keepLines w:val="0"/><w:widowControl w:val="0"/><w:spacing w:line="240" w:lineRule="auto"/><w:ind w:left="0" w:firstLine="0"/><w:jc w:val="left"/>', gr(text, rPr))}</w:tc>`;
const G_DRAWING =
  '<w:r ' + G_R + '><w:rPr/><w:drawing><wp:inline distB="114300" distT="114300" distL="114300" distR="114300"><wp:extent cx="1905000" cy="1905000"/><wp:effectExtent b="0" l="0" r="0" t="0"/><wp:docPr id="1" name="image1.png" descr="A red square"/><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="0" name="image1.png"/><pic:cNvPicPr preferRelativeResize="0"/></pic:nvPicPr><pic:blipFill><a:blip r:embed="rId7"/><a:srcRect b="0" l="0" r="0" t="0"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="1905000" cy="1905000"/></a:xfrm><a:prstGeom prst="rect"/><a:ln/></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>';

function googleBody() {
  gid = 0;
  return [
    gp('<w:pStyle w:val="Title"/>', `<w:bookmarkStart w:colFirst="0" w:colLast="0" w:name="_abc123" w:id="0"/><w:bookmarkEnd w:id="0"/>${gr('Summer swim season')}`),
    gp('<w:pStyle w:val="Subtitle"/>', gr('Plan for the board')),
    gp('<w:pStyle w:val="Heading1"/>', gr('Goals')),
    gp(
      '<w:spacing w:after="200" w:before="0" w:line="331.2" w:lineRule="auto"/>',
      gr('Open ') + gr('six days', '<w:b w:val="1"/>') + gr(' a week, keep ') + gr('every chair', '<w:i w:val="1"/><w:color w:val="cc0000"/>') + gr(' staffed and ') + gr('report weekly', '<w:shd w:fill="fff2cc" w:val="clear"/>') + gr(' to the ') + `<w:hyperlink r:id="rId6"><w:r ${G_R}><w:rPr><w:color w:val="1155cc"/><w:u w:val="single"/><w:rtl w:val="0"/></w:rPr>${t('city board')}</w:r></w:hyperlink>` + gr(' in ') + gr('Roboto Mono', '<w:rFonts w:ascii="Roboto Mono" w:cs="Roboto Mono" w:eastAsia="Roboto Mono" w:hAnsi="Roboto Mono"/><w:sz w:val="20"/><w:szCs w:val="20"/>') + gr('.')
    ),
    gp('<w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr><w:ind w:left="720" w:hanging="360"/>', gr('Hire four guards')),
    gp('<w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr><w:ind w:left="720" w:hanging="360"/>', gr('Order rescue tubes')),
    gp('<w:numPr><w:ilvl w:val="0"/><w:numId w:val="2"/></w:numPr><w:ind w:left="720" w:hanging="360"/>', gr('First, training')),
    gp('<w:numPr><w:ilvl w:val="0"/><w:numId w:val="2"/></w:numPr><w:ind w:left="720" w:hanging="360"/>', gr('Then, opening day')),
    `<w:tbl><w:tblPr><w:tblStyle w:val="Table1"/><w:tblW w:w="9360.0" w:type="dxa"/><w:jc w:val="left"/><w:tblBorders>${gBorder()}<w:insideH w:color="000000" w:space="0" w:sz="8" w:val="single"/><w:insideV w:color="000000" w:space="0" w:sz="8" w:val="single"/></w:tblBorders><w:tblLayout w:type="fixed"/><w:tblLook w:val="0600"/></w:tblPr><w:tblGrid><w:gridCol w:w="4680"/><w:gridCol w:w="4680"/></w:tblGrid>` +
      `<w:tr><w:trPr><w:cantSplit w:val="0"/><w:tblHeader w:val="0"/></w:trPr>${gCell('Week', 'd9ead3', '<w:b w:val="1"/>')}${gCell('Guards', 'd9ead3', '<w:b w:val="1"/>')}</w:tr>` +
      `<w:tr><w:trPr><w:cantSplit w:val="0"/><w:tblHeader w:val="0"/></w:trPr>${gCell('June 1', '')}${gCell('4', '')}</w:tr></w:tbl>`,
    gp('', G_DRAWING),
    gp('', `<w:r ${G_R}><w:br w:type="page"/></w:r>`),
    gp('<w:pStyle w:val="Heading2"/>', gr('Budget')),
    gp('<w:jc w:val="center"/>', gr('Centred closing line', '<w:smallCaps w:val="1"/>')),
    `<w:sectPr><w:footerReference r:id="rId8" w:type="default"/><w:pgSz w:h="15840" w:w="12240" w:orient="portrait"/><w:pgMar w:bottom="1440" w:top="1440" w:left="1440" w:right="1440" w:header="720" w:footer="720"/><w:pgNumType w:start="1"/></w:sectPr>`
  ].join('');
}

const G_NS =
  'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:w14="http://schemas.microsoft.com/office/word/2010/wordml" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"';
const gStyle = (id, name, pPr, rPr, extra = '') => `<w:style w:type="paragraph" w:styleId="${id}"><w:name w:val="${name}"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/>${extra}<w:pPr><w:keepNext w:val="1"/><w:keepLines w:val="1"/><w:pageBreakBefore w:val="0"/>${pPr}</w:pPr><w:rPr>${rPr}</w:rPr></w:style>`;
const gLevels = (fmt, text) =>
  Array.from({ length: 3 }, (_, i) => `<w:lvl w:ilvl="${i}"><w:start w:val="1"/><w:numFmt w:val="${fmt === 'bullet' ? 'bullet' : ['decimal', 'lowerLetter', 'lowerRoman'][i]}"/><w:lvlText w:val="${fmt === 'bullet' ? ['●', '○', '■'][i] : `%${i + 1}.`}"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="${720 * (i + 1)}" w:hanging="360"/></w:pPr><w:rPr><w:u w:val="none"/></w:rPr></w:lvl>`).join('');

/** The parts of the Google Docs export: path → text or bytes. */
export function googleDocParts() {
  return {
    '[Content_Types].xml': `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default ContentType="application/xml" Extension="xml"/><Default ContentType="image/png" Extension="png"/><Default ContentType="application/vnd.openxmlformats-package.relationships+xml" Extension="rels"/><Override ContentType="${CT}.settings+xml" PartName="/word/settings.xml"/><Override ContentType="${CT}.styles+xml" PartName="/word/styles.xml"/><Override ContentType="${CT}.numbering+xml" PartName="/word/numbering.xml"/><Override ContentType="${CT}.footer+xml" PartName="/word/footer1.xml"/><Override ContentType="${CT}.document.main+xml" PartName="/word/document.xml"/></Types>`,
    '_rels/.rels': `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="word/document.xml"/></Relationships>`,
    'word/document.xml': `${XML}<w:document ${G_NS}><w:body>${googleBody()}</w:body></w:document>`,
    'word/settings.xml': `${XML}<w:settings ${NS_W}><w:displayBackgroundShape/><w:defaultTabStop w:val="720"/><w:compat><w:compatSetting w:val="15" w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word"/></w:compat></w:settings>`,
    'word/styles.xml':
      `${XML}<w:styles ${NS_W}><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Arial" w:cs="Arial" w:eastAsia="Arial" w:hAnsi="Arial"/><w:sz w:val="22"/><w:szCs w:val="22"/><w:lang w:val="en"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:line="276" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>` +
      '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="normal"/><w:pPr/></w:style>' +
      '<w:style w:type="table" w:default="1" w:styleId="TableNormal"><w:name w:val="Table Normal"/><w:pPr/><w:tblPr><w:tblCellMar><w:top w:w="0.0" w:type="dxa"/><w:left w:w="0.0" w:type="dxa"/><w:bottom w:w="0.0" w:type="dxa"/><w:right w:w="0.0" w:type="dxa"/></w:tblCellMar></w:tblPr></w:style>' +
      gStyle('Title', 'Title', '<w:spacing w:after="60" w:before="0" w:lineRule="auto"/>', '<w:sz w:val="52"/><w:szCs w:val="52"/>') +
      gStyle('Subtitle', 'Subtitle', '<w:spacing w:after="320" w:before="0" w:lineRule="auto"/>', '<w:rFonts w:ascii="Arial" w:cs="Arial" w:eastAsia="Arial" w:hAnsi="Arial"/><w:i w:val="0"/><w:color w:val="666666"/><w:sz w:val="30"/><w:szCs w:val="30"/>') +
      gStyle('Heading1', 'heading 1', '<w:spacing w:after="120" w:before="400" w:lineRule="auto"/>', '<w:sz w:val="40"/><w:szCs w:val="40"/>') +
      gStyle('Heading2', 'heading 2', '<w:spacing w:after="120" w:before="360" w:lineRule="auto"/>', '<w:b w:val="0"/><w:sz w:val="32"/><w:szCs w:val="32"/>') +
      '<w:style w:type="table" w:styleId="Table1"><w:basedOn w:val="TableNormal"/><w:tblPr><w:tblStyleRowBandSize w:val="1"/><w:tblStyleColBandSize w:val="1"/><w:tblCellMar><w:top w:w="100.0" w:type="dxa"/><w:left w:w="100.0" w:type="dxa"/><w:bottom w:w="100.0" w:type="dxa"/><w:right w:w="100.0" w:type="dxa"/></w:tblCellMar></w:tblPr></w:style></w:styles>',
    'word/numbering.xml': `${XML}<w:numbering ${NS_W}><w:abstractNum w:abstractNumId="1">${gLevels('bullet')}</w:abstractNum><w:abstractNum w:abstractNumId="2">${gLevels('number')}</w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="1"/></w:num><w:num w:numId="2"><w:abstractNumId w:val="2"/></w:num></w:numbering>`,
    'word/footer1.xml': `${XML}<w:ftr ${NS_W}><w:p ${G_P}><w:pPr><w:jc w:val="right"/><w:rPr/></w:pPr><w:r ${G_R}><w:fldChar w:fldCharType="begin"/><w:instrText xml:space="preserve">PAGE</w:instrText><w:fldChar w:fldCharType="separate"/><w:fldChar w:fldCharType="end"/></w:r><w:r ${G_R}><w:rPr><w:rtl w:val="0"/></w:rPr></w:r></w:p></w:ftr>`,
    'word/media/image1.png': PNG,
    'word/_rels/document.xml.rels': `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/theme" Target="theme/theme1.xml"/><Relationship Id="rId2" Type="${REL}/settings" Target="settings.xml"/><Relationship Id="rId4" Type="${REL}/numbering" Target="numbering.xml"/><Relationship Id="rId5" Type="${REL}/styles" Target="styles.xml"/><Relationship Id="rId6" Type="${REL}/hyperlink" Target="https://example.org/board" TargetMode="External"/><Relationship Id="rId7" Type="${REL}/image" Target="media/image1.png"/><Relationship Id="rId8" Type="${REL}/footer" Target="footer1.xml"/></Relationships>`,
    'word/theme/theme1.xml': `${XML}<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="Office Theme"><a:themeElements><a:clrScheme name="Office"><a:dk1><a:sysClr val="windowText" lastClr="000000"/></a:dk1><a:lt1><a:sysClr val="window" lastClr="FFFFFF"/></a:lt1></a:clrScheme></a:themeElements></a:theme>`
  };
}
export const googleDoc = () => pack(googleDocParts());

/** Every part of a .docx: path → text (pictures as base64). */
export async function partsOf(bytes) {
  const zip = await JSZip.loadAsync(bytes);
  const out = {};
  for (const name of Object.keys(zip.files).sort()) if (!zip.files[name].dir) out[name] = await zip.files[name].async(/\.(png|jpe?g|gif|bin)$/i.test(name) ? 'base64' : 'string');
  return out;
}
