/* eslint-disable no-console */
const { createHash } = require('node:crypto');
const {
  initWiki,
  wikiDbPath,
  addRawSource,
  replaceRawSource,
  createWikiDoc,
  getWikiDoc,
  listWikiDocs,
  listWikiChangeSets,
  applyWikiChangeSet,
  materializeRawSourceWithLlm
} = require('../src/wikiStore');
const { assert, tempDataRoot } = require('./wiki-smoke-utils');

function sourceBlockId(kind, markdown, startOffset, occurrence = 1) {
  const hash = createHash('sha256').update(`${kind}\n${markdown}`).digest('hex');
  return `source-block-${hash.slice(0, 12)}-${Number(startOffset || 0).toString(36)}-${occurrence}`;
}

function materializeDocumentResponse({
  title,
  summary,
  tags = [],
  bodyMarkdown,
  sourceBlockIds = [],
  omissions = []
}) {
  return {
    title,
    summary,
    tags,
    bodyMarkdown,
    claims: sourceBlockIds.map((unitId, index) => ({
      claimId: `claim-${index + 1}`,
      text: `Covered source block ${index + 1}`,
      type: 'source_detail',
      confidence: 1,
      status: 'active',
      sourceUnitIds: [unitId],
      bodyExcerpt: bodyMarkdown.slice(0, 600).replace(/<!--[\s\S]*?-->/g, ' ')
    })),
    omissions
  };
}

function materializedBody(result) {
  return (result?.documents || []).map((document) => String(document?.bodyMarkdown || '')).join('\n\n');
}

function materializeBlockIdsFromBody(body) {
  const promptText = JSON.stringify(body?.messages || []);
  return [...new Set(promptText.match(/source-block-[a-z0-9_-]+/gi) || [])]
    .filter((blockId) => blockId.length > 'source-block-'.length + 6);
}

function materializePlanContextFromBody(body) {
  const userMessage = (Array.isArray(body?.messages) ? body.messages : [])
    .find((message) => String(message?.role || '') === 'user');
  const content = String(userMessage?.content || '');
  const marker = 'Context JSON:';
  const markerIndex = content.indexOf(marker);
  assert(markerIndex >= 0, 'materialize prompt should contain a Context JSON payload');
  return JSON.parse(content.slice(markerIndex + marker.length).trim());
}

