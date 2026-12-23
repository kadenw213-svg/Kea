// The design knowledge Claude works from when it designs in any editor (fliers, posters, slides, title pages,
// handouts, social posts): layout, typography, colour, a catalogue of art directions, pro detailing, format templates,
// the psychology of attention, and vector-art techniques. Researched guides live as Markdown beside this file; Claude
// reads the topics it needs with the design_guide tool rather than carrying all of it in every message.
import type { AssistantTool } from '../../store';
import { api } from '../api';
import { setting } from '../../core/settings';
import craft from './craft.md?raw';
import psychology from './psychology.md?raw';
import vector from './vector.md?raw';
import video from './video.md?raw';
import brand from './brand.md?raw';

/** "## N. Title" sections of a guide, by number. */
function sections(md: string): Map<number, string> {
  const out = new Map<number, string>();
  const parts = md.split(/^(?=## \d+\.)/m);
  for (const p of parts) {
    const m = p.match(/^## (\d+)\./);
    if (m) out.set(Number(m[1]), p.trim());
  }
  return out;
}
const C = sections(craft);
const P = sections(psychology);
const V = sections(vector);
const B = sections(brand);
const VID = sections(video);
// (The few lines above a guide's first numbered section: what it is and its governing idea.)
const intro = (md: string) => md.split(/^## \d+\./m)[0].replace(/\n---\s*$/, '').trim();
const pick = (src: Map<number, string>, ns: number[]) => ns.map((n) => src.get(n)).filter(Boolean).join('\n\n');

// Design follows the job, not one house look: an essay isn't an ad, and an ad is allowed to be one.
const PURPOSE = `## Design for the purpose
Decide first what the piece is for, then let that set the tone. The topics are a library to learn from, not a style to copy everywhere.
- School work (essays, reports, lab write-ups, study guides, title pages): clean, academic, readable. Follow the format the class asks for (APA/MLA, margins, fonts) before anything else; restrained colour, clear headings, no decoration that competes with the content.
- Work and information (handouts, proposals, data, slides that teach): calm and competent. Grid, one accent, real charts and diagrams, generous space; one idea per slide.
- Events and causes (fliers, posters, invitations): warm and inviting; one strong visual idea, the key facts findable in three seconds, real character in the artwork.
- Kids, community, celebrations: playful but still organised: friendlier shapes and colour, still a grid and one focal point.
- Ads, social posts, thumbnails, promo video: here hooks, attention and conversion matter most. Read the brand and video topics (video first, then the video-* topic the job needs), which collect what is well received.
Whatever the purpose: original and specific to this subject, never a generic template look.`;

const WHEN_GUIDES_DIFFER = `## When advice differs between topics
The user's own guidelines win. Otherwise follow the art direction you chose (styles topic) for its signature devices, and default to restraint: one focal point, one accent, specific content over decoration. Effects listed as clichés in the video topic (glowing orbs, lens flares, glass panels, sparkles) are only for a direction that genuinely calls for them.`;

// The quality bar when the request says little ("make a flier for the bake sale").
const VAGUE = `## When the request is short or vague
Don't ask for details you can infer, and never fall back to a plain or placeholder layout. Infer the audience, purpose and setting from the words and the open file, choose the art direction that fits best (styles topic), and deliver a finished, polished piece: real hierarchy, a deliberate palette, rich artwork (vector topics), every detail considered. Write any missing copy yourself, short and specific (a strong headline, the key facts, a clear next step), and mark only facts you can't know, like a date or room, as [placeholders] the user can fill in. Then say in one line what direction you chose, so they can steer.`;

export const DESIGN_TOPICS: Record<string, { about: string; text: (file?: string) => string | Promise<string>; recipes?: boolean }> = {
  start: { about: 'the user’s own guidelines (if any), the working method, defaults for vague requests, the fonts installed here, and the self-critique checklists (read first, every design)', text: async () => [await myGuidelines(false), PURPOSE, VAGUE, WHEN_GUIDES_DIFFER, pick(C, [0]), installedFonts(), pick(C, [7])].filter(Boolean).join('\n\n') },
  mine: { about: 'the user’s own design guidelines and house style in full (they override the rest)', text: async (file?: string) => (await myGuidelines(true, file)) || 'The user hasn’t set any guidelines of their own (Settings → AI → Design). Use Kea’s guide.' },
  // (Audit 2026-12-14: the whole video guide was one 31.7k-character topic; a job reads the start and the part it needs.)
  video: { about: 'video quality, read first for any timeline work: the quality bar, the checklist to run before export, and which video-* topic covers what', text: () => [intro(video), pick(VID, [1, 12]), VIDEO_INDEX].join('\n\n') },
  'video-structure': { about: 'hooks, retention structure and pacing, cutting to the audio', text: () => pick(VID, [2, 10]) },
  'video-visuals': { about: 'choosing b-roll and sources, making generated visuals look designed', text: () => pick(VID, [3, 11]) },
  'video-motion': { about: 'motion graphics and kinetic type, captions, transitions, explaining ideas visually', text: () => pick(VID, [4, 5, 7, 8]) },
  'video-finish': { about: 'colour and grade, platform specs and safe zones', text: () => pick(VID, [6, 9]) },
  brand: { about: 'ideas from well-received promotional design: logos and visual identity, thumbnails and covers, keeping a set of slides/posts consistent (design tokens), social media sizes, a default direction for promotional work', text: () => pick(B, [1, 2, 3, 4, 5]) },
  layout: { about: 'grids, margins, spacing scale, alignment, focal point, scanning patterns, Gestalt spacing', text: () => [pick(C, [1]), pick(P, [2, 3])].join('\n\n') },
  typography: { about: 'type scales, sizes per format, font pairings, tracking, leading, line length, pro details', text: () => pick(C, [2]) },
  colour: { about: 'palettes, contrast, harmonies, palette from a reference image, gradients, mood, colour psychology', text: () => [pick(C, [3]), pick(P, [7])].join('\n\n') },
  styles: { about: '19 art directions (Swiss, editorial, gradient, brutalism, luxury, retro, riso, Bauhaus, duotone, collage, neon…) with recipes, plus pro detailing', text: () => pick(C, [4, 5]) },
  formats: { about: 'templates with coordinates for fliers, A4, posters, slides, social, title pages, handouts, infographics; legibility at distance; what event fliers must say; slides that teach', text: () => [pick(C, [6]), pick(P, [5, 6, 8, 10])].join('\n\n') },
  psychology: { about: 'what people notice first, contrast and isolation, cognitive load, trust and memorability, and an attention audit to run on a render', text: () => pick(P, [1, 4, 5, 9, 11]) },
  vector: { about: 'how to write SVG artwork that renders well here: ground rules, composing art layers behind text, common mistakes (read before any vector-* topic)', text: () => pick(V, [0, 1, 7, 8]) },
  // (Audit 2026-12-14: these were 15-25k characters each; now an index, and one recipe at a time with `recipe`.)
  'vector-backgrounds': { about: 'SVG recipes (an index; read one with `recipe`): mesh gradients, blobs, aurora, grain, paper, halftone, patterns, contours, waves, sunburst, confetti, bokeh', text: () => pick(V, [2]), recipes: true },
  'vector-shapes': { about: 'SVG recipes (an index; read one with `recipe`): organic blobs, dividers, torn paper, seals and badges, ribbons, arrows, brush strokes; shadows, glow, glass, isometric, landscapes', text: () => pick(V, [3, 4]), recipes: true },
  'vector-illustration': { about: 'SVG recipes (an index; read one with `recipe`): flat illustration, icon sets, low-poly, retro sun, florals, Bauhaus/Memphis, image frames, masks, duotone and scrims', text: () => pick(V, [5, 6]), recipes: true }
};

const VIDEO_INDEX = `## The other video topics
Read only the one the job needs: video-structure (hooks, retention, pacing, cutting to the audio), video-visuals (b-roll and sources, generated visuals), video-motion (motion graphics, kinetic type, captions, transitions, explaining visually), video-finish (grade, platform specs and safe zones).`;

type Recipe = { id: string; title: string; text: string };
/** A recipe topic's "### 2.4 Title" recipes, and whatever its sections say outside them (their headings and lead-ins). */
export function recipesOf(md: string): { lead: string; recipes: Recipe[] } {
  const recipes: Recipe[] = [];
  const lead: string[] = [];
  for (const part of md.split(/^(?=### \d+\.\d+ )/m)) {
    const m = part.match(/^### (\d+\.\d+) (.+)$/m);
    if (!m || !part.startsWith('### ')) {
      if (part.trim()) lead.push(part.trim());
      continue;
    }
    // (A "## 4. Depth and lighting" heading after a recipe belongs to the ones that follow: it goes with the index.)
    const [text, ...next] = part.split(/^(?=## \d+\.)/m);
    recipes.push({ id: m[1], title: m[2].trim(), text: text.trim() });
    if (next.join('').trim()) lead.push(next.join('').trim());
  }
  return { lead: lead.join('\n\n'), recipes };
}
/** A recipe topic's index, or the recipes asked for (by number "2.4" or words from the title; at most 3) and the index. */
export function recipeText(topic: string, md: string, asked?: string): string {
  const { lead, recipes } = recipesOf(md);
  const index = `Recipes in ${topic} (read one with design_guide {topic: "${topic}", recipe: "<number>"}; up to 3 numbers, separated by commas):\n${recipes.map((r) => `${r.id} ${r.title}`).join('\n')}`;
  const want = String(asked || '').split(',').map((x) => x.trim().toLowerCase()).filter(Boolean).slice(0, 3);
  if (!want.length) return [lead, index].filter(Boolean).join('\n\n');
  const found = want.map((w) => recipes.find((r) => r.id === w) || recipes.find((r) => r.title.toLowerCase().includes(w))).filter((r): r is Recipe => !!r);
  if (!found.length) return `No recipe “${asked}” in ${topic}.\n\n${index}`;
  return `${[...new Set(found)].map((r) => r.text).join('\n\n')}\n\n${index}`;
}

// Fonts the guides recommend, checked against what this computer actually has (a missing font silently falls back).
const CANDIDATES = ['Segoe UI', 'Segoe UI Black', 'Segoe UI Semibold', 'Segoe UI Light', 'Segoe UI Variable Display', 'Bahnschrift', 'Bahnschrift Condensed', 'Bahnschrift SemiCondensed', 'Georgia', 'Sitka Display', 'Sitka Heading', 'Sitka Text', 'Cambria', 'Constantia', 'Corbel', 'Candara', 'Calibri', 'Calibri Light', 'Franklin Gothic Medium', 'Franklin Gothic Demi', 'Franklin Gothic Heavy', 'Trebuchet MS', 'Gabriola', 'Segoe Script', 'Consolas', 'Arial', 'Arial Black', 'Impact', 'Times New Roman', 'Helvetica Neue', 'Avenir Next', 'Futura', 'Gill Sans', 'Didot', 'Baskerville', 'Optima', 'Menlo', 'SF Pro Display', 'Inter', 'Roboto'];
let fontCache: string[] | null = null;
export function availableFonts(): string[] {
  if (fontCache) return fontCache;
  const g = document.createElement('canvas').getContext('2d')!;
  const sample = 'mmmmmmmmmlliWW@#0123 Quick Brown';
  const width = (font: string) => {
    g.font = `40px ${font}`;
    return g.measureText(sample).width;
  };
  const base = ['monospace', 'serif', 'sans-serif'].map((f) => [f, width(f)] as const);
  // A font is there if text set in it differs from every generic fallback.
  fontCache = CANDIDATES.filter((name) => base.some(([fb, w]) => width(`"${name}", ${fb}`) !== w));
  return fontCache;
}
function installedFonts() {
  const have = availableFonts();
  return `## Fonts installed on this computer\nUse only these for text boxes and SVG text (anything else falls back to a default and ruins the design): ${have.join(', ')}.\nIn PDFs, text boxes can use any of these too (they're embedded when the PDF is saved).`;
}

// ---------- The user's own guidelines (Settings → AI → Design): they come first and win ----------
// (Audit 2026-12-14: was 150k characters, about 37k tokens re-sent on every step of a design. Past the cap, the rest
// is a list of files to read one at a time with `file`.)
export const MINE_LIMIT = 40_000;
/** The user's guideline files (Markdown / text in their chosen folder, one level of subfolders), joined. */
async function myGuidelineFiles(): Promise<{ name: string; text: string }[]> {
  const dir = String(setting('design.guidelinesFolder') || '').trim();
  if (!dir) return [];
  const out: { name: string; text: string }[] = [];
  const walk = async (d: string, depth: number) => {
    const entries = await api.listDir(d).catch(() => []);
    for (const e of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (e.dir && depth < 1) await walk(e.path, depth + 1);
      else if (!e.dir && /\.(md|markdown|txt)$/i.test(e.name) && e.size < 2_000_000) {
        const f = await api.readFile(e.path).catch(() => null);
        if (f) out.push({ name: e.path.slice(dir.length + 1) || e.name, text: new TextDecoder().decode(f.data) });
      }
    }
  };
  await walk(dir, 0);
  return out;
}
/** The person's own guidelines as text: whole up to the cap, then a list of the files left out. Pure (for the tests). */
export function mineText(style: string, files: { name: string; text: string }[], full: boolean, file?: string, limit = MINE_LIMIT): string {
  if (!style && !files.length) return '';
  const k = (n: number) => `${Math.max(1, Math.round(n / 1000))}k`;
  const cut = (t: string, room: number) => (t.length > room ? `${t.slice(0, room)}\n[cut off after ${k(room)} of ${k(t.length)} characters]` : t);
  const norm = (x: string) => x.trim().toLowerCase().replace(/\\/g, '/');
  if (file) {
    const f = files.find((x) => norm(x.name) === norm(file)) || files.find((x) => norm(x.name).endsWith(norm(file)));
    if (!f) return `No guideline file “${file}”. Files: ${files.map((x) => x.name).join(', ') || 'none'}.`;
    return `### ${f.name}\n${cut(f.text, limit)}`;
  }
  const lines = ['## The user’s own design guidelines (these override everything else in this guide)'];
  if (style) lines.push(`House style: ${style}`);
  if (files.length) {
    const total = files.reduce((n, f) => n + f.text.length, 0);
    const sizes = (list: { name: string; text: string }[]) => list.map((f) => `${f.name} (${k(f.text.length)})`).join(', ');
    if (full || total < 20_000) {
      let used = 0;
      const left: { name: string; text: string }[] = [];
      for (const f of files) {
        const room = limit - used;
        // (A file that doesn't fit whole waits for a call of its own, unless nothing has been shown yet.)
        if (room <= 0 || (f.text.length > room && used > 0)) {
          left.push(f);
          continue;
        }
        lines.push(`### ${f.name}\n${cut(f.text, room)}`);
        used += Math.min(room, f.text.length);
        if (f.text.length > room) left.push(f);
      }
      if (left.length) lines.push(`[Not shown in full (the guidelines are longer than ${k(limit)} characters): ${sizes(left)}. Read one with design_guide {topic: "mine", file: "<name>"} when this job needs it.]`);
    } else lines.push(`Guideline files (${files.length}, ${k(total)} characters): ${sizes(files)}. Read them with design_guide topic "mine" before designing.`);
  }
  return lines.join('\n\n');
}
async function myGuidelines(full: boolean, file?: string): Promise<string> {
  return mineText(String(setting('design.style') || '').trim(), await myGuidelineFiles(), full, file);
}

export const designGuideTool: AssistantTool = {
  name: 'design_guide',
  effect: 'read',
  description: `Professional design knowledge to apply whenever you design or restyle anything visual (flier, poster, slide, title page, handout, social post, infographic, layout of a page). Read "start" first, then only the topics the job needs. Topics: ${Object.entries(DESIGN_TOPICS)
    .map(([k, v]) => `${k} (${v.about})`)
    .join('; ')}.`,
  input_schema: {
    type: 'object',
    properties: {
      topic: { type: 'string', enum: Object.keys(DESIGN_TOPICS) },
      recipe: { type: 'string', description: 'For a vector-* topic: the recipe to read, by its number in that topic’s index ("2.4"; up to 3, separated by commas). Leave out for the index.' },
      file: { type: 'string', description: 'For "mine": one guideline file by name, when the list says it wasn’t shown in full.' }
    },
    required: ['topic']
  },
  run: async ({ topic, recipe, file }) => {
    const t = DESIGN_TOPICS[topic];
    if (!t) throw new Error(`Topics: ${Object.keys(DESIGN_TOPICS).join(', ')}.`);
    if (t.recipes) return recipeText(topic, await t.text(), recipe);
    return t.text(topic === 'mine' && file ? String(file) : undefined);
  }
};
