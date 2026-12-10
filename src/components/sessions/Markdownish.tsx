// A reply's Markdown as the chat shows it (no raw HTML from the transcript ever runs: markdown-it with html off, as the
// AI panel uses). Links open outside Kea.
import { useMemo } from 'react';
import MarkdownIt from 'markdown-it';

const md = new MarkdownIt({ html: false, linkify: true, breaks: true });

export function Markdownish({ text }: { text: string }) {
  const html = useMemo(() => md.render(String(text || '').slice(0, 40000)), [text]);
  return (
    <div
      className="ss-md"
      dangerouslySetInnerHTML={{ __html: html }}
      onClick={(e) => {
        const a = (e.target as HTMLElement).closest('a');
        if (a) {
          e.preventDefault();
          window.open(a.getAttribute('href') || '', '_blank', 'noopener');
        }
      }}
    />
  );
}
