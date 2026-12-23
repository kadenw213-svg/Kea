import type { Section } from '../types';

export const code: Section = {
  id: 'code',
  label: 'Text & code',
  icon: 'FileCode2',
  fields: [
    { key: 'code.fontSize', label: 'Font size', type: 'number', default: 14, min: 8, max: 40, unit: 'px' },
    { key: 'code.wrap', label: 'Wrap long lines', type: 'toggle', default: true },
    { key: 'code.lineNumbers', label: 'Show line numbers', type: 'toggle', default: true },
    { key: 'code.tabSize', label: 'Tab width', type: 'select', default: 2, options: [2, 4, 8].map((n) => ({ value: n, label: `${n} spaces` })), advanced: true },
    { key: 'code.font', label: 'Font', type: 'text', default: "'Cascadia Code', Consolas, monospace", advanced: true },
    { key: 'code.highlightLine', label: 'Highlight the current line', type: 'toggle', default: true, advanced: true }
  ]
};
