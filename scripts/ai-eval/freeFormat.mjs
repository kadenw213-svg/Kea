// Kea 0.151, free format with the quality floor, end to end with real AI text on the owner's Claude plan (claude -p,
// no API key, as adsRun.mjs) and stand-in media:
//   research notes (stand-in text) → AI: guidelines → Direct a video's storyboard (guidelines + format notes) → the
//   script check → the cut in the storyboard's own style → a real export in Kea's editor → the floor measured;
// plus three very different briefs with their own guidelines. For each, rule checks that the storyboard and the cut
// follow the guidelines (not a preset), and the floor's measurements on the exported file. Every AI call's tokens are
// logged. Writes results.json, usage.json and report.md to --out (default %LOCALAPPDATA%\KeaBuild\free-format\ai-run).
//   node scripts/ai-eval/freeFormat.mjs [--out <folder>] [--model sonnet] [--only A,B]
import { outPath } from '../harnessOut.cjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { claudeText, LimitError } from './adsRun.mjs';
import { caseFrom, director, floorChecks, runCases } from '../../test/video/freeRun.mjs';

const arg = (k, d) => {
  const i = process.argv.indexOf(`--${k}`);
  return i > 0 ? process.argv[i + 1] : d;
};
const OUT = outPath(arg('out', path.join(process.env.LOCALAPPDATA || os.tmpdir(), 'KeaBuild', 'free-format', 'ai-run')), '--out');
const MODEL = arg('model', 'sonnet');
const ONLY = arg('only', '');
// --reuse <folder>: the storyboards an earlier run wrote (no AI calls): re-export and re-measure only.
const REUSE = arg('reuse', '');

const NOTES = `Research notes (stand-in):
- Trending now on TikTok and Reels in home and kitchen: lo-fi POV morning-routine videos, slow push-ins, handwritten captions, ambient room sound, no voice-over hype.
- Best-selling home products in the last 90 days: simple, tactile, shown in real homes by real hands; reviews praise "calm" and "a small ritual".
- Weak performers: fast cuts, stock-model smiles, big discount banners, shouty text.`;

