// Pipelines: "Show on Home" runs here (declared in ../homeSpecs.ts). It keeps the result for Home's Pipeline result
// widget (lib/homeBoard.ts postFeed) and passes its items on unchanged. A test run shows it too, marked as a test, so
// the widget can be tried out; nothing leaves this PC either way.
import { registerRun } from '../runtime';
import { useTabs } from '../../../../src/core/packs/api/store';
import { buildFeed } from '../../../../src/core/packs/api/homeFeeds';
import { postFeed } from '../../../../src/core/packs/api/homeBoard';
import '../homeSpecs';

registerRun('home-show', async (ctx) => {
  // (A run with no tab is kept under "bg:<its file, lower case>"; otherwise its tab knows the file.)
  const path = ctx.tabId.startsWith('bg:') ? ctx.tabId.slice(3) : useTabs.getState().tabs.find((t) => t.id === ctx.tabId)?.path || undefined;
  const f = buildFeed(ctx.config, ctx.items, { path, pipeline: ctx.flow.name, test: !!ctx.dry });
  const kept = postFeed(f, ctx.config.keep === 'add' ? 'add' : 'replace', Number(ctx.config.maxRows) || 30);
  const what = kept.kind === 'number' || kept.kind === 'count' ? `${kept.value}${kept.caption ? ` ${kept.caption}` : ''}` : kept.kind === 'text' ? 'the text' : `${(kept.rows || kept.cells || kept.bars || []).length} ${kept.kind === 'chart' ? 'bars' : kept.kind === 'table' ? 'rows' : 'lines'}`;
  ctx.step(`${ctx.dry ? 'Test run: showed' : 'Showed'} ${what} on Home as “${kept.name}”.`);
  return ctx.items;
}, { dry: 'self' });
