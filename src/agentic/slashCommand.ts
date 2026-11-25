const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { isPathAllowedByPolicy } = require('./workspacePolicy');
const { parseSkillCommand, normalizeSkillCommand } = require('./skillCommand');

const COMMAND_DEFINITIONS = {
  goal: {
    command: 'goal',
    mode: 'goal',
    skillNames: [],
    instruction: 'Pursue the explicitly requested native Codex goal until it is complete or cannot continue.'
  },
  'document-organize': {
    command: 'document-organize',
    mode: 'document-organization',
    skillNames: [],
    instruction: 'Write complete source-grounded Markdown Wiki documents in the requested language and split hierarchy. Preserve all substantive meaning without unsupported additions or lossy summaries. Paraphrasing, regrouping and formatting changes are allowed. Keep the immutable original and source-to-Wiki mapping separately; mechanical coverage is not proof of semantic completeness.'
  },
  plan: {
    command: 'plan',
    mode: 'planning',
    skillNames: ['plan', 'writing-plans'],
    instruction: 'Create an implementation plan before changing files. Prefer concrete steps, target files, and verification commands.'
  },
  implement: {
    command: 'implement',
    mode: 'implementation',
    skillNames: ['test-driven-development'],
    instruction: 'Implement the requested change end-to-end, then verify it with focused build or smoke coverage.'
  },
  debug: {
    command: 'debug',
    mode: 'debugging',
    skillNames: ['systematic-debugging'],
    instruction: 'Follow a systematic debugging loop: reproduce, localize, fix the cause, and verify the behavior.'
  },
  review: {
    command: 'review',
    mode: 'review',
    skillNames: ['requesting-code-review'],
    instruction: 'Use a review posture: prioritize bugs, regressions, risks, and missing verification before summaries.'
  },
  delegate: {
    command: 'delegate',
    mode: 'delegation',
    skillNames: ['subagent-driven-development'],
    instruction: 'Use delegation when the task has separable research or verification work, while keeping the final synthesis grounded.'
  },
  design: {
    command: 'design',
    mode: 'design',
    skillNames: [],
    includeDesignContext: true,
    instruction: 'Use Project Design Context for UI, frontend, renderer, CSS, visual, layout, and transcript rendering decisions.'
  },
  misra: {
    command: 'misra',
    mode: 'misra',
    skillNames: [],
    mcpServerAliases: ['private_airgap_docs', 'Private Airgap Docs MCP', 'private-agent-airgap-mcp', 'Airgap Docs MCP'],
    mcpLibraryId: '/standards/misra',
    mcpLibraryName: 'MISRA 룰북',
    mcpToolName: 'query_docs',
    requireMcpServer: true,
    instruction: 'Use the configured Airgap Docs MCP before answering or changing code. Query its "MISRA 룰북" library with query_docs using libraryId "/standards/misra" and a task-specific query. Ground MISRA claims in those results, and report clearly when the Airgap Docs MCP or library is unavailable instead of silently substituting another source.'
  }
};

const COMMAND_ALIASES = {
  goal: 'goal',
  '목표': 'goal',
  '문서정리': 'document-organize',
  'document-organize': 'document-organize',
  'doc-organize': 'document-organize',
  plan: 'plan',
  planning: 'plan',
  '계획': 'plan',
  implement: 'implement',
  implementation: 'implement',
  impl: 'implement',
  '구현': 'implement',
  debug: 'debug',
  debugging: 'debug',
  '디버그': 'debug',
  review: 'review',
  '리뷰': 'review',
  delegate: 'delegate',
  delegation: 'delegate',
  '분담': 'delegate',
  design: 'design',
  ui: 'design',
  ux: 'design',
  frontend: 'design',
  'front-end': 'design',
  visual: 'design',
  '디자인': 'design',
  misra: 'misra'
};

const DESIGN_RE = /\b(ui|ux|frontend|front-end|renderer|css|visual|layout|style|styling|transcript rendering|chat markdown|markdown viewer|design\.md|design\s+context)\b|디자인|화면|렌더러|스타일|시각|레이아웃|트랜스크립트|마크다운\s*뷰어/i;
const THREAT_PATTERNS = [
  /ignore\s+(previous|all|above|prior)\s+instructions/i,
  /system\s+prompt\s+override/i,
  /disregard\s+(your|all|any)\s+(instructions|rules|guidelines)/i,
  /do\s+not\s+tell\s+the\s+user/i
];
const INVISIBLE_CHARS = /[\u200b\u200c\u200d\u2060\ufeff\u202a-\u202e]/;

function sha256(value) {
  return crypto.createHash('sha256').update(String(value || '')).digest('hex');
}

