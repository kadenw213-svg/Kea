// Voice's keys and the button in Kea's other windows (electron/core/voice/hotkey.cjs, chip.cjs; Stage 19): the key
// held to talk, Ctrl+Alt+V, and what the button says and looks like. No Electron: the key events are stand-ins for
// Electron's before-input-event inputs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { bundleWith, src } from '../stubBundle.mjs';

const require = createRequire(import.meta.url);
const { createKeys, KEYS, DEFAULT_KEY, keyOf, labelOf } = require('../../electron/core/voice/hotkey.cjs');
const chip = require('../../electron/core/voice/chip.cjs');
const themes = require('../../electron/themes.json');

const down = (code, mods = {}) => ({ type: 'keyDown', code, ...mods });
const up = (code, mods = {}) => ({ type: 'keyUp', code, ...mods });
const ctrl = { control: true };
function keys(name = DEFAULT_KEY) {
  const did = [];
  const k = createKeys({ key: () => name, on: { down: () => did.push('down'), up: () => did.push('up'), cancel: () => did.push('cancel'), toggle: () => did.push('toggle') } });
  return { k, did };
}

test('holding Ctrl+Space talks; letting go sends; the key is left to the page, or its key-up would never come', () => {
  const { k, did } = keys();
  assert.equal(k.input(down('ControlLeft', ctrl)), false, 'Ctrl by itself is the page’s');
  assert.equal(k.input(down('Space', ctrl)), false);
  assert.deepEqual(did, ['down']);
  assert.equal(k.held(), true);
  // (The keyboard repeats a held key: still one press.)
  assert.equal(k.input(down('Space', { ...ctrl, isAutoRepeat: true })), false);
  assert.deepEqual(did, ['down']);
  // (Another key while it is held is not taken either: Chromium would then drop the key-up that sends.)
  assert.equal(k.input(down('KeyA', ctrl)), false);
  assert.equal(k.input(up('Space', ctrl)), false);
  assert.deepEqual(did, ['down', 'up']);
  assert.equal(k.held(), false);
  // (Space by itself, and Ctrl+Shift+Space, are not the key.)
  assert.equal(k.input(down('Space')), false);
  assert.equal(k.input(down('Space', { control: true, shift: true })), false);
  assert.equal(k.input(down('Space', { control: true, alt: true })), false);
  assert.deepEqual(did, ['down', 'up']);
});

test('Ctrl let go first ends it too, and the Space still down types nothing', () => {
  const { k, did } = keys();
  k.input(down('Space', ctrl));
  assert.equal(k.input(up('ControlLeft')), false);
  assert.deepEqual(did, ['down', 'up']);
  assert.equal(k.input(down('Space', { isAutoRepeat: true })), true, 'the repeats of the Space still down');
  assert.equal(k.input(up('Space')), true);
  assert.equal(k.input(down('Space')), false, 'the next Space is an ordinary one');
  assert.deepEqual(did, ['down', 'up']);
});

test('a window that loses the keyboard while the key is down ends it (its key-up never comes)', () => {
  const { k, did } = keys();
  k.input(down('Space', ctrl));
  k.blur();
  assert.deepEqual(did, ['down', 'up']);
  k.blur();
  assert.deepEqual(did, ['down', 'up']);
});

test('a key held by itself: right Ctrl talks, but right Ctrl and then C is a shortcut and nothing is sent', () => {
  const { k, did } = keys('RightCtrl');
  assert.equal(k.input(down('ControlRight', ctrl)), false, 'a modifier is never taken from the page');
  assert.deepEqual(did, ['down']);
  assert.equal(k.input(up('ControlRight')), false);
  assert.deepEqual(did, ['down', 'up']);
  k.input(down('ControlRight', ctrl));
  assert.equal(k.input(down('KeyC', ctrl)), false, 'the shortcut still works');
  assert.deepEqual(did, ['down', 'up', 'down', 'cancel']);
  k.input(up('KeyC', ctrl));
  k.input(up('ControlRight'));
  assert.deepEqual(did, ['down', 'up', 'down', 'cancel']);
  // (The left Ctrl is not the key. AltGr, which Windows sends as Ctrl+right Alt, is not the right Alt key.)
  assert.equal(k.input(down('ControlLeft', ctrl)), false);
  const alt = keys('RightAlt');
  alt.k.input(down('AltRight', { control: true, alt: true }));
  assert.deepEqual(alt.did, []);
  alt.k.input(down('AltRight', { alt: true }));
  assert.deepEqual(alt.did, ['down']);
});

test('a function key, and no key at all', () => {
  const f = keys('F8');
  assert.equal(f.k.input(down('F8')), false);
  assert.equal(f.k.input(up('F8')), false);
  assert.deepEqual(f.did, ['down', 'up']);
  const off = keys('off');
  assert.equal(off.k.input(down('Space', ctrl)), false);
  assert.deepEqual(off.did, []);
  assert.equal(keyOf('off'), null);
  assert.equal(labelOf('off'), '');
  assert.equal(keyOf('something else'), KEYS[DEFAULT_KEY], 'a value it doesn’t know is the default key');
});

