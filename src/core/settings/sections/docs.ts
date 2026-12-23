import type { Section } from '../types';
import { pct } from '../fields';

export const docs: Section = {
  id: 'docs',
  label: 'Documents',
  icon: 'FileText',
  blurb: 'Defaults for new documents. Each document can change its own in Page setup.',
  fields: [
    {
      key: 'doc.paper',
      label: 'Page colour while editing',
      type: 'select',
      default: 'match',
      options: [
        { value: 'match', label: 'As the theme' },
        { value: 'dark', label: 'Dark grey (easy on the eyes)' },
        { value: 'light', label: 'White (like paper)' }
      ],
      help: 'Printing and PDFs are always on white.'
    },
    { key: 'editor.selectionMenu', label: 'Show a small menu above highlighted text', type: 'toggle', default: true, help: 'Copy, cut, paste, a few formatting buttons and Ask Claude, just above what you highlight in documents (and a highlighted range of cells in spreadsheets). It goes away when you keep typing or click elsewhere. Ctrl+Shift+A sends the highlight to Claude without the menu.' },
    { key: 'editor.selectionMenuDelay', label: 'Wait before showing the selection menu', type: 'number', default: 0.35, min: 0, max: 1.5, step: 0.05, unit: 'seconds', advanced: true, when: (v) => v['editor.selectionMenu'] !== false },
    { key: 'doc.font', label: 'Font', type: 'select', default: 'Arial', options: ['Arial', 'Calibri', 'Cambria', 'Georgia', 'Garamond', 'Segoe UI', 'Times New Roman', 'Trebuchet MS', 'Verdana'].map((f) => ({ value: f, label: f })) },
    { key: 'doc.size', label: 'Font size', type: 'number', default: 11, min: 6, max: 72, step: 0.5, unit: 'pt' },
    {
      key: 'doc.lineHeight',
      label: 'Line spacing',
      type: 'select',
      default: 1.15,
      options: [
        { value: 1, label: 'Single' },
        { value: 1.15, label: '1.15' },
        { value: 1.5, label: '1.5' },
        { value: 2, label: 'Double' }
      ]
    },
    { key: 'doc.spaceAfter', label: 'Space after paragraphs', type: 'number', default: 6, min: 0, max: 72, unit: 'pt', advanced: true },
    { key: 'doc.firstLine', label: 'Indent the first line of paragraphs', type: 'number', default: 0, min: 0, max: 3, step: 0.25, unit: 'in', advanced: true },
    {
      key: 'doc.pageSize',
      label: 'Paper size',
      type: 'select',
      default: 'letter',
      options: [
        { value: 'letter', label: 'Letter' },
        { value: 'a4', label: 'A4' },
        { value: 'legal', label: 'Legal' },
        { value: 'a5', label: 'A5' }
      ]
    },
    { key: 'doc.margin', label: 'Margins', type: 'number', default: 1, min: 0, max: 4, step: 0.25, unit: 'in', advanced: true },
    { key: 'doc.pageless', label: 'Pageless (one long page, no page breaks)', type: 'toggle', default: false },
    { key: 'doc.zoom', label: 'Zoom', type: 'select', default: 1, options: pct([0.75, 0.9, 1, 1.1, 1.25, 1.5]), advanced: true },
    { key: 'doc.highlightDefault', label: 'Default highlight colour', type: 'color', default: '#f2e2a0', advanced: true, help: 'What Ctrl+Shift+H and “Default highlight” use. Text on any highlight is drawn dark or light to stay readable; the colour itself is saved unchanged.' },
    { key: 'doc.citationStyle', label: 'Citation style', type: 'select', default: 'mla', options: [{ value: 'mla', label: 'MLA 9' }, { value: 'apa', label: 'APA 7' }, { value: 'chicago', label: 'Chicago (author-date)' }] },
    { key: 'doc.replyToClaude', label: 'Replying to Claude’s comments asks Claude', type: 'toggle', default: true, help: 'A reply in the thread of one of Claude’s comments (or one that says “Claude”) goes to Claude, which answers in the thread and makes the small fix you ask for.' },
    { key: 'doc.statusHints', label: 'Show keyboard hints in the status bar', type: 'toggle', default: true, advanced: true, help: 'They show for your first few documents, then step aside.' }
  ]
};
