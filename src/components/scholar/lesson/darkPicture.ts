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

// A question that names a colour ("the black curve", "the white region", "the red line", "the shaded area") would be
// wrong about an inverted drawing: the black curve shows white (usability review 2026-12-13). Such a drawing keeps its
// colours, on a light card (data-keep="1"). Uses of the words that aren't about the picture's colours don't count.
const NOT_A_COLOUR =
  /\b(?:light|dark)[- ](?:microscop\w*|reactions?|dependent|independent|energy|years?|bulbs?|sources?|waves?|rays?|beams?|matter|intensity)\b|\b(?:visible|white|ultraviolet|uv|infrared|polarized|polarised)\s+light\b|\b(?:speed|wavelength|frequency|source|beam|absorption) of light\b|\bsunlight\b|\b(?:red|white) blood\b|\b(?:red|green|brown|golden) algae\b|\b(?:white|gr[ae]y) matter\b|\b(?:white|red|brown|black) (?:dwarf|giant|hole)s?\b|\bblack bread mou?ld\b/gi;
const COLOUR = /\b(?:black|white|gr[ae]y|silver|red|blue|green|yellow|orange|purple|violet|pink|brown|dark(?:er|est|ly)?|light(?:er|est)?|colou?r(?:s|ed)?|shaded|shading|tinted)\b/i;

/** Whether a question's words name a colour in its picture (pure, tested). */
export function namesColour(text: string | null | undefined): boolean {
  return COLOUR.test(String(text || '').replace(NOT_A_COLOUR, ' '));
}

/** The words around a picture: its question (stem and choices), lesson part or figure, else what holds it. */
function wordsAround(img: HTMLImageElement): string {
  const box = img.closest('.st-q, .st-peek, .saved-q, .tc-fig, .tc-sec, .st-card') || img.closest('figure')?.parentElement || img.parentElement;
  return box?.textContent || '';
}

/**
 * An <img>'s onLoad: mark it when it's a drawing on a page (shown inverted in a dark theme), or, when its question
 * names a colour (`text`, else the words around it), keep its colours on a light card. Never throws (a picture it
 * can't read stays as it is).
 */
export function markPage(img: HTMLImageElement, text?: string) {
  try {
    const w = 48;
    const h = Math.max(1, Math.round((48 * img.naturalHeight) / Math.max(1, img.naturalWidth)));
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    if (!ctx) return;
    ctx.drawImage(img, 0, 0, w, h);
    delete img.dataset.light;
    delete img.dataset.keep;
    if (!looksLikePage(ctx.getImageData(0, 0, w, h).data, w, h)) return;
    if (namesColour(text ?? wordsAround(img))) img.dataset.keep = '1';
    else img.dataset.light = '1';
  } catch {}
}
