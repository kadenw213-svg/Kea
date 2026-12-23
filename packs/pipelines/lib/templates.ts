// Pipelines: the launch templates (Kea P9), from the research (research/2026-12-04-pipelines-n8n.md §5.4): the 12
// launch ones (5 for creators, 4 for business, 3 for school) plus three with Generate steps (P7, Kea 0.136). Each one is a real pipeline that runs as it is (press Run: it asks for
// what it needs), with a one-line description, a sample input and an icon for its card in the template gallery
// (packs/pipelines/ui/flow/TemplateGallery.tsx: Studio, and a new pipeline's empty canvas). Pure, so the tests load and validate
// every one.
//
// Three of them were made earlier and live where their steps are: "Video → TikTok edit" and "Scripts → record → edit"
// (format.ts) and "Content ideas" (webSpecs.ts). This adds their cards' details and the other nine.
import type { Flow, FlowNode } from './types';
import { defaultConfig } from './specs';
import { TEMPLATES, type Template } from './format';
import './webSpecs';
import './triggerSpecs';
import './genSpecs';
import './nodes/compare';
import './nodes/task';
import './schoolSpecs';
import { BUSINESS_TEMPLATES } from './templatesBiz';

const node = (id: string, type: string, title: string, x: number, y: number, config: Record<string, any> = {}): FlowNode => ({ id, type, title, x, y, config: { ...defaultConfig(type), ...config } });
const chain = (...ids: string[]) => ids.slice(1).map((to, i) => ({ from: ids[i], to }));
const flow = (name: string, nodes: FlowNode[], edges: Flow['edges']): Flow => ({ v: 1, name, nodes, edges });

export const AUDIENCES: { id: NonNullable<Template['audience']>; label: string }[] = [
  { id: 'creator', label: 'For creators' },
  { id: 'business', label: 'For business' },
  { id: 'school', label: 'For school' }
];

/** The cards of the templates made elsewhere. */
const EARLIER: Record<string, Pick<Template, 'audience' | 'icon' | 'sample'>> = {
  'video-tiktok': { audience: 'creator', icon: 'Clapperboard', sample: 'A 1–3 minute video of you talking to the camera.' },
  'scripts-record-edit': { audience: 'creator', icon: 'Video', sample: 'Type a topic, for example “Our new summer smoothie menu”.' },
  'creator-tiktok': { audience: 'creator', icon: 'Clapperboard', sample: 'Type a topic, for example “3 ways to keep basil alive”. Needs your ElevenLabs and image provider keys (Settings → Connections).' },
  'content-ideas': { audience: 'creator', icon: 'Lightbulb', sample: 'Nothing to type: it reads today’s trending searches and r/videography (change the subreddit in its step).' }
};

