// The tool families that run in the main process, in the order they are listed. Each file exports
// { owner, records, defaults }: records is a list, or (scope, soFar) => list for ones that depend on who is asking.
// (The families that need the chat or an open tab run in the window: src/core/tools/families.ts. The Kea browser's
// tools and read_site are here, so a run has them with or without the window: logins/browserTools.cjs, siteAccess.cjs.)
'use strict';
module.exports = [require('./meta.cjs'), require('./batch.cjs'), require('./web.cjs'), require('./window.cjs'), require('./google.cjs'), require('./sending.cjs'), require('../../logins/siteAccess.cjs').family, require('../../logins/browserTools.cjs').family, require('../../connect/connectAgent.cjs').family];