async function main() {
  const dataRoot = tempDataRoot('local-rag-wiki-materialize');
  initWiki(dataRoot);
  const raw = addRawSource(dataRoot, {
    title: 'LLM Source',
    path: 'raw/llm-source.md',
    summary: 'Raw source for direct materialize smoke.',
    bodyMarkdown: '# LLM Source\n\nThis source explains that direct materialize returns an editable Wiki document before user save.\n',
    tags: ['materialize']
  });
  const Database = require('better-sqlite3');
  const db = new Database(wikiDbPath(dataRoot));
  const tableNames = () => new Set(db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((row) => row.name));

  const materialized = await materializeRawSourceWithLlm(dataRoot, {
    path: raw.path,
    fixtureResponse: {
      path: 'wiki/sources/llm-source.md',
      title: 'LLM Source Wiki',
      summary: 'Direct materialize returns an editable Wiki document.',
      tags: ['materialize', 'direct'],
      bodyMarkdown: '# LLM Source Wiki\n\nDirect materialize returns an editable Wiki document before user save.\n',
      claims: [{
        claimId: 'claim-direct-materialize',
        text: 'Direct materialize returns an editable Wiki document before user save.',
        confidence: 0.9
      }],
      evidence: [{
        claimId: 'claim-direct-materialize',
        evidenceId: 'ev-direct-materialize',
        sourcePath: raw.path,
        sourceRevision: raw.source_revision,
        sourceHash: raw.content_hash,
        locator: 'body',
        quoteOffset: 0,
        quoteLength: 96,
        quote: 'This source explains that direct materialize returns an editable Wiki document before user save.',
        confidence: 0.9
      }]
    }
  });

  assert(materialized.provider === 'fixture', 'fixture provider should be reported');
  assert(Array.isArray(materialized.documents) && materialized.documents.length === 1, 'materialize should return a reviewable document list');
  assert(materialized.changeSet?.status === 'draft', 'materialize should persist a draft change set for review');
  assert(materialized.changeSet?.documents?.[0]?.targetPath === 'wiki/sources/llm-source-wiki.md', 'change set should derive the application-owned target');
  assert(materialized.document.targetPath === 'wiki/sources/llm-source-wiki.md', 'target path mismatch');
  assert(materialized.document.bodyMarkdown.includes('editable Wiki document'), 'materialized body missing');
  assert(materialized.coverage?.status === 'incomplete', 'coverage gaps should remain advisory on the saved draft');
  assert(materialized.coverage?.missingCount > 0, 'materialize must report claims without semantic source routing as missing');
  assert(materialized.changeSet?.coverage?.version === 1, 'change set should persist source coverage metadata');
  assert(materializedBody(materialized).includes('Direct materialize returns an editable Wiki document before user save.'), 'materialize must retain the model-authored Markdown');
  assert(!getWikiDoc(dataRoot, materialized.document.targetPath), 'materialize must not save wiki doc automatically');

  const omissionRawBody = '# Omission Review Source\n\nHome | Docs | Contact\n\nStable retention fact 2026.\n';
  const omissionRaw = addRawSource(dataRoot, {
    title: 'Omission Review Source',
    path: 'raw/omission-review-source.md',
    bodyMarkdown: omissionRawBody
  });
  const navigationMarkdown = 'Home | Docs | Contact\n';
  const navigationUnitId = sourceBlockId('paragraph', navigationMarkdown, omissionRawBody.indexOf(navigationMarkdown));
  const omissionDraft = await materializeRawSourceWithLlm(dataRoot, {
    path: omissionRaw.path,
    fixtureResponse: {
      path: 'wiki/sources/omission-review-source.md',
      title: 'Omission Review Source',
      bodyMarkdown: '# Omission Review Source\n\nStable retention fact 2026.\n',
      claims: [
        {
          claimId: 'claim-omission-heading',
          text: 'Omission Review Source',
          sourceUnitIds: [sourceBlockId('heading', '# Omission Review Source\n', 0)],
          bodyExcerpt: 'Omission Review Source'
        },
        {
          claimId: 'claim-stable-retention',
          text: 'Stable retention fact 2026.',
          sourceUnitIds: [sourceBlockId('paragraph', 'Stable retention fact 2026.\n', omissionRawBody.indexOf('Stable retention fact 2026.'))],
          bodyExcerpt: 'Stable retention fact 2026.'
        }
      ],
      omissions: [{ unitId: navigationUnitId, reason: 'navigation', note: 'Site navigation only.' }]
    }
  });
  assert(omissionDraft.coverage?.status === 'omitted', 'declared exclusions should remain advisory omissions');
  assert(omissionDraft.coverage?.omittedCount === 1, 'omission coverage count mismatch');
  const omissionApplied = applyWikiChangeSet(dataRoot, {
    changeSetId: omissionDraft.changeSet.id,
    includedItemIds: omissionDraft.changeSet.items.map((item) => item.itemId)
  });
  assert(omissionApplied.status === 'applied', 'advisory omissions should apply without acceptance input');

  const literalRawBody = [
    'Gateway release 2026-07-29 uses version v3.8.4.',
    '',
    'Set `retry.maxAttempts=7` before running:',
    '',
    '```powershell',
    'npm.cmd run smoke:gateway',
    '```',
    '',
    '| Endpoint | Timeout |',
    '| --- | ---: |',
    '| /v1/retry | 4500ms |',
    ''
  ].join('\n');
  const literalRaw = addRawSource(dataRoot, {
    title: 'Gateway Literal Coverage',
    path: 'raw/gateway-literal-coverage.md',
    bodyMarkdown: literalRawBody
  });
  const releaseUnitId = sourceBlockId('paragraph', 'Gateway release 2026-07-29 uses version v3.8.4.\n', 0);
  const retryUnitId = sourceBlockId('paragraph', 'Set `retry.maxAttempts=7` before running:\n', literalRawBody.indexOf('Set `retry.maxAttempts=7`'));
  const commandUnitId = sourceBlockId('code', '```powershell\nnpm.cmd run smoke:gateway\n```\n', literalRawBody.indexOf('```powershell'));
  const tableUnitId = sourceBlockId('table', '| Endpoint | Timeout |\n| --- | ---: |\n| /v1/retry | 4500ms |\n', literalRawBody.indexOf('| Endpoint | Timeout |'));
  const literalDraft = await materializeRawSourceWithLlm(dataRoot, {
    path: literalRaw.path,
    fixtureResponse: {
      title: 'Gateway Release Notes',
      summary: 'Gateway release and retry guidance.',
      bodyMarkdown: [
        '# Gateway Release Notes',
        '',
        'The 2026-07-29 gateway release is ready.',
        '',
        'Configure the retry limit before running the gateway smoke check.',
        '',
        'The retry endpoint uses the documented timeout.'
      ].join('\n'),
      claims: [
        { claimId: 'claim-release', text: 'The 2026-07-29 gateway release is ready.', sourceUnitIds: [releaseUnitId], bodyExcerpt: 'The 2026-07-29 gateway release is ready.' },
        { claimId: 'claim-retry', text: 'Configure the retry limit before running the gateway smoke check.', sourceUnitIds: [retryUnitId, commandUnitId], bodyExcerpt: 'Configure the retry limit before running the gateway smoke check.' },
        { claimId: 'claim-timeout', text: 'The retry endpoint uses the documented timeout.', sourceUnitIds: [tableUnitId], bodyExcerpt: 'The retry endpoint uses the documented timeout.' }
      ]
    }
  });
  const literalMissing = literalDraft.coverage.units.flatMap((unit) => unit.literalMissing || []);
  assert(literalDraft.changeSet?.status === 'draft', 'incomplete literal coverage must still create a draft');
  assert(literalDraft.coverage?.status === 'incomplete', 'missing exact literals should be advisory incomplete coverage');
  assert(literalMissing.includes('v3.8.4'), 'version literal should be reported as missing');
  assert(literalMissing.includes('retry.maxAttempts=7'), 'inline code literal should be reported as missing');
  assert(literalMissing.includes('4500ms'), 'table timeout literal should be reported as missing');

  const falseRoutingRawBody = 'Alpha deployment uses blue slots.\n\nBeta deployment uses green slots.\n';
  const falseRoutingRaw = addRawSource(dataRoot, {
    title: 'False Routing Source',
    path: 'raw/false-routing-source.md',
    bodyMarkdown: falseRoutingRawBody
  });
  const falseRoutingIntro = 'This introduction discusses unrelated accounting procedures.';
  const falseRoutingDraft = await materializeRawSourceWithLlm(dataRoot, {
    path: falseRoutingRaw.path,
    fixtureResponse: {
      title: 'False Routing',
      bodyMarkdown: `# False Routing\n\n${falseRoutingIntro}`,
      claims: [
        {
          claimId: 'claim-false-routing',
          text: falseRoutingIntro,
          sourceUnitIds: [
            sourceBlockId('paragraph', 'Alpha deployment uses blue slots.\n', 0),
            sourceBlockId('paragraph', 'Beta deployment uses green slots.\n', falseRoutingRawBody.indexOf('Beta deployment'))
          ],
          bodyExcerpt: falseRoutingIntro
        }
      ]
    }
  });
  assert(falseRoutingDraft.coverage.units.every((unit) => unit.status === 'missing'), 'syntactic IDs and an unrelated excerpt must not prove semantic coverage');

  const logicalCueRawBody = [
    'Do not enable caching.',
    '',
    'Run the migration only if backup verification succeeds.',
    '',
    'No production access except during approved incident response.',
    '',
    'Decision: postpone deployment.',
    ''
  ].join('\n');
  const logicalCueRaw = addRawSource(dataRoot, {
    title: 'Logical Cue Source',
    path: 'raw/logical-cue-source.md',
    bodyMarkdown: logicalCueRawBody
  });
  const logicalCueDraft = await materializeRawSourceWithLlm(dataRoot, {
    path: logicalCueRaw.path,
    fixtureResponse: {
      title: 'Logical Cue Draft',
      bodyMarkdown: [
        '# Logical Cue Draft',
        '',
        'Enable caching.',
        '',
        'Run the migration after backup verification succeeds.',
        '',
        'No production access during approved incident response.',
        '',
        'Decision: proceed with deployment.'
      ].join('\n'),
      claims: [
        {
          claimId: 'claim-reversed-negation',
          text: 'Enable caching.',
          sourceUnitIds: [sourceBlockId('paragraph', 'Do not enable caching.\n', 0)],
          bodyExcerpt: 'Enable caching.'
        },
        {
          claimId: 'claim-lost-condition',
          text: 'Run the migration after backup verification succeeds.',
          sourceUnitIds: [sourceBlockId('paragraph', 'Run the migration only if backup verification succeeds.\n', logicalCueRawBody.indexOf('Run the migration'))],
          bodyExcerpt: 'Run the migration after backup verification succeeds.'
        },
        {
          claimId: 'claim-lost-exception',
          text: 'No production access during approved incident response.',
          sourceUnitIds: [sourceBlockId('paragraph', 'No production access except during approved incident response.\n', logicalCueRawBody.indexOf('No production access'))],
          bodyExcerpt: 'No production access during approved incident response.'
        },
        {
          claimId: 'claim-reversed-decision',
          text: 'Decision: proceed with deployment.',
          sourceUnitIds: [sourceBlockId('paragraph', 'Decision: postpone deployment.\n', logicalCueRawBody.indexOf('Decision: postpone'))],
          bodyExcerpt: 'Decision: proceed with deployment.'
        }
      ]
    }
  });
  assert(logicalCueDraft.coverage?.status === 'incomplete', 'lost logical cues must remain advisory missing coverage');
  const logicalCueMissingFor = (fragment) => {
    const unit = logicalCueDraft.coverage.units.find((item) => String(item.text || '').includes(fragment));
    return Array.isArray(unit?.logicalCueMissing) ? unit.logicalCueMissing : [];
  };
  assert(logicalCueMissingFor('Do not enable caching.').includes('negation'), 'coverage should diagnose the lost negation');
  assert(logicalCueMissingFor('Run the migration only if backup verification succeeds.').includes('condition'), 'coverage should diagnose the lost condition');
  assert(logicalCueMissingFor('No production access except during approved incident response.').includes('exception'), 'coverage should diagnose the lost exception');
  assert(logicalCueMissingFor('Decision: postpone deployment.').includes('decision'), 'coverage should diagnose the reversed decision');

  const retainedCueRawBody = [
    'Do not enable caching.',
    '',
    'Run the migration only if backups pass.',
    '',
    'Decision: postpone rollout.',
    '',
    'No production access except during approved incident response.',
    ''
  ].join('\n');
  const retainedCueRaw = addRawSource(dataRoot, {
    title: 'Retained Cue Source',
    path: 'raw/retained-cue-source.md',
    bodyMarkdown: retainedCueRawBody
  });
  const retainedCueDraft = await materializeRawSourceWithLlm(dataRoot, {
    path: retainedCueRaw.path,
    fixtureResponse: {
      title: 'Retained Cue Draft',
      bodyMarkdown: [
        '# Retained Cue Draft',
        '',
        'Do not disable caching.',
        '',
        'Run the migration unless backups pass.',
        '',
        'Decision: proceed with rollout.',
        '',
        'No production access except during authorized incident response.'
      ].join('\n'),
      claims: [
        {
          claimId: 'claim-hidden-negation',
          text: 'Do not enable caching.',
          sourceUnitIds: [sourceBlockId('paragraph', 'Do not enable caching.\n', 0)],
          bodyExcerpt: 'Do not disable caching.'
        },
        {
          claimId: 'claim-hidden-condition',
          text: 'Run the migration only if backups pass.',
          sourceUnitIds: [sourceBlockId('paragraph', 'Run the migration only if backups pass.\n', retainedCueRawBody.indexOf('Run the migration'))],
          bodyExcerpt: 'Run the migration unless backups pass.'
        },
        {
          claimId: 'claim-hidden-decision',
          text: 'Decision: postpone rollout.',
          sourceUnitIds: [sourceBlockId('paragraph', 'Decision: postpone rollout.\n', retainedCueRawBody.indexOf('Decision: postpone'))],
          bodyExcerpt: 'Decision: proceed with rollout.'
        },
        {
          claimId: 'claim-non-decision',
          text: 'No production access except during approved incident response.',
          sourceUnitIds: [sourceBlockId('paragraph', 'No production access except during approved incident response.\n', retainedCueRawBody.indexOf('No production access'))],
          bodyExcerpt: 'No production access except during authorized incident response.'
        }
      ]
    }
  });
  assert(retainedCueDraft.coverage?.status === 'incomplete', 'retained but reversed visible cues must remain advisory missing coverage');
  const retainedCueUnitFor = (fragment) => retainedCueDraft.coverage.units.find((unit) => String(unit.text || '').includes(fragment));
  assert(retainedCueUnitFor('Do not enable caching.')?.logicalCueMissing.includes('negation_predicate'), 'visible excerpt must expose the reversed negation predicate');
  assert(retainedCueUnitFor('Run the migration only if backups pass.')?.logicalCueMissing.includes('condition_polarity'), 'visible excerpt must expose the reversed condition polarity');
  assert(retainedCueUnitFor('Decision: postpone rollout.')?.logicalCueMissing.includes('decision'), 'visible excerpt must expose the reversed decision');
  const nonDecisionUnit = retainedCueUnitFor('No production access except during approved incident response.');
  assert(nonDecisionUnit?.status === 'covered', 'approved incident response should remain semantically covered without a decision cue');
  assert(!nonDecisionUnit?.logicalCueMissing.includes('decision'), 'approved used as an adjective must not create a decision warning');

  const boundedLossRawBody = [
    'Deployment window 2026-08-15 at 14:30 uses port 4317 and request ID req_7F3A.',
    '',
    'Aurora gateway rotates certificates, validates checksums, preserves request lineage, records audit markers, throttles retries, isolates tenants, seals snapshots, and verifies recovery checkpoints.',
    '',
    '캐시를 활성화하면 안 된다.',
    '',
    '백업 성공 시에만 마이그레이션을 실행한다.',
    '',
    '승인된 장애 대응을 제외하고 운영 접근을 금지한다.',
    '',
    '결정: 배포를 연기한다.',
    ''
  ].join('\n');
  const boundedLossRaw = addRawSource(dataRoot, {
    title: 'Bounded Loss Verification',
    path: 'raw/bounded-loss-verification.md',
    bodyMarkdown: boundedLossRawBody
  });
  const boundedUnitId = (text) => sourceBlockId(
    'paragraph',
    `${text}\n`,
    boundedLossRawBody.indexOf(text)
  );
  const boundedLossDraft = await materializeRawSourceWithLlm(dataRoot, {
    path: boundedLossRaw.path,
    fixtureResponse: {
      title: 'Bounded Loss Verification',
      bodyMarkdown: [
        '# Bounded Loss Verification',
        '',
        'The deployment window uses the tracing port and request ID.',
        '',
        'Aurora gateway overview.',
        '',
        '캐시를 활성화하면 된다.',
        '',
        '백업 성공 전에도 마이그레이션을 실행한다.',
        '',
        '승인된 장애 대응 중 운영 접근을 금지한다.',
        '',
        '결정: 배포를 진행한다.'
      ].join('\n'),
      claims: [
        {
          claimId: 'claim-bounded-literals',
          text: 'The deployment window uses the tracing port and request ID.',
          sourceUnitIds: [boundedUnitId('Deployment window 2026-08-15 at 14:30 uses port 4317 and request ID req_7F3A.')],
          bodyExcerpt: 'The deployment window uses the tracing port and request ID.'
        },
        {
          claimId: 'claim-weak-partial-overlap',
          text: 'Aurora gateway overview.',
          sourceUnitIds: [boundedUnitId('Aurora gateway rotates certificates, validates checksums, preserves request lineage, records audit markers, throttles retries, isolates tenants, seals snapshots, and verifies recovery checkpoints.')],
          bodyExcerpt: 'Aurora gateway overview.'
        },
        {
          claimId: 'claim-korean-negation',
          text: '캐시를 활성화하면 된다.',
          sourceUnitIds: [boundedUnitId('캐시를 활성화하면 안 된다.')],
          bodyExcerpt: '캐시를 활성화하면 된다.'
        },
        {
          claimId: 'claim-korean-condition',
          text: '백업 성공 전에도 마이그레이션을 실행한다.',
          sourceUnitIds: [boundedUnitId('백업 성공 시에만 마이그레이션을 실행한다.')],
          bodyExcerpt: '백업 성공 전에도 마이그레이션을 실행한다.'
        },
        {
          claimId: 'claim-korean-exception',
          text: '승인된 장애 대응 중 운영 접근을 금지한다.',
          sourceUnitIds: [boundedUnitId('승인된 장애 대응을 제외하고 운영 접근을 금지한다.')],
          bodyExcerpt: '승인된 장애 대응 중 운영 접근을 금지한다.'
        },
        {
          claimId: 'claim-korean-decision',
          text: '결정: 배포를 진행한다.',
          sourceUnitIds: [boundedUnitId('결정: 배포를 연기한다.')],
          bodyExcerpt: '결정: 배포를 진행한다.'
        }
      ]
    }
  });
  const boundedLossUnitFor = (fragment) =>
    boundedLossDraft.coverage.units.find((unit) => String(unit.text || '').includes(fragment));
  const boundedLiteralUnit = boundedLossUnitFor('Deployment window');
  for (const literal of ['2026-08-15', '14:30', '4317', 'req_7F3A']) {
    assert(boundedLiteralUnit?.exactLiterals.includes(literal), `bounded literal extraction should retain ${literal}`);
    assert(boundedLiteralUnit?.literalMissing.includes(literal), `omitted literal should be reported: ${literal}`);
  }
  assert(
    boundedLossUnitFor('Aurora gateway')?.status === 'missing',
    'two topical words must not prove coverage for a long source unit'
  );
  assert(
    boundedLossUnitFor('캐시를 활성화')?.logicalCueMissing.includes('negation'),
    'Korean logical coverage should detect reversed negation'
  );
  assert(
    boundedLossUnitFor('백업 성공')?.logicalCueMissing.includes('condition'),
    'Korean logical coverage should detect a lost condition'
  );
  assert(
    boundedLossUnitFor('제외하고')?.logicalCueMissing.includes('exception'),
    'Korean logical coverage should detect a lost exception'
  );
  assert(
    boundedLossUnitFor('결정:')?.logicalCueMissing.includes('decision'),
    'Korean logical coverage should detect a reversed decision'
  );
  assert(
    boundedLossDraft.coverage.units.every((unit) => (unit.exactLiterals || []).length <= 24),
    'literal extraction must remain bounded per normal prose unit'
  );

  let repairRequestCount = 0;
  const repairedLiteralDraft = await materializeRawSourceWithLlm(dataRoot, {
    path: literalRaw.path
  }, {}, {
    baseUrl: 'http://materialize-repair.local/v1/chat/completions',
    model: 'materialize-repair-model',
    fetchImpl: async () => {
      repairRequestCount += 1;
      const response = repairRequestCount === 1
        ? {
          title: 'Gateway Release Notes',
          bodyMarkdown: '# Gateway Release Notes\n\nThe 2026-07-29 gateway release is ready.',
          claims: [{ claimId: 'claim-release', text: 'The 2026-07-29 gateway release is ready.', sourceUnitIds: [releaseUnitId], bodyExcerpt: 'The 2026-07-29 gateway release is ready.' }]
        }
        : {
          title: 'Gateway Release Notes',
          bodyMarkdown: `# Gateway Release Notes\n\n${literalRawBody.trim()}`,
          claims: [
            { claimId: 'claim-release', text: 'Gateway release 2026-07-29 uses version v3.8.4.', sourceUnitIds: [releaseUnitId], bodyExcerpt: 'Gateway release 2026-07-29 uses version v3.8.4.' },
            { claimId: 'claim-retry', text: 'Set retry.maxAttempts=7 before running npm.cmd run smoke:gateway.', sourceUnitIds: [retryUnitId, commandUnitId], bodyExcerpt: 'Set `retry.maxAttempts=7` before running:\n\n```powershell\nnpm.cmd run smoke:gateway\n```' },
            { claimId: 'claim-timeout', text: 'The /v1/retry endpoint has a 4500ms timeout.', sourceUnitIds: [tableUnitId], bodyExcerpt: '| /v1/retry | 4500ms |' }
          ]
        };
      return {
        ok: true,
        status: 200,
        json: async () => ({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(response) } }] }),
        text: async () => ''
      };
    }
  });
  assert(repairRequestCount === 2, 'incomplete coverage should use exactly one repair request');
  assert(repairedLiteralDraft.repair?.llmAttempts === 1, 'repair metadata should record one upstream repair attempt');
  assert(repairedLiteralDraft.coverage?.status === 'complete', 'a complete repair response should resolve coverage');

  const repairedEvidenceRaw = addRawSource(dataRoot, {
    title: 'System Evidence Source',
    path: 'raw/system-evidence-source.md',
    bodyMarkdown: '# System Evidence Source\n\nThe current Source revision is the authoritative evidence for materialized Wiki claims.\n'
  });
  const repairedEvidenceDraft = await materializeRawSourceWithLlm(dataRoot, {
    path: repairedEvidenceRaw.path,
    fixtureResponse: {
      path: 'wiki/sources/system-evidence-source.md',
      title: 'System Evidence Wiki',
      summary: 'The application binds Source evidence.',
      bodyMarkdown: '# System Evidence Wiki\n\nThe application binds Source evidence.\n',
      claims: [{
        claimId: 'claim-system-evidence',
        text: 'The application binds Source evidence.',
        confidence: 0.9
      }],
      evidence: [{
        claimId: 'claim-system-evidence',
        evidenceId: 'ev-model-authored',
        sourcePath: repairedEvidenceRaw.path,
        sourceRevision: 999,
        sourceHash: 'model-authored-hash',
        locator: 'model-authored-locator',
        quote: 'A paraphrase that does not occur in the Source.',
        confidence: 0.9
      }]
    }
  });
  const repairedEvidenceItem = repairedEvidenceDraft.changeSet.items[0];
  const repairedEvidence = repairedEvidenceItem.evidence[0];
  assert(repairedEvidence.sourceRevision === repairedEvidenceRaw.source_revision, 'materialize must bind the current Source revision');
  assert(repairedEvidence.sourceHash === repairedEvidenceRaw.content_hash, 'materialize must bind the current Source hash');
  assert(repairedEvidence.locator === 'body', 'materialize must use a system-owned Source locator');
  assert(repairedEvidence.quote !== 'A paraphrase that does not occur in the Source.', 'materialize must replace model-authored quotes');
  assert(repairedEvidenceRaw.body_text.includes(repairedEvidence.quote), 'materialize must derive the quote from the Source');
  const repairedEvidenceApplied = applyWikiChangeSet(dataRoot, {
    changeSetId: repairedEvidenceDraft.changeSet.id,
    includedItemIds: [repairedEvidenceItem.itemId]
  });
  assert(repairedEvidenceApplied.status === 'applied', 'system-bound Source evidence should apply successfully');
  assert(getWikiDoc(dataRoot, repairedEvidenceItem.targetPath)?.freshness_status === 'current', 'applied system-bound Wiki should be current');

  const multiEvidenceRaw = addRawSource(dataRoot, {
    title: 'Multiple Evidence Source',
    path: 'raw/multiple-evidence-source.md',
    bodyMarkdown: '# Multiple Evidence Source\n\nAlpha systems use deterministic retries.\n\nBeta systems preserve immutable request identity.\n'
  });
  const multiEvidenceDraft = await materializeRawSourceWithLlm(dataRoot, {
    path: multiEvidenceRaw.path,
    fixtureResponse: {
      path: 'wiki/sources/multiple-evidence-source.md',
      title: 'Multiple Evidence Wiki',
      bodyMarkdown: '# Multiple Evidence Wiki\n\nAlpha retries and Beta identity are separate claims.\n',
      claims: [
        { claimId: 'claim-alpha', text: 'Alpha systems use deterministic retries.' },
        { claimId: 'claim-beta', text: 'Beta systems preserve immutable request identity.' }
      ],
      evidence: [
        { claimId: 'claim-alpha', evidenceId: 'ev-alpha', sourcePath: multiEvidenceRaw.path, locator: 'body', quote: 'Alpha systems use deterministic retries.' },
        { claimId: 'claim-beta', evidenceId: 'ev-beta', sourcePath: multiEvidenceRaw.path, locator: 'body', quote: 'Beta systems preserve immutable request identity.' }
      ]
    }
  });
  const multiEvidence = multiEvidenceDraft.changeSet.items[0].evidence;
  const alphaEvidence = multiEvidence.find((row) => row.claimId === 'claim-alpha');
  const betaEvidence = multiEvidence.find((row) => row.claimId === 'claim-beta');
  assert(alphaEvidence && betaEvidence, 'each supported materialize claim should retain evidence');
  assert(alphaEvidence.quote !== betaEvidence.quote, 'different claims must not receive the same generic Source introduction');
  assert(alphaEvidence.quote.includes('Alpha systems'), 'Alpha claim should keep Alpha evidence');
  assert(betaEvidence.quote.includes('Beta systems'), 'Beta claim should keep Beta evidence');

  let unrelatedEvidenceError = '';
  try {
    await materializeRawSourceWithLlm(dataRoot, {
      path: multiEvidenceRaw.path,
      fixtureResponse: {
        path: 'wiki/sources/unrelated-evidence.md',
        title: 'Unrelated Evidence',
        bodyMarkdown: '# Unrelated Evidence\n\nA claim with no Source support.\n',
        claims: [{ claimId: 'claim-unrelated', text: 'Quantum bananas control lunar weather.' }],
        evidence: [{ claimId: 'claim-unrelated', evidenceId: 'ev-unrelated', sourcePath: multiEvidenceRaw.path, locator: 'body', quote: 'Alpha systems use deterministic retries.' }]
      }
    });
  } catch (err) {
    unrelatedEvidenceError = String(err?.message || err || '');
  }
  assert(unrelatedEvidenceError.includes('evidence_quote_required'), 'materialize must reject claims without relevant Source evidence');

  const koreanRaw = addRawSource(dataRoot, {
    title: '한글 원본',
    path: 'raw/korean-source.md',
    summary: '한글 경로 재현용 원본.',
    bodyMarkdown: '# 한글 원본\n\n한글 제목일 때 모델이 unknown 경로를 반환해도 로컬 경로명을 사용해야 합니다.\n'
  });
  const koreanMaterialized = await materializeRawSourceWithLlm(dataRoot, {
    path: koreanRaw.path,
    fixtureResponse: {
      path: 'wiki/sources/unknown.md',
      title: '한글 정리 문서',
      summary: '한글 제목 기반 경로 확인.',
      bodyMarkdown: '# 한글 정리 문서\n\n한글 제목 기반 경로를 사용합니다.\n'
    }
  });
  assert(
    koreanMaterialized.document.targetPath === 'wiki/sources/한글-정리-문서.md',
    'generic materialize path should be replaced with Hangul title path'
  );

  let capturedMaterializeBody: any = null;
  let materializeCallCount = 0;
  let streamedMaterializeText = '';
  let streamedMaterializeReasoning = '';
  const llmMaterialized = await materializeRawSourceWithLlm(dataRoot, {
    path: raw.path
  }, {}, {
    baseUrl: 'http://materialize-smoke.local/v1/chat/completions',
    model: 'materialize-smoke-model',
    onDelta: (event) => {
      streamedMaterializeText += String(event?.delta || '');
      streamedMaterializeReasoning += String(event?.reasoning || '');
    },
    fetchImpl: async (_url, options) => {
      materializeCallCount += 1;
      capturedMaterializeBody = JSON.parse(String(options?.body || '{}'));
      const blockIds = materializeBlockIdsFromBody(capturedMaterializeBody);
      assert(blockIds.length > 0, 'materialize plan prompt should expose stable source block IDs');
      return {
        ok: true,
        status: 200,
        json: async () => ({
          choices: [{
            finish_reason: 'stop',
            message: {
              content: JSON.stringify(materializeDocumentResponse({
                title: 'No RAG Materialize',
                summary: 'Materialize LLM calls should bypass RAG.',
                tags: ['materialize', 'no-rag'],
                bodyMarkdown: '# No RAG Materialize\n\nThis source explains that direct materialize returns an editable Wiki document before user save.\n',
                sourceBlockIds: blockIds
              }))
            }
          }]
        }),
        text: async () => ''
      };
    }
  });
  assert(llmMaterialized.provider === 'llm', 'materialize should report llm provider for live calls');
  assert(materializeCallCount === 1, 'short raw materialize should make exactly one upstream request');
  assert(streamedMaterializeText === '' && streamedMaterializeReasoning === '', 'materialize plan should not stream partial content or reasoning');
  assert(capturedMaterializeBody?.stream === false, 'materialize plan request should be one non-stream completion');
  assert(!capturedMaterializeBody?.response_format, 'materialize plan should not depend on JSON response_format retries');
  assert(capturedMaterializeBody?.metadata?.rag?.enabled === false, 'materialize LLM request must disable RAG metadata');
  assert(capturedMaterializeBody?.metadata?.source === 'wiki_materialize', 'materialize LLM request should identify the caller');

  const plainRawBody = [
    'The gateway keeps the original request identity during retries.',
    '',
    'Operators review failed attempts before starting a manual recovery.'
  ].join('\n');
  const plainRaw = addRawSource(dataRoot, {
    title: 'Plain Gateway Notes',
    path: 'raw/plain-gateway-notes.txt',
    bodyMarkdown: plainRawBody
  });
  let plainPromptText = '';
  const markdownMaterialized = await materializeRawSourceWithLlm(dataRoot, {
    path: plainRaw.path
  }, {}, {
    baseUrl: 'http://materialize-markdown.local/v1/chat/completions',
    model: 'materialize-markdown-model',
    fetchImpl: async (_url, options) => {
      const body = JSON.parse(String(options?.body || '{}'));
      plainPromptText = JSON.stringify(body?.messages || []);
      const blockIds = materializeBlockIdsFromBody(body);
      assert(blockIds.length === 2, 'plain source should expose two stable Markdown section blocks');
      return {
        ok: true,
        status: 200,
        json: async () => ({
          choices: [{
            finish_reason: 'stop',
            message: {
              content: JSON.stringify(materializeDocumentResponse({
                title: 'Gateway Retry Operations',
                summary: 'Retry identity and manual recovery guidance for gateway operators.',
                tags: ['gateway', 'operations'],
                bodyMarkdown: [
                  '# Gateway Retry Operations',
                  '',
                  '## Retry identity',
                  '',
                  '- The gateway keeps the original request identity during retries.',
                  '- Record every retry attempt.',
                  '',
                  '## Manual recovery',
                  '',
                  '| Step | Action |',
                  '| --- | --- |',
                  '| 1 | Operators review failed attempts before starting a manual recovery. |',
                  '| 2 | Start manual recovery |'
                ].join('\n'),
                sourceBlockIds: blockIds
              }))
            }
          }]
        }),
        text: async () => ''
      };
    }
  });
  const markdownBody = markdownMaterialized.document.bodyMarkdown;
  assert(plainPromptText.includes('one complete, reviewable Markdown Wiki document'), 'materialize prompt should ask the LLM for one complete Markdown document');
  assert(markdownMaterialized.documents.length === 1, 'materialize must produce exactly one document per Raw Source');
  assert(markdownMaterialized.document.targetPath === 'wiki/sources/gateway-retry-operations.md', 'materialize must derive a stable application-owned target path');
  assert(markdownBody.includes('- Record every retry attempt.'), 'model-authored Markdown list items must survive unchanged');
  assert(markdownBody.includes('| Step | Action |\n| --- | --- |\n| 1 | Operators review failed attempts before starting a manual recovery. |\n| 2 | Start manual recovery |'), 'model-authored Markdown tables must survive unchanged');
  assert(markdownMaterialized.coverage?.status === 'complete', 'Markdown presentation must retain complete Source coverage');
  const plainRawAfter = getWikiDoc(dataRoot, plainRaw.path);
  assert(plainRawAfter?.body_markdown === plainRawBody, 'Markdown presentation must not rewrite the Raw Source');
  assert(plainRawAfter?.content_hash === plainRaw.content_hash, 'Markdown presentation must not mutate the Raw Source hash');
  assert(plainRawAfter?.source_revision === plainRaw.source_revision, 'Markdown presentation must not mutate the Raw Source revision');

  const losslessRawBody = [
    '# Deployment Runbook',
    '',
    'Keep the raw Markdown blocks intact.',
    '',
    '## Environment matrix',
    '',
    '| Environment | Port | Owner |',
    '| --- | ---: | --- |',
    '| production | 443 | Platform Team |',
    '| staging | 8443 | QA Team |',
    '',
    '## Deployment steps',
    '',
    '1. Back up the database.',
    '   - Retain seven daily snapshots.',
    '2. Publish the package.',
    '',
    '```powershell',
    'npm.cmd run dist:win:zip',
    'Write-Output "release complete"',
    '```',
    '',
    '> Warning: Do not skip the backup step.',
    ''
  ].join('\n');
  const losslessRaw = addRawSource(dataRoot, {
    title: 'Deployment Runbook',
    path: 'raw/deployment-runbook.md',
    summary: 'Source block preservation smoke.',
    bodyMarkdown: losslessRawBody,
    tags: ['runbook']
  });
  let invalidPlanCalls = 0;
  const invalidPlanMaterialized = await materializeRawSourceWithLlm(dataRoot, {
    path: losslessRaw.path
  }, {}, {
    baseUrl: 'http://materialize-invalid-plan.local/v1/chat/completions',
    model: 'qwen/qwen3.6-27b',
    modelMeta: { id: 'qwen/qwen3.6-27b', ownedBy: 'openwebui' },
    fetchImpl: async (_url, options) => {
      invalidPlanCalls += 1;
      const body = JSON.parse(String(options?.body || '{}'));
      const blockIds = materializeBlockIdsFromBody(body);
      assert(blockIds.length >= 4, 'lossless materialize prompt should describe each Markdown block');
      return {
        ok: true,
        status: 200,
        json: async () => ({
          choices: [{
            finish_reason: 'stop',
            message: {
              content: JSON.stringify(materializeDocumentResponse({
                title: 'Incomplete Deployment Plan',
                summary: 'A reviewable deployment runbook.',
                tags: ['deployment'],
                bodyMarkdown: losslessRawBody,
                sourceBlockIds: blockIds
              }))
            }
          }]
        }),
        text: async () => ''
      };
    }
  });
  assert(invalidPlanCalls === 1, 'single-document materialize must not trigger a second LLM request');
  assert(Number(invalidPlanMaterialized.repair?.llmAttempts || 0) === 0, 'single-document materialize should report zero repair attempts');
  const losslessBody = materializedBody(invalidPlanMaterialized);
  const tableBlock = '| Environment | Port | Owner |\n| --- | ---: | --- |\n| production | 443 | Platform Team |\n| staging | 8443 | QA Team |';
  const listBlock = '1. Back up the database.\n   - Retain seven daily snapshots.\n2. Publish the package.';
  const codeBlock = '```powershell\nnpm.cmd run dist:win:zip\nWrite-Output "release complete"\n```';
  assert(losslessBody.includes(tableBlock), 'model-authored Markdown must retain a table as one intact block');
  assert(losslessBody.includes(listBlock), 'model-authored Markdown must retain nested Markdown list layout');
  assert(losslessBody.includes(codeBlock), 'model-authored Markdown must retain fenced code layout verbatim');
  assert(losslessBody.indexOf(tableBlock) < losslessBody.indexOf(listBlock), 'model-authored Markdown must retain source order');
  assert(losslessBody.indexOf(listBlock) < losslessBody.indexOf(codeBlock), 'model-authored Markdown must retain source order through code');
  const losslessRawAfter = getWikiDoc(dataRoot, losslessRaw.path);
  assert(losslessRawAfter?.body_text === losslessRaw.body_text, 'materialize must not rewrite the raw Source body');
  assert(losslessRawAfter?.content_hash === losslessRaw.content_hash, 'materialize must not mutate the raw Source hash');
  assert(losslessRawAfter?.source_revision === losslessRaw.source_revision, 'materialize must not mutate the raw Source revision');

  const byteExactRawBody = [
    '\uFEFF---',
    'title: Byte Exact Source',
    'nested:',
    '  owner: Platform',
    'note: |',
    '  preserve trailing spaces  ',
    '  and line endings',
    '---',
    '<script>',
    'const markdownLookingText = "# not a heading";',
    '',
    'console.log(markdownLookingText);',
    '</script>',
    '',
    '<!-- keep this source comment -->',
    '',
    'Repeated detail with a hard break.  ',
    'Second line.',
    '',
    'Repeated detail with a hard break.  ',
    'Second line.',
    ''
  ].join('\r\n');
  const byteExactRaw = addRawSource(dataRoot, {
    title: 'Byte Exact Source',
    path: 'raw/byte-exact-source.md',
    bodyMarkdown: byteExactRawBody
  });
  let byteExactCalls = 0;
  const byteExactMaterialized = await materializeRawSourceWithLlm(dataRoot, {
    path: byteExactRaw.path
  }, {}, {
    baseUrl: 'http://materialize-byte-exact.local/v1/chat/completions',
    model: 'qwen/qwen3.6-27b',
    modelMeta: { id: 'qwen/qwen3.6-27b', ownedBy: 'organization_owner' },
    fetchImpl: async (_url, options) => {
      byteExactCalls += 1;
      const body = JSON.parse(String(options?.body || '{}'));
      const context = materializePlanContextFromBody(body);
      const sourceBlocks = Array.isArray(context?.sourceBlocks) ? context.sourceBlocks : [];
      const scriptBlocks = sourceBlocks.filter((block) => String(block?.markdown || '').includes('<script>'));
      const commentBlocks = sourceBlocks.filter((block) => String(block?.markdown || '').includes('keep this source comment'));
      assert(scriptBlocks.length === 1, 'script with an internal blank line must remain one opaque source block');
      assert(String(scriptBlocks[0].markdown || '').includes('\r\n\r\nconsole.log'), 'opaque script block must preserve internal CRLF blank lines');
      assert(commentBlocks.length === 1 && commentBlocks[0].kind === 'html', 'HTML comment must remain one source block');
      const blockIds = sourceBlocks.map((block) => String(block?.blockId || '')).filter(Boolean);
      assert(blockIds.length === new Set(blockIds).size, 'duplicate source text occurrences must retain distinct block IDs');
      return {
        ok: true,
        status: 200,
        json: async () => ({
          choices: [{
            finish_reason: 'stop',
            message: {
              content: JSON.stringify(materializeDocumentResponse({
                title: 'Byte Exact Source',
                summary: 'The application owns the immutable Markdown body.',
                tags: ['byte-exact'],
                bodyMarkdown: byteExactRawBody,
                sourceBlockIds: blockIds
              }))
            }
          }]
        }),
        text: async () => ''
      };
    }
  });
  assert(
    byteExactCalls === 1,
    `byte-exact materialize should make one upstream request: ${JSON.stringify(byteExactMaterialized.coverage?.units?.filter((unit) => unit.status !== 'covered'))}`
  );
  assert(byteExactMaterialized.document.bodyMarkdown === byteExactRawBody.trim(), 'single-document adapter should preserve the model Markdown after contract normalization');
  assert(byteExactMaterialized.coverage?.status === 'complete', 'byte-exact source blocks should report complete coverage');

  const managedRawV1 = addRawSource(dataRoot, {
    title: 'Managed Human Source',
    path: 'raw/managed-human-source.md',
    bodyMarkdown: '# Managed Human Source\n\nVersion one source detail.\n'
  });
  const managedWiki = createWikiDoc(dataRoot, {
    layer: 'wiki',
    type: 'source_summary',
    category: 'source_summary',
    path: 'wiki/sources/managed-human-source.md',
    title: 'Managed Human Source',
    bodyMarkdown: '# Human Notes\n\nKeep this paragraph across source refreshes.\n',
    sourceLinks: [{
      sourcePath: managedRawV1.path,
      sourceRevision: managedRawV1.source_revision,
      sourceHash: managedRawV1.content_hash,
      linkType: 'source'
    }]
  });
  assert(managedWiki.path === 'wiki/sources/managed-human-source.md', 'managed Wiki fixture should be created');
  const managedDraftV1 = await materializeRawSourceWithLlm(dataRoot, {
    path: managedRawV1.path,
    fixtureResponse: materializeDocumentResponse({
      title: 'Managed Human Source',
      summary: 'Managed source region version one.',
      bodyMarkdown: '# Managed Human Source\n\nVersion one source detail.\n',
      sourceBlockIds: [sourceBlockId('heading', '# Managed Human Source\n', 0), sourceBlockId('paragraph', 'Version one source detail.\n', 24)]
    })
  });
  const managedBodyV1 = managedDraftV1.document.bodyMarkdown;
  assert(managedBodyV1.includes('Version one source detail.'), 'first materialize must preserve model-authored Markdown');
  applyWikiChangeSet(dataRoot, {
    changeSetId: managedDraftV1.changeSet.id,
    includedItemIds: managedDraftV1.changeSet.items.map((item) => item.itemId)
  });
  const managedRawV2 = replaceRawSource(dataRoot, {
    path: managedRawV1.path,
    title: managedRawV1.title,
    bodyMarkdown: '# Managed Human Source\n\nVersion two source detail.\n',
    expectedSourceRevision: managedRawV1.source_revision,
    baseContentHash: managedRawV1.content_hash,
    changeSummary: 'managed source refresh'
  });
  const managedDraftV2 = await materializeRawSourceWithLlm(dataRoot, {
    path: managedRawV2.path,
    fixtureResponse: materializeDocumentResponse({
      title: 'Managed Human Source',
      summary: 'Managed source region version two.',
      bodyMarkdown: '# Managed Human Source\n\nVersion two source detail.\n',
      sourceBlockIds: [sourceBlockId('heading', '# Managed Human Source\n', 0), sourceBlockId('paragraph', 'Version two source detail.\n', 24)]
    })
  });
  const managedBodyV2 = managedDraftV2.document.bodyMarkdown;
  assert(!managedBodyV2.includes('Version one source detail.'), 'source refresh must replace the previous single-document draft');
  assert(managedBodyV2.includes('Version two source detail.'), 'source refresh must preserve the latest model-authored draft');

  const oversizedUnitBody = Array.from({ length: 520 }, (_value, index) =>
    `Single oversized unit marker ${String(index + 1).padStart(4, '0')} preserves deterministic source identity and bounded request ordering.`
  ).join(' ');
  const oversizedUnitConfig = { wiki: { maxRawSourceChars: 100000, maxWikiPageChars: 100000 } };
  const oversizedUnitRaw = addRawSource(dataRoot, {
    title: 'Single Oversized Unit',
    path: 'raw/single-oversized-unit.md',
    bodyMarkdown: oversizedUnitBody
  }, oversizedUnitConfig);
  const oversizedUnitBodies: any[] = [];
  const oversizedUnitBlockIds = new Set<string>();
  const oversizedUnitUpstreamMaxBytes = 16000;
  const oversizedUnitMaterialized = await materializeRawSourceWithLlm(dataRoot, {
    path: oversizedUnitRaw.path
  }, oversizedUnitConfig, {
    baseUrl: 'http://materialize-single-oversized-unit.local/v1/chat/completions',
    model: 'qwen/qwen3.6-27b',
    modelMeta: { id: 'qwen/qwen3.6-27b', ownedBy: 'organization_owner' },
    upstreamMaxBytes: oversizedUnitUpstreamMaxBytes,
    fetchImpl: async (_url, options) => {
      assert(
        Buffer.byteLength(String(options?.body || ''), 'utf8') <= oversizedUnitUpstreamMaxBytes,
        'each single-unit fragment request must stay within the upstream byte cap'
      );
      const body = JSON.parse(String(options?.body || '{}'));
      oversizedUnitBodies.push(body);
      const chunkContext = materializePlanContextFromBody(body);
      const sourceBlocks = Array.isArray(chunkContext?.sourceBlocks) ? chunkContext.sourceBlocks : [];
      assert(sourceBlocks.length > 0, 'single oversized unit request must include a bounded source fragment');
      const blockIds = sourceBlocks.map((block) => String(block?.blockId || '')).filter(Boolean);
      blockIds.forEach((blockId) => oversizedUnitBlockIds.add(blockId));
      const chunkIndex = Number(chunkContext?.chunk?.index || 0);
      const fragmentMarkdown = sourceBlocks.map((block) => String(block?.markdown || '')).join('');
      return {
        ok: true,
        status: 200,
        json: async () => ({
          choices: [{
            finish_reason: 'stop',
            message: {
              content: JSON.stringify({
                title: 'Single Oversized Unit',
                summary: `Fragment ${chunkIndex}`,
                tags: ['oversized-unit'],
                bodyMarkdown: fragmentMarkdown,
                claims: [{
                  claimId: `oversized-unit-${chunkIndex}`,
                  text: fragmentMarkdown,
                  sourceUnitIds: blockIds,
                  bodyExcerpt: fragmentMarkdown
                }],
                omissions: []
              })
            }
          }]
        }),
        text: async () => ''
      };
    }
  });
  assert(oversizedUnitBodies.length > 1, 'one oversized source unit must be split across bounded requests');
  assert(oversizedUnitBlockIds.size === 1, 'all fragments must retain the original source unit coverage identity');
  assert(oversizedUnitMaterialized.documents.length === 1, 'single oversized source unit must still produce one final Wiki document');
  assert(oversizedUnitMaterialized.contentMode === 'chunked-single-document-json', 'single oversized unit should use bounded chunk composition');
  assert(oversizedUnitMaterialized.document.bodyMarkdown.includes('Single oversized unit marker 0001'), 'single-unit composition must retain its first marker');
  assert(oversizedUnitMaterialized.document.bodyMarkdown.includes('Single oversized unit marker 0520'), 'single-unit composition must retain its last marker');
  assert(getWikiDoc(dataRoot, oversizedUnitRaw.path)?.body_markdown === oversizedUnitBody, 'single-unit chunking must not mutate the Raw Source');

  const oversizedRawBody = `# Oversized Operations Source\n\n${Array.from({ length: 1800 }, (_value, index) => (
    `Oversized operations marker ${String(index + 1).padStart(4, '0')} preserves bounded chunk coverage 0123456789 ABCDEFGHIJKLMNOPQRSTUVWXYZ.\n\n`
  )).join('')}`;
  assert(oversizedRawBody.length > 170000 && oversizedRawBody.length < 200000, 'oversized smoke fixture should exercise bounded chunk materialization');
  const oversizedConfig = { wiki: { maxRawSourceChars: 250000, maxWikiPageChars: 250000 } };
  const oversizedRaw = addRawSource(dataRoot, {
    title: 'Oversized Source',
    path: 'raw/oversized-source.md',
    bodyMarkdown: oversizedRawBody
  }, oversizedConfig);
  const oversizedBodies: any[] = [];
  const upstreamMaxBytes = 48000;
  const oversizedMaterialized = await materializeRawSourceWithLlm(dataRoot, {
    path: oversizedRaw.path
  }, oversizedConfig, {
    baseUrl: 'http://materialize-oversized.local/v1/chat/completions',
    model: 'qwen/qwen3.6-27b',
    modelMeta: { id: 'qwen/qwen3.6-27b', ownedBy: 'organization_owner' },
    upstreamMaxBytes,
    fetchImpl: async (_url, options) => {
      assert(Buffer.byteLength(String(options?.body || ''), 'utf8') <= upstreamMaxBytes, 'each oversized chunk request must stay within upstreamMaxBytes');
      const body = JSON.parse(String(options?.body || '{}'));
      oversizedBodies.push(body);
      const chunkContext = materializePlanContextFromBody(body);
      const sourceBlocks = Array.isArray(chunkContext?.sourceBlocks) ? chunkContext.sourceBlocks : [];
      const chunkIndex = Number(chunkContext?.chunk?.index || 0);
      assert(chunkIndex > 0 && sourceBlocks.length > 0, 'oversized chunk requests must identify their bounded source blocks');
      const blockIds = sourceBlocks.map((block) => String(block?.blockId || '')).filter(Boolean);
      const chunkMarker = sourceBlocks.map((block) => String(block?.markdown || '')).join('');
      const response = {
        title: 'Oversized Operations Source',
        summary: `Chunk ${chunkIndex} summary`,
        tags: ['oversized', `chunk-${chunkIndex}`],
        bodyMarkdown: `## Chunk ${chunkIndex}\n\n${chunkMarker}`,
        claims: blockIds.map((unitId, index) => ({
          claimId: `chunk-${chunkIndex}-claim-${index + 1}`,
          text: chunkMarker,
          status: 'active',
          sourceUnitIds: [unitId],
          bodyExcerpt: chunkMarker
        })),
        omissions: []
      };
      return {
        ok: true,
        status: 200,
        json: async () => ({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(response) } }] }),
        text: async () => ''
      };
    }
  });
  assert(oversizedBodies.length > 1, 'oversized materialize must request more than one bounded LLM chunk');
  assert(Array.isArray(oversizedMaterialized.documents) && oversizedMaterialized.documents.length === 1, 'oversized materialize must compose chunks into one document');
  assert(oversizedMaterialized.contentMode === 'chunked-single-document-json', 'oversized materialize should report chunked single-document JSON mode');
  assert(oversizedMaterialized.document.bodyMarkdown.includes('Oversized operations marker 0001'), 'composed oversized document must retain the early marker');
  assert(oversizedMaterialized.document.bodyMarkdown.includes('Oversized operations marker 1800'), 'composed oversized document must retain the late marker');
  assert(getWikiDoc(dataRoot, oversizedRaw.path)?.body_markdown === oversizedRawBody, 'oversized materialize must not mutate the Raw Source');

  const directV1Attempts: string[] = [];
  const directV1Materialized = await materializeRawSourceWithLlm(dataRoot, {
    path: raw.path
  }, {}, {
    baseUrl: 'http://materialize-direct-v1.local/v1/chat/completions',
    model: 'materialize-direct-v1-model',
    fetchImpl: async (url, options) => {
      const pathname = new URL(String(url)).pathname;
      directV1Attempts.push(pathname);
      if (pathname === '/api/chat/completions') {
        return {
          ok: false,
          status: 400,
          text: async () => 'materialize should not call the Open WebUI API endpoint first',
          json: async () => ({ detail: 'materialize should not call the Open WebUI API endpoint first' })
        };
      }
      if (pathname === '/v1/chat/completions') {
        const body = JSON.parse(String(options?.body || '{}'));
        const blockIds = materializeBlockIdsFromBody(body);
        return {
          ok: true,
          status: 200,
          json: async () => ({
            choices: [{
              finish_reason: 'stop',
              message: {
                content: JSON.stringify(materializeDocumentResponse({
                  title: 'Direct V1 Materialize',
                  summary: 'Materialize sends one Markdown document through the configured OpenAI-compatible endpoint.',
                  tags: ['materialize', 'direct-v1'],
                  bodyMarkdown: '# Direct V1 Materialize\n\nThis source explains that direct materialize returns an editable Wiki document before user save.\n',
                  sourceBlockIds: blockIds
                }))
              }
            }]
          }),
          text: async () => ''
        };
      }
      return {
        ok: false,
        status: 500,
        text: async () => 'unexpected endpoint',
        json: async () => ({})
      };
    }
  });
  assert(directV1Materialized.document.targetPath === 'wiki/sources/direct-v1-materialize.md', 'materialize should use /v1 for direct raw source materialize');
  assert(directV1Attempts.length === 1, 'materialize should call only the configured chat completions endpoint');
  assert(directV1Attempts[0] === '/v1/chat/completions', 'materialize should use the configured /v1 chat completions endpoint');

  const frontmatterRaw = addRawSource(dataRoot, {
    title: 'Frontmatter Source',
    path: 'raw/frontmatter-source.md',
    summary: 'Raw source for materialize frontmatter metadata.',
    bodyMarkdown: '# Frontmatter Source\n\nThis source checks that metadata is generated with the wiki body.\n',
    tags: ['metadata']
  });
  const frontmatterMaterialized = await materializeRawSourceWithLlm(dataRoot, {
    path: frontmatterRaw.path
  }, {}, {
    baseUrl: 'http://materialize-frontmatter.local/v1/chat/completions',
    model: 'materialize-frontmatter-model',
    fetchImpl: async (_url, options) => {
      const body = JSON.parse(String(options?.body || '{}'));
      const blockIds = materializeBlockIdsFromBody(body);
      return {
        ok: true,
        status: 200,
        json: async () => ({
          choices: [{
            finish_reason: 'stop',
            message: {
              content: JSON.stringify(materializeDocumentResponse({
                title: 'Plan Metadata Title',
                summary: 'LLM generated summary for wiki registration.',
                tags: ['single-document', 'llm-meta', 'registration'],
                bodyMarkdown: '# Plan Metadata Title\n\nThis source checks that metadata is generated with the wiki body.\n',
                sourceBlockIds: blockIds
              }))
            }
          }]
        }),
        text: async () => ''
      };
    }
  });
  assert(frontmatterMaterialized.document.title === 'Plan Metadata Title', 'single-document title should populate materialized title');
  assert(frontmatterMaterialized.document.summary === 'LLM generated summary for wiki registration.', 'single-document summary should populate materialized summary');
  assert(frontmatterMaterialized.document.tags.includes('single-document'), 'single-document tags should populate materialized tags');
  assert(frontmatterMaterialized.document.bodyMarkdown.includes('# Plan Metadata Title'), 'single-document body should remain model-authored Markdown');
  const frontmatterSaved = createWikiDoc(dataRoot, {
    layer: 'wiki',
    type: frontmatterMaterialized.document.type,
    category: frontmatterMaterialized.document.category,
    path: frontmatterMaterialized.document.targetPath,
    title: frontmatterMaterialized.document.title,
    summary: frontmatterMaterialized.document.summary,
    tags: frontmatterMaterialized.document.tags,
    bodyMarkdown: frontmatterMaterialized.document.bodyMarkdown,
    claims: frontmatterMaterialized.document.claims,
    evidence: frontmatterMaterialized.document.evidence
  });
  const frontmatterLoaded = getWikiDoc(dataRoot, frontmatterSaved.path);
  assert(frontmatterLoaded.type === frontmatterMaterialized.document.type, 'saved single-document type should persist');
  assert(frontmatterLoaded.category === frontmatterMaterialized.document.category, 'saved single-document category should persist');
  assert(frontmatterLoaded.summary === 'LLM generated summary for wiki registration.', 'saved block plan summary should persist');
  assert(frontmatterLoaded.tags.includes('llm-meta'), 'saved block plan tags should persist');

  const thinkingBodies: any[] = [];
  const thinkingMaterialized = await materializeRawSourceWithLlm(dataRoot, {
    path: raw.path
  }, {}, {
    baseUrl: 'http://materialize-thinking.local/v1/chat/completions',
    model: 'qwen/qwen3.6-27b',
    modelMeta: { id: 'qwen/qwen3.6-27b', ownedBy: 'organization_owner' },
    fetchImpl: async (_url, options) => {
      const body = JSON.parse(String(options?.body || '{}'));
      thinkingBodies.push(body);
      if (body.response_format) {
        return {
          ok: false,
          status: 400,
          text: async () => 'markdown materialize should not request response_format',
          json: async () => ({ detail: 'markdown materialize should not request response_format' })
        };
      }
      const promptText = JSON.stringify(body.messages || []);
      assert(promptText.includes('/no_think'), 'current Qwen materialize prompt should include the no-thinking directive');
      const blockIds = materializeBlockIdsFromBody(body);
      return {
        ok: true,
        status: 200,
        json: async () => ({
          choices: [{
            finish_reason: 'stop',
            message: {
              content: JSON.stringify(materializeDocumentResponse({
                title: 'Qwen Materialize Plan',
                summary: 'Materialize explicitly disables reasoning for a bounded Markdown request.',
                tags: ['qwen', 'single-document'],
                bodyMarkdown: '# Qwen Materialize Plan\n\nThis source explains that direct materialize returns an editable Wiki document before user save.\n',
                sourceBlockIds: blockIds
              }))
            }
          }]
        }),
        text: async () => ''
      };
    }
  });
  assert(thinkingMaterialized.document.targetPath === 'wiki/sources/qwen-materialize-plan.md', 'Qwen single-document materialize path mismatch');
  assert(thinkingBodies.length === 1, 'materialize should make one bounded Markdown request');
  assert(thinkingBodies[0]?.stream === false, 'materialize Markdown request should not stream');
  assert(thinkingBodies[0]?.reasoning_effort === 'none', 'materialize must disable reasoning for the current Qwen endpoint');
  assert(!Object.prototype.hasOwnProperty.call(thinkingBodies[0], 'think'), 'current Qwen materialize request should omit the ignored think control');
  assert(!Object.prototype.hasOwnProperty.call(thinkingBodies[0], 'enable_thinking'), 'current Qwen materialize request should omit the ignored enable_thinking control');
  assert(!Object.prototype.hasOwnProperty.call(thinkingBodies[0], 'chat_template_kwargs'), 'current Qwen materialize request should omit ignored chat-template controls');
  assert(thinkingBodies[0]?.max_tokens === 8192, 'materialize Markdown output must allow a full document');
  assert(!thinkingBodies[0]?.response_format, 'materialize Markdown request should omit response_format');
  assert(thinkingBodies[0]?.metadata?.rag?.enabled === false, 'single-document materialize should preserve RAG bypass metadata');

  const gptBodies: any[] = [];
  const gptMaterialized = await materializeRawSourceWithLlm(dataRoot, {
    path: raw.path
  }, {}, {
    baseUrl: 'http://materialize-gpt.local/v1/chat/completions',
    model: 'gpt-5.1',
    modelMeta: { id: 'gpt-5.1', ownedBy: 'openai' },
    fetchImpl: async (_url, options) => {
      const body = JSON.parse(String(options?.body || '{}'));
      gptBodies.push(body);
      const blockIds = materializeBlockIdsFromBody(body);
      return {
        ok: true,
        status: 200,
        json: async () => ({
          choices: [{
            finish_reason: 'stop',
            message: {
              content: JSON.stringify(materializeDocumentResponse({
                title: 'GPT Bounded Materialize',
                summary: 'GPT materialize uses the same bounded no-reasoning Markdown contract.',
                tags: ['gpt', 'single-document'],
                bodyMarkdown: '# GPT Bounded Materialize\n\nThis source explains that direct materialize returns an editable Wiki document before user save.\n',
                sourceBlockIds: blockIds
              }))
            }
          }]
        }),
        text: async () => ''
      };
    }
  });
  assert(gptMaterialized.document.targetPath === 'wiki/sources/gpt-bounded-materialize.md', 'GPT single-document materialize path mismatch');
  assert(gptBodies.length === 1, 'GPT materialize must remain one bounded request');
  assert(gptBodies[0]?.stream === false, 'GPT materialize request should not stream');
  assert(gptBodies[0]?.reasoning_effort === 'none', 'GPT materialize must explicitly disable reasoning');
  assert(gptBodies[0]?.max_completion_tokens === 8192, 'GPT materialize must retain the 8192 output cap after model transformation');
  assert(!Object.prototype.hasOwnProperty.call(gptBodies[0], 'max_tokens'), 'GPT materialize should use max_completion_tokens instead of max_tokens');

  const knownUnsupportedBodies: any[] = [];
  const knownUnsupported = await materializeRawSourceWithLlm(dataRoot, {
    path: raw.path
  }, {}, {
    baseUrl: 'http://materialize-known-unsupported.local/v1/chat/completions',
    model: 'known-no-json-mode',
    modelMeta: {
      id: 'known-no-json-mode',
      supportedParameters: ['temperature']
    },
    fetchImpl: async (_url, options) => {
      const body = JSON.parse(String(options?.body || '{}'));
      knownUnsupportedBodies.push(body);
      const blockIds = materializeBlockIdsFromBody(body);
      return {
        ok: true,
        status: 200,
        json: async () => ({
          choices: [{
            finish_reason: 'stop',
            message: {
              content: JSON.stringify(materializeDocumentResponse({
                title: 'Known Plain Block Plan',
                summary: 'Materialize does not depend on JSON response mode.',
                tags: ['plain-model'],
                bodyMarkdown: '# Known Plain Markdown\n\nThis source explains that direct materialize returns an editable Wiki document before user save.\n',
                sourceBlockIds: blockIds
              }))
            }
          }]
        }),
        text: async () => ''
      };
    }
  });
  assert(knownUnsupported.document.targetPath === 'wiki/sources/known-plain-block-plan.md', 'known plain-text model should still materialize');
  assert(knownUnsupportedBodies.length === 1, 'known plain-text model should not need a JSON retry');
  assert(!knownUnsupportedBodies[0]?.response_format, 'known plain-text model should omit response_format on the first request');

  const raceRawV1 = addRawSource(dataRoot, {
    title: 'Materialize Race Source',
    path: 'raw/materialize-race.md',
    bodyMarkdown: '# Materialize Race Source\n\nRevision one race evidence.\n'
  });
  let raceError = null;
  try {
    await materializeRawSourceWithLlm(dataRoot, { path: raceRawV1.path }, {}, {
      baseUrl: 'http://materialize-race.local/v1/chat/completions',
      model: 'materialize-race-model',
      fetchImpl: async (_url, options) => {
        const body = JSON.parse(String(options?.body || '{}'));
        const blockIds = materializeBlockIdsFromBody(body);
        replaceRawSource(dataRoot, {
          path: raceRawV1.path,
          bodyMarkdown: '# Materialize Race Source\n\nRevision two changed during the LLM call.\n',
          expectedSourceRevision: raceRawV1.source_revision,
          baseContentHash: raceRawV1.content_hash
        });
        const response = JSON.stringify(materializeDocumentResponse({
          title: 'Materialize Race Wiki',
          summary: 'Revision one response.',
          tags: ['race'],
          bodyMarkdown: '# Materialize Race Wiki\n\nRevision one race evidence.\n',
          sourceBlockIds: blockIds
        }));
        return {
          ok: true,
          status: 200,
          json: async () => ({
            choices: [{ finish_reason: 'stop', message: { content: response } }]
          }),
          text: async () => ''
        };
      }
    });
  } catch (err) {
    raceError = err;
  }
  assert(String(raceError?.message || '').includes('wiki_materialize_source_conflict'), 'materialize must revalidate raw revision/hash after the LLM call');
  assert(listWikiChangeSets(dataRoot, { sourcePath: raceRawV1.path }).length === 0, 'source race must not persist a misattributed draft');
  assert(!getWikiDoc(dataRoot, 'wiki/sources/materialize-race.md'), 'source race must not write the proposed Wiki page');

  const abortRaw = addRawSource(dataRoot, {
    title: 'Abort Materialize Source',
    path: 'raw/abort-materialize-source.md',
    bodyMarkdown: '# Abort Materialize Source\n\nA canceled generation must not persist a draft change set.\n'
  });
  const abortController = new AbortController();
  let markFetchStarted;
  const fetchStarted = new Promise((resolve) => { markFetchStarted = resolve; });
  const abortMaterializePromise = materializeRawSourceWithLlm(dataRoot, {
    path: abortRaw.path
  }, {}, {
    baseUrl: 'http://materialize-abort.local/v1/chat/completions',
    model: 'materialize-abort-model',
    signal: abortController.signal,
    fetchImpl: async (_url, options) => {
      const signal = options?.signal;
      assert(signal && typeof signal.addEventListener === 'function', 'materialize must pass an AbortSignal to fetch');
      markFetchStarted();
      return new Promise((_resolve, reject) => {
        const rejectAborted = () => {
          const err: any = new Error('materialize request aborted');
          err.name = 'AbortError';
          reject(err);
        };
        if (signal.aborted) {
          rejectAborted();
          return;
        }
        signal.addEventListener('abort', rejectAborted, { once: true });
      });
    }
  });
  await Promise.race([
    fetchStarted,
    new Promise((_resolve, reject) => setTimeout(() => reject(new Error('materialize abort smoke did not reach fetch')), 2000))
  ]);
  const abortStartedAt = Date.now();
  abortController.abort();
  let abortError = null;
  try {
    await Promise.race([
      abortMaterializePromise,
      new Promise((_resolve, reject) => setTimeout(() => reject(new Error('materialize abort did not reject promptly')), 2000))
    ]);
  } catch (err) {
    abortError = err;
  }
  assert(abortError, 'aborted materialize must reject');
  assert(Date.now() - abortStartedAt < 2000, 'aborted materialize should reject promptly');
  assert(listWikiChangeSets(dataRoot, { sourcePath: abortRaw.path }).length === 0, 'aborted materialize must not persist a draft change set');

  assert(tableNames().has('wiki_change_sets'), 'materialize schema should persist reviewable change sets');
  assert(tableNames().has('wiki_change_set_items'), 'materialize schema should persist per-document change-set items');
  assert(db.prepare('PRAGMA table_info(wiki_change_sets)').all().some((row) => row.name === 'coverage_json'), 'materialize schema should persist source coverage JSON');
  db.close();

  const saved = createWikiDoc(dataRoot, {
    layer: 'wiki',
    type: 'source_summary',
    path: materialized.document.targetPath,
    title: `${materialized.document.title} Edited`,
    summary: materialized.document.summary,
    tags: materialized.document.tags,
    bodyMarkdown: `${materialized.document.bodyMarkdown}\n\nUser reviewed and saved this page.\n`,
    claims: materialized.document.claims,
    evidence: materialized.document.evidence
  });
  const loaded = getWikiDoc(dataRoot, saved.path);
  assert(loaded && loaded.title.includes('Edited'), 'saved wiki title should reflect user-reviewed payload');
  assert(loaded.body_markdown.includes('User reviewed and saved'), 'saved wiki body should reflect user edits');
  assert(loaded.evidence.some((row) => row.source_path === raw.path), 'saved wiki evidence should point to raw source');
  const rawRows = listWikiDocs(dataRoot, { layer: 'raw', limit: 20 });
  const linkedRaw = rawRows.find((row) => row.path === raw.path);
  assert(Number(linkedRaw?.wiki_link_count || 0) === 1, 'materialized wiki save should mark raw source as added');

  console.log(JSON.stringify({ ok: true, path: loaded.path }));
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
});
