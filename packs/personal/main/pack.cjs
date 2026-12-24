// The Personal pack's main entry (docs/contracts/stage4.md, section 3; what the pack is: docs/contracts/stage14.md).
// Small on purpose: the person's own events on Kea's calendar (birthdays, appointments, bills) with their reminders,
// one tool so a chat can keep them, and how the person wants the daily briefing. The Calendar, the briefing, notes
// and the bar are the core's; this pack adds to them.
'use strict';

module.exports = {
  activate(ctx) {
    const api = require('../../../electron/core/packs/api.cjs');
    const events = require('./personalEvents.cjs');
    events.register();
    // (A calendar another pack draws asks for them by name.)
    ctx.provide('personal.items', (q) => events.calendarItems(q));
    ctx.dates.provide(({ from, to }) =>
      (events.calendarItems({ from, to }) || []).map((it) => ({
        id: String(it.id),
        kind: 'event',
        title: String(it.title || ''),
        start: it.start ? `${it.date}T${it.start}` : String(it.date || ''),
        ...(it.end ? { end: `${it.date}T${it.end}` } : {}),
        allDay: !it.start,
        // (Its own form, to change or delete it: the window entry's `opens.event`.)
        open: { place: 'event', args: { id: String(it.personalId || it.id), day: String(it.date || '') } }
      }))
    );
    ctx.tools.add('personal', require('./tools.cjs').records({ events }));
    // How the person wants the daily briefing on Home (the core asks by name; with this pack off it uses its own).
    ctx.provide('briefing.prefs', () => ({
      show: api.settings.get('personal.briefing.show', true) !== false,
      days: Number(api.settings.get('personal.briefing.days', 7)) || 7,
      ran: api.settings.get('personal.briefing.ran', true) !== false
    }));
  }
};
