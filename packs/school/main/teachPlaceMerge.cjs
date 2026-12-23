// Two copies of teach-place.json (teachPlace.cjs) as one. On its own, with nothing required, because the phone app
// bundles it with the study merge rules (studyMerge.cjs; mobile/src/data/study.ts).
'use strict';

/**
 * Two computers' copies of the file as one: per lesson, the copy saved last. Pure. { merged, changed } (`changed`:
 * `base` gained something).
 */
function merge(base, other) {
  const merged = { ...(base && typeof base === 'object' ? base : {}) };
  let changed = false;
  for (const [k, e] of Object.entries(other && typeof other === 'object' ? other : {})) {
    if (!e || typeof e !== 'object' || !e.sections) continue;
    if (!merged[k] || String(e.at || '') > String(merged[k].at || '')) {
      if (JSON.stringify(e) !== JSON.stringify(merged[k])) changed = true;
      merged[k] = e;
    }
  }
  return { merged, changed };
}

module.exports = { merge };
