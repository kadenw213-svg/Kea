import type { Section } from '../types';
import { HOLD_KEYS } from '../../voice/text';

export const voice: Section = {
  id: 'voice',
  label: 'Voice',
  icon: 'Mic',
  blurb:
    'Talk to Kea. Turn voice on with the microphone button at the top of any Kea window (or Ctrl+Alt+V) and say what you want done, also while Kea is working; or hold the talk key (Ctrl+Space unless you change it under Advanced), talk, and let go. What you say goes to the chat, and Kea answers out loud. Speech is turned into text on this PC; nothing is uploaded.',
  fields: [
    { key: 'voice.to', label: 'When voice is on', type: 'select', default: 'talk', options: [{ value: 'talk', label: 'Kea does what I say' }, { value: 'type', label: 'Kea types what I say where the cursor is' }], help: 'Holding the talk key always talks to Kea.' },
    { key: 'voice.model', label: 'Speech model', type: 'select', default: 'base', options: [{ value: 'tiny', label: 'Fastest (English)' }, { value: 'base', label: 'Balanced (English)' }, { value: 'small', label: 'Most accurate (English)' }, { value: 'base-multi', label: 'Balanced (many languages)' }, { value: 'small-multi', label: 'Most accurate (many languages)' }] },
    { key: 'voice.language', label: 'Language you speak', type: 'select', default: 'auto', options: [{ value: 'auto', label: 'Detect automatically' }, { value: 'english', label: 'English' }, { value: 'spanish', label: 'Spanish' }, { value: 'french', label: 'French' }, { value: 'german', label: 'German' }, { value: 'italian', label: 'Italian' }, { value: 'portuguese', label: 'Portuguese' }, { value: 'dutch', label: 'Dutch' }, { value: 'polish', label: 'Polish' }, { value: 'russian', label: 'Russian' }, { value: 'ukrainian', label: 'Ukrainian' }, { value: 'turkish', label: 'Turkish' }, { value: 'arabic', label: 'Arabic' }, { value: 'hindi', label: 'Hindi' }, { value: 'chinese', label: 'Chinese' }, { value: 'japanese', label: 'Japanese' }, { value: 'korean', label: 'Korean' }, { value: 'vietnamese', label: 'Vietnamese' }, { value: 'indonesian', label: 'Indonesian' }, { value: 'tagalog', label: 'Tagalog' }], when: (v) => String(v['voice.model'] || '').endsWith('-multi') },
    { key: 'voice.hotkey', label: 'Key to hold and talk', type: 'select', default: 'Ctrl+Space', options: HOLD_KEYS, advanced: true, group: 'Talking to Kea', help: 'Works in every window Kea has open.' },
    { key: 'voice.speak', label: 'Kea answers out loud', type: 'toggle', default: true, advanced: true, help: 'Off: the answer is only in the chat.' },
    { key: 'voice.speakRate', label: 'How fast Kea talks', type: 'range', default: 1, min: -5, max: 8, step: 1, advanced: true, when: (v) => v['voice.speak'] !== false },
    { key: 'voice.wake', label: 'Only when I say “Kea” first', type: 'toggle', default: false, advanced: true, help: 'With voice on, Kea acts only on what starts with its name (“Kea, open my calendar”). For a room where other people talk. Holding the key never needs it.' },
    { key: 'voice.idleStop', label: 'Turn voice off after silence of', type: 'number', default: 0, min: 0, max: 3600, unit: 'seconds', advanced: true, help: '0 keeps listening until you turn it off.' },
    { key: 'voice.commands', label: 'Say "new line" or "new paragraph" to start one', type: 'toggle', default: true, advanced: true, group: 'Typing what you say' },
    { key: 'voice.filterFillers', label: 'Leave out "um" and "uh"', type: 'toggle', default: true, advanced: true, group: 'Hearing you' },
    { key: 'voice.pause', label: 'Pause that ends a phrase', type: 'number', default: 700, min: 200, max: 3000, step: 50, unit: 'ms', advanced: true, help: 'What you said is taken after you pause this long. Longer pauses give the model more context (often more accurate) but Kea hears you later.' },
    { key: 'voice.maxPhrase', label: 'Longest phrase before it is taken anyway', type: 'number', default: 20, min: 5, max: 30, unit: 'seconds', advanced: true },
    { key: 'voice.sensitivity', label: 'Microphone sensitivity', type: 'range', default: 5, min: 1, max: 10, step: 1, advanced: true, help: 'Raise it if quiet speech is missed; lower it if background noise is taken for speech.' },
    { key: 'voice.noiseSuppression', label: 'Reduce background noise', type: 'toggle', default: true, advanced: true }
  ]
};
