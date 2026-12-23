import type { Section } from '../types';
import { pct } from '../fields';
import { backdropOf, themeDark } from '../store';
import { PHOTO_SETS } from '../photos';

export const appearance: Section = {
  id: 'appearance',
  label: 'Appearance',
  icon: 'Palette',
  fields: [
    {
      key: 'appearance.theme',
      label: 'Theme',
      type: 'select',
      default: 'dark',
      options: [
        { value: 'dark', label: 'Dark' },
        { value: 'black', label: 'Black (true black)' },
        { value: 'dim', label: 'Dim (blue-grey)' },
        { value: 'light', label: 'Light' },
        { value: 'sepia', label: 'Sepia (warm paper)' }
      ],
      help: 'Colours all of Kea: menus, the calendar, quizzes and reading pages. Kea on your phone uses the same theme. Scans and printing stay white.'
    },
    {
      key: 'appearance.accent',
      label: 'Accent colour',
      type: 'select',
      default: 'blue',
      options: [
        { value: 'blue', label: 'Blue' },
        { value: 'purple', label: 'Purple' },
        { value: 'teal', label: 'Teal' },
        { value: 'green', label: 'Green' },
        { value: 'orange', label: 'Orange' },
        { value: 'pink', label: 'Pink' },
        { value: 'custom', label: 'Custom…' }
      ]
    },
    { key: 'appearance.accentCustom', label: 'Custom accent colour', type: 'color', default: '#a8c7fa', when: (v) => v['appearance.accent'] === 'custom' },
    {
      key: 'appearance.logoColor',
      label: 'Logo colour',
      type: 'select',
      default: 'silver',
      options: [
        { value: 'silver', label: 'Silver' },
        { value: 'accent', label: 'Accent colour' },
        { value: 'white', label: 'White' },
        { value: 'green', label: 'Kea green' },
        { value: 'orange', label: 'Kea orange (the underwing)' },
        { value: 'gold', label: 'Gold' },
        { value: 'custom', label: 'Custom…' }
      ],
      help: 'The colour of the kea in the corner of the window and on Kea’s own pages.'
    },
    { key: 'appearance.logoCustom', label: 'Custom logo colour', type: 'color', default: '#8fae6b', when: (v) => v['appearance.logoColor'] === 'custom' },
    { key: 'appearance.scale', label: 'Size of everything', type: 'select', default: 1, options: pct([0.8, 0.9, 1, 1.1, 1.25, 1.5]) },
    { key: 'appearance.reduceMotion', label: 'Reduce animations', type: 'toggle', default: false },
    {
      key: 'appearance.uiFont',
      label: 'Interface font',
      type: 'select',
      default: 'segoe',
      advanced: true,
      options: [
        { value: 'segoe', label: 'Segoe UI Variable (Windows 11, default)' },
        { value: 'inter', label: 'Inter' },
        { value: 'system', label: 'System font' }
      ]
    },
    {
      key: 'appearance.backdrop',
      label: 'Background',
      type: 'select',
      default: 'photos',
      help: 'What shows behind Kea, in the space around pages, cards and panels. Pages and text stay on solid colour.',
      options: [
        { value: 'photos', label: 'Nature photos, changing slowly' },
        { value: 'mountains', label: 'Snowy mountains (drawn)' },
        { value: 'color', label: 'A solid colour' },
        { value: 'picture', label: 'Your own picture' },
        { value: 'none', label: 'None (plain)' }
      ]
    },
    {
      key: 'appearance.photo',
      label: 'Photo',
      type: 'select',
      default: 'all',
      when: (v) => backdropOf(v) === 'photos',
      help: 'Kea’s five photos fade slowly from one to the next: muted ones on dark themes, bright daytime ones on light themes. From Wikimedia Commons under Creative Commons licences, cropped and colour-softened; Settings → Help & about lists each one with its author.',
      // (The photos of the theme in use: dark and light themes have their own five, PHOTO_SETS.)
      get options() {
        let dark = true;
        try {
          dark = themeDark();
        } catch {
          // (Read while the settings module is still loading: the dark set.)
        }
        return [{ value: 'all', label: 'All five, changing slowly' }, ...PHOTO_SETS[dark ? 'dark' : 'light'].map((p, i) => ({ value: String(i + 1), label: p.label }))];
      }
    },
    { key: 'appearance.photoEvery', label: 'Change the photo every', type: 'number', default: 5, min: 1, max: 120, step: 1, unit: 'minutes', advanced: true, when: (v) => backdropOf(v) === 'photos' && (v['appearance.photo'] ?? 'all') === 'all' },
    { key: 'appearance.photoFade', label: 'Fade between photos over', type: 'number', default: 20, min: 0, max: 60, step: 1, unit: 'seconds', advanced: true, when: (v) => backdropOf(v) === 'photos' && (v['appearance.photo'] ?? 'all') === 'all' },
    { key: 'appearance.photoOrder', label: 'Order', type: 'select', default: 'turn', advanced: true, when: (v) => backdropOf(v) === 'photos' && (v['appearance.photo'] ?? 'all') === 'all', options: [{ value: 'turn', label: 'In turn' }, { value: 'shuffle', label: 'Shuffled' }] },
    { key: 'appearance.backdropColor', label: 'Background colour', type: 'color', default: '#1b2330', when: (v) => backdropOf(v) === 'color' },
    { key: 'appearance.background', label: 'Your picture', type: 'image', default: '', help: 'Any picture from your computer. It’s darkened (or lightened, on light themes) so text stays readable.', when: (v) => backdropOf(v) === 'picture' },
    { key: 'appearance.backgroundStrength', label: 'How much the background shows', type: 'range', default: 0.38, min: 0.1, max: 1, step: 0.05, advanced: true, when: (v) => ['photos', 'mountains', 'picture'].includes(backdropOf(v)) },
    { key: 'appearance.backgroundBlur', label: 'Blur the background', type: 'range', default: 0, min: 0, max: 30, step: 1, advanced: true, when: (v) => ['photos', 'mountains', 'picture'].includes(backdropOf(v)) },
    { key: 'appearance.acrylic', label: 'See-through panels', type: 'toggle', default: true, advanced: true, when: (v) => backdropOf(v) !== 'none', help: 'Panels, cards, bars and menus are glass the background shows softly through. Off: solid panels.' },
    { key: 'appearance.followWindowsTransparency', label: 'Solid panels when Windows’ Transparency effects is off', type: 'toggle', default: false, advanced: true, when: (v) => backdropOf(v) !== 'none' && v['appearance.acrylic'] !== false, help: 'Windows Settings → Personalization → Colors → Transparency effects. High contrast themes always use solid panels.' },
    { key: 'appearance.backdropLight', label: 'Daytime mountains on light themes', type: 'toggle', default: true, advanced: true, when: (v) => backdropOf(v) === 'mountains' },
    { key: 'appearance.surfaceContrast', label: 'Panel contrast', type: 'range', default: 0, min: -2, max: 3, step: 1, advanced: true, help: 'Makes panels and cards stand out more (or less) from the background.' },
    { key: 'appearance.radius', label: 'Corner roundness', type: 'range', default: 0, min: 0, max: 1.5, step: 0.25, advanced: true },
    { key: 'appearance.toolbarSize', label: 'Toolbar size', type: 'select', default: 1, advanced: true, options: [{ value: 0.85, label: 'Compact' }, { value: 1, label: 'Normal' }, { value: 1.15, label: 'Large' }, { value: 1.3, label: 'Extra large' }] },
    { key: 'appearance.tabSize', label: 'Tab bar size', type: 'select', default: 1, advanced: true, options: [{ value: 0.85, label: 'Compact' }, { value: 1, label: 'Normal' }, { value: 1.15, label: 'Large' }] },
    { key: 'appearance.menuFont', label: 'Menu text size', type: 'number', default: 13, min: 11, max: 20, step: 0.5, unit: 'px', advanced: true },
    { key: 'ai.sidebarWidth', label: 'AI sidebar width', type: 'number', default: 380, min: 300, max: 640, step: 10, unit: 'px', advanced: true, help: 'You can also drag the panel\u2019s left edge.' },
    { key: 'appearance.aiFont', label: 'AI sidebar text size', type: 'number', default: 13, min: 11, max: 20, step: 0.5, unit: 'px', advanced: true }
  ]
};
