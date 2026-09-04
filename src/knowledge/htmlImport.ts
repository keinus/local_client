const parse5 = require('parse5');
const { LIMITS, fail, boundedText } = require('./contracts');

const escapeMd = (value) => String(value || '').replace(/[\\\x60*_[\]<>]/g, '\\$&');
function safeLink(value) {
  try {
    const url = new URL(value);
    return ['http:', 'https:', 'mailto:'].includes(url.protocol) ? url.href.replace(/[()]/g, (c) => c === '(' ? '%28' : '%29') : '';
  } catch { return ''; }
}
async function htmlToMarkdown(html, imageResolver, options: any = {}) {
  boundedText(html, LIMITS.clipboardBytes, 'html');
  const tree = parse5.parseFragment(html);
  let singleImageSource = '';
  if (options.singleImageKey) {
    const pending = [tree], sources = new Set<string>();
    let count = 0;
    while (pending.length) {
      if (++count > 250000) fail('knowledge_html_complexity');
      const node = pending.pop();
      if (['img','v:imagedata'].includes(node.tagName)) {
        const src = node.attrs?.find((attr) => attr.name === 'src')?.value;
        if (src) sources.add(src);
      }
      for (const child of node.childNodes || []) pending.push(child);
    }
    if (sources.size === 1) singleImageSource = [...sources][0];
  }
  const warnings = [];
  const unresolved = [];
  let imageCount = 0;
  let nodes = 0;
  async function walk(node, depth = 0): Promise<string> {
    if (++nodes > 250000 || depth > 128) fail('knowledge_html_complexity');
    if (node.nodeName === '#text') return escapeMd(node.value);
    const tag = node.tagName || '';
    if (['script', 'style', 'iframe', 'object', 'embed', 'template', 'svg', 'math'].includes(tag)) {
      if (!['script', 'style'].includes(tag)) warnings.push('지원하지 않는 HTML 요소: ' + tag);
      return '';
    }
    if (node.nodeName === '#comment') {
      if (/v:imagedata|v:shape/i.test(node.data || '')) warnings.push('Word VML 이미지가 포함되어 있습니다. DOCX 원본과 비교하세요.');
      return '';
    }
    const attrs = Object.fromEntries((node.attrs || []).map((a) => [a.name, a.value]));
    if (tag === 'img' || tag === 'v:imagedata') {
      if (++imageCount > LIMITS.images) fail('knowledge_image_count_limit');
      const occurrenceId = 'figure-' + imageCount;
      const alt = String(attrs.alt || attrs.title || '이미지 ' + imageCount).replace(/[\[\]\r\n]/g, ' ').slice(0, 1000);
      const src = String(attrs.src || '');
      const mapped = singleImageSource && src === singleImageSource && !src.startsWith('data:') ? options.singleImageKey : src;
      const blobId = await imageResolver(mapped, occurrenceId);
      if (blobId) return '![' + alt + '](kb-asset:' + blobId + ')';
      unresolved.push({ occurrenceId, alt, reason: '클립보드 또는 문서에 사용할 수 있는 이미지 바이트가 없습니다.' });
      return '[이미지 연결 필요: ' + occurrenceId + ']';
    }
    const values = [];
    for (const child of node.childNodes || []) values.push(await walk(child, depth + 1));
    const text = values.join('');
    if (tag === 'br') return '  \n';
    if (tag === 'hr') return '\n\n---\n\n';
    if (/^h[1-6]$/.test(tag)) return '\n\n' + '#'.repeat(Number(tag[1])) + ' ' + text.trim() + '\n\n';
    if (['p', 'div', 'section', 'figure', 'figcaption', 'blockquote'].includes(tag)) return '\n\n' + text.trim() + '\n\n';
    if (['strong', 'b'].includes(tag)) return '**' + text + '**';
    if (['em', 'i'].includes(tag)) return '*' + text + '*';
    if (tag === 'a') { const href = safeLink(attrs.href); return href ? '[' + text + '](' + href + ')' : text; }
    if (tag === 'li') return '- ' + text.trim().replace(/\n/g, '\n  ') + '\n';
    if (tag === 'ul' || tag === 'ol') return '\n\n' + text + '\n';
    if (tag === 'td' || tag === 'th') return text.trim().replace(/\|/g, '\\|').replace(/\n+/g, '<br>') + ' | ';
    if (tag === 'tr') return '| ' + text + '\n';
    if (tag === 'table') {
      const rows = text.trim().split('\n').filter(Boolean);
      if (!rows.length) return '';
      const cells = (rows[0].match(/\|/g) || []).length - 1;
      rows.splice(1, 0, '| ' + Array(Math.max(1, cells)).fill('---').join(' | ') + ' |');
      warnings.push('표의 병합 셀과 시각적 서식은 단순 표로 변환됩니다.');
      return '\n\n' + rows.join('\n') + '\n\n';
    }
    return text;
  }
  const body = (await walk(tree)).replace(/\n{3,}/g, '\n\n').trim() + '\n';
  boundedText(body, LIMITS.textBytes, 'canonical_text');
  return { body, extraction: { imageCount, unresolved, warnings: [...new Set(warnings)], accepted: false, parserVersion: 'html-v1' } };
}
module.exports = { htmlToMarkdown };
