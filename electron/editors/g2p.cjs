// English text → Kokoro phonemes, for the "On this PC" voice-over (electron/editors/engine-worker.cjs). A small port of the
// dictionary part of hexgrad's misaki G2P (Apache-2.0): its US "gold" and "silver" pronunciation dictionaries (downloaded
// with the Kokoro model, ~6 MB) plus its -s / -ed / -ing rules and the few words whose sound depends on the next word
// (a, an, the, to). misaki falls back to espeak-ng for words it doesn't know; espeak-ng is GPL, so Kea doesn't ship it
// and uses simple spelling rules instead (rare words and made-up names can sound off; spell them how they're said).
// Pure: no Electron, so the tests load it directly.
'use strict';

const PRIMARY = 'ˈ';
const SECONDARY = 'ˌ';
const VOWELS = new Set('AIOQWYaiuæɑɒɔəɛɜɪʊʌᵻ');
const US_TAUS = new Set('AIOWYiuæɑəɛɪɹʊʌ');
/** Punctuation Kokoro has a sound (a pause) for. */
const PUNCT = new Set(';:,.!?—…"()“”');

/** misaki's grow_dictionary: lower-case words also answer to their Capitalised form, and the other way round. */
function grow(d) {
  const e = {};
  for (const [k, v] of Object.entries(d)) {
    if (k.length < 2) continue;
    const cap = k.charAt(0).toUpperCase() + k.slice(1);
    if (k === k.toLowerCase()) {
      if (k !== cap) e[cap] = v;
    } else if (k === k.charAt(0) + k.slice(1).toLowerCase()) e[k.toLowerCase()] = v;
  }
  return Object.assign(e, d);
}

const ONES = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
const TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];
/** A whole number in words ("one hundred twenty three"); very long numbers are read digit by digit. */
function numberWords(n) {
  if (!Number.isFinite(n) || n < 0 || n >= 1e15) return String(n).split('').map((d) => ONES[Number(d)] || '').join(' ');
  if (n < 20) return ONES[n];
  if (n < 100) return TENS[Math.floor(n / 10)] + (n % 10 ? ` ${ONES[n % 10]}` : '');
  if (n < 1000) return `${ONES[Math.floor(n / 100)]} hundred${n % 100 ? ` ${numberWords(n % 100)}` : ''}`;
  for (const [v, w] of [[1e12, 'trillion'], [1e9, 'billion'], [1e6, 'million'], [1e3, 'thousand']]) {
    if (n >= v) return `${numberWords(Math.floor(n / v))} ${w}${n % v ? ` ${numberWords(n % v)}` : ''}`;
  }
  return String(n);
}
/** Digits as they're said: years (1999 → nineteen ninety nine), decimals, money, percentages, ordinals. */
function sayNumber(raw) {
  let s = raw.replace(/,/g, '');
  let pre = '';
  let post = '';
  if (s.startsWith('$')) {
    s = s.slice(1);
    post = ' dollars';
  }
  if (s.endsWith('%')) {
    s = s.slice(0, -1);
    post += ' percent';
  }
  const ord = /^(\d+)(st|nd|rd|th)$/i.exec(s);
  if (ord) {
    const w = numberWords(Number(ord[1]));
    const last = { one: 'first', two: 'second', three: 'third', five: 'fifth', eight: 'eighth', nine: 'ninth', twelve: 'twelfth' };
    const parts = w.split(' ');
    const tail = parts.pop();
    return parts.concat(last[tail] || (tail.endsWith('y') ? `${tail.slice(0, -1)}ieth` : `${tail}th`)).join(' ');
  }
  if (/^\d+\.\d+$/.test(s)) {
    const [a, b] = s.split('.');
    return `${pre}${numberWords(Number(a))} point ${b.split('').map((d) => ONES[Number(d)]).join(' ')}${post}`;
  }
  if (!/^\d+$/.test(s)) return raw;
  const n = Number(s);
  if (!post && !raw.includes(',') && s.length === 4 && n >= 1100 && n <= 2099 && n % 1000 >= 10 && !(n >= 2000 && n < 2010)) {
    const hi = Math.floor(n / 100);
    const lo = n % 100;
    return `${numberWords(hi)} ${lo < 10 ? `oh ${ONES[lo]}` : numberWords(lo)}`;
  }
  if (post === ' dollars' && n === 1) post = ' dollar';
  return `${pre}${numberWords(n)}${post}`;
}

