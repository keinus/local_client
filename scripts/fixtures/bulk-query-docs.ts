function articleTitle(index, label) {
  if (index === 1) return '목적';
  if (index === 2) return '정의';
  if (index % 10 === 0) return `${label} 운영 점검`;
  if (index % 5 === 0) return `${label} 관리`;
  return `${label} 조항 ${index}`;
}

function chapterTitle(index, label) {
  return `${label} ${index}장`;
}

function buildArticleBody({ title, label, index }) {
  const titlePart = articleTitle(index, label);
  return [
    `${title} 제${index}조는 ${titlePart}에 관한 사항을 규정한다.`,
    `기관은 제${index}조의 기준에 따라 필요한 절차와 기록을 관리해야 한다.`,
    `이 조문은 KB 생성 스모크 테스트에서 조문 단위 근거 수집 순서와 근거 링크를 확인하기 위한 고정 fixture다.`
  ].join('\n\n');
}

function buildNumberedLawDocument({ title, label, articleCount }) {
  const lines = [
    '---',
    `title: ${title}`,
    'source: bulk-query-smoke-fixture',
    '---',
    '',
    `# ${title}`,
    ''
  ];

  for (let index = 1; index <= articleCount; index += 1) {
    if ((index - 1) % 10 === 0) {
      lines.push(`## 제${Math.floor((index - 1) / 10) + 1}장 ${chapterTitle(Math.floor((index - 1) / 10) + 1, label)}`, '');
    }
    lines.push(`##### 제${index}조 (${articleTitle(index, label)})`, '');
    lines.push(buildArticleBody({ title, label, index }), '');
  }

  return lines.join('\n');
}

function countUniqueArticleHeadings(text) {
  return new Set([...String(text || '').matchAll(/^##### (제\d+조(?:의\d+)?) /gm)].map((match) => String(match[1] || ''))).size;
}

function buildBulkQueryUseCaseDocs() {
  return [
    {
      sourceUri: 'paste://law',
      title: '국가연구개발혁신법',
      text: buildNumberedLawDocument({
        title: '국가연구개발혁신법',
        label: '법률',
        articleCount: 41
      })
    },
    {
      sourceUri: 'paste://decree',
      title: '국가연구개발혁신법 시행령',
      text: buildNumberedLawDocument({
        title: '국가연구개발혁신법 시행령',
        label: '시행령',
        articleCount: 68
      })
    },
    {
      sourceUri: 'paste://rule',
      title: '국가연구개발혁신법 시행규칙',
      text: buildNumberedLawDocument({
        title: '국가연구개발혁신법 시행규칙',
        label: '시행규칙',
        articleCount: 4
      })
    }
  ].map((doc) => ({
    ...doc,
    expectedArticles: countUniqueArticleHeadings(doc.text)
  }));
}

function buildBulkQueryLawDoc() {
  return buildBulkQueryUseCaseDocs()[0];
}

module.exports = {
  buildBulkQueryLawDoc,
  buildBulkQueryUseCaseDocs,
  countUniqueArticleHeadings
};
