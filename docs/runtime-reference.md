# 코드에서 생성한 런타임 기준표

> 이 파일은 `npm run docs:sync`로 생성합니다. 설명 문서는 수정하되 이 표는 직접 편집하지 않습니다.

- 패키지: `personal-archive-desktop`
- 버전: `0.7.5`
- 앱 ID: `com.personalarchive.desktop`
- 패키징 제품명: `PrivateArchive`

## 기본값의 적용 범위

`src/config.ts`, `src/ragOptions.ts`, `src/agentic/agenticConfig.ts`의 새 설정 기본값입니다. 저장된 사용자 값, 정규화·마이그레이션, 모델별 override와 요청 metadata가 적용값을 바꿀 수 있습니다. 허용 범위와 재시작 여부는 [사용 매뉴얼](../manual.md)을 참고하세요.

upstream Base URL·token·profile·model은 환경 변수 또는 사용자 설정에서 오므로 값을 생성하지 않습니다. `UPSTREAM_BASE_URL`, `UPSTREAM_BEARER_TOKEN`, `UPSTREAM_PROFILE_ID`(미지정 시 `default`), `UPSTREAM_MODEL`을 읽습니다. 키와 토큰은 이 문서에 기록하지 않습니다.

일반 Chat RAG는 모델 입력 토큰 한도를 사용하며 아래 공용 문자/byte 기본값을 고정 상한으로 적용하지 않습니다. `wiki.databaseMode`는 로드 시 `file`, 임베딩 provider/model/dimensions는 내장 E5로 정규화됩니다. API path와 달리 Wiki 설정은 저장 후 재시작이 필요합니다.

## API 경로

| 설정 | 기본값 |
| --- | --- |
| `apiPaths.providerModelsPath` | `/v1/models` |
| `apiPaths.providerChatCompletionsPath` | `/v1/chat/completions` |
| `apiPaths.providerWikiDocsPath` | `/v1/wiki/docs` |
| `apiPaths.providerWikiQueryPath` | `/v1/wiki/query` |
| `apiPaths.upstreamModelCatalogPath` | `/v1/models` |
| `apiPaths.upstreamChatCompletionsPath` | `/v1/chat/completions` |

Provider models/chat은 Bearer key 인증입니다. Wiki docs/query는 loopback 주소를 검사하고 Authorization header가 있으면 거부합니다. 경로는 `src/apiPaths.ts`에서 정규화·검증합니다.

## 설정 기본값

