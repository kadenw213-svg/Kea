// The office stress test (office.mjs, 2026-12-09): everything the pipeline builder check bundles, plus the AI presets'
// prompts (as Kea sends them) and the sidebar's system prompt, for the plan-route probe and the preset accuracy checks.
export * from './pipelineEntry';
export { writePrompt, summarizePrompt, extractPrompt, classifyPrompt, sourceOf, FROM_OUTSIDE, fitFields, pickClass, jsonIn } from '../../packs/pipelines/lib/aiPresets';
export { guidelinesPrompt } from '../../packs/pipelines/lib/guidelineSpecs';
