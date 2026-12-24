// Project templates (2026-12-11): "New project → Social media". The sidebar asks the person for the niche, the platforms,
// the voice, how often to post and the accounts to watch (one short question at a time, ask-in-sidebar), then this
// builds the project from the answers: a description, seeded notes (voice, audience, do and don't), skills written for
// this account (projectSkills.ts: the trend scout from stepSkills.ts, the script writer, the caption writer, the weekly
// review), and four pipelines whose AI boxes run those skills:
//   1. Daily trend scout: every morning, YouTube, Google Trends and the subreddits come in, the trend-scout skill ranks
//      what's rising (named sources, thresholds, JSON out) and the list is saved in Trends.
//   2. Content maker: each new trends file → the script (Claude Opus), a voice-over (ElevenLabs), B-roll clips (Runway),
//      the cut assembled, saved in Ready to post with its script.
//   3. Post scheduler: each new video in Ready to post → its caption (Claude Haiku, per platform) → the post queue at
//      the next free slot. Nothing posts until the person approves it, in Kea or on their phone.
//   4. Weekly stats review: every Monday, the week's numbers → the review skill → the folder's notes (what worked,
//      what to change), so the next scripts and the trend scout use it.
// No generic boxes: plumbing (triggers, saving, the queue) is stock; every judgment is a skill with sources, criteria,
// output and failure handling. Pure: the tests check what it builds.
import { applyChanges, problemsWithFixes, type Change } from '../../packs/pipelines/lib/aiTools';
import { missingForTrends, PLATFORMS, trendSkill, trendSources, type Platform, type TrendBrief } from '../../packs/pipelines/lib/stepSkills';
import { skillPath, skillProblems, skillSlug, SKILLS_DIR } from './projectSkills';
import type { Flow } from '../../packs/pipelines/lib/types';
import { specOf } from '../../packs/pipelines/lib/specs';

export interface SocialAnswers {
  niche: string;
  platforms: Platform[];
  /** How the account sounds ("dry, fast, a little nerdy; never salesy"). */
  voice: string;
  /** Posts a week and when ("3 a week, Mon Wed Fri 18:00"). */
  cadence: string;
  competitors?: string[];
  audience?: string;
  dos?: string[];
  donts?: string[];
  region?: string;
  subreddits?: string[];
  terms?: string[];
  /** The project's name (default: the niche). */
  name?: string;
}

export interface Question {
  key: keyof SocialAnswers;
  question: string;
  choices?: string[];
}
/** What the sidebar still has to ask (in this order), or nothing. Never guessed. */
export function socialQuestions(a: Partial<SocialAnswers>): Question[] {
  const out: Question[] = missingForTrends({ niche: a.niche, platforms: a.platforms }).map((m) => ({ key: m.key, question: m.question, choices: m.choices }));
  if (!String(a.voice || '').trim()) out.push({ key: 'voice', question: 'How should the account sound? A few words on voice and tone (for example: calm and practical, never salesy).', choices: ['Friendly and practical', 'Fast and funny', 'Calm and expert', 'Bold and opinionated'] });
  if (!String(a.cadence || '').trim()) out.push({ key: 'cadence', question: 'How often should it post, and when?', choices: ['3 a week: Mon, Wed, Fri 18:00', 'Every day at 18:00', '5 a week: Mon–Fri 12:00'] });
  if (!a.competitors) out.push({ key: 'competitors', question: 'Which accounts should it watch? Handles or links, or “none”.' });
  return out;
}

