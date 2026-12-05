// Pipelines for organizations (Kea 0.138): a Checkpoint in "Approve or reject" mode assigned to someone in the
// organization (a person or everyone with a role), with a deadline and a fallback (remind, pass it on, or reject).
//
// The run on this PC (usually the organization's runner PC) sends the approval card's rows to the organization's server
// (POST /v1/orgs/:id/pipelines/asks); the people it's for see it in their Kea (Alerts and the to-do box) and decide
// there; this run waits for the decision (a long-poll on GET …/asks/:aid) and goes on down the Approved or Rejected
// path, with their changes. Stopping the run withdraws the approval.
//
// The approval hook (approval.ts setApproverCheck): approvals for an org person or role are allowed here, because this
// module routes them to that person instead of asking whoever runs the pipeline.
import { registerRun, runOf } from '../engine';
import type { RunCtx } from '../engine';
import { canApprove, setApproverCheck, type ApproveAnswer } from '../approval';
import { askBody, answerOf, parseTarget, waitingWords } from '../orgSpecs';
import { orgFor, workError } from '../workSpecs';
import { orgCall } from './work';

setApproverCheck((who) => who.kind === 'runner' || ((who.kind === 'person' || who.kind === 'role') && !!who.id));

// (Short long-polls: the org bridge gives a request 8 seconds.)
const POLL_MS = 5_000;

/** ctx.ask, sent to the organization instead: resolves with the decision as the approval card's answer. */
function remoteAsk(ctx: RunCtx) {
  const c = ctx.config;
  return async (req: any): Promise<{ approval?: ApproveAnswer; files: string[] }> => {
    const a = req?.approve;
    if (!a) return ctx.ask(req) as any;
    const to = parseTarget(c.assignTo);
    if (!to || !canApprove({ kind: to.kind, id: to.id })) throw new Error('Choose who approves this (a person or a role) in the Checkpoint’s settings.');
    const org = await orgFor(orgCall, String(c.assignOrg || ''));
    const base = `/v1/orgs/${encodeURIComponent(org.id)}/pipelines/asks`;
    let ask: any;
    try {
      ask = (await orgCall('POST', base, askBody(c, { step: a.step || ctx.node.title, what: a.what, rows: a.rows, each: a.each, message: req.message, pipeline: ctx.flow.name || 'A pipeline' })))?.ask;
    } catch (e: any) {
      if (e?.status === 404 && !/organization not found/i.test(String(e?.message))) throw new Error(`${org.name}’s server needs an update before checkpoints can be assigned to people. Set “Who approves” to Me, or update it.`);
      if (e?.status === 403) throw new Error(`Only a PC that runs ${org.name}’s pipelines (someone with “run pipelines on a PC”) can assign approvals. Set “Who approves” to Me, or run it on the organization’s runner PC.`);
      throw workError(e, 'ask them to approve', org.name);
    }
    let stopped = false;
    ctx.onStop(() => {
      stopped = true;
      orgCall('POST', `${base}/${encodeURIComponent(ask.id)}/cancel`, {}).catch(() => {});
    });
    ctx.note(waitingWords(ask));
    for (let fails = 0; ; ) {
      if (stopped || ctx.stopped()) throw new Error('Stopped while waiting for the approval.');
      try {
        const r = await orgCall('GET', `${base}/${encodeURIComponent(ask.id)}?wait=${POLL_MS}`);
        fails = 0;
        if (!r?.ask) continue;
        ask = r.ask;
        const answer = answerOf(ask);
        if (answer) {
          ctx.step(ask.why === 'deadline' ? 'The deadline passed, so it was rejected.' : ask.status === 'cancelled' ? 'The approval was withdrawn.' : `Decided by ${ask.decidedByName || ask.to?.name || 'them'}.`);
          return { approval: answer, files: [] };
        }
        ctx.note(waitingWords(ask));
      } catch (e: any) {
        // Offline for a while: keep waiting (the decision waits on the server), more slowly.
        if (e?.status === 404) throw new Error('The approval was removed on the organization’s server.');
        fails++;
        await ctx.sleep(Math.min(5 * 60_000, 5000 * 2 ** Math.min(6, fails)));
      }
    }
  };
}

const base = runOf('checkpoint');
if (base && !(base.fn as any)?.assigns) {
  const fn = async (ctx: RunCtx) => {
    const c = ctx.config;
    if (c.mode !== 'approve' || c.assign !== 'org' || ctx.dry) return base.fn(ctx);
    return base.fn({ ...ctx, ask: remoteAsk(ctx) as any });
  };
  (fn as any).assigns = true;
  (fn as any).approves = (base.fn as any).approves;
  registerRun('checkpoint', fn, base.opts);
}
