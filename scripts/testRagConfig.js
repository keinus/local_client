const { defaultRagSettings } = require('../src/ragOptions');

function offlineRagConfig(overrides = {}) {
  return {
    ...defaultRagSettings(),
    ...overrides
  };
}

module.exports = {
  offlineRagConfig
};
