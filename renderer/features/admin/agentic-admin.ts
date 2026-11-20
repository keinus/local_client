const { createAdminAgentRuntimePage } = require('./pages/agent-runtime');
const { createAdminMcpPage } = require('./pages/mcp');
const { createAdminSkillsPage } = require('./pages/skills');

function createAgenticAdminView(dependencies) {
  const skills = createAdminSkillsPage(dependencies);
  const mcp = createAdminMcpPage(dependencies);
  const runtime = createAdminAgentRuntimePage(dependencies);
  return {
    adminSkillKey: skills.adminSkillKey,
    adminSkillByKey: skills.adminSkillByKey,
    filteredAdminSkills: skills.filteredAdminSkills,
    adminSkillsHtml: skills.adminSkillsHtml,
    renderAdminSkills: skills.renderAdminSkills,
    defaultSkillTemplate: skills.defaultSkillTemplate,
    defaultAgenticMcpSettings: mcp.defaultAgenticMcpSettings,
    adminAgenticMcpSavedJson: mcp.adminAgenticMcpSavedJson,
    adminAgenticMcpJson: mcp.adminAgenticMcpJson,
    validateAdminMcpJson: mcp.validateAdminMcpJson,
    adminAgenticMcpSecretWarning: mcp.adminAgenticMcpSecretWarning,
    updateAdminMcpSecretWarning: mcp.updateAdminMcpSecretWarning,
    adminMcpInstalledRows: mcp.adminMcpInstalledRows,
    adminMcpRowById: mcp.adminMcpRowById,
    adminMcpManagementHtml: mcp.adminMcpManagementHtml,
    renderAdminMcpPanel: mcp.renderAdminMcpPanel,
    renderAdminMcpUi: mcp.renderAdminMcpUi,
    adminAgenticProcessesHtml: runtime.adminAgenticProcessesHtml,
    adminAgenticRuntimeHtml: runtime.adminAgenticRuntimeHtml,
    renderAdminAgenticRuntimeStatus: runtime.renderAdminAgenticRuntimeStatus,
    adminAgenticToolsHtml: runtime.adminAgenticToolsHtml
  };
}

module.exports = { createAgenticAdminView };
