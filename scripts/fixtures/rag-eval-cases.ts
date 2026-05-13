const seedDocs = [
  {
    layer: 'wiki',
    type: 'concept',
    path: 'wiki/concepts/eval-semantic-indexing.md',
    title: 'Eval Semantic Indexing',
    summary: 'Semantic indexing rebuilds use the embedding provider and LanceDB table fingerprint.',
    bodyMarkdown: '# Eval Semantic Indexing\n\nSemantic vector rebuild policy uses actual embedding vectors and the identifier EVAL-EMBED-42.',
    tags: ['eval', 'semantic']
  },
  {
    layer: 'wiki',
    type: 'concept',
    path: 'wiki/concepts/eval-graph-seed.md',
    title: 'Eval Graph Seed',
    summary: 'Bridge retrieval anchor alpha points to a neighboring concept.',
    bodyMarkdown: '# Eval Graph Seed\n\nBridge retrieval anchor alpha points to [[wiki/concepts/eval-graph-neighbor.md|Eval Graph Neighbor]].',
    tags: ['eval', 'graph']
  },
  {
    layer: 'wiki',
    type: 'concept',
    path: 'wiki/concepts/eval-graph-neighbor.md',
    title: 'Eval Graph Neighbor',
    summary: 'Neighbor page connected through a Wiki link.',
    bodyMarkdown: '# Eval Graph Neighbor\n\nThe linked neighbor carries required identifier GRAPH-LINK-900 for evaluation.',
    tags: ['eval', 'graph']
  }
];

const cases = [
  {
    id: 'semantic-indexing',
    query: 'semantic vector rebuild embedding provider',
    topK: 5,
    expectedPaths: ['wiki/concepts/eval-semantic-indexing.md'],
    requiredIdentifiers: ['EVAL-EMBED-42']
  },
  {
    id: 'graph-neighbor',
    query: 'bridge retrieval anchor alpha',
    topK: 5,
    expectedPaths: [
      'wiki/concepts/eval-graph-seed.md',
      'wiki/concepts/eval-graph-neighbor.md'
    ],
    requiredIdentifiers: ['GRAPH-LINK-900']
  }
];

module.exports = {
  seedDocs,
  cases
};
