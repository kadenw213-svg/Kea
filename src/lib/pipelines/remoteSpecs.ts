// Pipelines from anywhere (Kea 0.136, phase P5): the Webhook and Kea form trigger steps. Both are answered by the Kea
// account server, so they take calls and answers while this PC is off; a PC that runs your pipelines picks them up
// (electron/core/account/pipelineRemote.cjs). Their links and secrets are made from the step's settings panel (RemoteHookField.tsx);
// the pipeline file keeps only the public id (hookId), never a secret. Pure: no app imports, so the tests load it.
import { registerSpec } from './specs';
import { AUTO_TRIGGERS } from './triggerSpecs';
import type { FieldSpec, NodeSpec } from './types';

const OUT = [{ id: 'out', label: 'Out' }];
const clip = (s: any, n = 40) => {
  const t = String(s || '').replace(/\s+/g, ' ').trim();
  return t.length > n ? `${t.slice(0, n)}…` : t;
};
const missed: FieldSpec = {
  key: 'missed',
  type: 'select',
  label: 'Calls that came in while every PC was off',
  default: 'each',
  advanced: true,
  options: [
    { value: 'each', label: 'Run each one' },
    { value: 'once', label: 'Run once for all of them' },
    { value: 'skip', label: 'Skip them' }
  ],
  help: 'They wait on Kea’s server until a PC that runs your pipelines is on. Default: each runs once, oldest first.'
};
const keepDays: FieldSpec = { key: 'keepDays', type: 'number', label: 'Keep them waiting for at most (days)', default: 7, min: 1, max: 30, advanced: true, help: 'After this, a call no PC picked up is dropped and you’re told.' };

const REMOTE: NodeSpec[] = [
  {
    type: 'webhook',
    title: 'Web link called (webhook)',
    what: 'Starts the pipeline when another app or service sends a POST to its link (Zapier, a shop, a form, a script). Kea’s server takes the call even while this PC is off, and a PC that runs your pipelines runs it when it’s on. The item has body (and its fields at the top level), query, headers and receivedAt. Needs a Kea account.',
    icon: 'Webhook',
    category: 'trigger',
    inputs: [],
    outputs: OUT,
    fields: [
      { key: 'hookId', type: 'picker', picker: 'webhook', label: 'Link', default: '', help: 'Anyone with the full link can start this pipeline: share it only with the service that calls it.' },
      { key: 'signed', type: 'picker', picker: 'webhook-signed', label: 'Signed calls only', default: false, advanced: true },
      { key: 'secretTools', type: 'picker', picker: 'webhook-secret', label: 'The link’s secret', default: '', advanced: true },
      { key: 'gformScript', type: 'picker', picker: 'webhook-gform', label: 'Use it with a Google Form', default: '', advanced: true },
      missed,
      keepDays
    ],
    summary: (c) => (c.hookId ? `Runs on each call to its link${c.signed ? ' (signed)' : ''}` : 'No link yet')
  },
  {
    type: 'keaform',
    title: 'Kea form',
    what: 'A simple public form page made by Kea (no Google needed): each answer starts the pipeline. Kea’s server takes answers even while this PC is off. The item has the answers under their field names, plus responseId and submittedAt. Needs a Kea account.',
    icon: 'ClipboardList',
    category: 'trigger',
    inputs: [],
    outputs: OUT,
    fields: [
      { key: 'formTitle', type: 'text', label: 'Title', default: 'Sign-up form' },
      { key: 'fields', type: 'longtext', label: 'Questions, one per line', default: 'Name*\nEmail*: email\nNotes: long text', placeholder: 'Name*\nEmail*: email\nShift: choice Morning / Evening\nHours: number\nHas a car: yes/no', help: 'Kinds: text (the default), long text, number, date, email, yes/no, or choice A / B / C. A * after the name makes it required. (A web page can’t send files to Kea.)', required: true },
      { key: 'thanks', type: 'text', label: 'Thank-you message', default: 'Thank you. Your answers were sent.' },
      { key: 'hookId', type: 'picker', picker: 'keaform', label: 'Form page', default: '', help: 'Anyone with the link can fill it in. Changes to the questions reach the page when you save.' },
      { key: 'intro', type: 'longtext', label: 'Text under the title', default: '', advanced: true },
      missed,
      keepDays
    ],
    summary: (c) => (c.hookId ? `Answers to ${clip(c.formTitle || 'the form')}` : 'No form page yet')
  }
];

for (const s of REMOTE) registerSpec(s);
for (const s of REMOTE) AUTO_TRIGGERS.add(s.type);
/** Trigger types answered by the Kea account server (they need a Kea account and a server with `pipelineQueue`). */
export const REMOTE_TRIGGERS = new Set(REMOTE.map((s) => s.type));
/** Settings-panel pickers drawn by RemoteHookField.tsx. */
// ('org-event': the Organization event step's connection to the organization, orgSpecs.ts.)
export const REMOTE_PICKERS = new Set(['webhook', 'keaform', 'webhook-signed', 'webhook-secret', 'webhook-gform', 'org-event']);

/** The Apps Script that sends each Google Form answer to a webhook link (research §7.4). */
export function googleFormScript(url: string): string {
  return `const KEA_URL = '${url}';
function keaSend(e) {
  const r = e.response;
  const answers = {};
  r.getItemResponses().forEach((i) => (answers[i.getItem().getTitle()] = i.getResponse()));
  UrlFetchApp.fetch(KEA_URL, { method: 'post', contentType: 'application/json', muteHttpExceptions: true,
    headers: { 'Idempotency-Key': r.getId() },
    payload: JSON.stringify({ source: 'google-form', responseId: r.getId(), submittedAt: r.getTimestamp(),
      email: r.getRespondentEmail(), answers }) });
}
function setup() {
  ScriptApp.getProjectTriggers().forEach((t) => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('keaSend').forForm(FormApp.getActiveForm()).onFormSubmit().create();
}
`;
}
