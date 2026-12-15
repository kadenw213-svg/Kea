import { create } from 'zustand';
import { useBackdrop } from '../components/Backdrop';
import { api } from './api';
import { LIGHT_ACCENTS, themeOf } from './themes';

/**
 * App settings. Every option is declared once here (label, type, default, whether it's "advanced")
 * and the Settings window renders the whole thing from this schema. Values are stored flat
 * ("files.autosave": true) in settings.json by the main process.
 */

export type FieldType = 'toggle' | 'select' | 'number' | 'range' | 'text' | 'color' | 'folder' | 'image';

export interface Field {
  key: string;
  label: string;
  type: FieldType;
  default: any;
  help?: string;
  advanced?: boolean;
  options?: { value: any; label: string }[];
  min?: number;
  max?: number;
  step?: number;
  unit?: string;
  /** Needs an app restart to take effect. */
  restart?: boolean;
  /** Only shown when this returns true. */
  when?: (v: Record<string, any>) => boolean;
  /** A heading shown above this field (the start of a group of related settings). */
  group?: string;
}

export interface Section {
  id: string;
  label: string;
  icon: string;
  blurb?: string;
  fields: Field[];
}

/** Why someone would pick "Use my own Claude" (Settings and every place that offers Kea's shared Claude). */
export const OWN_CLAUDE_WHY = 'More privacy and no shared limits.';
const OWN_CLAUDE_HELP = `${OWN_CLAUDE_WHY} On (the default with your own Claude plan): your work goes only between this PC and Claude, never through Kea’s servers. Off: Kea’s shared Claude steps in when this PC has no Claude, or yours is signed out or at its plan’s limit (within your Kea account’s limits).`;

const pct = (vals: number[]) => vals.map((v) => ({ value: v, label: `${Math.round(v * 100)}%` }));

