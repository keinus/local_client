const { defaultRagSettings } = require('../src/ragOptions');

function offlineRagConfig(overrides: any = {}) {
  return {
    ...defaultRagSettings(),
    ...overrides
  };
}

module.exports = {
  offlineRagConfig
};
