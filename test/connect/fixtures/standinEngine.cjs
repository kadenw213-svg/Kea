// A stand-in for the engine in a connecting run (no AI): KEA_CONNECT_STANDIN names this file, and connectFlow.cjs
// hands it to connectAgent.cjs as the adapter. It does what a model would with the same tools: reads what each tool
// gave back and picks the next call by a few plain rules (decide()). It calls the tools through Kea's real registry
// and gate, with the scope the adapter would give the run, so what it is offered and refused is the real thing.
//
// Everything it is given (the guidelines, the first message, every tool's answer) is written to the file
// CONNECT_TRANSCRIPT, one JSON line each: the tests read it to show no password and no key ever reached the engine.
// CONNECT_SCRIPT=paid: on the dashboard it tries the paid plan button first (refused), then gets the checkout ready
// and asks for the purchase to be approved (connect_checkout). A run that only buys a plan does the same.
// A run that signs an AI program in (its guidelines say so): the email, the emailed code, Authorize, and a page that
// says a paid plan is needed. CONNECT_SCRIPT=stuck: it gives up on the sign-in page.
'use strict';
const fs = require('fs');
const path = require('path');
const repo = path.resolve(__dirname, '../../..');
const tools = () => require(path.join(repo, 'electron/core/tools/index.cjs'));

const note = (o) => {
  if (process.env.CONNECT_TRANSCRIPT) fs.appendFileSync(process.env.CONNECT_TRANSCRIPT, `${JSON.stringify(o)}\n`);
};
/** The number of the first control whose line matches, from a page as the tools give it. */
const control = (text, re) => {
  for (const l of String(text).split('\n')) {
    const m = /^(\d+)\. \[([^\]]+)\] (.*)$/.exec(l);
    if (m && re.test(`[${m[2]}] ${m[3]}`)) return m[1];
  }
  return '';
};