export const SECTIONS: Section[] = [
  {
    id: 'general',
    label: 'General',
    icon: 'Settings',
    fields: [
      {
        key: 'general.startup',
        label: 'When Kea starts',
        type: 'select',
        default: 'home',
        options: [
          { value: 'home', label: 'Show Home' },
          { value: 'restore', label: 'Reopen the files I had open' }
        ]
      },
      {
        key: 'general.newKind',
        label: 'Ctrl+N creates a new',
        type: 'select',
        default: 'doc',
        options: [
          { value: 'doc', label: 'Document' },
          { value: 'sheet', label: 'Spreadsheet' },
          { value: 'slides', label: 'Presentation' },
          { value: 'code', label: 'Text file' }
        ]
      },
      { key: 'user.name', label: 'Your name', type: 'text', default: '', help: 'Used for comments, MLA headers and the author of new files. Stays on this PC.' },
      { key: 'general.spellcheck', label: 'Check spelling as you type', type: 'toggle', default: true },
      {
        key: 'general.closeBehavior',
        label: 'Closing a file with unsaved changes',
        type: 'select',
        default: 'save',
        advanced: true,
        options: [
          { value: 'save', label: 'Save it automatically when possible' },
          { value: 'ask', label: 'Always ask' }
        ],
        help: 'New files that have never been saved always ask where to save.'
      },
      {
        key: 'general.tabsCloseToLeft',
        label: 'After closing a tab, go to',
        type: 'select',
        default: 'right',
        advanced: true,
        options: [
          { value: 'right', label: 'The tab to the right' },
          { value: 'left', label: 'The tab to the left' },
          { value: 'home', label: 'Home' }
        ]
      },
      { key: 'general.hardwareAcceleration', label: 'Use the graphics card to draw the app', type: 'toggle', default: true, advanced: true, restart: true, help: 'Turn off if the window flickers or shows blank areas.' },
      { key: 'general.smoothScrolling', label: 'Smooth scrolling', type: 'toggle', default: true, advanced: true, restart: true }
    ]
  },
  {
    id: 'account',
    label: 'Kea account',
    icon: 'UserCircle',
    blurb: 'Your Kea account: one account for Kea and KeaS. Your picture at the bottom of the left bar opens this page too.',
    fields: [
      {
        key: 'hub.remindMinutes',
        group: 'Kea classes',
        label: 'Remind me before a class session',
        type: 'select',
        default: 15,
        options: [0, 5, 10, 15, 30, 60, 120].map((m) => ({ value: m, label: m === 0 ? 'Don’t remind me' : m < 60 ? `${m} minutes before` : `${m / 60} hour${m > 60 ? 's' : ''} before` })),
        help: 'A notification on this computer, with the meeting link one click away. Quiet hours from School’s notifications apply.'
      },
      { key: 'hub.onCalendar', label: 'Show Kea class sessions on my calendar', type: 'toggle', default: true, advanced: true, help: 'They stay on each class’s page either way.' },
      {
        key: 'hub.notifyDesktop',
        group: 'Kea account notifications',
        label: 'Show account notifications on this computer',
        type: 'toggle',
        default: true,
        help: 'For example when your storage changes or an organization approves you. They always stay in the list on this page. Quiet hours from School’s notifications apply.'
      },
      {
        key: 'hub.notifyEveryMinutes',
        label: 'Check for new account notifications',
        type: 'select',
        default: 2,
        advanced: true,
        options: [1, 2, 5, 15, 60].map((m) => ({ value: m, label: m < 60 ? `Every ${m} minute${m === 1 ? '' : 's'}` : 'Every hour' }))
      }
    ]
  },
  {
    id: 'keacloud',
    label: 'Kea cloud',
    icon: 'Cloud',
    blurb: 'Where your classes, documents and phone files sync, and Kea cloud’s documents. They’re on your other computers and your phone too.',
    fields: [
      { key: 'keaCloud.enabled', label: 'Use Kea cloud for documents', type: 'toggle', default: true, help: 'Shows Kea cloud on Home and keeps its documents in sync wherever your things sync.' },
      {
        key: 'keaCloud.saveTo',
        label: 'Saving a new file',
        type: 'select',
        default: 'ask',
        options: [
          { value: 'ask', label: 'Ask: Kea cloud or this PC' },
          { value: 'cloud', label: 'Save to Kea cloud' },
          { value: 'pc', label: 'Choose a folder on this PC' }
        ],
        help: 'Only when you’re signed in. Save as… always lets you pick any folder.'
      },
      { key: 'keaCloud.showOnHome', label: 'Show Kea cloud on Home', type: 'toggle', default: true, advanced: true },
      { key: 'keaCloud.fileBadges', label: 'Show each file’s sync state on Home', type: 'toggle', default: true, advanced: true, help: 'A small mark on files still waiting to go up, or kept on this PC.' },
      { key: 'teamFolders.uploadOnSave', label: 'Send my changes to shared work folders when I save', type: 'toggle', default: true, help: 'In a folder your workplace shares with you (and lets you edit), saving a file in Kea sends it to everyone. If someone changed it first, both versions are kept.' },
      { key: 'teamFolders.every', label: 'Check shared work folders for changes every', type: 'number', default: 2, min: 1, max: 60, step: 1, unit: 'minutes', advanced: true },
      { key: 'teamFolders.root', label: 'Keep shared work folders in', type: 'folder', default: '', advanced: true, help: 'Each shared folder is kept as <Organization>\\<Folder> in here. Empty: your Documents folder. Folders already on this PC stay where they are.' }
    ]
  },
  {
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
      { key: 'ai.sidebarWidth', label: 'Encyclopedia panel width', type: 'number', default: 380, min: 300, max: 640, step: 10, unit: 'px', advanced: true, help: 'You can also drag the panel\u2019s left edge.' },
      { key: 'appearance.aiFont', label: 'Encyclopedia text size', type: 'number', default: 13, min: 11, max: 20, step: 0.5, unit: 'px', advanced: true }
    ]
  },
  {
    id: 'files',
    label: 'Files & saving',
    icon: 'Save',
    blurb: 'Autosave, crash recovery and version history keep your work safe.',
    fields: [
      { key: 'files.autosave', label: 'Autosave files that already have a location', type: 'toggle', default: true, help: 'Like Google Docs: changes are written to the file a few seconds after you stop typing. New files still ask where to save the first time.' },
      { key: 'files.autosaveDelay', label: 'Autosave after you stop typing for', type: 'number', default: 3, min: 1, max: 600, unit: 'seconds', advanced: true, when: (v) => v['files.autosave'] },
      { key: 'files.recovery', label: 'Crash recovery', type: 'toggle', default: true, help: 'Keeps a hidden copy of unsaved work (including new, never-saved files) so it can be restored if Kea or Windows crashes.' },
      { key: 'files.recoveryInterval', label: 'Save recovery copies every', type: 'number', default: 15, min: 5, max: 600, unit: 'seconds', advanced: true, when: (v) => v['files.recovery'] },
      { key: 'files.versions', label: 'Version history', type: 'toggle', default: true, help: 'Keeps earlier versions of each file so you can go back. Open it from the S menu → Version history.' },
      { key: 'files.versionEvery', label: 'Keep a version at most every', type: 'number', default: 10, min: 0, max: 1440, unit: 'minutes', advanced: true, when: (v) => v['files.versions'], help: '0 keeps a version on every save.' },
      { key: 'files.versionMax', label: 'Versions to keep per file', type: 'number', default: 50, min: 1, max: 1000, advanced: true, when: (v) => v['files.versions'] },
      { key: 'files.versionDays', label: 'Delete versions older than', type: 'number', default: 90, min: 1, max: 3650, unit: 'days', advanced: true, when: (v) => v['files.versions'] },
      { key: 'files.defaultFolder', label: 'Default folder for new files', type: 'folder', default: '', advanced: true, help: 'Where "Save" suggests putting files that have never been saved. Empty uses Documents.' },
      {
        key: 'files.format.doc',
        label: 'Save new documents as',
        type: 'select',
        default: 'docx',
        advanced: true,
        options: [
          { value: 'docx', label: 'Word (.docx)' },
          { value: 'html', label: 'Web page (.html)' }
        ]
      },
      {
        key: 'files.format.sheet',
        label: 'Save new spreadsheets as',
        type: 'select',
        default: 'xlsx',
        advanced: true,
        options: [
          { value: 'xlsx', label: 'Excel (.xlsx)' },
          { value: 'ods', label: 'OpenDocument (.ods)' },
          { value: 'csv', label: 'CSV (.csv)' }
        ]
      },
      { key: 'files.recentMax', label: 'Recent files to remember', type: 'number', default: 30, min: 0, max: 500, advanced: true }
    ]
  },
  {
    id: 'home',
    label: 'Home',
    icon: 'Home',
    fields: [
      { key: 'areas.documents', group: 'Areas of Kea', label: 'Documents (docs, sheets, slides, PDFs and files)', type: 'toggle', default: true },
      { key: 'scholar.enabled', label: 'School (classes, calendar, study and library)', type: 'toggle', default: true },
      { key: 'areas.auto', label: 'Turn areas on by themselves when I start using them', type: 'toggle', default: true, advanced: true, help: 'Joining a class turns on School.' },
      { key: 'audit.enabled', group: 'Owner tools', label: 'Product audit tab', type: 'toggle', default: false, help: 'A tab that keeps a specs list of Kea and sends research out (through your own Claude Code) to see what newer and older apps do, then plans what Kea could copy. Off for everyone else.' },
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
  },
  {
    id: 'docs',
    label: 'Documents',
    icon: 'FileText',
    blurb: 'Defaults for new documents. Each document can change its own in Page setup.',
    fields: [
      {
        key: 'doc.paper',
        label: 'Page colour while editing',
        type: 'select',
        default: 'match',
        options: [
          { value: 'match', label: 'As the theme' },
          { value: 'dark', label: 'Dark grey (easy on the eyes)' },
          { value: 'light', label: 'White (like paper)' }
        ],
        help: 'Printing and PDFs are always on white.'
      },
      { key: 'editor.selectionMenu', label: 'Show a small menu above highlighted text', type: 'toggle', default: true, help: 'Copy, cut, paste, a few formatting buttons and Ask Claude, just above what you highlight in documents (and a highlighted range of cells in spreadsheets). It goes away when you keep typing or click elsewhere. Ctrl+Shift+A sends the highlight to Claude without the menu.' },
      { key: 'editor.selectionMenuDelay', label: 'Wait before showing the selection menu', type: 'number', default: 0.35, min: 0, max: 1.5, step: 0.05, unit: 'seconds', advanced: true, when: (v) => v['editor.selectionMenu'] !== false },
      { key: 'doc.font', label: 'Font', type: 'select', default: 'Arial', options: ['Arial', 'Calibri', 'Cambria', 'Georgia', 'Garamond', 'Segoe UI', 'Times New Roman', 'Trebuchet MS', 'Verdana'].map((f) => ({ value: f, label: f })) },
      { key: 'doc.size', label: 'Font size', type: 'number', default: 11, min: 6, max: 72, step: 0.5, unit: 'pt' },
      {
        key: 'doc.lineHeight',
        label: 'Line spacing',
        type: 'select',
        default: 1.15,
        options: [
          { value: 1, label: 'Single' },
          { value: 1.15, label: '1.15' },
          { value: 1.5, label: '1.5' },
          { value: 2, label: 'Double' }
        ]
      },
      { key: 'doc.spaceAfter', label: 'Space after paragraphs', type: 'number', default: 6, min: 0, max: 72, unit: 'pt', advanced: true },
      { key: 'doc.firstLine', label: 'Indent the first line of paragraphs', type: 'number', default: 0, min: 0, max: 3, step: 0.25, unit: 'in', advanced: true },
      {
        key: 'doc.pageSize',
        label: 'Paper size',
        type: 'select',
        default: 'letter',
        options: [
          { value: 'letter', label: 'Letter' },
          { value: 'a4', label: 'A4' },
          { value: 'legal', label: 'Legal' },
          { value: 'a5', label: 'A5' }
        ]
      },
      { key: 'doc.margin', label: 'Margins', type: 'number', default: 1, min: 0, max: 4, step: 0.25, unit: 'in', advanced: true },
      { key: 'doc.pageless', label: 'Pageless (one long page, no page breaks)', type: 'toggle', default: false },
      { key: 'doc.zoom', label: 'Zoom', type: 'select', default: 1, options: pct([0.75, 0.9, 1, 1.1, 1.25, 1.5]), advanced: true },
      { key: 'doc.highlightDefault', label: 'Default highlight colour', type: 'color', default: '#f2e2a0', advanced: true, help: 'What Ctrl+Shift+H and “Default highlight” use. Text on any highlight is drawn dark or light to stay readable; the colour itself is saved unchanged.' },
      { key: 'doc.citationStyle', label: 'Citation style', type: 'select', default: 'mla', options: [{ value: 'mla', label: 'MLA 9' }, { value: 'apa', label: 'APA 7' }, { value: 'chicago', label: 'Chicago (author-date)' }] },
      { key: 'doc.replyToClaude', label: 'Replying to Claude’s comments asks Claude', type: 'toggle', default: true, help: 'A reply in the thread of one of Claude’s comments (or one that says “Claude”) goes to Claude, which answers in the thread and makes the small fix you ask for.' },
      { key: 'doc.statusHints', label: 'Show keyboard hints in the status bar', type: 'toggle', default: true, advanced: true, help: 'They show for your first few documents, then step aside.' }
    ]
  },
  {
    id: 'writing',
    label: 'Grammar & spelling',
    icon: 'SpellCheck',
    blurb: 'Grammar checking runs entirely on this computer (Harper). Nothing you write is sent anywhere.',
    fields: [
      { key: 'grammar.enabled', label: 'Check grammar and style as you type', type: 'toggle', default: true },
      {
        key: 'grammar.dialect',
        label: 'English',
        type: 'select',
        default: 'American',
        options: [
          { value: 'American', label: 'American' },
          { value: 'British', label: 'British' },
          { value: 'Canadian', label: 'Canadian' },
          { value: 'Australian', label: 'Australian' },
          { value: 'Indian', label: 'Indian' }
        ]
      },
      { key: 'grammar.style', label: 'Style suggestions (wordiness, repetition, word choice)', type: 'toggle', default: true },
      { key: 'grammar.punctuation', label: 'Punctuation and formatting', type: 'toggle', default: true, advanced: true },
      { key: 'grammar.capitalization', label: 'Capitalization', type: 'toggle', default: true, advanced: true },
      { key: 'grammar.spelling', label: 'Spelling (in addition to the red spell-check underline)', type: 'toggle', default: false, advanced: true }
    ]
  },
  {
    id: 'sheets',
    label: 'Spreadsheets',
    icon: 'Sheet',
    fields: [
      { key: 'sheet.gridlines', label: 'Show gridlines', type: 'toggle', default: true },
      {
        key: 'sheet.enterMoves',
        label: 'After pressing Enter, move',
        type: 'select',
        default: 'down',
        options: [
          { value: 'down', label: 'Down' },
          { value: 'right', label: 'Right' },
          { value: 'none', label: "Don't move" }
        ]
      },
      { key: 'sheet.fontSize', label: 'Cell text size on screen', type: 'number', default: 13, min: 9, max: 24, unit: 'px', advanced: true, help: 'Only changes how the grid looks here, not the file.' },
      { key: 'sheet.autocomplete', label: 'Suggest function names while typing a formula', type: 'toggle', default: true, advanced: true },
      { key: 'sheet.stats', label: 'Show sum, average and count of the selection', type: 'toggle', default: true, advanced: true }
    ]
  },
  {
    id: 'voice',
    label: 'Voice typing',
    icon: 'Mic',
    blurb: 'Talk and Kea types for you, in documents, slides, cells and text boxes. Start it with Ctrl+Alt+V. Speech is turned into text on this PC; nothing is uploaded.',
    fields: [
      { key: 'voice.model', label: 'Speech model', type: 'select', default: 'base', options: [{ value: 'tiny', label: 'Fastest (English)' }, { value: 'base', label: 'Balanced (English)' }, { value: 'small', label: 'Most accurate (English)' }, { value: 'base-multi', label: 'Balanced (many languages)' }, { value: 'small-multi', label: 'Most accurate (many languages)' }] },
      { key: 'voice.language', label: 'Language you speak', type: 'select', default: 'auto', options: [{ value: 'auto', label: 'Detect automatically' }, { value: 'english', label: 'English' }, { value: 'spanish', label: 'Spanish' }, { value: 'french', label: 'French' }, { value: 'german', label: 'German' }, { value: 'italian', label: 'Italian' }, { value: 'portuguese', label: 'Portuguese' }, { value: 'dutch', label: 'Dutch' }, { value: 'polish', label: 'Polish' }, { value: 'russian', label: 'Russian' }, { value: 'ukrainian', label: 'Ukrainian' }, { value: 'turkish', label: 'Turkish' }, { value: 'arabic', label: 'Arabic' }, { value: 'hindi', label: 'Hindi' }, { value: 'chinese', label: 'Chinese' }, { value: 'japanese', label: 'Japanese' }, { value: 'korean', label: 'Korean' }, { value: 'vietnamese', label: 'Vietnamese' }, { value: 'indonesian', label: 'Indonesian' }, { value: 'tagalog', label: 'Tagalog' }], when: (v) => String(v['voice.model'] || '').endsWith('-multi') },
      { key: 'voice.commands', label: 'Say "new line" or "new paragraph" to start one', type: 'toggle', default: true },
      { key: 'voice.filterFillers', label: 'Leave out "um" and "uh"', type: 'toggle', default: true },
      { key: 'voice.pause', label: 'Pause that ends a phrase', type: 'number', default: 700, min: 200, max: 3000, step: 50, unit: 'ms', advanced: true, help: 'Your words appear after you pause this long. Longer pauses give the model more context (often more accurate) but text appears later.' },
      { key: 'voice.maxPhrase', label: 'Longest phrase before typing anyway', type: 'number', default: 20, min: 5, max: 30, unit: 'seconds', advanced: true },
      { key: 'voice.sensitivity', label: 'Microphone sensitivity', type: 'range', default: 5, min: 1, max: 10, step: 1, advanced: true, help: 'Raise it if quiet speech is missed; lower it if background noise gets typed.' },
      { key: 'voice.noiseSuppression', label: 'Reduce background noise', type: 'toggle', default: true, advanced: true },
      { key: 'voice.idleStop', label: 'Stop listening after silence of', type: 'number', default: 60, min: 0, max: 3600, unit: 'seconds', advanced: true, help: '0 keeps listening until you stop it.' }
    ]
  },
  {
    id: 'slides',
    label: 'Presentations',
    icon: 'Presentation',
    fields: [
      {
        key: 'slides.presenterView',
        label: 'When presenting on one screen, start in',
        type: 'select',
        default: 'audience',
        options: [
          { value: 'audience', label: 'Full-screen slides' },
          { value: 'speaker', label: 'Speaker view (notes, next slide, timer)' }
        ],
        help: 'Press S while presenting to switch.'
      },
      { key: 'slides.useSecondScreen', label: 'With a second screen, show slides there and the speaker view here', type: 'toggle', default: true },
      { key: 'slides.notesSize', label: 'Speaker notes text size', type: 'number', default: 20, min: 12, max: 48, unit: 'px', advanced: true }
    ]
  },
  {
    id: 'code',
    label: 'Text & code',
    icon: 'FileCode2',
    fields: [
      { key: 'code.fontSize', label: 'Font size', type: 'number', default: 14, min: 8, max: 40, unit: 'px' },
      { key: 'code.wrap', label: 'Wrap long lines', type: 'toggle', default: true },
      { key: 'code.lineNumbers', label: 'Show line numbers', type: 'toggle', default: true },
      { key: 'code.tabSize', label: 'Tab width', type: 'select', default: 2, options: [2, 4, 8].map((n) => ({ value: n, label: `${n} spaces` })), advanced: true },
      { key: 'code.font', label: 'Font', type: 'text', default: "'Cascadia Code', Consolas, monospace", advanced: true },
      { key: 'code.highlightLine', label: 'Highlight the current line', type: 'toggle', default: true, advanced: true }
    ]
  },
  {
    id: 'pipelines',
    label: 'Pipelines',
    icon: 'Workflow',
    blurb: 'Chain steps into a pipeline (New → Pipeline): the AI writes or edits, Kea’s editors do their part, and it stops when it needs you. Each step has its own settings; these are the defaults.',
    fields: [
      {
        key: 'pipelines.model',
        label: 'Which AI does what',
        type: 'select',
        default: 'default',
        options: [
          { value: 'default', label: 'Kea picks, as for the AI everywhere else' },
          { value: 'claude-haiku-5-5', label: 'Haiku 5.5 (quickest)' },
          { value: 'claude-sonnet-5-5', label: 'Sonnet 5.5 (fast and capable)' },
          { value: 'claude-opus-5-5', label: 'Opus 5.5 (best for most work)' },
          { value: 'claude-fable-5-2', label: 'Fable 5.2 (most capable; your own Claude plan only)' }
        ],
        help: 'Connect more AI in Settings → Connections.'
      },
      { key: 'pipelines.notify', label: 'Tell me when a pipeline needs me', type: 'toggle', default: true, help: 'A note at the bottom of the window when a checkpoint is waiting for you.' },
      { key: 'pipelines.keepRuns', label: 'Runs to keep for each pipeline', type: 'number', default: 20, min: 1, max: 500, advanced: true, help: 'Kept beside the pipeline in a .kearuns file, so “Earlier runs” can show them.' },
      { key: 'pipelines.folder', label: 'Folder for your pipelines', type: 'folder', default: '', advanced: true, help: 'Where “My pipelines” and their folders are kept. Empty: Kea cloud › Pipelines when Kea cloud is on (so they’re on every PC you sign in on), else Documents\\Kea pipelines.' },
      { key: 'pipelines.blocksFolder', label: 'Folder for “My blocks”', type: 'folder', default: '', advanced: true, help: 'Where custom blocks are kept. Empty: Documents\\Kea blocks.' },
      { key: 'pipelines.keepVersions', label: 'Versions to keep for each pipeline', type: 'number', default: 30, min: 5, max: 500, advanced: true, help: 'Kept beside the pipeline in a .keaversions file, with the published version, so “Version history” can restore them.' },
      { key: 'pipelines.dryAi', label: 'Test runs use the real AI', type: 'toggle', default: false, advanced: true, help: 'Off: a test run answers AI steps with a placeholder, so testing costs nothing. On: the AI really runs (on copies of your files, in a scratch folder).' },
      { key: 'pipelines.closeOpened', label: 'Close files a run opened when it ends', type: 'toggle', default: false, advanced: true, help: 'Runs work on files in the background: no tab opens, and each file closes when the run ends (one with unsaved changes shows in the tab bar instead). This also covers files an older run left open on screen. The files a run made are in its Runs list.' },
      // (Kea 0.133: triggers on this PC, electron/pipelineTriggers.cjs.)
      { key: 'pipelines.background', label: 'Keep Kea running in the background for pipelines', type: 'toggle', default: true, help: 'While a pipeline’s triggers are on, closing the window leaves Kea in the notification area (by the clock), so schedules, folders and forms keep running. Quit from its icon there.' },
      { key: 'pipelines.startAtSignIn', label: 'Start Kea when I sign in to Windows, for pipelines', type: 'toggle', default: false, help: 'Kea starts quietly in the notification area, so pipelines with triggers on run even if you didn’t open Kea.' },
      { key: 'pipelines.maxPerHour', label: 'Most runs a pipeline may start in an hour', type: 'number', default: 60, min: 1, max: 600, advanced: true, help: 'Past this, the pipeline turns itself off and tells you: it usually means a loop, such as a pipeline that saves into the folder that starts it.' }
    ]
  },
  {
    id: 'video',
    label: 'Video editor',
    icon: 'Clapperboard',
    fields: [
      {
        key: 'video.renderer',
        label: 'Picture quality',
        type: 'select',
        default: 'gpu16',
        options: [
          { value: 'gpu16', label: 'Studio: 16-bit on the graphics card (best)' },
          { value: 'basic', label: 'Basic: 8-bit (older computers)' }
        ],
        help: 'Studio grades, resizes, blurs and blends in 16-bit linear light with sharp Lanczos resizing and dithering, so gradients don’t band and edges stay clean. Basic is the simpler 8-bit renderer, for graphics cards that can’t do 16-bit.'
      },
      {
        key: 'video.linearMix',
        label: 'Mix dissolves and opacity in linear light',
        type: 'toggle',
        default: true,
        advanced: true,
        help: 'On: dissolves, fades and see-through layers mix the way light does, with no muddy or dark middle (Premiere’s “composite in linear color”). Off: mix in display colour, the way Resolve and older editors do by default. Resizing and blur always use linear light. Studio quality only.'
      }
    ]
  },
  {
    id: 'pdf',
    label: 'PDFs',
    icon: 'FileType2',
    fields: [
      {
        key: 'pdf.zoom',
        label: 'Zoom when opening a PDF',
        type: 'select',
        default: 'auto',
        options: [
          { value: 'auto', label: 'Fit width (up to 125%)' },
          { value: 'width', label: 'Fit width' },
          { value: 'page', label: 'Whole page' },
          ...pct([0.5, 0.75, 1, 1.25, 1.5, 2])
        ]
      },
      { key: 'pdf.sidebar', label: 'Show page thumbnails', type: 'toggle', default: true },
      {
        key: 'pdf.darkPages',
        label: 'Page colour (view only)',
        type: 'select',
        default: 'match',
        options: [
          { value: 'match', label: 'As the theme' },
          { value: 'light', label: 'Always white' },
          { value: 'dark', label: 'Always dark' }
        ],
        help: 'Readings and PDFs take the theme\u2019s colours unless you pick one here. Scans stay white.'
      },
      { key: 'pdf.highlightColor', label: 'Highlighter colour', type: 'color', default: '#ffd400' },
      { key: 'pdf.inkColor', label: 'Pen colour', type: 'color', default: '#1a73e8', advanced: true },
      { key: 'pdf.inkWidth', label: 'Pen thickness', type: 'range', default: 2.5, min: 0.5, max: 12, step: 0.5, advanced: true },
      { key: 'pdf.highlightOpacity', label: 'Highlighter strength', type: 'range', default: 0.4, min: 0.1, max: 1, step: 0.05, advanced: true },
      { key: 'pdf.textSize', label: 'Size of added text', type: 'number', default: 14, min: 6, max: 96, unit: 'pt', advanced: true },
      { key: 'pdf.textColor', label: 'Colour of added text', type: 'color', default: '#000000', advanced: true },
      { key: 'pdf.ocrConfidence', label: 'OCR: skip words recognised with less than', type: 'number', default: 30, min: 0, max: 95, unit: '% confidence', advanced: true, help: 'Higher leaves out more guesses (cleaner, but may miss words).' },
      { key: 'pdf.ocrDpi', label: 'OCR: scan resolution', type: 'select', default: 225, advanced: true, options: [{ value: 150, label: 'Fast (150 dpi)' }, { value: 225, label: 'Standard (225 dpi)' }, { value: 300, label: 'Small print (300 dpi)' }, { value: 400, label: 'Tiny print (400 dpi, slow)' }] },
      { key: 'pdf.compressLightQuality', label: 'Compress (keep quality): photo quality', type: 'range', default: 78, min: 30, max: 95, step: 1, advanced: true },
      { key: 'pdf.compressLightSize', label: 'Compress (keep quality): longest side of photos', type: 'number', default: 2000, min: 400, max: 8000, unit: 'px', advanced: true },
      { key: 'pdf.compressStrongQuality', label: 'Compress (smallest): photo quality', type: 'range', default: 60, min: 20, max: 95, step: 1, advanced: true },
      { key: 'pdf.compressStrongSize', label: 'Compress (smallest): longest side of photos', type: 'number', default: 1200, min: 300, max: 8000, unit: 'px', advanced: true },
      { key: 'pdf.redactMetadata', label: 'Remove title and author when redacting', type: 'toggle', default: true, help: 'Hidden document details can reveal what was redacted.' },
      { key: 'pdf.redactDpi', label: 'Quality of redacted pages', type: 'select', default: 200, advanced: true, options: [{ value: 150, label: '150 dpi (smaller file)' }, { value: 200, label: '200 dpi' }, { value: 300, label: '300 dpi (sharper)' }, { value: 600, label: '600 dpi (print quality)' }], help: 'Redacted pages are saved as images so nothing underneath can be recovered.' }
    ]
  },
  {
    id: 'google',
    label: 'Google account',
    icon: 'Cloud',
    fields: [
      {
        key: 'google.openWith',
        label: 'Open Google Docs, Sheets and Slides',
        type: 'select',
        default: 'kea',
        options: [
          { value: 'kea', label: 'In Kea' },
          { value: 'browser', label: 'In the web browser' }
        ]
      },
      { key: 'google.autosave', label: 'Save changes back to Google Drive automatically', type: 'toggle', default: true }
    ]
  },
  {
    id: 'scholar',
    label: 'Classes and study',
    icon: 'GraduationCap',
    blurb: 'Your classes, their chapters and calendar. Classes from your class sites are kept up to date by scans that run in the background through your Kea account (or your own Claude plan, under Advanced).',
    fields: [
      {
        key: 'scholar.scanEvery',
        group: 'Checking your classes',
        label: 'Check my classes',
        type: 'select',
        default: '1',
        options: [['1', 'Every day'], ['2', 'Every 2 days'], ['3', 'Every 3 days'], ['7', 'Once a week'], ['0', 'Only when I ask (Scans → Check my classes now)']].map(([value, label]) => ({ value, label })),
        help: 'Anything that needs you, missed work, and any new class (scanned in full). Kea checks first by itself and only uses AI for classes where something changed.'
      },
      {
        key: 'scholar.scanTime',
        label: 'Run the checks after',
        type: 'select',
        default: '05:00',
        options: ['03:00', '04:00', '05:00', '06:00', '07:00', '08:00', '12:00', '18:00'].map((t) => ({ value: t, label: new Date(`2000-01-01T${t}`).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) })),
        help: 'If Kea is closed then, the check runs the next time it opens.'
      },
      {
        key: 'scholar.inboxMinutes',
        label: 'Look for new announcements, grades, feedback and messages every',
        type: 'select',
        default: '30',
        options: [['15', '15 minutes'], ['30', '30 minutes'], ['60', 'Hour'], ['180', '3 hours'], ['720', '12 hours'], ['1440', 'Day'], ['0', 'Only with the class check']].map(([value, label]) => ({ value, label })),
        help: 'A quick look done by Kea itself (no AI usage). Each new thing shows in Notifications as its own item, with a notification.'
      },
      {
        key: 'scholar.weeklyDay',
        label: 'Update links, chapters and class changes',
        type: 'select',
        default: 'daily',
        options: [{ value: 'daily', label: 'Every day' }, ...['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'].map((d) => ({ value: d, label: `Every ${d[0].toUpperCase() + d.slice(1)}` }))],
        help: 'Kea compares each class with last time by itself; its AI only reads a class when something moved, so checking daily rarely costs anything.'
      },
      {
        key: 'scholar.fullCheckDays',
        label: 'Full check (outside platforms like ALEKS) every',
        type: 'select',
        default: '1',
        options: [['1', 'Day'], ['2', '2 days'], ['3', '3 days'], ['7', 'Week']].map(([value, label]) => ({ value, label })),
        help: 'Outside platforms’ gradebooks can’t be checked without AI, so on the other days only classes with something new are read. Every day uses a little more of your AI limits.'
      },
      { key: 'scholar.pagePictures', label: 'Look at pictures on class pages when a page is mostly a picture', type: 'toggle', default: true, advanced: true, help: 'For a schedule or due-date table posted as a picture. Class scans then also see that page’s biggest pictures (at most 3, made small, only from your class site), and copy every date, point value and due time from them. Uses a little more of your AI limits on those pages only.' },
      { key: 'scholar.addressMap', label: 'Remember the addresses of pages Kea keeps opening', type: 'toggle', default: true, advanced: true, help: 'Class scans open pages they read last time (a week’s module, a topic) straight from their address instead of clicking through again, which uses less of your AI limits. Each class’s home page, announcements and content list are still read fresh every time, and anything new there is clicked through as usual. An address that stops working is dropped and found again.' },
      { key: 'scholar.curriculumCheck', label: 'Match chapters to each syllabus', type: 'toggle', default: true, help: 'Every day Kea compares each class’s chapters with its syllabus outcomes and topical outline by itself; its AI only fixes a class when something doesn’t match. Shown under each class → Readings → Syllabus.' },
      { key: 'scholar.hidePastClasses', label: 'Hide classes that have ended', type: 'toggle', default: true, help: 'Only your current classes show in School’s class list. A finished class keeps its work, grades and files: open it from Past classes at the bottom of the list, where you can also delete it.' },
      { key: 'scholar.pastClassDays', label: 'Keep a finished class in the list for', type: 'number', default: 0, min: 0, max: 120, step: 1, unit: 'days', advanced: true, when: (v) => v['scholar.hidePastClasses'] !== false, help: 'Days after its end date, for example to watch for a final grade. 0 hides it the day after it ends.' },
      { key: 'scholar.checkEndedDays', label: 'Keep checking a finished class for', type: 'number', default: 14, min: 0, max: 120, step: 1, unit: 'days', advanced: true, help: 'Days after its end date that Kea still checks the class site for it (final grades, feedback). After that its checks stop and it uses none of your AI limits.' },
      { key: 'gcal.dueAs', group: 'Google Calendar', label: 'Work that’s due shows in Google Calendar as', type: 'select', default: 'day', advanced: true, options: [{ value: 'day', label: 'An item on its due day, with the time in its title (like Kea’s calendar)' }, { value: 'block', label: 'A half-hour block ending at the due time' }], help: 'For the Kea calendar that Settings, Calendar link and sharing, Google Calendar keeps up to date. Classes, labs and exams with a start time are always at their time.' },
      { key: 'gcal.readings', label: 'Put each week’s readings in Google Calendar', type: 'toggle', default: false, advanced: true, help: 'A class’s readings for the week, as an all-week banner. Off, as on Kea’s own calendar, where they show on the class’s week instead of on days.' },
      { key: 'scholar.notifyMessages', group: 'Notifications', label: 'Notify me of new messages', type: 'toggle', default: true, help: 'With who sent it and the whole message. Click it to answer in Kea with the reply box open.' },
      { key: 'scholar.notifyAnnouncements', label: 'Notify me of announcements', type: 'toggle', default: true },
      { key: 'scholar.notifyGrades', label: 'Notify me of new grades and feedback', type: 'toggle', default: true, help: 'A grade under 95% and any grade with your instructor’s comment pop up. A grade of 95% or more with no comment arrives quietly in Notifications.' },
      { key: 'scholar.quietGradeAt', label: 'Grades this high (or higher) with no comment arrive quietly', type: 'number', default: 95, min: 50, max: 101, step: 1, unit: '%', advanced: true, when: (v) => v['scholar.notifyGrades'] !== false, help: '101 makes every grade pop up.' },
      { key: 'scholar.notifyMissing', label: 'Notify me of missing and late work', type: 'toggle', default: true, help: 'Once for each piece of work that passes its due time without being checked off.' },
      { key: 'scholar.gapAttempts', label: 'Times Kea looks for missing instructions or a rubric before telling you', type: 'number', default: 1, min: 1, max: 3, step: 1, advanced: true, help: 'For upcoming work Kea has no instructions or rubric for. Each look uses some of your AI limits; the same gap is never looked for again after this.' },
      { key: 'library.url', label: 'School library', type: 'text', default: '', help: 'Your school library’s web address (for example library.myschool.edu). The assignment bar’s Library button opens it in its own Kea window, where you sign in with your school account and find sources.' },
      { key: 'scholar.notifyQuietClasses', label: 'Classes to keep quiet', type: 'text', default: '', advanced: true, help: 'Class codes, separated by commas (BIO1112, ENG1001). Their news still goes to Notifications.' },
      { key: 'scholar.notifyQuietFrom', label: 'Quiet hours from', type: 'text', default: '', advanced: true, help: 'Like 22:00. Notifications in the quiet hours come without a sound.' },
      { key: 'scholar.notifyQuietTo', label: 'Quiet hours until', type: 'text', default: '', advanced: true, help: 'Like 07:00.' },
      { key: 'scholar.background', label: 'Keep checking when Kea’s window is closed', type: 'toggle', default: true, help: 'Closing the window leaves Kea in the notification area (by the clock), so the class checks and paused scans still run. Quit from its icon there.' },
      { key: 'scholar.guides', group: 'Assignments', label: 'Write a step-by-step guide for every assignment', type: 'toggle', default: true, help: 'Once a day, Kea reads everything it has on each assignment that’s coming up or missing (its instructions and rubric, lab handouts, the syllabus, discussions, announcements and messages) and writes each step in order (with any supplies to get), what to hand in and how it’s graded. Written once, and again only when the teacher changes the assignment.' },
      {
        key: 'scholar.lookupModel',
        group: 'Assignments',
        label: 'Model for class lookups (your own Claude only)',
        type: 'select',
        default: 'sonnet',
        advanced: true,
        options: [
          { value: 'sonnet', label: 'Sonnet (quick, lighter on your plan)' },
          { value: 'opus', label: 'Opus (most thorough)' }
        ],
        help: 'When you ask the chat about class work Kea doesn’t have yet (a lab’s procedure on Science Interactive), Kea reads your class site for it, read-only. What it finds is kept for next time.'
      },
      {
        key: 'scholar.guidesModel',
        label: 'Model for guides (your own Claude only)',
        type: 'select',
        default: 'opus',
        options: [
          { value: 'opus', label: 'Opus (most thorough)' },
          { value: 'sonnet', label: 'Sonnet (lighter on your plan)' }
        ],
        advanced: true,
        help: 'Opus is better at not missing a requirement buried in a long lab manual or rubric.'
      },
      {
        key: 'scholar.directGuidesModel',
        label: 'Model for guides (Kea’s AI or your API key)',
        type: 'select',
        default: 'claude-opus-5-5',
        options: [
          { value: 'claude-opus-5-5', label: 'Opus (most thorough)' },
          { value: 'claude-sonnet-5-5', label: 'Sonnet (about a third of the cost)' }
        ],
        advanced: true,
        help: 'In a side-by-side check on real assignments, Sonnet’s guides were thinner and missed requirements more often, so Opus is the default.'
      },
      { key: 'scholar.questionBanks', label: 'Keep a question bank for every chapter', type: 'toggle', default: true, help: 'Each chapter gets saved practice questions, and more are written when you run low. Written once, then free to take on every device.' },
      {
        key: 'scholar.bankSize',
        label: 'Questions per chapter',
        type: 'select',
        default: '25',
        options: ['25', '50', '75', '100'].map((n) => ({ value: n, label: n })),
        advanced: true,
        help: 'How many each chapter starts with. When only 5 are left that you haven’t seen or last got wrong, Kea writes 20 more.'
      },
      { key: 'scholar.instructorHints', label: 'Write practice when the instructor points something out', type: 'toggle', default: true, help: 'When a message or announcement says the test will have problems like something ("practice these, the practical will have more like them"), Kea always keeps it word for word for every practice set it writes for that class. With this on, it also writes 25 questions in that style for the next test right away (at most one set per class every three days).' },
      { key: 'scholar.pictureQuestions', label: 'Keep picture questions in every chapter', type: 'toggle', default: true, help: 'Every set already mixes in picture questions (at least 15%: diagrams, graphs, maps, structures, specimens). With this on, Kea also tops up each chapter’s saved questions in the background until at least 15% show a picture (25% for classes with lab practicals or identification). Pictures come from Wikimedia Commons and are saved with the questions, so they work offline.' },
      { key: 'scholar.guideSets', label: 'Make practice when a study guide is posted', type: 'toggle', default: true, help: 'When your teacher posts a study guide, review sheet, answer key or study focus for a test in the next three weeks (a midterm or final too), Kea makes a practice set for that test from it. At most one new set per test every two days.' },
      { key: 'scholar.library', label: 'Collect every class file', type: 'toggle', default: true, advanced: true, help: 'After each check, Kea saves every file your class site shows (slides, readings, review sheets, attachments) and turns it into text, and saves the review of quizzes you have already handed in. It is done by Kea itself and uses none of your AI limits. Kea never starts a quiz.' },
      { key: 'scholar.libraryPerCheck', label: 'Files collected per check', type: 'number', default: 40, min: 5, max: 200, step: 5, unit: 'files', advanced: true, when: (v) => v['scholar.library'] !== false, help: 'Only new or changed files are downloaded. A class with more new files than this finishes over the next checks.' },
      { key: 'scholar.conceptMaps', label: 'Build concept maps', type: 'toggle', default: true, advanced: true, help: 'For each chapter, Kea lists what your teacher’s study guides, objectives, vocabulary lists and past tests say you must know, then its AI turns that and the chapter’s files into the concepts studying is built on. A map is written again only when the chapter’s files change. Needs internet.' },
      { key: 'scholar.conceptMapsPerDay', label: 'Concept maps written per day', type: 'number', default: 3, min: 0, max: 20, step: 1, unit: 'chapters', advanced: true, when: (v) => v['scholar.conceptMaps'] !== false, help: 'How many chapters’ maps Kea writes in the background after the daily check, across all your classes. The rest wait for another day. A chapter you open to study is always written at once. 0: only when you open a chapter.' },
      { key: 'scholar.questionsAhead', label: 'Write practice questions ahead', type: 'toggle', default: true, advanced: true, help: 'After the daily check, Kea writes the practice questions for the chapters you are being taught now and for every chapter on a test in the next 21 days, so studying starts without a wait. In a class you made, the part you are on and the next one are kept ready. This uses some AI on questions you may never open. Off: questions are written when you open a chapter to study.' },
      { key: 'scholar.questionsAheadWeeks', label: 'Weeks of chapters written ahead', type: 'number', default: 1, min: 0, max: 4, step: 1, unit: 'weeks ahead', advanced: true, when: (v) => v['scholar.questionsAhead'] !== false, help: 'How far past this week Kea writes questions. 1: this week’s chapters and next week’s. 0: this week’s only. Chapters on a test in the next 21 days are always included.' },
      { key: 'scholar.questionsAheadPerDay', label: 'Ideas whose questions are written ahead per day', type: 'number', default: 40, min: 0, max: 200, step: 5, unit: 'ideas', advanced: true, when: (v) => v['scholar.questionsAhead'] !== false, help: 'The most must-know ideas Kea writes questions for in one day’s background run, across all your classes, the nearest dates first. The rest wait for another day. An idea whose saved questions are still right is never written again.' },
      { key: 'scholar.lessonsAhead', label: 'Write lessons ahead for coming tests', type: 'toggle', default: true, advanced: true, help: 'After the daily check, Kea writes the first part of the Teach me this lesson for each must-know idea taught this week or next, and the first two parts for chapters on a test in the next 7 days. When you open a chapter’s ideas, it also writes the first part of each one’s lesson. So a lesson opens without a wait. This uses AI on lessons that may never be opened. Off: a lesson is written when you ask for it.' },
      { key: 'scholar.lessonsAheadPerDay', label: 'Lessons written ahead per day', type: 'number', default: 15, min: 0, max: 60, step: 1, unit: 'lessons', advanced: true, when: (v) => v['scholar.lessonsAhead'] !== false, help: 'The most lessons Kea writes in one day’s background run, across all your classes, the nearest date first. The rest wait for another day. A lesson in small parts counts by its parts: four parts for each lesson allowed here.' },
      // (Does nothing since 2026-12-14, when depth reviews were retired: kept so a saved value still loads, never shown.)
      { key: 'scholar.depthReviews', label: 'Review chapters at exam depth', type: 'toggle', default: true, advanced: true, when: () => false, help: 'When your teacher posts something new for a test within three weeks (a study focus, a review sheet or key), Kea checks those chapters against it and writes a practice set for that test where they fall short. It fixes explanations only on questions you got wrong. Nothing new from the teacher, no run.' },
      { key: 'scholar.weekStart', group: 'Calendar', label: 'Weeks start on', type: 'select', default: '0', options: [['0', 'Sunday'], ['1', 'Monday'], ['2', 'Tuesday'], ['3', 'Wednesday'], ['4', 'Thursday'], ['5', 'Friday'], ['6', 'Saturday']].map(([value, label]) => ({ value, label })), help: 'The first day of each week in the calendar. Kea on your phone has its own setting (Settings → Calendar).' },
      { key: 'scholar.parallelRuns', group: 'Practice questions', label: 'Question sets written at once', type: 'number', default: 3, min: 1, max: 20, step: 1, help: 'When you write questions for several chapters, this many are written at the same time (each chapter is its own run). More is faster and uses your AI limits sooner; the same total either way. Class checks still run one at a time.' },
      { key: 'scholar.maxTurns', label: 'Most steps in one AI run', type: 'number', default: 400, min: 10, max: 2000, step: 10, unit: 'steps', advanced: true, help: 'A run that takes more steps than this stops (each page read, file saved or command is a step), so a run that goes in circles can’t use up your AI limits. A big class’s first scan takes a few hundred.' },
      { key: 'hub.relayMinutes', group: 'Scans through your Kea account', label: 'Let a Kea account scan read my class site for at most', type: 'number', default: 60, min: 10, max: 480, step: 5, unit: 'minutes', advanced: true, help: 'While a scan you asked for runs through your Kea account, it reads your class site through this Kea (read-only), and Kea shows a notification. After this long, Kea stops answering it, and the scan ends.' },
      { key: 'hub.workerMinutes', label: 'Kea owner: longest a shared-Claude job may take', type: 'number', default: 45, min: 10, max: 240, step: 5, unit: 'minutes', advanced: true, help: 'Only on the Kea owner’s computer. A job still running then is stopped, with Claude and everything it started, and reported as over time.' },
      { key: 'hub.teachWorker', label: 'Kea owner: write Teach lessons for others', type: 'toggle', default: true, advanced: true, help: 'Only on the Kea owner’s computer. While Kea runs, it writes the lessons other Kea accounts ask Kea’s shared Claude for, on your Claude plan (Sonnet, within each account’s daily limits).' },
      { key: 'hub.workerMaxTurns', label: 'Kea owner: most steps in one shared-Claude job', type: 'number', default: 200, min: 10, max: 2000, step: 10, unit: 'steps', advanced: true, help: 'Only on the Kea owner’s computer. Each Claude run in a shared job stops after this many steps.' },
      { key: 'study.mix.mc', group: 'Mix of question kinds', label: 'Multiple choice', type: 'range', default: 5, min: 0, max: 10, advanced: true, help: 'How often each kind of question comes up in a practice exam, compared with the others (0 leaves it out). Kea uses what each chapter has: when there aren’t enough of one kind, the others fill in.' },
      { key: 'study.mix.blank', label: 'Fill in the blank', type: 'range', default: 3, min: 0, max: 10, advanced: true },
      { key: 'study.mix.match', label: 'Matching', type: 'range', default: 2, min: 0, max: 10, advanced: true },
      { key: 'study.mix.multi', label: 'Select all that apply', type: 'range', default: 2, min: 0, max: 10, advanced: true },
      { key: 'study.mix.num', label: 'Calculations', type: 'range', default: 3, min: 0, max: 10, advanced: true, help: 'Only in chapters that have calculations.' },
      { key: 'study.mix.tf', label: 'True or false', type: 'range', default: 1, min: 0, max: 10, advanced: true },
      { key: 'study.mix.short', label: 'Written answers', type: 'range', default: 1, min: 0, max: 10, advanced: true, help: 'You mark these yourself against the model answer.' },
      { key: 'study.keyCheck', group: 'Checking new questions', label: 'Check every answer key independently', type: 'toggle', default: true, advanced: true, help: 'After a set is written, a second, separate pass solves each question without seeing the answers. Where it disagrees, the answer is rechecked and fixed, or marked doubtful. Adds a little to each set’s cost.' },
      { key: 'study.sound', group: 'Studying', label: 'Soft sounds for right and wrong answers', type: 'toggle', default: false, help: 'A gentle rising tone when you’re right, a single low one when you’re not.' },
      { key: 'study.teachOnWrong', label: 'Start a lesson when I get a question wrong', type: 'toggle', default: true, help: 'The question folds into a strip at the top and the lesson takes its place: where it went wrong, the idea behind it, then one question to try. Questions you get right never start a lesson; Teach me is still there if you want one.' },
      { key: 'study.markWithClaude', label: 'Kea marks typed answers', type: 'toggle', default: true, help: 'Kea reads what you wrote and decides if it’s right, judging the meaning, not the exact words. You mark it yourself only when you’re offline or the AI can’t be reached.' },
      { key: 'study.teachTypedRight', label: 'Also start a lesson after a typed answer I get right', type: 'toggle', default: false, advanced: true, help: 'Off: like every other question, a right answer just says Correct and no lesson is written (Teach me is still there). Wrong answers and I don’t know start one as set above.' },
      {
        key: 'study.mark.model',
        label: 'Model that marks typed answers (your own Claude only)',
        type: 'select',
        default: 'claude-sonnet-5-5',
        advanced: true,
        options: [
          { value: 'claude-haiku-5-5', label: 'Haiku 5.5 (fastest)' },
          { value: 'claude-sonnet-5-5', label: 'Sonnet 5.5' },
          { value: 'claude-opus-5-5', label: 'Opus 5.5 (most careful)' }
        ],
        help: 'Marking is a quick check, so it uses little thinking whichever you pick.'
      },
      { key: 'study.explainRight', label: 'Show the explanation on questions I get right', type: 'toggle', default: false, advanced: true, help: 'Off: a right answer just says Correct, with Show why if you want it. Wrong answers and I don’t know always show the whole explanation.' },
      { key: 'study.teachOnDontKnow', label: 'Start a lesson when I press I don’t know', type: 'toggle', default: true, help: 'The lesson takes the question’s place and explains the idea behind it straight away. The question still counts as missed and comes back later.' },
      { key: 'study.dontKnowFirst', label: 'I don’t know: learn first, then show the answer', type: 'toggle', default: true, advanced: true, help: 'The lesson teaches the idea without giving the answer away; Show the answer is one click. Off: the answer and its worked solution show at once.' },
      { key: 'study.lesson.tutor', label: 'Teach me this: the lesson beside the question', type: 'toggle', default: true, advanced: true, help: 'Kea keeps one lesson for each idea of a chapter and walks you through it one step at a time, beside the question: each idea with a check, then what it’s for, exam practice and Go deeper. It’s saved, so it opens again at once. Off: the older lesson written for the one question.' },
      { key: 'study.lesson.style', label: 'Lesson style', type: 'select', default: 'chunks', advanced: true, options: [{ value: 'chunks', label: 'Small parts (one point, then practice)' }, { value: 'whole', label: 'Whole lesson' }], when: (v) => v['study.lesson.tutor'] !== false, help: 'Small parts: one must-know point at a time, each with a short reading, a box to ask about it and a practice question that doesn’t count, which opens the next part. Exam-style practice and Go deeper are written only when you ask. Whole lesson: every idea, What it’s for, exam practice and Go deeper written in one go. A whole lesson already saved keeps opening as it is until its chapter’s files change.' },
      { key: 'study.lesson.model', label: 'Teaching model', type: 'select', default: 'claude-opus-5-5', advanced: true, options: [{ value: 'claude-opus-5-5', label: 'Opus 5.5 (most careful)' }, { value: 'claude-sonnet-5-5', label: 'Sonnet 5.5 (faster)' }], when: (v) => v['study.lesson.tutor'] !== false && v['study.lesson.style'] !== 'whole', help: 'The model that writes a lesson’s small parts, and its exam-style practice and Go deeper. Opus 5.5 wrote the better parts in Kea’s own side-by-side test; the next part is written while you read, so you rarely wait for it. Sonnet 5.5 writes sooner.' },
      { key: 'study.lesson.askModel', label: 'Model for “Ask about this”', type: 'select', default: 'claude-sonnet-5-5', advanced: true, options: [{ value: 'claude-sonnet-5-5', label: 'Sonnet 5.5 (faster)' }, { value: 'claude-opus-5-5', label: 'Opus 5.5 (most careful)' }], when: (v) => v['study.lesson.tutor'] !== false && v['study.lesson.style'] !== 'whole', help: 'The model that answers a question you type under a part of a lesson. Sonnet 5.5 starts answering sooner.' },
      { key: 'study.lesson.depth', label: 'How long the readings are', type: 'select', default: 'auto', advanced: true, options: [{ value: 'auto', label: 'By the kind of class' }, { value: 'long', label: 'Long (reading classes)' }, { value: 'medium', label: 'Medium' }, { value: 'short', label: 'Short (maths)' }], when: (v) => v['study.lesson.tutor'] !== false, help: 'Reading-heavy classes get longer readings and maths classes short ones. A lesson already saved keeps its length until the chapter’s files change.' },
      { key: 'study.notes.offer', label: 'Offer “Your note” at the end of a lesson', type: 'toggle', default: true, advanced: true, help: 'After a lesson, Kea offers one optional step: write what you remember, typed or drawn with a pen, saved in your class notebook under that idea. It’s offered once for each idea and you can always skip it. Off: Kea doesn’t offer it by itself; “Write a note on this idea” stays at the end of every lesson.' },
      { key: 'study.lesson.yours', label: 'Add “Your questions” to a lesson', type: 'toggle', default: true, advanced: true, when: (v) => v['study.lesson.tutor'] !== false, help: 'A short note on each practice question of that idea you missed or bookmarked, under the lesson. It is written for you alone, in one small extra AI call.' },
      { key: 'study.legacyBanks', label: 'Study the old question banks', type: 'toggle', default: false, advanced: true, help: 'Kea writes practice questions for the must-know ideas of each chapter when you study them. The question banks it wrote before are kept but not shown. Turn this on to study from those banks instead (classes from a class site only).' },
      { key: 'study.stream.missGap', label: 'A missed question comes back after', type: 'number', default: 4, min: 2, max: 20, step: 1, unit: 'questions', advanced: true, help: 'Give or take one. Answering it then doesn’t count as learned: right just after the explanation isn’t the same as knowing it.' },
      { key: 'study.stream.reviewShare', label: 'Share of questions from chapters already learned', type: 'range', default: 0.25, min: 0, max: 0.6, step: 0.05, advanced: true, help: 'When every chapter of a class is ticked, Kea goes through them in order. Chapters you’ve learned keep coming up this often (0.25 is about 1 in 4).' },
      { key: 'study.stream.learnedAt', label: 'A chapter counts as learned at', type: 'number', default: 80, min: 50, max: 100, step: 5, unit: '%', advanced: true, help: 'Of its questions right the last time you answered them. Then the next chapter joins.' },
      { key: 'study.practiceTest.count', group: 'Practice tests', label: 'Questions in a practice test', type: 'number', default: 20, min: 5, max: 200, step: 5, unit: 'questions', advanced: true, help: 'Drawn from the test’s chapters, spread over its topics. You see how you did when you finish.' },
      { key: 'study.practiceTest.timer', label: 'Time practice tests', type: 'toggle', default: false, advanced: true, help: 'A countdown while you take one. When it runs out, the test finishes.' },
      { key: 'study.practiceTest.minutes', label: 'Time allowed', type: 'number', default: 0, min: 0, max: 300, step: 5, unit: 'minutes', advanced: true, help: '0: one and a half minutes a question.' },
      { key: 'study.notebook.side', group: 'Notebook', label: 'Notebook opens on the', type: 'select', default: 'left', options: [{ value: 'left', label: 'Left of the questions' }, { value: 'right', label: 'Right of the questions' }], advanced: true, help: 'The Notebook button while you study opens a notebook beside the questions. Each notebook is a .md file you name.' },
      { key: 'study.notebook.folder', label: 'Notebook folder', type: 'folder', default: '', advanced: true, help: 'Where notebooks are saved. Empty: the Notebooks folder in your study folder.' },
      {
        key: 'study.teach.model',
        group: 'Teach',
        label: 'Model for lessons (your own Claude only)',
        advanced: true,
        type: 'select',
        default: 'claude-sonnet-5-5',
        options: [
          { value: 'claude-sonnet-5-5', label: 'Sonnet 5.5 (fast, accurate)' },
          { value: 'claude-opus-5-5', label: 'Opus 5.5 (deepest, slower, uses more of your plan)' }
        ],
        help: 'Used when Settings → AI runs on your own Claude plan or API key. On Kea (the default), Kea picks the model. Lessons are saved with the question, so opening one again costs nothing.'
      },
      {
        key: 'study.teach.via',
        label: 'Where lessons are written',
        type: 'select',
        default: 'auto',
        options: [
          { value: 'auto', label: 'Your own Claude, else Kea’s shared Claude' },
          { value: 'own', label: 'Only your own Claude' },
          { value: 'shared', label: 'Kea’s shared Claude' }
        ],
        advanced: true,
        help: 'Kea’s shared Claude writes lessons through your Kea account when this PC has no Claude of its own: on Opus 5.5, within your Kea account’s daily limits. Your own Claude key or plan uses the lesson model you choose here.'
      },
      { key: 'study.teach.effort', label: 'How much thinking goes into a lesson', type: 'select', default: 'medium', options: [['low', 'Light (fastest)'], ['medium', 'Medium'], ['high', 'Hard (slowest)']].map(([value, label]) => ({ value, label })), advanced: true, help: 'More thinking is slower and uses more of your plan; the lesson is written the same way either way.' },
      { key: 'study.teach.hold', label: 'Pause on the right answer before the lesson opens', type: 'number', default: 650, min: 0, max: 3000, step: 50, unit: 'ms', advanced: true, help: 'After a miss the right answer shows at once; the lesson slides in after this pause, so you see the answer first. The lesson starts being written straight away either way.' },
      { key: 'study.teach.outline', label: 'Show the lesson’s outline beside it', type: 'toggle', default: true, advanced: true, help: 'On wide windows: the lesson’s parts, which one is being written, and what’s still to come. Click one to go to it.' },
      { key: 'study.teach.tryOne', label: 'End each lesson with one question to try', type: 'toggle', default: true, advanced: true, help: 'One of the lesson’s check questions at a time, answered with the same keys. Miss it and the question you missed comes back a little sooner. Off: the check questions are listed under the lesson.' },
      { key: 'study.teach.background', label: 'Show why the idea matters, open', type: 'toggle', default: true, advanced: true, help: 'When a lesson says where the idea comes from and where you’ll meet it again (Why it matters, Background). Off: that part is folded, one click to open.' },
      { key: 'study.teach.checks', label: 'Check questions after each lesson', type: 'number', default: 2, min: 0, max: 5, step: 1, advanced: true, help: 'New questions on the same idea, to check you understood. Practice only: they never count towards what you’ve learned.' },
      { key: 'scholar.mailSignature', group: 'Messages', label: 'Message signature', type: 'text', default: '', help: 'Added under every new message you write in Messages (edit it there, under Signature).', advanced: true },
      { key: 'scholar.mailSignatureReplies', label: 'Add the signature to replies too', type: 'toggle', default: true, advanced: true },
      {
        key: 'scholar.pcSync',
        group: 'Your devices',
        label: 'Keep your other computers in step',
        type: 'toggle',
        default: true,
        advanced: true,
        help: 'Kea on another computer that syncs to the same place shows the same classes, checkmarks, notifications and study sets. Only the primary device (Scans → Devices) ever checks the class site or uses AI for it.'
      },
      { key: 'scholar.deviceName', label: 'This device’s name', type: 'text', default: '', advanced: true, help: 'Shown to your other devices. Empty: the computer’s own name.' },
      {
        key: 'scholar.pcTakeover',
        label: 'If the primary hasn’t been on for a while, this device takes over scanning after',
        type: 'select',
        default: '0',
        options: [['0', 'Never (I choose the primary in Scans → Devices)'], ['24', 'A day'], ['48', '2 days'], ['72', '3 days'], ['168', 'A week']].map(([value, label]) => ({ value, label })),
        advanced: true
      }
    ]
  },
  {
    id: 'sites',
    label: 'Class sites',
    icon: 'Globe',
    blurb: 'Kea’s own window for your class site and the pages it links to.',
    fields: [
      { key: 'sites.dark', label: 'Dark mode on class sites', type: 'toggle', default: true, help: 'D2L Brightspace, Canvas, Blackboard, Moodle, Schoology, Google Classroom and publisher sites open dark in Kea’s class-site window. Photos and videos keep their colours; pages that are already dark are left alone. Right-click a page to turn it off for just that site.' },
      { key: 'sites.darkHeader', label: 'Site headers in Kea’s colours', type: 'toggle', default: true, when: (v) => v['sites.dark'] !== false, help: 'The D2L, Canvas and Moodle header bar takes Kea’s background and your accent colour.' },
      { key: 'sites.matchKea', label: 'Pages in Kea’s colours', type: 'toggle', default: true, when: (v) => v['sites.dark'] !== false, help: 'Backgrounds and text take Kea’s exact panel and text colours, and each site’s own brand colour (ALEKS’s blue, Pearson’s teal, buttons, links and tabs) becomes your accent colour. Right and wrong colours (green, red) stay as they are. Off uses the Darkness, Brightness, Contrast and Warmth sliders.' },
      { key: 'sites.darkStrength', label: 'Darkness', type: 'range', default: 0.9, min: 0.7, max: 1, step: 0.02, when: (v) => v['sites.dark'] !== false && v['sites.matchKea'] === false },
      { key: 'sites.darkBrightness', label: 'Brightness', type: 'range', default: 1, min: 0.7, max: 1.3, step: 0.05, when: (v) => v['sites.dark'] !== false && v['sites.matchKea'] === false },
      { key: 'sites.darkContrast', label: 'Contrast', type: 'range', default: 1, min: 0.7, max: 1.4, step: 0.05, when: (v) => v['sites.dark'] !== false && v['sites.matchKea'] === false },
      { key: 'sites.darkWarmth', label: 'Warmth (less blue light)', type: 'range', default: 0, min: 0, max: 0.4, step: 0.05, when: (v) => v['sites.dark'] !== false && v['sites.matchKea'] === false },
      { key: 'sites.darkDocs', label: 'Darken documents and PDFs shown in the page', type: 'toggle', default: false, when: (v) => v['sites.dark'] !== false, help: 'Off keeps handouts and PDFs white, the way they print.' },
      ...([
        ['d2l', 'D2L Brightspace'],
        ['canvas', 'Canvas'],
        ['blackboard', 'Blackboard'],
        ['moodle', 'Moodle'],
        ['schoology', 'Schoology'],
        ['classroom', 'Google Classroom'],
        ['publishers', 'Publisher sites (Pearson, McGraw Hill, Cengage, ALEKS, zyBooks…)'],
        ['other', 'Every other site']
      ] as const).map(([id, label]) => ({ key: `sites.dark.${id}`, label: `Dark: ${label}`, type: 'toggle' as const, default: true, advanced: true, when: (v: any) => v['sites.dark'] !== false })),
      { key: 'sites.adblock', label: 'Block ads and trackers', type: 'toggle', default: true, help: 'Uses the same filter lists as uBlock Origin (EasyList, EasyPrivacy), updated weekly. uBlock Origin itself can’t run inside Kea.' }
    ]
  },
  {
    id: 'lookup',
    label: 'Encyclopedia',
    icon: 'BookOpen',
    blurb: 'Highlight a word or idea and press Ctrl+J. Explain shows Wikipedia’s own words, with a link to the article; Dictionary shows Wiktionary’s entry with its examples (or the offline dictionary when you’re offline).',
    fields: [
      {
        key: 'lookup.lang',
        label: 'Wikipedia language',
        type: 'select',
        default: 'en',
        options: [['en', 'English'], ['simple', 'Simple English (easier words)'], ['es', 'Spanish'], ['fr', 'French'], ['de', 'German'], ['it', 'Italian'], ['pt', 'Portuguese'], ['nl', 'Dutch'], ['pl', 'Polish'], ['ru', 'Russian'], ['ja', 'Japanese'], ['zh', 'Chinese'], ['ar', 'Arabic']].map(([value, label]) => ({ value, label }))
      },
      { key: 'lookup.useModel', label: 'Let the local model pick the right article and sections', type: 'toggle', default: true, help: 'Only when a model is downloaded (below). It chooses among Wikipedia’s options and never writes text.' },
      { key: 'lookup.questions', label: 'Answer highlighted questions and fill-in-the-blanks', type: 'toggle', default: true, help: 'Highlight a question and Explain shows only the Wikipedia passages that explain it, word for word with their sources, instead of whole articles. A term on its own (or “What is osmosis?”) is still explained in full.' },
      { key: 'lookup.qBroad', label: '“What is X?” and “Define X” explain X in full', type: 'toggle', default: true, advanced: true },
      {
        key: 'lookup.qUnit',
        label: 'Passage size for questions',
        type: 'select',
        default: 'paragraph',
        advanced: true,
        options: [
          { value: 'paragraph', label: 'Paragraphs (a whole section when its title names what’s asked)' },
          { value: 'section', label: 'Whole sections' }
        ]
      },
      { key: 'lookup.qPassages', label: 'Passages per question part', type: 'number', default: 2, min: 1, max: 4, advanced: true },
      { key: 'lookup.qContinue', label: 'Include the paragraphs that carry a passage on (“This…”)', type: 'toggle', default: true, advanced: true },
      { key: 'lookup.qDedicated', label: 'Prefer an article about the exact process asked about', type: 'toggle', default: true, help: '“Chloride shift” for a question on how chloride helps carry carbon dioxide.', advanced: true },
      { key: 'lookup.qGuesses', label: 'Let the local model suggest what to search for', type: 'toggle', default: true, help: 'It guesses likely answers and the names of the processes involved, only as search words. They’re never shown, and a passage is shown only when Wikipedia’s own wording confirms it.', advanced: true },
      { key: 'lookup.qMarkAnswer', label: 'Underline the sentence that answers each part', type: 'toggle', default: true, advanced: true },
      { key: 'lookup.qLearn', label: 'Learning mode: hide the answering sentence until you click it', type: 'toggle', default: false, advanced: true },
      { key: 'lookup.mendInput', label: 'Fix highlights that cut a word off', type: 'toggle', default: true, help: '“polar dissolves pol” becomes “polar dissolves polar”, using the words in your document (or Wikipedia’s titles, when you type).', advanced: true },
      { key: 'lookup.findPassage', label: 'Find the part of the article about what you highlighted', type: 'toggle', default: true, help: 'When a term is covered inside a bigger article (“saturated solution” in “Solubility”), show the paragraphs about it first.', advanced: true },
      { key: 'lookup.passages', label: 'Paragraphs about the term to show', type: 'number', default: 2, min: 1, max: 5, advanced: true },
      { key: 'lookup.sections', label: 'Article sections to show under the definition', type: 'number', default: 2, min: 0, max: 6, advanced: true },
      {
        key: 'lookup.dictSource',
        label: 'Dictionary',
        type: 'select',
        default: 'wiktionary',
        options: [
          { value: 'wiktionary', label: 'Wiktionary when online (fuller, with examples), offline dictionary otherwise' },
          { value: 'wordnet', label: 'Offline dictionary only (WordNet)' }
        ],
        help: 'Wiktionary is Wikipedia’s dictionary; only the word is sent.'
      },
      { key: 'lookup.dictSenses', label: 'Dictionary meanings per part of speech', type: 'number', default: 12, min: 1, max: 30, advanced: true },
      { key: 'lookup.dictExamples', label: 'Example sentences per meaning', type: 'number', default: 4, min: 0, max: 10, advanced: true },
      { key: 'lookup.dictSubsenses', label: 'Show narrower meanings under each meaning', type: 'toggle', default: true, advanced: true }
    ]
  },
  {
    id: 'assistant',
    label: 'AI',
    icon: 'Sparkles',
    blurb: 'Press Ctrl+Shift+J in any file (document, PDF, spreadsheet, slides, code, photo or video), or click the ✦ button, to ask about it. It reads the file and makes the changes you ask for with the editor’s own tools; each change is one Ctrl+Z. It works with your Kea account, nothing to set up. Advanced: use your own Claude plan or API key instead. The Encyclopedia stays Wikipedia only.',
    fields: [
      // One switch, not under Advanced: the person's own Claude only, never Kea's shared Claude (claudeRoute.cjs).
      // (On by default on the person's own plan, Kea 0.137: their work stays between this PC and Claude unless they turn it off.)
      { key: 'claude.ownOnly', label: 'Never fall back to Kea’s shared Claude', type: 'toggle', default: true, advanced: true, when: (v) => v['assistant.provider'] === 'plan', help: OWN_CLAUDE_HELP },
      { key: 'assistant.enabled', group: 'AI in editors', label: 'Show the AI button in editors', type: 'toggle', default: true },
      {
        key: 'assistant.provider',
        label: 'Run AI features on',
        type: 'select',
        // Kea's own (through the Kea account, on Kea's AI allowance) for everyone by default (owner's decision,
        // 2026-11-28): nothing to set up, and the model is Kea's choice. Your own Claude is the advanced option.
        default: 'kea',
        advanced: true,
        options: [
          { value: 'kea', label: 'Kea (included with your Kea account)' },
          { value: 'plan', label: 'My own Claude plan (Pro / Max; only through Anthropic’s supported sign-in, Claude Code)' },
          { value: 'api', label: 'My own Anthropic API key (pay per use)' }
        ],
        help: 'Kea: works with your Kea account, nothing to set up. Your own Claude plan or API key: you pick the model, and it uses your own limits or billing.'
      },
      { key: 'assistant.usageBars', label: 'Show my plan’s 5-hour and weekly usage in the AI tab', type: 'toggle', default: true, when: (v) => v['assistant.provider'] === 'plan' },
      // (Kea 0.137: electron/claudeConnectors.cjs. The list of connectors found is under Advanced, below the settings.)
      {
        key: 'assistant.connectors',
        label: 'Use my Claude connectors',
        type: 'toggle',
        default: true,
        when: (v) => v['assistant.provider'] === 'plan',
        help: 'The connectors and tools you set up for Claude on this PC (for example Gmail, Google Drive or Notion) work in Kea’s AI too. It may look things up with them; anything that changes or sends something (an email, a file, an event) is refused unless you allowed it in your own Claude settings. Nothing from them goes through Kea’s servers.'
      },
      {
        key: 'design.style',
        group: 'Design',
        label: 'Your house style (optional)',
        type: 'text',
        default: '',
        help: 'A line the AI follows in every design, e.g. “clean editorial, navy and warm orange, Bahnschrift headlines, lots of white space”. Overrides Kea’s defaults; leave empty for Kea’s own high standard.'
      },
      {
        key: 'design.guidelinesFolder',
        group: 'Design',
        label: 'Your own design guidelines',
        type: 'folder',
        default: '',
        help: 'A folder of Markdown or text files (brand rules, style guides, research). The AI reads them before designing and they take priority over Kea’s built-in guide.'
      },
      {
        key: 'assistant.model',
        label: 'Model',
        when: (v) => v['assistant.provider'] === 'plan' || v['assistant.provider'] === 'api',
        type: 'select',
        default: 'claude-opus-5-5',
        options: [
          { value: 'claude-opus-5-5', label: 'Claude Opus 5.5 (best for most work)' },
          { value: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5 (faster, half the price)' },
          { value: 'claude-haiku-5-5', label: 'Claude Haiku 5.5 (quickest and cheapest)' },
          { value: 'claude-fable-5-2', label: 'Claude Fable 5.2 (most capable, costs the most)' }
        ],
        help: 'With “Pick the right model for each message” on, this is the model for the hard work (grading, reviews, research, design); quick and ordinary messages use Haiku and Sonnet.'
      },
      {
        key: 'assistant.funnel',
        label: 'Pick the right model for each message',
        when: (v) => v['assistant.provider'] === 'plan' || v['assistant.provider'] === 'api',
        type: 'toggle',
        default: true,
        help: 'Quick jobs on highlighted text (rephrase, shorten, define) use Haiku and come back fast; ordinary edits and questions use Sonnet; grading, reviews, research, outlines and design use the model above. Off: every message uses the model above.'
      },
      {
        key: 'assistant.effort',
        label: 'How hard the AI thinks',
        when: (v) => v['assistant.provider'] === 'plan' || v['assistant.provider'] === 'api',
        type: 'select',
        default: 'medium',
        options: [
          { value: 'low', label: 'Low (quick answers, fewest tokens)' },
          { value: 'medium', label: 'Medium' },
          { value: 'high', label: 'High (careful edits and harder problems)' },
          { value: 'xhigh', label: 'Extra high' },
          { value: 'max', label: 'Maximum (slowest, most tokens)' }
        ],
        help: 'More thinking costs more tokens. Medium suits most editing; raise it for hard maths, code or long rewrites.'
      },
      { key: 'assistant.autoLook', label: 'Show the AI a picture of photos, slides and video frames with each message', type: 'toggle', default: true, help: 'Off: the AI looks only when it decides to (or when you press the eye button). Each picture costs about 1,600 tokens.' },
      { key: 'assistant.track', label: 'Make the AI’s document edits as suggestions', type: 'toggle', default: true, help: 'Edits show as tracked changes you accept or reject one by one (or all at once), instead of changing the text directly. Off: the AI edits the text directly (each change is still one Ctrl+Z).' },
      {
        key: 'assistant.problemReports',
        label: 'Send anonymous problem reports',
        type: 'toggle',
        default: true,
        help: 'When the AI can’t do something you asked, gets something wrong, or something in Kea seems broken, it can send Kea’s developer a short note about that request so it gets fixed. The note says what was asked and what went wrong, never your name, account, files or what you wrote; emails, links, file paths and numbers are taken out before it’s sent. Notes the AI writes show in the chat. Kea also sends one by itself, in the background, when a request ends in an error, a tool keeps failing, or the AI says it can’t do what you asked (on your own Claude plan: only the kind of problem and the tools’ names, no words from the chat).'
      },
      { key: 'assistant.placeholderComments', label: 'Turn placeholders the AI leaves into margin comments', type: 'toggle', default: true, advanced: true, help: 'Things like “[insert source]” or “TODO” that the AI adds get a comment saying what’s still needed. Placeholders you typed yourself are left alone.' },
      { key: 'assistant.flashEdits', label: 'Briefly highlight what the AI changes', type: 'toggle', default: true, help: 'The AI edits in the background: your cursor, selection, scroll and focus stay where they are, and you can keep typing. Each change is one Ctrl+Z.' },
      { key: 'assistant.flashSeconds', label: 'Highlight the AI’s changes for', type: 'number', default: 2.4, min: 0.5, max: 10, step: 0.1, unit: 'seconds', advanced: true, when: (v) => v['assistant.flashEdits'] !== false },
      { key: 'assistant.followEdits', label: 'Scroll to the AI’s changes as they happen', type: 'toggle', default: false, advanced: true, help: 'Only while you aren’t typing or moving around yourself. Off: the page and slide you’re on stay put.' },
      { key: 'assistant.web', label: 'Let the AI search the web (to find and check sources)', type: 'toggle', default: true, help: 'The AI can look things up and open web pages, for example to verify a source before citing it. On your own Claude plan, searches count toward your plan’s usage.' },
      { key: 'assistant.showThinking', label: 'Show the AI’s reasoning (folded)', type: 'toggle', default: false, advanced: true },
      { key: 'assistant.docNotes', label: 'Let the AI keep working notes on each file', type: 'toggle', default: true, help: 'A short context file per paper, sheet or deck: what the assignment asks, the plan, what’s decided and what’s left. A new conversation starts from it instead of re-reading everything, which saves a lot of your AI limits. See or edit them from the folder bar’s menu → Notes on this file.' },
      // (Kea 0.161: notes that fill in by themselves, lib/contextNotes.ts.)
      { key: 'notes.autoCapture', label: 'Note useful things from AI chats by themselves', type: 'toggle', default: true, advanced: true, help: 'When you mention something lasting in a chat (time off, a decision, a design detail, how you like things), the AI notes it with the file, its folder or you, and shows a small “Noted” line with Undo. It costs no extra AI use: the note comes with the answer. Passwords, codes, card or ID numbers and health details are never kept. A folder can turn this off for itself in its window.' },
      { key: 'notes.contextTokens', label: 'Most of your notes given with a message', type: 'number', default: 600, min: 100, max: 4000, step: 50, unit: 'tokens', advanced: true, help: 'Only notes that match what you ask go with it (plus pinned ones), up to this size. About 15 notes fit in 600 tokens.' },
      { key: 'notes.showUsed', label: 'Show which notes an answer used', type: 'toggle', default: true, advanced: true, help: 'A quiet “Used 3 notes” line under the answer; click it to see them.' },
      { key: 'assistant.trimHistory', label: 'Don’t re-send old file reads and pictures', type: 'toggle', default: true, advanced: true, help: 'Each step of a reply re-sends the whole conversation. With this on, a file the AI read or a picture it took in an earlier message is replaced by a one-line note (it reads it again if it needs it), which uses far less of your AI limits. Turn off only to compare.' },
      {
        key: 'assistant.planWarm',
        label: 'Keep your Claude plan ready in the background',
        type: 'toggle',
        default: true,
        advanced: true,
        help: 'Pipeline steps on your Claude plan (AI presets, Search the web, judging, directing a video) answer about a second sooner: Kea starts the next one ahead of time, only when a run you started has more steps of that kind to come (never on a schedule or another trigger). It uses none of your plan’s usage while it waits, and each one answers a single request, so nothing carries over between requests. Each waiting one takes about 230 MB of memory.'
      },
      { key: 'assistant.planWarmMinutes', label: 'Stop keeping it ready when unused for', type: 'number', default: 5, min: 1, max: 60, step: 1, unit: 'minutes', advanced: true, when: (v) => v['assistant.planWarm'] !== false },
      { key: 'assistant.planWarmCount', label: 'Most kinds of request kept ready at once', type: 'number', default: 2, min: 1, max: 4, step: 1, advanced: true, when: (v) => v['assistant.planWarm'] !== false, help: 'One for each kind of step that ran recently (for example sorting mail and searching the web).' },
      // (Kea 0.152: each document's sidebar conversation kept on this PC, lib/docChats.ts; how it goes on, docChatCore.ts.)
      { key: 'assistant.docChats', label: 'Keep each document’s AI conversation', type: 'toggle', default: true, help: 'Reopen a document (even after Kea restarts) and its AI chat is there, ready to go on. Each document has its own; one never sees another’s. They stay in Kea on this PC and are never synced.' },
      {
        key: 'assistant.docChatStart',
        label: 'On your Claude plan, a document’s conversation goes on by',
        type: 'select',
        default: 'auto',
        advanced: true,
        when: (v) => v['assistant.docChats'] !== false,
        options: [
          { value: 'auto', label: 'Whichever uses less of your plan (recommended)' },
          { value: 'resume', label: 'Always continuing the whole conversation' },
          { value: 'fresh', label: 'Always starting over from a short recap' }
        ],
        help: 'Continuing is cheap while your plan still has the conversation ready (about an hour after the last message). After that, a long conversation would be sent again in full, so it starts over from a short recap of the chat and the document as it is now.'
      },
      { key: 'assistant.docChatWarmMinutes', label: 'Continue the whole conversation up to', type: 'number', default: 55, min: 0, max: 600, step: 5, unit: 'minutes after its last message', advanced: true, when: (v) => v['assistant.docChats'] !== false && (v['assistant.docChatStart'] || 'auto') === 'auto' },
      { key: 'assistant.docChatMaxWarmK', label: '…while it’s at most', type: 'number', default: 120, min: 5, max: 1000, step: 5, unit: 'thousand tokens', advanced: true, when: (v) => v['assistant.docChats'] !== false && (v['assistant.docChatStart'] || 'auto') === 'auto' },
      { key: 'assistant.docChatMaxColdK', label: 'After that, still continue a conversation of at most', type: 'number', default: 15, min: 0, max: 1000, step: 1, unit: 'thousand tokens', advanced: true, when: (v) => v['assistant.docChats'] !== false && (v['assistant.docChatStart'] || 'auto') === 'auto', help: 'Smaller ones cost about the same either way, and continuing keeps every detail.' },
      {
        key: 'assistant.scout',
        label: 'Gather what’s relevant with a quick model first',
        type: 'toggle',
        default: false,
        advanced: true,
        // (Not offered any more, 2026-12-14: it lost two blind tests. Shown only where it is already on, to turn it off.)
        when: (v) => v['assistant.scout'] === true,
        help: 'For long documents and context folders. Before each message, a quick model picks the parts and files your request needs, so the main model doesn’t read everything; it still sees a list of every part and can open any of them. Off while it’s being tested. On your own Claude plan, the AI gets the list without the quick model.'
      },
      { key: 'assistant.scoutOver', label: 'Only when the document and its folder are longer than', type: 'number', default: 20000, min: 2000, max: 1000000, step: 1000, unit: 'characters', advanced: true, when: (v) => v['assistant.scout'] === true, help: 'Shorter material is read whole, as usual: that’s quicker and cheaper than gathering. 20,000 characters is about 3,500 words.' },
      { key: 'assistant.scoutPack', label: 'Most text gathered for each message', type: 'number', default: 6000, min: 1000, max: 40000, step: 500, unit: 'characters', advanced: true, when: (v) => v['assistant.scout'] === true, help: 'What doesn’t fit is listed as “maybe relevant” for the main model to open.' },
      {
        key: 'assistant.scoutModel',
        label: 'Model that gathers it',
        type: 'select',
        default: 'claude-haiku-5-5',
        advanced: true,
        when: (v) => v['assistant.scout'] === true,
        options: [
          { value: 'claude-haiku-5-5', label: 'Haiku 5.5 (quickest and cheapest)' },
          { value: 'claude-sonnet-5-5', label: 'Sonnet 5.5 (more careful, costs more)' }
        ]
      },
      { key: 'assistant.showSteps', label: 'List every step the AI takes', type: 'toggle', default: false, advanced: true, help: 'Off: the steps fold into one line you can open. On: each step is listed as it happens.' },
      { key: 'assistant.showUsage', label: 'Show tokens used under the conversation', type: 'toggle', default: true, advanced: true },
      { key: 'assistant.folderBar', group: 'Context folders', label: 'Show the folder bar on files in a context folder', type: 'toggle', default: true, help: 'A line under the toolbar in documents, sheets and presentations: the context folder, how many of its files the AI uses, where it’s kept and who it’s shared with.' },
      { key: 'assistant.assignmentBar', group: 'Assignments', label: 'Show the assignment bar in documents and presentations', type: 'toggle', default: true, help: 'Only on a file linked to an assignment: what it’s for, an estimated grade, the checklist and Make suggestions. Link a file from its menu or the chat.' },
      { key: 'assistant.gradeEstimate', label: 'Show an estimated grade', type: 'toggle', default: true, when: (v) => v['assistant.assignmentBar'] !== false, help: 'Kea compares the rubric with your file when you press Refresh. It’s a draft estimate, not a grade.' },
      { key: 'assistant.gradeAutoFirst', label: 'Estimate once when the bar first appears', type: 'toggle', default: false, advanced: true, when: (v) => v['assistant.assignmentBar'] !== false && v['assistant.gradeEstimate'] !== false, help: 'Off: only when you press Refresh.' },
      { key: 'assistant.gradeFromInstructions', label: 'Without a rubric, offer a rough estimate from the instructions', type: 'toggle', default: true, advanced: true, when: (v) => v['assistant.assignmentBar'] !== false && v['assistant.gradeEstimate'] !== false },
      {
        key: 'assistant.gradeModel',
        label: 'Model for grade estimates',
        type: 'select',
        // (Opus 5.5 by name, 2026-12-14: grading follows the sidebar's model only when the person picks that here.)
        default: 'claude-opus-5-5',
        advanced: true,
        when: (v) => v['assistant.assignmentBar'] !== false && v['assistant.gradeEstimate'] !== false,
        options: [
          { value: 'claude-opus-5-5', label: 'Claude Opus 5.5 (recommended)' },
          { value: '', label: 'The same as the sidebar’s model' },
          { value: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5' },
          { value: 'claude-haiku-5-5', label: 'Claude Haiku 5.5 (quickest)' },
          { value: 'claude-fable-5-2', label: 'Claude Fable 5.2' }
        ]
      },
      {
        key: 'assistant.gradeEffort',
        label: 'How hard the AI thinks about grade estimates',
        type: 'select',
        default: 'low',
        advanced: true,
        when: (v) => v['assistant.assignmentBar'] !== false && v['assistant.gradeEstimate'] !== false,
        options: [
          { value: 'low', label: 'Low (quickest)' },
          { value: 'medium', label: 'Medium' },
          { value: 'high', label: 'High (most careful)' }
        ]
      },
      { key: 'assistant.nameFromAssignment', label: 'Name a file after the assignment it’s for', type: 'toggle', default: true, help: 'A new, empty file, or a saved one that still has a name Kea gave it (“Document 2”, “MLA essay”), is named after the assignment. Files you named keep their name, and an existing file is never overwritten.' },
      { key: 'templates.classFormat', label: 'Start new documents in the class’s format', type: 'toggle', default: true, help: 'When a new document is linked to an assignment, Kea sets the citation style, font, size, spacing and margins its syllabus asks for (only what the syllabus says).' },
      { key: 'templates.fillClass', label: 'Fill in the class and instructor in a template’s heading', type: 'toggle', default: true, help: 'When a document made from the MLA, APA or Chicago template is linked to an assignment, its “Instructor Name” and “Course Name” lines become the real ones.' },
      // (Claude Code and Codex sessions, 2026-12-10: a feature you turn on; only it names the two tools. Code:
      // electron/sessions/, src/components/sessions/, pipeline step "Ask Claude Code".)
      { key: 'sessions.enabled', group: 'Claude Code and Codex sessions', label: 'Claude Code and Codex sessions', type: 'toggle', default: false, advanced: true, help: 'Adds Sessions to the left: every Claude Code and Codex session on this PC, any project, to search, name, describe, link to a folder and continue in Kea; background agents with a queue; and an “Ask Claude Code” pipeline step. It runs your own Claude Code and Codex with your own accounts and settings. Kea never signs in for you or reads your keys. The conversations stay on this PC, except a project you set to travel with its folder: then its conversations are copied into that folder (Sessions → Projects; you’re asked first).' },
      { key: 'sessions.concurrent', label: 'Background sessions at once', type: 'number', default: 2, min: 1, max: 8, step: 1, advanced: true, when: (v) => v['sessions.enabled'] === true, help: 'More wait in the queue. Pipeline “Ask Claude Code” steps count too.' },
      {
        key: 'sessions.defaultMode',
        label: 'Continue Claude Code sessions with',
        type: 'select',
        default: '',
        advanced: true,
        when: (v) => v['sessions.enabled'] === true,
        options: [
          { value: '', label: 'Your Claude Code settings (asks you in Kea)' },
          { value: 'acceptEdits', label: 'Accept file edits without asking' },
          { value: 'plan', label: 'Plan only (no changes)' }
        ],
        help: 'Kea never approves anything by itself. Modes that skip permission checks can only be picked for one session you start yourself, with a warning. A pipeline’s “Ask Claude Code” step never skips or auto-approves them: it asks you, plans only, or refuses.'
      },
      { key: 'sessions.notify', label: 'Windows notifications for permission requests and finished background sessions', type: 'toggle', default: true, advanced: true, when: (v) => v['sessions.enabled'] === true, help: 'Only when Kea isn’t the window in front. Inside Kea they show as cards in the corner either way.' },
      { key: 'sessions.showKeaRuns', label: 'List Kea’s own runs too', type: 'toggle', default: false, advanced: true, when: (v) => v['sessions.enabled'] === true, help: 'The sessions Kea itself starts (its Claude tab, class scans, test runs). Hidden unless you named or linked one.' },
    ]
  },
  {
    id: 'aimodels',
    label: 'AI image tools',
    icon: 'Wand2',
    blurb: 'Download on-device AI models for the photo and video editors — background removal and subject selection. They run on this computer, on your graphics card where possible; nothing is uploaded.',
    fields: [
      {
        key: 'ai.accel',
        label: 'Run AI on',
        type: 'select',
        default: 'auto',
        options: [
          { value: 'auto', label: 'Graphics card when it works (fastest)' },
          { value: 'gpu', label: 'Graphics card always' },
          { value: 'cpu', label: 'Processor (native)' },
          { value: 'window', label: 'Compatibility mode (slowest)' }
        ],
        help: 'The Kea engine runs AI models natively, on your graphics card through DirectML where it can. If the graphics driver ever crashes, Kea switches to the processor automatically.'
      },
      { key: 'ai.segmentModel', label: 'Background-removal model', type: 'text', default: '', advanced: true, help: 'Which downloaded model to use (set from the list below).' }
    ]
  },
  {
    id: 'control',
    label: 'Connect an app',
    icon: 'Plug',
    blurb:
      'Let another app you trust drive Kea’s editors through MCP (the Model Context Protocol) — the same tools the Claude sidebar uses, but from outside Kea. Claude Code, Claude Desktop, an OpenAI agent, or your own app can read the file you have open and change it, each change one Ctrl+Z. It runs only on this computer, it’s off until you turn it on, and every app you connect gets its own key you can revoke.',
    fields: []
  },
  {
    id: 'updates',
    label: 'Updates',
    icon: 'RefreshCw',
    fields: [
      { key: 'updates.autoCheck', label: 'Check for updates automatically', type: 'toggle', default: true, help: 'When Kea starts and every few hours. You can always check yourself from the Kea menu or your account menu.' },
      { key: 'updates.autoDownload', label: 'Download updates automatically', type: 'toggle', default: true, help: 'Every computer stays on the same version, so your files and settings work the same on each.' },
      { key: 'updates.autoInstall', label: 'Install downloaded updates by themselves', type: 'toggle', default: true, help: 'Only while Kea’s window is closed (it’s in the notification area by the clock) and nothing is running; otherwise you choose when to restart.' },
      { key: 'updates.prerelease', label: 'Get early test versions', type: 'toggle', default: false, advanced: true }
    ]
  },
  {
    id: 'privacy',
    label: 'Privacy & data',
    icon: 'Shield',
    blurb: 'Kea talks to your Kea account online (its address is under Kea account → Advanced) while you’re signed in: it checks for account notifications every few minutes, syncs Kea cloud documents about every 15 seconds while you use them, and loads classes, shifts and forms when you open School or Work. Signing in goes through Google or Microsoft; Kea has no password of its own. Otherwise Kea only goes online to check GitHub for updates, to read Wikipedia and Wiktionary when you use the Encyclopedia, to download models you choose, and to set up cloud drives you sign in to.',
    fields: [
      { key: 'privacy.citeLookup', label: 'Allow citation look-ups', type: 'toggle', default: true, help: 'When you click "Look up" in Citations, Kea asks Crossref (DOIs), Open Library (ISBNs) or the web page itself for the details. Nothing is sent otherwise.' },
      { key: 'privacy.shareUsage', label: 'Share approximate AI usage with Kea', type: 'toggle', default: true, help: 'How many AI tokens each part of Kea used (counts, feature names, models and tool names; never your prompts, files or answers) goes to your Kea account, so Kea’s developer can make the expensive parts leaner. You can see the same numbers in the chat’s Usage menu.' },
      { key: 'feedback.includeActivity', label: 'Include what I was doing with feedback', type: 'toggle', default: true, help: 'A bug report or suggestion also says where you were in Kea and the last things you did there (screens, tools; never file contents), so it can be reproduced. You can untick it on each report.' },
      { key: 'privacy.log', label: 'Keep a troubleshooting log', type: 'toggle', default: true, advanced: true, help: 'A small local file (kea.log) with errors and file names. Never sent anywhere.' }
    ]
  },
  { id: 'shortcuts', label: 'Keyboard shortcuts', icon: 'Keyboard', fields: [] },
  // (Connections: the page is components/connections/Connections.tsx, the list src/lib/connections.ts.)
  { id: 'connections', label: 'Connections', icon: 'Plug', blurb: 'Everything Kea connects to, in one place: your Kea account, Google, AI, cloud drives, class sites, your phone and the apps your pipelines use.', fields: [] },
  // (Kea Plus: the page is components/settings/PlusPanel.tsx; it has no settings of its own.)
  { id: 'plus', label: 'Kea Plus', icon: 'Heart', fields: [] },
  { id: 'feedback', label: 'Feedback', icon: 'MessageSquarePlus', fields: [] },
  { id: 'about', label: 'About & licenses', icon: 'Info', fields: [] }
];

export const DEFAULTS: Record<string, any> = Object.fromEntries(SECTIONS.flatMap((s) => s.fields.map((f) => [f.key, f.default])));

interface SettingsStore {
  values: Record<string, any>;
  loaded: boolean;
  open: boolean;
  section: string;
  set(patch: Record<string, any>): void;
  ui(patch: Partial<Pick<SettingsStore, 'open' | 'section'>>): void;
}

export const useSettings = create<SettingsStore>((set, get) => ({
  values: { ...DEFAULTS },
  loaded: false,
  open: false,
  section: 'start',
  set(patch) {
    set({ values: { ...get().values, ...patch } });
    // Store only differences from defaults, so changing a default later reaches everyone.
    const stored: Record<string, any> = {};
    for (const [k, v] of Object.entries(patch)) stored[k] = v === DEFAULTS[k] ? null : v;
    api.settings.set(stored);
  },
  ui(patch) {
    set(patch);
  }
}));

/** Read one setting outside React. */
/** Whether the theme is a dark one. */
export const themeDark = (v: Record<string, any> = useSettings.getState().values) => themeOf(v['appearance.theme']).dark;
/** Whether PDF and textbook pages show dark: as the theme, unless always white or always dark is picked. */
export function pagesDark(v: Record<string, any> = useSettings.getState().values) {
  const p = v['pdf.darkPages'];
  return p === 'dark' ? true : p === 'light' ? false : themeDark(v);
}
export const usePagesDark = () => useSettings((s) => pagesDark(s.values));
export const useThemeDark = () => useSettings((s) => themeDark(s.values));
// (A reader's page colour is its own view setting, PdfEditor and ReadingPane: it never changes the theme or
// pdf.darkPages.)

export function setting<T = any>(key: string): T {
  const v = useSettings.getState().values[key];
  return (v === undefined ? DEFAULTS[key] : v) as T;
}
/** Read one setting in a component (re-renders when it changes). */
export function useSetting<T = any>(key: string): T {
  return useSettings((s) => (s.values[key] === undefined ? DEFAULTS[key] : s.values[key])) as T;
}

export function openSettings(section = 'start') {
  useSettings.getState().ui({ open: true, section });
}

export async function loadSettings() {
  const stored = await api.settings.get();
  useSettings.setState({ values: { ...DEFAULTS, ...stored }, loaded: true });
  applyAppearance();
  api.settings.onChange((all) => {
    useSettings.setState({ values: { ...DEFAULTS, ...all } });
  });
  useSettings.subscribe((s, prev) => {
    if (s.values !== prev.values) applyAppearance();
  });
}

const ACCENTS: Record<string, [string, string, string]> = {
  // accent, stronger, text on accent
  blue: ['#a8c7fa', '#7cacf8', '#062e6f'],
  purple: ['#d0bcff', '#b69df8', '#381e72'],
  teal: ['#80d5cf', '#4fbdb6', '#003734'],
  green: ['#9fd8a8', '#7cc58a', '#0a3816'],
  orange: ['#ffb68a', '#fb9a63', '#4a1f00'],
  pink: ['#ffb0c8', '#f48fb1', '#5e1133']
};

function hexToRgb(h: string) {
  const m = /^#?([0-9a-f]{6})$/i.exec(h.trim());
  if (!m) return [168, 199, 250];
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

// The backdrop (Appearance → Background), since Kea 0.98: Kea's own snowy mountains (the default), a solid colour, your
// own picture, or none. It's drawn behind the whole window (body::before) under a scrim in the theme's background
// colour (body::after; "how much it shows" is how see-through the scrim is). Screens leave their dead space see-through
// (--canvas), side panels and bars are frosted (--pane, with a blur), cards nearly solid (--card), menus and dialogs
// frosted (--flyout). Pages, sheets, inputs and reading panes keep their solid surfaces: long text never sits on the
// picture. Without a backdrop all of these are the theme's ordinary solid colours. (styles/global.css, "Backdrop".)
export type Backdrop = 'photos' | 'mountains' | 'color' | 'picture' | 'none';
/** The backdrop chosen: someone who picked a picture before 0.98 (no backdrop setting yet) keeps it. */
export function backdropOf(v: Record<string, any> = useSettings.getState().values): Backdrop {
  const b = v['appearance.backdrop'];
  if (b === 'photos' || b === 'mountains' || b === 'color' || b === 'picture' || b === 'none') return b;
  return v['appearance.background'] ? 'picture' : 'photos';
}
/**
 * Kea's photos (scripts/make-photo-backdrops.cjs; credits in public/backdrops/credits.json): five muted ones for dark
 * themes and, since 0.101, five bright daytime ones for light themes. "Keep one photo" picks by number in the set of
 * the theme in use.
 */
export const PHOTO_SETS = {
  dark: [
    { src: '/backdrops/photo-1.jpg', label: 'Lake Clearwater, New Zealand' },
    { src: '/backdrops/photo-2.jpg', label: 'Fog over Loch Tay, Scotland' },
    { src: '/backdrops/photo-3.jpg', label: 'Valley in fog, France' },
    { src: '/backdrops/photo-4.jpg', label: 'Driftwood at dusk, New Zealand' },
    { src: '/backdrops/photo-5.jpg', label: 'Breiðamerkurjökull glacier, Iceland' }
  ],
  light: [
    { src: '/backdrops/light-1.jpg', label: 'Winter in the Tatra Mountains, Poland' },
    { src: '/backdrops/light-2.jpg', label: 'Lac de Veret, France' },
    { src: '/backdrops/light-3.jpg', label: 'Second Beach, Washington' },
    { src: '/backdrops/light-4.jpg', label: 'Scheideggseeli, Switzerland' },
    { src: '/backdrops/light-5.jpg', label: 'Mont Blanc from Lac de Joux Plane, France' }
  ]
};
/** The photos for a dark or a light theme. */
export const photosFor = (dark: boolean) => PHOTO_SETS[dark ? 'dark' : 'light'].map((p) => p.src);
/** The dark themes' photos (kept for older callers). */
export const PHOTOS = photosFor(true);
let bgPath = '';
let bgUrl = '';
const rgba = (hex: string, a: number) => {
  const [r, g, b] = hexToRgb(hex);
  return `rgba(${r}, ${g}, ${b}, ${a})`;
};
async function applyBackground(v: Record<string, any>, theme: { dark: boolean; c: Record<string, string> }, num: (k: string, d: number) => number) {
  const html = document.documentElement;
  const root = html.style;
  const kind = backdropOf(v);
  // (High contrast: solid panels, always. Windows' "Transparency effects" turned off: solid too, but only when
  // Advanced → Follow Windows' transparency setting is on; Kea's own See-through panels decides otherwise.)
  const solidOnly = !!(window.matchMedia?.('(forced-colors: active)').matches || (v['appearance.followWindowsTransparency'] === true && window.matchMedia?.('(prefers-reduced-transparency: reduce)').matches));
  const off = () => {
    html.classList.remove('has-bg', 'bg-acrylic');
    root.removeProperty('--app-bg-color');
    useBackdrop.setState({ images: [] });
  };
  if (kind === 'none') return off();
  let image = '';
  let images: string[] = [];
  if (kind === 'photos') {
    const set = photosFor(theme.dark);
    const one = Number(v['appearance.photo']);
    images = one >= 1 && one <= set.length ? [set[one - 1]] : set;
  } else if (kind === 'mountains') image = `/backdrops/snowy-ridge-${theme.dark || v['appearance.backdropLight'] === false ? 'dark' : 'light'}.jpg`;
  else if (kind === 'picture') {
    const file = String(v['appearance.background'] || '');
    if (!file) return off();
    if (file !== bgPath) {
      bgPath = file;
      try {
        const e = await api.readFile(file);
        const ext = (file.match(/\.(\w+)$/)?.[1] || 'png').toLowerCase();
        if (bgUrl) URL.revokeObjectURL(bgUrl);
        bgUrl = URL.createObjectURL(new Blob([e.data as BlobPart], { type: `image/${ext === 'jpg' ? 'jpeg' : ext === 'svg' ? 'svg+xml' : ext}` }));
      } catch {
        bgUrl = '';
      }
    }
    if (!bgUrl || bgPath !== file) return off();
    image = bgUrl;
  }
  if (image) images = [image];
  const c = theme.c;
  // How much shows: the scrim over the picture is the theme's background at (1 - strength). A solid colour is itself.
  const strength = Math.max(0.05, Math.min(1, num('appearance.backgroundStrength', 0.38)));
  useBackdrop.setState({
    images,
    every: Math.max(1, Math.min(120, num('appearance.photoEvery', 5))) * 60_000,
    fade: Math.max(0, Math.min(60, num('appearance.photoFade', 20))) * 1000,
    shuffle: v['appearance.photoOrder'] === 'shuffle',
    blur: Math.max(0, Math.min(40, num('appearance.backgroundBlur', 0)))
  });
  root.setProperty('--app-bg-color', kind === 'color' ? String(v['appearance.backdropColor'] || '#1b2330') : c.bg);
  // (Light themes' bright daytime photos need less of a white veil to show at all; the glass below is a little more
  // solid there instead, so text keeps its contrast.)
  root.setProperty('--scrim', kind === 'color' ? 'transparent' : rgba(c.bg, (1 - strength) * (theme.dark ? 1 : 0.72)));
  const acrylic = !solidOnly && v['appearance.acrylic'] !== false;
  // Glass (Kea 0.100): clearly see-through, with a strong blur behind it, so panels belong to the scene.
  root.setProperty('--pane', acrylic ? rgba(c.surface, theme.dark ? 0.4 : 0.58) : c.surface);
  root.setProperty('--card', acrylic ? rgba(c.surface, theme.dark ? 0.42 : 0.62) : c.surface);
  root.setProperty('--flyout', acrylic ? rgba(c['surface-2'], 0.86) : c['surface-2']);
  html.classList.add('has-bg');
  html.classList.toggle('bg-acrylic', acrylic);
}

function applyAppearance() {
  const v = useSettings.getState().values;
  const root = document.documentElement.style;
  const theme = themeOf(v['appearance.theme']);
  for (const [k, val] of Object.entries(theme.c)) root.setProperty(`--${k}`, val);
  root.setProperty('color-scheme', theme.dark ? 'dark' : 'light');
  document.documentElement.dataset.theme = theme.dark ? 'dark' : 'light';
  document.documentElement.dataset.palette = v['appearance.theme'] || 'dark';
  api.setTitleOverlay?.(theme.c.bg, theme.c['text-2']);
  let [accent, strong, on] = ACCENTS[v['appearance.accent']] || ACCENTS.blue;
  if (v['appearance.accent'] === 'custom') {
    accent = v['appearance.accentCustom'] || accent;
  } else if (!theme.dark) accent = LIGHT_ACCENTS[v['appearance.accent']] || LIGHT_ACCENTS.blue;
  if (v['appearance.accent'] === 'custom' || !theme.dark) {
    const [r, g, b] = hexToRgb(accent);
    const k = theme.dark ? 0.85 : 0.82;
    strong = `rgb(${Math.round(r * k)}, ${Math.round(g * k)}, ${Math.round(b * k)})`;
    on = 0.299 * r + 0.587 * g + 0.114 * b > 150 ? '#111' : '#fff';
  }
  const [r, g, b] = hexToRgb(accent.startsWith('#') ? accent : '#a8c7fa');
  root.setProperty('--accent', accent);
  root.setProperty('--accent-strong', strong);
  root.setProperty('--on-accent', on);
  root.setProperty('--accent-soft', `rgba(${r}, ${g}, ${b}, 0.14)`);
  // The logo's colour (a gradient from light to deep): Settings → Look & feel → Logo colour.
  const shade = (hex: string, k: number) => {
    const [lr, lg, lb] = hexToRgb(hex);
    const ch = (x: number) => Math.max(0, Math.min(255, Math.round(k > 1 ? x + (255 - x) * (k - 1) : x * k)));
    return `rgb(${ch(lr)}, ${ch(lg)}, ${ch(lb)})`;
  };
  const LOGO: Record<string, [string, string]> = { silver: ['#f6f7f8', '#8b9199'], white: ['#ffffff', '#d4d7db'], green: ['#a9c487', '#5f7d45'], orange: ['#f6b26b', '#c2652b'], gold: ['#f3dc9a', '#b08a3e'] };
  const lc = v['appearance.logoColor'] || 'silver';
  const logoBase = lc === 'accent' ? (accent.startsWith('#') ? accent : '#a8c7fa') : lc === 'custom' ? v['appearance.logoCustom'] || '#8fae6b' : '';
  let [l1, l2] = LOGO[lc] || LOGO.silver;
  if (logoBase) [l1, l2] = [shade(logoBase, 1.25), shade(logoBase, 0.72)];
  if (!theme.dark && (lc === 'silver' || lc === 'white')) [l1, l2] = ['#5b6470', '#2a3038'];
  root.setProperty('--logo-1', l1);
  root.setProperty('--logo-2', l2);

  // Panel contrast: the theme's own panels, moved away from the background (lighter on dark themes, darker on light).
  const c = Number(v['appearance.surfaceContrast']) || 0;
  if (c) {
    ['surface', 'surface-2', 'surface-3', 'surface-4'].forEach((name, i) => {
      const [r, g, b] = hexToRgb(theme.c[name]);
      const d = c * (3 + i) * (theme.dark ? 1 : -1);
      const ch = (x: number) => Math.max(0, Math.min(255, x + d)).toString(16).padStart(2, '0');
      root.setProperty(`--${name}`, `#${ch(r)}${ch(g)}${ch(b)}`);
    });
  }

  // (Square by default since Kea 0.100; switches, dots and pictures stay round whatever this says.)
  const rad = Number(v['appearance.radius'] ?? 0);
  // (Small corners since Kea 0.96: 2, 4, 6 and 8 px at the normal setting.)
  root.setProperty('--radius-sm', `${2 * rad}px`);
  root.setProperty('--radius', `${4 * rad}px`);
  root.setProperty('--radius-lg', `${6 * rad}px`);
  root.setProperty('--radius-xl', `${8 * rad}px`);
  root.setProperty('--r-scale', String(rad));

  const fonts: Record<string, string> = {
    inter: "'Inter', 'Segoe UI', system-ui, -apple-system, sans-serif",
    segoe: "'Segoe UI Variable Text', 'Segoe UI', 'Inter', system-ui, -apple-system, sans-serif",
    system: 'system-ui, -apple-system, sans-serif'
  };
  root.setProperty('--font', fonts[v['appearance.uiFont']] || fonts.segoe);
  document.documentElement.classList.toggle('reduce-motion', !!v['appearance.reduceMotion']);
  // Sizes of individual parts (Appearance → advanced).
  const num = (k: string, d: number) => (Number.isFinite(Number(v[k])) && v[k] !== '' && v[k] != null ? Number(v[k]) : d);
  root.setProperty('--tb-zoom', String(num('appearance.toolbarSize', 1)));
  root.setProperty('--tab-zoom', String(num('appearance.tabSize', 1)));
  root.setProperty('--menu-font', `${num('appearance.menuFont', 13)}px`);
  applyBackground(v, theme, num);
  root.setProperty('--ai-w', `${Math.min(640, Math.max(300, num('ai.sidebarWidth', 380)))}px`);
  root.setProperty('--ai-font', `${num('appearance.aiFont', 13)}px`);
  api.setZoom(Number(v['appearance.scale']) || 1);
}