// ---------- Spelling rules for words the dictionaries don't have ----------
// Longest match first. A rough fallback, not a full English rule set.
const GRAPHEMES = [
  ['tion', 'ʃən'], ['sion', 'ʒən'], ['ture', 'ʧəɹ'], ['ough', 'O'], ['augh', 'ɔ'], ['eigh', 'A'], ['igh', 'I'], ['tch', 'ʧ'], ['dge', 'ʤ'],
  ['sch', 'sk'], ['chr', 'kɹ'], ['ee', 'i'], ['ea', 'i'], ['ie', 'i'], ['oo', 'u'], ['ou', 'W'], ['ow', 'O'], ['ai', 'A'], ['ay', 'A'], ['oa', 'O'], ['oi', 'Y'], ['oy', 'Y'],
  ['au', 'ɔ'], ['aw', 'ɔ'], ['ew', 'u'], ['ue', 'u'], ['ey', 'i'], ['ar', 'ɑɹ'], ['er', 'əɹ'], ['ir', 'ɜɹ'], ['ur', 'ɜɹ'], ['or', 'ɔɹ'],
  ['ch', 'ʧ'], ['sh', 'ʃ'], ['th', 'θ'], ['ph', 'f'], ['wh', 'w'], ['ck', 'k'], ['ng', 'ŋ'], ['qu', 'kw'], ['kn', 'n'], ['wr', 'ɹ'], ['gh', 'ɡ'],
  ['a', 'æ'], ['e', 'ɛ'], ['i', 'ɪ'], ['o', 'ɑ'], ['u', 'ʌ'], ['y', 'ɪ'], ['b', 'b'], ['c', 'k'], ['d', 'd'], ['f', 'f'], ['g', 'ɡ'], ['h', 'h'], ['j', 'ʤ'],
  ['k', 'k'], ['l', 'l'], ['m', 'm'], ['n', 'n'], ['p', 'p'], ['q', 'k'], ['r', 'ɹ'], ['s', 's'], ['t', 't'], ['v', 'v'], ['w', 'w'], ['x', 'ks'], ['z', 'z']
];
const LONG = { a: 'A', e: 'i', i: 'I', o: 'O', u: 'u', y: 'I' };
function spell(word) {
  const w = word.toLowerCase().replace(/[^a-z]/g, '');
  if (!w) return '';
  let out = '';
  for (let i = 0; i < w.length; ) {
    const rest = w.slice(i);
    // Magic e: a vowel, one consonant, a final e ("kate", "bike") makes the vowel long and the e silent.
    if (/^[aeiouy][bcdfgklmnprstvz]e$/.test(rest) && i > 0) {
      out += LONG[rest[0]] + GRAPHEMES.find((g) => g[0] === rest[1])[1];
      break;
    }
    if (rest === 'e' && i > 1) break; // a silent final e
    if (rest === 'y' && i > 0) {
      out += 'i';
      break;
    }
    if (rest[0] === 'c' && /^[eiy]/.test(rest.slice(1))) {
      out += 's';
      i++;
      continue;
    }
    if (rest[0] === 'g' && /^[eiy]/.test(rest.slice(1)) && i > 0) {
      out += 'ʤ';
      i++;
      continue;
    }
    // A vowel at the very end is long ("kea" → kˈiə is in the rules as ea; "go" → ɡˈO).
    if (/^[aeiou]$/.test(rest) && i > 0) {
      out += rest === 'a' ? 'ə' : LONG[rest];
      break;
    }
    const g = GRAPHEMES.find((x) => rest.startsWith(x[0]));
    out += g ? g[1] : '';
    i += g ? g[0].length : 1;
  }
  // Primary stress before the first vowel.
  const k = [...out].findIndex((c) => VOWELS.has(c));
  return k < 0 ? out : [...out].slice(0, k).join('') + PRIMARY + [...out].slice(k).join('');
}

/** misaki's apply_stress, for the stress values this port uses (none, or 0 = unstressed). */
function applyStress(ps, stress) {
  if (ps == null || stress == null) return ps;
  if (stress < -1) return ps.replaceAll(PRIMARY, '').replaceAll(SECONDARY, '');
  if (stress === -1 || ((stress === 0 || stress === -0.5) && ps.includes(PRIMARY))) return ps.replaceAll(SECONDARY, '').replaceAll(PRIMARY, SECONDARY);
  return ps;
}

