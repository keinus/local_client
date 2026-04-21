function escapeCell(value) {
  return String(value == null ? '' : value)
    .replace(/\r\n?/g, '\n')
    .replace(/\n+/g, '<br>')
    .replace(/\|/g, '\\|')
    .trim();
}

function markdownTable(columns, rows) {
  const header = `| ${columns.join(' | ')} |`;
  const divider = `| ${columns.map(() => '---').join(' | ')} |`;
  const body = rows.map((row) => `| ${columns.map((column) => escapeCell(row[column] || '')).join(' | ')} |`);
  return [header, divider, ...body].join('\n');
}

function formatArticleRows(rows, sourceCount) {
  const columns = sourceCount > 1 ? ['문서', '조문', '제목', '요약', '근거'] : ['조문', '제목', '요약', '근거'];
  const tableRows = rows.map((entry) => ({
    문서: String(entry.source_title || entry.source_uri || ''),
    조문: String(entry.row?.조문 || entry.article_key || ''),
    제목: String(entry.row?.제목 || ''),
    요약: String(entry.row?.요약 || ''),
    근거: String(entry.row?.근거 || '')
  }));
  return {
    columns,
    tableRows
  };
}

function formatGenericRows(rows, sourceCount) {
  const columns = sourceCount > 1 ? ['문서', '항목', '요약', '근거'] : ['항목', '요약', '근거'];
  const tableRows = rows.map((entry) => ({
    문서: String(entry.source_title || entry.source_uri || ''),
    항목: String(entry.row?.항목 || entry.label || ''),
    요약: String(entry.row?.요약 || ''),
    근거: String(entry.row?.근거 || '')
  }));
  return {
    columns,
    tableRows
  };
}

function formatMarkdownList(rows, articleMode) {
  return rows
    .map((entry) => {
      if (articleMode) {
        const article = String(entry.row?.조문 || entry.article_key || '');
        const title = String(entry.row?.제목 || '');
        const summary = String(entry.row?.요약 || '');
        return `- ${article}${title ? ` (${title})` : ''}: ${summary}`;
      }
      const label = String(entry.row?.항목 || entry.label || '항목');
      const summary = String(entry.row?.요약 || '');
      return `- ${label}: ${summary}`;
    })
    .join('\n');
}

function formatBulkQueryResult({ plan, acceptedRows, sourceCount = 1 }) {
  const rows = Array.isArray(acceptedRows) ? acceptedRows : [];
  const articleMode = String(plan?.extractor?.kind || '') === 'article_table';
  const normalized = rows.map((entry) => ({
    source_uri: String(entry?.source_uri || ''),
    source_title: String(entry?.source_title || ''),
    label: String(entry?.label || ''),
    article_key: String(entry?.article_key || ''),
    section_path: String(entry?.section_path || ''),
    start_line: Number(entry?.start_line || 0),
    end_line: Number(entry?.end_line || 0),
    confidence: Number(entry?.confidence || 0),
    row: entry?.row && typeof entry.row === 'object' ? entry.row : {}
  }));

  const json = JSON.stringify(normalized, null, 2);
  const outputFormat = String(plan?.output_format || 'markdown_table');

  if (outputFormat === 'json') {
    return {
      output_format: outputFormat,
      columns: [],
      markdown: `\`\`\`json\n${json}\n\`\`\``,
      json,
      row_count: normalized.length
    };
  }

  if (outputFormat === 'markdown_list') {
    return {
      output_format: outputFormat,
      columns: [],
      markdown: formatMarkdownList(normalized, articleMode),
      json,
      row_count: normalized.length
    };
  }

  const prepared = articleMode ? formatArticleRows(normalized, sourceCount) : formatGenericRows(normalized, sourceCount);
  return {
    output_format: outputFormat,
    columns: prepared.columns,
    markdown: markdownTable(prepared.columns, prepared.tableRows),
    json,
    row_count: normalized.length
  };
}

module.exports = {
  formatBulkQueryResult
};
