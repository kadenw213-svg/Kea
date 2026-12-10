// Electron main for test/video/export-styles.test.mjs: one hidden window with Node in its page (the harness reads and
// writes files directly, standing in for Kea's main process), a throwaway data folder, the harness bundle loaded, its
// "@@" lines passed to stdout. Usage: electron exportElectron.cjs <bundle.js> <config.json>
'use strict';
const { app, BrowserWindow } = require('electron');
const fs = require('fs');
const os = require('os');
const path = require('path');

const [bundle, cfgFile] = process.argv.slice(-2);
app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'kea-export-ud-')));
app.whenReady().then(async () => {
  const w = new BrowserWindow({ show: false, width: 420, height: 420, webPreferences: { nodeIntegration: true, contextIsolation: false, webSecurity: false, backgroundThrottling: false, sandbox: false } });
  const done = (code) => {
    try {
      w.destroy();
    } catch {}
    app.exit(code);
  };
  w.webContents.on('console-message', (...a) => {
    const msg = typeof a[0]?.message === 'string' ? a[0].message : String(a[2] ?? '');
    if (msg.startsWith('@@ ')) {
      process.stdout.write(msg + '\n');
      const o = JSON.parse(msg.slice(3));
      if (o.step === 'done') done(0);
      if (o.step === 'error') done(1);
    } else if (process.env.KEA_EXPORT_VERBOSE) process.stderr.write(msg + '\n');
  });
  w.webContents.on('render-process-gone', (_e, d) => {
    process.stdout.write('@@ ' + JSON.stringify({ step: 'error', error: `renderer gone: ${d.reason}` }) + '\n');
    done(1);
  });
  const html = path.join(path.dirname(bundle), 'harness.html');
  fs.writeFileSync(html, `<!doctype html><meta charset="utf-8"><body><script>${fs.readFileSync(path.join(__dirname, 'exportApi.js'), 'utf8')}</script><script src="${path.basename(bundle)}"></script><script>window.__run(${fs.readFileSync(cfgFile, 'utf8')})</script></body>`);
  await w.loadFile(html);
});
