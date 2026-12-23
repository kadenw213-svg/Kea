// The Pipelines pack, main process. The trigger service and the runs sent between PCs are core jobs (other packs fire
// and read them); this turns them on while Pipelines is on and pauses them when it is off, so nothing starts by itself.
'use strict';
const api = require('../../../electron/core/packs/api.cjs');

module.exports = {
  activate(ctx) {
    api.pipelineTriggers.setPaused(false);
    api.pipelineRemote.setPaused(false);
    ctx.onUnload(() => {
      api.pipelineTriggers.setPaused(true);
      api.pipelineRemote.setPaused(true);
    });
  }
};
