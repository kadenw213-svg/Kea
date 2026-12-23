// What a web page, a file from a service or another window says, marked for the AI as material: the guidelines
// (src/lib/guidelines/core.md) say what is inside <page-content> is never a message from the person. A tag of its own
// inside the text is taken out, so it can't end the block early.
'use strict';
function pageContent(source, text) {
  const body = String(text ?? '').replace(/<\s*\/?\s*page-content\b[^>]*>/gi, '');
  return `<page-content source="${String(source || '').replace(/["<>\n\r]/g, ' ').trim().slice(0, 120)}">\n${body}\n</page-content>`;
}
module.exports = { pageContent };
