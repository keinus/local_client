/* eslint-disable no-console */
const { buildDuckDuckGoMcpPackage } = require('./duckduckgo-mcp-package');

async function main() {
  const result = await buildDuckDuckGoMcpPackage({ clean: true });
  console.log(JSON.stringify(result));
}

main().catch((err) => {
  console.error(`BUILD FAIL: ${String(err?.stack || err)}`);
  process.exit(1);
});
