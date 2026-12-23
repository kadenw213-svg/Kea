// What the pipeline builder check (pipelines.mjs) needs from Kea's own source: the pipeline AI's real tools, guide and
// checks, the engine with every step's run function (for test runs), the sidebar's system prompt, the funnel, and the
// ask_person tool's schema. Bundled by pipelines.mjs with everything outside src/lib/pipelines stubbed.
export * from '../../src/lib/pipelines/pure';
export * from '../../src/lib/pipelines/aiTools';
export * from '../../src/lib/pipelines/builderCheck';
import '../../src/lib/pipelines/nodes/index';
export { TEMPLATES } from '../../src/lib/pipelines/format';
export { searchTemplates, templatesFor } from '../../src/lib/pipelines/templates';
export { skillBuildPrompt } from '../../src/lib/pipelines/skillImport';
export { route } from '../../src/lib/funnel';
export { askTool } from '../../src/lib/askPerson';
// The sidebar's system prompt, from the same files in the same order as src/lib/assistant.ts.
import core from '../../src/lib/guidelines/core.md?raw';
import writing from '../../src/lib/guidelines/writing.md?raw';
import academic from '../../packs/school/prompts/academic.md?raw';
import classes from '../../packs/school/prompts/classes.md?raw';
import documents from '../../src/lib/guidelines/documents.md?raw';
import design from '../../src/lib/guidelines/design.md?raw';
import memory from '../../src/lib/guidelines/memory.md?raw';
import notesGuide from '../../src/lib/guidelines/notes.md?raw';
export const SYSTEM = [core, writing, academic, classes, documents, design, memory, notesGuide].map((t) => t.trim()).join('\n\n');
