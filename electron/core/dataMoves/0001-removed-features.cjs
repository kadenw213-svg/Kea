// The product audit tab and the Encyclopedia were removed. What they kept in the profile goes with them: their
// settings, and the audit tab's folder (its specs list, findings and plans). The copy taken before this move stays in
// the profile's backups folder.
'use strict';

const GONE = (key) => key === 'audit.enabled' || key.startsWith('lookup.');
const SETTINGS = ['settings.json', 'settings.json.bak'];

module.exports = {
  id: 1,
  name: 'removed-features',
  about: 'Removes the settings of the product audit tab and the Encyclopedia, and the audit tab’s folder.',
  touches: () => [...SETTINGS, 'audit'],
  run(ctx) {
    const removed = [];
    for (const file of SETTINGS) {
      const values = ctx.readJson(file, null);
      if (!values || typeof values !== 'object' || Array.isArray(values)) continue;
      const keys = Object.keys(values).filter(GONE);
      if (!keys.length) continue;
      for (const k of keys) delete values[k];
      ctx.writeJson(file, values);
      if (file === SETTINGS[0]) removed.push(...keys);
    }
    const audit = ctx.exists('audit');
    if (audit) ctx.remove('audit');
    return { settings: removed.sort(), auditFolder: audit };
  }
};
