// Pictures in a lesson. A figure the lesson asked for is a real, openly licensed picture with its credit and the parts to
// find in it. Its place is kept (a fixed-height box with the caption) while the picture is looked up, so the text below
// doesn't jump when it arrives; when none is found the box folds away smoothly instead of vanishing.
import { markPage } from './darkPicture';
import { useEffect, useState } from 'react';
import type { FigureRequest } from '../../../lib/teachFigures';
import { useLessonEnv, type FoundPicture } from './env';

export function Figure({ req }: { req: FigureRequest }) {
  const env = useLessonEnv();
  const [pic, setPic] = useState<FoundPicture | null | undefined>(env.findFigure ? undefined : null);
  useEffect(() => {
    if (!env.findFigure) return;
    let live = true;
    env
      .findFigure(req.search)
      .then((p) => live && setPic(p))
      .catch(() => live && setPic(null));
    return () => {
      live = false;
    };
  }, [req.search, env.findFigure]);
  return (
    <div className={`tc-fig-wrap ${pic === null ? 'gone' : ''}`} aria-hidden={pic === null || undefined}>
      <figure className="tc-fig">
        <div className={`tc-fig-box ${pic ? 'in' : ''}`}>{pic ? <img src={pic.image} alt={req.caption || pic.title} onLoad={(e) => markPage(e.currentTarget)} /> : <span className="muted small">Finding a picture…</span>}</div>
        <figcaption>
          {req.caption && <b>{req.caption}</b>}
          {req.parts.length > 0 && <div className="tc-fig-parts">Find in the picture: {req.parts.map((p, i) => `${i + 1}. ${p}`).join(' · ')}</div>}
          {pic && <div className="tc-fig-credit">{pic.credit}</div>}
        </figcaption>
      </figure>
    </div>
  );
}

/** The graphs and diagrams Kea drew for a lesson (from the lesson's own draw blocks). */
export function Drawings({ list }: { list?: { caption: string; src: string }[] }) {
  if (!list?.length) return null;
  return (
    <>
      {list.map((d, i) => (
        <figure key={i} className="tc-fig tc-drawn">
          <img src={d.src} alt={d.caption || 'Diagram'} onLoad={(e) => markPage(e.currentTarget)} />
          {d.caption && (
            <figcaption>
              <b>{d.caption}</b>
            </figcaption>
          )}
        </figure>
      ))}
    </>
  );
}
