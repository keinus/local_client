/* eslint-disable no-console */
const { buildSerenaMcpPackage } = require('./serena-mcp-package');

buildSerenaMcpPackage().then((result) => {
  console.log(JSON.stringify(result));
}).catch((err) => {
  console.error(`BUILD FAIL: ${String(err?.stack || err)}`);
  process.exit(1);
});