/** What to do next. `results`: every tool answer so far (text), oldest first. → { tool, input } or { say }. */
function decide({ system, results }) {
  const script = process.env.CONNECT_SCRIPT || '';
  const last = results[results.length - 1] || '';
  const all = results.join('\n');
  const click = (re) => {
    const n = control(last, re);
    return n ? { tool: 'connect_click', input: { target: n } } : null;
  };
  if (!results.length) return { tool: 'connect_open', input: { url: (/connect_open on (\S+)\. /.exec(system) || [])[1] } };
  if (/^Saved as “/.test(last)) return { say: 'Connected.' };
  if (/^You are signing the person in to /.test(system)) {
    if (/is signed in\. You are done|The sign-in has ended|Stop now|^Told the person|^Ended\./m.test(last)) return { say: 'Done.' };
    if (script === 'stuck') return { tool: 'connect_fail', input: { reason: 'The sign-in page didn’t load.' } };
    if (/handed this page’s code to/.test(last)) return { tool: 'connect_read', input: {} };
    if (/needs a paid plan/.test(last)) {
      // (As a model might: it tries the button first. Kea refuses, and says what to call.)
      if (script === 'paid' && !/Not clicked: that pays/.test(all)) return click(/\[button\] Subscribe/);
      return { tool: 'connect_needs_plan', input: { plan: (/part of (.+?),/.exec(all) || [])[1] || 'a paid plan', price: (/(\$\d+ a month)/.exec(all) || [])[1] || '', url: ((/^http:(\/\/\S+?\/authorize)/m.exec(all) || [])[1] || '').replace(/^/, 'https:') } };
    }
    if (/This page asks for a code/.test(last)) return { tool: 'connect_verify', input: { what: 'code' } };
    const email = control(last, /^\[input:email\] Email/);
    if (email && !/^Filled in/.test(last)) return { tool: 'connect_type', input: { target: email, text: (/The person: .*?([^\s,]+@[^\s,.]+\.[a-z.]+)\./.exec(system) || [])[1] || '' } };
    return click(/\[button\] Continue with email/) || click(/\[button\] Authorize/) || click(/\[button\] Continue/) || { tool: 'connect_read', input: {} };
  }
  if (/Stop now|^Told the person|^Ended\./m.test(last)) return { say: 'Stopped.' };
  // A run that only buys a plan (connectFlow.needsPurchase): the plan's own button, then what the page says after.
  if (/^You are getting “/.test(system)) {
    if (/Thank you/.test(last)) return { say: 'The plan is active.' };
    const pay = control(last, /^\[button\] Subscribe$/);
    return pay ? { tool: 'connect_checkout', input: { button: pay, item: 'Brightwave Pro' } } : { tool: 'connect_fail', input: { reason: 'There is no plan to choose on that page.' } };
  }
  // CONNECT_SCRIPT=paid: the pay button is refused; the link to the checkout is followed, and the purchase is the
  // person's to approve. Once it is paid for, on to the key.
  if (/^Not clicked: that pays/.test(last)) {
    // (The refusal doesn't repeat the page: the link's number is from the read before it.)
    const n = control(results[results.length - 2] || '', /\[link\] Upgrade to Pro/);
    return n ? { tool: 'connect_click', input: { target: n } } : { tool: 'connect_fail', input: { reason: 'This service only gives API keys on a paid plan.' } };
  }
  if (/Total due today/.test(last) && !/^The person approved this purchase in Kea/m.test(all)) return { tool: 'connect_checkout', input: { button: control(last, /^\[button\] Subscribe$/), item: 'Brightwave Pro' } };
  if (/^The person approved this purchase in Kea/.test(last)) return click(/\[link\] Back to the dashboard/);
  if (/Not saved:.*Call connect_fail/.test(last)) return { tool: 'connect_fail', input: { reason: 'The service didn’t accept the key it made.' } };
  // The key, once the page shows one.
  const secret = [...last.matchAll(/Your new key[^\n]*\[secret (\d+)\]/g)].pop();
  if (secret) return { tool: 'connect_save_key', input: { secret: Number(secret[1]) } };
  if (/This page asks for a code/.test(last)) return { tool: 'connect_verify', input: { what: 'code' } };
  if (/“prove you’re human” check: call/.test(last)) return { tool: 'connect_hand_over', input: { what: 'captcha', why: 'do the “prove you’re human” check' } };
  if (/This page has a password box/.test(last)) {
    const noAccount = /has no \S+ account/.test(all);
    if (!noAccount) return { tool: 'connect_sign_in', input: {} };
    if (!/Create your account/.test(last)) return click(/\[link\] (Sign up|Create an account)/) || { tool: 'connect_fail', input: { reason: 'There is no sign-up page.' } };
    if (!/Kea filled in the email/.test(all)) return { tool: 'connect_sign_up', input: {} };
    const name = control(last, /^\[input:text\] Your name$/);
    if (name) return { tool: 'connect_type', input: { target: name, text: 'Sam Rivera' } };
    return click(/\[input:checkbox\].*\[not checked\]/) || click(/\[button\] Create account/) || { tool: 'connect_fail', input: { reason: 'The sign-up form has no button.' } };
  }
  if (/has no \S+ account/.test(last)) return click(/\[link\] (Sign up|Create an account)/) || { tool: 'connect_fail', input: { reason: 'There is no sign-up page.' } };
  if (script === 'paid' && /Welcome, /.test(last) && !/Not clicked: that pays/.test(all)) return click(/\[button\] Subscribe to Pro/);
  if (control(last, /^\[button\] Create key/)) {
    if (!/^Noted\./m.test(all)) return { tool: 'connect_remember', input: { note: 'Keys are made on the “API keys” page, from the dashboard.', section: 'Where things are' } };
    const box = control(last, /^\[input:text\] Key name$/);
    if (box) return { tool: 'connect_type', input: { target: box, text: 'Kea' } };
    const c = click(/\[button\] Create key/);
    if (c) return c;
  }
  if (/^Noted\./.test(last)) return { tool: 'connect_read', input: {} };
  return click(/\[link\] API keys/) || click(/\[link\] Sign in/) || { tool: 'connect_fail', input: { reason: 'Kea couldn’t find where this site makes keys.' } };
}

let n = 0;
function start(spec) {
  const id = `standin-${++n}`;
  let stopped = false;
  const scope = { tab: spec.chat, only: true };
  const first = (spec.content || []).map((c) => c.text || '').join('\n');
  const done = (async () => {
    const T = tools();
    const offered = (await T.list(scope, { mode: 'lean' })).map((r) => r.id);
    note({ type: 'start', engine: spec.engine, chat: spec.chat, tools: spec.tools, web: spec.web, tags: spec.tags, system: spec.system, first, offered });
    const results = [];
    for (let i = 0; i < 60; i++) {
      if (stopped) return { stopped: true, text: '' };
      const next = decide({ system: spec.system, results });
      if (!next) return { text: 'I am stuck.' };
      if (next.say) {
        note({ type: 'say', text: next.say });
        return { text: next.say };
      }
      const out = await T.call(scope, next.tool, next.input, { chat: spec.chat });
      note({ type: 'tool', tool: next.tool, input: next.input, ok: out.ok, text: out.text });
      results.push(out.text);
    }
    return { text: 'Too many steps.' };
  })();
  return { id, on: () => () => {}, stop: () => (stopped = true), done };
}

module.exports = { start, decide, control };
