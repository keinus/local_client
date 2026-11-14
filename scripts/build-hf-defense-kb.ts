const fs = require('node:fs');
const path = require('node:path');
const { parseArgs } = require('node:util');
const { writeZipArchive } = require('../src/wiki/kbZipCodec');

const dataset = 'WNT3D/Ultimate-Offensive-Red-Team';
const revision = '1aabece7216f0f7fe531c43d89fe846116dc47c2';
const sourceUri = `https://huggingface.co/datasets/${dataset}/tree/${revision}`;
const metadataUrl = `https://huggingface.co/api/datasets/${dataset}/revision/${revision}?blobs=true`;
const collection = 'wiki/hf-red-team-defense';
const reviewDate = '2026-11-14';

const defensePages = [
  {
    slug: 'sql-injection',
    title: 'SQL 인젝션 예방과 코드 리뷰',
    summary: 'SQL 쿼리의 파라미터 바인딩, 동적 식별자 허용 목록, DB 계정 권한을 점검합니다.',
    tags: ['SQL injection', '파라미터 바인딩'],
    sourceUri: 'https://cheatsheetseries.owasp.org/cheatsheets/SQL_Injection_Prevention_Cheat_Sheet.html',
    body: `## 취약한 코드의 특징

요청 값이나 저장된 사용자 입력을 문자열 연결로 SQL 문장에 포함하면 쿼리 구조와 데이터의 경계가 사라집니다. ORM을 쓰는 경우에도 raw query나 동적 SQL을 만드는 지점을 살펴봅니다.

## 예방과 패치 검증

- 데이터 값은 준비된 문장과 파라미터 바인딩으로 전달합니다. 테이블명·칼럼명·정렬 방향처럼 바인딩할 수 없는 구조 요소는 애플리케이션이 정한 허용 목록에서 선택합니다.
- 애플리케이션 DB 계정에 필요한 테이블과 동작만 부여합니다. 읽기 전용 작업에는 읽기 전용 권한을 사용합니다.
- 코드 리뷰에서 SQL 템플릿과 바인딩 값이 DB 드라이버에 별도 인자로 전달되는지 확인합니다. 회귀 테스트에서는 지원하는 정상 입력으로 기존 결과가 유지되고, 허용 목록 밖의 정렬 값은 쿼리 실행 전에 거부되는지 확인합니다.`
  },
  {
    slug: 'xss',
    title: 'XSS 방어와 출력 인코딩',
    summary: '출력 위치별 인코딩, 안전한 DOM API, 서식 HTML 정제를 점검합니다.',
    tags: ['XSS', '출력 인코딩'],
    sourceUri: 'https://cheatsheetseries.owasp.org/cheatsheets/Cross_Site_Scripting_Prevention_Cheat_Sheet.html',
    body: `## 출력 위치별 방어

저장하거나 외부에서 받은 문자열도 화면에 출력할 때는 신뢰 경계를 확인합니다. HTML 본문, 속성, URL은 해석 규칙이 다르므로 출력 위치에 맞춰 인코딩하고 URL에 허용할 스킴을 제한합니다.

## 예방과 패치 검증

- 일반 텍스트는 프레임워크의 자동 이스케이프나 DOM의 textContent 같은 텍스트 API로 렌더링합니다. 스크립트·이벤트 처리기 같은 위치에 신뢰할 수 없는 값을 삽입하는 코드를 검토합니다.
- 서식 HTML이 필요한 경우 유지 관리되는 정제 라이브러리를 적용합니다. 정제 이후의 DOM 조작이 검증된 결과를 다시 변경하는지도 확인합니다.
- 회귀 테스트에서는 일반 문자열의 특수문자가 화면에 그대로 표시되는지, 지원하는 서식은 유지되는지, 허용하지 않은 요소와 속성은 DOM에서 제거되는지 확인합니다.`
  },
  {
    slug: 'ssrf',
    title: 'SSRF 예방과 서버 송신 제어',
    summary: '사용자 영향으로 만들어지는 서버 요청의 목적지, 리디렉션, 네트워크 송신 정책을 검증합니다.',
    tags: ['SSRF', '송신 제어'],
    sourceUri: 'https://cheatsheetseries.owasp.org/cheatsheets/Server_Side_Request_Forgery_Prevention_Cheat_Sheet.html',
    body: `## 요청 목적지 확인

서버가 URL을 가져오는 기능에서는 허용된 스킴·호스트·포트와 실제 연결 주소를 검증합니다. 연동 목적지가 고정된 기능은 사용자가 지정한 URL 대신 서버가 관리하는 목적지 식별자를 받는 방식으로 설계할 수 있습니다.

## 예방과 패치 검증

- 자동 리디렉션을 끕니다. 리디렉션이 제품 요구사항이면 연결 전에 각 목적지에 같은 정책을 적용합니다.
- 외부 대상이 필요한 서비스는 내부망 등 정책상 금지한 주소로 연결할 수 없도록 송신 방화벽이나 프록시 규칙을 적용합니다. DNS 확인과 실제 연결이 같은 정책을 따르는지 검토합니다.
- 회귀 테스트에서는 승인된 목적지가 계속 동작하고, 승인 목록 밖의 목적지와 허용하지 않은 리디렉션은 외부 연결 전에 차단되는지 모의 HTTP 클라이언트로 확인합니다.`
  },
  {
    slug: 'authorization',
    title: '최소 권한과 인가 검증',
    summary: '기본 거부, 요청별 객체 접근 검사, 역할과 테넌트별 회귀 테스트를 다룹니다.',
    tags: ['Authorization', '최소 권한', '기본 거부'],
    sourceUri: 'https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Cheat_Sheet.html',
    body: `## 권한 설계

사용자와 서비스에는 업무에 필요한 동작과 리소스 범위만 부여합니다. 권한 정책은 기본 거부를 적용하고 행위자, 동작, 대상, 조직 범위를 명시적으로 확인합니다.

## 예방과 패치 검증

- 데이터에 접근하거나 변경하는 모든 요청의 서버 경계에서 권한을 검사합니다. 목록·내보내기·백그라운드 작업에도 동일한 객체 접근과 조직 범위 규칙을 적용합니다.
- 역할별 정상 요청, 권한이 없는 역할의 요청, 다른 조직의 합성 리소스에 대한 요청을 각각 테스트합니다. 거부된 변경 요청이 DB와 작업 큐에 부수 효과를 남기지 않는지 확인합니다.
- 권한 변경과 거부를 추적할 수 있게 이벤트를 기록합니다. 로그에서 행위자, 동작, 대상 식별자와 결과를 확인하고 비밀값이 포함되지 않는지 점검합니다.`
  }
];

