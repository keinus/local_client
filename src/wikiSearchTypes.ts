export type WikiSearchChannel = 'ann' | 'bm25' | 'ngram' | 'exact' | 'graph';

export const WIKI_SEARCH_CHANNEL_MASK = Object.freeze({
  lexical: 1,
  vector: 2,
  graph: 4,
  head: 8
});

export const WIKI_SEARCH_PRIMARY_MASK =
  WIKI_SEARCH_CHANNEL_MASK.lexical |
  WIKI_SEARCH_CHANNEL_MASK.graph |
  WIKI_SEARCH_CHANNEL_MASK.head;

export const WIKI_SEARCH_ALL_MASK =
  WIKI_SEARCH_PRIMARY_MASK |
  WIKI_SEARCH_CHANNEL_MASK.vector;

export interface WikiSearchGenerationManifest {
  manifest_id: 'active';
  schema_version: number;
  generation: number;
  chunks_table: string;
  vectors_table: string;
  edges_table: string;
  heads_table: string;
  embedding_fingerprint: string;
  projection_hash: string;
  activated_at: string;
}

export interface WikiSearchChunkCandidate {
  channel: WikiSearchChannel;
  rank: number;
  chunk_id: string;
  doc_id: string;
  revision: number;
  raw_score: number;
  [key: string]: any;
}

export interface WikiSearchMatchedChunk {
  chunk_id: string;
  chunk_index: number;
  heading: string;
  text: string;
  char_start: number;
  char_end: number;
  start_line: number;
  end_line: number;
  score: number;
  sources: WikiSearchChannel[];
}

export interface WikiSearchHit {
  id: string;
  doc_id: string;
  revision: number;
  path: string;
  title: string;
  summary: string;
  type: string;
  layer: string;
  status: string;
  freshness_status: string;
  tags: string[];
  tags_text: string;
  search_score: number;
  fusion_score: number;
  search_sources: WikiSearchChannel[];
  search_rank_details: Partial<Record<WikiSearchChannel, number>>;
  matched_chunks: WikiSearchMatchedChunk[];
  retrieval_text: string;
  [key: string]: any;
}

export interface WikiSearchTimingBreakdown {
  total_ms: number;
  manifest_ms: number;
  query_prepare_ms: number;
  embedding_ms: number;
  ann_ms: number;
  bm25_ms: number;
  ngram_ms: number;
  seed_rrf_ms: number;
  graph_ms: number;
  final_rrf_ms: number;
  head_validate_ms: number;
  fetch_ms: number;
  [key: string]: number;
}
