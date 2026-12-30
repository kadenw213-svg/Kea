// Writes plugin/server/snapshot.json: the tools and the instructions as the service has them, for the bridge to give
// Claude Code before the service has answered. `--check` fails when the file is out of date (npm test runs it).
'use strict';
const fs = require('fs');
const path = require('path');
const { TOOLS, INSTRUCTIONS } = require('../service/core/tools.cjs');

const file = path.join(__dirname, '..', 'plugin', 'server', 'snapshot.json');
const want = `${JSON.stringify({ instructions: INSTRUCTIONS, tools: TOOLS }, null, 1)}\n`;
if (INSTRUCTIONS.length > 4000) {
  console.error(`The instructions are ${INSTRUCTIONS.length} characters; Claude Code cuts them at 4,096.`);
  process.exit(1);
}
if (process.argv.includes('--check')) {
  const have = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
  if (have !== want) {
    console.error('plugin/server/snapshot.json is out of date: run `npm run snapshot`.');
    process.exit(1);
  }
} else {
  fs.writeFileSync(file, want);
  console.log(`snapshot.json: ${TOOLS.length} tools, instructions ${INSTRUCTIONS.length} characters`);
}