function makeG2P({ gold = {}, silver = {} } = {}) {
  const golds = grow(gold);
  const silvers = grow(silver);
  const pick = (v) => (v && typeof v === 'object' ? v.DEFAULT ?? Object.values(v).find(Boolean) ?? null : v ?? null);
  const isKnown = (w) => w in golds || w in silvers || (w.length > 1 && w === w.toUpperCase() && w.toLowerCase() in golds);
  function lookup(word) {
    let w = word;
    if (w === w.toUpperCase() && !(w in golds)) w = w.toLowerCase();
    return pick(golds[w]) ?? pick(silvers[w]) ?? null;
  }
  // Acronyms: each letter's own name ("PC" → pˌisˈi).
  function letters(word) {
    const ps = [...word].filter((c) => /[a-z]/i.test(c)).map((c) => pick(golds[c.toUpperCase()]));
    if (!ps.length || ps.some((p) => p == null)) return null;
    const joined = applyStress(ps.join(''), 0);
    const at = joined.lastIndexOf(SECONDARY);
    return at < 0 ? joined : joined.slice(0, at) + PRIMARY + joined.slice(at + 1);
  }
  const _s = (st) => (!st ? null : 'ptkfθ'.includes(st.at(-1)) ? `${st}s` : 'szʃʒʧʤ'.includes(st.at(-1)) ? `${st}ᵻz` : `${st}z`);
  const _ed = (st) => (!st ? null : 'pkfθʃsʧ'.includes(st.at(-1)) ? `${st}t` : st.at(-1) === 'd' ? `${st}ᵻd` : st.at(-1) !== 't' ? `${st}d` : st.length < 2 ? `${st}ɪd` : US_TAUS.has(st.at(-2)) ? `${st.slice(0, -1)}ɾᵻd` : `${st}ᵻd`);
  const _ing = (st) => (!st ? null : st.length > 1 && st.at(-1) === 't' && US_TAUS.has(st.at(-2)) ? `${st.slice(0, -1)}ɾɪŋ` : `${st}ɪŋ`);
  function stems(w) {
    if (w.length >= 3 && w.endsWith('s')) {
      let stem = null;
      if (!w.endsWith('ss') && isKnown(w.slice(0, -1))) stem = w.slice(0, -1);
      else if ((w.endsWith("'s") || (w.length > 4 && w.endsWith('es') && !w.endsWith('ies'))) && isKnown(w.slice(0, -2))) stem = w.slice(0, -2);
      else if (w.length > 4 && w.endsWith('ies') && isKnown(`${w.slice(0, -3)}y`)) stem = `${w.slice(0, -3)}y`;
      if (stem) return _s(lookup(stem));
    }
    if (w.length >= 4 && w.endsWith('d')) {
      let stem = null;
      if (!w.endsWith('dd') && isKnown(w.slice(0, -1))) stem = w.slice(0, -1);
      else if (w.length > 4 && w.endsWith('ed') && !w.endsWith('eed') && isKnown(w.slice(0, -2))) stem = w.slice(0, -2);
      if (stem) return _ed(lookup(stem));
    }
    if (w.length >= 5 && w.endsWith('ing')) {
      let stem = null;
      if (w.length > 5 && isKnown(w.slice(0, -3))) stem = w.slice(0, -3);
      else if (isKnown(`${w.slice(0, -3)}e`)) stem = `${w.slice(0, -3)}e`;
      else if (w.length > 5 && /([bcdgklmnprstvxz])\1ing$|cking$/.test(w) && isKnown(w.slice(0, -4))) stem = w.slice(0, -4);
      if (stem) return _ing(applyStress(lookup(stem), 0.5));
    }
    return null;
  }
  /** One word's phonemes; `nextVowel`: whether the next word starts with a vowel sound (null at the end). */
  function word(raw, nextVowel) {
    const w = raw.replace(/[’‘]/g, "'");
    const lw = w.toLowerCase();
    if (lw === 'a') return w === 'A' && nextVowel === null ? 'ˈA' : 'ɐ';
    if (lw === 'an') return 'ɐn';
    if (lw === 'the') return nextVowel ? 'ði' : 'ðə';
    if (lw === 'to') return nextVowel === null ? pick(golds.to) : nextVowel ? 'tʊ' : 'tə';
    if (w === 'I') return `${SECONDARY}I`;
    if (w in golds || w in silvers) return lookup(w);
    // A short all-capitals word the dictionary doesn't have is said letter by letter (PC, URL).
    if (w.length <= 4 && w === w.toUpperCase() && /^[A-Z]+$/.test(w) && !(lw in golds)) return letters(w) || spell(w);
    if (lw in golds || lw in silvers) return lookup(lw);
    const st = stems(lw);
    if (st) return st;
    if (lw.includes('-')) return lw.split('-').filter(Boolean).map((p) => word(p, null)).join(' ');
    if (lw.endsWith("'") && isKnown(lw.slice(0, -1))) return lookup(lw.slice(0, -1));
    return spell(lw);
  }
  const startsVowel = (ps) => {
    for (const c of ps || '') {
      if (VOWELS.has(c)) return true;
      if (c !== PRIMARY && c !== SECONDARY) return false;
    }
    return false;
  };
  /** Text → [{ text, ps }] in order: words with their phonemes, and punctuation as itself. */
  function tokens(text) {
    const t = String(text || '')
      .replace(/[‘’]/g, "'")
      .replace(/\s*[-–]{2,}\s*|\s+[-–]\s+/g, ' — ')
      .replace(/&/g, ' and ')
      .replace(/\s+/g, ' ');
    const out = [];
    for (const m of t.matchAll(/\$?\d{1,3}(?:,\d{3})+(?:\.\d+)?%?|\$?\d+(?:\.\d+)?(?:%|st|nd|rd|th)?|[A-Za-z]+(?:['-][A-Za-z]+)*'?|[;:,.!?—…"()“”]/g)) {
      const s = m[0];
      if (PUNCT.has(s)) out.push({ text: s, punct: true });
      else if (/^\$?\d/.test(s)) for (const w of sayNumber(s).split(/\s+/).filter(Boolean)) out.push({ text: w });
      else out.push({ text: s });
    }
    // Back to front, so each word knows how the next one starts.
    let next = null;
    for (let i = out.length - 1; i >= 0; i--) {
      if (out[i].punct) {
        next = null;
        continue;
      }
      out[i].ps = word(out[i].text, next) || '';
      next = startsVowel(out[i].ps);
    }
    return out;
  }
  /** Text → one phoneme string, words separated by spaces, punctuation attached ("həlˈO, wˈɜɹld."). */
  function phonemize(text) {
    let s = '';
    for (const tk of tokens(text)) {
      if (tk.punct) {
        if ('(“"'.includes(tk.text) && s && !s.endsWith(' ')) s += ' ';
        s = s.replace(/ $/, '') + tk.text + ('(“'.includes(tk.text) ? '' : ' ');
      } else if (tk.ps) s += `${tk.ps} `;
    }
    return s.trim();
  }
  return { phonemize, tokens, word };
}

/** Phonemes → Kokoro token ids (unknown symbols dropped), from the model's tokenizer.json vocab. */
function toIds(ps, vocab) {
  const ids = [];
  for (const c of ps) if (vocab[c] !== undefined) ids.push(vocab[c]);
  return ids;
}

/**
 * Text in pieces Kokoro can say in one go (at most `max` phoneme tokens each), split between sentences, then at commas,
 * then between words. Returns phoneme strings.
 */
function phonemeChunks(g2p, text, max = 500) {
  const sentences = String(text || '')
    .split(/(?<=[.!?…])\s+|\n+/)
    .map((x) => x.trim())
    .filter(Boolean);
  const out = [];
  let cur = '';
  const push = (ps) => {
    if (!ps) return;
    if (cur && [...cur].length + 1 + [...ps].length > max) {
      out.push(cur);
      cur = ps;
    } else cur = cur ? `${cur} ${ps}` : ps;
  };
  for (const s of sentences) {
    const ps = g2p.phonemize(s);
    if ([...ps].length <= max) push(ps);
    else
      for (const piece of ps.split(/(?<=[,;:]) /)) {
        if ([...piece].length <= max) push(piece);
        else for (const w of piece.split(' ')) push(w);
      }
  }
  if (cur) out.push(cur);
  return out;
}

module.exports = { makeG2P, toIds, phonemeChunks, sayNumber, numberWords, spell };