const CASES = [
  {
    id: 'A',
    name: 'A research-led POV (9:16)',
    research: true,
    brief: 'A 20-second vertical video for Hearth & Hum, a ceramic pour-over coffee set, for people who work from home.',
    format: 'video',
    aspect: '9:16',
    seconds: 20,
    platforms: ['tiktok', 'reels'],
    formatNotes: NOTES,
    follows: (sb, st) => [
      ['no preset', !sb.preset],
      ['slow pace (the AI’s edit or long shots)', sb.edit?.pace === 'slow' || st.preset.shot.median >= 3],
      ['handwritten text', st.preset.text?.font === 'Segoe Print' || st.preset.text?.font === 'Ink Free'],
      ['slow push-ins', st.preset.push > 100 || sb.shots.filter((s) => /push/i.test(s.camera)).length >= Math.ceil(sb.shots.length / 2)],
      ['a POV structure', /pov|point of view|first[- ]person/i.test(`${sb.structure} ${sb.treatment} ${sb.logline}`)],
      ['lo-fi music', /lo-?fi/i.test(sb.music.prompt)],
      ['no discount banner', !/%|off\b|sale/i.test(`${sb.endCard?.offer || ''} ${sb.shots.map((s) => s.onscreen?.text || '').join(' ')}`)]
    ]
  },
  {
    id: 'B',
    name: 'B LinkedIn explainer (16:9)',
    brief: 'A 35-second LinkedIn video for Ledgerly, payroll software for small nonprofits. The point: it files the quarterly payroll forms automatically and shows every number before you approve. Offer: the first month free.',
    format: 'ad',
    aspect: '16:9',
    seconds: 35,
    platforms: ['linkedin', 'youtube'],
    guidelines: 'Credible and calm. Real office moments, no stock-photo smiles. Serif titles, a plain-spoken voice-over, soft dissolves between scenes, light acoustic music without vocals, end on a simple card with the offer.',
    follows: (sb, st) => [
      ['no preset', !sb.preset],
      ['serif titles', st.preset.text?.font === 'Georgia'],
      ['dissolves', st.preset.transitions.allowed.includes('dissolve') && sb.shots.some((s) => s.transition.type === 'dissolve')],
      ['an end card with the offer', !!sb.endCard && /free/i.test(`${sb.endCard.offer} ${sb.endCard.cta}`)],
      ['a voice-over', sb.shots.filter((s) => s.line).length >= 3],
      ['no vocals in the music', sb.music.instrumental !== false]
    ]
  },
  {
    id: 'C',
    name: 'C fast TikTok ad (9:16)',
    brief: 'A 15-second TikTok ad for Stride Lite running shoes: light, springy, 30% off launch week.',
    format: 'ad',
    aspect: '9:16',
    seconds: 15,
    platforms: ['tiktok'],
    guidelines: 'Fast and punchy: cuts on the beat, word-by-word captions, whip transitions, bold sans type in capitals, a 124 BPM electronic track, the hook in the first second.',
    follows: (sb, st) => [
      ['no preset', !sb.preset],
      ['a fast pace', sb.edit?.pace === 'fast' || st.preset.shot.median <= 2.2],
      ['word-by-word captions', ['karaoke', 'pop', 'highlight'].includes(st.preset.captions.look)],
      ['whip transitions', st.preset.transitions.allowed.includes('whip')],
      ['capitals', st.preset.text?.case === 'upper' || st.preset.captions.upper],
      ['about 124 BPM', Math.abs((sb.edit?.bpm || 0) - 124) <= 6 || /12[0-8]\s*bpm/i.test(sb.music.prompt)]
    ]
  },
  {
    id: 'D',
    name: 'D square mood piece (1:1)',
    brief: 'A 20-second square video for the Instagram feed: Crumb & Co bakery’s new dark rye loaf.',
    format: 'video',
    aspect: '1:1',
    seconds: 20,
    platforms: ['reels'],
    guidelines: 'A quiet mood piece: no voice-over, no captions, no call to action, at most one short line of text on screen, 16mm film grain, warm early light, long held shots, gentle solo piano.',
    follows: (sb, st) => [
      ['no preset', !sb.preset],
      ['no voice-over', sb.shots.filter((s) => s.line).length === 0],
      ['no captions', st.preset.captions.look === 'none' || sb.shots.every((s) => !s.line)],
      ['no call to action', !sb.endCard],
      ['at most one line of text', sb.shots.filter((s) => s.onscreen).length <= 1],
      ['film grain', (st.preset.finish?.grain || 0) > 0],
      ['long held shots', st.preset.shot.median >= 3 || sb.shots.reduce((a, s) => a + s.seconds, 0) / sb.shots.length >= 3],
      ['piano', /piano/i.test(sb.music.prompt)]
    ]
  }
];

const usage = [];
async function ask(stage, caseId, system, prompt, effort = 'medium') {
  const r = await claudeText({ system, prompt, model: MODEL, effort });
  const row = { case: caseId, stage, model: r.model, input: r.usage.input_tokens || 0, cacheRead: r.usage.cache_read_input_tokens || 0, cacheWrite: r.usage.cache_creation_input_tokens || 0, output: r.usage.output_tokens || 0, ms: r.ms, promptChars: system.length + prompt.length };
  usage.push(row);
  console.log(`  AI ${caseId}/${stage}: in ${row.input} + cache ${row.cacheRead}/${row.cacheWrite}, out ${row.output} tokens, ${Math.round(r.ms / 1000)} s`);
  return r.text;
}

