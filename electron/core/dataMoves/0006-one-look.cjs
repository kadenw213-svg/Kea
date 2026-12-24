// Kea has one look now (docs/contracts/stage5.md): warm plain surfaces, one green accent, light or dark, following
// Windows unless one is picked; and the chat is the home, so Home's board and its settings are gone. This move:
//   - keeps the person's choice of light or dark: a light theme (Light, Sepia) becomes Light, a dark one (Dark,
//     Black, Dim) that they picked becomes Dark; a profile that never picked follows Windows;
//   - removes the settings with nothing left to switch: the accent and logo colours, the backdrop and its photos, the
//     glass, panel contrast and corner roundness; Home's layout, greeting, Up next and Continue; the first-run screen;
//     the older notes switches (the vault keeps the notes: docs/contracts/stage6.md).
// The copy taken before this move stays in the profile's backups folder.
'use strict';

const GONE = new Set([
  'appearance.accent', 'appearance.accentCustom', 'appearance.logoColor', 'appearance.logoCustom', 'appearance.backdrop', 'appearance.photo', 'appearance.photoEvery',
  'appearance.photoFade', 'appearance.photoOrder', 'appearance.backdropColor', 'appearance.background', 'appearance.backgroundStrength', 'appearance.backgroundBlur',
  'appearance.acrylic', 'appearance.followWindowsTransparency', 'appearance.backdropLight', 'appearance.surfaceContrast', 'appearance.radius', 'appearance.tabSize',
  'home.layout', 'home.feedsPlaced', 'home.askBar', 'home.continueRows', 'home.continueThumbs', 'home.examDays', 'home.greeting', 'home.showNextClass', 'home.showStart',
  'home.showToday', 'home.showTools', 'home.showWork', 'home.signInHidden', 'home.studyDays', 'home.suggestStudy', 'home.todayDays', 'home.todayMax',
  'areas.documents', 'areas.setupDone', 'projects.memory', 'assistant.docNotes', 'assistant.folderBar', 'assistant.scout', 'assistant.scoutModel', 'assistant.scoutOver',
  'assistant.scoutPack', 'notes.autoCapture', 'notes.contextTokens', 'notes.showUsed', 'sessions.showKeaRuns', 'general.tabsCloseToLeft'
]);
// (Each workspace kept its own Home layout under "home.layout:<name>".)
const gone = (k) => GONE.has(k) || k.startsWith('home.layout:');
const LOOK = { light: 'paper', sepia: 'paper', dark: 'night', black: 'night', dim: 'night' };
const SETTINGS = ['settings.json', 'settings.json.bak'];

module.exports = {
  id: 6,
  name: 'one-look',
  about: 'Keeps light or dark as picked, and removes the settings of the older looks, Home’s board and the older notes.',
  touches: () => [...SETTINGS],
  run(ctx) {
    const removed = [];
    let look = '';
    for (const file of SETTINGS) {
      const values = ctx.readJson(file, null);
      if (!values || typeof values !== 'object' || Array.isArray(values)) continue;
      const keys = Object.keys(values).filter(gone);
      for (const k of keys) delete values[k];
      const was = values['appearance.theme'];
      const now = LOOK[was];
      if (now) values['appearance.theme'] = now;
      if (!keys.length && !now) continue;
      ctx.writeJson(file, values);
      if (file === SETTINGS[0]) {
        removed.push(...keys);
        if (now) look = `${was} → ${now}`;
      }
    }
    return { settings: removed.sort(), look };
  }
};
