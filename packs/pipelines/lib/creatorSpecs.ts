// Pipelines for creators, end to end (Kea 0.143): the "Open in Kea" step and the "Product → research → script →
// record → edit" template.
// - Open in Kea: opens what comes in, in front, in its Kea editor (a video project in the video editor, a document in
//   the document editor…), and (by default) waits while you look it over and change it, then carries on when you press
//   Done. Can export a video project as an MP4 afterwards. What it does in the app is nodes/openKea.ts.
// - The template: your product → the web searched and a market brief → three scripts from the brief, with picture notes
//   → you pick one → the teleprompter opens with it and you record (approve a take, or record again) → pictures made
//   for the script's notes → the AI edits your take with them (cuts, captions, B-roll) → the edit opens in the video
//   editor for you → exported. Each hand-off opens the right Kea tool by itself and waits for you where it should.
// Pure, so the tests load the template and check its graph.
import type { FlowNode } from './types';
import { defaultConfig, registerSpec } from './specs';
import { TEMPLATES } from './format';
import './genSpecs';
import './webSpecs';
import './nodes/task';
import './nodes/compare';

const IN = [{ id: 'in', label: 'In' }];
const OUT = [{ id: 'out', label: 'Out' }];
const clip = (s: any, n = 50) => {
  const t = String(s || '').replace(/\s+/g, ' ').trim();
  return t.length > n ? `${t.slice(0, n)}…` : t;
};

registerSpec({
  type: 'open-in-kea',
  title: 'Open in Kea',
  what: 'Opens the files that come in, in front, in their Kea editor (a video project in the video editor, a document in the document editor), and waits while you look them over and change them. Press Done to carry on. Can export a video project as an MP4 afterwards. Passes the files on.',
  icon: 'AppWindow',
  category: 'human',
  inputs: IN,
  outputs: OUT,
  fields: [
    { key: 'message', type: 'longtext', label: 'What you should do', default: 'Look it over and change anything you like. Save, then press Done in the pipeline.', expressions: true },
    { key: 'wait', type: 'toggle', label: 'Wait for me before carrying on', default: true, help: 'Off: it opens the files and the pipeline carries on at once.' },
    { key: 'export', type: 'toggle', label: 'Then export a video project as an MP4', default: false, help: 'After you press Done, a video project is saved and exported next to it; the next steps get the MP4.' },
    { key: 'which', type: 'select', label: 'Open', default: 'all', advanced: true, options: [{ value: 'all', label: 'Every file that comes in' }, { value: 'first', label: 'Only the first file' }, { value: 'projects', label: 'Only video projects and documents (not the clips and pictures in them)' }] },
    { key: 'quality', type: 'select', label: 'Export quality', default: 'high', advanced: true, showIf: { key: 'export', equals: true }, options: [{ value: 'medium', label: 'Medium (smaller file)' }, { value: 'high', label: 'High' }, { value: 'very-high', label: 'Very high' }] }
  ],
  check: (_c, ctx) => (ctx.inputs ? [] : [{ level: 'error', text: 'has nothing coming into it. Link the step whose files it should open.' }]),
  timeout: 24 * 3600,
  summary: (c) => `${c.wait !== false ? 'Opens and waits for you' : 'Opens'}${c.export ? ' · exports MP4' : ''}${c.message ? ` · ${clip(c.message, 30)}` : ''}`
});

/** Which of the files coming in to open (pure: tested). */
export function filesToOpen(files: string[], which: string): string[] {
  const list = [...new Set(files.filter(Boolean))];
  if (which === 'first') return list.slice(0, 1);
  if (which === 'projects') {
    const main = list.filter((f) => /\.(keavideo|docx?|md|keadoc|xlsx|keasheet|pptx|keaslides|html)$/i.test(f));
    return main.length ? main : list.slice(0, 1);
  }
  return list;
}

const node = (id: string, type: string, title: string, x: number, y: number, config: Record<string, any>): FlowNode => ({ id, type, title, x, y, config: { ...defaultConfig(type), ...config } });

const SCRIPT_RULES =
  'Write one short vertical-video script (about 30–45 seconds) for this product. Start with a hook in the first line, keep the words easy to say out loud, one idea per line, and end with a clear call to action. Under each line put a picture note like [B-roll: a close-up of …] for what should be on screen. Use what the research says buyers care about and the words they use. Answer with the script only.';