const platLabel = (p: Platform) => PLATFORMS.find((x) => x.id === p)?.label || p;
const list = (a?: string[]) => (a || []).map((x) => String(x).trim()).filter(Boolean);
/** "3 a week: Mon, Wed, Fri 18:00" → the slot text the post queue takes ("Mon, Wed, Fri 18:00"). */
export function cadenceSlots(c: string): string {
  const s = String(c || '');
  const time = (/(\d{1,2}:\d{2})/.exec(s) || [])[1] || '18:00';
  if (/every ?day|daily/i.test(s)) return `Daily ${time}`;
  const days = s.match(/\b(mon|tue|wed|thu|fri|sat|sun)[a-z]*\b/gi);
  if (/mon\s*[–-]\s*fri/i.test(s)) return `Mon, Tue, Wed, Thu, Fri ${time}`;
  return `${days?.length ? days.map((d) => d.slice(0, 3)[0].toUpperCase() + d.slice(1, 3).toLowerCase()).join(', ') : 'Mon, Wed, Fri'} ${time}`;
}

/** The project's description, as the folder and every session read it. */
export function socialDescription(a: SocialAnswers): string {
  return `Social media for ${a.niche} on ${a.platforms.map(platLabel).join(', ')}. Voice: ${a.voice}. Posting: ${a.cadence}. Kea finds what's rising every morning, makes short videos from the best ideas, puts them in the post queue for approval, and reviews the numbers every Monday.`.slice(0, 600);
}

/** A note a project starts with. */
export interface Incoming {
  text: string;
  cat?: string;
  until?: string;
  pin?: boolean;
}

/** The notes the folder starts with (the voice, audience, do and don't, cadence, accounts to watch). */
export function socialNotes(a: SocialAnswers): Incoming[] {
  const out: Incoming[] = [
    { text: `Voice and tone: ${a.voice}.`, cat: 'Preferences', pin: true },
    { text: `Posting cadence: ${a.cadence}. Every post waits for approval in the post queue.`, cat: 'Decisions', pin: true },
    { text: `Platforms: ${a.platforms.map(platLabel).join(', ')}.`, cat: 'Decisions' },
    { text: `Audience: ${a.audience || `people interested in ${a.niche}`}.`, cat: 'Facts' }
  ];
  if (list(a.competitors).length) out.push({ text: `Accounts to watch: ${list(a.competitors).join(', ')}.`, cat: 'Facts' });
  for (const d of list(a.dos)) out.push({ text: `Do: ${d}`, cat: 'Preferences' });
  for (const d of list(a.donts)) out.push({ text: `Don't: ${d}`, cat: 'Preferences' });
  if (!list(a.donts).length) out.push({ text: 'Don\'t: make health, money or legal claims, use songs not cleared for business, or post about tragedies.', cat: 'Preferences' });
  return out;
}

const brief = (a: SocialAnswers): TrendBrief => ({ goal: `short videos for a ${a.niche} account`, niche: a.niche, platforms: a.platforms, region: a.region, competitors: list(a.competitors), subreddits: list(a.subreddits), terms: list(a.terms).length ? list(a.terms) : [a.niche], format: 'a 30–45 second vertical video (9:16) with a voice-over and B-roll', count: 5, windowDays: 7 });

