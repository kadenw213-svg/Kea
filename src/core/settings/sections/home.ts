import type { Section } from '../types';

export const home: Section = {
  id: 'home',
  label: 'Home',
  icon: 'Home',
  fields: [
    { key: 'areas.documents', group: 'Areas of Kea', label: 'Documents (docs, sheets, slides, PDFs and files)', type: 'toggle', default: true },
    { key: 'scholar.enabled', label: 'School (classes, calendar, study and library)', type: 'toggle', default: true },
    { key: 'modes.work', label: 'Work (your organization’s schedule, availability, time clock and pay)', type: 'toggle', default: false, help: 'Off hides Work from the left; nothing in it is deleted. Joining an organization turns it on.' },
    { key: 'areas.auto', label: 'Turn areas on by themselves when I start using them', type: 'toggle', default: true, advanced: true, help: 'Joining a class turns on School.' },
    { key: 'areas.setupDone', label: 'First-run setup finished', type: 'toggle', default: false, advanced: true, help: 'Turn off to see the "How do you use Kea?" screen again.' },
    { key: 'home.greeting', group: 'Home', label: 'Show the greeting and date', type: 'toggle', default: true },
    { key: 'home.askBar', label: 'Ask Kea from the search box', type: 'toggle', default: true, help: 'Type a question in Home’s search box (Ctrl+K) and Kea’s AI answers in a chat tab, using the files in the AI folder you pick (a class, a work team, a project). Off: the box only finds files and runs commands.' },
    { key: 'projects.memory', label: 'Let Kea’s AI keep notes in each AI folder', type: 'toggle', default: true, help: 'Kea’s AI saves what it learns about a folder (your preferences, the people, standing facts) in a notes file inside it (with notes on each of its files), and is given the ones that matter to each question. See, edit, pin and move them in the folder’s window. In a shared folder your notes stay yours.' },
    { key: 'home.handoff', label: 'Move the chat into the file the AI makes', type: 'toggle', default: true, help: 'When the AI makes or opens a file for something you asked on Home, the conversation carries on in that file’s AI sidebar (with everything said so far) and the separate chat tab closes.' },
    { key: 'home.signInHidden', label: 'Hide the sign-in reminder at the bottom of Home', type: 'toggle', default: false, advanced: true },
    { key: 'home.showToday', group: 'Up next', label: 'Show Up next (what to study, what’s due, your next class)', type: 'toggle', default: true, help: 'From School and your Kea classes. Only work to hand in is listed; class sessions are one “Next class” line. The missing count is the same as the calendar’s.' },
    { key: 'home.suggestStudy', label: 'Suggest studying for the next quiz or test', type: 'toggle', default: true, help: 'When one is coming up, Up next’s big button starts studying for it. Otherwise it opens the work due soonest.' },
    { key: 'home.showNextClass', label: 'Show my next class', type: 'toggle', default: true },
    { key: 'home.showWork', label: 'Show Work (next shift and to-do)', type: 'toggle', default: true, when: (v) => v['modes.work'] === true },
    {
      key: 'home.todayDays',
      label: 'Look ahead',
      type: 'select',
      default: 7,
      advanced: true,
      options: [1, 3, 7, 14].map((d) => ({ value: d, label: d === 1 ? 'Today only' : `${d} days` })),
      help: 'How far ahead Up next looks for work that’s due and your next class.'
    },
    { key: 'home.examDays', label: 'Show the next exam up to', type: 'number', default: 21, min: 3, max: 60, unit: 'days ahead', advanced: true, help: 'Up next suggests studying for the nearest exam, midterm or final this far ahead, beside the closer quizzes.', when: (v) => v['home.suggestStudy'] !== false },
    { key: 'home.studyDays', label: 'Suggest studying for tests up to', type: 'number', default: 7, min: 1, max: 30, unit: 'days ahead', advanced: true, when: (v) => v['home.suggestStudy'] !== false },
    { key: 'home.todayMax', label: 'Items listed under Due', type: 'number', default: 5, min: 2, max: 10, advanced: true },
    { key: 'home.continueRows', group: 'Continue', label: 'Files listed under Continue', type: 'number', default: 6, min: 1, max: 12, help: 'Your last files, pinned ones on top (pin one from its ⋮ menu). Every file is in Files (Ctrl+5).' },
    { key: 'home.continueThumbs', label: 'Show small previews in Continue', type: 'toggle', default: false, advanced: true, help: 'Off keeps Home quick: previews are made on this PC while you wait. Files always shows them.' },
    { key: 'home.showStart', group: 'New', label: 'Show New (document, spreadsheet, slides, templates)', type: 'toggle', default: true },
    { key: 'home.showTools', label: 'Include PDF tools and Open a file under More', type: 'toggle', default: true },
    { key: 'home.previews', group: 'Files', label: 'Show previews of files in Files', type: 'toggle', default: true },
    {
      key: 'home.cardSize',
      label: 'Card size',
      type: 'select',
      default: 'medium',
      options: [
        { value: 'small', label: 'Small' },
        { value: 'medium', label: 'Medium' },
        { value: 'large', label: 'Large' }
      ]
    },
    { key: 'home.descriptions', label: 'Show descriptions on cards', type: 'toggle', default: false },
    { key: 'home.previewOnline', label: 'Make previews of online-only cloud files', type: 'toggle', default: false, advanced: true, help: 'Downloads those files to this PC to draw their preview.' },
    { key: 'home.showAllTypes', label: 'Show every file type in folders', type: 'toggle', default: false, advanced: true, help: 'Normally Files only lists files Kea can open.' },
    { key: 'home.showHidden', label: 'Show hidden files and folders', type: 'toggle', default: false, advanced: true },
    { key: 'home.previewMaxMb', label: 'Skip previews for files bigger than', type: 'number', default: 80, min: 1, max: 2000, unit: 'MB', advanced: true }
  ]
};