if (!TEMPLATES.some((t) => t.id === 'product-video'))
  TEMPLATES.push({
    id: 'product-video',
    name: 'Product → research → script → record → edit',
    what: 'From your product to a finished video, with you in it. It searches the web and writes a market brief, then three scripts from it; you pick one; the teleprompter opens with it and you record (keep a take or record again); pictures are made for the script’s notes; the AI edits your take with them (cuts, captions, B-roll); the edit opens in the video editor for you; then it’s exported.',
    audience: 'creator',
    icon: 'Clapperboard',
    sample: 'Type your product, for example “Handmade soy candles that smell like a forest after rain, $24”. Needs your image provider key for the B-roll (Settings → Connections: paste it).',
    make: () => ({
      v: 1,
      name: 'Product video',
      nodes: [
        node('n1', 'input', 'Your product', 80, 200, { mode: 'text', text: '' }),
        node('n2', 'search', 'Search the market', 360, 200, { query: '{{ $text }} reviews what customers say', count: 8 }),
        node('n3', 'ai', 'Market research brief', 640, 200, {
          web: true,
          prompt:
            'Product: {{ $node["Your product"].text }}\nUsing the search results that come in (and the web if you need more), write a short market research brief for making short social videos about it: who buys it and why, the problems it solves for them, the exact words they use, what competitors say, and 3 angles that would work in a 30-second video. Keep it under 300 words, with the sources you used.'
        }),
        node('n4', 'ai', 'Write 3 scripts', 920, 200, {
          prompt: `${SCRIPT_RULES}\n\nProduct: {{ $node["Your product"].text }}\n\nResearch:\n{{ $text }}`,
          variants: {
            count: 3,
            vary: ['prompt'],
            rows: [
              { label: 'Problem → fix', set: { prompt: `${SCRIPT_RULES} Open with the problem the buyer has, then show the product fixing it.\n\nProduct: {{ $node["Your product"].text }}\n\nResearch:\n{{ $text }}` } },
              { label: 'Story', set: { prompt: `${SCRIPT_RULES} Tell it as a short first-person story, warm and honest.\n\nProduct: {{ $node["Your product"].text }}\n\nResearch:\n{{ $text }}` } },
              { label: 'Fast and funny', set: { prompt: `${SCRIPT_RULES} Fast, playful, one light joke, short punchy lines.\n\nProduct: {{ $node["Your product"].text }}\n\nResearch:\n{{ $text }}` } }
            ],
            parallel: 3,
            cap: 2
          }
        }),
        node('n5', 'compare', 'Pick a script', 1200, 200, { mode: 'person', message: 'Pick the script you’d rather record.' }),
        node('n6', 'record', 'Record it', 1480, 200, { message: 'Read the script and record it. Press Done when you have a take; then keep it or record again.', check: true }),
        node('n7', 'gen-image', 'B-roll pictures', 1480, 400, { provider: 'openai', prompt: '{{ $node["Pick a script"].text }}', split: 'notes', aspect: '9:16', maxImages: 6, quality: 'low', style: 'vertical photo, natural light, no text' }),
        node('n8', 'ai', 'Edit with B-roll and captions', 1760, 200, {
          prompt:
            'Edit the recording that comes in into a finished 9:16 video: index it, cut out long pauses, false starts and filler words (only between words), frame it on the speaker, add captions that highlight each word and a short hook title in the first 2 seconds. Put the pictures that come in on the B-roll track over the lines whose [B-roll: …] notes they were made for (the script is below), 2–4 seconds each, starting on a cut, with a slow zoom. Keep the speaker’s voice clear; if there is music, duck it under speech. Save the video project.\n\nScript:\n{{ $node["Pick a script"].text }}'
        }),
        node('n9', 'open-in-kea', 'Review the edit', 2040, 200, { message: 'Your edit is open in the video editor. Change anything you like (B-roll, captions, music, cuts), save, then press Done here to export it.', export: true, which: 'projects' }),
        node('n10', 'save', 'Save the video', 2320, 200, {})
      ],
      edges: [
        { from: 'n1', to: 'n2' },
        { from: 'n2', to: 'n3' },
        { from: 'n3', to: 'n4' },
        { from: 'n4', to: 'n5' },
        { from: 'n5', to: 'n6' },
        { from: 'n6', to: 'n7' },
        { from: 'n6', to: 'n8' },
        { from: 'n7', to: 'n8' },
        { from: 'n8', to: 'n9' },
        { from: 'n9', to: 'n10' }
      ],
      notes: [
        {
          id: 'note1',
          x: 80,
          y: 20,
          w: 620,
          h: 130,
          text: 'Product video: type your product and press Run. It stops for you three times: to pick a script, to record (the teleprompter opens by itself; keep a take or record again), and to look over the edit in the video editor. B-roll pictures use your own image key (paste it in Settings → Connections, or right in the “B-roll pictures” step).'
        }
      ]
    })
  });
