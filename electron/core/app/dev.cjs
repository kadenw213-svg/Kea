// Developer aids, only in a development copy (never an installed Kea, where anything that can set an environment
// variable could otherwise load another page into Kea's window or run a script in it): the Vite dev server, and
// KEA_CAPTURE / KEA_EVAL (a screenshot after load, with a script run in the page first).
const { app } = require('electron');
const path = require('path');

const DEV_URL = app.isPackaged ? '' : process.env.VITE_DEV_SERVER_URL;
// KEA_WALK (with KEA_CAPTURE and KEA_EVAL): a folder the eval script saves screenshots into as it goes (devWalk.cjs).
const DEV_HOOKS = app.isPackaged ? {} : { capture: process.env.KEA_CAPTURE || '', eval: process.env.KEA_EVAL || '', walk: process.env.KEA_WALK || '' };
// KEA_DIST (dev checkouts only) points the window at another build folder, so test harnesses can run their own build.
const DIST = (!app.isPackaged && process.env.KEA_DIST) ? path.resolve(process.env.KEA_DIST) : path.join(__dirname, '..', '..', '..', 'dist');

module.exports = { DEV_URL, DEV_HOOKS, DIST };
