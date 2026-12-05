// Pipelines for organizations (Kea 0.138): "Notify a person or role" sends a Kea notification (and maybe a to-do) to a
// member or everyone with a role, through the organization's server (POST /v1/orgs/:id/pipelines/notify), as the person
// running the pipeline (it needs pipelines.notify there). A test run sends nothing and says who it would notify.
import { registerRun } from '../runtime';
import { notifyBody } from '../orgSpecs';
import { orgFor, workError } from '../workSpecs';
import { orgCall } from './work';

registerRun('org-notify', async (ctx) => {
  const c = ctx.config;
  const name = ctx.flow.name || 'A pipeline';
  const body = notifyBody(c, name);
  const who = c.toName || (body.to.kind === 'role' ? 'everyone with that role' : 'them');
  if (ctx.dry) {
    ctx.step(`Test run: would notify ${who}: “${body.title}”${body.todo ? ' and add a to-do' : ''}.`);
    return ctx.items;
  }
  const org = await orgFor(orgCall, String(c.orgId || ''));
  let r: any;
  try {
    r = await orgCall('POST', `/v1/orgs/${encodeURIComponent(org.id)}/pipelines/notify`, body);
  } catch (e: any) {
    if (e?.status === 404 && !/organization not found/i.test(String(e?.message))) throw new Error(`${org.name}’s server needs an update before pipelines can notify people. Everything else works.`);
    if (e?.status === 403) throw new Error(`Your role in ${org.name} doesn’t let pipelines send notices. Ask a manager or the owner.`);
    throw workError(e, 'notify them', org.name);
  }
  ctx.step(`Notified ${r?.to?.name || who}${r?.sent > 1 ? ` (${r.sent} people)` : ''}${body.todo ? ', with a to-do' : ''}.${r?.skipped ? ` ${r.skipped} skipped: they had 10 notices in the last hour.` : ''}`);
  return ctx.items;
});
