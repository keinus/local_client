const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const {
  ensureAgenticHome,
  agenticProfileMemoryPath,
  agenticUserMemoryPath,
  agenticWorkspaceMemoryPath
} = require('./privateHome');
const { loadProjectContext } = require('./projectContext');
const { savePromptSnapshot } = require('./promptSnapshotStore');

function sha256(value) {
  return crypto.createHash('sha256').update(String(value || '')).digest('hex');
}

function readTextIfExists(filePath, maxChars = 30000) {
  try {
    if (!fs.existsSync(filePath)) return '';
    if (!fs.statSync(filePath).isFile()) return '';
    return fs.readFileSync(filePath, 'utf8').slice(0, maxChars);
  } catch {
    return '';
  }
}

function summarizeWorkspacePolicy(policy: any = {}) {
  return {
    readRoots: Array.isArray(policy.readRoots) ? policy.readRoots : [],
    writeMode: String(policy.writeMode || 'ask'),
    executeMode: String(policy.executeMode || 'ask'),
    denyPatterns: Array.isArray(policy.denyPatterns) ? policy.denyPatterns : [],
    allowSymlinks: policy.allowSymlinks === true
  };
}

function formatProjectContext(snapshot) {
  const files = Array.isArray(snapshot?.files) ? snapshot.files : [];
  if (!files.length) return 'No project context files were found.';
  return files.map((file) => [
    `### ${file.relativePath}`,
    String(file.content || '').trim()
  ].join('\n')).join('\n\n');
}

function formatMemorySnapshot(memory) {
  const sections = [];
  if (memory.user.trim()) sections.push(['### USER.md', memory.user.trim()].join('\n'));
  if (memory.profile.trim()) sections.push(['### MEMORY.md', memory.profile.trim()].join('\n'));
  if (memory.workspace.trim()) sections.push(['### Workspace MEMORY.md', memory.workspace.trim()].join('\n'));
  return sections.length ? sections.join('\n\n') : 'No memory entries are currently available.';
}

function hasTool(toolNames, names) {
  const set = new Set((Array.isArray(toolNames) ? toolNames : []).map((name) => String(name || '').trim()));
  return names.some((name) => set.has(name));
}

function toolGuidance(toolNames) {
  const sections = [];
  if (hasTool(toolNames, ['memory', 'memory_write', 'memory_read'])) {
    sections.push([
      '### Memory Guidance',
      'You have persistent memory across sessions. Save durable facts using the memory tool: user preferences, environment details, tool quirks, and stable conventions.',
      'Do not save temporary task progress, PR numbers, commit SHAs, or short-lived TODO state to memory; use session_search or todo for that.'
    ].join('\n'));
  }
  if (hasTool(toolNames, ['session_search'])) {
    sections.push([
      '### Session Search Guidance',
      'When the user references something from a past conversation or relevant cross-session context may exist, use session_search before asking them to repeat themselves.'
    ].join('\n'));
  }
  if (hasTool(toolNames, ['skills_list', 'skill_view'])) {
    sections.push([
      '### Skills Guidance',
      'Use skills_list to discover local skills and skill_view to progressively load only the skill document needed for the current task.'
    ].join('\n'));
  }
  if (hasTool(toolNames, ['kanban_show', 'kanban_list', 'kanban_complete', 'kanban_block'])) {
    sections.push([
      '### Kanban Guidance',
      'Kanban tools are the durable multi-agent coordination surface. Use kanban_show to orient, heartbeat during long work, block on genuine ambiguity, and complete with a structured handoff.'
    ].join('\n'));
  }
  if (toolNames.length) {
    sections.push([
      '### Tool Use Enforcement',
      'When you say you will inspect, modify, run, search, or delegate, make the corresponding tool call instead of merely describing future action.'
    ].join('\n'));
  }
  return sections.length ? sections.join('\n\n') : 'No tool-specific guidance is active.';
}

