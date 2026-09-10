import { readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { marked } from 'marked';

const directory = dirname(fileURLToPath(import.meta.url));
const reports = [
  ['01-concepts-and-evolution.md', '개념과 발전'],
  ['02-requirements-and-architecture.md', '요구사항과 아키텍처'],
  ['03-data-and-indexing.md', '데이터와 색인'],
  ['04-retrieval-and-ranking.md', '검색과 재정렬'],
  ['05-context-and-generation.md', '컨텍스트와 생성'],
  ['06-evaluation-and-diagnostics.md', '평가와 진단'],
  ['07-delivery-and-operations.md', '구축과 운영'],
  ['references.md', '참고문헌']
].map(([file, label], index) => ({ file, label, id: index === 7 ? 'references' : `report-${String(index + 1).padStart(2, '0')}` }));
const localLinks = new Map(reports.map((report) => [report.file, '#' + report.id]));
localLinks.set('README.md', '#contents');
const sections = [];
for (const report of reports) {
  // These are repository-authored Markdown sources, not untrusted uploads.
  const source = await readFile(join(directory, report.file), 'utf8');
  const tokens = marked.lexer(source);
  marked.walkTokens(tokens, (token) => {
    if (token.type === 'link' && localLinks.has(token.href)) {
      token.href = localLinks.get(token.href);
    }
  });
  const content = marked.parser(tokens)
    .replace(/<h1>/g, '<h2 class="report-title">').replace(/<\/h1>/g, '</h2>')
    .replace(/<h2>([\s\S]*?)<\/h2>/g, '<h3>$1</h3>')
    .replace(/<table>/g, '<div class="table-scroll" tabindex="0" role="region" aria-label="가로로 스크롤할 수 있는 표"><table>')
    .replace(/<\/table>/g, '</table></div>');
  sections.push(`<section class="report" id="${report.id}">\n<div class="report-tools"><a href="${report.file}" download>Markdown 내려받기</a><a href="#contents">목차로</a></div>\n${content}</section>`);
}
const navigation = reports.map((report, index) => `<li><a href="#${report.id}"><span>${index < 7 ? String(index + 1).padStart(2, '0') : 'REF'}</span>${report.label}</a></li>`).join('\n');
const html = `<!doctype html>
<html lang="ko">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="description" content="RAG의 발전, 구현, 평가, 운영을 다루는 7부 기술 리포트 전문">
  <title>RAG 기술 리포트 — 7부 전문</title>
  <link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Crect width='32' height='32' rx='6' fill='%2310263a'/%3E%3Ctext x='8' y='24' fill='%23c4ed70' font-family='sans-serif' font-size='23'%3ER%3C/text%3E%3C/svg%3E">
  <link rel="stylesheet" href="reports.css">
</head>
<body>
  <a class="skip-link" href="#report-01">리포트 본문으로</a>
  <header class="reader-header"><a href="index.html">RAG / ENGINEERING GUIDE</a><a href="index.html">발표 자료 열기</a></header>
  <div class="reader-layout">
    <nav class="contents" id="contents" aria-label="리포트 목차"><p>기술 리포트</p><ol>${navigation}</ol><a class="deck-link" href="index.html">24장 슬라이드로 읽기 →</a></nav>
    <main>
      <div class="reader-intro"><p class="edition">2026.09.10 · RESEARCH & ENGINEERING</p><h1>신뢰할 수 있는<br>RAG를 만드는 방법</h1><p>발전 과정부터 데이터·검색·생성·평가·운영까지.<br>원리와 구현 판단을 연결하는 7부 기술 리포트.</p><p class="scope">대표 연구와 공식 문서를 확인해 작성했습니다. 규정·설정·목표 수치는 가상 예시이며, 이 저장소의 성능 측정 결과가 아닙니다. 코드 블록은 설명용 계약 또는 의사코드입니다.</p></div>
      ${sections.join('\n')}
    </main>
  </div>
  <footer class="reader-footer"><a href="index.html">발표 자료</a> · <a href="README.md">자료 안내</a> · 7부 기술 리포트</footer>
</body>
</html>
`;
await writeFile(join(directory, 'reports.html'), html, 'utf8');
console.log(`Generated reports.html from ${reports.length} Markdown sources.`);