async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  const D = await director();
  const results = [];
  const cases = [];
  try {
    for (const c of CASES.filter((x) => !ONLY || ONLY.split(',').includes(x.id))) {
      console.log(`${c.name}`);
      let guidelines = c.guidelines || '';
      if (REUSE) {
        const prior = JSON.parse(fs.readFileSync(path.join(REUSE, 'results.json'), 'utf8')).find((x) => x.id === c.id);
        const sb = JSON.parse(fs.readFileSync(path.join(REUSE, `${c.id} storyboard.json`), 'utf8'));
        const st = D.storyStyle(sb, {});
        const follows = c.follows(sb, st).map(([what, ok]) => ({ what, ok: !!ok }));
        cases.push(await caseFrom(c.id, sb, path.join(OUT, 'media')));
        results.push({ ...prior, style: { id: st.id, read: st.read, font: st.preset.text?.font, case: st.preset.text?.case, pace: st.preset.shot, transitions: st.preset.transitions.allowed, captions: st.preset.captions.look, push: st.preset.push, grain: st.preset.finish?.grain || 0 }, follows, reused: REUSE });
        for (const f of follows) console.log(`  ${f.ok ? 'ok  ' : 'MISS'} follows: ${f.what}`);
        continue;
      }
      // The research step: the template's AI step that turns notes into guidelines.
      if (c.research) guidelines = (await ask('guidelines', c.id, 'You write creative guidelines for short videos from research notes. Plain, specific rules only, no preamble.', `From these research notes, write creative guidelines for a short video: 6–10 plain rules on what the best-performing products and videos share (look, pace, structure, on-screen text, sound, tone of voice). Rules only, no preamble.\n\nNotes:\n${c.formatNotes}`, 'low')).trim();
      const req = D.storyboardRequest(c.brief, { format: c.format, aspect: c.aspect, seconds: c.seconds, guidelines, formatNotes: c.formatNotes, platforms: c.platforms });
      const raw = D.jsonFrom(await ask('storyboard', c.id, req.system, req.prompt));
      if (!raw) throw new Error(`${c.id}: the storyboard didn’t parse`);
      const { storyboard: sb, problems } = D.normalizeStoryboard(raw, { format: c.format, aspect: c.aspect, brief: c.brief, guidelines, formatNotes: c.formatNotes, platforms: c.platforms });
      // The script check (as the director's storyboard step).
      const tellsBefore = D.scriptTells(sb.shots.map((s) => s.line?.text || '').filter(Boolean));
      const asked = sb.shots.filter((s) => s.line).map((s) => ({ n: s.n, speaker: s.line.speaker, text: s.line.text, seconds: s.seconds, tells: D.scriptTells(s.line.text) })).filter((l) => l.tells.length);
      const rewrites = {};
      if (asked.length || tellsBefore.some((t) => t.kind === 'rhythm' || t.kind === 'tricolon')) {
        const lines = asked.length ? asked : sb.shots.filter((s) => s.line).map((s) => ({ n: s.n, speaker: s.line.speaker, text: s.line.text, seconds: s.seconds, tells: tellsBefore }));
        const sc = D.scriptCheckRequest(lines, { brief: c.brief, guidelines });
        const fixes = D.readScriptFixes(D.jsonFrom(await ask('script', c.id, sc.system, sc.prompt, 'low')), lines);
        for (const [n, text] of Object.entries(fixes)) {
          const s = sb.shots.find((x) => x.n === Number(n));
          rewrites[n] = { from: s.line.text, to: text };
          s.line.text = text;
        }
      }
      const tellsAfter = D.scriptTells(sb.shots.map((s) => s.line?.text || '').filter(Boolean));
      const st = D.storyStyle(sb, {});
      const follows = c.follows(sb, st).map(([what, ok]) => ({ what, ok: !!ok }));
      fs.writeFileSync(path.join(OUT, `${c.id} storyboard.json`), JSON.stringify(sb, null, 1));
      fs.writeFileSync(path.join(OUT, `${c.id} Storyboard.md`), D.storyboardMarkdown(sb, { notes: problems }));
      cases.push(await caseFrom(c.id, sb, path.join(OUT, 'media')));
      results.push({ id: c.id, name: c.name, brief: c.brief, guidelines, formatNotes: c.formatNotes || '', storyboard: { title: sb.title, structure: sb.structure, shots: sb.shots.length, seconds: sb.seconds, edit: sb.edit, endCard: sb.endCard || null, music: sb.music.prompt, lines: sb.shots.filter((s) => s.line).map((s) => s.line.text), onscreen: sb.shots.filter((s) => s.onscreen).map((s) => s.onscreen.text) }, style: { id: st.id, read: st.read, font: st.preset.text?.font, case: st.preset.text?.case, pace: st.preset.shot, transitions: st.preset.transitions.allowed, captions: st.preset.captions.look, push: st.preset.push, grain: st.preset.finish?.grain || 0 }, problems, script: { tellsBefore: tellsBefore.map((t) => `${t.kind}: ${t.found}`), rewrites, tellsAfter: tellsAfter.map((t) => `${t.kind}: ${t.found}`) }, follows });
      for (const f of follows) console.log(`  ${f.ok ? 'ok  ' : 'MISS'} follows: ${f.what}`);
    }
  } catch (e) {
    if (e instanceof LimitError) console.log(`PAUSED at the plan's usage limit: ${e.message}. Run again later with the same --out.`);
    else throw e;
  } finally {
    fs.writeFileSync(path.join(OUT, 'usage.json'), JSON.stringify({ calls: usage, total: usage.reduce((a, r) => ({ input: a.input + r.input, cacheRead: a.cacheRead + r.cacheRead, cacheWrite: a.cacheWrite + r.cacheWrite, output: a.output + r.output }), { input: 0, cacheRead: 0, cacheWrite: 0, output: 0 }) }, null, 1));
  }
  if (!cases.length) return;
  console.log('Exporting in Kea’s editor…');
  const rows = await runCases(OUT, cases);
  for (const r of rows) {
    const res = results.find((x) => x.id === r.name);
    res.export = r;
    res.floor = floorChecks(r).map(([what, ok, detail]) => ({ what, ok, detail }));
    console.log(`${res.name}: floor ${res.floor.filter((x) => x.ok).length}/${res.floor.length}${r.error ? ` ERROR ${r.error}` : ''}`);
    for (const f of res.floor.filter((x) => !x.ok)) console.log(`  FAIL ${f.what}: ${f.detail}`);
  }
  fs.writeFileSync(path.join(OUT, 'results.json'), JSON.stringify(results, null, 1));
  const L = ['# Free format with the quality floor: sample run', '', `Model: ${MODEL} on the owner’s Claude plan (claude -p). Stand-in media. Exported with Kea’s editor.`, ''];
  for (const r of results) {
    L.push(`## ${r.name}`, '', `**Brief:** ${r.brief}`, '', `**Guidelines:** ${r.guidelines.replace(/\n/g, ' ')}`, '');
    L.push(`**Storyboard:** “${r.storyboard.title}”, ${r.storyboard.shots} shots, ${Math.round(r.storyboard.seconds)} s; structure: ${r.storyboard.structure || '—'}; edit: ${JSON.stringify(r.storyboard.edit || {})}`, '');
    L.push(`**Style used:** ${r.style.id}; font ${r.style.font}, ${r.style.case}; shots ${r.style.pace.min}–${r.style.pace.max} s (median ${r.style.pace.median}); transitions ${r.style.transitions.join('/') || 'cuts'}; captions ${r.style.captions}; push ${r.style.push}; grain ${r.style.grain}; read from the notes: ${r.style.read.join(', ') || '—'}`, '');
    L.push('| Follows the guidelines | |', '|---|---|', ...r.follows.map((f) => `| ${f.what} | ${f.ok ? 'yes' : '**no**'} |`), '');
    L.push(`**Script:** tells before the check: ${r.script.tellsBefore.join('; ') || 'none'}; rewritten: ${Object.entries(r.script.rewrites).map(([n, x]) => `shot ${n} “${x.from}” → “${x.to}”`).join('; ') || 'nothing'}; after: ${r.script.tellsAfter.join('; ') || 'none'}`, '');
    if (r.floor) L.push('| Quality floor (measured on the export) | | |', '|---|---|---|', ...r.floor.map((f) => `| ${f.what} | ${f.ok ? 'pass' : '**fail**'} | ${f.detail} |`), '', `Files: ${r.export.file}; ${r.export.sheet}${r.export.alt ? `; ${r.export.alt.sheet}` : ''}`, '');
  }
  const t = usage.reduce((a, r) => ({ input: a.input + r.input, cacheRead: a.cacheRead + r.cacheRead, cacheWrite: a.cacheWrite + r.cacheWrite, output: a.output + r.output }), { input: 0, cacheRead: 0, cacheWrite: 0, output: 0 });
  L.push('## Plan usage', '', '| Case | Stage | Input | Cache read | Cache write | Output |', '|---|---|---|---|---|---|', ...usage.map((u) => `| ${u.case} | ${u.stage} | ${u.input} | ${u.cacheRead} | ${u.cacheWrite} | ${u.output} |`), `| all | ${usage.length} calls | ${t.input} | ${t.cacheRead} | ${t.cacheWrite} | ${t.output} |`, '');
  fs.writeFileSync(path.join(OUT, 'report.md'), L.join('\n'));
  console.log(`Report: ${path.join(OUT, 'report.md')}`);
}
main().then(() => process.exit(0), (e) => (console.error(e), process.exit(1)));
