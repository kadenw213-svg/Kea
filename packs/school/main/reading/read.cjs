// Class reading where the AI points and code checks: one class's changed documents, read.
//
// For each document Kea fetched (reading/documents.cjs):
//   1. the scan engine numbers its lines and says whether this exact text was read before (`read-prepare`): if it
//      was, nothing more happens, and no AI is called;
//   2. a document with no date in it is saved as read, with no AI call;
//   3. otherwise the person's AI is asked once, with no tools, to point at lines (reading/point.cjs);
//   4. the engine checks every pointer, reads each date itself and saves what passes (`read-pointed`). What doesn't
//      pass is a flag on the class's short list for the person.
// With no AI to ask, step 3 is skipped and the engine keeps code's own reading as suggestions to confirm: nothing
// goes on the calendar by itself.
// A page of a site Kea has no adapter for is read by a recipe when it has one (which table, which columns: data,
// run by the engine's fixed code). A recipe that breaks saves nothing, so the items read last stay, and is repaired
// by the AI at most once a day for a site.
// No Electron in here: the engine's runner and the AI call are handed in.
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const P = require('./point.cjs');

/** The last JSON object line of a command's output (uv may print lines of its own before it). */
function lastJson(out) {
  const lines = String(out || '').split(/\r?\n/).filter((l) => l.trim().startsWith('{'));
  for (let i = lines.length - 1; i >= 0; i--) {
    try {
      return JSON.parse(lines[i]);
    } catch {}
  }
  return null;
}

/**
 * o.engine   async (args) → { code, out }: runs `academic-sync <args>` for this site (the caller picks the database)
 * o.dataDir  the engine's data folder (the JSON handed to it must be inside)
 * o.ask      async ({ system, prompt, doc, what }) → the AI's text, or null when it can't answer now; absent when no
 *            AI is connected
 * o.by       the engine's name, kept with what was read
 * o.log?     (line)
 */
