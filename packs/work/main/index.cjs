// The Work pack's main entry (docs/contracts/stage4.md, section 3). Everything Work does in the main process starts
// here when the pack is turned on, and is taken back when it is turned off: the page's calls, an organization's
// pipelines, the "Work event" trigger, and Work's dated items in the core's feed.
'use strict';
const api = require('../../../electron/core/packs/api.cjs');

module.exports = {
  activate(ctx) {
    const hubOrg = require('./hubOrg.cjs');
    const orgPipelines = require('./orgPipelines.cjs');
    const pipelineKeas = require('./pipelineKeas.cjs');
    // The page: window.api.hubOrg (organizations, the to-do box, shifts).
    hubOrg.register(ctx.ipc);
    // Shifts, the organization's class sessions and expiring certifications, for any calendar that draws the feed.
    ctx.dates.provide(() => hubOrg.datedItems());
    // "Work event" triggers of the person's pipelines: polled as the person, read-only (pipelineKeas.cjs).
    api.pipelineTriggers.setWorkEvents({ poll: (config, state) => pipelineKeas.pollWork((m, p) => hubOrg.route(m, p), config, state), problem: pipelineKeas.workProblem });
    // An organization's own pipelines: their links, and this PC as one of its runners (orgPipelines.cjs).
    api.pipelineRemote.setOrgLinks(orgPipelines);
    orgPipelines.register({ ipc: ctx.ipc, log: ctx.log });
    ctx.onUnload(() => {
      orgPipelines.stop();
      api.pipelineRemote.setOrgLinks(null);
      api.pipelineTriggers.setWorkEvents(null);
    });
  }
};
