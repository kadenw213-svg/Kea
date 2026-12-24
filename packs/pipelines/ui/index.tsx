// The Pipelines pack's window entry (docs/contracts/stage4.md, section 4): the Pipelines screen, the pipeline editor
// for .keaflow files, its Settings page, and the runs that triggers start on this PC. (The Pipelines tab on a
// workspace's bar is the core's: it shows while this pack's `studio` screen is here.)
import { lazy } from 'react';
import { definePack, live } from '../../../src/core/packs/api/pack';
import { pipelines as settingsSection } from './settings';
import './studio.css';

const StudioScreen = lazy(() => import('./studio/StudioScreen').then((m) => ({ default: m.StudioScreen })));
const FlowEditor = lazy(() => import('./flow/FlowEditor'));

export default definePack({
  id: 'pipelines',
  screens: { studio: StudioScreen },
  editors: { flow: FlowEditor },
  // (The workspace bar is always above the Pipelines screen.)
  framed: live(() => true, () => () => {}),
  // (Under the Pipelines screen, what is typed opens a new pipeline with its chat.)
  asks: { studio: { placeholder: 'Describe what to automate, for example “each Monday, find 5 video ideas and save them in a document”', send: (text) => void import('./studio/StudioScreen').then((m) => m.describePipeline(text)) } },
  settings: [{ ...settingsSection, after: 'code' }],
  // Settings → Pipelines, under its settings: saved runs, blocks, models on this PC and runner PCs.
  parts: {
    'settings.pipelines': lazy(() => import('./settings/PipelinesPanel').then((m) => ({ default: m.PipelinesPanel }))),
    // In a chat: a run the AI proposed, started only by the person's click.
    'chat.start': lazy(() => import('./StartCard').then((m) => ({ default: m.StartCard }))),
    // Under the chat home's heading: what the "Show on Home" steps last sent.
    'chat.empty': lazy(() => import('./HomeResults').then((m) => ({ default: m.HomeResults })))
  },
  start() {
    // Pipelines whose triggers fire on this PC run here (lib/dispatch.ts).
    let stop: (() => void) | void;
    let ended = false;
    import('../lib/dispatch').then((m) => {
      stop = m.startTriggerDispatch();
      if (ended) stop?.();
    });
    return () => {
      ended = true;
      stop?.();
    };
  }
});
