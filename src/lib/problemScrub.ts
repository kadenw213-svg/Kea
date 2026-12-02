// The cleaning for anonymous problem reports from Kea's AI (problemReports.ts): pure, so tests import it. The same
// scrub is in KeaC (server/lib/aiReports.mjs): keep them alike (test/assistant/problemScrub.test.mjs checks both).

/** The note with anything that could point at a person taken out, in one line (as KeaC's server/lib/aiReports.mjs). */
export function scrub(s: unknown): string {
  return String(s ?? '')
    .replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, '[email]')
    .replace(/\b(?:https?:\/\/|www\.)\S+/gi, '[link]')
    .replace(/\b[A-Za-z]:[\\/][^\s"'<>|]*/g, '[file]')
    .replace(/(^|\s)(?:~|\/(?:Users|home|mnt|var|tmp|storage|sdcard))\/\S*/g, '$1[file]')
    .replace(/\+?\d[\d\s().-]{7,}\d/g, '[number]')
    .replace(/\b\d{5,}\b/g, '[number]')
    .replace(/(^|\s)@\w{2,}(?:\.\w+)*/g, '$1[handle]')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Takes out the names of files open in Kea (the AI may mention them without meaning to). */
export function withoutFileNames(s: string, names: string[]): string {
  let out = s;
  for (const n of names) {
    const base = n.replace(/\.[^.]+$/, '').trim();
    for (const v of [n, base]) if (v.length >= 4) out = out.split(v).join('[file]');
  }
  return out;
}
