// The three things the person approves each time, before Kea presses the button that does them:
//   a purchase, a message to other people (a send, post, reply, publish), a large delete.
// Everything else Claude asks for, Kea just does. `judge` looks at the control about to be pressed (pageScripts.cjs
// DESCRIBE) and says which of the three it is, or nothing.
//
// It reads the button's own words, the form and dialog it sits in, and whether the page shows a total with a card.
// What it can't see is in the README ("What the approval catches"): a button with no words or unusual words, a page
// in another language, a canvas, a keyboard shortcut, and anything a page script does.
'use strict';

// ---------- Purchases ----------
const BUYS = /\b(pay|buy|purchase|place (my |your |the )?order|order now|submit (my |your |the )?order|subscribe|donate|complete (my |your |the )?(purchase|order|payment|booking|reservation)|confirm (my |your |the |and )?(purchase|payment|pay|order|booking|reservation)|book now|reserve now|send money|send payment|transfer (money|funds)|place (my |your |a )?bid|start (my |your )?(free )?trial|start (my |your )?(paid |pro |premium )?(plan|membership|subscription)|upgrade (now|plan|to \w+)|add (funds|money|credits?)|top[- ]?up|renew (now|plan|subscription|membership))\b/i;
// (A name that starts by saying it does something else: "Cancel subscription", "Manage membership", "Skip trial".)
const NOT_BUYS = /^(cancel|manage|view|see|end|stop|pause|compare|learn|about|skip|no,? thanks|maybe later|not now|decline|leave|back|close|how to|why)\b/i;
const MONEY = /[$€£¥]\s?\d|\b\d+([.,]\d{2})?\s?(USD|EUR|GBP|CAD|AUD)\b/;
// A button that goes ahead with whatever the page is for, and one that only changes what is on the page.
const GO_AHEAD = /^(confirm|continue|agree|accept|submit|finish|complete|done|next|proceed|ok(ay)?|yes|join|start|get|try|send|go|activate|sign up|create)\b/i;
const ONLY_EDITS = /\b(apply|coupon|promo|voucher|gift ?card|code|update|remove|delete|edit|change|search|find|back|cancel|calculate|estimate|sign ?in|log ?in|sign ?out|log ?out|add to (cart|bag|basket)|select|choose|view|show|hide|close)\b/i;
const SAVED_CARD = /\b(visa|master ?card|amex|american express|discover|maestro|card|debit|credit)\b[^\n]{0,24}(ending( in)?|[•*·x]{2,})\s*\d{4}\b|\bending in \d{4}\b|[•*·]{4}\s?\d{4}\b/i;
const TOTAL = /\b(order total|grand total|total due|amount due|total today|due today|total|you(.ll| will) pay|to pay)\b[^\n\d$€£¥]{0,40}((?:[$€£¥]\s?\d[\d,]*(?:\.\d{2})?)|(?:\d[\d,]*(?:\.\d{2})?\s?(?:USD|EUR|GBP|CAD|AUD)))/i;

// ---------- Messages to other people ----------
const SENDS = /^(send|post|publish|reply|tweet|repost|comment|respond|share (now|post|to feed)|submit (comment|reply|post|review|message|feedback)|add (a )?comment|invite|email|message|dm|forward|reply all|leave (a )?(review|comment)|go live)\b/i;
// (Sending that isn't to a person: a code to yourself, a form's test, feedback about a search.)
const NOT_SENDS = /\b(code|verification|test|to (me|myself)|again|later|settings|options|preferences|template|draft|as draft)\b/i;
const POSTS_FROM_BOX = /^(share|schedule|schedule (post|video|reel|tweet|pin))$/i;
const COMPOSER = /\b(message|reply|comment|tweet|post|chat|say something|write|what.s (on your mind|happening)|compose|respond)\b/i;

// ---------- Large deletes ----------
const BIG_DELETE = /\b(delete|remove|erase|destroy|close|deactivate|terminate|purge|wipe)\b.{0,30}\b(account|repository|repo|organi[sz]ation|workspace|project|channel|page|site|blog|server|team|drive|folder|album|library|database|bucket|everything|all\b|forever)|\bpermanently delete\b|\bdelete forever\b|\bempty (the )?(trash|bin)\b|\b(delete|remove|erase|trash) (all|everything|selected|\d{2,})\b/i;
const DELETES = /^(delete|remove|erase|destroy|discard|trash|purge|wipe|yes,? delete|confirm|ok(ay)?|yes|continue|i understand)\b/i;
const CANT_UNDO = /\b(can(.?t|not) be (undone|recovered|restored|reversed)|permanent(ly)?|irreversible|forever|will be (lost|deleted|removed)|all (of )?(your|the|its) (data|files|content|messages|history))\b/i;
const DELETE_WORD = /\b(delete|remove|erase|destroy|purge|wipe)\b/i;

