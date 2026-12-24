// The harness walk's page script (scripts/walk.cjs runs it through KEA_EVAL, with window.__walkCfg set first).
// It opens the chat home and the bar, every workspace and place on the left side, notes, each School view, each editor
// (one with its chat and the Context panel) and every Settings page,
// and asks the main process for a screenshot of each (electron/core/app/devWalk.cjs). It only clicks what a person can click
// and uses the hooks the app already leaves for harnesses (window.__kea, window.__keaScholar), so it works on a built
// copy. A place that can't be opened is recorded in `failed` and the walk goes on.
(async () => {
  const cfg = window.__walkCfg || {};
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const waitFor = async (fn, ms = 15000) => {
    const t = Date.now();
    while (Date.now() - t < ms) {
      try {
        const v = fn();
        if (v) return v;
      } catch {}
      await sleep(100);
    }
    return null;
  };
  const q = (s) => document.querySelector(s);
  const qa = (s) => [...document.querySelectorAll(s)];
  const shown = (e) => !!e && e.getClientRects().length > 0;
  const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  const tabs = () => window.__kea.useTabs().getState();

  const failed = [];
  const done = [];
  const waiting = new Map();
  window.__walkShot = (name) => waiting.get(name)?.();
  /** Wait for spinners to go, then have the main process save <name>.png. */
  const shot = async (name, settle = 600) => {
    await sleep(settle);
    await waitFor(() => !qa('.spinner').some(shown), 8000);
    await sleep(150);
    await new Promise((res) => {
      waiting.set(name, res);
      console.debug(`[walk:shot] ${name}`);
      setTimeout(res, 20000);
    });
    done.push(name);
  };
  /** One place: do what opens it, then take its screenshot. What went wrong is kept; the screenshot is taken anyway. */
  const step = async (name, open, settle) => {
    try {
      await open();
    } catch (e) {
      failed.push(`${name}: ${String(e?.message || e)}`);
    }
    await shot(name, settle);
  };
  const need = (v, what) => {
    if (!v) throw new Error(`${what} not found`);
    return v;
  };
  const esc = async () => {
    for (let i = 0; i < 3 && q('.scrim, .popover'); i++) {
      (document.activeElement || document.body).dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      await sleep(200);
    }
  };
  const tid = (id) => q(`[data-testid="${id}"]`);
  const tids = (prefix) => qa(`[data-testid^="${prefix}"]`);

  need(await waitFor(() => window.__kea && tid('left-side') && tid('chat'), 30000), 'the app (window.__kea, the left side and the chat home)');

  let n = 1;
  const num = () => String(n++).padStart(2, '0');

  if (cfg.realClaude) {
    // One small real check (scripts/walk.cjs --real-claude): a document, its chat, one message, the changed document.
    const f = cfg.files.find((x) => x.sidebar);
    const entry = await window.api.readFile(f.path);
    const id = tabs().addTab({ kind: f.kind, name: entry.name, path: entry.path, data: entry.data });
    await step('real-01-document', async () => {
      need(await waitFor(() => window.__kea.editorRegistry.get(id), 30000), 'the editor');
      if (!q('.file-chat')) window.dispatchEvent(new KeyboardEvent('keydown', { key: 'J', ctrlKey: true, shiftKey: true, bubbles: true }));
      need(await waitFor(() => q('.file-chat'), 5000), 'the chat beside the file');
    }, 2000);
    await step('real-02-changed', async () => {
      const read = async () => (await window.__kea.editorRegistry.get(id).ai.getDocument()).full;
      const before = await read();
      void window.__keaAssistant.ask(id, 'In this document, change the word “livable” to “cooler”. Change nothing else.');
      await sleep(3000);
      need(await waitFor(() => !window.__keaAssistant.chatOf(id).busy, 240000), 'the answer');
      const after = await read();
      const items = window.__keaAssistant.chatOf(id).items;
      console.debug(`[walk] real-claude: document ${before === after ? 'UNCHANGED' : /cooler/.test(after) && !/livable/.test(after) ? 'changed as asked' : 'changed'}; items: ${JSON.stringify(items.map((i) => [i.kind, String(i.text || i.label || '').slice(0, 160)]))}`);
      if (!/cooler/.test(after)) throw new Error('the document did not change');
    }, 1500);
    const out = { shots: done.length, failed };
    console.debug(`[walk:done] ${JSON.stringify(out)}`);
    await sleep(300);
    return out;
  }

  // ---------- The chat home, and the bar in both of its uses ----------
  const hn = num();
  await step(`${hn}-home`, async () => need(tid('new-chat'), 'New chat').click(), 1500);
  await step(`${hn}-home-bar-find`, async () => {
    need(tid('side-find'), 'Search or go to').click();
    need(await waitFor(() => tid('bar'), 5000), 'the bar');
  }, 900);
  await esc();
  await step(`${hn}-home-bar-add`, async () => {
    need(tid('chat-add'), 'the + in the message box').click();
    need(await waitFor(() => tid('bar'), 5000), 'the bar');
  }, 900);
  await esc();
  await step(`${hn}-home-context`, async () => {
    need(tid('toggle-context'), 'the Context button').click();
    need(await waitFor(() => tid('context-panel'), 5000), 'the Context panel');
  }, 900);
  tid('toggle-context')?.click();
  await step(`${hn}-home-engine`, async () => {
    need(tid('engine-picker'), 'the engine chip').click();
    need(await waitFor(() => tid('engine-menu'), 5000), 'the engine menu');
  }, 600);
  await esc();
  await step(`${hn}-home-folded`, async () => need(tid('side-fold'), 'the fold button').click(), 600);
  tid('side-fold')?.click();
  await sleep(200);

  // ---------- Workspaces: each one, as it opens ----------
  for (const key of tids('ws-').map((b) => b.dataset.testid).filter((t) => !/^ws-(new|menu)/.test(t))) {
    await step(`${num()}-${slug(key.replace(/^ws-(ws:)?/, '') === 'everything' ? 'ws-home' : key)}`, async () => need(tid(key), key).click(), 1500);
  }
  tid('ws-everything')?.click();
  await sleep(300);

  // ---------- The places ----------
  for (const place of tids('place-').map((b) => b.dataset.testid)) {
    await step(`${num()}-${slug(place)}`, async () => need(tid(place), place).click(), 1500);
    if (place === 'place-files' && tid('files-home-all')) {
      await step(`${num()}-place-files-all`, async () => tid('files-home-all').click(), 1500);
      tid('files-back')?.click();
    }
  }

  // ---------- Notes and what Kea knows about you ----------
  await step(`${num()}-notes`, async () => {
    need(tid('ws-everything'), 'Home').click();
    await sleep(300);
    need(tid('open-notes'), 'Notes').click();
    need(await waitFor(() => tid('notes-page'), 5000), 'the notes page');
  }, 900);
  await step(`${num()}-about-me`, async () => {
    need(tid('account-menu'), 'the account menu').click();
    need(await waitFor(() => tid('menu-about-me'), 3000), 'What Kea knows about you').click();
    need(await waitFor(() => tid('about-me'), 5000), 'the about-me page');
  }, 900);

  // ---------- School's own views ----------
  if (window.__keaScholar) {
    const sn = num();
    for (const name of cfg.schoolViews || []) {
      await step(`${sn}-school-view-${slug(name)}`, async () => window.__keaScholar.openScholar({ name }), 1200);
    }
    await esc();
  }

  // ---------- Editors: a file of each kind, and a new one where Kea makes them ----------
  const en = num();
  const opened = [];
  for (const f of cfg.files || []) {
    await step(`${en}-editor-${f.as}`, async () => {
      let id;
      if (f.path) {
        const entry = await window.api.readFile(f.path);
        id = tabs().addTab({ kind: f.kind, name: entry.name, path: entry.path, data: entry.data });
      } else id = tabs().addTab({ kind: f.kind, name: f.name, path: null, data: null });
      opened.push(id);
      need(await waitFor(() => window.__kea.editorRegistry.get(id), 30000), `the ${f.kind} editor`);
    }, f.settle || 2000);
    if (f.sidebar) {
      // (The file's chat beside it: Ctrl+Shift+J; then the Context panel beside both.)
      await step(`${en}-editor-${f.as}-chat`, async () => {
        if (!q('.file-chat')) window.dispatchEvent(new KeyboardEvent('keydown', { key: 'J', ctrlKey: true, shiftKey: true, bubbles: true }));
        need(await waitFor(() => q('.file-chat'), 5000), 'the chat beside the file');
      }, 1200);
      if (cfg.chatEdit) {
        // (A message in the file's chat, answered by the stand-in engine: it finds replace_text among Kea's tools and
        // uses it on this document. No AI.)
        await step(`${en}-editor-${f.as}-chat-edit`, async () => {
          const id = opened[opened.length - 1];
          const read = async () => (await window.__kea.editorRegistry.get(id).ai.getDocument()).full;
          const before = await read();
          void window.__keaAssistant.ask(id, 'SCENARIO:edit Say “worth living in” where it says livable.');
          await sleep(1500);
          need(await waitFor(() => !window.__keaAssistant.chatOf(id).busy, 90000), 'the answer');
          const after = await read();
          const said = window.__keaAssistant.chatOf(id).items.filter((i) => i.kind === 'assistant' || i.kind === 'error').map((i) => i.text).join(' | ');
          console.debug(`[walk] chat-edit: document ${before === after ? 'UNCHANGED' : 'changed'}; the chat said: ${said.slice(0, 300)}`);
          if (before === after) throw new Error(`the document did not change (the chat said: ${said.slice(0, 200)})`);
        }, 1200);
      }
      await step(`${en}-editor-${f.as}-context`, async () => need(tid('toggle-context'), 'the Context button').click(), 900);
      tid('toggle-context')?.click();
      await sleep(300);
    }
  }
  for (const id of opened) tabs().closeTab(id);
  await sleep(500);
  await esc();

  // ---------- Settings: the first page, then every page of every category ----------
  // (A made-up key with a cap, so Settings → Connections shows what a connection may do and spend. It goes nowhere.)
  try {
    await window.api.credentials.set({ name: 'Walk demo', kind: 'bearer', secret: 'walk-demo-not-a-real-key-0000', allowedHosts: ['example.invalid'] });
    await window.api.connectionLimits?.set('Walk demo', { may: 'change', cap: { usd: 5, per: 'month' } });
  } catch {}
  const tn = num();
  await step(`${tn}-settings-start`, async () => {
    need(tid('account-menu'), 'the account menu').click();
    need(await waitFor(() => tid('menu-settings'), 3000), 'Settings in the account menu').click();
    need(await waitFor(() => q('.snav-item'), 8000), 'the Settings window');
  }, 1000);
  const cats = qa('.snav-item').map((b) => b.textContent.trim()).slice(1);
  const advSwitch = () => qa('.scrim [role=switch], .dialog [role=switch]').find((b) => b.previousElementSibling?.textContent.trim() === 'Advanced');
  // (Twice: each page as it opens, then the pages that have advanced settings with Advanced on.)
  const withAdvanced = new Set();
  for (const advanced of [false, true]) {
    if (advanced && !withAdvanced.size) break;
    for (const cat of cats) {
      try {
        need(qa('.snav-item').find((b) => b.textContent.trim() === cat), `the ${cat} category`).click();
      } catch (e) {
        failed.push(`settings ${cat}: ${e.message}`);
        continue;
      }
      await sleep(500);
      const pages = qa('.stab').map((b) => b.textContent.trim());
      for (const page of pages.length ? pages : ['']) {
        const id = `${tn}-settings-${slug(cat)}${page ? `-${slug(page)}` : ''}`;
        if (advanced && !withAdvanced.has(id)) continue;
        await step(advanced ? `${id}-advanced` : id, async () => {
          if (page) need(qa('.stab').find((b) => b.textContent.trim() === page), `the ${page} page`).click();
          await sleep(300);
          if (!advanced && q('.more-adv')) withAdvanced.add(id);
          if (advanced && advSwitch()?.getAttribute('aria-checked') !== 'true') need(advSwitch(), 'the Advanced switch').click();
        }, 900);
      }
    }
  }
  if (advSwitch()?.getAttribute('aria-checked') === 'true') advSwitch().click();
  await esc();

  const out = { shots: done.length, failed };
  console.debug(`[walk:done] ${JSON.stringify(out)}`);
  await sleep(300);
  return out;
})()
