// The Personal pack's main entry (docs/contracts/stage4.md, section 3): the person's own events on Kea's calendar
// (birthdays, appointments, bills) and their reminders.
'use strict';

module.exports = {
  activate(ctx) {
    const events = require('./personalEvents.cjs');
    events.register();
    // (The calendar that shows them asks for them by name.)
    ctx.provide('personal.items', (q) => events.calendarItems(q));
    ctx.dates.provide(({ from, to }) =>
      (events.calendarItems({ from, to }) || []).map((it) => ({
        id: String(it.id),
        kind: 'event',
        title: String(it.title || ''),
        start: it.start ? `${it.date}T${it.start}` : String(it.date || ''),
        ...(it.end ? { end: `${it.date}T${it.end}` } : {}),
        allDay: !it.start,
        open: { place: 'calendar', args: { item: String(it.id), day: String(it.date || '') } }
      }))
    );
  }
};
