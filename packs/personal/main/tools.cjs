// Personal's tool for Kea's AI: the person's own events on the calendar (docs/contracts/stage14.md). One tool with an
// action, so a chat can add "dentist Tuesday at 3", move it or take it off. Reading what is on the calendar is the
// core's (the briefing and the dated items); links and quick notes are notes in the vault, which the AI already
// reads and writes.
'use strict';

const slim = (e) => ({ id: e.id, title: e.title, date: e.date, ...(e.dateEnd ? { dateEnd: e.dateEnd } : {}), ...(e.allDay ? {} : { start: e.start, ...(e.end ? { end: e.end } : {}) }), ...(e.repeat && e.repeat !== 'none' ? { repeat: e.repeat } : {}), ...(e.location ? { location: e.location } : {}) });

function records({ events }) {
  return [
    {
      id: 'personal_event',
      title: 'Your own events',
      description:
        'The person’s own events on Kea’s calendar: birthdays, appointments, bills, personal deadlines (not class work or work shifts). ' +
        'action "list" (the default) lists them, optionally only those whose title has `query`; "add" makes one; "change" replaces the fields given on the event with `id`; "remove" deletes the event with `id`. ' +
        'Dates are YYYY-MM-DD and times HH:MM (24-hour) in the person’s own time; leave `start` out for an all-day event.',
      effect: 'write-local',
      tags: ['calendar', 'event', 'appointment', 'birthday', 'reminder', 'personal'],
      input_schema: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['list', 'add', 'change', 'remove'] },
          id: { type: 'string', description: 'The event to change or remove (from "list").' },
          query: { type: 'string', description: 'list: only events whose title contains this.' },
          title: { type: 'string' },
          date: { type: 'string', description: 'The day, YYYY-MM-DD.' },
          dateEnd: { type: 'string', description: 'The last day, for an event of several days.' },
          start: { type: 'string', description: 'HH:MM. Leave out for all day.' },
          end: { type: 'string', description: 'HH:MM.' },
          repeat: { type: 'string', enum: ['none', 'daily', 'weekly', 'monthly', 'yearly'] },
          remind: { type: 'array', items: { type: 'number' }, description: 'Minutes before to remind (0: at the time; 1440: a day before).' },
          location: { type: 'string' },
          notes: { type: 'string' }
        }
      },
      async run(args = {}) {
        const action = String(args.action || 'list').toLowerCase();
        const all = events.read().events;
        if (action === 'list') {
          const q = String(args.query || '').trim().toLowerCase();
          const list = all.filter((e) => !q || String(e.title).toLowerCase().includes(q));
          return { ok: true, events: list.slice(0, 200).map(slim), total: list.length };
        }
        const fields = {};
        for (const k of ['title', 'date', 'dateEnd', 'start', 'end', 'repeat', 'remind', 'location', 'notes']) if (args[k] !== undefined) fields[k] = args[k];
        try {
          if (action === 'add') {
            const allDay = !fields.start;
            return { ok: true, event: slim(events.save({ repeat: 'none', remind: [], ...fields, allDay })) };
          }
          const have = all.find((e) => e.id === String(args.id || ''));
          if (!have) return { ok: false, error: 'There is no event with that id. List them first.' };
          if (action === 'remove') return events.remove(have.id), { ok: true, removed: slim(have) };
          if (action === 'change') {
            const next = { ...have, ...fields };
            if (fields.start !== undefined) next.allDay = !fields.start;
            return { ok: true, event: slim(events.save(next)) };
          }
          return { ok: false, error: 'action is one of list, add, change, remove.' };
        } catch (e) {
          return { ok: false, error: String(e?.message || e) };
        }
      }
    }
  ];
}

module.exports = { records };