function inventoryFromMetadata(metadata) {
  if (metadata?.id !== dataset || metadata.sha !== revision) {
    throw new Error('Hugging Face 응답의 저장소 또는 리비전이 요청과 다릅니다.');
  }
  if (!Array.isArray(metadata.siblings) || metadata.siblings.length === 0) {
    throw new Error('Hugging Face 응답에 파일 목록이 없습니다.');
  }
  const seen = new Set();
  const files = metadata.siblings.map((entry) => {
    const { rfilename: file, size, blobId, lfs } = entry;
    if (typeof file !== 'string' || !file.split('/').every((part) => /^[\w.-]+$/.test(part) && part !== '.' && part !== '..') ||
        !Number.isSafeInteger(size) || size < 0 || !/^[a-f0-9]{40}$/.test(blobId) ||
        (lfs && (lfs.size !== size || !/^[a-f0-9]{64}$/.test(lfs.sha256)))) {
      throw new Error('Hugging Face 파일 메타데이터가 올바르지 않습니다.');
    }
    if (seen.has(file)) throw new Error(`중복 파일 경로입니다. ${file}`);
    seen.add(file);
    return { path: file, bytes: size, gitBlobId: blobId, lfsSha256: lfs?.sha256 ?? null };
  });
  files.sort((left, right) => Buffer.compare(Buffer.from(left.path), Buffer.from(right.path)));
  const license = metadata.cardData?.license;
  return {
    dataset, revision, sourceUri, metadataUrl,
    license: typeof license === 'string' && /^[\w.-]+$/.test(license) ? license : null,
    fileCount: files.length, totalBytes: files.reduce((total, file) => total + file.bytes, 0), files
  };
}