function createReader(o) {
  const tmpDir = path.join(o.dataDir, 'reading', 'tmp');
  const hand = async (args, body) => {
    fs.mkdirSync(tmpDir, { recursive: true });
    const file = path.join(tmpDir, `${crypto.randomBytes(8).toString('hex')}.json`);
    fs.writeFileSync(file, JSON.stringify(body));
    try {
      const r = await o.engine([...args, '--file', file]);
      const j = lastJson(r.out);
      if (r.code !== 0 || !j) throw new Error(`The class database’s checker stopped: ${String(r.out || '').trim().slice(-300) || `code ${r.code}`}`);
      return j;
    } finally {
      fs.rmSync(file, { force: true });
    }
  };
  const docOf = (d) => ({ key: d.key, title: d.title, url: d.url || '', source_type: d.source_type || 'other', text: d.text, ...(d.posted ? { posted: d.posted } : {}), ...(d.scanned ? { scanned: true } : {}), ...(d.change ? { change: true } : {}) });

  /** The AI's pointers for a prepared document: { answer, asked } (answer null: no answer that could be used). */
  async function point(doc, prepared) {
    const answers = [];
    let asked = 0;
    for (const part of P.parts(prepared)) {
      asked++;
      const text = await o.ask({ system: P.system(), prompt: P.prompt(doc, prepared, part), doc, what: 'point' });
      const a = text == null ? null : P.parse(text);
      if (!a) return { answer: null, asked };
      // (Only lines of the piece the AI was shown: a number from outside it was never read.)
      const inPart = (lines) => lines.every((n) => n >= part.from && n <= part.to);
      answers.push({ items: a.items.filter((i) => inPart(i.lines)), dismissed: a.dismissed.filter((d) => inPart(d.lines)) });
    }
    return { answer: P.merge(answers), asked };
  }

  /**
   * One document. → { key, state, asked, items, flags, uncovered }
   * state: 'known' (read before, nothing done) | 'empty' (no date in it) | 'pointed' | 'suggested' (no AI) |
   *        'unverified' (a scanned page) | 'failed' (the AI gave no usable answer: tried again at the next sync)
   */
  async function readDoc(code, d, { save = true } = {}) {
    const doc = docOf(d);
    const prepared = await hand(['read-prepare', '--course', code], doc);
    const base = { key: prepared.key, title: doc.title, asked: 0, items: [], flags: [], uncovered: [], prepared: { lines: prepared.lines, dated: prepared.dated_lines, work: prepared.work_lines.length } };
    if (prepared.known) return { ...base, state: 'known' };
    let answer = null;
    let state = '';
    if (!prepared.dated_lines) {
      answer = { items: [], dismissed: [] };
      state = 'empty';
    } else if (o.ask) {
      const got = await point(doc, prepared);
      base.asked = got.asked;
      if (!got.answer) return { ...base, state: 'failed' };
      answer = got.answer;
    }
    const r = await hand(['read-pointed', '--course', code, ...(save ? [] : ['--check-only'])], { document: doc, answer, pointed_by: answer && state !== 'empty' ? o.by || '' : '' });
    return { ...base, state: state || r.state, items: r.items || [], flags: r.flags || [], uncovered: r.uncovered || [], answer };
  }

  /**
   * One page of a site with no adapter, by its recipe. `store` is the site's recipes ({ [key]: { recipe, count,
   * fingerprint }, _repaired: day }), changed in place. → readDoc's shape, state also 'recipe' | 'broken'.
   */
  async function readPage(code, d, store, today, { save = true } = {}) {
    const doc = docOf(d);
    const prepared = await hand(['read-prepare', '--course', code], doc);
    const base = { key: prepared.key, title: doc.title, asked: 0, items: [], flags: [], uncovered: [] };
    if (prepared.known) return { ...base, state: 'known' };
    const had = store[doc.key] || null;
    const run = (body) => hand(['read-recipe', '--course', code, ...(save ? [] : ['--check-only'])], { document: doc, ...body });
    const keep = (r) => {
      store[doc.key] = { recipe: r.recipe, count: r.count, fingerprint: r.fingerprint };
      return { ...base, state: 'recipe', items: r.items || [], flags: r.flags || [], uncovered: r.uncovered || [] };
    };
    let broken = [];
    if (had?.recipe) {
      const r = await run({ recipe: had.recipe, last_count: had.count, last_fingerprint: had.fingerprint });
      if (r.ok) return keep(r);
      broken = r.broken || [];
    } else if (!prepared.tables) return readDoc(code, d, { save });
    // A new recipe from the AI: at most once a day for the site.
    if (o.ask && store._repaired !== today) {
      store._repaired = today;
      base.asked = 1;
      const text = await o.ask({ system: P.recipeSystem(), prompt: P.recipePrompt(doc, prepared), doc, what: 'recipe' });
      const answer = text == null ? null : P.parseRecipe(text);
      if (answer?.tables.length) {
        const r = await run({ answer });
        if (r.ok) return keep(r);
        broken = r.broken?.length ? r.broken : broken;
      }
    }
    // A page that had a working recipe keeps the items read last; one that never had is read line by line.
    if (had?.recipe) return { ...base, state: 'broken', broken };
    const r = await readDoc(code, d, { save });
    return { ...r, asked: r.asked + base.asked };
  }

  /**
   * A class's documents, oldest change first (a later announcement then stands over an earlier one).
   * opts: { save, maxAsks (AI calls this run; the rest wait for the next sync), recipes?: { store, today } }
   * → { docs: [readDoc's answers], asked, waiting }
   */
  async function readClass(code, docs, opts = {}) {
    const out = { docs: [], asked: 0, waiting: 0 };
    const max = opts.maxAsks ?? 30;
    const ordered = [...docs].sort((a, b) => String(a.posted || '').localeCompare(String(b.posted || '')));
    for (const d of ordered) {
      if (!String(d.text || '').trim()) continue;
      if (out.asked >= max && o.ask) {
        out.waiting++;
        continue;
      }
      try {
        const r = d.recipe && opts.recipes ? await readPage(code, d, opts.recipes.store, opts.recipes.today, opts) : await readDoc(code, d, opts);
        out.asked += r.asked;
        out.docs.push(r);
        if (r.state !== 'known') o.log?.(`${code}: “${String(d.title).slice(0, 60)}” ${r.state}: ${r.items.length} item${r.items.length === 1 ? '' : 's'}, ${r.flags.length} to look at`);
      } catch (e) {
        out.docs.push({ key: d.key, title: d.title, state: 'failed', asked: 0, items: [], flags: [], uncovered: [], error: String(e?.message || e).slice(0, 300) });
        o.log?.(`${code}: “${String(d.title).slice(0, 60)}” could not be read: ${String(e?.message || e).slice(0, 200)}`);
      }
    }
    return out;
  }

  const audit = async (code) => lastJson((await o.engine(['reading-audit', '--course', code])).out);
  const flags = async (code) => lastJson((await o.engine(['reading-flags', '--course', code])).out)?.flags || [];
  const settle = async (code, flag, action, pick, note) => lastJson((await o.engine(['reading-settle', '--course', code, '--flag', flag, '--action', action, ...(pick ? ['--pick', pick] : []), ...(note ? ['--note', note] : [])])).out) || { ok: false, error: 'The class database’s checker didn’t answer.' };

  return { readDoc, readPage, readClass, audit, flags, settle };
}

module.exports = { createReader, lastJson };
