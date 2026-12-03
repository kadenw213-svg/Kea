import { memo, useEffect, useRef, useState } from 'react';
import { CloudDownload } from 'lucide-react';
import type { FilePreview } from '../../lib/api';
import { cachedPreview, getPreview } from '../../lib/previews';
import { extOf } from '../../lib/fileTypes';
import { FileIcon } from '../FileIcon';
import { SlideView } from '../../editors/slides/SlideView';
import { safeFragment } from '../../lib/docSanitize';

/**
 * A document's first page: cleaned by DOMPurify and inserted as nodes, never turned back into a string and parsed
 * again (how mutation XSS gets past a sanitizer). The same cleaning as the phone's viewer.
 */
function SafeDoc({ html }: { html: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.replaceChildren(safeFragment(html));
  }, [html]);
  return <div className="pv-doc" ref={ref} />;
}

// One shared observer scales every preview "page" to its card width (pages render at a fixed size).
const scaler = new ResizeObserver((entries) => {
  for (const e of entries) {
    const el = e.target as HTMLElement;
    const natural = Number(el.dataset.w) || 600;
    el.style.setProperty('--s', String(e.contentRect.width / natural));
  }
});
// Previews are made on the main thread (a WebP encode, a .docx unzip, a PDF page draw): made while the list scrolls,
// they dropped frames (research/2026-12-03-ui-stutter.md, cause 4). So new ones start only once scrolling has been
// still for 150 ms, one at a time when the page is idle.
let lastScroll = 0;
const waiting = new Set<() => Promise<unknown> | unknown>();
let timer: ReturnType<typeof setTimeout> | null = null;
const idle = (fn: () => void) => ((window as any).requestIdleCallback ? (window as any).requestIdleCallback(fn, { timeout: 500 }) : setTimeout(fn, 0));
let busy = false;
function flush() {
  timer = null;
  if (busy) return;
  const quiet = performance.now() - lastScroll;
  if (quiet < 150) return void (timer = setTimeout(flush, 150 - quiet + 5));
  const next = waiting.values().next();
  if (next.done) return;
  waiting.delete(next.value);
  busy = true;
  idle(() => {
    // (The next one waits for this one: a fast scroll after it starts doesn't meet a queue of them.)
    Promise.resolve()
      .then(() => next.value())
      .catch(() => {})
      .finally(() => {
        busy = false;
        if (waiting.size && !timer) timer = setTimeout(flush, 0);
      });
  });
}
const whenStill = (fn: () => Promise<unknown> | unknown) => {
  waiting.add(fn);
  if (!timer && !busy) timer = setTimeout(flush, 0);
  return () => waiting.delete(fn);
};
document.addEventListener('scroll', () => (lastScroll = performance.now()), { capture: true, passive: true });
document.addEventListener('wheel', () => (lastScroll = performance.now()), { capture: true, passive: true });
const lazy = new IntersectionObserver(
  (entries) => {
    for (const e of entries) if (e.isIntersecting) (e.target as any).__show?.();
  },
  { rootMargin: '300px' }
);

function Scaled({ w, children, className }: { w: number; children: React.ReactNode; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current!;
    scaler.observe(el);
    return () => scaler.unobserve(el);
  }, []);
  return (
    <div ref={ref} className={`pv-scale ${className || ''}`} data-w={w}>
      <div className="pv-natural" style={{ width: w }}>
        {children}
      </div>
    </div>
  );
}

function Body({ p, name }: { p: FilePreview; name: string }) {
  switch (p.type) {
    case 'image': {
      const isPage = extOf(name) === 'pdf';
      // (A PDF page with its own dark version: that one with a dark theme, so a black box saved in it stays black.)
      if (isPage && p.dark)
        return (
          <>
            <img className="pv-img page pv-light" src={p.src} alt="" draggable={false} />
            <img className="pv-img page pv-dark" src={p.dark} alt="" draggable={false} />
          </>
        );
      return <img className={`pv-img ${isPage ? 'page' : 'photo'}`} src={p.src} alt="" draggable={false} />;
    }
    case 'doc':
      return (
        <Scaled w={520} className="pv-page">
          <SafeDoc html={p.html} />
        </Scaled>
      );
    case 'text':
      return (
        <Scaled w={520} className="pv-page">
          <pre className="pv-text">{p.text}</pre>
        </Scaled>
      );
    case 'grid':
      return (
        <Scaled w={520} className="pv-page grid">
          <table className="pv-grid">
            <tbody>
              {p.rows.map((r, i) => (
                <tr key={i}>
                  {r.map((c, j) => (
                    <td key={j}>{c}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </Scaled>
      );
    case 'slide':
      return (
        <div className="pv-slide-wrap">
          <Scaled w={p.w} className="pv-slide">
            <SlideView slide={p.slide} w={p.w} h={p.h} font={p.font} />
          </Scaled>
        </div>
      );
    default:
      return null;
  }
}

function PreviewInner({ path, name, mtime, online, iconOnly }: { path: string; name: string; mtime?: number; online?: boolean; iconOnly?: boolean }) {
  const host = useRef<HTMLDivElement>(null);
  const [p, setP] = useState<FilePreview | undefined>(() => cachedPreview(path, mtime));

  useEffect(() => {
    if (online || p || iconOnly) return;
    const el = host.current as any;
    let alive = true;
    let cancel: (() => void) | null = null;
    el.__show = () => {
      lazy.unobserve(el);
      cancel = whenStill(() => (alive ? getPreview(path, mtime).then((v) => alive && setP(v)) : null));
    };
    lazy.observe(el);
    return () => {
      alive = false;
      cancel?.();
      lazy.unobserve(el);
    };
  }, [path, mtime, online, iconOnly]);

  const empty = iconOnly || !p || p.type === 'none';
  return (
    <div ref={host} className={`pv ${empty ? 'empty' : ''} ${p ? 'ready' : ''}`}>
      {empty ? (
        <div className="pv-icon">
          <FileIcon name={name} size={34} />
          <span>{extOf(name).toUpperCase()}</span>
        </div>
      ) : (
        <Body p={p!} name={name} />
      )}
      {online && (
        <span className="pv-badge" title="Stored online. Opening it downloads it to this PC.">
          <CloudDownload size={13} /> Online
        </span>
      )}
    </div>
  );
}

export const Preview = memo(PreviewInner);
