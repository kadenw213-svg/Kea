// Filing: putting something worth keeping into the right note, with a record of how to take it back
// (docs/contracts/stage6.md, section 4). The chat shows "Saved to notes/january-plan.md · Undo" from the record.
//
// - Where it goes: the note that was named; else the note whose title and words match best; else a new note.
//   "about-me" is what Kea knows about the person; "brief" is the project's brief.
// - What is added goes at the end of the note with its source and the day.
// - Undo takes out exactly what was added. A note the filing made, unchanged since, is deleted.
// The records are this PC's (the profile), the last KEEP of them: an undo is for the chat it happened in.
// No Electron in here.
'use strict';
const crypto = require('crypto');
const L = require('./layout.cjs');
const F = require('./facts.cjs');
const { words, parseNote, writeNote, mergeSources, cleanSource } = require('./vault.cjs');

const KEEP = 200;
const TEXT_MAX = 20_000;
/** How much of a text's own words a note must already share before the text joins it unasked, and at least how many. */
const SHARE = 0.4;
const SHARED_MIN = 3;

/** The note a text belongs in: the one that already talks about most of what the text says. null: none does. */
function belongsIn(notes, text) {
  const mine = new Set(words(text));
  if (mine.size < SHARED_MIN) return null;
  let best = null;
  for (const n of notes) {
    const title = new Set(words(n.title));
    const theirs = new Set([...title, ...words(n.body)]);
    let shared = 0;
    let inTitle = 0;
    for (const w of mine) {
      if (theirs.has(w)) shared++;
      if (title.has(w)) inTitle++;
    }
    const score = shared / mine.size + (title.size ? (0.25 * inTitle) / title.size : 0);
    if (shared >= SHARED_MIN && shared / mine.size >= SHARE && (!best || score > best.score)) best = { n, score };
  }
  return best ? best.n : null;
}

/**
 * o.vault     the vault
 * o.file      where the records are kept (a JSON file in the profile)
 * o.now       () => Date
 * o.onFiled   (filing) => void
 */
