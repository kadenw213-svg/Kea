// Pipelines audit 2026-12-09, part 2: test runs (Kea's Test button) and the AI step, from the real-app pass. Each test
// reproduces one finding and failed before its fix. Uses the whole-app harness (appHarness.mjs).
//   node --test test/pipelines/audit-testmode.test.mjs
// - M1: "Read from Work", "Find a person", the Work event trigger and the School steps read Work and Kea Scholar for
//   real in a test run; on a PC without an organization or School the templates' tests failed.
// - M2: a test run's sample item for Form, Kea form, Work, School and email triggers had none of their values, so
//   "Form → reply and log" failed, New lead's Slack text was "New lead:  (, ): ", and Shift-swap and Certification
//   skipped every step after the trigger.
// - M3: an AI step whose answer was a refusal ("I couldn't do this task…") with nothing made counted as done.
// - M6: a test run of "Remove duplicates across runs" used the real runs' memory and kept nothing.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { makeApp, ai } from './appHarness.mjs';

let app, K;
const outside = { work: 0, scholar: 0 };
before(async () => {
  app = await makeApp();
  K = app.K;
  // Work and Kea Scholar, counted: a test run must not reach either. (No organization here, as on a fresh PC.)
  app.api.hubOrg = { call: async () => (outside.work++, { ok: false, status: 404, error: 'You’re not in an organization in Work yet. Join one with its code (Work → Join), then run this again.' }) };
  const s = app.api.scholar;
  app.api.scholar = { status: async () => (outside.scholar++, { hasData: false }), items: async () => (outside.scholar++, []), mailList: async () => (outside.scholar++, { messages: [] }), mailRead: s.mailRead };
});
const tmpl = (id) => K.TEMPLATES.find((t) => t.id === id).make();
const testRun = (f, key = Math.random().toString(16)) => K.runPipeline(`bg:tm-${key}`, f, { dry: true, quiet: true, path: null });
const steps = (f, r, status) => f.nodes.filter((n) => r.nodes[n.id].status === status).map((n) => `${n.title}${r.nodes[n.id].error ? `: ${r.nodes[n.id].error}` : ''}`);

// ---------- M1 ----------
test('M1: test runs of the Work and School templates read neither Work nor Kea Scholar, and pass on a fresh PC', async () => {
  for (const id of ['availability-reminders', 'clocked-in-summary', 'cert-reminders', 'shift-swap-approval', 'week-plan-email']) {
    const before = { ...outside };
    const f = tmpl(id);
    const r = await testRun(f, id);
    assert.equal(r.status, 'done', `${id}: ${steps(f, r, 'failed').join(' | ')}`);
    assert.deepEqual(outside, before, `${id}: nothing was read from Work or School in the test run`);
  }
});

test('M1: in a real run, Read from Work still asks the organization', async () => {
  const before = outside.work;
  const r = await app.exec(app.flow('M1r', [app.node('t', 'manual'), app.node('w', 'work', { what: 'missing' })], [['t', 'w']]));
  assert.ok(outside.work > before);
  assert.equal(r.nodes.w.status, 'failed');
});

// ---------- M2 ----------
test('M2: test runs start Form, Kea form, Work, School and email triggers with realistic values, so every step runs', async () => {
  for (const id of ['form-reply-log', 'lead-to-sheet', 'class-email-draft', 'announcement-todos', 'shift-swap-approval', 'cert-reminders', 'email-answer-act']) {
    const f = tmpl(id);
    const r = await testRun(f, `m2-${id}`);
    assert.equal(r.status, 'done', `${id}: ${steps(f, r, 'failed').join(' | ')}`);
    assert.deepEqual(steps(f, r, 'skipped'), [], `${id}: every step ran`);
    const trig = f.nodes.find((n) => K.specOf(n.type).category === 'trigger');
    const it = r.nodes[trig.id].items[0];
    assert.ok(it.json.testRun, `${id}: the trigger’s item is marked as a test sample`);
  }
  const form = tmpl('form-reply-log');
  const r = await testRun(form, 'm2-form');
  const send = form.nodes.find((n) => n.type === 'email');
  assert.equal(r.nodes[send.id].items[0].json.wouldSend.to, 'ava.brooks@example.com', 'the reply goes to the sample’s Email answer');
  const lead = tmpl('lead-to-sheet');
  const rl = await testRun(lead, 'm2-lead');
  const slack = lead.nodes.find((n) => n.type === 'slack');
  const said = JSON.stringify(rl.nodes[slack.id].items[0].json);
  assert.ok(!/New lead:\s+\(, \)/.test(said) && /Ava Brooks/.test(said), `the Slack text has the sample’s values: ${said.slice(0, 200)}`);
  const cls = tmpl('class-email-draft');
  const rc = await testRun(cls, 'm2-class');
  const mail = cls.nodes.find((n) => n.type === 'email');
  assert.notEqual(rc.nodes[mail.id].items[0].json.wouldSend.subject.trim(), '[]', 'the draft has a subject');
});

test('M2: a sample answer fits its field', () => {
  const s = K.formSample('Name*\nEmail*: email\nCompany\nGuests: number\nDate: date\nKind: choice Party / Class\nNeed*: long text', new Date(2026, 11, 9));
  assert.deepEqual(s, { Name: 'Ava Brooks', Email: 'ava.brooks@example.com', Company: 'Brooks Bakery', Guests: 3, Date: '2026-12-12', Kind: 'Party', Need: 'Hi! Do you do birthday parties for about 20 kids on a Saturday afternoon? What would it cost? Thanks, Ava' });
});

