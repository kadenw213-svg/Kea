// What the posts did, as a few notes in the folder's notes (2026-12-11), so Claude learns what works without bloat: one
// note per platform per week (posts, views, likes, comments, the best post and what it was about), never one per post.
// Notes older than ROLLUP_WEEKS go, so a busy account keeps about 8 lines per platform.
//
// The folder's notes are `.kea-memory.md` (Kea 0.161, src/lib/notesCore.ts): Markdown, one note per line with its
// metadata in a comment. This writes only its own lines (ids "soc-<platform>-<year>w<week>"), under "Facts", in the
// same format notesCore.ts reads and writes, and leaves every other line as it was.
'use strict';

const ROLLUP_WEEKS = 8;
const NOTES_FILE = '.kea-memory.md';

/** ISO week of a date: { year, week, key: "2026w50", monday: "2026-12-07" }. */
function isoWeek(d) {
  const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const day = t.getUTCDay() || 7;
  t.setUTCDate(t.getUTCDate() + 4 - day);
  const year = t.getUTCFullYear();
  const week = Math.ceil(((t - Date.UTC(year, 0, 1)) / 86400000 + 1) / 7);
  const mon = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - ((d.getUTCDay() || 7) - 1)));
  return { year, week, key: `${year}w${String(week).padStart(2, '0')}`, monday: mon.toISOString().slice(0, 10) };
}
const fmt = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e4 ? `${Math.round(n / 1e3)}k` : n >= 1e3 ? `${(n / 1e3).toFixed(1)}k` : String(Math.round(n)));
const short = (s, n = 60) => {
  const t = String(s || '').replace(/\s+/g, ' ').trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};

/**
 * The week notes for posted items with stats: [{ id, text, at }]. `posts`: [{ platform, platformName, format,
 * postedAt, caption, title, stats: { views, likes, comments, shares, watchMinutes } }].
 */
function weekNotes(posts, now = new Date()) {
  const groups = new Map();
  const oldest = new Date(now.getTime() - ROLLUP_WEEKS * 7 * 86400000);
  for (const p of posts) {
    const at = new Date(p.postedAt);
    if (!Number.isFinite(at.getTime()) || at < oldest || !p.stats) continue;
    const w = isoWeek(at);
    const k = `${p.platform}|${w.key}`;
    if (!groups.has(k)) groups.set(k, { p, w, list: [] });
    groups.get(k).list.push(p);
  }
  const out = [];
  for (const { p, w, list } of groups.values()) {
    const sum = (k) => list.reduce((a, x) => a + (Number(x.stats[k]) || 0), 0);
    const views = sum('views');
    const likes = sum('likes');
    const comments = sum('comments');
    const shares = sum('shares');
    const watch = sum('watchMinutes');
    const best = [...list].sort((a, b) => (b.stats.views || b.stats.likes || 0) - (a.stats.views || a.stats.likes || 0))[0];
    const formats = [...new Set(list.map((x) => x.format))].join(', ');
    const rate = views ? ` (${((100 * (likes + comments + shares)) / views).toFixed(1)}% engaged)` : '';
    const text =
      `${p.platformName} week of ${w.monday}: ${list.length} post${list.length === 1 ? '' : 's'} (${formats})` +
      `${views ? `, ${fmt(views)} views` : ''}, ${fmt(likes)} likes, ${fmt(comments)} comments${shares ? `, ${fmt(shares)} shares` : ''}${watch ? `, ${fmt(watch)} min watched` : ''}${rate}` +
      `${list.length > 1 && best ? `; best: “${short(best.title || best.caption)}” (${fmt(best.stats.views || best.stats.likes || 0)} ${best.stats.views ? 'views' : 'likes'})` : ''}.`;
    out.push({ id: `soc-${p.platform}-${w.key}`.slice(0, 24), text: text.slice(0, 300), at: now.toISOString().slice(0, 10) });
  }
  return out;
}

const META = /\s*<!--\s*(\{.*\})\s*-->\s*$/;
const idOf = (line) => {
  const m = META.exec(line);
  if (!m) return '';
  try {
    return String(JSON.parse(m[1]).id || '');
  } catch {
    return '';
  }
};

/**
 * The notes file with the week notes put in: a note with the same id is replaced in place, a new one goes at the end
 * of "## Facts", and Kea's own social notes that are no longer in `notes` (older than the window) are removed.
 * Returns the same text when nothing changed. `name`: the folder's name, for a new file's heading.
 */
function applyNotes(md, notes, name = '') {
  const want = new Map(notes.map((n) => [n.id, n]));
  const line = (n) => `- ${n.text} <!-- ${JSON.stringify({ id: n.id, at: n.at, src: 'Social stats' })} -->`;
  const text = String(md || '');
  let lines = text
    ? text.replace(/\r\n/g, '\n').replace(/\n$/, '').split('\n')
    : [`# What Kea remembers${name ? ` about ${name}` : ''}`, '', 'Kea keeps these notes from your conversations and gives its AI only the ones a question needs. Edit, move or delete anything (in Kea, or here: one note per line).'];
  const seen = new Set();
  let history = false;
  lines = lines.flatMap((l) => {
    const h = /^##\s+(.+?)\s*$/.exec(l);
    if (h) history = h[1].trim().toLowerCase() === 'earlier versions';
    const id = !history && /^\s*[-*]\s+/.test(l) ? idOf(l) : '';
    if (!id.startsWith('soc-')) return [l];
    if (!want.has(id)) return [];
    seen.add(id);
    return [line(want.get(id))];
  });
  const fresh = notes.filter((n) => !seen.has(n.id));
  if (fresh.length) {
    let i = lines.findIndex((l) => /^##\s+Facts\s*$/i.test(l));
    if (i < 0) {
      const hist = lines.findIndex((l) => /^##\s+Earlier versions\s*$/i.test(l));
      const at = hist < 0 ? lines.length : hist;
      lines.splice(at, 0, ...(at > 0 && lines[at - 1] !== '' ? [''] : []), '## Facts', ...(hist < 0 ? [] : ['']));
      i = lines.findIndex((l) => /^##\s+Facts\s*$/i.test(l));
    }
    let end = i + 1;
    while (end < lines.length && !/^##\s+/.test(lines[end])) end++;
    while (end > i + 1 && lines[end - 1] === '') end--;
    lines.splice(end, 0, ...fresh.map(line));
  }
  const out = `${lines.join('\n')}\n`;
  return out === text ? text : out;
}

module.exports = { weekNotes, applyNotes, isoWeek, ROLLUP_WEEKS, NOTES_FILE };
