// The connection doctor (Kea 0.150): one button in Settings → Connections tests every saved connection and says, in
// plain words, what's wrong and how to fix it.
//   - Keys for a service Kea knows: the service's own free, read-only check (keyServices.cjs check).
//   - Sign-ins (Microsoft 365, HubSpot, an MCP server's own sign-in…): renewed when they've run out, then the service's
//     free "who am I" call where Kea knows one (oauth.cjs PRESETS check).
//   - Chat webhooks (Slack, Discord, Teams, Zapier, Make): never posted to (that would send a message); their address is
//     checked for the shape the service gives, and an address the service retired is called out.
//   - Keys for other sites: not called (Kea doesn't know a call that's safe and free); said so.
//   - MCP servers: connected again and their tools listed (new or removed tools are counted).
//   - Your own AI connections: their model list read (free; no AI is asked anything).
// Runs in the main process. Secrets are used here only; what goes back is names and words, with any secret masked.
// Everything it needs is handed in, so the tests run it against stand-in services.
'use strict';

const LIMIT = 4;
const PER_CHECK_MS = 20000;

/** Run `fns` at most `n` at a time. */
async function pool(fns, n = LIMIT) {
  const out = new Array(fns.length);
  let i = 0;
  const worker = async () => {
    while (i < fns.length) {
      const k = i++;
      out[k] = await fns[k]();
    }
  };
  await Promise.all(Array.from({ length: Math.min(n, fns.length) }, worker));
  return out;
}
const withLimit = (p, ms, what) =>
  Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error(`${what} didn’t answer within ${Math.round(ms / 1000)} seconds.`)), ms).unref?.())]);

/** Which key service a saved connection is for: its name ("ElevenLabs key"), else its sites. */
function serviceFor(c, services) {
  const n = String(c.name || '').toLowerCase();
  const byName = services.find((s) => s.connName.toLowerCase() === n);
  if (byName && (c.kind === 'address') === (byName.kind === 'address')) return byName;
  if (c.kind === 'address') {
    const host = (c.allowedHosts || [])[0] || '';
    return services.find((s) => s.kind === 'address' && s.shape && s.shape.test(`https://${host}/x`)) || null;
  }
  const hosts = (c.allowedHosts || []).map((h) => String(h).toLowerCase());
  return services.find((s) => s.kind !== 'address' && (s.hosts || []).some((h) => hosts.includes(h.toLowerCase()))) || null;
}

/**
 * deps: {
 *   store: credentials makeStore()'s (list, secretOf, fresh, mask),
 *   keyServices: keyServices.cjs (SERVICES, check),
 *   presets: oauth.cjs PRESETS,
 *   request: net.cjs request (for the sign-ins' who-am-I calls),
 *   mcpServers: [{ url, name, connection, tools }],
 *   listTools: mcpClient listTools,
 *   ownAi: (name, args) => ownAi.cjs call (or null),
 *   checkBase: '' or a local stand-in base for the who-am-I calls (tests and the dev harness)
 * }
 * Resolves [{ key, group, name, state: 'ok' | 'problem' | 'unchecked', words, fix? }].
 */
