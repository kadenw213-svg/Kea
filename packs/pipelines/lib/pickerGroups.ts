// Pipelines, the step picker's groups (Kea 0.138, gap audit #24): by the job a person has in mind ("Send and share",
// "Spreadsheets and data"…), not by how the engine sorts steps. A step type is placed by its type id, else by its
// category, so a step added later lands somewhere sensible. Old and developer names (Module step, HTTP request, Set
// fields, Aggregate…) still find their step in the search. Pure, so the tests check it directly.
import type { NodeSpec } from './types';

export interface PickerGroup {
  id: string;
  label: string;
  /** The group's colour dot (a CSS colour). */
  color: string;
}
export const PICKER_GROUPS: PickerGroup[] = [
  { id: 'start', label: 'Start when…', color: '#81c995' },
  { id: 'send', label: 'Send and share', color: '#fcad70' },
  { id: 'data', label: 'Spreadsheets and data', color: '#7fd8be' },
  { id: 'files', label: 'Files and documents', color: '#8ab4f8' },
  { id: 'people', label: 'Work and people', color: '#fdd663' },
  { id: 'ai', label: 'AI', color: '#c58af9' },
  { id: 'web', label: 'Web', color: '#ff8bcb' },
  { id: 'media', label: 'Make media', color: '#f28b82' },
  // (Audit 2026-12-11 M1: the Directing steps had no group and fell under "Spreadsheets and data".)
  { id: 'direct', label: 'Directing a video', color: '#f6aea9' },
  { id: 'logic', label: 'Logic', color: '#78d9ec' }
];

const BY_TYPE: Record<string, string> = {
  // Send and share
  email: 'send', 'email-reply': 'send', slack: 'send', discord: 'send', teams: 'send', hookout: 'send', notify: 'send', 'ms-mail-send': 'send', 'home-show': 'send',
  // Spreadsheets and data
  'sheet-add': 'data', 'sheet-read': 'data', 'sheet-find': 'data', 'sheet-update': 'data', 'gsheet-add': 'data', 'gsheet-read': 'data', 'gsheet-update': 'data', 'ms-excel-add': 'data',
  airtable: 'data', notion: 'data', stripe: 'data', shopify: 'data', set: 'data', sort: 'data', limit: 'data', dedupe: 'data', splitOut: 'data', aggregate: 'data', summarize: 'data', datetime: 'data', text: 'data', code: 'data', convert: 'data',
  // Files and documents
  save: 'files', doctemplate: 'files', 'pdf-text': 'files', 'export-pdf': 'files', 'drive-upload': 'files', module: 'files',
  // Work and people
  work: 'people', 'work-do': 'people', people: 'people', 'school-work': 'people', 'school-messages': 'people', 'cal-add': 'people', 'cal-read': 'people', 'ms-cal-add': 'people', 'ms-cal-read': 'people', 'ms-mail-read': 'people', checkpoint: 'people', approve: 'people', record: 'people', compare: 'people',
  // Web
  http: 'web', fetch: 'web', search: 'web', webagent: 'web', mcp: 'web',
  // Make media
  transcribe: 'media', ocr: 'media',
  // Logic
  subflow: 'logic', flowInput: 'logic', flowReturn: 'logic',
  // Start when… (a trigger lands here by its category too; named so a later category change can't move it)
  'email-new': 'start'
};
const BY_CATEGORY: Record<string, string> = { trigger: 'start', ai: 'ai', module: 'files', apps: 'data', 'apps-out': 'data', human: 'people', output: 'send', logic: 'logic', data: 'data', web: 'web', ideas: 'web', generate: 'media', direct: 'direct', work: 'people' };

