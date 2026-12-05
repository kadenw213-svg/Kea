// Pipelines: "Ask me before it changes anything" for steps that change things outside Kea (Kea biz2: the Work steps
// that decide requests, create shifts or nudge people). One small adapter, so these steps can move to the shared
// "Ask me before it sends" setting when it lands, without changing the steps themselves.
//
// TODO(biz1): when biz1's "Ask me before it sends" (the shared outbound flag and the Approve checkpoint with
// Approve / Reject) is on main, make askApproval() call it instead of the checkpoint question below. Work changes stay
// approval-only either way: there is no setting that skips the question for them.
import type { RunCtx } from './engine';

export const APPROVE = 'Yes, do it';
export const DECLINE = 'No, skip it';

export interface ApprovalRequest {
  /** One line: what will happen ("Approve 2 time-off requests in Westside Pool"). */
  title: string;
  /** Each change, one per line (who, what, when). */
  lines: string[];
}

/** The question the run log shows: every change listed, then Yes / No. Pure, so tests check the wording. */
export function approvalMessage(req: ApprovalRequest): string {
  const shown = req.lines.slice(0, 40);
  return `${req.title}\n\n${shown.map((l) => `• ${l}`).join('\n')}${req.lines.length > shown.length ? `\n• …and ${req.lines.length - shown.length} more` : ''}\n\nNothing changes until you choose “${APPROVE}”.`;
}

/**
 * Ask the person to approve the changes. Resolves true only for an explicit yes; a test run never asks and never
 * approves (the engine's dry run rejects every question).
 */
export async function askApproval(ctx: Pick<RunCtx, 'ask' | 'dry'>, req: ApprovalRequest): Promise<boolean> {
  if (ctx.dry) return false;
  const a = await ctx.ask({ message: approvalMessage(req), form: [{ label: 'Decision', kind: 'choice', required: true, options: [APPROVE, DECLINE] }] });
  return a.values?.Decision === APPROVE;
}
