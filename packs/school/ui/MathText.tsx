// Math in study text, drawn as math: questions are written as plain text, where an exponent reads "(1.00375)^72" or
// "e^(0.038·10)" and a subscript "log_b(x)". These become real superscripts and subscripts (nested where they nest),
// and the few LaTeX commands a writer might slip in become their symbols. Blanks ("____") and prices ("$8,000") are
// left as they are.
//
// Unicode superscripts already in the text ("Fe³⁺", "SCN⁻", "m²") are drawn as real superscripts too: the study fonts
// (Segoe UI Variable Display in a question's words) draw those characters tiny and crowded against the letters, so an
// ion's charge was unreadable (usability retest, 2026-12-13).
//
// mathPlain() is the same text for places that can only hold plain characters (a native <select>'s options, which
// showed "P_fV_f" raw): lowered and raised parts in Unicode's own characters where it has them ("P_1V_1" → "P₁V₁"),
// and otherwise written plainly, the same way for every part of one text ("P_fV_f/T_f" → "PfVf/Tf", "P_He" → "P(He)").
import { Fragment, ReactNode } from 'react';

export const LATEX: Record<string, string> = {
  times: '×', cdot: '·', div: '÷', pm: '±', mp: '∓', le: '≤', leq: '≤', ge: '≥', geq: '≥', ne: '≠', neq: '≠', approx: '≈',
  to: '→', rightarrow: '→', leftarrow: '←', rightleftharpoons: '⇌', infty: '∞', circ: '°', degree: '°',
  Delta: 'Δ', delta: 'δ', alpha: 'α', beta: 'β', gamma: 'γ', lambda: 'λ', mu: 'μ', pi: 'π', theta: 'θ', sigma: 'σ', Sigma: 'Σ',
  omega: 'ω', Omega: 'Ω', rho: 'ρ', epsilon: 'ε', nu: 'ν', sqrt: '√', ln: 'ln', log: 'log', sin: 'sin', cos: 'cos', tan: 'tan'
};

/** Plain text with the LaTeX a writer may have slipped in turned into symbols ("\frac{a}{b}" → "(a)/(b)"). */
function unlatex(s: string) {
  return s
    .replace(/\\\(|\\\)|\\\[|\\\]/g, '')
    .replace(/\\frac\{([^{}]*)\}\{([^{}]*)\}/g, (_m, a, b) => `${/^[\w.]+$/.test(a) ? a : `(${a})`}/${/^[\w.]+$/.test(b) ? b : `(${b})`}`)
    .replace(/\\text\{([^{}]*)\}|\\mathrm\{([^{}]*)\}/g, (_m, a, b) => a ?? b)
    .replace(/\\sqrt\{([^{}]*)\}/g, '√($1)')
    .replace(/\\([A-Za-z]+)/g, (m, name) => LATEX[name] ?? m);
}

// What can carry a subscript: a letter, a digit, a closing parenthesis, a Greek letter or one already lowered (Vᵢ).
const SUB_AFTER = /[A-Za-z0-9)Ͱ-Ͽᵢ-ᵪ₀-ₜ]/;
// An unbracketed subscript's body, so it stops where the next symbol starts: digits only ("H_2O" lowers the 2, not
// "2O"); an all-capitals run ("V_STP", "N_A"); or a letter and the lowercase letters and digits after it ("d_gas",
// "r_max", "K_a1"), never the capital that starts the next symbol ("P_fV_f" is P_f times V_f, "N_fN_m" N_f times N_m).
const SUB_BODY = /^(?:\d+|[A-Z]+(?![a-z])\d*|[A-Za-z][a-z0-9]*)/;

// Unicode superscript characters and what they stand for (drawn as a real <sup>, with a true minus sign).
const UNI_SUP: Record<string, string> = { '⁰': '0', '¹': '1', '²': '2', '³': '3', '⁴': '4', '⁵': '5', '⁶': '6', '⁷': '7', '⁸': '8', '⁹': '9', '⁺': '+', '⁻': '−', '⁼': '=', '⁽': '(', '⁾': ')', 'ⁿ': 'n' };
const UNI_SUP_RUN = /^[⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻⁼⁽⁾ⁿ]+/;
const HAS_MATH = /[\^_\\⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻⁼⁽⁾]/;

