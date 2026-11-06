/* eslint-disable no-console */
const fs = require('node:fs');
const path = require('node:path');
const { defaultConfig } = require('../src/config');
const { DEFAULT_API_PATHS } = require('../src/apiPaths');

const rootDir = path.resolve(__dirname, '..', '..');
const targetPath = path.join(rootDir, 'docs', 'runtime-reference.md');
// These values depend on the caller's environment. Never serialize tokens or
// local connection settings into a tracked documentation artifact.
const environmentFields = new Set(['upstream.baseUrl', 'upstream.token', 'upstream.profileId', 'upstream.model']);

function defaultRows(value, prefix = '') {
  return Object.entries(value).flatMap(([key, entry]) => {
    const name = prefix ? `${prefix}.${key}` : key;
    if (environmentFields.has(name) || name === 'apiPaths') return [];
    if (entry && typeof entry === 'object' && !Array.isArray(entry) && Object.keys(entry).length) {
      return defaultRows(entry, name);
    }
    return [`| \`${name}\` | \`${JSON.stringify(entry).replace(/\|/g, '&#124;')}\` |`];
  });
}

function runtimeReference() {
  const pkg = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8'));
  return [
    '# 코드에서 생성한 런타임 기준표', '',
    '> 이 파일은 `npm run docs:sync`로 생성합니다. 설명 문서는 수정하되 이 표는 직접 편집하지 않습니다.', '',
    `- 패키지: \`${pkg.name}\``,
    `- 버전: \`${pkg.version}\``,
    `- 앱 ID: \`${pkg.build.appId}\``,
    `- 패키징 제품명: \`${pkg.build.productName}\``, '',
    '## 기본값의 적용 범위', '',
    '`src/config.ts`, `src/ragOptions.ts`, `src/agentic/agenticConfig.ts`의 새 설정 기본값입니다. 저장된 사용자 값, 정규화·마이그레이션, 모델별 override와 요청 metadata가 적용값을 바꿀 수 있습니다. 허용 범위와 재시작 여부는 [사용 매뉴얼](../manual.md)을 참고하세요.', '',
    'upstream Base URL·token·profile·model은 환경 변수 또는 사용자 설정에서 오므로 값을 생성하지 않습니다. `UPSTREAM_BASE_URL`, `UPSTREAM_BEARER_TOKEN`, `UPSTREAM_PROFILE_ID`(미지정 시 `default`), `UPSTREAM_MODEL`을 읽습니다. 키와 토큰은 이 문서에 기록하지 않습니다.', '',
    '일반 Chat RAG는 모델 입력 토큰 한도를 사용하며 아래 공용 문자/byte 기본값을 고정 상한으로 적용하지 않습니다. `wiki.databaseMode`는 로드 시 `file`, 임베딩 provider/model/dimensions는 내장 E5로 정규화됩니다. API path와 달리 Wiki 설정은 저장 후 재시작이 필요합니다.', '',
    'Agentic은 Codex app-server를 사용합니다. 아래의 기존 agentic.runtime·toolOutput·context·codeExecution 및 approvals.mode/alwaysAllow 값은 저장 호환용이며 새 엔진을 제어하지 않습니다. 현재 적용 범위는 [Codex 실행 엔진](agentic-codex-runtime.md)을 참고하세요.', '',
    '## API 경로', '', '| 설정 | 기본값 |', '| --- | --- |',
    ...Object.entries(DEFAULT_API_PATHS).map(([key, value]) => `| \`apiPaths.${key}\` | \`${value}\` |`), '',
    '이 경로는 앱의 upstream 호출에만 사용합니다. 외부 클라이언트용 HTTP API는 제공하지 않습니다. 경로는 `src/apiPaths.ts`에서 정규화·검증합니다.', '',
    '## 설정 기본값', '', '| 설정 | 기본값 (JSON) |', '| --- | --- |',
    ...defaultRows(defaultConfig()), '',
    '## 문서 검증', '',
    '- `npm run docs:sync`: 버전·경로·기본값 표를 갱신합니다.',
    '- `npm run smoke:docs`: 생성물 일치, 현행 문서의 로컬 링크·소스 경로·npm 명령·버전을 검사합니다.',
    '- [현행 문서와 이력 구분](README.md)', ''
  ].join('\n');
}

function checkRuntimeReference() {
  if (!fs.existsSync(targetPath) || fs.readFileSync(targetPath, 'utf8').replace(/\r\n/g, '\n') !== runtimeReference()) {
    throw new Error('runtime reference is stale; run npm run docs:sync');
  }
}

if (require.main === module) {
  try {
    if (process.argv.includes('--check')) checkRuntimeReference();
    else fs.writeFileSync(targetPath, runtimeReference(), 'utf8');
    console.log(JSON.stringify({ ok: true, document: 'docs/runtime-reference.md', check: process.argv.includes('--check') }));
  } catch (err) {
    console.error(`SMOKE FAIL: ${err?.message || err}`);
    process.exitCode = 1;
  }
}

module.exports = { checkRuntimeReference, runtimeReference };