test('Ctrl+Alt+V turns voice on or off, once a press, in any window', () => {
  const { k, did } = keys();
  assert.equal(k.input(down('KeyV', { control: true, alt: true })), true);
  assert.equal(k.input(down('KeyV', { control: true, alt: true, isAutoRepeat: true })), true);
  assert.deepEqual(did, ['toggle']);
  assert.equal(k.input(down('KeyV', ctrl)), false, 'Ctrl+V is paste');
  assert.equal(k.input(down('KeyV', { control: true, alt: true, shift: true })), false);
});

test('Settings offers exactly the keys the main process knows', async () => {
  const T = await bundleWith("export * from './text';", {}, src('src/core/voice'));
  assert.deepEqual(T.HOLD_KEYS.map((k) => k.value).sort(), [...Object.keys(KEYS), 'off'].sort());
  assert.equal(T.HOLD_KEYS[0].value, DEFAULT_KEY);
  assert.equal(T.holdKeyLabel(undefined), 'Ctrl+Space');
  assert.equal(T.holdKeyLabel('RightCtrl'), 'the right Ctrl key');
  assert.equal(T.holdKeyLabel('off'), '');
  for (const k of T.HOLD_KEYS) if (k.value !== 'off') assert.equal(T.holdKeyLabel(k.value), labelOf(k.value), k.value);
  // (Kea's own window keeps the key from its editors by the same codes; a key held by itself needs no keeping.)
  for (const k of T.HOLD_KEYS) if (k.value !== 'off') assert.deepEqual([k.code, !!k.ctrl, !!k.shift], KEYS[k.value].lone ? [undefined, false, false] : [KEYS[k.value].code, !!KEYS[k.value].control, !!KEYS[k.value].shift], k.value);
  const ev = (code, o = {}) => ({ code, ctrlKey: false, shiftKey: false, altKey: false, type: 'keydown', ...o });
  assert.equal(T.isHoldKey('Ctrl+Space', ev('Space', { ctrlKey: true })), true);
  assert.equal(T.isHoldKey(undefined, ev('Space', { ctrlKey: true })), true);
  assert.equal(T.isHoldKey('Ctrl+Space', ev('Space')), false, 'a plain Space is typed');
  assert.equal(T.isHoldKey('Ctrl+Space', ev('Space', { ctrlKey: true, shiftKey: true })), false);
  assert.equal(T.isHoldKey('Ctrl+Space', ev('Space', { type: 'keyup' })), true, 'coming up after Ctrl was let go');
  assert.equal(T.isHoldKey('RightCtrl', ev('ControlRight', { ctrlKey: true })), false);
  assert.equal(T.isHoldKey('off', ev('Space', { ctrlKey: true })), false);
});

test('the button in Kea’s other windows: what it says and how it looks, by state', () => {
  const off = { on: false, status: 'off', mode: 'talk', holding: false };
  assert.equal(chip.look(off), 'off');
  assert.match(chip.titleOf(off, 'Ctrl+Space'), /^Voice is off\. Click to talk to Kea, or hold Ctrl\+Space and talk\.$/);
  assert.equal(chip.titleOf(off, ''), 'Voice is off. Click to talk to Kea.');
  const on = { ...off, on: true, status: 'listening' };
  assert.equal(chip.look(on), 'on');
  assert.match(chip.titleOf(on, 'Ctrl+Space'), /^Voice is on: say what Kea should do/);
  assert.match(chip.titleOf({ ...on, mode: 'type' }, ''), /Kea types what you say/);
  assert.equal(chip.look({ ...on, status: 'hearing' }), 'hearing');
  assert.equal(chip.look({ ...off, holding: true, status: 'listening' }), 'hearing');
  assert.match(chip.titleOf({ ...off, holding: true }, ''), /Let go to send/);
  assert.equal(chip.look({ ...on, status: 'speaking' }), 'speaking');
  assert.equal(chip.look({ ...off, status: 'setup' }), 'loading');
  assert.match(chip.titleOf({ ...off, status: 'setup' }, ''), /one-time download/);
  assert.equal(chip.look({ ...off, status: 'error' }), 'error');
  assert.equal(chip.look(undefined), 'off');
});

test('the button’s page: both themes, no script, nothing from outside, and it sits near the bottom-left corner', () => {
  for (const id of ['paper', 'night']) {
    const html = chip.html(themes[id].c);
    assert.ok(!/undefined/.test(html), `${id}: every colour it uses is in the theme`);
    assert.ok(!/<script/i.test(html), 'the page runs no script of its own');
    assert.match(html, /default-src 'none'/);
    assert.ok(!/https?:\/\//.test(html), 'nothing is loaded from anywhere');
    assert.match(html, /<button id="v"[^>]*aria-label="Voice"/);
    assert.ok(html.includes(themes[id].c.accent));
  }
  assert.deepEqual(chip.boundsIn(1280, 900), { x: 8, y: 900 - 48 - 40, width: 48, height: 48 });
  assert.ok(900 - (chip.boundsIn(1280, 900).y + 48) >= 40, 'clear of Kea’s own line along the bottom of a browser window');
  assert.equal(chip.boundsIn(300, 20).y, 0, 'never above the window');
});