function buildAgenticSystemPrompt(input: any = {}) {
  const workspace = input.workspaceContext && typeof input.workspaceContext === 'object'
    ? input.workspaceContext
    : {};
  const dataRoot = String(input.dataRoot || '').trim();
  const workspaceRoot = String(workspace.workspaceRoot || workspace.root || '').trim();
  const workspaceId = String(workspace.workspaceId || workspace.workspace_id || '').trim();
  const policy = workspace.policy && typeof workspace.policy === 'object' ? workspace.policy : {};
  const toolNames = Array.isArray(input.toolNames) ? input.toolNames.map((name) => String(name || '').trim()).filter(Boolean) : [];
  const sessionId = String(input.sessionId || '').trim();
  const model = String(input.model || '').trim();
  const now = String(input.now || new Date().toISOString());
  const policySummary = summarizeWorkspacePolicy(policy);
  const projectContext = workspaceRoot
    ? loadProjectContext(workspaceRoot, policy)
    : { files: [], hash: '', totalChars: 0 };
  const home = dataRoot ? ensureAgenticHome(dataRoot) : null;
  const memory = dataRoot
    ? {
        user: readTextIfExists(agenticUserMemoryPath(dataRoot)),
        profile: readTextIfExists(agenticProfileMemoryPath(dataRoot)),
        workspace: workspaceId ? readTextIfExists(agenticWorkspaceMemoryPath(dataRoot, workspaceId)) : ''
      }
    : { user: '', profile: '', workspace: '' };
  const memoryHash = sha256(JSON.stringify(memory));
  const toolsetHash = sha256(JSON.stringify(toolNames));

  const stable = {
    runtime: 'private-agent-compatible',
    toolNames,
    toolsetHash
  };
  const context = {
    workspaceId,
    workspaceRoot,
    projectContextHash: projectContext.hash,
    policyHash: String(workspace.policyHash || input.policyHash || ''),
    policy: policySummary
  };
  const volatilePart = {
    now,
    sessionId,
    model,
    memoryHash,
    agenticHome: home?.root || ''
  };

  const systemPrompt = [
    '## Stable Instructions',
    'You are running in Agentic mode.',
    'Use the selected workspace as the default working directory for project context, file tools, terminal tools, process tools, and delegated agents.',
    'Do not assume an arbitrary workspace path. Use the workspace context provided here.',
    'Respect the policy summary. Write and execute actions require approval unless the policy explicitly allows them.',
    '',
    '## Context Block',
    '## Workspace',
    `workspace_id: ${workspaceId || '(none)'}`,
    `workspace_root: ${workspaceRoot || '(none)'}`,
    `policy_hash: ${context.policyHash || '(none)'}`,
    `policy_summary: ${JSON.stringify(policySummary)}`,
    '',
    '## Available Tools',
    toolNames.length ? toolNames.join(', ') : '(none)',
    '',
    '## Tool Guidance',
    toolGuidance(toolNames),
    '',
    '## Project Context',
    formatProjectContext(projectContext),
    '',
    '## Memory Snapshot',
    formatMemorySnapshot(memory),
    '',
    '## Volatile State',
    '## Runtime',
    `session_id: ${sessionId || '(pending)'}`,
    `model: ${model || '(default)'}`,
    `timestamp: ${now}`
  ].join('\n');

  const snapshot = dataRoot
    ? savePromptSnapshot(dataRoot, {
        systemPrompt,
        stable,
        context,
        volatile: volatilePart
      })
    : { hash: '', systemPrompt, stable, context, volatile: volatilePart };

  return {
    systemPrompt,
    snapshotHash: snapshot.hash,
    stable,
    context,
    volatile: volatilePart,
    projectContext,
    memory,
    memoryHash,
    toolsetHash
  };
}

module.exports = {
  summarizeWorkspacePolicy,
  buildAgenticSystemPrompt
};
