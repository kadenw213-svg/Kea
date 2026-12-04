// Pipelines (web blocks): how a web step gets a saved sign-in (an API key, a token) for a request, in the main
// process only. The window never sees the value: a step names the credential, and the request is signed here.
//
// The interface (all a web step needs):
//   getCredential(name, host) -> Promise<string | { value: string } | null>
// It returns the secret only when a credential with that name exists AND is allowed for that host; otherwise null.
//
// The store itself is electron/credentials.cjs (safeStorage-encrypted, values never read by the renderer, each one
// limited to the hosts it's allowed for), built separately. Until it's there, this finds nothing, and a step that
// needs a sign-in says so in plain words.
let store = null;
function load() {
  if (store !== null) return store;
  try {
    store = require('../credentials.cjs');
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

/** For tests: answer from a map instead of the store ({ [name]: { value, hosts: [...] } }), or null to go back. */
function _setStoreForTests(fake) {
  store = fake
    ? {
        getCredential: async (name, host) => {
          const c = fake[name];
          return c && (c.hosts || []).some((h) => host === h || host.endsWith(`.${h}`)) ? c.value : null;
        }
      }
    : null;
}

module.exports = { getCredential, _setStoreForTests };