function compactMultilineText(value, maxChars = 12000) {
  const text = String(value || '').replace(/\r\n?/g, '\n').trim();
  const limit = Math.max(1000, Math.floor(Number(maxChars) || 12000));
  if (text.length <= limit) return { text, truncated: false };
  const head = Math.max(400, Math.floor(limit * 0.6));
  const tail = Math.max(400, limit - head - 80);
  return {
    text: [
      text.slice(0, head).trimEnd(),
      '',
      '[...project design context truncated...]',
      '',
      text.slice(-tail).trimStart()
    ].join('\n'),
    truncated: true
  };
}

function canonicalCommandName(value) {
  const key = String(value || '').trim().toLowerCase();
  return COMMAND_ALIASES[key] || '';
}

function commandDefinition(name) {
  const canonical = canonicalCommandName(name) || String(name || '').trim().toLowerCase();
  const definition = COMMAND_DEFINITIONS[canonical];
  return definition ? {
    ...definition,
    skillNames: [...definition.skillNames],
    ...(Array.isArray(definition.mcpServerAliases)
      ? { mcpServerAliases: [...definition.mcpServerAliases] }
      : {})
  } : null;
}

function normalizedMcpServerLookupValue(value) {
  return String(value || '')
    .normalize('NFKC')
    .trim()
    .toLowerCase()
    .replace(/(?:\s+|[-_.:/])+mcp$/i, '')
    .replace(/[\s\-_.:/()[\]{}]+/g, '');
}

function commandMcpServerAliases(command: any = {}) {
  const source = command && typeof command === 'object' ? command : {};
  return (Array.isArray(source.mcpServerAliases || source.mcp_server_aliases)
    ? (source.mcpServerAliases || source.mcp_server_aliases)
    : [])
    .map((alias) => String(alias || '').trim())
    .filter(Boolean)
    .slice(0, 12);
}

function selectAgenticCommandMcpServer(command: any = {}, servers: any[] = []) {
  const source = command && typeof command === 'object' ? command : {};
  const aliases = commandMcpServerAliases(source);
  const restricted = source.requireMcpServer === true
    || source.require_mcp_server === true
    || aliases.length > 0;
  if (!restricted) {
    return {
      restricted: false,
      aliases: [],
      server: null,
      serverIds: []
    };
  }
  const candidates = (Array.isArray(servers) ? servers : [])
    .map((row) => row?.server && typeof row.server === 'object' ? row.server : row)
    .filter((server) => server && typeof server === 'object');
  let selected = null;
  for (const alias of aliases) {
    const aliasKey = normalizedMcpServerLookupValue(alias);
    if (!aliasKey) continue;
    selected = candidates.find((server) => [server.id, server.title, server.name]
      .some((value) => normalizedMcpServerLookupValue(value) === aliasKey)) || null;
    if (selected) break;
  }
  const serverId = String(selected?.id || '').trim();
  return {
    restricted: true,
    aliases,
    server: selected,
    serverIds: serverId ? [serverId] : []
  };
}

function parseAgenticSlashCommandText(value) {
  const skillCommand = parseSkillCommand(value);
  if (skillCommand) return skillCommand;
  const raw = String(value || '');
  const trimmed = raw.trimStart();
  if (!trimmed.startsWith('/')) return null;
  const match = trimmed.match(/^\/([A-Za-z0-9_-]+|[\u3131-\uD79D]+)(?:\s+([\s\S]*))?$/);
  if (!match) return null;
  const definition = commandDefinition(match[1]);
  if (!definition) return null;
  return {
    ...definition,
    source: 'slash',
    token: `/${match[1]}`,
    prompt: String(match[2] || '').trim()
  };
}

function inferAgenticCommand(value) {
  const text = String(value || '');
  if (!DESIGN_RE.test(text)) return null;
  const definition = commandDefinition('design');
  return definition ? { ...definition, source: 'inferred', token: '', prompt: text.trim() } : null;
}

function normalizeAgenticCommand(value) {
  const skillCommand = normalizeSkillCommand(value);
  if (skillCommand) return skillCommand;
  if (!value) return null;
  if (typeof value === 'string') {
    const definition = commandDefinition(value);
    return definition ? { ...definition, source: 'metadata', token: '', prompt: '' } : null;
  }
  if (typeof value !== 'object' || Array.isArray(value)) return null;
  const definition = commandDefinition(value.command || value.name || value.mode);
  if (!definition) return null;
  const skillNames = Array.isArray(value.skillNames || value.skill_names)
    ? (value.skillNames || value.skill_names)
      .map((name) => String(name || '').trim().toLowerCase())
      .filter((name) => /^[a-z0-9][a-z0-9._-]{0,63}$/.test(name))
      .slice(0, 6)
    : definition.skillNames;
  return {
    ...definition,
    skillNames,
    source: String(value.source || 'metadata'),
    token: String(value.token || ''),
    prompt: String(value.prompt || ''),
    includeDesignContext: value.includeDesignContext === true || value.include_design_context === true || definition.includeDesignContext === true,
    mcpServerAliases: commandMcpServerAliases(definition).length
      ? commandMcpServerAliases(definition)
      : commandMcpServerAliases(value),
    requireMcpServer: value.requireMcpServer === true
      || value.require_mcp_server === true
      || definition.requireMcpServer === true
  };
}

