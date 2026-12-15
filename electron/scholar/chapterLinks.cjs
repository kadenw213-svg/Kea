// Test → chapter links, checked by code (Kea 0.170). A scan saves which chapters a test covers as free text ("Ch. 7",
// "7.1-7.4", "Chapters 5 & 6", "Unit 2: Cells", a stray "33"). Study only works when every link names a chapter the
// class really has, so each label is resolved to the class's own chapter labels: by number, by range, by section
// number, or by the chapter's or unit's name. A label that matches nothing is dropped and reported, never guessed.
// Pure (no Electron, no database): db.cjs resolves on every read; `fixes` lists what the repair pass writes back.

const KIND = { chapter: 'chapter', chap: 'chapter', ch: 'chapter', chapters: 'chapter', chs: 'chapter', chaps: 'chapter', module: 'module', mod: 'module', mods: 'module', modules: 'module', unit: 'unit', units: 'unit' };
const KIND_RE = /\b(chapters?|chaps?\.?|chs?\.?|modules?|mods?\.?|units?)(?=\s*\d|\s*$|[\s.:#-])/i;
const STOP = new Set('the and for with from into of to in on a an its their unit chapter module part section sections intro introduction overview review exam test quiz'.split(' '));

const norm = (s) => String(s ?? '').toLowerCase().replace(/[‐-―]/g, '-').replace(/\s+/g, ' ').trim();
const words = (s) => (norm(s).match(/[a-z]{3,}/g) || []).filter((w) => !STOP.has(w)).map((w) => w.replace(/(ies|es|s)$/, (m) => (m === 'ies' ? 'y' : '')));

/** A class chapter as { label, title, kind, n }: "Chapter 7" → chapter 7; "Unit 2" → unit 2; a named one has no n. */
function chapterOf(c) {
  const label = typeof c === 'string' ? c : c?.label;
  const title = typeof c === 'string' ? '' : c?.title || '';
  const m = /^(chapter|chap\.?|ch\.?|module|mod\.?|unit)\s*(\d+[a-z]?)\b/i.exec(String(label ?? '').trim());
  return { label, title, kind: m ? KIND[m[1].toLowerCase().replace('.', '')] : null, n: m ? m[2].toLowerCase() : null };
}

/**
 * The numbers one label names, with the kind it says (or null for a bare number): "Ch. 7" → chapter [7];
 * "Chapters 5-8, 10" → chapter [5,6,7,8,10]; "7.1-7.4" → [7] (sections of chapter 7); "33" → [33].
 */
function numbersIn(label) {
  const s = norm(label);
  const k = KIND_RE.exec(s);
  const kind = k ? KIND[k[1].toLowerCase().replace('.', '')] : null;
  // (Only the numbering right after the kind word, or a label that is nothing but numbering: "Quiz 7" names no chapter.)
  const rest = k ? s.slice(k.index + k[0].length) : s;
  const m = /^[\s.:#]*((?:\d+[a-z]?(?:\.\d+)*\s*(?:-|to|through|thru|,|&|and|\+|\/)?\s*(?:ch(?:apter)?s?\.?\s*)?)+)/i.exec(rest);
  if (!m || (!k && m[1].trim().length !== rest.trim().length)) return { kind, nums: [], tail: k ? rest : s };
  const nums = [];
  const add = (n) => !nums.includes(String(n)) && nums.push(String(n));
  for (const part of m[1].replace(/ch(?:apter)?s?\.?/gi, '').split(/\s*(?:,|&|\band\b|\+|\/)\s*/i)) {
    const range = /^(\d+)(?:\.\d+)*\s*(?:-|to|through|thru)\s*(\d+)(?:\.\d+)*$/i.exec(part.trim());
    if (range) {
      const [a, b] = [+range[1], +range[2]];
      // ("7.1-7.4" is one chapter; "5-8" is four. A backwards or huge range names nothing.)
      if (b >= a && b - a <= 40) for (let n = a; n <= b; n++) add(n);
      continue;
    }
    const one = /^(\d+[a-z]?)(?:\.\d+)*$/i.exec(part.trim());
    if (one) add(one[1].toLowerCase());
  }
  return { kind, nums, tail: rest.slice(m[0].length) };
}

/** The class chapter a name means ("Cellular Respiration", "Unit 2: Cells"), when exactly one fits; else null. */
function byName(text, known) {
  const t = norm(text).replace(/^[\s.:#-]+/, '');
  if (!t) return null;
  const exact = known.filter((c) => norm(c.label) === t || (c.title && norm(c.title) === t));
  if (exact.length === 1) return exact[0];
  const want = [...new Set(words(t))];
  if (!want.length || !want.some((w) => w.length >= 4)) return null;
  const scored = known
    .map((c) => {
      const have = new Set(words(`${c.title} ${c.kind ? '' : c.label}`));
      return [c, want.filter((w) => have.has(w)).length / want.length];
    })
    .filter(([, s]) => s >= 0.6)
    .sort((a, b) => b[1] - a[1]);
  return scored.length && (scored.length === 1 || scored[0][1] > scored[1][1]) ? scored[0][0] : null;
}

/**
 * Resolve saved labels to the class's chapters. `chapters`: the class's own (labels, or { label, title }).
 * Returns { chapters: [the class's labels, in class order], dropped: [labels that match nothing], merged: [{ from, to }] }.
 * A class with no chapters has nothing to check against: the labels come back as they are.
 */
function resolve(labels, chapters) {
  const raw = (Array.isArray(labels) ? labels : [labels]).map((l) => String(l ?? '').trim()).filter(Boolean);
  const known = [...(chapters || [])].map(chapterOf).filter((c) => c.label);
  if (!known.length) return { chapters: [...new Set(raw)], dropped: [], merged: [] };
  const hit = new Set();
  const dropped = [];
  const merged = [];
  for (const label of raw) {
    const exact = known.find((c) => norm(c.label) === norm(label));
    if (exact) {
      hit.add(exact.label);
      continue;
    }
    const { kind, nums, tail } = numbersIn(label);
    const found = [];
    for (const n of nums) {
      // The same kind when the label says one; a bare number is whichever chapter carries it, when only one does.
      const fits = known.filter((c) => c.n === n && (!kind || c.kind === kind));
      if (fits.length === 1) found.push(fits[0]);
    }
    // No number matched: the label may be the chapter's or unit's name ("Unit 2: Cells" in a class of chapters).
    if (!found.length) {
      const named = byName(nums.length ? tail : label, known) || (kind && nums.length ? byName(label.replace(KIND_RE, ''), known) : null);
      if (named) found.push(named);
    }
    if (!found.length) {
      dropped.push(label);
      continue;
    }
    for (const c of found) {
      hit.add(c.label);
      if (norm(c.label) !== norm(label)) merged.push({ from: label, to: c.label });
    }
  }
  return { chapters: known.filter((c) => hit.has(c.label)).map((c) => c.label), dropped, merged };
}

/**
 * The repair pass's work for one class: every test whose saved links aren't already the class's own labels.
 * `tests`: [{ id, title, saved: [labels], inferred?: [labels] }] (inferred: what its title and study focus name, used
 * when nothing saved survives). Returns [{ id, title, from, to, dropped }]; empty when everything is already right,
 * so running it again changes nothing.
 */
function fixes(tests, chapters) {
  const out = [];
  if (!(chapters || []).length) return out;
  for (const t of tests || []) {
    const saved = (t.saved || []).map(String);
    if (!saved.length) continue;
    const r = resolve(saved, chapters);
    const to = r.chapters.length ? r.chapters : resolve(t.inferred || [], chapters).chapters;
    if (JSON.stringify(to) !== JSON.stringify(saved)) out.push({ id: t.id, title: t.title, from: saved, to, dropped: r.dropped });
  }
  return out;
}

/** One log line per repaired test: what was merged and what was dropped. */
const logLine = (code, f) => `Test links ${code}: "${f.title}" ${JSON.stringify(f.from)} → ${JSON.stringify(f.to)}${f.dropped.length ? ` (dropped, no such chapter: ${f.dropped.join(', ')})` : ''}`;

module.exports = { resolve, fixes, logLine, numbersIn, _test: { byName, chapterOf } };
