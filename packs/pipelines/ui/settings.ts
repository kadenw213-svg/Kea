import type { Section } from '../../../src/core/packs/api/settings';

export const pipelines: Section = {
  id: 'pipelines',
  label: 'Pipelines',
  icon: 'Workflow',
  blurb: 'Chain steps into a pipeline (New → Pipeline): the AI writes or edits, Kea’s editors do their part, and it stops when it needs you. Each step has its own settings; these are the defaults.',
  fields: [
    {
      key: 'pipelines.model',
      label: 'Which AI does what',
      type: 'select',
      default: 'default',
      options: [
        { value: 'default', label: 'Kea picks, as for the AI everywhere else' },
        { value: 'claude-haiku-5-5', label: 'Haiku 5.5 (quickest)' },
        { value: 'claude-sonnet-5-5', label: 'Sonnet 5.5 (fast and capable)' },
        { value: 'claude-opus-5-5', label: 'Opus 5.5 (best for most work)' },
        { value: 'claude-fable-5-2', label: 'Fable 5.2 (most capable; your own Claude plan only)' }
      ],
      help: 'Connect more AI in Settings → Connections.'
    },
    { key: 'pipelines.handEdit', label: 'Open pipelines in the hand editor', type: 'toggle', default: false, advanced: true, help: 'Off: a pipeline opens as a map, and you change it by asking the AI (click a step to talk about it). ⋯ → Edit by hand opens the full editor either way.' },
    { key: 'pipelines.notify', label: 'Tell me when a pipeline needs me', type: 'toggle', default: true, help: 'A note at the bottom of the window when a checkpoint is waiting for you.' },
    { key: 'pipelines.keepRuns', label: 'Runs to keep for each pipeline', type: 'number', default: 20, min: 1, max: 500, advanced: true, help: 'Kept beside the pipeline in a .kearuns file, so “Earlier runs” can show them.' },
    { key: 'pipelines.folder', label: 'Folder for your pipelines', type: 'folder', default: '', advanced: true, help: 'Where “My pipelines” and their folders are kept. Empty: Kea cloud › Pipelines when Kea cloud is on (so they’re on every PC you sign in on), else Documents\\Kea pipelines.' },
    { key: 'pipelines.blocksFolder', label: 'Folder for “My blocks”', type: 'folder', default: '', advanced: true, help: 'Where custom blocks are kept. Empty: Documents\\Kea blocks.' },
    { key: 'pipelines.keepVersions', label: 'Versions to keep for each pipeline', type: 'number', default: 30, min: 5, max: 500, advanced: true, help: 'Kept beside the pipeline in a .keaversions file, with the published version, so “Version history” can restore them.' },
    { key: 'pipelines.dryAi', label: 'Test runs use the real AI', type: 'toggle', default: false, advanced: true, help: 'Off: a test run answers AI steps with a placeholder, so testing costs nothing. On: the AI really runs (on copies of your files, in a scratch folder).' },
    { key: 'pipelines.closeOpened', label: 'Close files a run opened when it ends', type: 'toggle', default: false, advanced: true, help: 'Runs work on files in the background: no tab opens, and each file closes when the run ends (one with unsaved changes shows in the tab bar instead). This also covers files an older run left open on screen. The files a run made are in its Runs list.' },
    // (Kea 0.133: triggers on this PC, electron/core/jobs/pipelineTriggers.cjs.)
    { key: 'pipelines.background', label: 'Keep Kea running in the background for pipelines', type: 'toggle', default: true, help: 'While a pipeline’s triggers are on, closing the window leaves Kea in the notification area (by the clock), so schedules, folders and forms keep running. Quit from its icon there.' },
    { key: 'pipelines.startAtSignIn', label: 'Start Kea when I sign in to Windows, for pipelines', type: 'toggle', default: false, help: 'Kea starts quietly in the notification area, so pipelines with triggers on run even if you didn’t open Kea.' },
    { key: 'pipelines.maxPerHour', label: 'Most runs a pipeline may start in an hour', type: 'number', default: 60, min: 1, max: 600, advanced: true, help: 'Past this, the pipeline turns itself off and tells you: it usually means a loop, such as a pipeline that saves into the folder that starts it.' }
  ]
};
