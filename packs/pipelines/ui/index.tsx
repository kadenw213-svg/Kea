// The Pipelines pack's window entry (docs/contracts/stage4.md, section 4): the Pipelines screen, the pipeline editor
// for .keaflow files, its place on every workspace's bar (with the count of runs waiting for the person), and the
// runs that triggers start on this PC.
import { lazy } from 'react';
import { definePack, fromStore, live } from '../../../src/core/packs/api/pack';
import { useTabs } from '../../../src/core/packs/api/store';
import { useWaitingStore } from '../lib/waitingStore';
import { openStudio } from './studio/studioNav';
import './studio.css';

const StudioScreen = lazy(() => import('./studio/StudioScreen').then((m) => ({ default: m.StudioScreen })));
const FlowEditor = lazy(() => import('./flow/FlowEditor'));

export default definePack({
  id: 'pipelines',
  screens: { studio: StudioScreen },
  editors: { flow: FlowEditor },
  places: { studio: { open: openStudio, badge: fromStore(useWaitingStore, (s) => s.runs.length) } },
  place: fromStore(useTabs, (s) => (s.tabs.find((t) => t.id === s.activeId)?.kind === 'studio' ? 'studio' : null)),
  framed: live(() => true, () => () => {}),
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