| 설정 | 기본값 (JSON) |
| --- | --- |
| `provider.listenHost` | `"127.0.0.1"` |
| `provider.port` | `17373` |
| `provider.requestBodyMaxBytes` | `8388608` |
| `provider.upstreamTimeoutMs` | `900000` |
| `provider.upstreamTimeoutVersion` | `2` |
| `provider.rateLimitRpm` | `0` |
| `rag.enabledDefault` | `true` |
| `rag.contextMaxCharsTotal` | `64000` |
| `rag.contextDocsMaxChars` | `52000` |
| `rag.upstreamMaxBytes` | `100000` |
| `rag.docTopKDefault` | `25` |
| `rag.finalContextChunkCount` | `25` |
| `rag.graphContextMaxTokens` | `1200` |
| `rag.mcpSearchEnabled` | `true` |
| `rag.mcpSearchMaxServers` | `4` |
| `rag.mcpSearchMaxHits` | `8` |
| `rag.mcpSearchMaxLibrariesPerServer` | `3` |
| `rag.mcpSearchTimeoutMs` | `1900` |
| `rag.mcpSearchMaxCharsPerHit` | `6000` |
| `rag.reversePacking` | `true` |
| `rag.contextCompactionEnabled` | `true` |
| `rag.contextCompactionTimeoutMs` | `20000` |
| `rag.longContextSynthesisEnabled` | `true` |
| `rag.longContextSynthesisMinDocs` | `24` |
| `rag.longContextSynthesisGroupSize` | `10` |
| `rag.longContextSynthesisGroupMaxTokens` | `4096` |
| `rag.longContextSynthesisFinalMaxTokens` | `8192` |
| `agentic.rag.enabled` | `true` |
| `agentic.runtime.maxToolCalls` | `0` |
| `agentic.runtime.toolCheckpointInterval` | `200` |
| `agentic.runtime.maxParallelToolCalls` | `4` |
| `agentic.runtime.maxRepeatedRecoveryReason` | `3` |
| `agentic.runtime.maxDelegationDepth` | `1` |
| `agentic.runtime.maxConcurrentChildren` | `3` |
| `agentic.context.toolHistoryTokens` | `16000` |
| `agentic.context.memoryMaxChars` | `12000` |
| `agentic.context.projectMaxChars` | `24000` |
| `agentic.context.adaptiveTools` | `true` |
| `agentic.toolOutput.maxBytes` | `100000` |
| `agentic.toolOutput.maxLines` | `2000` |
| `agentic.toolOutput.maxLineLength` | `4000` |
| `agentic.toolOutput.persistOverBytes` | `60000` |
| `agentic.approvals.mode` | `"manual"` |
| `agentic.approvals.alwaysAllow` | `false` |
| `agentic.approvals.timeoutMs` | `300000` |
| `agentic.approvals.cronMode` | `"deny"` |
| `agentic.approvals.commandAllowlist` | `[]` |
| `agentic.terminal.backend` | `"local"` |
| `agentic.terminal.defaultTimeoutMs` | `300000` |
| `agentic.terminal.foregroundMaxTimeoutMs` | `1800000` |
| `agentic.terminal.dockerImage` | `"nikolaik/python-nodejs:python3.11-nodejs20"` |
| `agentic.terminal.singularityImage` | `"docker://nikolaik/python-nodejs:python3.11-nodejs20"` |
| `agentic.terminal.dockerVolumes` | `[]` |
| `agentic.terminal.dockerForwardEnv` | `[]` |
| `agentic.terminal.dockerEnv` | `{}` |
| `agentic.terminal.dockerMountCwdToWorkspace` | `false` |
| `agentic.terminal.dockerRunAsHostUser` | `false` |
| `agentic.terminal.dockerExtraArgs` | `[]` |
| `agentic.codeExecution.runtime` | `"python"` |
| `agentic.codeExecution.mode` | `"project"` |
| `agentic.codeExecution.pythonPath` | `""` |
| `agentic.codeExecution.timeoutMs` | `300000` |
| `agentic.codeExecution.maxToolCalls` | `50` |
| `agentic.codeExecution.stdoutMaxBytes` | `50000` |
| `agentic.codeExecution.allowedTools` | `["read_file","write_file","search_files","patch","terminal"]` |
| `agentic.skills.skillManageEnabled` | `true` |
| `agentic.skills.guardMode` | `"strict"` |
| `agentic.skills.maxSkillBytes` | `200000` |
| `agentic.skills.allowedSubdirs` | `["references","templates","scripts","assets"]` |
| `agentic.skills.bootstrapSkillNames` | `[]` |
| `agentic.mcp.enabled` | `false` |
| `agentic.mcp.maxRevealedTools` | `12` |
| `agentic.mcp.maxSchemaTokens` | `6000` |
| `agentic.mcp.discoveryTimeoutMs` | `5000` |
| `agentic.mcp.callTimeoutMs` | `300000` |
| `agentic.mcp.cacheTtlMs` | `30000` |
| `agentic.mcp.servers` | `[]` |
| `upstream.fileWriteChunkingEnabled` | `true` |
| `upstream.fileWriteChunkMaxChars` | `4000` |
| `upstream.modelOverrides` | `{}` |
| `wiki.databaseFile` | `"llm_wiki.sqlite"` |
| `wiki.databaseMode` | `"file"` |
| `wiki.databaseFlushOnClose` | `true` |
| `wiki.databaseRevisionKeepLatestPerDoc` | `10` |
| `wiki.databaseEventRetentionDays` | `30` |
| `wiki.databaseEventKeepMin` | `1000` |
| `wiki.databaseHistoryRetentionDays` | `180` |
| `wiki.databaseHistoryKeepThreads` | `500` |
| `wiki.databaseHistoryMessagesPerThread` | `500` |
| `wiki.maxRawSourceChars` | `40000` |
| `wiki.richImportEnabled` | `true` |
| `wiki.compositionFirstResponseTimeoutMs` | `180000` |
| `wiki.compositionIdleTimeoutMs` | `60000` |
| `wiki.compositionOverallTimeoutMs` | `600000` |
| `wiki.imageAnalysisMaxRequestBytes` | `4194304` |
| `wiki.maxWikiPageChars` | `40000` |
| `wiki.queryMaxPages` | `8` |
| `wiki.bm25Limit` | `40` |
| `wiki.searchRankingMode` | `"vector_first"` |
| `wiki.denseTopK` | `20` |
| `wiki.denseLexicalWeight` | `0.01` |
| `wiki.queryEmbeddingCacheEnabled` | `true` |
| `wiki.bm25AppendTopN` | `2` |
| `wiki.bm25MinAppend` | `0` |
| `wiki.graphAppendTopN` | `3` |
| `wiki.semanticLimit` | `60` |
| `wiki.semanticSearchEnabled` | `true` |
| `wiki.searchSchemaVersion` | `2` |
| `wiki.annEnabled` | `true` |
| `wiki.annLimit` | `60` |
| `wiki.annRefineFactor` | `10` |
| `wiki.ngramLimit` | `40` |
| `wiki.exactLimit` | `20` |
| `wiki.graphEnabled` | `true` |
| `wiki.graphSeedLimit` | `5` |
| `wiki.graphPerSeedLimit` | `2` |
| `wiki.graphTotalLimit` | `10` |
| `wiki.rrfK` | `60` |
| `wiki.annWeight` | `1` |
| `wiki.bm25Weight` | `0.85` |
| `wiki.ngramWeight` | `0.7` |
| `wiki.exactWeight` | `1.2` |
| `wiki.graphWeight` | `0.2` |
| `wiki.maxChunksPerDoc` | `3` |
| `wiki.searchManifestCacheTtlMs` | `5000` |
| `wiki.searchOptimizeWriteBatchThreshold` | `20` |
| `wiki.searchGenerationRetention` | `2` |
| `wiki.searchSyncMode` | `"after_commit"` |
| `wiki.searchSyncModeVersion` | `1` |
| `wiki.includeNeedsRefreshInRag` | `false` |
| `wiki.semanticScoreThreshold` | `0.7` |
| `wiki.embeddingProvider` | `"local_transformers"` |
| `wiki.embeddingModel` | `"intfloat/multilingual-e5-small"` |
| `wiki.embeddingDimensions` | `384` |
| `wiki.embeddingDevice` | `"auto"` |
| `wiki.embeddingDtype` | `"q8"` |
| `wiki.embeddingBatchMode` | `"auto"` |
| `wiki.embeddingBatchSize` | `16` |
| `wiki.embeddingMaxBatchSize` | `32` |
| `wiki.embeddingMaxBatchTokens` | `16384` |
| `wiki.embeddingCacheEnabled` | `true` |
| `wiki.embeddingCacheMaxEntries` | `250000` |
| `wiki.embeddingChunkPolicyVersion` | `2` |
| `wiki.searchLexicalFirst` | `true` |
| `wiki.searchProjectionPipelineDepth` | `2` |
| `wiki.embeddingBaseUrl` | `""` |
| `wiki.embeddingTokenEnv` | `"UPSTREAM_BEARER_TOKEN"` |
| `wiki.embeddingTimeoutMs` | `60000` |
| `wiki.queryRawFallback` | `true` |
| `wiki.rawSourceEditMode` | `"replace_row"` |
| `wiki.writeQueryAnswers` | `"manual"` |
| `wiki.defaultQueryOutputFormat` | `"markdown"` |
| `logging.level` | `"INFO"` |
| `logging.rotateMaxBytes` | `20971520` |
| `logging.rotateMaxFiles` | `5` |

## 문서 검증

- `npm run docs:sync`: 버전·경로·기본값 표를 갱신합니다.
- `npm run smoke:docs`: 생성물 일치, 현행 문서의 로컬 링크·소스 경로·npm 명령·버전을 검사합니다.
- [현행 문서와 이력 구분](README.md)
