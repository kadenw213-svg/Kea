// The tool families that run in the main process, in the order they are listed. Each file exports
// { owner, records, defaults }: records is a list, or (scope, soFar) => list for ones that depend on who is asking.
// (The families that need the chat or an open tab run in the window: src/core/tools/families.ts.)
'use strict';
module.exports = [require('./meta.cjs'), require('./batch.cjs'), require('./web.cjs'), require('./window.cjs'), require('./google.cjs'), require('./sending.cjs'), require('../../connect/connectAgent.cjs').family];
