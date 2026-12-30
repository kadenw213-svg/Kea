// Giving a page files from this PC: a video for a studio page, a picture, a document.
// - The files go to the page's own file box (DOM.setFileInputFiles), as if the person had picked them. When a page
//   only has a button that opens Windows' file chooser, Kea presses it, takes the chooser itself (it never shows)
//   and answers it with the files.
// - Giving a page a file publishes nothing. The button that posts, shares or publishes afterwards is a click, and
//   the person is asked before it (approvals.cjs).
// - Never a file from Kea's own folder (the vault, the browser profile), a key folder or a browser's profile.
// This is one tool group (see tools.cjs `GROUPS`).
'use strict';
const fs = require('fs');
const path = require('path');
const { PAGE } = require('./pageScripts.cjs');
const approvals = require('./approvals.cjs');
const paths = require('./paths.cjs');

const TOOLS = [
  {
    name: 'upload',
    description: 'Give the page one or more files from this PC (a video, a picture, a document). files: full paths. target: the file box, or the button that opens the file chooser ("Select files", "Upload"), by number or name; leave it out to use the page\'s own file box, which is often hidden. input: which file box, when the page has several. This only hands the files to the page: nothing is posted until a button is pressed.',
    inputSchema: {
      type: 'object',
      properties: {
        files: { type: 'array', items: { type: 'string' }, minItems: 1, description: 'Full paths of files on this PC.' },
        target: { type: ['string', 'integer'], description: 'A control\'s number or name.' },
        input: { type: 'integer', minimum: 1, description: 'Which of the page\'s file boxes (from the list upload gives when there are several).' },
        tab: { type: 'integer', description: 'The tab to use (from tabs). Leave out for the tab you used last.' }
      },
      required: ['files']
    }
  }
];

// (Every file box of the page, the hidden ones too, and those inside the page's open components.)
const BOXES = `const boxes = []; const walk = (root) => { for (const e of root.querySelectorAll('*')) { if (e.tagName === 'INPUT' && e.type === 'file') boxes.push(e); if (e.shadowRoot) walk(e.shadowRoot); } }; walk(document);`;
const LIST = `(() => { ${BOXES} return boxes.map((e, i) => ({ n: i + 1, accept: e.accept || '', multiple: !!e.multiple, name: (e.getAttribute('aria-label') || (e.labels && e.labels[0] && e.labels[0].innerText) || e.name || e.id || '').replace(/\\s+/g, ' ').trim().slice(0, 60) })); })()`;

const KEPT_BACK = /[\\/](\.ssh|\.aws|\.gnupg|\.azure|\.kube)[\\/]|[\\/](Chrome|Edge|Chromium|BraveSoftware[\\/]Brave-Browser)[\\/]User Data[\\/]|[\\/]Mozilla[\\/]Firefox[\\/]Profiles[\\/]/i;
const size = (n) => (n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : n >= 1e6 ? `${(n / 1e6).toFixed(1)} MB` : n >= 1e3 ? `${Math.round(n / 1e3)} KB` : `${n} bytes`);

/** The files as full paths, or the plain reason they can't be given. → { files, error } */
function check(list, home = paths.home()) {
  const given = (Array.isArray(list) ? list : [list]).map((f) => String(f || '').trim()).filter(Boolean);
  if (!given.length) return { error: 'Give files: the full path of each file to upload.' };
  const files = [];
  for (const f of given) {
    if (!path.isAbsolute(f)) return { error: `“${f}” isn’t a full path. Give it like C:\\Users\\name\\Videos\\clip.mp4.` };
    const full = path.resolve(f);
    let st = null;
    try {
      st = fs.statSync(full);
    } catch {}
    if (!st) return { error: `There is no file at ${full}.` };
    if (!st.isFile()) return { error: `${full} is a folder. Give the files in it one by one.` };
    const rel = path.relative(path.resolve(home), full);
    const inHome = !rel.startsWith('..') && !path.isAbsolute(rel);
    if (inHome || KEPT_BACK.test(full)) return { error: `Kea doesn’t give a website ${inHome ? 'a file from its own folder' : 'a key or a browser’s profile'} (${full}).` };
    files.push({ path: full, size: st.size });
  }
  return { files };
}

