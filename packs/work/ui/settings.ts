import type { Section } from '../../../src/core/packs/api/settings';

export const work: Section = {
  id: 'work',
  label: 'Work',
  icon: 'Briefcase',
  blurb: 'An organization you set up lives on this computer. Your staff reach it from Kea or their phone while Kea is running here.',
  fields: [
    { key: 'work.background', label: 'Keep Kea running in the background for your organization', type: 'toggle', default: true, help: 'With an organization on this computer, closing the window leaves Kea in the notification area (by the clock) and Kea starts when you sign in to Windows, so your staff can clock in and see their schedule. Off: while Kea is closed they see the last saved schedule, and what they send waits until you open Kea.' }
  ]
};
