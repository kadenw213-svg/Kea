// Pipelines: "Show on Home" (Kea 0.137). Sends a number, text, a list, a table or a bar chart to a Pipeline result
// widget on Home (lib/homeFeeds.ts says what's kept). Declared here, with no app imports, so the AI and the tests see
// it; it runs in nodes/home.ts.
import { registerSpec } from './specs';
import { FEED_KINDS, LIMITS } from '../../../src/core/packs/api/homeFeeds';

const show = (v: string) => ({ key: 'show', equals: v });

registerSpec({
  type: 'home-show',
  title: 'Show on Home',
  what: 'Shows a result on your Home screen, in a Pipeline result widget with the name you give: a number (sales today, new sign-ups), how many items came in, text, a list, a table or a bar chart. Each run replaces what was there, or adds to it. The items pass through unchanged.',
  icon: 'LayoutDashboard',
  category: 'output',
  inputs: [{ id: 'in', label: 'In' }],
  outputs: [{ id: 'out', label: 'Out' }],
  fields: [
    { key: 'widget', type: 'text', label: 'Widget name', default: '', required: true, placeholder: 'e.g. Sales today', help: 'The Pipeline result widget with this name shows it. Kea adds one to Home the first time, if you haven’t got one.' },
    { key: 'show', type: 'select', label: 'Show', default: 'number', options: FEED_KINDS },
    { key: 'value', type: 'text', label: 'Number or short value', default: '', expressions: true, showIf: show('number'), placeholder: 'e.g. {{ $json.total }}' },
    { key: 'caption', type: 'text', label: 'Under the number', default: '', expressions: true, showIf: show('number'), placeholder: 'e.g. sold today' },
    { key: 'text', type: 'longtext', label: 'Text', default: '', expressions: true, showIf: show('text'), placeholder: 'e.g. {{ $json.summary }}' },
    { key: 'titleField', type: 'text', label: 'Each line: the field to show', default: 'title', showIf: show('list'), placeholder: 'e.g. name', help: 'A field of each item (“name”, “customer.email”, or “text” for its text).' },
    { key: 'detailField', type: 'text', label: 'Smaller, beside it (a field)', default: '', showIf: show('list'), placeholder: 'e.g. status' },
    { key: 'linkField', type: 'text', label: 'Opens when clicked (a field with a file, folder or web address)', default: '', showIf: show('list'), advanced: true },
    { key: 'columns', type: 'text', label: 'Columns (fields, with commas between)', default: '', showIf: show('table'), placeholder: 'e.g. name, email, total', help: 'Empty: every field of the first item.' },
    { key: 'labelField', type: 'text', label: 'Each bar’s label (a field)', default: '', showIf: show('chart'), placeholder: 'e.g. day', help: 'Empty: the date of the run.' },
    { key: 'valueField', type: 'text', label: 'Each bar’s number (a field)', default: '', showIf: show('chart'), placeholder: 'e.g. total' },
    { key: 'keep', type: 'select', label: 'Each run', default: 'replace', advanced: true, options: [{ value: 'replace', label: 'Replaces what’s shown' }, { value: 'add', label: 'Adds to what’s shown (lists, tables and charts)' }], help: 'Add to it, with a bar chart and one item a run, to see a number change day by day.' },
    { key: 'maxRows', type: 'number', label: 'Lines, rows or bars at most', default: 20, min: 1, max: LIMITS.rows, advanced: true },
    { key: 'link', type: 'text', label: 'Opens when the widget’s name is clicked', default: '', advanced: true, placeholder: 'A file, folder or web address. Empty: this pipeline.' }
  ],
  summary: (c) => (String(c.widget || '').trim() ? `Shows ${FEED_KINDS.find((k) => k.value === c.show)?.label.toLowerCase() || 'a value'} as “${String(c.widget).trim().slice(0, 30)}”` : 'Shows something on Home')
});
