// Pipelines (web blocks): how a web step gets a saved sign-in (an API key, a token) for a request, in the main
// process only. The window never sees the value: a step names the credential, and the request is signed here.
//
// The interface (all a web step needs):
//   getCredential(name, host) -> Promise<string | { value: string } | null>
// It returns the secret only when a credential with that name exists AND is allowed for that host; otherwise null.
//
// The store itself is electron/core/connect/credentials.cjs (safeStorage-encrypted, values never read by the renderer, each one
// limited to the hosts it's allowed for), built separately. Until it's there, this finds nothing, and a step that
// needs a sign-in says so in plain words.
let store = null;
function load() {
  if (store !== null) return store;
  try {
    store = require('./credentials.cjs');
  } catch {
    store = false;
  }
  return store;
}

/** The secret for `name`, when it's allowed for `host`; null otherwise. */
async function getCredential(name, host) {
  name = String(name || '').trim();
  host = String(host || '').toLowerCase();
  if (!name || !host) return null;
  const s = load();
  if (!s || typeof s.getCredential !== 'function') return null;
  try {
    const v = await s.getCredential(name, host);
    if (!v) return null;
    return typeof v === 'string' ? v : typeof v.value === 'string' ? v.value : null;
  } catch {
    return null;
  }
}

/**
 * The secret with how its Connection sends it: { value, kind?, headerName?, paramName? }, or null (audit H1: the
 * Connection's own kind decides where the key goes, not the step that names it).
 */
async function getConnection(name, host, opts = {}) {
  name = String(name || '').trim();
  host = String(host || '').toLowerCase();
  if (!name || !host) return null;
  const s = load();
  if (!s) return null;
  // (A "Sign in with a service" connection is renewed first when it runs out: credentials.cjs fresh(). A renewal the
  // service refuses is said in plain words, not passed off as "not set up".)
  if (typeof s.fresh === 'function') {
    try {
      const c = await s.fresh(name, host, opts);
      return c && typeof c.value === 'string' && c.value ? c : null;
    } catch (e) {
      if (e?.oauth) throw e;
      return null;
    }
  }
  try {
    if (typeof s.connection === 'function') {
      const c = await s.connection(name, host);
      return c && typeof c.value === 'string' && c.value ? c : null;
    }
  } catch {
    return null;
  }
  const value = await getCredential(name, host);
  return value ? { value } : null;
}

/** Every saved secret in a piece of text replaced by ****last4 (an error message, a log line). */
function mask(text) {
  const s = load();
  try {
    return s && typeof s.mask === 'function' ? s.mask(text) : String(text ?? '');
  } catch {
    return String(text ?? '');
  }
}

/** For tests: answer from a map instead of the store ({ [name]: { value, hosts: [...], kind?, headerName?, paramName? } }), or null to go back. */
function _setStoreForTests(fake) {
  const allowed = (c, host) => c && (c.hosts || []).some((h) => host === h || host.endsWith(`.${h}`));
  store = fake
    ? {
        getCredential: async (name, host) => (allowed(fake[name], host) ? fake[name].value : null),
        connection: async (name, host) => {
          const c = fake[name];
          if (!allowed(c, host)) return null;
          return { value: c.value, ...(c.kind ? { kind: c.kind } : {}), ...(c.headerName ? { headerName: c.headerName } : {}), ...(c.paramName ? { paramName: c.paramName } : {}) };
        },
        mask: (text) => {
          let t = String(text ?? '');
          for (const c of Object.values(fake)) if (c?.value && c.value.length >= 4) t = t.split(c.value).join(`****${c.value.slice(-4)}`);
          return t;
        }
      }
    : null;
}

/** For tests: use a real store (credentials.cjs makeStore()), or null to go back. */
function _useStoreForTests(s) {
  store = s || null;
}

module.exports = { getCredential, getConnection, mask, _setStoreForTests, _useStoreForTests };