export interface SkillFile {
  slug: string;
  text: string;
}
/** The skills written for this account (each a SKILL.md, checked by skillProblems). */
export function socialSkills(a: SocialAnswers): SkillFile[] {
  const plats = a.platforms.map(platLabel).join(', ');
  const scout = trendSkill(brief(a)).replace(/^name: .*$/m, 'name: daily-trend-scout');
  const script = [
    '---',
    'name: script-writer',
    `description: Picks the best trend from today's trend list and writes one 30–45 second voice-over script with B-roll notes for a ${a.niche} account on ${plats}, in the account's voice.`,
    '---',
    `# Write the script: ${a.niche}`,
    '',
    `You write short vertical videos (9:16, 30–45 seconds, about 85–110 spoken words) for a ${plats} account about **${a.niche}**. Voice: ${a.voice}. The folder's notes (voice, audience, do and don't, what worked last week) come first: follow them over your own habits.`,
    '',
    '## Steps',
    '1. Read the trend list that came in (JSON: trends[] with trend, angle, hook, score, evidence). Pick the highest-scoring trend that fits the notes and wasn’t used in the last 30 days (the scripts in “Ready to post” show what was).',
    '2. Hook (first 2 seconds, under 12 words): a surprising claim, a question or a before/after drawn from the trend’s evidence. No “Hey guys”, no greeting.',
    '3. Body: 3 beats, one idea each, each 1–2 short sentences a person can say in one breath. Concrete numbers, names and steps from the evidence; nothing invented.',
    '4. Payoff and call to action: one line that pays off the hook, then one soft call to action that fits the platform (save it, follow for the next one). Never “link in bio” unless the notes say there is one.',
    '5. Under each line, a B-roll note in square brackets saying what is on screen: [B-roll: close-up of …]. Real, filmable or generatable shots; no text-heavy shots; no real private people.',
    '',
    '## What counts as a good script',
    '- 85–110 spoken words; read aloud it lands between 30 and 45 seconds.',
    '- Every factual line traces back to the trend’s evidence; numbers keep their units and dates.',
    '- Sounds like the voice in the notes; plain words; sentences under 15 words.',
    '- Leave out: medical, money or legal advice, brand names the account has no right to use, songs, and anything in the notes’ “Don’t” list.',
    '',
    '## Output',
    'Plain text only, in this order: the title line “Title: …”, a blank line, then the script: each spoken line followed by its [B-roll: …] note on the next line. Nothing else (no preamble, no notes to the editor).',
    '',
    '## When something is missing or fails',
    '- The trend list is empty or has `too_few: true` with nothing usable: write nothing but the line “No usable trend today.” so the pipeline stops cleanly.',
    '- Evidence too thin to support a claim: drop that claim; never fill it from memory.',
    '- Every trend was used in the last 30 days: pick the highest-scoring one with a new angle and say the new angle in the title.'
  ].join('\n');
  const caption = [
    '---',
    'name: caption-writer',
    `description: Writes the caption and hashtags for one finished ${a.niche} video, per platform (${plats}), from its script, in the account's voice.`,
    '---',
    `# Write the caption: ${a.niche}`,
    '',
    `Voice: ${a.voice}. The folder's notes come first.`,
    '',
    '## Steps',
    '1. Read the script saved beside the video (the .md file from the same day in “Ready to post”): its title, hook and payoff.',
    '2. First line: restate the hook in under 90 characters, in different words from the spoken hook.',
    '3. One or two lines of value from the script (the key number or step), then one call to action that matches the script’s.',
    ...a.platforms.map((p) => `4. ${platLabel(p)}: ${p === 'tiktok' ? '3–5 hashtags (one broad, the rest specific to the niche), under 150 characters before the hashtags.' : p === 'instagram' ? 'up to 5 specific hashtags at the end, a line break before them; under 300 characters before them.' : p === 'youtube' ? 'a title under 70 characters ending in #Shorts, and a one-line description.' : p === 'x' ? 'under 260 characters including at most 2 hashtags.' : 'the platform’s usual length; at most 3 hashtags.'}`),
    '',
    '## Rules',
    '- No hashtags that aren’t about the niche or the video; no banned or spammy tags (#fyp alone, #follow4follow).',
    '- No claims the script doesn’t make; no emojis unless the notes allow them (then at most 2).',
    '',
    '## Output',
    'Plain text: the caption exactly as it should be posted (hashtags included). For YouTube, the title on the first line.',
    '',
    '## When something is missing',
    '- No script beside the video: write a caption from the video’s file name only if it states the topic clearly; otherwise write “Caption needed: no script found.” so the post waits in the queue for the person.'
  ].join('\n');
  const review = [
    '---',
    'name: weekly-stats-review',
    `description: Reviews the last 7 days of posts for the ${a.niche} account on ${plats} and turns what worked and what didn't into short notes for the folder and concrete changes for the next week's scripts and trend scouting.`,
    '---',
    `# Weekly stats review: ${a.niche}`,
    '',
    '## Steps',
    '1. Read the posts that came in (Social stats: one item per post with its platform, postedAt, caption, url, views, likes, comments, shares and newest comments). Add up the totals per platform yourself.',
    '2. Rate each post: engagement = (likes + comments + shares) / views. Rank by views, then by engagement.',
    '3. Compare with last week’s notes in the folder (the notes Kea gives you): did the changes they asked for help?',
    '4. Find the patterns behind the top 3 and bottom 3: hook type, topic, length, posting time, platform.',
    '',
    '## What counts',
    '- A pattern needs at least 2 posts behind it; one post is an anecdote, not a pattern.',
    '- Under 500 views on a platform for the whole week: say the numbers are too small to judge and only note that.',
    '- Never blame or praise the trend scout for a topic without checking the post used that topic.',
    '',
    '## Output',
    'JSON only: { "summary": "3 sentences for the owner", "notes": [ { "text": "one self-contained sentence", "category": "decisions" | "preferences" | "facts", "replaces": "part of an older note it updates (optional)" } ], "skill_changes": [ { "skill": "daily-trend-scout" | "script-writer" | "caption-writer", "change": "the exact rule to add or change" } ] }',
    '- 2 to 6 notes, each specific (“Hooks that open with a number got 2.1× the views of questions (4 posts each)”), never generic (“post good content”).',
    '- skill_changes only when a pattern clearly calls for one; at most 3.',
    '',
    '## When the stats are missing or fail',
    '- No stats came in (the service is down or not connected): return { "summary": "No stats this week: <the reason given>", "notes": [], "skill_changes": [] }.',
    '- A post without numbers yet (posted under 24 hours ago): leave it out and say so in the summary.'
  ].join('\n');
  return [
    { slug: 'daily-trend-scout', text: scout },
    { slug: 'script-writer', text: script },
    { slug: 'caption-writer', text: caption },
    { slug: 'weekly-stats-review', text: review }
  ];
}

