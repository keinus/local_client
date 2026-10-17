// Compatibility entry point; the current reader is covered by Living Catalog.
const { main } = require('./smoke-knowledge-living-catalog-ui');
main().catch((err) => {
  console.error(`SMOKE FAIL: ${err.message || err}`);
  process.exitCode = 1;
});
