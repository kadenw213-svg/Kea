import type { Section } from '../types';

// Settings › Packs: the switches themselves are drawn by PacksPanel from the packs in this copy of Kea (each is the
// setting packs.<id>.on, kept by the loader), so this section declares no fields.
export const packs: Section = {
  id: 'packs',
  label: 'Packs',
  icon: 'Blocks',
  blurb: 'The parts of Kea built on top of it. Turning one off takes its places, its AI tools and its background work out of Kea at once. Nothing of yours is deleted, and it comes back as it was when you turn it on.',
  fields: []
};
