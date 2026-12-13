// Research agents for pipelines (Kea 0.167, owner 2026-12-13): the sidebar planning a pipeline can start a deep research
// run ("how top creators keep viewers watching", "which TikTok Shop products sell") that writes a cited report and a
// short digest beside the pipeline: <pipeline>.kearesearch\<slug>\report.md, digest.md, status.json. The report opens
// as a normal document; the sidebar reads the digest, and one section at a time, so later turns stay cheap.
//
// Only on the person's own Claude subscription (Claude Code, the plan route): a run uses a large share of their plan's
// limits, and Kea's own AI never pays for one (owner: "disable them unless Kea is running on your own Claude
// subscription"). Claude Code runs it with web search and its Task tool (parallel sub-agents), reading and writing only
// inside the run's folder. Its usage is recorded for KeaC as "pipeline:research" (memory track-every-ai-tool).
// The window asks over 'pipelines:biz' ("research.start" …, biz.cjs).
'use strict';
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const SKILL = path.join(__dirname, 'research-skill.md');
const MAX_RUNS = 2;
const MAX_MS = 90 * 60e3;
const running = new Map(); // dir -> { child, timer }

const stemOf = (file) => String(file || '').replace(/\.keaflow$/i, '');
const slugify = (s) =>
  String(s || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48) || 'research';
const rootOf = (pipelinePath) => {
  const p = path.resolve(String(pipelinePath || ''));
  if (!/\.keaflow$/i.test(p) || !fs.existsSync(p)) throw new Error('Save the pipeline first: research reports are kept beside it.');
  return `${stemOf(p)}.kearesearch`;
};
const readJson = (f, d) => {
  try {
    return JSON.parse(fs.readFileSync(f, 'utf8'));
  } catch {
    return d;
  }
};
const writeJson = (f, v) => fs.writeFileSync(f, JSON.stringify(v, null, 1));

/** Whether research runs are on: the person's own Claude subscription is the AI (Settings → AI). */
function available() {
  const provider = String(require('../settings.cjs').get('assistant.provider', 'kea') || 'kea');
  if (provider !== 'plan') return { ok: false, why: 'Research runs need Kea on your own Claude subscription (Settings → AI → Which AI: your Claude plan). They use a large share of a plan’s limits, so Kea’s own AI doesn’t run them.' };
  return { ok: true };
}

/** The prompt for a run (pure, tested). */
function promptOf({ topic, angles = [], brief = '', pipeline = '' }) {
  return [
    `# Research brief`,
    `Topic: ${String(topic || '').slice(0, 300)}`,
    pipeline ? `For the pipeline: ${String(pipeline).slice(0, 120)}` : '',
    angles.length ? `Angles to cover (add any the decision needs):\n${angles.map((a) => `- ${String(a).slice(0, 300)}`).join('\n')}` : '',
    brief ? `What the person wants to find out and why (from their conversation):\n${String(brief).slice(0, 4000)}` : '',
    `Today is ${new Date().toISOString().slice(0, 10)}. Write report.md and digest.md in the current folder.`
  ]
    .filter(Boolean)
    .join('\n\n');
}

/** The claude command line for a run (pure, tested): web, sub-agents, and files only in its own folder. */
function argsOf(prompt, system) {
  const tools = 'WebSearch,WebFetch,Task,Read,Write,Edit,Glob,Grep';
  const allowed = 'WebSearch,WebFetch,Task,Read(./**),Write(./**),Edit(./**),Glob(./**),Grep(./**)';
  return ['-p', prompt, '--output-format', 'stream-json', '--verbose', '--strict-mcp-config', '--tools', tools, '--allowedTools', allowed, '--permission-mode', 'dontAsk', '--setting-sources', 'project', '--no-session-persistence', '--append-system-prompt', system];
}

/** Every report of a pipeline: [{ slug, topic, status, startedAt, endedAt, error, digest }] (newest first). */
function list(pipelinePath) {
  let root;
  try {
    root = rootOf(pipelinePath);
  } catch {
    return [];
  }
  let names = [];
  try {
    names = fs.readdirSync(root, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name);
  } catch {
    return [];
  }
  return names
    .map((slug) => {
      const dir = path.join(root, slug);
      const st = readJson(path.join(dir, 'status.json'), {});
      const has = fs.existsSync(path.join(dir, 'report.md'));
      const status = running.has(dir) ? 'running' : st.status === 'running' ? (has ? 'done' : 'stopped') : st.status || (has ? 'done' : 'stopped');
      let digest = '';
      try {
        digest = fs.readFileSync(path.join(dir, 'digest.md'), 'utf8').slice(0, 3000);
      } catch {}
      return { slug, topic: st.topic || slug, status, startedAt: st.startedAt || '', endedAt: st.endedAt || '', error: st.error || '', digest, report: has ? path.join(dir, 'report.md') : '' };
    })
    .sort((a, b) => String(b.startedAt).localeCompare(String(a.startedAt)));
}

