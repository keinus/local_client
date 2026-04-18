function repeatedFiller(label, count) {
  const rows = [];
  for (let i = 0; i < count; i += 1) {
    rows.push(`${label} filler paragraph ${i}. Local retrieval should preserve context without drowning out the actual answer.`);
  }
  return rows.join('\n\n');
}

function buildLongLateHitDoc() {
  return [
    '# Overview',
    repeatedFiller('intro', 12),
    '## Registry Snapshot',
    repeatedFiller('middle', 8),
    'The provider registry snapshot is written to `data/secrets/provider-registry.json` after refresh.',
    repeatedFiller('tail', 6)
  ].join('\n\n');
}

function buildBenchmarkFixture() {
  return {
    docs: [
      {
        source_uri: 'doc://api',
        title: 'API Guide',
        text: [
          '# Auth',
          'Provider token is stored in the `data/secrets/provider-token.json` file.',
          '토큰 파일은 `data/secrets/provider-token.json` 경로에 저장된다.',
          '## Retry',
          'Use exponential backoff for retries.'
        ].join('\n\n')
      },
      {
        source_uri: 'doc://arch',
        title: 'Architecture',
        text: '# Overview\n\nThe repository has document ingestion, code indexing, retrieval routing, reranking, and a provider gateway.'
      },
      {
        source_uri: 'doc://cache',
        title: 'Cache Notes',
        text: '# Cache\n\nA provider token cache checksum is written to `/tmp/provider-cache-checksum.txt` for diagnostics.'
      },
      {
        source_uri: 'doc://late',
        title: 'Registry Guide',
        text: buildLongLateHitDoc()
      }
    ],
    repo_files: [
      {
        path: 'auth.js',
        content: [
          'export function loadToken() {',
          '  return process.env.PROVIDER_TOKEN || "";',
          '}',
          '',
          'export function refreshRegistry() {',
          '  return "data/secrets/provider-registry.json";',
          '}'
        ].join('\n')
      },
      {
        path: 'auth-cache.js',
        content: [
          'export function cacheProviderToken() {',
          '  return "/tmp/provider-cache";',
          '}'
        ].join('\n')
      },
      {
        path: 'graph.py',
        content: [
          'def build_dependency_graph(repo):',
          '    return {"repo": repo}',
          '',
          'def summarize_structure(repo):',
          '    return "graph"'
        ].join('\n')
      },
      {
        path: 'retry.py',
        content: [
          'def retry_with_backoff():',
          '    return "backoff"'
        ].join('\n')
      }
    ],
    doc_cases: [
      {
        id: 'doc-semantic-paraphrase',
        bucket: 'semantic paraphrase',
        scope: 'local',
        query: 'where do we keep the credential token file',
        expected_ids: ['doc://api'],
        key_field: 'source_uri'
      },
      {
        id: 'doc-lexical-trap',
        bucket: 'lexical trap',
        scope: 'local',
        query: 'provider token file location',
        expected_ids: ['doc://api'],
        key_field: 'source_uri'
      },
      {
        id: 'doc-korean-factual',
        bucket: 'korean factual',
        scope: 'local',
        query: '토큰 파일은 어디에 저장돼',
        expected_ids: ['doc://api'],
        key_field: 'source_uri'
      },
      {
        id: 'doc-global-theme',
        bucket: 'global theme',
        scope: 'global',
        query: 'overall architecture of the repository',
        expected_ids: ['doc://arch'],
        key_field: 'source_uri'
      },
      {
        id: 'doc-long-parent-late-hit',
        bucket: 'long parent late hit',
        scope: 'local',
        query: 'where is provider registry snapshot written',
        expected_ids: ['doc://late'],
        key_field: 'source_uri'
      },
      {
        id: 'doc-no-answer',
        bucket: 'no answer',
        scope: 'local',
        query: 'weather forecast for seoul tomorrow',
        expected_ids: [],
        expected_none: true,
        no_answer_max_score: 0.08,
        key_field: 'source_uri'
      }
    ],
    code_cases: [
      {
        id: 'code-korean-symbol',
        bucket: 'korean code symbol',
        scope: 'local',
        query: '토큰 읽는 함수',
        expected_ids: ['auth.js:1'],
        key_field: 'key'
      },
      {
        id: 'code-path-query',
        bucket: 'file path query',
        scope: 'local',
        query: 'auth-cache.js',
        expected_ids: ['auth-cache.js:1'],
        key_field: 'key'
      },
      {
        id: 'code-path-vs-symbol',
        bucket: 'path vs symbol',
        scope: 'local',
        query: 'cache provider token function',
        expected_ids: ['auth-cache.js:1'],
        key_field: 'key'
      },
      {
        id: 'code-structure-intent',
        bucket: 'structure intent',
        scope: 'local',
        query: 'dependency graph builder',
        expected_ids: ['graph.py:1'],
        key_field: 'key'
      }
    ]
  };
}

module.exports = {
  buildBenchmarkFixture
};