// ---------- M3 ----------
test('M3: an AI step whose answer is a refusal, with nothing made, fails plainly so it can be tried again', async () => {
  const run = (text) => {
    ai.answer = () => ({ text });
    return app.exec(app.flow('M3', [app.node('t', 'input', { mode: 'text', text: 'Some notes' }), app.node('a', 'ai', { prompt: 'Summarize this reading in a document. Save it.' })], [['t', 'a']]));
  };
  for (const refusal of ['I couldn’t do this task. The Kea tools (create_file, use_editor, save_file) aren’t available in this session.', 'I’m sorry, but I can’t help with that.', 'Unfortunately I was unable to complete this task because I don’t have access to the file.']) {
    const r = await run(refusal);
    assert.equal(r.nodes.a.status, 'failed', refusal);
    assert.match(r.nodes.a.error, /The AI said it couldn’t do it: “/);
  }
  // A real answer that happens to mention “can’t” is fine.
  const ok = await run('Here is the summary. Plants can’t make sugar without light, so the Calvin cycle slows in the dark.');
  assert.equal(ok.nodes.a.status, 'done');
  ai.answer = null;
});

// ---------- M6 ----------
test('M6: a test run of “Remove duplicates across runs” starts from its own memory and never changes the real one', async () => {
  const p = path.join(app.dir, 'Documents', 'M6.keaflow');
  const f = app.flow('M6', [app.node('t', 'input', { mode: 'text', text: 'x' }), app.node('set', 'set', { fields: [{ name: 'number', value: 'INV-1', type: 'text' }] }), app.node('d', 'dedupe', { field: 'number', scope: 'ever' })], [['t', 'set'], ['set', 'd']]);
  app.save('Documents/M6', f);
  const real = await K.runPipeline('bg:m6', f, { path: p, quiet: true });
  assert.equal(real.nodes.d.items.length, 1);
  const t = await K.runPipeline('bg:m6', f, { path: p, quiet: true, dry: true });
  assert.equal(t.nodes.d.items.length, 1, `the test run keeps the item (kept ${t.nodes.d.items.length})`);
  const again = await K.runPipeline('bg:m6', f, { path: p, quiet: true });
  assert.equal(again.nodes.d.items.length, 0, 'the real memory still has it');
});

test('M3: AI: Write fails on a refusal too (it would have been the email sent)', async () => {
  ai.answer = () => ({ text: 'I’m sorry, but I can’t write that.' });
  const r = await app.exec(app.flow('M3w', [app.node('t', 'input', { mode: 'text', text: 'x' }), app.node('w', 'ai-write', { instructions: 'A reply' })], [['t', 'w']]));
  assert.match(r.nodes.w.error, /^The AI said it couldn’t do it/);
  ai.answer = null;
  assert.equal(K.refusalIn('Sorry for the wait! Here is the report you asked for: sales were up 4%.'), false);
});

// ---------- M4 ----------
test('M4: a document the AI makes with a name is saved under that name, not its first line', async () => {
  // (A stand-in editor for each new tab, so create_file finishes as it does in the app.)
  const off = K.useTabs.subscribe((s) => {
    for (const t of s.tabs) if (!K.editorRegistry.has(t.id)) K.editorRegistry.set(t.id, { save: async () => true, ai: { tools: [], getDocument: async () => ({ full: '', sections: [] }), context: () => '' } });
  });
  const tool = K.workspaceTools('pipeline:m4:a').find((t) => t.name === 'create_file');
  const out = await tool.run({ kind: 'doc', name: 'Lecture 7 Flashcards' });
  off();
  const id = /file id ([^\s,)]+)/.exec(out)[1];
  assert.equal(K.useTabs.getState().tabs.find((t) => t.id === id).name, 'Lecture 7 Flashcards');
  assert.equal(K.namedAfterAssignment(id), true, 'its first save suggests the name it was given (DocEditor / SlidesEditor suggestedName)');
});

// ---------- M5 ----------
test('M5: the AI step passes on only the files it made or changed, not the ones it only read (unless asked)', async () => {
  const fs = await import('node:fs');
  const p = path.join(app.dir, 'Documents', 'reading.txt');
  fs.writeFileSync(p, 'Photosynthesis makes sugar from light.');
  const tabId = K.useTabs.getState().addTab({ kind: 'code', name: 'reading.txt', path: p, data: null, background: true });
  K.editorRegistry.set(tabId, { save: async () => true, ai: { tools: [], getDocument: async () => ({ full: '', sections: [] }), context: () => '' } });
  const run = (calls, extra = {}) => {
    ai.answer = () => ({ text: 'Summary written.', calls });
    return app.exec(app.flow('M5', [app.node('t', 'audit_m5'), app.node('a', 'ai', { prompt: 'Summarize this reading', ...extra })], [['t', 'a']]));
  };
  if (!K.specOf('audit_m5')) {
    K.registerSpec({ type: 'audit_m5', title: 'Source', what: '', icon: 'Play', category: 'trigger', inputs: [], outputs: [{ id: 'out', label: 'Out' }], fields: [] });
    K.registerRun('audit_m5', async () => [{ json: { name: 'reading.txt' }, files: [p] }], { dry: 'self' });
  }
  const read = await run([{ name: 'save_file', input: { file: tabId } }]);
  assert.equal(read.nodes.a.status, 'done', read.nodes.a.error);
  assert.deepEqual(read.nodes.a.items[0].files, [], 'a file it only read isn’t a result');
  const changed = await run([{ edit: tabId }, { name: 'save_file', input: { file: tabId } }]);
  assert.deepEqual(changed.nodes.a.items[0].files, [p], 'a file it changed is');
  K.useTabs.getState().updateTab(tabId, { dirty: false });
  const asked = await run([{ name: 'save_file', input: { file: tabId } }], { passInputs: true });
  assert.deepEqual(asked.nodes.a.items[0].files, [p], 'with “Pass on the files that came in” on, it goes on');
  ai.answer = null;
});
