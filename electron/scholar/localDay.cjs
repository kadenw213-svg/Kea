// The day as the student's own clock has it (Kea 0.179, the 2026-12-15 audit). Write-ahead, the concept maps' daily
// count and "upcoming tests" used the UTC day, which turns over at 5 pm in Mountain time: a check at 4 pm and one at
// 6 pm each got a full day's numbers, and a test due tonight stopped being "upcoming" in the evening. Everything that
// counts per day, or asks "is this today or later", uses these.
const pad = (n) => String(n).padStart(2, '0');

/** "2027-03-28" for a time (ms or a Date), on this computer's clock. */
function localDay(t = Date.now()) {
  const d = t instanceof Date ? t : new Date(t);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
/** The day `n` days after `day` ("2027-03-28"), as a calendar date (no clock, so no time zone moves it). */
function addDays(day, n) {
  const [y, m, d] = String(day).slice(0, 10).split('-').map(Number);
  return new Date(Date.UTC(y, (m || 1) - 1, (d || 1) + n)).toISOString().slice(0, 10);
}
/** 0 (Sunday) to 6 for a calendar date. */
const weekday = (day) => {
  const [y, m, d] = String(day).slice(0, 10).split('-').map(Number);
  return new Date(Date.UTC(y, (m || 1) - 1, d || 1)).getUTCDay();
};
/** A saved date or date-time as its day: "2027-03-28T23:59:00" is "2027-03-28". */
const dayPart = (s) => String(s || '').slice(0, 10);

module.exports = { localDay, addDays, weekday, dayPart };
