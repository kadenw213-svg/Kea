// What may reach an organization that lives in this Kea, by where the call comes from. Payroll is never reachable
// from anywhere but a person at this PC, in the Payroll window (payroll.cjs): not the relay (staff with Kea), not the
// staff page, not an AI tool, not a pipeline, not Kea's own window. One file says so, and every way in asks it.
// No Electron in here: the tests use it as it is.
'use strict';

const PAYROLL_REFUSED = 'Payroll isn’t reachable from here. It is done by a person in Payroll, in Kea on the organization’s own computer.';
const FINALIZE_REFUSED = 'Only a person at this computer can finalize a pay run: open Payroll in Work, check the run and press Finalize there.';

// The pay feed (what the vault pays from), publishing stubs (the vault's job), and anything named for the vault.
const PAYROLL = /(^\/v1\/orgs\/[^/?]+\/pay-feed(\?|$))|(^\/v1\/orgs\/[^/?]+\/stubs(\?|$))|(^|\/)(payrun|payroll|vault)(\/|\?|$)/i;
// The org engine's own routes: everything else is not an organization's to answer.
const ORG = /^\/v1\/(orgs(\/[^?]*)?|orgs-calendar|orgs-export|todo(\/snooze)?)(\?.*)?$/;

const refusal = (status, error, extra = {}) => ({ status, body: { error, ...extra } });
const isPayroll = (p) => PAYROLL.test(String(p || ''));

/**
 * A call that came from outside this PC (the relay): null when it may go to the engine, else the refusal.
 * `orgId`: the organization it was sent to.
 */
function checkRemote(orgId, method, p) {
  const m = String(method || '').toUpperCase();
  if (!['GET', 'POST'].includes(m)) return refusal(405, 'Only GET and POST go to an organization.');
  if (typeof p !== 'string' || p.length > 2000 || p.includes('..')) return refusal(400, 'That isn’t something an organization answers.');
  if (isPayroll(p)) return refusal(403, PAYROLL_REFUSED, { payroll: true });
  if (!ORG.test(p)) return refusal(400, 'That isn’t something an organization answers.');
  // (An organization is made at the PC that will run it.)
  if (m === 'POST' && /^\/v1\/orgs\/?(\?|$)/.test(p)) return refusal(403, 'An organization is made in Kea on the computer that will run it (Work, Set up an organization).');
  const named = /^\/v1\/orgs\/([^/?]+)/.exec(p)?.[1];
  if (named && named !== 'join' && decodeURIComponent(named) !== orgId) return refusal(400, 'That is another organization.');
  return null;
}
/** A call from Kea's own window (the Work screen, or anything that drives it): org routes only, never payroll. */
function checkWindow(method, p) {
  const m = String(method || '').toUpperCase();
  if (!['GET', 'POST'].includes(m)) return refusal(400, 'Kea can’t send that to an organization.');
  if (typeof p !== 'string' || p.length > 2000 || p.includes('..')) return refusal(400, 'Kea can’t send that to an organization.');
  if (isPayroll(p)) return refusal(403, PAYROLL_REFUSED, { payroll: true });
  if (!ORG.test(p)) return refusal(400, 'Kea can’t send that to an organization.');
  return null;
}
/**
 * What an AI tool or a pipeline may ask of payroll: nothing that changes it, and nothing that reads pay. Always a
 * refusal, in plain words, so the AI says so and stops looking for another way.
 */
function checkAutomation(what) {
  return refusal(403, /finali[sz]e/i.test(String(what || '')) ? FINALIZE_REFUSED : PAYROLL_REFUSED, { payroll: true, needsPerson: true });
}

/** Whether a request to the payroll vault is the one that finalizes a pay run (payrollWindow.cjs asks first). */
const isFinalize = (method, url) => { try { return String(method).toUpperCase() === 'POST' && /^\/v1\/payrun\/finalize\/?$/.test(new URL(url).pathname); } catch { return false; } };

module.exports = { isFinalize, checkRemote, checkWindow, checkAutomation, isPayroll, PAYROLL_REFUSED, FINALIZE_REFUSED };
