// Kea's tools now go through one gate (electron/core/tools/gate.cjs), which decides by what a tool does: changes
// inside the chat's folder never ask, and anything that sends, posts, deletes or pays asks in the chat. The four
// settings of the older, separate asks have nothing left to switch, so they leave the profile: working in the chat's
// folder (always on now), asking before each command, asking before a connection changes something, and the list of
// commands allowed "always" per folder. The copy taken before this move stays in the profile's backups folder.
'use strict';

const GONE = new Set(['assistant.shellTools', 'assistant.askBeforeCommands', 'assistant.connectorsAskFirst', 'assistant.shellAllow']);
const SETTINGS = ['settings.json', 'settings.json.bak'];

module.exports = {
  id: 2,
  name: 'one-gate',
  about: 'Removes the settings of the separate command and connection asks, which the one tool gate replaces.',
  touches: () => [...SETTINGS],
  run(ctx) {
    const removed = [];
    for (const file of SETTINGS) {
      const values = ctx.readJson(file, null);
      if (!values || typeof values !== 'object' || Array.isArray(values)) continue;
      const keys = Object.keys(values).filter((k) => GONE.has(k));
      if (!keys.length) continue;
      for (const k of keys) delete values[k];
      ctx.writeJson(file, values);
      if (file === SETTINGS[0]) removed.push(...keys);
    }
    return { settings: removed.sort() };
  }
};
