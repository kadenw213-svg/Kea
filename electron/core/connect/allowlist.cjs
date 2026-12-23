// Pipelines (web blocks): a step's "Allowed sites" list. Each entry is a domain or an exact host, matched the way the
// class-site rules match a school (core/logins/sitePolicy.cjs): "reddit.com" allows reddit.com and every host under it;
// "old.reddit.com" allows that host (and hosts under it) only; a platform many people share ("substack.com",
// "blogspot.com", "github.io", "google.com") can't be allowed whole, only one person's own host on it
// ("someone.substack.com"). An address by its numbers (a test server) matches only itself. Pure.
const { registrableDomain } = require('../logins/sitePolicy.cjs');

// Platforms where a whole domain is many unrelated people's sites (the Public Suffix List's private section covers
// blogspot.com, github.io and the like: registrableDomain gives '' for those).
const SHARED = new Set(['google.com', 'microsoft.com', 'substack.com', 'medium.com', 'wordpress.com', 'tumblr.com', 'wixsite.com', 'squarespace.com', 'notion.site', 'instructure.com', 'amazonaws.com', 'cloudfront.net', 'azurewebsites.net', 'herokuapp.com', 'vercel.app', 'netlify.app', 'pages.dev', 'workers.dev', 'firebaseapp.com', 'web.app', 'sharepoint.com', 'dropbox.com', 'googleusercontent.com']);
const isIp = (h) => /^\d{1,3}(\.\d{1,3}){3}$/.test(h) || h.includes(':');

/**
 * Read the list (text with one entry per line or comma, or an array) into rules. Returns { rules: [{ host, whole }],
 * problems: [plain words] }. An entry may be a full address; only its host counts (and its port, for a test server).
 */
function parseAllowlist(list) {
  const raw = (Array.isArray(list) ? list : String(list || '').split(/[\n,;]+/)).map((x) => String(x || '').trim()).filter(Boolean);
  const rules = [];
  const problems = [];
  for (const entry of raw) {
    let host = entry.toLowerCase().replace(/^\*\./, '');
    try {
      if (/^[a-z]+:\/\//.test(host)) host = new URL(host).host;
    } catch {}
    host = host.replace(/\/.*$/, '').replace(/\.$/, '');
    const bare = host.replace(/:\d+$/, '').replace(/^\[|\]$/g, '');
    if (!bare || /[^a-z0-9.\-:[\]]/.test(host)) {
      problems.push(`“${entry}” isn’t a site name.`);
      continue;
    }
    if (isIp(bare) || bare === 'localhost') {
      rules.push({ host, whole: false, exact: true });
      continue;
    }
    const domain = registrableDomain(bare);
    if (!domain) {
      problems.push(`“${entry}” is a whole platform many people share (like blogspot.com), so it can’t be allowed whole. Name the one site on it instead (like someone.blogspot.com).`);
      continue;
    }
    if (domain === bare && SHARED.has(domain)) {
      rules.push({ host: bare, whole: false, exact: true });
      continue;
    }
    rules.push({ host: bare, whole: true, exact: false });
  }
  return { rules, problems };
}

/** Whether an address is on one of the allowed sites. */
function siteAllowed(url, rules) {
  let u;
  try {
    u = new URL(String(url || ''));
  } catch {
    return false;
  }
  if (!/^https?:$/.test(u.protocol)) return false;
  const host = u.hostname.toLowerCase().replace(/\.$/, '').replace(/^\[|\]$/g, '');
  const withPort = u.port ? `${host}:${u.port}` : host;
  return (rules || []).some((r) => {
    if (r.exact) return r.host === withPort || r.host === host || (!isIp(host) && r.host === host.replace(/^www\./, ''));
    return host === r.host || host.endsWith(`.${r.host}`);
  });
}

module.exports = { parseAllowlist, siteAllowed };
