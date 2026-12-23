// What the AI quality check needs from Kea's own source: the sidebar's real tool definitions for a document and the
// funnel. Bundled by scripts/ai-eval/bundle.mjs with everything outside the allowlist stubbed.
import { toolsFor } from '../../src/lib/editorTools';
import { docTools } from '../../src/editors/doc/aiTools';
import { docReviewTools } from '../../src/editors/doc/aiReview';
import { docNotesTools } from '../../src/lib/docNotes';
// The sidebar's system prompt, from the same files in the same order as src/lib/assistant.ts (a test checks the order).
import core from '../../src/lib/guidelines/core.md?raw';
import writing from '../../src/lib/guidelines/writing.md?raw';
import academic from '../../packs/school/prompts/academic.md?raw';
import classes from '../../packs/school/prompts/classes.md?raw';
import documents from '../../src/lib/guidelines/documents.md?raw';
import design from '../../src/lib/guidelines/design.md?raw';
import memory from '../../src/lib/guidelines/memory.md?raw';
import notesGuide from '../../src/lib/guidelines/notes.md?raw';
export const SYSTEM = [core, writing, academic, classes, documents, design, memory, notesGuide].map((t) => t.trim()).join('\n\n');
export { route, routeFor, QUICK_MODEL, STANDARD_MODEL } from '../../src/lib/funnel';

/** The tools the sidebar offers on an open document, with `hooks` as the editor. */
export function docToolList(hooks: any) {
  const meta = { get: () => ({ comments: [], sources: [], citationStyle: 'apa' }), set: () => {} };
  const own = [...docTools(() => null as any, meta as any, () => ({ from: 0, to: 0 })), ...docReviewTools(() => null as any, meta as any)];
  return [...toolsFor({ ...hooks, tools: own } as any, undefined), ...docNotesTools('eval')];
}
