import type { Section } from '../types';

export const keacloud: Section = {
  id: 'keacloud',
  label: 'Kea cloud',
  icon: 'Cloud',
  blurb: 'Where your classes, documents and phone files sync, and Kea cloud’s documents. They’re on your other computers and your phone too.',
  fields: [
    { key: 'keaCloud.enabled', label: 'Use Kea cloud for documents', type: 'toggle', default: true, help: 'Shows Kea cloud on Home and keeps its documents in sync wherever your things sync.' },
    {
      key: 'keaCloud.saveTo',
      label: 'Saving a new file',
      type: 'select',
      default: 'ask',
      options: [
        { value: 'ask', label: 'Ask: Kea cloud or this PC' },
        { value: 'cloud', label: 'Save to Kea cloud' },
        { value: 'pc', label: 'Choose a folder on this PC' }
      ],
      help: 'Only when you’re signed in. Save as… always lets you pick any folder.'
    },
    { key: 'keaCloud.showOnHome', label: 'Show Kea cloud on Home', type: 'toggle', default: true, advanced: true },
    { key: 'keaCloud.fileBadges', label: 'Show each file’s sync state on Home', type: 'toggle', default: true, advanced: true, help: 'A small mark on files still waiting to go up, or kept on this PC.' },
    { key: 'keaCloud.syncMedia', label: 'Sync videos and audio too', type: 'toggle', default: false, advanced: true, help: 'Off: videos and audio (footage, renders, recordings) stay on the PC that has them, so they don’t use your internet connection. Pipelines can still use them: run the pipeline on the PC that has the files (Run on, in a pipeline’s ⋯ menu). Ones already in Kea cloud stay there.' },
    { key: 'teamFolders.uploadOnSave', label: 'Send my changes to shared work folders when I save', type: 'toggle', default: true, help: 'In a folder your workplace shares with you (and lets you edit), saving a file in Kea sends it to everyone. If someone changed it first, both versions are kept.' },
    { key: 'teamFolders.every', label: 'Check shared work folders for changes every', type: 'number', default: 2, min: 1, max: 60, step: 1, unit: 'minutes', advanced: true },
    { key: 'teamFolders.root', label: 'Keep shared work folders in', type: 'folder', default: '', advanced: true, help: 'Each shared folder is kept as <Organization>\\<Folder> in here. Empty: your Documents folder. Folders already on this PC stay where they are.' }
  ]
};