export interface PipelinePlan {
  name: string;
  /** Its file inside the project folder (pipelines\<name>.keaflow). */
  rel: string;
  description: string;
  changes: Change[];
}
const rel = (slug: string) => `${SKILLS_DIR}\\${slug}\\SKILL.md`;
/** The four pipelines, as builder changes (applied and checked by buildFlow). `folder`: the project folder. */
/** The format each platform's videos go up as (socialSpecs.ts SOCIAL_PLATFORMS ids). */
const POST_FORMAT: Partial<Record<Platform, string>> = { youtube: 'short', tiktok: 'video', instagram: 'reel', facebook: 'reel', threads: 'post', linkedin: 'post', x: 'post' };
/** The chosen platforms Kea can post to (Reddit and Pinterest are research sources only). */
export const postable = (ps: Platform[]) => ps.filter((p) => !!POST_FORMAT[p]);

export function socialPipelines(a: SocialAnswers, folder: string): PipelinePlan[] {
  const trends = `${folder.replace(/[\\/]+$/, '')}\\Trends`;
  const ready = `${folder.replace(/[\\/]+$/, '')}\\Ready to post`;
  const sources = trendSources(brief(a)).filter((s) => s.step);
  const srcIds = sources.map((s) => `src_${s.id.replace(/[^a-z0-9]+/g, '_')}`);
  const scout: Change[] = [
    { op: 'add', id: 'every_morning', type: 'schedule', title: 'Every morning', config: { every: 'day', at: '07:00' } },
    ...sources.map((s, i) => ({ op: 'add', id: srcIds[i], type: s.step!.type, title: s.step!.title, config: s.step!.config, after: 'every_morning' }) as Change),
    { op: 'add', id: 'find_trends', type: 'skill', title: 'Find trends', config: { file: rel('daily-trend-scout'), task: 'Rank today’s trends from what came in and from the sources the skill names.', web: true, model: 'claude-opus-5-5' }, after: srcIds[0] || 'every_morning' },
    ...srcIds.slice(1).map((id) => ({ op: 'connect', from: id, to: 'find_trends' }) as Change),
    { op: 'add', id: 'save_trends', type: 'save', title: 'Save to Trends', config: { folder: trends, textName: 'Trends {{ $today }}' }, after: 'find_trends' },
    { op: 'settings', daily_spend: 2 }
  ];
  const maker: Change[] = [
    { op: 'add', id: 'new_trends', type: 'folder', title: 'New trends file', config: { folder: trends, kinds: 'md' } },
    { op: 'add', id: 'write_script', type: 'skill', title: 'Write the script', config: { file: rel('script-writer'), task: 'Today’s trend list: {{ $text }}', model: 'claude-opus-5-5' }, after: 'new_trends' },
    { op: 'add', id: 'voice', type: 'gen-voice', title: 'Voice-over', config: { provider: 'elevenlabs', text: '{{ $text }}', spokenOnly: true, maxSpend: 1 }, after: 'write_script' },
    { op: 'add', id: 'broll', type: 'gen-video', title: 'B-roll clips', config: { provider: 'runway', prompt: 'Vertical B-roll for these [B-roll: …] notes, one clip per note, no text on screen: {{ $node["write_script"].text }}', aspect: '9:16', seconds: 5, maxSpend: 3 }, after: 'write_script' },
    { op: 'add', id: 'assemble', type: 'gen-assemble', title: 'Assemble the video', config: { aspect: '9:16', captions: true, export: true, exportAs: 'mp4', platforms: a.platforms.join(',') || 'auto' }, after: 'voice' },
    { op: 'connect', from: 'broll', to: 'assemble' },
    { op: 'add', id: 'save_video', type: 'save', title: 'Save to Ready to post', config: { folder: ready }, after: 'assemble' },
    { op: 'add', id: 'save_script', type: 'save', title: 'Save the script', config: { folder: ready, textName: 'Script {{ $today }}' }, after: 'write_script' },
    { op: 'settings', daily_spend: 6 }
  ];
  const scheduler: Change[] = [
    { op: 'add', id: 'new_video', type: 'folder', title: 'New video ready', config: { folder: ready, kinds: 'mp4' } },
    { op: 'add', id: 'caption', type: 'skill', title: 'Write the caption', config: { file: rel('caption-writer'), task: 'The video: {{ $json.path }}. Its script is the newest Script .md in the same folder.', model: 'claude-haiku-5-5', passInputs: true }, after: 'new_video' },
    // (One "Post to social media" step per platform Kea posts to, each at the next free posting time; every post waits in
    // the post queue for the person's Approve, in Kea or on the phone.)
    ...postable(a.platforms).map((pl): Change => ({ op: 'add', id: `post_${pl}`, type: 'social-post', title: `Queue for ${platLabel(pl)}`, config: { platform: pl, format: POST_FORMAT[pl] || 'post', caption: '{{ $text }}', title: '{{ $json.title }}', media: 'files', when: 'slots', slots: cadenceSlots(a.cadence) }, after: 'caption' })),
    { op: 'settings', daily_spend: 1 }
  ];
  const review: Change[] = [
    { op: 'add', id: 'every_monday', type: 'schedule', title: 'Every Monday', config: { every: 'week', atWeek: '08:00', days: 'Mon' } },
    { op: 'add', id: 'stats', type: 'social-stats', title: 'Last week’s posts and numbers', config: { days: 7 }, after: 'every_monday' },
    { op: 'add', id: 'review', type: 'skill', title: 'Review the week', config: { file: rel('weekly-stats-review'), task: 'The items that come in are last week’s posts, one each, with their views, likes, comments, shares and newest comments.', model: 'claude-opus-5-5' }, after: 'stats' },
    { op: 'add', id: 'keep_notes', type: 'notes-update', title: 'Update the folder’s notes', config: { field: 'notes' }, after: 'review' },
    { op: 'add', id: 'tell_me', type: 'notify', title: 'Tell me', config: { title: 'Your weekly review is ready', message: 'The folder’s notes were updated from last week’s numbers.' }, after: 'keep_notes' },
    { op: 'settings', daily_spend: 1 }
  ];
  return [
    { name: 'Daily trend scout', rel: 'pipelines\\Daily trend scout.keaflow', description: 'Every morning: what’s rising in the niche, ranked with evidence.', changes: scout },
    { name: 'Content maker', rel: 'pipelines\\Content maker.keaflow', description: 'Each trends file: a script, voice-over, B-roll and the finished video.', changes: maker },
    { name: 'Post scheduler', rel: 'pipelines\\Post scheduler.keaflow', description: 'Each finished video: its caption, then the post queue for approval.', changes: scheduler },
    { name: 'Weekly stats review', rel: 'pipelines\\Weekly stats review.keaflow', description: 'Every Monday: last week’s numbers into the folder’s notes.', changes: review }
  ];
}

