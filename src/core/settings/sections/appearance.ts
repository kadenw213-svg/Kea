import type { Section } from '../types';
import { pct } from '../fields';

export const appearance: Section = {
  id: 'appearance',
  label: 'Appearance',
  icon: 'Palette',
  fields: [
    {
      key: 'appearance.theme',
      label: 'Theme',
      type: 'select',
      default: 'auto',
      options: [
        { value: 'auto', label: 'Follow Windows' },
        { value: 'paper', label: 'Light' },
        { value: 'night', label: 'Dark' }
      ],
      help: 'Colours all of Kea: menus, the calendar, quizzes and reading pages. Scans and printing stay white.'
    },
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
    { key: 'appearance.toolbarSize', label: 'Toolbar size', type: 'select', default: 1, advanced: true, options: [{ value: 0.85, label: 'Compact' }, { value: 1, label: 'Normal' }, { value: 1.15, label: 'Large' }, { value: 1.3, label: 'Extra large' }] },
    { key: 'appearance.menuFont', label: 'Menu text size', type: 'number', default: 13, min: 11, max: 20, step: 0.5, unit: 'px', advanced: true },
    { key: 'ai.sidebarWidth', label: 'Width of the chat beside a file', type: 'number', default: 420, min: 320, max: 640, step: 10, unit: 'px', advanced: true },
    { key: 'appearance.aiFont', label: 'Text size of the chat beside a file', type: 'number', default: 14, min: 11, max: 20, step: 0.5, unit: 'px', advanced: true }
  ]
};
