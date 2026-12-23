import type { Section } from '../types';

export const general: Section = {
  id: 'general',
  label: 'General',
  icon: 'Settings',
  fields: [
    {
      key: 'general.startup',
      label: 'When Kea starts',
      type: 'select',
      default: 'home',
      options: [
        { value: 'home', label: 'Show Home' },
        { value: 'restore', label: 'Reopen the files I had open' }
      ]
    },
    {
      key: 'general.newKind',
      label: 'Ctrl+N creates a new',
      type: 'select',
      default: 'doc',
      options: [
        { value: 'doc', label: 'Document' },
        { value: 'sheet', label: 'Spreadsheet' },
        { value: 'slides', label: 'Presentation' },
        { value: 'code', label: 'Text file' }
      ]
    },
    { key: 'user.name', label: 'Your name', type: 'text', default: '', help: 'Used for comments, MLA headers and the author of new files. Stays on this PC.' },
    { key: 'general.spellcheck', label: 'Check spelling as you type', type: 'toggle', default: true },
    {
      key: 'general.closeBehavior',
      label: 'Closing a file with unsaved changes',
      type: 'select',
      default: 'save',
      advanced: true,
      options: [
        { value: 'save', label: 'Save it automatically when possible' },
        { value: 'ask', label: 'Always ask' }
      ],
      help: 'New files that have never been saved always ask where to save.'
    },
    {
      key: 'general.tabsCloseToLeft',
      label: 'After closing a tab, go to',
      type: 'select',
      default: 'right',
      advanced: true,
      options: [
        { value: 'right', label: 'The tab to the right' },
        { value: 'left', label: 'The tab to the left' },
        { value: 'home', label: 'Home' }
      ]
    },
    { key: 'general.hardwareAcceleration', label: 'Use the graphics card to draw the app', type: 'toggle', default: true, advanced: true, restart: true, help: 'Turn off if the window flickers or shows blank areas.' },
    { key: 'general.smoothScrolling', label: 'Smooth scrolling', type: 'toggle', default: true, advanced: true, restart: true }
  ]
};