async function runDoctor(deps) {
  const { store, keyServices: ks, presets = {}, request, listTools, checkBase = '' } = deps;
  // (Connection planning, 2026-12-11: `only` checks one connection, by name, or one MCP server, by address: the
  // Connections box checks what was just connected without testing everything else.)
  const only = deps.only && typeof deps.only === 'object' ? deps.only : null;
  const norm = (u) => String(u || '').trim().replace(/\/+$/, '').toLowerCase();
  const mcpServers = (deps.mcpServers || []).filter((m) => !only || (only.url && norm(m.url) === norm(only.url)));
  const ownAi = only ? null : deps.ownAi;
  const mask = (t) => {
    try {
      return store.mask(String(t ?? ''));
    } catch {
      return String(t ?? '');
    }
  };
  const jobs = [];
  let saved = [];
  try {
    saved = store.list();
    if (only) saved = only.name ? saved.filter((c) => String(c.name).toLowerCase() === String(only.name).trim().toLowerCase()) : [];
  } catch (e) {
    return [{ key: 'store', group: 'keys', name: 'Saved connections', state: 'problem', words: String(e?.message || e), fix: { kind: 'none' } }];
  }

  for (const c of saved) {
    const key = `cred:${c.id}`;
    if (c.kind === 'oauth') {
      jobs.push(async () => {
        const base = { key, group: 'signins', name: c.name };
        if (c.oauth?.signInAgain) return { ...base, state: 'problem', words: 'The service stopped accepting this sign-in (it was removed, or the password changed).', fix: { kind: 'sign-in', id: c.id } };
        const host = (c.allowedHosts || [])[0] || '';
        let token;
        try {
          const r = await withLimit(store.fresh(c.name, host), PER_CHECK_MS, 'The sign-in service');
          token = r?.value;
        } catch (e) {
          return { ...base, state: 'problem', words: mask(String(e?.message || e).replace(/^“[^”]*”: /, '')), fix: { kind: 'sign-in', id: c.id } };
        }
        if (!token) return { ...base, state: 'problem', words: 'The sign-in has no token. Sign in again.', fix: { kind: 'sign-in', id: c.id } };
        const p = presets[c.oauth?.preset];
        if (!p?.check || !request) return { ...base, state: 'ok', words: c.oauth?.preset === 'mcp' ? 'Signed in (checked with its MCP server below).' : 'Signed in.' };
        let url = p.check.url;
        if (checkBase) {
          const u = new URL(url);
          url = `${checkBase}/${c.oauth.preset}${u.pathname}${u.search}`;
        }
        try {
          const res = await request({ method: p.check.method || 'GET', url, headers: { accept: 'application/json', authorization: `Bearer ${token}`, ...(p.check.type ? { 'content-type': p.check.type } : {}) }, ...(p.check.body ? { body: p.check.body } : {}) }, { allowLocal: !!checkBase, httpsOnly: !checkBase, timeoutMs: PER_CHECK_MS, maxBytes: 1048576, allowHop: () => false, userAgent: 'Kea' });
          if (res.status >= 200 && res.status < 300) return { ...base, state: 'ok', words: `Signed in, and ${p.label.split(' (')[0]} accepts it.` };
          if (res.status === 401) return { ...base, state: 'problem', words: `${p.label.split(' (')[0]} no longer accepts this sign-in. Sign in again.`, fix: { kind: 'sign-in', id: c.id } };
          if (res.status === 403) return { ...base, state: 'problem', words: `Signed in, but ${p.label.split(' (')[0]} says this account may not read its own profile (403). Sign in again and allow everything Kea asks for, or ask your admin.`, fix: { kind: 'sign-in', id: c.id } };
          return { ...base, state: 'unchecked', words: `Signed in. ${p.label.split(' (')[0]} answered ${res.status}, so Kea couldn’t confirm it right now.` };
        } catch (e) {
          return { ...base, state: 'unchecked', words: `Signed in. Kea couldn’t reach ${p.label.split(' (')[0]} to confirm it (${mask(e?.message || e).slice(0, 140)}).` };
        }
      });
      continue;
    }
    const svc = serviceFor(c, ks.SERVICES);
    if (c.kind === 'address') {
      jobs.push(async () => {
        const base = { key, group: 'webhooks', name: c.name };
        let url = '';
        try {
          url = String(store.secretOf(c.id) || '');
        } catch {}
        // (Microsoft retired Office 365 connector webhooks ("…webhook.office.com/webhookb2/…") in Teams: the Workflows
        // app's address replaces them.)
        if (/\.webhook\.office\.com\//i.test(url)) return { ...base, state: 'problem', words: 'This is an old Office 365 connector address, and Microsoft retired those in Teams (2026). Make a new one in the channel’s ••• menu → Workflows → “Send webhook alerts to a channel”, and paste it here.', fix: { kind: 'replace-key', service: 'teams', getKey: ks.byId('teams')?.getKey || '' } };
        if (svc && svc.shape && !svc.shape.test(url)) return { ...base, state: 'problem', words: `This doesn’t look like a ${svc.name} address any more. Paste the address ${svc.name.replace(/ channel$/, '')} gave you.`, fix: { kind: 'replace-key', service: svc.id, getKey: svc.getKey || '' } };
        return { ...base, state: 'unchecked', words: `Saved${svc ? ` (${svc.name})` : ''}. Kea doesn’t test a webhook, since that would post a message. Use “Test run” in a pipeline to see it.` };
      });
      continue;
    }
    jobs.push(async () => {
      const base = { key, group: 'keys', name: c.name };
      if (!svc) return { ...base, state: 'unchecked', words: `Saved for ${(c.allowedHosts || []).join(', ') || 'its site'}. Kea has no free way to test a key there; the first step that uses it shows whether it works.` };
      if (!svc.check) return { ...base, state: 'unchecked', words: `${svc.name} has no free way to check a key, so Kea can’t test it without spending. The first step that uses it shows whether it works.`, fix: { kind: 'replace-key', service: svc.id, getKey: svc.getKey || '', soft: true } };
      let secret = '';
      try {
        const s = store.secretOf(c.id);
        secret = typeof s === 'string' ? s : '';
      } catch {}
      let r;
      try {
        r = await withLimit(ks.check(svc.id, secret), PER_CHECK_MS, svc.name);
      } catch (e) {
        r = { ok: false, words: mask(e?.message || e) };
      }
      if (r.ok) return { ...base, state: 'ok', words: `${svc.name} accepts it.` };
      if (r.rejected) return { ...base, state: 'problem', words: `${svc.name} doesn’t accept this key any more (it was deleted, ran out, or was copied wrong). Make a new key and paste it here.`, fix: { kind: 'replace-key', service: svc.id, getKey: svc.getKey || '' } };
      return { ...base, state: 'unchecked', words: mask(r.words || `Kea couldn’t check it with ${svc.name} right now.`) };
    });
  }

  for (const m of mcpServers) {
    jobs.push(async () => {
      const base = { key: `mcp:${m.url}`, group: 'mcp', name: m.name || m.url };
      try {
        const r = await withLimit(listTools({ url: m.url, credential: m.connection || '' }), PER_CHECK_MS * 2, m.name || 'The MCP server');
        const had = new Set((m.tools || []).map((t) => t.name));
        const now = new Set((r.tools || []).map((t) => t.name));
        const added = [...now].filter((x) => !had.has(x)).length;
        const gone = [...had].filter((x) => !now.has(x));
        const extra = [added ? `${added} new tool${added === 1 ? '' : 's'}` : '', gone.length ? `${gone.length} gone (${gone.slice(0, 3).join(', ')})` : ''].filter(Boolean).join(', ');
        return { ...base, state: gone.length ? 'problem' : 'ok', words: `Connected: ${now.size} tool${now.size === 1 ? '' : 's'}.${extra ? ` ${extra}: press Refresh to update the list.` : ''}`, ...(extra ? { fix: { kind: 'refresh-mcp', url: m.url } } : {}), tools: r.tools };
      } catch (e) {
        const why = mask(e?.message || e);
        const signIn = /refused Kea \((401|403)\)|no longer accepts the sign-in|isn’t set up for/.test(why);
        return { ...base, state: 'problem', words: signIn ? `${m.name || 'The server'} refused the sign-in. Connect it again to sign in.` : why, fix: { kind: signIn ? 'reconnect-mcp' : 'retry', url: m.url } };
      }
    });
  }

  if (ownAi) {
    let conns = [];
    try {
      const l = await ownAi('list', {});
      conns = Array.isArray(l?.connections) ? l.connections : [];
    } catch {}
    // (Audit 2026-12-11 H4: an AI connection that uses a key from Connections isn't tested again: that key's own row
    // says whether it works, so one key shows one state.)
    for (const c of conns.filter((x) => !x.credential)) {
      jobs.push(async () => {
        const base = { key: `ai:${c.id}`, group: 'ai', name: c.name || c.providerLabel || 'Your AI' };
        try {
          const r = await withLimit(ownAi('models', { id: c.id, refresh: true }), PER_CHECK_MS, base.name);
          if (r?.live) return { ...base, state: 'ok', words: `${c.providerLabel || 'It'} answers: ${r.models?.length || 0} model${r.models?.length === 1 ? '' : 's'}.` };
          const why = mask(r?.error || 'It didn’t answer.');
          const bad = /key|401|403|unauthor|forbidden|accept/i.test(`${r?.code || ''} ${why}`);
          return { ...base, state: 'problem', words: why, fix: { kind: bad ? 'open-ai' : 'retry', id: c.id } };
        } catch (e) {
          return { ...base, state: 'problem', words: mask(e?.message || e), fix: { kind: 'retry' } };
        }
      });
    }
  }

  const out = await pool(jobs.map((j) => () => j().catch((e) => ({ key: 'x', group: 'keys', name: '?', state: 'problem', words: mask(e?.message || e) }))));
  return out;
}

module.exports = { runDoctor, serviceFor, pool };
