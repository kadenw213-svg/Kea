// The theme in use (docs/contracts/stage5.md): Kea's look is two themes in electron/themes.json, "paper" (light) and
// "night" (dark). Settings → Appearance picks one or, by default, follows Windows. The window frame and anything in
// the main process that matches Kea's colours (a class site's header) read it here.
'use strict';
const themes = require('../../themes.json');

/** → { id, label, dark, c: { bg, surface, text, accent, … } } */
function themeNow() {
  let id = 'auto';
  try {
    id = require('../settings.cjs').get('appearance.theme', 'auto');
  } catch {}
  if (id !== 'paper' && id !== 'night') {
    // (An older palette's name, as the phone may still send, keeps its light or dark; anything else follows Windows.)
    let dark = themes[id] ? !!themes[id].dark : false;
    if (!themes[id]) {
      try {
        dark = require('electron').nativeTheme.shouldUseDarkColors;
      } catch {}
    }
    id = dark ? 'night' : 'paper';
  }
  return { id, ...themes[id] };
}

module.exports = { themeNow, themes };