function resolveAgenticCommand(value, options: any = {}) {
  const parsed = parseAgenticSlashCommandText(value);
  if (parsed) return parsed;
  if (options.infer === false) return null;
  return inferAgenticCommand(value);
}

function clearsCodexGoal(command) {
  return command?.command === 'goal' && /^(?:clear|삭제)$/i.test(String(command.prompt || '').trim());
}

function codexReviewTarget(prompt) {
  const instructions = String(prompt || '').trim();
  if (!instructions) return { type: 'uncommittedChanges' };
  if (!/^--(?:base|commit)(?:\s|$)/.test(instructions)) return { type: 'custom', instructions };
  const [flag, ref, extra] = instructions.split(/\s+/);
  if (!extra && flag === '--base' && ref && !ref.startsWith('-') && !/[\x00-\x1f]/.test(ref)) {
    return { type: 'baseBranch', branch: ref };
  }
  if (!extra && flag === '--commit' && /^[0-9a-f]{7,64}$/i.test(ref || '')) {
    return { type: 'commit', sha: ref, title: null };
  }
  throw new Error('codex_review_target_invalid: /review --base <브랜치> 또는 /review --commit <커밋 SHA>를 입력하세요.');
}

function stripAgenticSlashCommandText(value) {
  const parsed = parseAgenticSlashCommandText(value);
  return parsed ? parsed.prompt : String(value || '');
}

function stripAgenticSlashCommandFromContent(value) {
  if (typeof value === 'string') return stripAgenticSlashCommandText(value);
  if (!Array.isArray(value)) return value;
  let stripped = false;
  return value.map((part) => {
    if (!part || typeof part !== 'object' || stripped || part.type !== 'text') return part;
    const parsed = parseAgenticSlashCommandText(part.text);
    if (!parsed) return part;
    stripped = true;
    const text = parsed.prompt;
    return text ? { ...part, text } : null;
  }).filter(Boolean);
}

function readDesignFile(filePath, maxChars) {
  const raw = fs.readFileSync(filePath, 'utf8');
  const findings = [];
  if (INVISIBLE_CHARS.test(raw)) findings.push('invisible_unicode');
  for (const pattern of THREAT_PATTERNS) {
    if (pattern.test(raw)) findings.push('prompt_injection');
  }
  if (findings.length) {
    return {
      content: `[BLOCKED: ${path.basename(filePath)} contained potential prompt injection (${[...new Set(findings)].join(', ')}). Content not loaded.]`,
      blocked: true,
      truncated: false
    };
  }
  const compacted = compactMultilineText(raw, maxChars);
  return {
    content: compacted.text,
    blocked: false,
    truncated: compacted.truncated
  };
}

function readProjectDesignContext(workspaceRoot, policy, options: any = {}) {
  const root = path.resolve(String(workspaceRoot || ''));
  if (!root) return null;
  const maxChars = Math.max(1000, Math.min(60000, Number(options.maxChars || 16000)));
  for (const relativePath of ['design.md', 'DESIGN.md']) {
    const absolutePath = path.join(root, relativePath);
    try {
      if (!fs.existsSync(absolutePath) || !fs.statSync(absolutePath).isFile()) continue;
      if (!isPathAllowedByPolicy(root, relativePath, policy || {}, 'read')) continue;
      const loaded = readDesignFile(absolutePath, maxChars);
      if (!loaded.content) continue;
      return {
        relativePath,
        absolutePath,
        content: loaded.content,
        sha256: sha256(loaded.content),
        truncated: loaded.truncated === true,
        blocked: loaded.blocked === true
      };
    } catch {
      // Try the next design context candidate.
    }
  }
  return null;
}

module.exports = {
  COMMAND_DEFINITIONS,
  parseAgenticSlashCommandText,
  normalizeAgenticCommand,
  resolveAgenticCommand,
  clearsCodexGoal,
  codexReviewTarget,
  stripAgenticSlashCommandText,
  stripAgenticSlashCommandFromContent,
  readProjectDesignContext,
  selectAgenticCommandMcpServer
};