const NEW: Template[] = [
  // ---------- Creators ----------
  {
    id: 'one-video-three-platforms',
    name: 'One video, three platforms',
    what: 'Pick a video; the AI makes three versions at once: a TikTok, an Instagram Reel and a YouTube Short, each with that platform’s length, framing and captions. All three are saved.',
    audience: 'creator',
    icon: 'Layers',
    sample: 'A finished horizontal video, 1–5 minutes.',
    make: () =>
      flow(
        'One video, three platforms',
        [
          node('n1', 'input', 'Your video', 80, 160, { mode: 'file' }),
          node('n2', 'ai', 'Make it for each platform', 380, 160, {
            prompt: 'Make this video a TikTok: 9:16 framing that follows the speaker, at most 60 seconds (keep the strongest part), captions that highlight each word, a hook title in the first 2 seconds. Save the video project.',
            variants: {
              count: 3,
              vary: ['prompt'],
              rows: [
                { label: 'TikTok', set: { prompt: 'Make this video a TikTok: 9:16 framing that follows the speaker, at most 60 seconds (keep the strongest part), captions that highlight each word, a hook title in the first 2 seconds. Name the project “TikTok”. Save the video project.' } },
                { label: 'Instagram Reel', set: { prompt: 'Make this video an Instagram Reel: 9:16 framing, at most 90 seconds, clean captions near the middle of the frame (clear of Instagram’s buttons), a short title card. Name the project “Reel”. Save the video project.' } },
                { label: 'YouTube Short', set: { prompt: 'Make this video a YouTube Short: 9:16 framing, under 60 seconds, bold captions, the hook said in the first second. Name the project “Short”. Save the video project.' } }
              ],
              parallel: 1,
              cap: 3
            }
          }),
          node('n3', 'save', 'Save all three', 680, 160, {})
        ],
        chain('n1', 'n2', 'n3')
      )
  },
  {
    id: 'captions-post-text',
    name: 'Captions and post text',
    what: 'Pick a video; the AI writes its captions, a post caption and hashtags into one document, ready to copy into your post.',
    audience: 'creator',
    icon: 'Captions',
    sample: 'A short video with talking in it.',
    make: () =>
      flow(
        'Captions and post text',
        [
          node('n1', 'input', 'Your video', 80, 160, { mode: 'file' }),
          node('n2', 'ai', 'Write captions and post text', 380, 160, {
            prompt: 'Index this video to get what is said. Then make one document with: 1. the captions, one line per phrase with its time; 2. a post caption (2–3 sentences, a hook first); 3. ten hashtags that fit. Save the document.'
          }),
          node('n3', 'save', 'Save it', 680, 160, {})
        ],
        chain('n1', 'n2', 'n3')
      )
  },
  // ---------- Business ----------
  // (Form → reply and log, Invoice PDFs → spreadsheet and Who hasn’t sent availability are in templatesBiz.ts, on
  // real steps.)
  {
    id: 'weekly-report',
    name: 'Weekly report',
    what: 'Pick this week’s spreadsheet; the AI writes a one-page report (totals, what changed, three things to look at), saves it as a PDF and tells you it’s ready. Add a Schedule start to run it every Monday.',
    audience: 'business',
    icon: 'FileBarChart',
    sample: 'A spreadsheet of this week’s sales or sign-ups.',
    make: () =>
      flow(
        'Weekly report',
        [
          node('n1', 'input', 'This week’s spreadsheet', 80, 160, { mode: 'file' }),
          node('n2', 'ai', 'Write the report', 360, 160, {
            prompt: 'Read this spreadsheet. Write a one-page report document: the week’s totals, what went up or down and by how much, and three things worth looking at, in plain words. Export it as a PDF and save both.'
          }),
          node('n3', 'save', 'Save the report', 640, 160, {}),
          node('n4', 'notify', 'Tell me', 920, 160, { title: 'Weekly report', message: 'This week’s report is ready.' })
        ],
        chain('n1', 'n2', 'n3', 'n4')
      )
  },
  // ---------- School ----------
  {
    id: 'lecture-notes-cards',
    name: 'Lecture recording → notes and flashcards',
    what: 'Pick a lecture recording; the AI writes notes from what was said, then 15 flashcards from the notes. Both are saved.',
    audience: 'school',
    icon: 'GraduationCap',
    sample: 'A recording of a lecture (video or audio).',
    make: () =>
      flow(
        'Lecture → notes and flashcards',
        [
          node('n1', 'input', 'Lecture recording', 80, 160, { mode: 'file' }),
          node('n2', 'ai', 'Write the notes', 360, 160, { prompt: 'Index this recording to get what was said. Write clear notes as a document: the main ideas under headings, key terms with short definitions, and anything the lecturer said would be on a test. Save it.' }),
          node('n3', 'ai', 'Make flashcards', 640, 260, { prompt: 'From these notes, make 15 flashcards in a document: a question on one line and its answer on the next, one card per paragraph. Save it.' }),
          node('n4', 'save', 'Save both', 920, 160, {})
        ],
        [...chain('n1', 'n2', 'n3', 'n4'), { from: 'n2', to: 'n4' }]
      )
  },
  {
    id: 'readings-summary',
    name: 'Readings → summaries',
    what: 'Pick your readings (PDFs); the AI summarizes each one: 5 key points, the terms to know and 3 questions to think about.',
    audience: 'school',
    icon: 'BookOpen',
    sample: 'One or two PDF readings from a class.',
    make: () =>
      flow(
        'Readings → summaries',
        [
          node('n1', 'input', 'Your readings', 80, 160, { mode: 'file' }),
          node('n2', 'ai', 'Summarize each reading', 360, 160, { each: true, prompt: 'Summarize this reading in a document: 5 key points, the terms to know with one-line definitions, and 3 questions to think about. Save it.' }),
          node('n3', 'save', 'Save the summaries', 640, 160, {})
        ],
        chain('n1', 'n2', 'n3')
      )
  },
  {
    id: 'essay-feedback',
    name: 'Essay feedback before it’s due',
    what: 'Two days before a paper is due, the AI reads your draft against the assignment and rubric and tells you what to fix. You get a notification when it’s ready.',
    audience: 'school',
    icon: 'PenLine',
    sample: 'Press Run to try it with an example assignment; it runs by itself when your classes have a paper due.',
    make: () =>
      flow(
        'Essay feedback before it’s due',
        [
          node('n1', 'school', 'A paper is due in 2 days', 80, 160, { event: 'due', hours: 48 }),
          node('n2', 'ai', 'Read my draft and give feedback', 380, 160, {
            prompt: 'The assignment “{{ $json.title }}” for {{ $json.class }} is due soon. Find my draft for it in that class’s folder, read it with the assignment instructions and rubric, and write feedback as a document: what works, the 3 most important things to fix (with where), and a grade estimate against the rubric. Don’t rewrite the paper. Save the document.'
          }),
          node('n3', 'notify', 'Tell me', 680, 160, { title: 'Feedback on your draft', message: 'Feedback on your draft for {{ $node["n1"].json.title }} is ready.' })
        ],
        chain('n1', 'n2', 'n3')
      )
  },
  // (Kea 0.143: from what the class site sends. Each one drafts or tells; nothing goes out without the person.)
  {
    id: 'class-email-draft',
    name: 'Class email → draft to myself',
    what: 'When a message comes in on your class site, the AI rewrites it your way (what to do and by when, first) and saves it as a draft email to yourself in Gmail. Change the AI step’s guidelines to make it yours.',
    audience: 'school',
    icon: 'MailPlus',
    sample: 'Press Run to try it with an example message; switch it on and it runs for each new class-site message. Needs Google connected (Settings → Google account).',
    make: () =>
      flow(
        'Class email → draft to myself',
        [
          node('n1', 'school', 'A class message comes in', 80, 160, { event: 'message' }),
          node('n2', 'ai-write', 'Rewrite it my way', 380, 160, {
            instructions:
              'Rewrite this message from my class {{ $json.class }} as a short email to myself.\nSubject: {{ $json.subject }}\nFrom: {{ $json.from }}\nMessage:\n{{ $json.body }}\n\nMy guidelines (change these to yours):\n- Start with what I need to do and by when, as a short list.\n- Then the rest in two or three sentences.\n- Keep every date, time, room and link exactly as written.\n- No greeting or sign-off.',
            tone: 'direct',
            length: 'short'
          }),
          node('n3', 'email', 'Draft it to me', 680, 160, {
            to: 'me',
            subject: '[{{ $node["n1"].json.class }}] {{ $node["n1"].json.subject }}',
            body: '{{ $text }}\n\nFrom {{ $node["n1"].json.from }} on your class site: {{ $node["n1"].json.link }}',
            draft: true
          })
        ],
        chain('n1', 'n2', 'n3')
      )
  },
  {
    id: 'week-plan-email',
    name: 'My week in class → plan in my inbox',
    what: 'Every Monday morning, Kea reads this week’s work from all your classes and the AI writes a day-by-day plan, saved as a draft email to yourself.',
    audience: 'school',
    icon: 'CalendarCheck',
    sample: 'Press Run to try it with this week’s work; switch it on for every Monday at 7:00. Needs Google connected (Settings → Google account).',
    make: () =>
      flow(
        'My week in class → plan in my inbox',
        [
          node('n1', 'schedule', 'Every Monday at 7:00', 80, 160, { every: 'week', days: 'Mon', atWeek: '07:00' }),
          node('n2', 'school-work', 'This week’s work', 360, 160, { range: 'week', include: 'due', one: true }),
          node('n3', 'ai-write', 'Plan my week', 640, 160, {
            instructions: 'Here is everything due this week across my classes:\n{{ $text }}\n\nWrite a day-by-day plan for Monday to Sunday: what to work on each day so nothing is rushed, the hardest things earlier, and each due time where it falls. Short lines, one day per heading.',
            tone: 'direct',
            length: 'medium'
          }),
          node('n4', 'email', 'Draft it to me', 920, 160, { to: 'me', subject: 'My week: {{ $node["n2"].json.count }} things due', body: '{{ $text }}', draft: true })
        ],
        chain('n1', 'n2', 'n3', 'n4')
      )
  },
  {
    id: 'announcement-todos',
    name: 'Announcement → what I need to do',
    what: 'When an instructor posts an announcement, the AI pulls out the dates, deadlines and anything you need to do, and Kea tells you in a notification.',
    audience: 'school',
    icon: 'Megaphone',
    sample: 'Press Run to try it with an example announcement; switch it on and it runs for each new one.',
    make: () =>
      flow(
        'Announcement → what I need to do',
        [
          node('n1', 'school', 'An announcement is posted', 80, 160, { event: 'announcement' }),
          node('n2', 'ai-summarize', 'What do I need to do?', 380, 160, { style: 'bullets', focus: 'dates, deadlines, changes and anything the student must do', source: '{{ $json.title }}\n{{ $json.body }}' }),
          node('n3', 'notify', 'Tell me', 680, 160, { title: '{{ $node["n1"].json.class }}: {{ $node["n1"].json.title }}', message: '{{ $text }}' })
        ],
        chain('n1', 'n2', 'n3')
      )
  }
];

