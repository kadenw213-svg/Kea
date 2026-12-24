// One chat (the rebuild's Stage 5): every conversation is a chat kept by project in <profile>/core/chats/
// (electron/core/chats/chats.cjs). Until now only a document's sidebar conversation was kept, in doc-chats/:
//   doc-chats/index.json            which document each conversation belongs to (path, file id, what it held)
//   doc-chats/<uuid>.json           the conversation
// Each becomes a chat about that document: core/chats/_home/<id>.jsonl and a line in core/chats/index.json, with the
// same items, the same engine session and recap (so the next message carries on as before) and the same marks that
// find the document again after it is moved. They start under Home; the first time the chats are listed, each goes
// to the workspace its document is in. doc-chats/ is then removed; the copy taken before this move stays in the
// profile's backups folder. A conversation with nothing in it, or whose file can't be read, is left out and counted.
'use strict';
const path = require('path');
const C = require('../chats/chats.cjs');

const FROM = 'doc-chats';
const TO = 'core/chats';

module.exports = {
  id: 5,
  name: 'chats',
  about: 'Each document’s kept AI conversation becomes a chat in Kea’s one list of chats.',
  touches: (ctx) => (ctx.exists(FROM) ? [FROM, TO] : []),
  run(ctx) {
    if (!ctx.exists(FROM)) return { chats: 0 };
    const old = ctx.readJson(`${FROM}/index.json`, null);
    const docs = old && old.docs && typeof old.docs === 'object' ? old.docs : {};
    const index = ctx.readJson(`${TO}/index.json`, null) || { v: 1, chats: {} };
    const have = new Set(Object.values(index.chats).map((m) => (m.about && m.about.kind === 'file' ? m.about.key : '')));
    let moved = 0;
    let skipped = 0;
    // (Oldest first, so a second conversation for one document, which should not exist, loses to the newer.)
    for (const [uuid, d] of Object.entries(docs).sort((a, b) => (a[1].at || 0) - (b[1].at || 0))) {
      const raw = ctx.readJson(`${FROM}/${uuid}.json`, null);
      const key = C.norm((d && (d.key || d.path)) || '');
      const rec = raw && typeof raw === 'object' ? C.cleanRecord(raw) : null;
      if (!rec || !key || (!rec.items.length && !rec.planSession) || have.has(key)) {
        skipped++;
        continue;
      }
      // (The same document gets the same chat id however often this is tried.)
      const id = `c${require('crypto').createHash('sha256').update(uuid).digest('hex').slice(0, 10)}`;
      const file = String(d.path || d.key);
      const name = path.win32.basename(file.replace(/\//g, '\\'));
      const { items, ...head } = rec;
      ctx.writeText(`${TO}/${C.HOME}/${id}.jsonl`, [JSON.stringify({ t: 'head', ...head }), ...items.map((item) => JSON.stringify({ t: 'item', item }))].join('\n') + '\n');
      index.chats[id] = {
        id,
        project: '',
        folder: C.HOME,
        title: C.titleFrom(items) || name,
        named: false,
        createdAt: d.at || 0,
        updatedAt: d.at || 0,
        turns: items.filter((i) => i.kind === 'user').length,
        about: { kind: 'file', key, path: file, name },
        ...(d.ino ? { ino: String(d.ino), dev: String(d.dev || '') } : {}),
        ...(d.hash ? { hash: String(d.hash) } : {}),
        ...(d.movedFrom ? { movedFrom: String(d.movedFrom) } : {})
      };
      have.add(key);
      moved++;
    }
    if (moved) ctx.writeText(`${TO}/index.json`, JSON.stringify(index));
    ctx.remove(FROM);
    return { chats: moved, ...(skipped ? { skipped } : {}) };
  }
};
