import type { Section } from '../types';

export const files: Section = {
  id: 'files',
  label: 'Files & saving',
  icon: 'Save',
  blurb: 'Autosave, crash recovery and version history keep your work safe.',
  fields: [
    { key: 'files.autosave', label: 'Autosave files that already have a location', type: 'toggle', default: true, help: 'Like Google Docs: changes are written to the file a few seconds after you stop typing. New files still ask where to save the first time.' },
    { key: 'files.autosaveDelay', label: 'Autosave after you stop typing for', type: 'number', default: 3, min: 1, max: 600, unit: 'seconds', advanced: true, when: (v) => v['files.autosave'] },
    { key: 'files.recovery', label: 'Crash recovery', type: 'toggle', default: true, help: 'Keeps a hidden copy of unsaved work (including new, never-saved files) so it can be restored if Kea or Windows crashes.' },
    { key: 'files.recoveryInterval', label: 'Save recovery copies every', type: 'number', default: 15, min: 5, max: 600, unit: 'seconds', advanced: true, when: (v) => v['files.recovery'] },
    { key: 'files.versions', label: 'Version history', type: 'toggle', default: true, help: 'Keeps earlier versions of each file so you can go back. Open it from the S menu → Version history.' },
    { key: 'files.versionEvery', label: 'Keep a version at most every', type: 'number', default: 10, min: 0, max: 1440, unit: 'minutes', advanced: true, when: (v) => v['files.versions'], help: '0 keeps a version on every save.' },
    { key: 'files.versionMax', label: 'Versions to keep per file', type: 'number', default: 50, min: 1, max: 1000, advanced: true, when: (v) => v['files.versions'] },
    { key: 'files.versionDays', label: 'Delete versions older than', type: 'number', default: 90, min: 1, max: 3650, unit: 'days', advanced: true, when: (v) => v['files.versions'] },
    { key: 'files.defaultFolder', label: 'Default folder for new files', type: 'folder', default: '', advanced: true, help: 'Where "Save" suggests putting files that have never been saved. Empty uses Documents.' },
    {
      key: 'files.format.doc',
      label: 'Save new documents as',
      type: 'select',
      default: 'docx',
      advanced: true,
      options: [
        { value: 'docx', label: 'Word (.docx)' },
        { value: 'html', label: 'Web page (.html)' }
      ]
    },
    {
      key: 'files.format.sheet',
      label: 'Save new spreadsheets as',
      type: 'select',
      default: 'xlsx',
      advanced: true,
      options: [
        { value: 'xlsx', label: 'Excel (.xlsx)' },
        { value: 'ods', label: 'OpenDocument (.ods)' },
        { value: 'csv', label: 'CSV (.csv)' }
      ]
    },
    { key: 'files.recentMax', label: 'Recent files to remember', type: 'number', default: 30, min: 0, max: 500, advanced: true }
  ]
};
