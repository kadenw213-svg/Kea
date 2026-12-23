// The Work pack's window entry (docs/contracts/stage4.md, section 4): its screen, its place in the Work workspace,
// and the join links it hears while it is on.
import { lazy } from 'react';
import { definePack, fromStore, live } from '../../../src/core/packs/api/pack';
import { useTabs } from '../../../src/core/packs/api/store';
import { openWork } from './nav';
import { hearJoinLinks } from './workStore';
import { WorkNext } from './home/WorkNext';
import { OrgRunnerPcs } from './OrgRunnerPcs';
import { openPipelineAsk, type AskRef } from './PipelineAsk';

const WorkScreen = lazy(() => import('./WorkScreen').then((m) => ({ default: m.WorkScreen })));

export default definePack({
  id: 'work',
  screens: { work: WorkScreen },
  // (`ask`: an approval a pipeline assigned to me, opened from an Alerts notification: its card shows in Work.)
  places: { work: { open: (args?: { ask?: AskRef }) => (args?.ask && openPipelineAsk(args.ask), openWork()) } },
  place: fromStore(useTabs, (s) => (s.tabs.find((t) => t.id === s.activeId)?.kind === 'work' ? 'work' : null)),
  // (The workspace bar is always above Work's screen.)
  framed: live(() => true, () => () => {}),
  // Home's Up next: the time clock, the next shift and the to-do box.
  // An organization's runner PCs, in Settings → Pipelines → Runner PCs.
  parts: { 'home.upnext': WorkNext, 'settings.runnerPcs': OrgRunnerPcs },
  start: () => hearJoinLinks()
});
