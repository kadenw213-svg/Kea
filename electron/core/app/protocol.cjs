// The app:// address Kea's window is served from: the built page (dist), downloaded voice-typing and AI models from
// the user's data folder, and the headers that lock the page down.
const { protocol, net } = require('electron');
const path = require('path');
const fs = require('fs');
const { pathToFileURL } = require('url');
const { DIST } = require('./dev.cjs');

/** Before the app is ready: app:// and the editors' media address are standard, secure schemes. */
function registerSchemes() {
  protocol.registerSchemesAsPrivileged([
    { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } },
    require('../../editors/media.cjs').SCHEME
  ]);
}

function register() {
  protocol.handle('app', async (request) => {
    const url = new URL(request.url);
    let rel = decodeURIComponent(url.pathname);
    if (rel === '/' || rel === '') rel = '/index.html';
    // An empty page (for moving browser storage between addresses: window.cjs moveStorage).
    if (rel === '/__blank') return new Response('<!doctype html><title></title>', { headers: { 'Content-Type': 'text/html' } });
    // Downloaded voice-typing models live in the user's data folder, not inside the app.
    // Cross-origin isolation lets WebAssembly use several CPU cores (voice typing, OCR). "credentialless"
    // doesn't block anything Kea loads; every file comes from the app itself.
    const isoHeaders = (res, extra = {}) => {
      const headers = new Headers(res.headers);
      headers.set('Cross-Origin-Opener-Policy', 'same-origin');
      headers.set('Cross-Origin-Embedder-Policy', 'credentialless');
      headers.set('Cross-Origin-Resource-Policy', 'same-origin');
      for (const [k, v] of Object.entries(extra)) headers.set(k, v);
      return headers;
    };
    const isolated = (res, extra) => new Response(res.body, { status: res.status, headers: isoHeaders(res, extra) });
    if (rel.startsWith('/__speech/')) {
      const p = require('../../editors/speech.cjs').resolveServed(rel.slice('/__speech/'.length));
      if (!p || !fs.existsSync(p)) return new Response('Not found', { status: 404 });
      return isolated(await net.fetch(pathToFileURL(p).toString()));
    }
    if (rel.startsWith('/__aimodels/')) {
      const p = require('../../editors/models.cjs').resolveServed(rel.slice('/__aimodels/'.length));
      if (!p || !fs.existsSync(p)) return new Response('Not found', { status: 404 });
      return isolated(await net.fetch(pathToFileURL(p).toString()));
    }
    const filePath = path.normalize(path.join(DIST, rel));
    if (!filePath.startsWith(DIST)) return new Response('Forbidden', { status: 403 });
    const res = await net.fetch(pathToFileURL(filePath).toString());
    // WebAssembly (the offline grammar checker) must be served with its proper type.
    if (filePath.endsWith('.wasm')) return isolated(res, { 'Content-Type': 'application/wasm' });
    if (!filePath.endsWith('.html')) return isolated(res);
    // Lock the renderer down: only our own code, no remote content.
    const headers = isoHeaders(res);
    headers.set(
      'Content-Security-Policy',
      "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: kea-media:; media-src 'self' data: blob: kea-media:; font-src 'self' data:; worker-src 'self' blob:; connect-src 'self' data: blob: kea-media:; object-src 'none'; base-uri 'none'"
    );
    return new Response(res.body, { status: res.status, headers });
  });
}

module.exports = { registerSchemes, register };
