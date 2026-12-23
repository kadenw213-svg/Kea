// A lesson's Markdown, with its math typeset (offline, MathJax) once drawn and readable text until then. Math already
// drawn once (anywhere) is put in straight away from the cache, so a paragraph drawn again doesn't flash plain text.
// React leaves the markup alone while the text is the same, so a finished paragraph is typeset once.
import { memo, useEffect, useMemo, useRef } from 'react';
import MarkdownIt from 'markdown-it';
import { cachedSvg, texToSvg } from '../../../../src/lib/tex';
import { useLessonEnv } from './env';

const md = new MarkdownIt({ html: false, linkify: true, breaks: false });
md.renderer.rules.link_open = (tokens, i, options, _env, self) => {
  tokens[i].attrSet('target', '_blank');
  tokens[i].attrSet('rel', 'noreferrer');
  return self.renderToken(tokens, i, options);
};
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
// (Without the desktop's converter: the LaTeX with its commands' backslashes and braces taken out.)
const plainTex = (t: string) => t.replace(/\\(?:text|mathrm)\{([^{}]*)\}/g, '$1').replace(/\\([A-Za-z]+)/g, '$1').replace(/[{}]/g, '');

export function lessonHtml(text: string, texText: (t: string) => string = plainTex): string {
  const tex: { t: string; d: boolean }[] = [];
  // Math out of the way first, so Markdown doesn't read its _ and * as emphasis.
  const src = text.replace(/\$\$([\s\S]+?)\$\$|\\\[([\s\S]+?)\\\]|\$([^$\n]+?)\$|\\\(([\s\S]+?)\\\)/g, (_m, a, b, c, d) => {
    tex.push({ t: (a ?? b ?? c ?? d).trim(), d: a != null || b != null });
    return `@@TEX${tex.length - 1}@@`;
  });
  return md.render(src).replace(/@@TEX(\d+)@@/g, (_m, i) => {
    const x = tex[Number(i)];
    const hit = cachedSvg(x.t, x.d);
    if (hit && hit.startsWith('<svg') && !/math-error/.test(hit)) return `<span class="tx${x.d ? ' display' : ''}" data-tex="${esc(x.t)}" data-done>${hit}</span>`;
    return `<span class="tx${x.d ? ' display' : ''}" data-tex="${esc(x.t)}">${esc(texText(x.t))}</span>`;
  });
}

export const LessonText = memo(function LessonText({ text, className, bare }: { text: string; className?: string; /** Only `className`, without the lesson's own text styles (the Teach me this chat wears the sidebar's). */ bare?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const env = useLessonEnv();
  const html = useMemo(() => lessonHtml(text, env.texText), [text, env.texText]);
  useEffect(() => {
    let live = true;
    const spans = [...(ref.current?.querySelectorAll<HTMLElement>('span.tx:not([data-done])') || [])];
    if (!spans.length) return;
    (async () => {
      for (const s of spans) {
        const svg = await texToSvg(s.dataset.tex || '', s.classList.contains('display')).catch(() => '');
        if (!live) return;
        if (svg && !/math-error/.test(svg)) (s.innerHTML = svg), s.setAttribute('data-done', '');
      }
    })();
    return () => {
      live = false;
    };
  }, [html]);
  return <div ref={ref} className={bare ? className : `tc-text${className ? ` ${className}` : ''}`} dangerouslySetInnerHTML={{ __html: html }} />;
});
