// Voice's two keys, read from the keyboard events of every Kea window (docs/contracts/stage19.md): the key that is
// held to talk (Settings → Voice → Advanced), and Ctrl+Alt+V, which turns voice on or off. No Electron in here: the
// events are Electron's `before-input-event` inputs ({ type, code, isAutoRepeat, control, shift, alt, meta }).
'use strict';

/** The keys that can be held to talk. `lone`: a key held by itself (pressing another key with it is a shortcut, not talking). */
const KEYS = {
  'Ctrl+Space': { code: 'Space', control: true, label: 'Ctrl+Space' },
  'Ctrl+Shift+Space': { code: 'Space', control: true, shift: true, label: 'Ctrl+Shift+Space' },
  'Ctrl+`': { code: 'Backquote', control: true, label: 'Ctrl+`' },
  RightCtrl: { code: 'ControlRight', control: true, lone: true, label: 'the right Ctrl key' },
  RightAlt: { code: 'AltRight', alt: true, lone: true, label: 'the right Alt key' },
  F8: { code: 'F8', label: 'F8' },
  F9: { code: 'F9', label: 'F9' },
  Pause: { code: 'Pause', label: 'Pause' }
};
const DEFAULT_KEY = 'Ctrl+Space';
const keyOf = (name) => (name === 'off' ? null : KEYS[name] || KEYS[DEFAULT_KEY]);
/** How the key is named in a sentence ("hold Ctrl+Space"); '' when holding to talk is off. */
const labelOf = (name) => keyOf(name)?.label || '';

const MODIFIER = /^(Control|Shift|Alt|Meta)(Left|Right)$/;
const modsFit = (k, i) => !!i.control === !!k.control && !!i.shift === !!k.shift && !!i.alt === !!k.alt && !i.meta;

/**
 * The keys' state over every window (there is one keyboard). `input(i)` → true when the page must not get the key.
 * `on`: { down(), up(), cancel(), toggle() }. `key()`: the setting's value, read at each press.
 *
 * The held key itself is never taken from the page: Chromium drops the key-up that follows a key-down taken here
 * (it holds back everything until the next key-down), and the key-up is what sends. A site sees Ctrl+Space go down,
 * which types nothing; Kea's own window keeps it from its editors itself (src/core/voice/index.ts).
 */
function createKeys({ key, on }) {
  let held = null; // the key being held to talk
  let eat = ''; // a key still down after talking ended (its modifier was let go first): its repeats are not typed
  const end = (how) => {
    held = null;
    on[how]();
  };
  return {
    held: () => !!held,
    input(i) {
      if (!i || (i.type !== 'keyDown' && i.type !== 'keyUp')) return false;
      const down = i.type === 'keyDown';
      if (down && i.control && i.alt && !i.shift && !i.meta && i.code === 'KeyV') {
        if (!i.isAutoRepeat) on.toggle();
        return true;
      }
      if (eat) {
        if (i.code !== eat) eat = '';
        else {
          if (!down) eat = '';
          return true;
        }
      }
      if (held) {
        const k = held;
        if (down) {
          // (Right Ctrl and then C is a shortcut: nothing was said to Kea.)
          if (k.lone && i.code !== k.code && !MODIFIER.test(i.code)) end('cancel');
          return false;
        }
        if (i.code === k.code) return end('up'), false;
        // (The modifier let go first: talking ends there, and the key still down types nothing.)
        if (!k.lone && ((k.control && /^Control/.test(i.code)) || (k.shift && /^Shift/.test(i.code)))) {
          eat = k.code;
          end('up');
        }
        return false;
      }
      if (!down || i.isAutoRepeat) return false;
      const k = keyOf(key());
      if (!k || i.code !== k.code || !modsFit(k, i)) return false;
      held = k;
      on.down();
      return false;
    },
    /** The window lost the keyboard while the key was down: its key-up will never come. */
    blur() {
      eat = '';
      if (held) end('up');
    }
  };
}

module.exports = { KEYS, DEFAULT_KEY, keyOf, labelOf, createKeys };