/** A pipeline built from changes, with the builder's own checks (the same as pipeline_apply_changes). */
export function buildFlow(name: string, changes: Change[]): { flow: Flow; problems: string[] } {
  const { flow } = applyChanges({ v: 1, name, nodes: [], edges: [] }, [...changes, { op: 'layout' } as Change]);
  const out = withPhoneApprovals({ ...flow, name }, changes);
  return { flow: out, problems: problemsWithFixes(out).filter((p) => p.startsWith('ERROR')) };
}

/**
 * Every approval a built project asks for also goes to the person's phone ("Ask me on my phone", phoneApproval.ts): an
 * Approve checkpoint, and each step that asks before it sends. Only where the step has that setting, and not where the
 * plan turned it off itself.
 */
export function withPhoneApprovals(flow: Flow, changes: Change[] = []): Flow {
  const off = new Set(changes.filter((c) => c && (c.config as any)?.askPhone === false).map((c) => String(c.id ?? c.node)));
  return {
    ...flow,
    nodes: flow.nodes.map((n) => {
      const fields = specOf(n.type)?.fields || [];
      if (off.has(n.id) || !fields.some((f) => f.key === 'askPhone')) return n;
      const asks = n.type === 'checkpoint' ? n.config?.mode === 'approve' : fields.some((f) => f.key === 'askFirst') && n.config?.askFirst !== false;
      return asks && n.config?.askPhone !== true ? { ...n, config: { ...n.config, askPhone: true } } : n;
    })
  };
}

