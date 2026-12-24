// Personal's page in Settings: how the daily briefing on Home is put together. (The events have no settings: each
// one carries its own reminders.)
import type { Section } from '../../../src/core/packs/api/settings';

const shown = (v: Record<string, any>) => v['personal.briefing.show'] !== false;

export const personal: Section = {
  id: 'personal',
  label: 'Daily briefing',
  icon: 'CalendarDays',
  fields: [
    { key: 'personal.briefing.show', label: 'Daily briefing on Home', type: 'toggle', default: true, help: 'What’s due, what Kea did while you were away and what waits for you, at the top of a new chat.' },
    {
      key: 'personal.briefing.days',
      label: 'Coming up looks ahead',
      type: 'select',
      default: 7,
      options: [
        { value: 3, label: '3 days' },
        { value: 7, label: 'A week' },
        { value: 14, label: 'Two weeks' },
        { value: 30, label: 'A month' }
      ],
      when: shown
    },
    { key: 'personal.briefing.ran', label: 'Include what Kea did while you were away', type: 'toggle', default: true, advanced: true, help: 'Background jobs, pipelines and tidied notes, each with Undo.', when: shown }
  ]
};
