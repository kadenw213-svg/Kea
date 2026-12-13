// Pictures in a dark theme (owner 2026-12-13: "try to not use light mode images"). A diagram on a white page (most
// Commons drawings, Kea's own graphs) is marked data-light="1" once it loads; study.css then shows it inverted with its
// hues kept, so it reads as light lines on the dark page instead of a white slab. Photos are left as they are. A picture
// with see-through parts counts those as page (dark lines on nothing would vanish on a dark page otherwise).

/** Whether pixels look like a drawing on a light or empty page (pure, tested): mostly near-white or see-through, with light corners. */
export function looksLikePage(data: Uint8ClampedArray, w: number, h: number): boolean {
  let page = 0;
  const n = w * h;
  const isPage = (i: number) => {
    const a = data[i + 3];
    if (a < 40) return true;
    const r = data[i], g = data[i + 1], b = data[i + 2];
    return r > 228 && g > 228 && b > 228;
  };
  for (let i = 0; i < n; i++) if (isPage(i * 4)) page++;
  const corners = [0, w - 1, (h - 1) * w, h * w - 1].filter((p) => isPage(p * 4)).length;
  return page / n > 0.55 && corners >= 3;
}

/** An <img>'s onLoad: mark it when it's a drawing on a page. Never throws (a picture it can't read stays as it is). */
export function markPage(img: HTMLImageElement) {
  try {
    const w = 48;
    const h = Math.max(1, Math.round((48 * img.naturalHeight) / Math.max(1, img.naturalWidth)));
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    if (!ctx) return;
    ctx.drawImage(img, 0, 0, w, h);
    if (looksLikePage(ctx.getImageData(0, 0, w, h).data, w, h)) img.dataset.light = '1';
    else delete img.dataset.light;
  } catch {}
}