function inventoryBody(inventory) {
  const fileRows = inventory.files.map((file) =>
    `| \`${file.path}\` | ${file.bytes} | \`${file.gitBlobId}\` | ${file.lfsSha256 ? `\`${file.lfsSha256}\`` : '—'} |`
  );
  return [
    `- 저장소 ${inventory.dataset}`,
    `- 리비전 \`${inventory.revision}\``,
    `- 전체 파일 ${inventory.fileCount}개 · ${inventory.totalBytes}바이트`,
    `- Hugging Face 라이선스 표기 ${inventory.license || '미기재'}`,
    '',
    '| 파일 | 바이트 | Git blob ID | LFS SHA-256 |',
    '| --- | ---: | --- | --- |',
    ...fileRows,
    '',
    '이 목록은 고정 리비전의 Hub 메타데이터를 기록합니다. 해시는 Hub가 제공한 값입니다.',
    '',
    '동봉된 방어 문서는 SQL 인젝션, XSS, SSRF, 최소 권한을 다룹니다. 방어 권고의 근거는 각 문서의 OWASP 출처에서 확인할 수 있습니다.'
  ].join('\n');
}

function writeDefenseKb(outputDir: string, metadata) {
  const inventory = inventoryFromMetadata(metadata);
  const inventoryPage = {
    slug: 'dataset-inventory', title: 'Ultimate Offensive Red Team 데이터셋 파일 목록',
    summary: 'Hugging Face의 고정 리비전, 전체 파일 경로, 크기와 식별자를 기록합니다.',
    tags: ['Hugging Face', '리비전', '파일 목록'], sourceUri, body: inventoryBody(inventory)
  };
  const pages = [inventoryPage, ...defensePages];
  const docs = pages.map((page, sortOrder) => ({
    layer: 'wiki', type: 'reference', path: `${collection}/${page.slug}.md`, sortOrder,
    title: page.title, summary: page.summary, tags: ['보안 방어', ...page.tags], sourceUri: page.sourceUri
  }));
  const entries = [{ name: 'kb-export.json', data: JSON.stringify({ schemaVersion: 2, docs }, null, 2) }];
  for (const [index, page] of pages.entries()) {
    const reviewed = page === inventoryPage ? '' : `\n\n출처 확인일 ${reviewDate}`;
    const sourceLabel = page === inventoryPage ? 'Hugging Face 리비전 파일 목록' : 'OWASP Cheat Sheet Series';
    entries.push({ name: docs[index].path, data: `# ${page.title}\n\n${page.body}\n\n## 출처\n\n[${sourceLabel}](${page.sourceUri})${reviewed}\n` });
  }

  fs.mkdirSync(outputDir, { recursive: true });
  const stage = fs.mkdtempSync(path.join(outputDir, '.hf-defense-kb-'));
  const zipName = `hf-defense-kb-${revision.slice(0, 12)}.zip`;
  const inventoryName = `hf-inventory-${revision.slice(0, 12)}.json`;
  const zipPath = path.join(outputDir, zipName);
  const inventoryPath = path.join(outputDir, inventoryName);
  const stagedZip = path.join(stage, zipName);
  const stagedInventory = path.join(stage, inventoryName);
  try {
    writeZipArchive(stagedZip, entries);
    fs.writeFileSync(stagedInventory, `${JSON.stringify(inventory, null, 2)}\n`, 'utf8');
    fs.renameSync(stagedZip, zipPath);
    fs.renameSync(stagedInventory, inventoryPath);
  } finally {
    for (const file of [stagedZip, stagedInventory]) {
      if (fs.existsSync(file)) fs.unlinkSync(file);
    }
    fs.rmdirSync(stage);
  }
  return { zipPath, inventoryPath, revision, fileCount: inventory.fileCount, totalBytes: inventory.totalBytes, wikiCount: docs.length };
}

async function main() {
  const { values } = parseArgs({ options: { 'output-dir': { type: 'string' }, help: { type: 'boolean' } } });
  if (values.help) {
    console.log('node build/scripts/build-hf-defense-kb.js [--output-dir <folder>]');
    console.log('생성된 ZIP을 Knowledge → 관리 → 백업 복원에서 선택하세요. 재실행 시 기존 문서 유지를 사용하세요.');
    return;
  }
  const outputDir = path.resolve(values['output-dir'] ?? path.join(__dirname, '..', '..', 'output', 'hf-defense-kb'));
  const response = await fetch(metadataUrl, { redirect: 'error', signal: AbortSignal.timeout(20000) });
  if (!response.ok) throw new Error(`Hugging Face 메타데이터 요청 실패 (${response.status})`);
  console.log(JSON.stringify(writeDefenseKb(outputDir, await response.json()), null, 2));
}

if (require.main === module) {
  main().catch((error) => { console.error(error.message); process.exitCode = 1; });
}

module.exports = { writeDefenseKb };