/** Templates with Generate steps (phase P7, Kea 0.136): they run on the person's own provider keys. */
const GENERATED: Template[] = [
  {
    id: 'product-photo-ads',
    name: 'Product ad pictures',
    what: 'Describe your product; your image provider makes it in three styles at once, you pick the one you like, and the AI writes the post text for it.',
    audience: 'business',
    icon: 'ImagePlus',
    sample: 'Type “A tall iced mango smoothie in a glass with a paper straw”. Needs your image provider key (Settings → Connections).',
    make: () =>
      flow(
        'Product ad pictures',
        [
          node('n1', 'input', 'Your product', 80, 160, { mode: 'text', text: '' }),
          node('n2', 'gen-image', 'Make the picture', 360, 160, {
            provider: 'openai',
            prompt: '{{ $text }}, product photo',
            aspect: '1:1',
            quality: 'low',
            variants: {
              count: 3,
              vary: ['prompt'],
              rows: [
                { label: 'Bright studio', set: { prompt: '{{ $text }}, bright studio product photo, white background, soft shadow' } },
                { label: 'Lifestyle', set: { prompt: '{{ $text }}, lifestyle photo on a sunny café table, natural light' } },
                { label: 'Bold colour', set: { prompt: '{{ $text }}, bold flat colour background, graphic poster style, no text' } }
              ],
              parallel: 3,
              cap: 2
            }
          }),
          node('n3', 'compare', 'Pick a picture', 640, 160, { mode: 'person', message: 'Pick the picture to use.' }),
          node('n4', 'ai', 'Write the post text', 920, 160, { prompt: 'Write a short social post (2 sentences and 5 hashtags) to go with this product picture of: {{ $node["n1"].text }}. Answer with the post only.' }),
          node('n5', 'save', 'Save them', 1200, 160, {})
        ],
        [...chain('n1', 'n2', 'n3', 'n4', 'n5'), { from: 'n3', to: 'n5' }]
      )
  },
  {
    id: 'study-podcast',
    name: 'Notes → study podcast',
    what: 'Pick your class notes; the AI writes a short spoken review of them, and your voice provider reads it into an audio file to listen to on the go.',
    audience: 'school',
    icon: 'Mic',
    sample: 'A document of class notes. Needs your ElevenLabs or OpenAI key (Settings → Connections).',
    make: () =>
      flow(
        'Notes → study podcast',
        [
          node('n1', 'input', 'Your notes', 80, 160, { mode: 'file' }),
          node('n2', 'ai', 'Write the review', 360, 160, { prompt: 'Read these notes and write a 3-minute spoken review of them, like a friendly tutor: the main ideas in order, a memory trick for the hardest one, and three quick questions with their answers at the end. Answer with the spoken text only, no headings.' }),
          node('n3', 'gen-voice', 'Read it aloud', 640, 160, { provider: 'elevenlabs', text: '{{ $text }}' }),
          node('n4', 'save', 'Save the audio', 920, 160, {})
        ],
        chain('n1', 'n2', 'n3', 'n4')
      )
  }
];
for (const t of GENERATED) NEW.push(t);
// The business templates on real steps (Kea biz2), first in the business group.
NEW.splice(NEW.findIndex((t) => t.audience === 'business'), 0, ...BUSINESS_TEMPLATES);

for (const t of TEMPLATES) Object.assign(t, EARLIER[t.id] || {});
for (const t of NEW) if (!TEMPLATES.some((x) => x.id === t.id)) TEMPLATES.push(t);

/** The templates for one audience, in gallery order. */
export const templatesFor = (audience: Template['audience']) => TEMPLATES.filter((t) => (t.audience || 'creator') === audience);

/** Templates matching a search (name, description, sample). */
export function searchTemplates(q: string): Template[] {
  const words = String(q || '').toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [...TEMPLATES];
  return TEMPLATES.filter((t) => {
    const hay = `${t.name} ${t.what} ${t.sample || ''} ${AUDIENCES.find((a) => a.id === t.audience)?.label || ''}`.toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}

export { TEMPLATES };
