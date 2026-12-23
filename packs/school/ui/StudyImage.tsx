// A question's or card's picture (identify the specimen, the structure, the labeled part), with its credit. Pictures
// are saved with the sets (small JPEGs), so they show offline; each is read once and kept for the session.
import { useEffect, useState } from 'react';
import { api } from '../../../src/core/packs/api/app';
import { markPage } from './lesson/darkPicture';

const cache = new Map<string, Promise<string | null>>();
const load = (rel: string) => {
  if (!cache.has(rel)) cache.set(rel, api.scholar.studyImage(rel).catch(() => null));
  return cache.get(rel)!;
};

/**
 * `text`: the question's words (stem and choices). When they name a colour ("the black curve"), a drawing keeps its
 * colours in a dark theme instead of being inverted; without it the words around the picture are read.
 */
export function StudyImage({ src, credit, small = false, text }: { src?: string; credit?: string; small?: boolean; text?: string }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    setUrl(null);
    if (src) load(src).then((u) => live && setUrl(u));
    return () => {
      live = false;
    };
  }, [src]);
  if (!src || !url) return null;
  return (
    <figure className={`st-image ${small ? 'small' : ''}`} onClick={(e) => e.stopPropagation()}>
      <img src={url} alt="" draggable={false} onLoad={(e) => markPage(e.currentTarget, text)} />
      {credit && <figcaption>{credit}</figcaption>}
    </figure>
  );
}
