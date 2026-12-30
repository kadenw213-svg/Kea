// The spike behind chrome.cjs: start the browser on a profile of Kea's own with the DevTools pipe, load Google's
// sign-in page and Google Docs with no sign-in, and record what comes back. Nothing is typed, no account is used.
//   node scripts/spike.cjs <profile folder> [<browser exe>]
'use strict';
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const cdp = require('../service/core/cdpPipe.cjs');

const dir = process.argv[2];
const exe = process.argv[3] || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
if (!dir) throw new Error('Give a profile folder.');
fs.mkdirSync(dir, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const child = spawn(exe, [`--user-data-dir=${dir}`, '--no-first-run', '--no-default-browser-check', '--remote-debugging-pipe', '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows', '--mute-audio', '--window-position=120,80', '--window-size=1100,800', 'about:blank'], { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] });
  const c = cdp.connect(child);
  const out = {};
  out.version = await c.send('Browser.getVersion');
  const { targetInfos } = await c.send('Target.getTargets');
  const first = targetInfos.find((t) => t.type === 'page');
  const { sessionId } = await c.send('Target.attachToTarget', { targetId: first.targetId, flatten: true });
  await c.send('Page.enable', {}, sessionId);
  const ev = async (js) => (await c.send('Runtime.evaluate', { expression: js, returnByValue: true, awaitPromise: true }, sessionId)).result.value;
  const w = await c.send('Browser.getWindowForTarget', { targetId: first.targetId });
  const look = async (url) => {
    await c.send('Page.navigate', { url }, sessionId);
    await sleep(6000);
    return ev(`({ url: location.href, title: document.title, webdriver: navigator.webdriver, ua: navigator.userAgent, text: (document.body ? document.body.innerText : '').slice(0, 600), inputs: [...document.querySelectorAll('input')].map((e) => e.type + ':' + (e.name || e.id)).slice(0, 12) })`);
  };
  out.accounts = await look('https://accounts.google.com/');
  out.docs = await look('https://docs.google.com/');
  out.sheets = await look('https://docs.google.com/spreadsheets/');
  // (Minimized: does a page still run, and does a picture of it come back?)
  await c.send('Browser.setWindowBounds', { windowId: w.windowId, bounds: { windowState: 'minimized' } });
  await sleep(800);
  out.minimized = await look('https://example.com/');
  out.minimizedVisibility = await ev('document.visibilityState');
  const shot = await Promise.race([c.send('Page.captureScreenshot', { format: 'png' }, sessionId).then((r) => r.data.length, (e) => 'error: ' + e.message), sleep(8000).then(() => 'no answer in 8 s')]);
  out.minimizedScreenshot = shot;
  await c.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 }, sessionId).then(() => (out.minimizedKey = 'ok'), (e) => (out.minimizedKey = e.message));
  out.focusAfterMinimize = await ev('document.hasFocus()');
  await c.send('Browser.close').catch(() => {});
  await sleep(1500);
  fs.writeFileSync(path.join(dir, '..', 'spike-result.json'), JSON.stringify(out, null, 2));
  console.log(JSON.stringify(out, null, 2));
  process.exit(0);
})().catch((e) => {
  console.error('SPIKE FAILED', e);
  process.exit(1);
});
