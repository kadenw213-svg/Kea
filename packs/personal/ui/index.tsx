// The Personal pack's window entry (docs/contracts/stage4.md, section 4; docs/contracts/stage14.md). It has no
// screen and no place of its own: it adds to the core's. On the Calendar, "Add event" and the form one of your own
// events opens in; in the bar, saving a link or a quick note and opening a saved link; in Settings, the daily
// briefing.
import { CalendarPlus, Link2, StickyNote } from 'lucide-react';
import { definePack } from '../../../src/core/packs/api/pack';
import { toast } from '../../../src/core/packs/api/store';
import { PersonalEventDialog, AddEventButton, openPersonalEvent } from './PersonalEvent';
import { isUrl, noteIn, parseLinkText, saveLink, saveNote, useLinks, watchLinks } from './quick';
import { personal as settingsSection } from './settings';
import personal from '../prompts/personal.md?raw';

const said = (e: any) => toast(String(e?.message || e).replace(/^Error: /, ''), 'error');

export default definePack({
  id: 'personal',
  parts: {
    // The Calendar's own heading, and a fuller calendar another pack draws there.
    'calendar.add': AddEventButton,
    // The event form, once for the window.
    'app.dialogs': PersonalEventDialog
  },
  // One of the person's own events, from wherever it is listed (the Calendar, the briefing, Alerts).
  opens: { event: (args?: { id?: string; date?: string }) => void openPersonalEvent({ id: args?.id, date: args?.date }) },
  // The bar: save what was typed as a link or a quick note, and open a saved link by its name.
  finds(q) {
    const text = q.trim();
    const words = text.toLowerCase();
    const link = text.split(/\s+/).some(isUrl) ? parseLinkText(text) : null;
    const note = noteIn(text);
    return [
      ...(link ? [{ id: 'personal-link', group: 'Save', label: `Save link: ${link.title}`, hint: 'In Home’s notes, under Links', icon: <Link2 size={16} />, run: () => saveLink(link).then(() => toast('Link saved.', 'success'), said) }] : []),
      ...(note ? [{ id: 'personal-note', group: 'Save', label: `Save as a quick note: ${note.length > 60 ? `${note.slice(0, 59)}…` : note}`, hint: 'In Home’s notes, under Quick notes', icon: <StickyNote size={16} />, run: () => saveNote(note).then(() => toast('Note saved.', 'success'), said) }] : []),
      ...(note || link ? [] : [{ id: 'personal-event', group: 'New', label: 'New event on your calendar', icon: <CalendarPlus size={16} />, run: () => void openPersonalEvent() }].filter(() => words && 'new event on your calendar appointment birthday'.includes(words))),
      ...useLinks
        .getState()
        .links.filter((l) => words && `${l.title} ${l.url}`.toLowerCase().includes(words))
        .slice(0, 8)
        .map((l) => ({ id: `personal-open-${l.url}`, group: 'Links', label: l.title, hint: l.url, icon: <Link2 size={16} />, run: () => void window.open(l.url, '_blank') }))
    ];
  },
  settings: [{ ...settingsSection, after: 'home' }],
  prompts: { personal },
  start: () => watchLinks()
});