/** A control that only takes what is typed or picked: clicking it presses nothing. */
const onlyTakes = (d) => !!d && (d.tag === 'select' || d.tag === 'textarea' || (d.tag === 'input' && !/^(submit|button|image)$/.test(String(d.type || 'text'))) || /^(checkbox|radio|switch|textbox|combobox|listbox)$/.test(String(d.role || '')));
const first = (re, s) => {
  const m = re.exec(String(s || ''));
  return m ? m[0].replace(/\s+/g, ' ').trim() : '';
};

/**
 * `d`: the control (DESCRIBE). `enter`: the key Enter is about to be pressed in it, not a click.
 * → null (just do it) or { kind: 'purchase' | 'message' | 'delete', button, detail }.
 */
function judge(d, { enter = false } = {}) {
  if (!d || !d.ok) return null;
  // (Enter in a box does what the box's own send button does.)
  const name = String(enter ? d.sends || '' : d.name || '').trim();
  const pressing = enter ? d.takesText && !d.search && !d.editor : !onlyTakes(d);
  if (!pressing) return null;
  const link = !enter && !!d.href;
  const total = first(TOTAL, d.text);
  const out = (kind, detail = '') => ({ kind, button: name || (enter ? 'Enter' : 'this button'), detail });

  // A purchase: the button says so, or names an amount of money; or it goes ahead on a page that shows a total
  // beside a card.
  if (!link || /\b(pay now|buy now|place (your |my )?order|complete (your |my )?(purchase|order))\b/i.test(name)) {
    if (BUYS.test(name) && !NOT_BUYS.test(name)) return out('purchase', total);
    if (!link && MONEY.test(name) && !ONLY_EDITS.test(name) && !/^(add|view|see|show|select|choose)\b/i.test(name)) return out('purchase', total || first(MONEY, name));
    const goes = d.submits || GO_AHEAD.test(name) || (enter && d.inForm && !d.get);
    if (total && (d.cards || SAVED_CARD.test(d.text || '')) && goes && !ONLY_EDITS.test(name) && !d.get) return out('purchase', total);
  }
  // A large delete: the button's own words, or a button that confirms inside a box that says it can't be undone.
  if (BIG_DELETE.test(name)) return out('delete', d.dialog ? d.dialog.slice(0, 200) : '');
  if (d.dialog && DELETES.test(name) && DELETE_WORD.test(`${name} ${d.dialog}`) && (CANT_UNDO.test(d.dialog) || BIG_DELETE.test(d.dialog))) return out('delete', d.dialog.slice(0, 200));
  // A message to other people: a button that sends, posts or publishes; Enter in a box that is for writing one.
  if (!link && SENDS.test(name) && !NOT_SENDS.test(name)) return out('message');
  // ("Share" and "Schedule" as the last button of a post being made: in the box the post is made in, or its form.
  // On their own elsewhere they open a menu or a calendar.)
  if (!link && POSTS_FROM_BOX.test(name) && (d.dialog || d.submits)) return out('message');
  if (enter && !d.inForm && COMPOSER.test(d.sig || '') && (d.tag === 'textarea' || d.role === 'textbox' || d.tag === 'div')) return out('message');
  return null;
}

const WHAT = { purchase: 'a purchase', message: 'a message or post that other people will see', delete: 'a large delete' };
/** The question put to the person, in plain words. */
function question(a, d) {
  const where = d.host || 'this page';
  const lines = [`Claude wants Kea to press “${a.button}” on ${where}.`, `This looks like ${WHAT[a.kind]}.`];
  if (a.kind === 'purchase' && a.detail) lines.push(`The page says: ${a.detail}.`);
  if (a.kind === 'delete' && a.detail) lines.push(`The page says: “${a.detail}”`);
  if (d.title) lines.push(`Page: ${String(d.title).slice(0, 100)}`);
  lines.push('Allow it?');
  return lines.join('\n');
}

module.exports = { judge, question, onlyTakes };
