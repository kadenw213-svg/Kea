import type { Section } from '../../../src/core/packs/api/settings';

const AI = [
  { value: '', label: 'The AI chosen in Kea' },
  { value: 'claude-code', label: 'Claude Code' },
  { value: 'codex', label: 'Codex' },
  { value: 'gemini-cli', label: 'Gemini' },
  { value: 'antigravity', label: 'Antigravity' },
  { value: 'api', label: 'Your API key' },
  { value: 'kea-account', label: 'Kea account' }
];

export const pipelines: Section = {
  id: 'pipelines',
  label: 'Pipelines',
  icon: 'Workflow',
  blurb: 'A pipeline is work Kea does by itself: on a schedule, when something happens, or when you ask. You make one by describing it in a chat, approve it once, and it runs in the background. Each step names the AI that runs it.',
  fields: [
    { key: 'pipelines.builder', label: 'AI that builds what a pipeline needs', type: 'select', default: '', options: AI, help: 'Scripts and tools a new pipeline needs are built in the background on this AI. The steps themselves run on the AI each one names.' },
    { key: 'pipelines.builderModel', label: 'Its model', type: 'text', default: '', advanced: true, help: 'Empty: that AI’s usual model.' },
    { key: 'pipelines.notify', label: 'Tell me when a pipeline fails', type: 'toggle', default: true, help: 'A notification when a run that started by itself fails while you aren’t at Kea.' },
    { key: 'pipelines.folder', label: 'Folder for pipelines outside a workspace', type: 'folder', default: '', advanced: true, help: 'A pipeline made in a workspace is kept in that workspace’s Pipelines folder. The rest go here. Empty: Kea cloud › Pipelines when Kea cloud is on (so they’re on every PC you sign in to), else Documents\\Kea pipelines.' },
    { key: 'pipelines.background', label: 'Keep Kea running in the background for pipelines', type: 'toggle', default: true, help: 'While a pipeline is on, closing the window leaves Kea in the notification area (by the clock), so schedules and triggers keep working. Quit from there to stop.' },
    { key: 'pipelines.startAtSignIn', label: 'Start Kea when I sign in to Windows, for pipelines', type: 'toggle', default: false, help: 'Kea starts quietly in the notification area, so pipelines that are on run even if you didn’t open Kea.' },
    { key: 'pipelines.maxPerHour', label: 'Most runs a pipeline may start in an hour', type: 'number', default: 60, min: 1, max: 600, advanced: true, help: 'Past this, the pipeline turns itself off and tells you: it usually means a loop, such as a pipeline that saves into the folder it watches.' }
  ]
};
