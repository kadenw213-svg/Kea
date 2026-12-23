// The harness walk's page script (scripts/walk.cjs runs it through KEA_EVAL, with window.__walkCfg set first).
// It opens every rail place, every page inside each workspace, each School view, each editor and every Settings page,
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
  const rail = (label) => qa('.rail-item').find((b) => (b.getAttribute('aria-label') || '').startsWith(label));

  need(await waitFor(() => window.__kea && q('.rail'), 30000), 'the app (window.__kea and the rail)');

  // ---------- Workspaces: each one's Home and the pages on its bar ----------
  let n = 1;
  const num = () => String(n++).padStart(2, '0');
  for (const b of qa('.rail-ws')) {
    const key = (b.dataset.testid || '').replace(/^ws-/, '').replace(/^ws:/, '');
    const id = `${num()}-${slug(key === 'everything' ? 'home' : key)}`;
    await step(id, async () => {
      b.click();
      need(await waitFor(() => q('.ws-bar'), 8000), 'the workspace bar');
    }, 1500);
    // (Each open place has its own bar: only the one showing.)
    const bar = () => qa('.ws-tab').filter(shown);
    const pages = bar().map((t) => t.textContent.trim());
    for (const label of pages.slice(1)) {
      await step(`${id}-${slug(label)}`, async () => {
        need(bar().find((t) => t.textContent.trim() === label), `the ${label} page`).click();
      }, 1500);
    }
    // (Back to the workspace's first page, so the next workspace starts from its Home.)
    bar()[0]?.click();
    await sleep(200);
  }

  // ---------- The rest of the rail ----------
  for (const label of ['Calendar', 'Alerts']) {
    await step(`${num()}-${slug(label)}`, async () => need(rail(label), `${label} in the rail`).click(), 1500);
  }

  // ---------- School's own views ----------
  const sn = num();
  for (const name of cfg.schoolViews || []) {
    await step(`${sn}-school-view-${slug(name)}`, async () => need(window.__keaScholar, 'window.__keaScholar').openScholar({ name }), 1200);
  }
  await esc();

  // ---------- The full-page chat ----------
  await step(`${num()}-chat-page`, async () => {
    const id = tabs().addTab({ kind: 'claude', name: 'Chat', path: null, data: null });
    await sleep(800);
    window.__walkClaudeTab = id;
  }, 1200);
  if (window.__walkClaudeTab) tabs().closeTab(window.__walkClaudeTab);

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
      // (The AI sidebar beside a file: Ctrl+Shift+J.)
      await step(`${en}-editor-${f.as}-sidebar`, async () => {
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'J', ctrlKey: true, shiftKey: true, bubbles: true }));
      }, 1200);
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'J', ctrlKey: true, shiftKey: true, bubbles: true }));
      await sleep(300);
    }
  }
  for (const id of opened) tabs().closeTab(id);
  await sleep(500);
  await esc();

  // ---------- Settings: the first page, then every page of every category ----------
  const tn = num();
  await step(`${tn}-settings-start`, async () => {
    need(rail('Settings'), 'Settings in the rail').click();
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

  // ---------- The command palette ----------
  await step(`${num()}-command-palette`, async () => {
    tabs().setActive('home');
    await sleep(300);
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true }));
  }, 900);
  await esc();

  const out = { shots: done.length, failed };
  console.debug(`[walk:done] ${JSON.stringify(out)}`);
  await sleep(300);
  return out;
})()
