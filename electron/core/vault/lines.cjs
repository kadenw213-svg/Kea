// One-line notes in a project's vault, for the tools that keep a project's facts a line at a time: the project
// builder's notes_read / notes_write / notes_forget (src/lib/projectTools.ts), the pipelines step "Update the folder's
// notes" and the weekly social numbers (tools/builtin/social). Before Stage 5 these wrote a `.kea-memory.md` beside the
// project; now each line lives in the vault, where the older file's lines were folded to (fold.cjs):
//   a note a category (people-and-availability, decisions, design, preferences, facts), one line a thing with its id;
//   a pinned line under "Always" in the brief; a replaced line under "Earlier versions" of its category's note.
// A duplicate is not added twice, a newer line about the same thing takes the older one's place, and nothing private
// is kept. No Electron in here.
'use strict';
const path = require('path');
const L = require('./layout.cjs');
const F = require('./facts.cjs');
const { catOf, CATS } = require('./fold.cjs');

const ISO = /^\d{4}-\d{2}-\d{2}$/;
const HISTORY_MAX = 30;
const ALWAYS = 'Always';
const STOP = new Set('a an and are as at be but by for from has have he her his i if in is it its me my of on or our she so that the their them they this to was we were will with you your not no do does did'.split(' '));
const DATEISH = /^(\d+(st|nd|rd|th)?|jan(uary)?|feb(ruary)?|mar(ch)?|apr(il)?|may|june?|july?|aug(ust)?|sep(t(ember)?)?|oct(ober)?|nov(ember)?|dec(ember)?|mon(day)?|tue(s(day)?)?|wed(nesday)?|thu(rs(day)?)?|fri(day)?|sat(urday)?|sun(day)?|am|pm|today|tomorrow|week|weeks|month|months|year|years)$/;
const clip = (s, n) => (String(s).length > n ? `${String(s).slice(0, n)}…` : String(s));
/** Stemmed words. */
const words = (s) =>
  F.normText(s)
    .split(' ')
    .filter(Boolean)
    .map((w) => (w.length > 5 && w.endsWith('ing') ? w.slice(0, -3) : w.length > 4 && w.endsWith('ed') ? w.slice(0, -2) : w.length > 3 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w));
/** What a line is about: its words without small words, numbers and dates. */
const subject = (s) => new Set(words(s).filter((w) => !STOP.has(w) && !DATEISH.test(w)));
const nums = (s) => (F.normText(s).match(/\d+/g) || []).join(' ');
const jaccard = (a, b) => {
  if (!a.size || !b.size) return 0;
  let n = 0;
  for (const x of a) if (b.has(x)) n++;
  return n / (a.size + b.size - n);
};
const tokensOf = (s) => Math.ceil(String(s || '').length / 4);

/**
 * o.vault   the vault
 * o.now     () => Date
 */