function make(ctx) {
  const { browser, tabOf, show, say, sleep } = ctx;
  /** A handle on an element of the page, for DOM.setFileInputFiles. */
  const handle = async (t, expression) => {
    const r = await browser.send(t, 'Runtime.evaluate', { expression, returnByValue: false });
    return r && r.result && r.result.objectId ? r.result.objectId : '';
  };
  return {
    async upload(args) {
      const c = check(args.files !== undefined ? args.files : args.file);
      if (c.error) return say(c.error, true);
      const files = c.files.map((f) => f.path);
      const t = await tabOf(args);
      const tooMany = () => say(`That file box takes one file at a time, and you gave ${files.length}. Give them one by one.`, true);
      const done = async (how) => {
        await browser.settle(t, 4000);
        return say(await show(t, { before: `Gave the page ${c.files.map((f) => `“${path.basename(f.path)}” (${size(f.size)})`).join(', ')} ${how}. A large file goes on uploading for a while: wait for the page to say it is done. Nothing is posted yet.\n` }));
      };
      const hasTarget = !(args.target === undefined || args.target === null || args.target === '');

      if (!hasTarget) {
        const boxes = await browser.evaluate(t, LIST);
        if (!boxes.length) return say('This page has no file box yet. Open its upload screen first (its Create, Upload or New post button), or give the button that opens the file chooser as target.', true);
        const n = args.input === undefined || args.input === null ? (boxes.length === 1 ? 1 : 0) : Number(args.input);
        if (!n) return say(`This page has ${boxes.length} file boxes. Say which with input:\n${boxes.map((b) => `${b.n}${b.name ? ` “${b.name}”` : ''}${b.accept ? ` takes ${b.accept}` : ''}${b.multiple ? ' (several files)' : ''}`).join('\n')}`, true);
        const box = boxes[n - 1];
        if (!box) return say(`There is no file box ${n} on this page; it has ${boxes.length}.`, true);
        if (files.length > 1 && !box.multiple) return tooMany();
        const objectId = await handle(t, `(() => { ${BOXES} return boxes[${n - 1}] || null; })()`);
        if (!objectId) return say('The page changed before Kea could give it the file. Read the page and try again.', true);
        await browser.send(t, 'DOM.setFileInputFiles', { files, objectId });
        return done('through its file box');
      }

      const target = typeof args.target === 'number' || /^\s*\d+\s*$/.test(String(args.target)) ? Number(args.target) : String(args.target).trim().slice(0, 120);
      const d = await browser.evaluate(t, PAGE.describe(target));
      if (!d || !d.ok) return say(`No control ${typeof target === 'number' ? `number ${target}` : `named “${target}”`} on the page now. Read the page again for the current list.`, true);
      if (d.tag === 'input' && d.type === 'file') {
        const objectId = await handle(t, `(() => { ${PAGE.find(target)} return el; })()`);
        if (!objectId) return say('The page changed before Kea could give it the file. Read the page and try again.', true);
        const multiple = await browser.evaluate(t, `(() => { ${PAGE.find(target)} return !!(el && el.multiple); })()`);
        if (files.length > 1 && !multiple) return tooMany();
        await browser.send(t, 'DOM.setFileInputFiles', { files, objectId });
        return done(`through “${d.name || 'the file box'}”`);
      }
      // A button that opens the file chooser. It is pressed with a real mouse click; Kea answers the chooser.
      if (approvals.judge(d)) return say(`“${d.name}” looks like a button that buys, sends or deletes, not one that opens a file chooser. Press it with click, so the person is asked.`, true);
      const p = await browser.evaluate(t, PAGE.place(target));
      if (!p.ok) return say('The page changed before Kea could press that. Read the page and try again.', true);
      // (A tab that isn't the one showing in Kea's window opens no chooser.)
      await browser.showTab(t);
      const p2 = await browser.evaluate(t, PAGE.place(target));
      if (p2.ok) Object.assign(p, p2);
      let opened = null;
      const waitFor = new Promise((resolve) => (t.chooser = resolve));
      await browser.send(t, 'Page.setInterceptFileChooserDialog', { enabled: true });
      try {
        await browser.send(t, 'Input.dispatchMouseEvent', { type: 'mouseMoved', x: p.x, y: p.y });
        await browser.send(t, 'Input.dispatchMouseEvent', { type: 'mousePressed', x: p.x, y: p.y, button: 'left', clickCount: 1 });
        await browser.send(t, 'Input.dispatchMouseEvent', { type: 'mouseReleased', x: p.x, y: p.y, button: 'left', clickCount: 1 });
        opened = await Promise.race([waitFor, sleep(8000).then(() => null)]);
        if (opened) {
          if (files.length > 1 && opened.mode !== 'selectMultiple') return tooMany();
          await browser.send(t, 'DOM.setFileInputFiles', { files, backendNodeId: opened.backendNodeId });
        }
      } finally {
        t.chooser = null;
        await browser.send(t, 'Page.setInterceptFileChooserDialog', { enabled: false }).catch(() => {});
      }
      if (!opened) return say(await show(t, { before: `Kea pressed “${p.name}”, and it opened no file chooser. If it opened an upload screen, call upload again with no target (the page’s own file box), or with the button on that screen.\n` }), true);
      return done(`through “${p.name}”`);
    }
  };
}

module.exports = { TOOLS, make, check };