/** The text as a small tree: plain runs, and raised or lowered parts (which nest). */
type MathNode = string | { sup: MathNode[] } | { sub: MathNode[] };

/** The end of the group opening at s[i] ("(" or "{"), or -1. */
function closing(s: string, i: number) {
  const open = s[i];
  const close = open === '(' ? ')' : '}';
  let depth = 0;
  for (let j = i; j < s.length; j++) {
    if (s[j] === open) depth++;
    else if (s[j] === close && --depth === 0) return j;
  }
  return -1;
}

function parse(s: string, uniSup: boolean): MathNode[] {
  const out: MathNode[] = [];
  let text = '';
  const flush = () => {
    if (text) out.push(text);
    text = '';
  };
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    const prev = s[i - 1] || '';
    const nextCh = s[i + 1] || '';
    // ("Fe³⁺": the run ³⁺ raised as "3+"; only after something it can belong to, so a lone "²" in a list stays.)
    if (uniSup && UNI_SUP[ch] && (/\S/.test(prev) || i === 0)) {
      const run = UNI_SUP_RUN.exec(s.slice(i))![0];
      flush();
      out.push({ sup: [[...run].map((c) => UNI_SUP[c]).join('')] });
      i += run.length - 1;
      continue;
    }
    const isSup = ch === '^';
    // A subscript: one underscore after a letter, digit or Greek letter, followed by a letter/digit/group ("log_b",
    // "x_1", "K_{sp}", "λ_max"), never part of a blank ("____").
    const isSub = ch === '_' && SUB_AFTER.test(prev) && /[A-Za-z0-9({]/.test(nextCh) && prev !== '_' && nextCh !== '_';
    if (!isSup && !isSub) {
      text += ch;
      continue;
    }
    let body = '';
    let end = i;
    if (nextCh === '(' || nextCh === '{') {
      const j = closing(s, i + 1);
      if (j < 0) {
        text += ch;
        continue;
      }
      // (Parentheses stay when they group more than one thing: "e^(rt)" shows as e with "rt" raised.)
      body = s.slice(i + 2, j);
      end = j;
    } else {
      // (An ion's charge counts: "Ag^+", "SO4^2-"; a sign followed by more math, as in "e^x-1", doesn't.)
      const m = (isSup ? /^[-−+]?[A-Za-z0-9.]*(?:[-−+](?![A-Za-z0-9(]))?/ : SUB_BODY).exec(s.slice(i + 1));
      if (!m || !m[0]) {
        text += ch;
        continue;
      }
      // (A trailing period ends the sentence, not the exponent.)
      body = m[0].replace(/\.$/, '');
      end = i + body.length;
    }
    flush();
    out.push(isSup ? { sup: parse(body, uniSup) } : { sub: parse(body, uniSup) });
    i = end;
  }
  flush();
  return out;
}

function render(nodes: MathNode[]): ReactNode[] {
  return nodes.map((n, i) =>
    typeof n === 'string' ? <Fragment key={i}>{n}</Fragment> : 'sup' in n ? <sup key={i}>{render(n.sup)}</sup> : <sub key={i}>{render(n.sub)}</sub>
  );
}

/** Study text (a question, a choice, an explanation, a card side) with its math drawn as math. */
export function MathText({ text }: { text: string | number | null | undefined }) {
  const s = text == null ? '' : String(text);
  if (!HAS_MATH.test(s)) return <>{s}</>;
  return <>{render(parse(unlatex(s), true))}</>;
}

// Unicode's raised and lowered characters, for plain text. (No capital letter has a lowered form, and b, c, d, f, g, q,
// w, y and z have none either.)
const PLAIN_SUB: Record<string, string> = {
  '0': '₀', '1': '₁', '2': '₂', '3': '₃', '4': '₄', '5': '₅', '6': '₆', '7': '₇', '8': '₈', '9': '₉', '+': '₊', '-': '₋', '−': '₋', '=': '₌', '(': '₍', ')': '₎',
  a: 'ₐ', e: 'ₑ', h: 'ₕ', i: 'ᵢ', j: 'ⱼ', k: 'ₖ', l: 'ₗ', m: 'ₘ', n: 'ₙ', o: 'ₒ', p: 'ₚ', r: 'ᵣ', s: 'ₛ', t: 'ₜ', u: 'ᵤ', v: 'ᵥ', x: 'ₓ'
};
const PLAIN_SUP: Record<string, string> = {
  '0': '⁰', '1': '¹', '2': '²', '3': '³', '4': '⁴', '5': '⁵', '6': '⁶', '7': '⁷', '8': '⁸', '9': '⁹', '+': '⁺', '-': '⁻', '−': '⁻', '=': '⁼', '(': '⁽', ')': '⁾',
  a: 'ᵃ', b: 'ᵇ', c: 'ᶜ', d: 'ᵈ', e: 'ᵉ', f: 'ᶠ', g: 'ᵍ', h: 'ʰ', i: 'ⁱ', j: 'ʲ', k: 'ᵏ', l: 'ˡ', m: 'ᵐ', n: 'ⁿ', o: 'ᵒ', p: 'ᵖ', r: 'ʳ', s: 'ˢ', t: 'ᵗ', u: 'ᵘ', v: 'ᵛ', w: 'ʷ', x: 'ˣ', y: 'ʸ', z: 'ᶻ'
};

/** Every subscript in the text has lowered characters for all of it. */
const lowerable = (nodes: MathNode[]): boolean =>
  nodes.every((n) => typeof n === 'string' || ('sub' in n ? [...plain(n.sub, false)].every((c) => PLAIN_SUB[c]) && lowerable(n.sub) : lowerable(n.sup)));

/** `lower`: subscripts in lowered characters (every one in the text has them); otherwise written plainly. */
// (Lowered letters already in the text, for writing it all plainly: "PᵢVᵢ = P_fV_f" → "PiVi = PfVf", not half and half.)
const UNI_SUB_LETTER: Record<string, string> = { 'ₐ': 'a', 'ₑ': 'e', 'ₕ': 'h', 'ᵢ': 'i', 'ⱼ': 'j', 'ₖ': 'k', 'ₗ': 'l', 'ₘ': 'm', 'ₙ': 'n', 'ₒ': 'o', 'ₚ': 'p', 'ᵣ': 'r', 'ₛ': 's', 'ₜ': 't', 'ᵤ': 'u', 'ᵥ': 'v', 'ₓ': 'x' };

function plain(nodes: MathNode[], lower: boolean): string {
  return nodes
    .map((n) => {
      if (typeof n === 'string') return lower ? n : n.replace(/[ₐₑₕᵢⱼₖₗₘₙₒₚᵣₛₜᵤᵥₓ]/g, (c) => UNI_SUB_LETTER[c]);
      if ('sub' in n) {
        const inner = plain(n.sub, lower);
        if (lower) return [...inner].map((c) => PLAIN_SUB[c]).join('');
        return [...inner].length > 1 ? `(${inner})` : inner;
      }
      const inner = plain(n.sup, lower);
      if ([...inner].every((c) => PLAIN_SUP[c])) return [...inner].map((c) => PLAIN_SUP[c]).join('');
      return `^${[...inner].length > 1 ? `(${inner})` : inner}`;
    })
    .join('');
}

/**
 * The same study text for places that hold only plain characters (a native dropdown's options): never a raw "_" or
 * "^". Subscripts lowered when every one in the text can be ("P_1V_1" → "P₁V₁", "T_i" → "Tᵢ"), else written plainly
 * ("P_fV_f" → "PfVf": Unicode has no lowered f; "P_He" → "P(He)"); exponents raised ("x^2" → "x²"); LaTeX as symbols.
 */
export function mathPlain(text: string | number | null | undefined): string {
  const s = text == null ? '' : String(text);
  if (!HAS_MATH.test(s)) return s;
  const tree = parse(unlatex(s), false);
  return plain(tree, lowerable(tree));
}
