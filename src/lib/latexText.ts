// LaTeX as readable text ("E=mc^{2}" → "E = mc²", "\frac{n}{V}" → "n/V"): for places that show an equation as plain
// words (a lesson read aloud, a copied line). Drawing an equation is tex.ts.
const GREEK: Record<string, string> = {
  alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', epsilon: 'ε', varepsilon: 'ε', zeta: 'ζ', eta: 'η', theta: 'θ', vartheta: 'θ', iota: 'ι', kappa: 'κ', lambda: 'λ', mu: 'μ', nu: 'ν',
  xi: 'ξ', pi: 'π', rho: 'ρ', sigma: 'σ', tau: 'τ', upsilon: 'υ', phi: 'φ', varphi: 'φ', chi: 'χ', psi: 'ψ', omega: 'ω', Gamma: 'Γ', Delta: 'Δ', Theta: 'Θ', Lambda: 'Λ', Xi: 'Ξ',
  Pi: 'Π', Sigma: 'Σ', Phi: 'Φ', Psi: 'Ψ', Omega: 'Ω'
};
const SYMBOLS: Record<string, string> = {
  cdot: '·', times: '×', div: '÷', pm: '±', mp: '∓', leq: '≤', le: '≤', geq: '≥', ge: '≥', neq: '≠', ne: '≠', approx: '≈', sim: '∼', simeq: '≃', equiv: '≡', propto: '∝', to: '→',
  rightarrow: '→', longrightarrow: '→', leftarrow: '←', Rightarrow: '⇒', leftrightarrow: '↔', rightleftharpoons: '⇌', infty: '∞', sum: 'Σ', prod: '∏', int: '∫', oint: '∮',
  partial: '∂', nabla: '∇', circ: '°', degree: '°', ldots: '…', cdots: '⋯', dots: '…', in: '∈', notin: '∉', subset: '⊂', cup: '∪', cap: '∩', forall: '∀', exists: '∃', hbar: 'ħ',
  ell: 'ℓ', angle: '∠', perp: '⊥', parallel: '∥', prime: '′', langle: '⟨', rangle: '⟩', vert: '|', lvert: '|', rvert: '|', mid: '|', thickapprox: '≈', thicksim: '∼', cong: '≅', ll: '≪', gg: '≫', iff: '⇔', implies: '⇒', mapsto: '↦', uparrow: '↑', downarrow: '↓', star: '⋆', ast: '∗', bullet: '•', emptyset: '∅', varnothing: '∅', triangle: '△', square: '□',
  lfloor: '⌊', rfloor: '⌋', lceil: '⌈', rceil: '⌉', percent: '%'
};
const SUP: Record<string, string> = Object.fromEntries([...'0123456789+-=()ni'].map((c, k) => [c, '⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻⁼⁽⁾ⁿⁱ'[k]]));
const SUB: Record<string, string> = Object.fromEntries([...'0123456789+-=()aeoxhklmnpst'].map((c, k) => [c, '₀₁₂₃₄₅₆₇₈₉₊₋₌₍₎ₐₑₒₓₕₖₗₘₙₚₛₜ'[k]]));
const KEEP_CONTENT = new Set(['text', 'textrm', 'textit', 'textbf', 'mathrm', 'mathbf', 'mathit', 'mathsf', 'mathcal', 'mathbb', 'boldsymbol', 'operatorname', 'mbox', 'ce', 'rm', 'vec', 'hat', 'bar', 'overline', 'underline', 'tilde', 'dot']);
const FUNCTIONS = new Set(['log', 'ln', 'lg', 'sin', 'cos', 'tan', 'sec', 'csc', 'cot', 'arcsin', 'arccos', 'arctan', 'sinh', 'cosh', 'tanh', 'exp', 'lim', 'max', 'min', 'det', 'sup', 'inf', 'arg', 'deg', 'gcd', 'Pr']);
const DROP = new Set(['left', 'right', 'big', 'Big', 'bigg', 'Bigg', 'bigl', 'bigr', 'Bigl', 'Bigr', 'displaystyle', 'textstyle', 'scriptstyle', 'limits', 'nolimits']);

export function latexToText(src: string): string {
  let i = 0;
  const wrap = (raw: string, a = raw.trim()) => (/^[\p{L}\p{N}.′·_⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻ⁿⁱ₀₁₂₃₄₅₆₇₈₉ₐₑₒₓₕₖₗₘₙₚₛₜ]+$/u.test(a) ? a : `(${a})`);
  const script = (g: string, sup: boolean) => {
    const map = sup ? SUP : SUB;
    // No Unicode version (like a subscript B): "_B", with a thin space so "k_B N_A" doesn't run together.
    return [...g].every((c) => map[c]) ? [...g].map((c) => map[c]).join('') : `${sup ? '^' : '_'}${wrap(g)} `;
  };
  const arg = (): string => {
    while (src[i] === ' ') i++;
    if (src[i] === '{') {
      i++;
      const out = seq('}');
      i++;
      return out;
    }
    if (src[i] === '\\') return command();
    return src[i++] ?? '';
  };
  const command = (): string => {
    i++;
    let name = '';
    if (/[a-zA-Z]/.test(src[i] || '')) {
      while (i < src.length && /[a-zA-Z]/.test(src[i])) name += src[i++];
      // LaTeX ignores spaces after a command word ("\Delta G" is ΔG).
      while (src[i] === ' ') i++;
    } else name = src[i++] ?? '';
    if (name === '\\') return '; ';
    if ([',', ';', ':', ' ', 'quad', 'qquad'].includes(name)) return ' ';
    if (name === '!') return '';
    if (name === 'frac' || name === 'dfrac' || name === 'tfrac') {
      const a = arg();
      const b = arg();
      return `${wrap(a)}/${wrap(b)}`;
    }
    if (name === 'sqrt') {
      let n = '';
      if (src[i] === '[') {
        const close = src.indexOf(']', i);
        n = src.slice(i + 1, close);
        i = close + 1;
      }
      return `${n ? script(n, true) : ''}√${wrap(arg())}`;
    }
    if (name === 'begin' || name === 'end') {
      arg();
      return '';
    }
    if (KEEP_CONTENT.has(name)) return arg();
    if (DROP.has(name)) {
      if (src[i] === '.') i++;
      return '';
    }
    // Function names keep a space before their argument ("sin x", "log x"), but not before a sub/superscript.
    if (FUNCTIONS.has(name)) return name + (src[i] === '_' || src[i] === '^' || src[i] === '(' ? '' : ' ');
    return GREEK[name] ?? SYMBOLS[name] ?? name;
  };
  const seq = (end?: string): string => {
    let out = '';
    while (i < src.length && src[i] !== end) {
      const c = src[i];
      if (c === '^' || c === '_') {
        i++;
        out += script(arg(), c === '^');
      } else if (c === '{') {
        i++;
        out += seq('}');
        i++;
      } else if (c === '\\') out += command();
      else if (c === '&') i++;
      else if (c === '~') (i++, (out += ' '));
      else (i++, (out += c));
    }
    return out;
  };
  return seq()
    .replace(/\s*([=<>≤≥≈≠→⇌⇒±≡∝])\s*/g, ' $1 ')
    .replace(/\s{2,}/g, ' ')
    .replace(/\s+([,.;)])/g, '$1')
    .replace(/\(\s+/g, '(')
    .trim();
}
