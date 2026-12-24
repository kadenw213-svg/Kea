// What was said in each project's chats since the project brain last looked (docs/contracts/stage11.md, section 3).
//
// The owner's ask (2026-12-24): each workspace's vault fills itself from what is discussed there (preferences, events,
// decisions) and keeps it as context. Two things do that, and neither is an AI call per message:
//   - the chat's own AI files what matters as it answers (vault_save, told to by the core prompt);
//   - what it missed is caught by the brain's next pass, which reads this: for each project, the person's own
//     messages in that project's chats and the start of each answer, kept on this PC only, apart by project, and
//     dropped as soon as a pass has read them.
// A message that holds a password, a code or a key is never written here.
//
// No Electron in here: the folder and the clock are handed in.
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const F = require('../vault/facts.cjs');

const MAX_ENTRIES = 200;
const YOU_MAX = 1500;
const KEA_MAX = 600;
const clip = (s, n) => (String(s ?? '').length > n ? `${String(s).slice(0, n - 1).trimEnd()}…` : String(s ?? ''));

/** o.dir: where it is kept (a folder in the profile). o.now(): ms. */
function createHeard(o) {
  const now = o.now || (() => Date.now());
  const fileOf = (project) => path.join(o.dir, `${crypto.createHash('sha1').update(String(project || '')).digest('hex').slice(0, 16)}.json`);
  const read = (project) => {
    try {
      const j = JSON.parse(fs.readFileSync(fileOf(project), 'utf8'));
      return j && j.project === String(project || '') && Array.isArray(j.said) ? j.said : [];
    } catch {
      return [];
    }
  };
  const write = (project, said) => {
    const f = fileOf(project);
    if (!said.length) return void fs.rmSync(f, { force: true });
    fs.mkdirSync(o.dir, { recursive: true });
    fs.writeFileSync(`${f}.tmp`, JSON.stringify({ v: 1, project: String(project || ''), said }));
    fs.renameSync(`${f}.tmp`, f);
  };
  /** One exchange in a project's chat. `you`: what the person typed themselves. → whether it was kept. */
  function note(project, { chat = '', you = '', kea = '' } = {}) {
    const mine = String(you || '').replace(/\s+/g, ' ').trim();
    // (Too short to hold anything worth keeping; or something Kea never keeps.)
    if (mine.length < 12 || F.privateReason(mine)) return false;
    const answer = F.privateReason(kea) ? '' : clip(String(kea || '').replace(/\s+/g, ' ').trim(), KEA_MAX);
    const said = read(project);
    const last = said.at(-1);
    if (last && last.chat === chat && last.you === clip(mine, YOU_MAX)) return false;
    said.push({ at: now(), chat: String(chat || ''), you: clip(mine, YOU_MAX), kea: answer });
    write(project, said.slice(-MAX_ENTRIES));
    return true;
  }
  /** The first `n` entries were read by a pass: they go. */
  const drop = (project, n) => write(project, read(project).slice(Math.max(0, n)));
  return { note, read, drop, count: (project) => read(project).length, clear: (project) => write(project, []) };
}

module.exports = { createHeard, MAX_ENTRIES };
