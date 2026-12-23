// What is left of the whole-lesson prompt of Kea 0.172 to 0.176 (`lesson-2026-12-d`). Lessons are taught live since
// Kea 0.179 (chunks.cjs, chunkPrompt.cjs): the whole-lesson prompt, its revision and the "Your questions" note are
// gone with the writer that used them. Kept here:
//   - PROMPT_ID: the id whole lessons were saved under, so the saved ones can still be read (lesson.cjs wholeLesson);
//   - PLAN_NOTE: the line that asks for JSON on the person's own Claude plan, which has no structured output;
//   - SHAPES: the small helpers the teaching schema is built with (chunkPrompt.cjs).
const PROMPT_ID = 'lesson-2026-12-d';

const text = { type: 'string' };
const list = (items) => ({ type: 'array', items });
const obj = (properties) => ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false });

// (The person's own Claude plan runs through Claude Code, which has no structured output: the shape is asked for.)
const PLAN_NOTE = '\n\nReply with only the one JSON object, nothing before or after it, with every field named in your instructions (an unused text field is "", an unused list is [], an unused number is 0).';

module.exports = { PROMPT_ID, PLAN_NOTE, SHAPES: { obj, list, text } };
