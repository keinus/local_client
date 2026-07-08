type TokenLimitType = 'input' | 'output';
type TokenCount = number;

const DEFAULT_TOKEN_LIMIT: TokenCount = 131_072;
const DEFAULT_OUTPUT_TOKEN_LIMIT: TokenCount = 32_000;
const ESCALATED_MAX_TOKENS: TokenCount = 64_000;

const LIMITS = {
  '4k': 4_096,
  '8k': 8_192,
  '16k': 16_384,
  '32k': 32_768,
  '64k': 65_536,
  '128k': 131_072,
  '192k': 196_608,
  '200k': 200_000,
  '256k': 262_144,
  '272k': 272_000,
  '384k': 384_000,
  '400k': 400_000,
  '512k': 524_288,
  '1m': 1_000_000
};

function parsePositiveIntegerEnvValue(raw) {
  if (raw === undefined) return undefined;
  const trimmed = String(raw || '').trim();
  if (!/^\d+$/.test(trimmed)) return undefined;
  const parsed = Number(trimmed);
  if (!Number.isSafeInteger(parsed) || parsed <= 0) return undefined;
  return parsed;
}

function normalizeModelId(model) {
  let value = String(model || '').toLowerCase().trim();
  value = value.replace(/^.*\//, '');
  value = value.split('|').pop() || value;
  value = value.split(':').pop() || value;
  value = value.replace(/\s+/g, '-');
  value = value.replace(/-preview/g, '');
  if (!/^qwen-(?:plus|flash|vl-max)-latest$/.test(value) && !/^kimi-k2-\d{4}$/.test(value)) {
    value = value.replace(
      /-(?:\d{4,}|\d+x\d+b|v\d+(?:\.\d+)*|(?<=-[^-]+-)\d+(?:\.\d+)+|latest|exp)$/g,
      ''
    );
  }
  value = value.replace(/-(?:\d?bit|int[48]|bf16|fp16|q[45]|quantized)$/g, '');
  return value;
}

const INPUT_PATTERNS: Array<[RegExp, TokenCount]> = [
  [/^gemini-3/, LIMITS['1m']],
  [/^gemini-/, LIMITS['1m']],
  [/^gpt-5/, LIMITS['272k']],
  [/^gpt-/, LIMITS['128k']],
  [/^o\d/, LIMITS['200k']],
  [/^claude-/, LIMITS['200k']],
  [/^qwen3-coder-plus/, LIMITS['1m']],
  [/^qwen3-coder-flash/, LIMITS['1m']],
  [/^qwen3\.\d/, LIMITS['1m']],
  [/^qwen-plus-latest$/, LIMITS['1m']],
  [/^qwen-flash-latest$/, LIMITS['1m']],
  [/^coder-model$/, LIMITS['1m']],
  [/^qwen3-max/, LIMITS['256k']],
  [/^qwen3-coder-/, LIMITS['256k']],
  [/^qwen/, LIMITS['256k']],
  [/^deepseek-v4/, LIMITS['1m']],
  [/^deepseek/, LIMITS['128k']],
  [/^glm-5(\.[01])?(-|$)/, 202_752],
  [/^glm-(?:[5-9]|\d{2,})/, LIMITS['1m']],
  [/^glm-/, 202_752],
  [/^minimax-m3/i, LIMITS['1m']],
  [/^minimax-m2\.5/i, LIMITS['192k']],
  [/^minimax-/i, LIMITS['200k']],
  [/^kimi-/, LIMITS['256k']],
  [/^seed-oss/, LIMITS['512k']]
];

const OUTPUT_PATTERNS: Array<[RegExp, TokenCount]> = [
  [/^gemini-3/, LIMITS['64k']],
  [/^gemini-/, LIMITS['8k']],
  [/^gpt-5/, LIMITS['128k']],
  [/^gpt-/, LIMITS['16k']],
  [/^o\d/, LIMITS['128k']],
  [/^claude-opus-4-6/, LIMITS['128k']],
  [/^claude-sonnet-4-6/, LIMITS['64k']],
  [/^claude-/, LIMITS['64k']],
  [/^qwen3\.\d/, LIMITS['64k']],
  [/^coder-model$/, LIMITS['64k']],
  [/^qwen/, LIMITS['32k']],
  [/^deepseek-v4/, LIMITS['384k']],
  [/^deepseek-reasoner/, LIMITS['64k']],
  [/^deepseek-r1/, LIMITS['64k']],
  [/^deepseek-chat/, LIMITS['8k']],
  [/^glm-5(?:\.\d+)?(?:-|$)/, LIMITS['128k']],
  [/^glm-4\.7/, LIMITS['16k']],
  [/^minimax-m2\.5/i, LIMITS['64k']],
  [/^kimi-k2\.5/, LIMITS['32k']]
];

function findTokenLimit(model, type: TokenLimitType = 'input') {
  const normalized = normalizeModelId(model);
  const patterns = type === 'output' ? OUTPUT_PATTERNS : INPUT_PATTERNS;
  for (const [regex, limit] of patterns) {
    if (regex.test(normalized)) return limit;
  }
  return undefined;
}

function hasExplicitOutputLimit(model) {
  const normalized = normalizeModelId(model);
  return OUTPUT_PATTERNS.some(([regex]) => regex.test(normalized));
}

function knownTokenLimit(model, type: TokenLimitType = 'input') {
  return findTokenLimit(model, type);
}

function tokenLimit(model, type: TokenLimitType = 'input') {
  return knownTokenLimit(model, type) || (type === 'output' ? DEFAULT_OUTPUT_TOKEN_LIMIT : DEFAULT_TOKEN_LIMIT);
}

module.exports = {
  DEFAULT_OUTPUT_TOKEN_LIMIT,
  DEFAULT_TOKEN_LIMIT,
  ESCALATED_MAX_TOKENS,
  LIMITS,
  hasExplicitOutputLimit,
  knownTokenLimit,
  normalizeModelId,
  parsePositiveIntegerEnvValue,
  tokenLimit
};
