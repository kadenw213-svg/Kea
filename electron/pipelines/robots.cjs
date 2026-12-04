// Pipelines (web blocks): robots.txt, read the way Google documents it (RFC 9309): the group for the most specific
// user agent that matches ("Kea", else "*"), the longest matching rule wins, Allow wins a tie, "*" and "$" in paths,
// and Crawl-delay (not in the RFC, but sites use it to ask for slower reading, so Kea honours it). Pure: tests feed it
// text. The per-host cache (a day) lives in web.cjs.

/** Parse robots.txt into groups: [{ agents: [...], rules: [{ allow, path }], delay }]. */
function parseRobots(text) {
  const groups = [];
  let cur = null;
  let lastWasAgent = false;
  for (const raw of String(text || '').split(/\r?\n|\r/)) {
    const line = raw.replace(/#.*$/, '').trim();
    if (!line) continue;
    const m = /^([A-Za-z-]+)\s*:\s*(.*)$/.exec(line);
    if (!m) continue;
    const key = m[1].toLowerCase();
    const val = m[2].trim();
    if (key === 'user-agent') {
      if (!cur || !lastWasAgent) {
        cur = { agents: [], rules: [], delay: null };
        groups.push(cur);
      }
      cur.agents.push(val.toLowerCase());
      lastWasAgent = true;
      continue;
    }
    lastWasAgent = false;
    if (!cur) continue;
    if (key === 'allow' || key === 'disallow') {
      // (An empty Disallow allows everything: it's no rule.)
      if (val || key === 'allow') cur.rules.push({ allow: key === 'allow', path: val });
    } else if (key === 'crawl-delay') {
      const d = Number(val);
      if (Number.isFinite(d) && d >= 0) cur.delay = d;
    }
  }
  return groups;
}

/** The groups that apply to this agent: the most specific name match, else "*". */
function groupsFor(groups, agent = 'kea') {
  const a = String(agent).toLowerCase();
  const named = groups.filter((g) => g.agents.some((x) => x !== '*' && a.startsWith(x.replace(/\/.*$/, ''))));
  if (named.length) return named;
  return groups.filter((g) => g.agents.includes('*'));
}

/** How many characters of `path` a rule pattern matches (-1: no match). "*" is any run; "$" ends it. */
function ruleMatch(pattern, path) {
  if (!pattern) return -1;
  let p = pattern;
  let anchored = false;
  if (p.endsWith('$')) {
    anchored = true;
    p = p.slice(0, -1);
  }
  // Compare percent-encoding the same way on both sides.
  const norm = (s) => {
    try {
      return encodeURI(decodeURI(s));
    } catch {
      return s;
    }
  };
  const re = new RegExp(`^${norm(p).split('*').map((x) => x.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*')}${anchored ? '$' : ''}`);
  return re.test(norm(path)) ? pattern.length : -1;
}

/**
 * Whether `url` may be read, and the crawl delay in seconds (or null). With no rules for this agent: allowed.
 * /robots.txt itself is always allowed.
 */
function robotsAllows(groups, url, agent = 'kea') {
  let u;
  try {
    u = new URL(url);
  } catch {
    return { allowed: false, delay: null };
  }
  const path = `${u.pathname || '/'}${u.search || ''}`;
  if (u.pathname === '/robots.txt') return { allowed: true, delay: null };
  const mine = groupsFor(groups, agent);
  let best = null;
  for (const g of mine)
    for (const r of g.rules) {
      const n = ruleMatch(r.path, path);
      if (n < 0) continue;
      if (!best || n > best.n || (n === best.n && r.allow && !best.allow)) best = { n, allow: r.allow, path: r.path };
    }
  const delays = mine.map((g) => g.delay).filter((d) => d !== null);
  return { allowed: !best || best.allow, delay: delays.length ? Math.max(...delays) : null, rule: best ? `${best.allow ? 'Allow' : 'Disallow'}: ${best.path}` : null };
}

module.exports = { parseRobots, robotsAllows, groupsFor };
