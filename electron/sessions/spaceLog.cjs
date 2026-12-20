// A space's session log (Kea 0.184): when a Claude Code session in a space's folder finishes a message, Kea writes a
// short note about it into the space, `<space>\.kea\log\<session id>.md`. No AI call. Each note has what was asked,
// how it ended and the files it changed. One file per session, so two PCs never write the same file, and Kea cloud
// carries the notes to every PC. A new session in the space starts with the latest notes listed in its brief
// (src/lib/projectBrief.ts), and reads a whole note with its own Read tool when it needs it. So work picks up with
// its context on any PC, days later, without resuming a big transcript.
// - A pipeline's "Ask Claude Code" step gets a note without the model's words (its prompt can carry outside text,
//   which must never reach later sessions: electron/sessions/live.cjs).
// - At most NOTE_MAX characters a note, and the newest KEEP notes are kept.
'use strict';
const fs = require('fs');
const path = require('path');

const NOTE_MAX = 4000;
const KEEP = 200;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const logDir = (space) => path.join(space, '.kea', 'log');
const clip = (s, n) => {
  const t = String(s || '').replace(/\r/g, '').trim();
  return t.length > n ? `${t.slice(0, n).trimEnd()}…` : t;
};
const oneLine = (s, n) => clip(String(s || '').replace(/\s+/g, ' '), n);

/**
 * The note for one session. `t` is transcripts.readClaude's result ({ title, messages, files }). `kind`: 'chat',
 * 'background' or 'pipeline'. `folder`: where it worked (file paths are shown relative to the space).
 */
function noteOf({ id, name, kind = 'chat', pc = '', when = new Date(), space, t }) {
  const msgs = (t && t.messages) || [];
  const asks = msgs.filter((m) => m.role === 'user' && m.text);
  const answers = msgs.filter((m) => m.role === 'assistant' && m.text);
  const title = oneLine(name || (t && t.title) || (asks[0] && asks[0].text) || 'Session', 90);
  const day = new Date(when).toISOString().slice(0, 16).replace('T', ' ');
  const rel = (p) => {
    const r = space ? path.relative(space, path.resolve(space, p)) : p;
    return r && !r.startsWith('..') ? r.replace(/\\/g, '/') : p;
  };
  const files = ((t && t.files) || []).slice(0, 20).map((f) => `- ${rel(f.path)}`);
  const lines = [`# ${title}`, `${day} · ${kind === 'pipeline' ? 'pipeline step' : kind === 'background' ? 'background agent' : 'chat'}${pc ? ` · ${oneLine(pc, 40)}` : ''} · session ${id}`, ''];
  if (kind === 'pipeline') lines.push('A pipeline’s step ran Claude Code here. (What it said isn’t kept, by design.)');
  else {
    if (asks[0]) lines.push('## Asked first', clip(asks[0].text, 700), '');
    if (asks.length > 1) lines.push('## Asked last', clip(asks[asks.length - 1].text, 500), '');
    if (answers.length) lines.push('## Where it ended', clip(answers[answers.length - 1].text, 1600), '');
    lines.push(`(${asks.length} message${asks.length === 1 ? '' : 's'} from the person.)`);
  }
  if (files.length) lines.push('', '## Files changed', ...files);
  return clip(lines.join('\n'), NOTE_MAX) + '\n';
}

/** Write a session's note into the space, and keep only the newest KEEP. Returns the note's path. */
function write(space, id, note) {
  if (!UUID.test(String(id))) throw new Error('Not a session id.');
  const d = logDir(space);
  fs.mkdirSync(d, { recursive: true });
  const file = path.join(d, `${id}.md`);
  if (fs.existsSync(file) && fs.readFileSync(file, 'utf8') === note) return file;
  fs.writeFileSync(file, note);
  const all = list(space, Infinity);
  for (const old of all.slice(KEEP))
    try {
      fs.rmSync(old.file, { force: true });
    } catch {}
  return file;
}

/** The space's notes, newest first: [{ id, title, when, file }]. */
function list(space, n = 5) {
  const d = logDir(space);
  let names = [];
  try {
    names = fs.readdirSync(d).filter((f) => /\.md$/i.test(f) && UUID.test(f.slice(0, -3)));
  } catch {
    return [];
  }
  const out = [];
  for (const f of names) {
    const file = path.join(d, f);
    try {
      const st = fs.statSync(file);
      const head = fs.readFileSync(file, 'utf8').slice(0, 400).split('\n');
      out.push({ id: f.slice(0, -3), title: (head[0] || '').replace(/^#\s*/, '').trim(), when: st.mtimeMs, file });
    } catch {}
  }
  out.sort((a, b) => b.when - a.when);
  return out.slice(0, n);
}

module.exports = { noteOf, write, list, logDir, NOTE_MAX, KEEP };