/** One section of a report ("## heading" contains `section`), or its digest when no section is named. */
function read(pipelinePath, slug, section = '') {
  const dir = path.join(rootOf(pipelinePath), slugify(slug));
  const file = path.join(dir, section ? 'report.md' : 'digest.md');
  let text = '';
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch {
    throw new Error(section ? 'That report isn’t written yet.' : 'That report has no digest yet: it may still be running.');
  }
  if (!section) return text.slice(0, 4000);
  const parts = text.split(/^(?=##\s)/m);
  const want = String(section).toLowerCase();
  const hit = parts.find((p) => p.split('\n')[0].toLowerCase().includes(want));
  if (!hit) return `No section matching “${section}”. Sections: ${parts.map((p) => p.split('\n')[0].replace(/^#+\s*/, '')).filter(Boolean).join(' · ')}`;
  return hit.slice(0, 12000);
}

/** Start a run. Returns { slug } at once; the run goes on in the background. */
async function start(pipelinePath, { topic, angles = [], brief = '', pipeline = '' } = {}) {
  const ok = available();
  if (!ok.ok) throw new Error(ok.why);
  if (!String(topic || '').trim()) throw new Error('Say what to research.');
  if ([...running.keys()].length >= MAX_RUNS) throw new Error(`${MAX_RUNS} research runs are already going. Wait for one to finish, or stop one.`);
  const root = rootOf(pipelinePath);
  let slug = slugify(topic);
  for (let i = 2; fs.existsSync(path.join(root, slug)) && i < 100; i++) slug = `${slugify(topic).slice(0, 44)}-${i}`;
  const dir = path.join(root, slug);
  fs.mkdirSync(dir, { recursive: true });
  const claude = await require('../assistantPlan.cjs').findClaude();
  if (!claude) throw new Error('Claude Code isn’t installed on this PC yet. Send one message in the sidebar on your Claude plan first; Kea sets it up.');
  const status = { topic: String(topic).slice(0, 200), angles: angles.slice(0, 10).map((a) => String(a).slice(0, 200)), status: 'running', startedAt: new Date().toISOString() };
  writeJson(path.join(dir, 'status.json'), status);
  const system = fs.readFileSync(SKILL, 'utf8');
  const { planEnv } = require('../assistantPlan.cjs');
  // (findClaude gives the program, or under test a stand-in: [program, ...its first arguments].)
  const [cmd, ...pre] = Array.isArray(claude) ? claude : [claude];
  const child = spawn(cmd, [...pre, ...argsOf(promptOf({ topic, angles, brief, pipeline }), system)], { cwd: dir, windowsHide: true, env: { ...planEnv(), ENABLE_CLAUDEAI_MCP_SERVERS: 'false' } });
  let buf = '';
  let result = null;
  const tools = [];
  child.stdout.on('data', (d) => {
    buf += d.toString();
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (!line) continue;
      try {
        const ev = JSON.parse(line);
        if (ev.type === 'result') result = ev;
        if (ev.type === 'assistant') for (const b of ev.message?.content || []) if (b.type === 'tool_use') tools.push(b.name);
      } catch {}
    }
  });
  let err = '';
  child.stderr.on('data', (d) => (err = (err + d.toString()).slice(-2000)));
  const timer = setTimeout(() => {
    try {
      child.kill();
    } catch {}
  }, MAX_MS);
  running.set(dir, { child, timer });
  child.on('exit', (code) => {
    clearTimeout(timer);
    const stopped = running.get(dir)?.stopped;
    running.delete(dir);
    const done = fs.existsSync(path.join(dir, 'report.md'));
    const st = { ...status, status: done ? 'done' : stopped ? 'stopped' : 'failed', endedAt: new Date().toISOString(), ...(done || stopped ? {} : { error: require('../assistantPlan.cjs').explain(err || result?.result || `Claude Code stopped (${code}).`) }) };
    writeJson(path.join(dir, 'status.json'), st);
    // (Its usage, for the Usage menu and KeaC's research: "pipeline:research", one conversation per run.)
    if (result)
      try {
        require('../usageTally.cjs').recordResult('pipeline:research', result, tools, 'claude-opus-5-5', { kind: 'pipeline', feature: 'pipeline:research', reason: 'research run', conv: `pipe-research-${slug}` });
      } catch {}
  });
  return { slug, dir };
}

function stop(pipelinePath, slug) {
  const dir = path.join(rootOf(pipelinePath), slugify(slug));
  const r = running.get(dir);
  if (!r) return false;
  r.stopped = true;
  try {
    r.child.kill();
  } catch {}
  return true;
}

async function handle(op, a = {}) {
  switch (op) {
    case 'available':
      return available();
    case 'start':
      return start(a.path, { topic: a.topic, angles: Array.isArray(a.angles) ? a.angles : [], brief: a.brief, pipeline: a.pipeline });
    case 'list':
      return list(a.path);
    case 'read':
      return read(a.path, a.slug, a.section);
    case 'stop':
      return stop(a.path, a.slug);
    default:
      throw new Error(`Unknown research operation “${op}”.`);
  }
}

module.exports = { handle, available, list, read, start, stop, _test: { promptOf, argsOf, slugify } };
