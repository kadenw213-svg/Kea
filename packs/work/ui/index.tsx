// The Work pack's window entry (docs/contracts/stage4.md, section 4): its screen, its place in the Work workspace,
// and the join links it hears while it is on.
import { lazy } from 'react';
import { definePack, fromStore, live } from '../../../src/core/packs/api/pack';
import { useTabs } from '../../../src/core/packs/api/store';
import { openWork } from './nav';
import { hearJoinLinks } from './workStore';

const WorkScreen = lazy(() => import('./WorkScreen').then((m) => ({ default: m.WorkScreen })));

export default definePack({
  id: 'work',
  screens: { work: WorkScreen },
  places: { work: { open: openWork } },
  place: fromStore(useTabs, (s) => (s.tabs.find((t) => t.id === s.activeId)?.kind === 'work' ? 'work' : null)),
  // (The workspace bar is always above Work's screen.)
  framed: live(() => true, () => () => {}),
  start: () => hearJoinLinks()
});