/** Other words a step is found by: its old or developer name, and what people may type. */
const ALIASES: Record<string, string> = {
  module: 'module step editor tool action',
  set: 'set fields edit values rename',
  aggregate: 'aggregate combine group list',
  splitOut: 'split out explode list each',
  merge: 'merge join combine branches',
  loop: 'loop over items batches repeat',
  switch: 'route by switch branch path',
  if: 'if condition yes no branch',
  http: 'http request api rest call url endpoint',
  code: 'code javascript script function',
  stop: 'stop and error fail',
  summarize: 'summarize count sum total average',
  limit: 'limit first top',
  fetch: 'fetch page scrape read website',
  webhook: 'webhook http link zapier make',
  mcp: 'mcp model context protocol server tool',
  convert: 'convert csv excel xlsx json markdown html format',
  email: 'email gmail mail send',
  'email-new': 'email gmail outlook inbox new email mail received incoming when i get an email',
  'email-reply': 'reply answer respond email gmail outlook mail thread',
  'ms-mail-send': 'outlook microsoft 365 office email mail send',
  'ms-mail-read': 'outlook microsoft email inbox new email',
  'ms-cal-add': 'outlook microsoft calendar event meeting',
  'ms-cal-read': 'outlook microsoft calendar events',
  'ms-excel-add': 'excel microsoft onedrive spreadsheet rows',
  stripe: 'stripe payments charges money',
  shopify: 'shopify orders products shop store',
  notion: 'notion database pages',
  airtable: 'airtable records base',
  'pipeline-failed': 'error trigger failure failed fails',
  chat: 'chat message conversation bot',
  school: 'school class scholar email message announcement assignment grade feedback missing due canvas d2l brightspace instructor professor',
  'school-work': 'school class scholar assignments homework week plan due this week quiz exam',
  'school-messages': 'school class scholar messages email inbox instructor professor canvas d2l',
  subflow: 'run a pipeline call function sub pipeline block reuse',
  flowInput: 'function inputs parameters called by another pipeline',
  flowReturn: 'return give back output function result end',
  // The Directing steps: what people call the job.
  'dir-storyboard': 'direct directing storyboard script ad advert commercial short film podcast music video idea plan shots',
  'dir-bible': 'direct directing consistency bible characters cast product look reference pictures same face',
  'dir-sound': 'direct directing voice voices narrator music mix sound effects captions audio',
  'dir-keyframes': 'direct directing keyframes stills frames first frame pictures per shot',
  'dir-shots': 'direct directing shots clips takes video clips film',
  'dir-pick': 'direct directing pick best take judge choose art director',
  'dir-polish': 'direct directing polish upscale lip sync lipsync sharpen',
  'dir-assemble': 'direct directing edit cut assemble timeline video editor',
  'dir-review': 'direct directing review cut feedback fix weak shots',
  'dir-export': 'direct directing export render platform tiktok youtube reels'
};

export const groupIdOf = (spec: Pick<NodeSpec, 'type' | 'category'>): string => BY_TYPE[spec.type] || BY_CATEGORY[spec.category] || 'data';
export const groupOf = (spec: Pick<NodeSpec, 'type' | 'category'>): PickerGroup => PICKER_GROUPS.find((g) => g.id === groupIdOf(spec)) || PICKER_GROUPS[2];
export const searchText = (spec: Pick<NodeSpec, 'type' | 'title' | 'what' | 'category'>) => `${spec.title} ${spec.what} ${spec.type} ${ALIASES[spec.type] || ''} ${groupOf(spec).label}`.toLowerCase();

/**
 * The picker's list: the groups in order, each with the step types that match the search (every word must match).
 * Groups with nothing to show are left out. `noTriggers`: adding a step after another (no triggers offered).
 */
export function pickerGroups(specs: NodeSpec[], query = '', noTriggers = false): { group: PickerGroup; list: NodeSpec[] }[] {
  const words = String(query || '').toLowerCase().split(/\s+/).filter(Boolean);
  const shown = specs.filter((s) => !(noTriggers && s.category === 'trigger') && words.every((w) => searchText(s).includes(w)));
  return PICKER_GROUPS.map((group) => ({ group, list: shown.filter((s) => groupIdOf(s) === group.id) })).filter((g) => g.list.length);
}
