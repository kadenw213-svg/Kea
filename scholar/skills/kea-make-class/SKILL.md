---
name: kea-make-class
description: Build a whole self-study class on a topic the student chose ("Make your own class" in Kea): research first, then chapters, subchapters and concepts in the order they build on each other, each concept with question kinds and a teaching note, objectives, section headings, a short summary, real open readings, and chapter notes the student reads in Kea; then each chapter's question items, written to the practice banks' standard, as Kea asks for them. The student studies it by mastery, strictly in order.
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

**How the student studies it (mastery, strictly in order).** A **concept** is one teachable idea or skill from the
outline (never a vocabulary or spelling drill); each concept × question kind is one item. Nothing is skipped: the
subchapters open one after another, and inside a subchapter a concept's questions come only after the concepts it
builds on. A question they get right first time masters its item; "I don't know" or a wrong answer never shows the
answer but opens a lesson on the concept that starts from its **teaching note**, and a new variant of that item comes
back later. When every item of a chapter is mastered, a cumulative chapter test (15 questions, 80% to pass by default)
unlocks the next chapter, and every few chapters a cumulative review covers everything so far. So the order, the
teaching notes and the items carry the class: write them with care.

This is a study class the student asked for, written by AI. It is never presented as an instructor's material or as a
certification. Write in plain, specific words at the student's level. Kea writes the practice questions later, from
what you write here, so the objectives and key terms must be complete and testable.

## 0. Research first

Before the outline, research the topic thoroughly: how well-built courses on it at this level are organised (open
textbooks, university syllabi and course pages, OpenCourseWare), what they teach first and why, the prerequisites, the
core skills and the standard misconceptions. Use web search (and, on the student's Claude plan, WebFetch on open
textbook and university sites). Write short research notes: the sequence you'll follow and why, the sources you
relied on (with links), and anything the student's notes ask for. On the student's Claude plan write them to
`data/own-class/<id>/research.md` first; when Kea calls you directly it asks for them as one reply. When the brief
already has a "Research" section, it's done: build on it.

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
- **Building order, everywhere.** Chapters, subchapters inside a chapter and concepts inside a subchapter all come in
  the order they're learned: nothing comes before what it builds on. The student must finish each subchapter before
  the next opens and meets concepts in exactly your order, so a concept listed too early is a question they can't yet
  answer. Kea checks it: `builds_on` may only name earlier chapters, and `needs` only earlier concepts.
- **subchapters** (optional): make each chapter a reasonable chunk of the subject, not a sliver; when a chapter
  naturally splits into parts, give it 2 to 6 subchapters, in learning order (for example "Patient diagnosing" with
  one subchapter per ailment, the most basic first). Each is `{"title": ..., "concepts": [...]}`. A chapter without
  subchapters has `concepts` itself.
- **concepts**: 4 to 16 per chapter (spread over its subchapters), in building order: the ideas, principles,
  procedures and skills the student must master (a concept is something to understand and use, not a word to spell
  or define in isolation). Each is `{"term": ..., "types": [...], "teach": ..., "needs": [...]}`:
  - **needs**: the terms of the earlier concepts in this chapter it builds on (empty when it stands on its own; leave
    it out and Kea takes the concept just before it). Only concepts listed before it.
  - **types**: 2 to 4 question kinds that fit the subject and the concept (the brief says about how many), the
    simplest first (the first kind introduces it; the others come once it has been asked). Use these
    names where they fit: `define`, `explain`, `apply`, `compute`, `solve`, `identify`, `predict`, `compare`,
    `classify`, `interpret`, `recognize`, `next-step`, `case`, `cause`, `significance`, `sequence`, `translate`,
    `fill-in`, `in-context`, `spot`. Math: `compute` or `solve` (the same kind of problem with new numbers) and
    `interpret`; science: `explain`, `predict`, `identify`; medicine: `recognize`, `next-step`, `case` (a short case
    vignette); history: `cause`, `significance`, `sequence`; a language: `translate`, `fill-in`, `in-context`.
  - **teach**: the teaching note the student sees after "I don't know" or a miss, 60 to 160 words: what it is, how it
    works or how to do it (a short worked example for a procedure), and the mistake people usually make. Never written
    as the answer to one question; it teaches the concept.
- **keyTerms**: 8 to 15 terms the chapter introduces or relies on (the concepts' names are fine).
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
   "subchapters": [{"title": "...", "concepts": [{"term": "...", "types": ["explain", "compute"], "teach": "...", "needs": []}]}],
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

## 3. Question items (when the brief lists them)

When the brief has "Question items for Chapter N", write exactly the items it lists, each with the number of variants
it asks for. **They are held to exactly the standard of a real class's practice bank**: the brief includes
`/kea-practice`'s question rules ("How to write every question"), and every rule there applies (exam style, near-miss
distractors with `wrong`, `explain`, `level`, the walkthrough, `calc` for calculations), with this class's outline and
notes as the curriculum. Every variant is one question in Kea's study-set format, testing that concept in that kind:

- `{"type": "mc", "q": ..., "choices": [4 choices], "answer": <index>, "explain": ...}`; `multi` (answer: a list of
  indexes); `tf` (answer: true or false); `num` (answer: a number, `tolerance`, `unit`); `blank` (the question has
  `____` where the answer goes; `answer`, and `accept` for other right spellings). No `short`, no `match`.
- **Variants are genuinely different questions**: a different case, example, scenario or text, or for a calculation the
  same kind of problem with new numbers (and the answer worked out again). Never the same question reworded, and never
  one already listed as written.
- Distractors are the mistakes people really make; the right answer isn't given away by length or wording.
- `explain`: one or two sentences on why the answer is right (shown only after the student has found it).
- The question never needs the teaching note open to make sense, and a question in the chapter test can come from any
  item, so each stands on its own.

The file (or the reply, when Kea calls you directly) is one JSON document:
`{"items": [{"item": "1.2.3:compute", "variants": [...]}], "teach": {"1.2.3": "..."}}`, with `teach` only for concepts
the brief lists without a teaching note. On the student's Claude plan write it to the path the brief gives
(`data/own-class/<id>/items/Chapter N.json`).

## 4. Finish

End with one short paragraph for the student: the class's title, how many chapters, and which readings you couldn't
find. Kea checks the outline, opens every reading, saves the class and takes in the questions.
