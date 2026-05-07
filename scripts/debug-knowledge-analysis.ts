/* eslint-disable no-console */
const { resolveDataRoot, ensureDataLayout } = require('../src/paths');
const { readPlan, readResult, readTrace, readEvidence } = require('../src/analysisStore');
const { readDocAnalysisMetadata, listDerivedAnalysisDocs } = require('../src/docAnalysisStore');

function printUsage() {
  console.log(
    [
      'Usage:',
      '  node build/scripts/debug-knowledge-analysis.js --job-id <jobId> [options]',
      '',
      'Options:',
      '  --data-root <path>   분석 결과가 저장된 data root',
      '  --kb-id <id>         Wiki KB id (default: default)',
      '  --json               전체 JSON 출력',
      '  --help               도움말 출력'
    ].join('\n')
  );
}

function parseArgs(argv) {
  const out = {
    dataRoot: '',
    kbId: 'default',
    jobId: '',
    json: false,
    help: false
  };

  for (let index = 0; index < argv.length; index += 1) {
    const token = String(argv[index] || '');
    const next = argv[index + 1];
    switch (token) {
      case '--help':
      case '-h':
        out.help = true;
        break;
      case '--json':
        out.json = true;
        break;
      case '--data-root':
        out.dataRoot = String(next || '');
        index += 1;
        break;
      case '--kb-id':
        out.kbId = String(next || 'default').trim() || 'default';
        index += 1;
        break;
      case '--job-id':
        out.jobId = String(next || '').trim();
        index += 1;
        break;
      default:
        if (!token.startsWith('-') && !out.jobId) {
          out.jobId = token.trim();
        }
        break;
    }
  }

  return out;
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help || !args.jobId) {
    printUsage();
    process.exit(args.help ? 0 : 1);
  }

  const dataRoot = args.dataRoot || resolveDataRoot();
  ensureDataLayout(dataRoot);

  const plan = readPlan(dataRoot, args.jobId);
  const result = readResult(dataRoot, args.jobId);
  const trace = readTrace(dataRoot, args.jobId);
  const evidence = readEvidence(dataRoot, args.jobId);
  const metadata = readDocAnalysisMetadata(dataRoot, args.kbId);
  const derivedDocs = listDerivedAnalysisDocs(dataRoot, args.kbId).filter((row) => String(row?.job_id || '') === args.jobId);

  if (args.json) {
    console.log(JSON.stringify({ dataRoot, kbId: args.kbId, jobId: args.jobId, plan, result, trace, evidence, metadata, derivedDocs }, null, 2));
    return;
  }

  const metadataEntries = (Object.values(metadata || {}) as any[]).filter((row) => String(row?.analysis_job_id || '') === args.jobId);
  console.log(`job_id: ${args.jobId}`);
  console.log(`data_root: ${dataRoot}`);
  console.log(`kb_id: ${args.kbId}`);
  console.log(`plan.subqueries: ${Array.isArray(plan?.subqueries) ? plan.subqueries.length : 0}`);
  console.log(`result.sources: ${Array.isArray(result?.sources) ? result.sources.length : 0}`);
  console.log(`result.duplicates: ${Array.isArray(result?.duplicates) ? result.duplicates.length : 0}`);
  console.log(`trace rows: ${trace.length}`);
  console.log(`evidence rows: ${evidence.length}`);
  console.log(`metadata entries: ${metadataEntries.length}`);
  console.log(`derived docs: ${derivedDocs.length}`);
  console.log(`global summary: ${String(result?.summary?.global_summary || '').trim() || '-'}`);
  console.log(`top tags: ${(result?.summary?.top_tags || []).join(', ') || '-'}`);
  if (trace.length) {
    const lastTrace = trace[trace.length - 1];
    console.log(`last trace: ${lastTrace.phase || '-'} · ${lastTrace.event || '-'}`);
  }
}

try {
  main();
} catch (err) {
  console.error(`DEBUG FAIL: ${err.message}`);
  process.exit(1);
}