function createFiling(o) {
  const vault = o.vault;
  const now = o.now || (() => new Date());
  const records = () => {
    const j = L.readJson(o.file, null);
    return j && Array.isArray(j.filings) ? j.filings : [];
  };
  const keep = (list) => L.writeJson(o.file, { v: 1, filings: list.slice(-KEEP) });
  const pub = ({ added, ...f }) => f;

  const sourceWords = (source) => {
    const s = cleanSource(source);
    return s ? s.title : '';
  };

  /** a: { project, text, note?, title?, source?, chat? } → the filing. */
  function file(a = {}) {
    const text = String(a.text || '').replace(/\r\n/g, '\n').trim();
    if (!text) throw new Error('Nothing to save.');
    if (text.length > TEXT_MAX) throw new Error('That is too long to file as one piece. Save it as a note of its own (vault_write), or in parts.');
    const why = F.privateReason(text);
    if (why) throw new Error(`Kea never keeps ${why} in its notes.`);
    const at = now();
    const base = { id: `f${crypto.randomBytes(5).toString('hex')}`, at: at.toISOString(), ...(a.chat ? { chat: String(a.chat) } : {}), text: text.length > 400 ? `${text.slice(0, 399)}…` : text };
    const done = (f) => {
      if (!f.same) keep([...records(), f]);
      const out = pub(f);
      if (!f.same) o.onFiled?.(out);
      return out;
    };
    const named = String(a.note || '').trim().toLowerCase().replace(/\.md$/, '');

    // ----- What Kea knows about the person -----
    if (named === 'about-me' || named === 'me' || named === '_me/about-me') {
      const before = vault.me.read();
      const after = vault.me.set({ subject: a.title || 'You', text, src: sourceWords(a.source) || undefined });
      const line = after.lines.find((l) => !before.lines.some((b) => b.id === l.id));
      return done({ ...base, project: '', note: 'about-me', title: 'What Kea knows about you', path: after.path, created: false, line: `Saved to ${after.path}`, ...(line ? { added: { me: line.id } } : { same: true }) });
    }
    const p = vault.project(a.project);
    const stampOf = (s) => `${sourceWords(s) ? `${sourceWords(s)}, ` : ''}${L.day(at)}`;
    const block = `${text} (${stampOf(a.source)})`;

    // ----- The brief -----
    if (named === 'brief') {
      const cur = vault.brief.read(p).text.replace(/\s+$/, '');
      if (F.normText(cur).includes(F.normText(text))) return done({ ...base, project: p.id, note: 'brief', title: `${p.name}: brief`, path: 'brief.md', created: false, line: 'Saved to brief.md', same: true });
      vault.brief.write(p, cur ? `${cur}\n\n${text}` : text);
      return done({ ...base, project: p.id, note: 'brief', title: `${p.name}: brief`, path: 'brief.md', created: !cur, line: 'Saved to brief.md', added: { block: text } });
    }

    // ----- A note -----
    let target = a.note ? vault.notes.find(p, a.note) : null;
    if (!target && !a.note) {
      // (Only notes Kea and the person write by topic: a session's log or a pipeline's memory is never filed into.)
      const byTitle = a.title ? vault.notes.find(p, a.title) : null;
      target = byTitle && byTitle.kind === 'note' ? byTitle : belongsIn(vault.notes.all(p).filter((n) => n.kind === 'note'), `${a.title || ''} ${text}`);
    }
    if (target && F.normText(target.body).includes(F.normText(text))) return done({ ...base, project: p.id, note: target.id, title: target.title, path: L.shown(p.dir, target.file), created: false, line: `Saved to ${L.shown(p.dir, target.file)}`, same: true });
    const meta = vault.notes.append(p, { note: target ? target.id : a.note || undefined, title: target ? undefined : a.title, text: block, source: a.source });
    return done({ ...base, project: p.id, note: meta.id, title: meta.title, path: meta.path, created: !target, line: `Saved to ${meta.path}`, added: { block, source: cleanSource(a.source) } });
  }

  /** The filings, newest first (one chat's, when named). */
  const list = (chat) =>
    records()
      .filter((f) => !chat || f.chat === chat)
      .reverse()
      .map(pub);

  /** Take a filing back. Returns it with `undone: true`; says in words when the person has since changed those lines. */
  function undo(id) {
    const all = records();
    const f = all.find((x) => x.id === id);
    if (!f) throw new Error('That was saved too long ago to undo here. Open the note and change it there.');
    if (f.undone) return pub(f);
    const mark = () => {
      f.undone = true;
      keep(all);
      return pub(f);
    };
    if (f.added?.me) {
      vault.me.set({ id: f.added.me, text: '' });
      return mark();
    }
    const p = vault.project(f.project);
    const block = String(f.added?.block || '');
    if (f.note === 'brief') {
      const cur = vault.brief.read(p).text;
      if (!cur.includes(block)) throw new Error('The brief has changed since, so Kea left it alone. Open it to take that out.');
      vault.brief.write(p, cur.replace(block, '').replace(/\n{3,}/g, '\n\n').trim());
      return mark();
    }
    const n = vault.notes.find(p, f.note);
    if (!n) return mark();
    if (!n.body.includes(block)) throw new Error(`“${n.title}” has changed since, so Kea left it alone. Open the note to take that out.`);
    const body = n.body.replace(block, '').replace(/\n{3,}/g, '\n\n').trim();
    if (f.created && !body) vault.notes.remove(p, n.id);
    else {
      // (The source the filing brought goes with it, unless something else in the note still names it.)
      const src = f.added.source;
      const sources = src ? n.sourceList.filter((s) => !(mergeSources([s], [src]).length === 1) || body.includes(src.title)) : n.sourceList;
      const { meta } = parseNote(L.read(n.file) || '');
      L.write(n.file, writeNote({ ...meta, sources }, body));
      vault.reindex(p);
      o.onChange?.({ project: p.id, what: 'notes', id: n.id });
    }
    return mark();
  }

  return { file, list, undo };
}

module.exports = { createFiling };