function createLines(o) {
  const vault = o.vault;
  const today = () => L.day((o.now || (() => new Date()))());

  /** The project a folder belongs to: the folder itself, else the nearest one above it, else Home. */
  function at(dir) {
    let d = path.resolve(String(dir || ''));
    for (let i = 0; dir && i < 16; i++) {
      try {
        return vault.project(d);
      } catch {}
      const up = path.dirname(d);
      if (up === d) break;
      d = up;
    }
    return vault.project('');
  }

  const whereFor = (cat, pin) => (pin ? { brief: true, cat } : { note: L.slug(cat), cat });
  // (By its exact name: "facts" is never a research note that happens to be called Facts.)
  const noteAt = (p, id) => vault.notes.all(p).find((n) => n.id === id && n.kind === 'note') || null;
  const textOf = (p, w) => (w.brief ? vault.brief.read(p).text : noteAt(p, w.note)?.body || '');
  const save = (p, w, text) => (w.brief ? vault.brief.write(p, text) : vault.notes.write(p, { note: w.note, title: w.cat, body: text, kind: 'note' }));

  /** Every current line: the brief's "Always" lines (pinned), then each category's. */
  function all(p) {
    const out = [];
    for (const l of F.parse(vault.brief.read(p).text).lines) if (!l.old && l.subject.toLowerCase() === ALWAYS.toLowerCase()) out.push({ ...l, cat: ALWAYS, pin: true, where: { brief: true, cat: ALWAYS } });
    for (const cat of CATS) {
      const w = whereFor(cat, false);
      const n = noteAt(p, w.note);
      if (!n) continue;
      for (const l of F.parse(n.body).lines) if (!l.old) out.push({ ...l, cat, where: w });
    }
    return out;
  }
  const everyId = (p) => {
    const ids = new Set(F.parse(vault.brief.read(p).text).lines.map((l) => l.id));
    for (const cat of CATS) for (const l of F.parse(textOf(p, whereFor(cat, false))).lines) ids.add(l.id);
    return ids;
  };
  const isPast = (l, day) => !!l.until && l.until < day;

  /** A replaced line, kept under "Earlier versions" of its category's note (the newest HISTORY_MAX of them). */
  function keepOld(p, old, cat, by) {
    const w = whereFor(cat, false);
    let text = F.addUnder(textOf(p, w), F.HISTORY, F.lineOf({ ...old, subject: cat, old: by }));
    const past = F.parse(text).lines.filter((l) => l.old);
    for (const l of past.slice(0, Math.max(0, past.length - HISTORY_MAX))) text = F.setLine(text, l.id, null) ?? text;
    save(p, w, text);
  }

  /**
   * Keep notes: [{ text, category?, until?, replaces? (an older line's id, or part of its words), pin? }].
   * Returns what to say for each.
   */
  function add(p, notes, src = '') {
    const said = [];
    const day = today();
    for (const n of (Array.isArray(notes) ? notes : []).slice(0, 30)) {
      const text = F.cleanText(n?.text);
      if (!text) continue;
      const why = F.privateReason(text);
      if (why) {
        said.push(`Not kept (notes never hold ${why}): ${clip(text, 60)}`);
        continue;
      }
      const cat = catOf(n.category || n.cat);
      const until = ISO.test(String(n.until || '')) ? String(n.until) : undefined;
      const live = all(p);
      const nt = F.normText(text);
      const mine = new Set(words(text));
      const dup = live.find((f) => F.normText(f.text) === nt || (jaccard(new Set(words(f.text)), mine) >= 0.85 && nums(f.text) === nums(text)));
      if (dup) {
        const patch = {};
        if (until && until !== dup.until) patch.until = until;
        if (F.normText(dup.text) !== nt && text.length > dup.text.length) patch.text = text;
        if (!Object.keys(patch).length) {
          said.push(`Already noted [${dup.cat}] ${dup.text} (id ${dup.id})`);
          continue;
        }
        const fact = { ...dup, ...patch, at: day };
        save(p, dup.where, F.setLine(textOf(p, dup.where), dup.id, F.lineOf(fact)) ?? textOf(p, dup.where));
        said.push(`Updated [${dup.cat}] ${fact.text} (id ${fact.id})`);
        continue;
      }
      // A newer version of an older line: named (its id, or part of its words), or the same subject in the same category.
      const r = String(n.replaces || '').trim();
      const sub = subject(text);
      const target = (r && (live.find((f) => f.id === r) || live.find((f) => F.normText(f.text).includes(F.normText(r))))) || live.find((f) => !f.where.brief && f.cat === cat && jaccard(subject(f.text), sub) >= 0.6);
      const used = everyId(p);
      const fact = { id: F.newId(text, used, `${day}${used.size}`), text, at: day, ...(until ? { until } : {}), ...(src ? { src: F.cleanText(src).slice(0, 120) } : {}) };
      const w = whereFor(cat, n.pin === true || !!target?.where.brief);
      const line = F.lineOf(fact);
      if (target) {
        const same = !!w.brief === !!target.where.brief && w.note === target.where.note;
        const from = textOf(p, target.where);
        // (The newer line takes the older one's place in its list.)
        if (same) save(p, w, F.setLine(from, target.id, line) ?? F.addUnder(from, w.brief ? ALWAYS : '', line));
        else {
          save(p, target.where, F.setLine(from, target.id, null) ?? from);
          save(p, w, F.addUnder(textOf(p, w), w.brief ? ALWAYS : '', line));
        }
        const { where, row, pin, cat: _c, ...old } = target;
        keepOld(p, old, w.brief ? (target.where.brief ? cat : target.cat) : cat, fact.id);
        said.push(`Replaced “${clip(target.text, 60)}” with [${cat}] ${fact.text} (id ${fact.id})`);
      } else {
        save(p, w, F.addUnder(textOf(p, w), w.brief ? ALWAYS : '', line));
        said.push(`Noted [${cat}] ${fact.text} (id ${fact.id})`);
      }
    }
    return said;
  }

  const lineFor = (l, day) => {
    const bits = [l.until ? `until ${l.until}` : '', l.at && l.at !== day ? `noted ${l.at}` : ''].filter(Boolean);
    return `- [${l.cat}] ${l.text}${bits.length ? ` (${bits.join(', ')})` : ''} (id ${l.id}${l.pin ? ', pinned' : ''})`;
  };
  /**
   * The current lines as the AI reads them. With `query`: the pinned ones, then the ones its words match, best first,
   * within `cap` tokens. Without: all of them. → { lines, total }.
   */
  function read(p, { query = '', cap = 600 } = {}) {
    const day = today();
    const live = all(p).filter((l) => !isPast(l, day));
    const q = [...new Set(words(query).filter((w) => !STOP.has(w)))];
    if (!q.length) return { lines: live.map((l) => lineFor(l, day)), total: live.length };
    const scored = live
      .map((l) => {
        const have = new Set(words(l.text));
        return { l, s: q.filter((w) => have.has(w)).length / q.length + (l.pin ? 10 : 0) };
      })
      .filter((x) => x.s > 0)
      .sort((a, b) => b.s - a.s);
    const lines = [];
    let used = 0;
    for (const { l } of scored) {
      const line = lineFor(l, day);
      const t = tokensOf(line) + 1;
      if (used + t > Math.max(50, cap) && !l.pin) continue;
      used += t;
      lines.push(line);
    }
    return { lines, total: live.length };
  }

  /** Take a line out by its id. Returns its words. */
  function forget(p, id) {
    const l = all(p).find((x) => x.id === String(id || '').trim());
    if (!l) throw new Error(`No note with id ${id}.`);
    const text = textOf(p, l.where);
    save(p, l.where, F.setLine(text, l.id, null) ?? text);
    return l.text;
  }

  /**
   * Kea's own lines with fixed ids (`prefix…`), in the Facts note: each of `items` ([{ id, text, at }]) is there once,
   * with today's words; one of that prefix that is no longer in `items` goes. Returns whether anything changed.
   */
  function sync(p, prefix, items, src = '') {
    const w = whereFor('Facts', false);
    const before = textOf(p, w);
    let text = before;
    const want = new Map(items.map((n) => [n.id, n]));
    for (const l of F.parse(text).lines) if (!l.old && l.id.startsWith(prefix) && !want.has(l.id)) text = F.setLine(text, l.id, null) ?? text;
    for (const n of items) {
      const line = F.lineOf({ id: n.id, text: F.cleanText(n.text), ...(ISO.test(n.at) ? { at: n.at } : {}), ...(src ? { src } : {}) });
      const have = F.parse(text).lines.find((l) => l.id === n.id && !l.old);
      // (The same words: left as it is, whatever day it was noted, so nothing is written or synced.)
      if (have && have.text === F.cleanText(n.text)) continue;
      text = have ? (F.setLine(text, n.id, line) ?? text) : F.addUnder(text, '', line);
    }
    if (text.replace(/\s+$/, '') === before.replace(/\s+$/, '')) return false;
    save(p, w, text);
    return true;
  }

  return { at, add, read, forget, sync, all };
}

module.exports = { createLines };
