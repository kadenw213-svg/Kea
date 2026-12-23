// Other packs' dated items on School's calendar. The calendar draws School's own items (classes, due work) and, beside
// them, everything else in the core's feed of dated items (the pack API's `dates`): Work's shifts and expiring
// certifications, and whatever another pack provides. School never reads another pack; it reads the feed.
'use strict';
const api = require('../../../electron/core/packs/api.cjs');

const pad = (n) => String(n).padStart(2, '0');
const hm = (v) => {
  const d = new Date(v);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
};
/** A dated item's kind as the calendar's item type (anything else shows as the person's own event). */
const TYPES = { shift: 'work_shift', class: 'class_session', cert: 'administrative_deadline' };
/** What every calendar item has, empty. */
const BLANK = { dateEnd: null, start: null, end: null, due: null, module: null, location: null, locationUsual: false, instructor: null, contact: null, description: null, sourceWording: null, links: [], weeklyLinks: [], covered: [], studyFocus: [], points: null, optional: false, tentative: false, done: null, handIn: null, readings: [] };

/** One dated item as a calendar item. Its id and class are marked with the pack it came from ("work:…"). */
function toCalendarItem(i) {
  return {
    ...BLANK,
    id: `${i.pack}:${i.id}`,
    courseId: i.groupId || i.pack,
    courseCode: i.group || i.pack,
    type: TYPES[i.kind] || 'personal_event',
    title: i.title,
    date: i.date,
    dateEnd: i.dateEnd || null,
    start: i.allDay ? null : hm(i.start),
    end: i.allDay || !i.end ? null : hm(i.end),
    location: i.location || null,
    description: i.description || null,
    links: Array.isArray(i.links) ? i.links : []
  };
}

/** The feed's items for these days as calendar items, leaving out the packs named in `except` (School's own). */
async function calendarItems({ from, to } = {}, except = ['school']) {
  return (await api.dates.items({ from, to, except })).map(toCalendarItem);
}

/** The calendar is drawn again when another pack's items change. `changed`: what School calls when its data changed. */
const watch = (changed) => api.dates.onChanged((pack) => pack !== 'school' && changed());

module.exports = { calendarItems, toCalendarItem, watch };
