// Pipelines: the "When another pipeline fails" trigger's rules (Kea 0.138, gap audit #27). Pure, so the tests check them
// directly; the trigger service (pipelineTriggers.cjs) fires the matching triggers when the page reports a failed run.
//
// The rules:
// - a pipeline never starts from its own failure;
// - a run that a failure trigger started never starts another one when it fails (no chains of failure pipelines);
// - "Which pipelines": any other pipeline, or one chosen (by its file, else by its name);
// - only runs a trigger started (nobody was watching those), unless "Also when a run you started yourself fails" is on;
// - a test run never counts.
'use strict';
const path = require('path');

const norm = (p) => (p ? path.resolve(String(p)).toLowerCase() : '');
/** A pipeline's name from its place: its folder's name (given the folder, or the pipeline.keapipe in it). */
const baseName = (p) => path.basename(String(p || '').replace(/[\\/]pipeline\.keapipe$/i, '')).toLowerCase();

/**
 * Should a "pipeline-failed" trigger in the pipeline at `own` fire for this failure? `info`: { path, name, trigger,
 * triggered, dry }. `config`: the trigger step's settings { watch: 'any' | 'one', pipeline, manual }.
 */
function matches(config = {}, info = {}, own = '') {
  if (!info || info.dry) return false;
  if (info.trigger === 'pipeline-failed' || info.trigger === 'another pipeline failing') return false;
  if (own && norm(own) === norm(info.path)) return false;
  if (!info.triggered && !config.manual) return false;
  if (config.watch === 'one') {
    const want = String(config.pipeline || '').trim();
    if (!want) return false;
    const w = want.toLowerCase();
    return (info.path && (norm(want) === norm(info.path) || baseName(want) === baseName(info.path))) || String(info.name || '').toLowerCase() === w;
  }
  return true;
}

/** The item a failure trigger starts its pipeline with. */
function itemOf(info = {}, now = new Date()) {
  return {
    json: {
      pipeline: String(info.name || baseName(info.path) || 'A pipeline'),
      path: String(info.path || ''),
      step: String(info.step || ''),
      error: String(info.error || 'It stopped with an error.').slice(0, 2000),
      failedAt: info.at || now.toISOString(),
      startedBy: String(info.trigger || (info.triggered ? 'a trigger' : 'you')),
      runId: String(info.runId || '')
    }
  };
}

module.exports = { matches, itemOf };
