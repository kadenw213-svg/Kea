// Kea's other windows as tools (the school library, a class-site page the person has open): read the page, click,
// fill in a box. The work is core/logins/windowAgent.cjs; a click that sends, pays, deletes or submits asks the gate.
'use strict';
const { pageContent } = require('./outside.cjs');
const agent = () => require('../../logins/windowAgent.cjs');

module.exports = {
  owner: 'window',
  // (For a chat, and for an app outside Kea; not a pipeline step's hidden chat, a session's connections or a project.)
  defaults: { tags: ['window', 'class site', 'library'], when: (scope) => !!scope.outside || (!scope.only && !scope.refs && !scope.project && !scope.file) },
  records: [
    {
      id: 'window_read',
      title: 'Read the open window',
      effect: 'read',
      description: 'Read the page in the Kea window the person has open beside this one (the school library or a class-site page): its text and its buttons, links and boxes. Use it when they ask about “this page”, a search result or what is on screen there. It only reads; it never changes anything.',
      input_schema: { type: 'object', properties: {} },
      async run() {
        const r = await agent().read();
        if (r.error) return r.error;
        const controls = (r.controls || []).map((c) => `[${c.kind}] ${c.name}`).join('\n');
        return `Window: ${r.label}\n${pageContent(r.url || r.label || 'window', `${r.title}\n\n${r.text}\n\nButtons, links and boxes on the page:\n${controls}`)}`;
      }
    },
    {
      id: 'window_click',
      title: 'Click in the open window',
      effect: 'write-external',
      description: 'Click a button or link in that window, named as it reads on the page (use window_read first to see the names). A click that hands in, sends, deletes or submits asks the person first; if they say no, stop. Kea never pays.',
      input_schema: { type: 'object', properties: { text: { type: 'string', description: 'The button or link’s visible name' } }, required: ['text'] },
      async run({ text }, ctx) {
        const r = await agent().click(String(text || ''), (a) => ctx.approve({ effect: 'public', ...a }));
        return r.error || `Clicked “${r.clicked}”. Read the page again to see what changed.`;
      }
    },
    {
      id: 'window_type',
      title: 'Type in the open window',
      effect: 'write-external',
      description: 'Fill in a text box in that window (a search box, for example), named by its label or placeholder. It never presses Enter or submits; click the page’s own button for that. Password and file boxes are never filled in.',
      input_schema: { type: 'object', properties: { label: { type: 'string', description: 'The box’s label or placeholder' }, text: { type: 'string' } }, required: ['label', 'text'] },
      async run({ label, text }) {
        const r = await agent().type(String(label || ''), String(text ?? ''));
        return r.error || `Filled in “${r.filledIn}”. Click the page’s search or submit button when ready.`;
      }
    }
  ]
};
