/* eslint-disable no-console */
const path = require('node:path');
const { loadSecret } = require('../src/secretStore');

function main() {
  const dataRoot = process.env.DATA_ROOT;
  if (!dataRoot) {
    throw new Error('DATA_ROOT env is required');
  }
  const key = loadSecret(path.resolve(dataRoot), 'provider_key.bin');
  console.log(key);
}

try {
  main();
} catch (err) {
  console.error(err.message);
  process.exit(1);
}
