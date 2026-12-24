// The cleaning for reports that leave this PC from the main process (gap reports, gaps.cjs): anything that could
// point at a person is taken out. The same scrub as the window's (src/lib/problemScrub.ts) and KeaC's
// (server/lib/aiReports.mjs): keep the three alike (test/assistant/problemScrub.test.mjs checks them).
'use strict';

/** The note with anything that could point at a person taken out, in one line. */
function scrub(s) {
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

module.exports = { scrub };
