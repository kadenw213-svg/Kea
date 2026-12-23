// Note lines: one thing Kea knows, on one line, with an id so it can be changed or taken back by itself.
//
//   ## People and availability
//   - Ana Ruiz is off Dec 20, 2026 to Jan 3, 2027. <!-- {"id":"k3f9a2","at":"2026-12-11","until":"2027-01-03"} -->
//
// About-me, the brief's "Always" lines and the notes folded in from older Keas are made of these (the same line the
// older notes files used, src/lib/notesCore.ts, so nothing is lost folding them in: id, dates, source and pin stay).
// A line typed by hand with no comment gets its id from its words. One line a thing keeps a change a one-line diff,
// so sync moves little.
// No Electron in here.
'use strict';

const TEXT_MAX = 300;
const ISO = /^\d{4}-\d{2}-\d{2}$/;
const META = /\s*<!--\s*(\{.*\})\s*-->\s*$/;
const HISTORY = 'Earlier versions';

// (The same hash and id shape as notesCore.ts newId, so a line with no id gets the id the older Kea gave it.)
const hash = (s) => {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return (h >>> 0).toString(36);
};
const normText = (s) => String(s || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const oneLine = (s) => String(s ?? '').replace(/<!--|-->/g, '').replace(/\s+/g, ' ').trim();
const cleanText = (s, max = TEXT_MAX) => {
  const t = oneLine(s);
  return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t;
};
function newId(text, used, salt = '') {
  let id = `n${hash(`${normText(text)}|${salt}`).slice(0, 6)}`;
  for (let i = 1; used.has(id); i++) id = `n${hash(`${normText(text)}|${salt}|${i}`).slice(0, 6)}`;
  return id;
}

/**
 * The lines in a file's text: { head (what comes before the first heading or line: a title, a few words), lines:
 * [{ id, subject, text, at?, until?, src?, doc?, pin?, by?, old?, cat? }], flags }.
 * `subject`: the heading a line is under ('' before any). Lines under "Earlier versions" are history (`old`).
 * `flags`: what a `<!-- kea-notes {…} -->` line says (older folder files: { capture: false }).
 */
function parse(md) {
  const lines = [];
  const used = new Set();
  const head = [];
  let subject = '';
  let history = false;
  let started = false;
  let flags = {};
  const rows = String(md || '').replace(/\r\n/g, '\n').split('\n');
  for (let row = 0; row < rows.length; row++) {
    const raw = rows[row];
    const fm = /^<!--\s*kea-notes\s*(\{.*\})\s*-->\s*$/.exec(raw.trim());
    if (fm) {
      try {
        flags = { ...flags, ...JSON.parse(fm[1]) };
      } catch {}
      continue;
    }
    const h = /^##\s+(.+?)\s*$/.exec(raw);
    if (h) {
      started = true;
      history = h[1].trim().toLowerCase() === HISTORY.toLowerCase();
      if (!history) subject = h[1].trim();
      continue;
    }
    const m = /^\s*[-*]\s+(.+?)\s*$/.exec(raw);
    if (!m) {
      if (!started) head.push(raw);
      continue;
    }
    started = true;
    let text = m[1];
    let meta = {};
    const mm = META.exec(text);
    if (mm) {
      try {
        meta = JSON.parse(mm[1]) || {};
        text = text.slice(0, mm.index);
      } catch {
        meta = {};
      }
    }
    // (A line may be longer than a note Kea writes: what the person typed is kept whole.)
    text = cleanText(text, 2000);
    if (!text) continue;
    const f = { id: typeof meta.id === 'string' && /^[\w-]{1,24}$/.test(meta.id) && !used.has(meta.id) ? meta.id : newId(text, used, used.has(meta.id) ? String(lines.length) : ''), subject: history ? String(meta.cat || subject || '') : subject, text, row };
    used.add(f.id);
    if (ISO.test(meta.at)) f.at = meta.at;
    if (ISO.test(meta.until)) f.until = meta.until;
    if (typeof meta.src === 'string' && meta.src) f.src = oneLine(meta.src).slice(0, 200);
    if (typeof meta.doc === 'string' && meta.doc) f.doc = meta.doc.replace(/\\/g, '/').slice(0, 300);
    if (meta.pin === true) f.pin = true;
    if (meta.by === 'you') f.by = 'you';
    if (history) f.old = typeof meta.old === 'string' && meta.old ? meta.old : 'x';
    lines.push(f);
  }
  return { head: head.join('\n').trim(), lines, flags };
}

const metaOf = (f) => {
  const m = { id: f.id };
  if (f.old) m.cat = f.subject;
  for (const k of ['at', 'until', 'src', 'doc']) if (f[k]) m[k] = f[k];
  if (f.pin) m.pin = true;
  if (f.by) m.by = f.by;
  if (f.old) m.old = f.old;
  return ` <!-- ${JSON.stringify(m)} -->`;
};
const lineOf = (f) => `- ${f.text}${metaOf(f)}`;

/**
 * A file's text with one more line at the end of the section under `## heading` (the section is made at the end when
 * it isn't there; no heading: at the very end). Everything else in the text stays as it is, prose included.
 */
function addUnder(text, heading, line) {
  const rows = String(text || '').replace(/\r\n/g, '\n').replace(/\s+$/, '').split('\n');
  if (rows.length === 1 && !rows[0]) rows.length = 0;
  const want = String(heading || '').trim().toLowerCase();
  const at = want ? rows.findIndex((l) => /^##\s+/.test(l) && l.replace(/^##\s+/, '').trim().toLowerCase() === want) : -1;
  if (!want) {
    // (No heading: the top part, before the first section, so a line never lands under "Earlier versions".)
    let end = rows.findIndex((l) => /^##\s/.test(l));
    if (end < 0) end = rows.length;
    while (end > 0 && !rows[end - 1].trim()) end--;
    const gap = end > 0 && !/^\s*[-*]\s/.test(rows[end - 1]);
    rows.splice(end, 0, ...(gap ? ['', line] : [line]), ...(end < rows.length && rows[end] !== '' && /^##\s/.test(rows[end]) ? [''] : []));
  } else if (at < 0) {
    if (rows.length) rows.push('');
    rows.push(`## ${String(heading).trim()}`, line);
  } else {
    let end = at + 1;
    while (end < rows.length && !/^#{1,2}\s/.test(rows[end])) end++;
    while (end > at + 1 && !rows[end - 1].trim()) end--;
    rows.splice(end, 0, line);
  }
  return `${rows.join('\n')}\n`;
}
/** A file's text with the line of that id replaced (`line` null: taken out). null when no line has the id. */
function setLine(text, id, line) {
  const f = parse(text).lines.find((l) => l.id === id);
  if (!f) return null;
  const rows = String(text || '').replace(/\r\n/g, '\n').split('\n');
  if (line === null) rows.splice(f.row, 1);
  else rows[f.row] = line;
  return `${rows.join('\n').replace(/\s+$/, '')}\n`;
}

/** The text for lines: the head, each subject in the order it first appears, history last. */
function write(head, lines) {
  const parts = head ? [head] : [];
  const live = lines.filter((f) => !f.old);
  const subjects = [...new Set(live.map((f) => f.subject || ''))];
  for (const s of subjects) {
    const list = live.filter((f) => (f.subject || '') === s);
    if (parts.length) parts.push('');
    if (s) parts.push(`## ${s}`);
    parts.push(...list.map(lineOf));
  }
  const old = lines.filter((f) => f.old);
  if (old.length) parts.push('', `## ${HISTORY}`, ...old.map(lineOf));
  return `${parts.join('\n')}\n`;
}

// ---------- What notes never keep ----------
const luhn = (digits) => {
  let sum = 0;
  for (let i = 0; i < digits.length; i++) {
    let d = +digits[digits.length - 1 - i];
    if (i % 2) d = d * 2 > 9 ? d * 2 - 9 : d * 2;
    sum += d;
  }
  return sum % 10 === 0;
};
const SECRET = [
  [/\b(passwords?|passcodes?|passphrases?|pin( code| number)?|login codes?|one[- ]time codes?|2fa codes?|otp|security codes?|verification codes?|recovery codes?|api keys?|secret keys?|access tokens?|private keys?|seed phrases?)\s*(is|are|was|=|:)\s*\S/i, 'a password, code or key'],
  [/\b(sk|pk|rk)-[A-Za-z0-9_-]{12,}|\bgh[pousr]_[A-Za-z0-9]{20,}|\bAKIA[0-9A-Z]{16}\b|\beyJ[A-Za-z0-9_-]{10,}\.|\b(?=[A-Za-z0-9]*\d)(?=[A-Za-z0-9]*[A-Za-z])[A-Za-z0-9]{32,}\b/, 'a key or token'],
  [/\b(cvv|cvc|card numbers?|routing numbers?|account numbers?|iban)\s*(is|are|was|=|:)?\s*[\d*]{3,}/i, 'card or bank details']
];
/**
 * Why a text can't be kept in a note ('' when it can): a password, a sign-in code, a key or token, a card or bank
 * number. (Saying where the password field is, or that a site sends a code, is fine: only the secret itself is not.)
 */
function privateReason(text) {
  const t = String(text || '');
  for (const [re, why] of SECRET) if (re.test(t)) return why;
  for (const m of t.matchAll(/\b(?:\d[ -]?){13,19}\b/g)) if (luhn(m[0].replace(/\D/g, ''))) return 'a card number';
  return '';
}

module.exports = { parse, write, lineOf, addUnder, setLine, newId, cleanText, normText, hash, privateReason, HISTORY, TEXT_MAX };
