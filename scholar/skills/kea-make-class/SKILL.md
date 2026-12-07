---
name: kea-make-class
description: Build a whole self-study class on a topic the student chose ("Make your own class" in Kea): chapters in the order they build on each other, each with objectives, key terms, section headings, a short summary, real open readings, and chapter notes the student reads in Kea. Kea saves it as one of the student's classes and writes the question banks itself afterwards.
user-invocable: true
---

# /kea-make-class: a whole class from a topic

> **In Kea:** this run is unattended: never ask, never wait. Kea has written everything the student asked for into
> the brief. It runs on the student's own AI, for the student only.

Arguments: `$ARGUMENTS` = Kea's brief (`data/own-class/<id>/brief.md`), optionally followed by `resume`.

The brief gives the topic, the student's level, the student's own notes or outline (when they pasted one), the length
(weeks, or self-paced), the pacing (hours a week), how many chapters, how long each chapter's notes are, and **which
part is still to write**: the outline, the notes of some chapters, or both. On `resume`, look at what already exists
in the class folder and write only what's missing.

This is a study class the student asked for, written by AI. It is never presented as an instructor's material or as a
certification. Write in plain, specific words at the student's level. Kea writes the practice questions later, from
what you write here, so the objectives and key terms must be complete and testable.

## 1. The outline

The whole class, in genuine prerequisite order: what a well-built course on this topic, at this level, teaches
first comes first, and every chapter builds on the ones before it. When the student pasted notes or an outline,
follow it: keep their order and topics, fill the gaps a real course would cover, and leave out nothing they listed.

Write exactly the number of chapters the brief asks for (one or two more or fewer only when the subject truly can't be
split that way). For every chapter:

- **title**: short and specific ("Linear Independence and Span", never "More Vectors").
- **summary**: two or three plain sentences: what the chapter teaches and why it matters in this class.
- **sections**: 3 to 8 section headings, in teaching order, numbered like a textbook ("3.1 The Determinant").
- **objectives**: 6 to 12, in learning order, each building on the last. Each is one concrete, teachable, checkable
  goal that names the concept or skill and the depth expected ("Compute the determinant of a 3×3 matrix by cofactor
  expansion", never "Understand determinants"). Include the core concepts and how they connect; for quantitative
  subjects, the procedures to carry out; the standard misconceptions or edge cases worth teaching outright. **From
  Chapter 2 on, the first objective names the link to an earlier chapter** ("Recall matrix multiplication from
  Chapter 3 and use it to compose transformations").
- **keyTerms**: 8 to 15 terms the chapter introduces or relies on.
- **builds_on**: the numbers of the earlier chapters it depends on (empty for Chapter 1).
- **hours**: about how many study hours it takes at this level (Kea uses it to spread chapters over the weeks).
- **readings**: up to two real, openly available readings on exactly this chapter, best first: an open textbook
  chapter or section page (OpenStax, LibreTexts, the Open Textbook Library, Pressbooks), then university course pages
  (MIT OpenCourseWare lecture notes). Prefer **one coherent open textbook across the whole class**. Each is
  `{"url": ..., "label": "OpenStax Calculus Volume 1 — 3.2 The Derivative as a Function"}`. Only pages you are sure
  exist at that address; never paywalled, pirated or content-farm pages. Kea opens every one and drops any that don't
  load or aren't about the chapter, so an empty list is better than a guess.

The outline is one JSON document:

```json
{"title": "Linear Algebra", "level": "Introductory college", "description": "Two or three sentences about the class.",
 "chapters": [{"title": "...", "summary": "...", "sections": ["1.1 ..."], "objectives": ["..."], "keyTerms": ["..."],
   "builds_on": [], "hours": 4, "readings": [{"url": "https://openstax.org/...", "label": "..."}]}]}
```

On the student's own Claude plan (this agent run): write it to `data/own-class/<id>/outline.json`, the folder the brief
names. You may use WebSearch and WebFetch (open textbook and university sites only) to find and check readings.

## 2. The chapter notes

For each chapter the brief lists: the notes the student reads in Kea before practicing, in Markdown. They teach the
chapter's objectives in order, as a good textbook chapter would, at the length the brief asks for:

- Start with a short "What you'll learn" list and how the chapter connects to earlier chapters.
- One `##` heading per section from the outline, in the same order. Explain each idea, then show it: a worked example
  for every procedure (each step on its own line, with the reasoning), a concrete example for every concept.
- Name the common mistakes and how to avoid them.
- End with "## Key terms" (each term with a one-line definition) and "## Check yourself" (3 to 5 short questions,
  answers at the very end under "Answers").
- Math in LaTeX: `$...$` inline, `$$...$$` on its own line. No pictures, no links except the chapter's readings.

On the student's own Claude plan: write each chapter's notes to `data/own-class/<id>/notes/Chapter N.md` (N the
chapter's number) as soon as it's written, one file per chapter, so nothing is lost if the run stops. Call
`mcp__kea__kea_progress` after each one ("Notes for Chapter 3 of 10 written").

## 3. Finish

End with one short paragraph for the student: the class's title, how many chapters, and which readings you couldn't
find. Kea checks the outline, opens every reading, saves the class and writes each chapter's question bank.
