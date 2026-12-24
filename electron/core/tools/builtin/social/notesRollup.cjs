// What the posts did, as a few notes in the folder's notes (2026-12-11), so Claude learns what works without bloat: one
// note per platform per week (posts, views, likes, comments, the best post and what it was about), never one per post.
// Notes older than ROLLUP_WEEKS go, so a busy account keeps about 8 lines per platform.
//
// They are lines of the project's vault (electron/core/vault/lines.cjs `sync`): Kea's own, with fixed ids
// ("soc-<platform>-<year>w<week>"), in the Facts note. This file only works out what the lines say.
'use strict';

const ROLLUP_WEEKS = 8;
const PREFIX = 'soc-';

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
    out.push({ id: `${PREFIX}${p.platform}-${w.key}`.slice(0, 24), text: text.slice(0, 300), at: now.toISOString().slice(0, 10) });
  }
  return out;
}

module.exports = { weekNotes, isoWeek, ROLLUP_WEEKS, PREFIX };
