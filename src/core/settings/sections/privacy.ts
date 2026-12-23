import type { Section } from '../types';

export const privacy: Section = {
  id: 'privacy',
  label: 'Privacy & data',
  icon: 'Shield',
  blurb: 'Kea talks to your Kea account online (its address is under Kea account → Advanced) while you’re signed in: it checks for account notifications every few minutes, syncs Kea cloud documents about every 15 seconds while you use them, and loads classes, shifts and forms when you open School or Work. Signing in goes through Google or Microsoft; Kea has no password of its own. Otherwise Kea only goes online to check GitHub for updates, to download models you choose, and to set up cloud drives you sign in to.',
  fields: [
    { key: 'privacy.citeLookup', label: 'Allow citation look-ups', type: 'toggle', default: true, help: 'When you click "Look up" in Citations, Kea asks Crossref (DOIs), Open Library (ISBNs) or the web page itself for the details. Nothing is sent otherwise.' },
    { key: 'privacy.shareUsage', label: 'Share approximate AI usage with Kea', type: 'toggle', default: true, help: 'How many AI tokens each part of Kea used (counts, feature names, models and tool names; never your prompts, files or answers) goes to your Kea account, so Kea’s developer can make the expensive parts leaner. You can see the same numbers in the chat’s Usage menu.' },
    { key: 'feedback.includeActivity', label: 'Include what I was doing with feedback', type: 'toggle', default: true, help: 'A bug report or suggestion also says where you were in Kea and the last things you did there (screens, tools; never file contents), so it can be reproduced. You can untick it on each report.' },
    { key: 'privacy.log', label: 'Keep a troubleshooting log', type: 'toggle', default: true, advanced: true, help: 'A small local file (kea.log) with errors and file names. Never sent anywhere.' }
  ]
};