/** Everything a project starts with, as files and notes (written by projectBuild.ts). */
export interface ProjectPlan {
  name: string;
  description: string;
  notes: Incoming[];
  skills: SkillFile[];
  pipelines: PipelinePlan[];
  /** The model its Claude Code sessions use. */
  model?: string;
}
export function socialPlan(a: SocialAnswers, folder: string): ProjectPlan {
  return { name: a.name || `${a.niche[0].toUpperCase()}${a.niche.slice(1)} social`, description: socialDescription(a), notes: socialNotes(a), skills: socialSkills(a), pipelines: socialPipelines(a, folder), model: 'opus' };
}

/** Every problem with a plan before anything is written (skills that aren't specific, pipelines that can't run). */
export function planProblems(p: ProjectPlan): string[] {
  const out: string[] = [];
  for (const s of p.skills) {
    if (skillSlug(s.slug) !== s.slug) out.push(`Skill “${s.slug}”: its name must be lower case words joined by "-" (“${skillSlug(s.slug)}”).`);
    for (const x of skillProblems(s.text)) out.push(`Skill “${s.slug}”: ${x}`);
  }
  for (const pl of p.pipelines) {
    try {
      const b = buildFlow(pl.name, pl.changes);
      for (const x of b.problems) out.push(`Pipeline “${pl.name}”: ${x}`);
      for (const n of b.flow.nodes)
        if (n.type === 'skill') {
          const slug = String(n.config.file || '').split(/[\\/]/).slice(-2, -1)[0];
          if (!p.skills.some((s) => s.slug === slug)) out.push(`Pipeline “${pl.name}”: “${n.title}” runs a skill “${slug}” that the plan doesn’t write.`);
        }
    } catch (e: any) {
      out.push(`Pipeline “${pl.name}”: ${String(e?.message || e)}`);
    }
  }
  return out;
}
export { skillPath };
