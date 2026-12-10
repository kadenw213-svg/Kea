// The small part of Kea's main-process API the export harness needs, done with Node directly (the harness window has
// Node). Loaded before the bundle, because src/lib/api.ts reads window.api when it loads.
(function () {
  const fs = require('fs');
  const path = require('path');
  window.api = {
    readFile: async (p) => ({ data: new Uint8Array(fs.readFileSync(p)) }),
    writeFile: async (p, d) => {
      fs.mkdirSync(path.dirname(p), { recursive: true });
      fs.writeFileSync(p, Buffer.from(d));
      return true;
    },
    fileExists: async (p) => fs.existsSync(p),
    knownFolders: async () => [],
    settings: { getAll: async () => ({}), set: async () => {} },
    onSettingsChanged: () => () => {}
  };
})();
