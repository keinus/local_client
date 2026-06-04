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
const { listSkills } = require('./skillStore');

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
  if (hasTool(toolNames, ['terminal', 'process'])) {
    sections.push([
      '### Terminal Guidance',
      'This project targets Windows. When you request console commands through terminal or code_execution helpers, write direct console commands in Windows PowerShell syntax.',
      'Do not use bash/sh-only syntax such as export, rm -rf, grep pipelines, or POSIX heredocs for direct terminal commands.',
      "Use PowerShell conventions such as $env:NAME='value', Get-Content, Select-String, Copy-Item, Move-Item, Remove-Item, and Start-Process.",
      'npm scripts are separate from direct terminal commands: keep package.json scripts shell-neutral where practical, or explicitly invoke powershell.exe -NoProfile -ExecutionPolicy Bypass when a script must be PowerShell-specific.'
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

function privateAgentLoopGuidance(toolNames) {
  if (!Array.isArray(toolNames) || !toolNames.length) return '';
  return [
    '## Private Agent Tool Loop',
    'Agentic mode must run as a private-agent-compatible tool loop. Do not switch into a RAG-only long-form planner for workspace tasks.',
    'For multi-step work, use this loop until completion: create or update todo, call the necessary tools, inspect the tool/job result, update todo, then call the next needed tool.',
    'For codebase analysis, implementation, verification, file creation, file editing, git inspection, process checks, or command execution, continue the tool loop until the requested artifact or result is actually complete and verified.',
    'If a tool returns approval_required, stop claiming progress, surface that approval is required, and continue from the approved execution result after the user approves.',
    '',
    '## Execution Discipline',
    'ALWAYS use tools for file contents, file sizes, line counts, directory listings, git state, process state, command results, code execution, and verification.',
    'Do not answer from memory when search_files, read_file, terminal, execute_code, or another available tool can ground the answer.',
    'When the user asks to write or modify a file, call write_file or patch. After the write succeeds, verify the file exists and contains the expected content before finalizing.',
    'A final answer is valid only after the requested artifact or action has landed in tool output; do not use final text to describe work that still needs tool execution.',
    'When the task is broad or has more than one step, call todo first to establish the job plan, then keep updating todo as tool results arrive.',
    'Every assistant turn should either make tool calls that advance the job or deliver a final result that has already been completed and verified.'
  ].join('\n');
}

function skillsSystemPrompt({ dataRoot, toolNames }) {
  if (!hasTool(toolNames, ['skills_list', 'skill_view'])) return '';
  let skills = [];
  try {
    skills = listSkills({ dataRoot, includeExternal: true }).slice(0, 200);
  } catch {
    skills = [];
  }
  const rows = skills.map((skill) => {
    const name = String(skill.name || '').trim();
    const description = String(skill.description || skill.title || '').replace(/\s+/g, ' ').trim();
    return name ? `- ${name}: ${description || 'No description.'}` : '';
  }).filter(Boolean);
  return [
    '## Skills (mandatory)',
    'Available skills are listed below. If the user request matches a skill even partially, you MUST call skill_view for that skill before acting. Use skills_list when you need to search or refresh the list.',
    rows.length ? rows.join('\n') : '- No skills discovered.'
  ].join('\n');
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
    privateAgentLoopGuidance(toolNames),
    '',
    skillsSystemPrompt({ dataRoot, toolNames }),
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
