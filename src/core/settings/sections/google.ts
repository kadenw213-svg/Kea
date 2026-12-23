import type { Section } from '../types';

export const google: Section = {
  id: 'google',
  label: 'Google account',
  icon: 'Cloud',
  fields: [
    {
      key: 'google.openWith',
      label: 'Open Google Docs, Sheets and Slides',
      type: 'select',
      default: 'kea',
      options: [
        { value: 'kea', label: 'In Kea' },
        { value: 'browser', label: 'In the web browser' }
      ]
    },
    { key: 'google.autosave', label: 'Save changes back to Google Drive automatically', type: 'toggle', default: true }
  ]
};
