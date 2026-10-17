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
  const imageNodes = [], shapes = new Map();
  let scanned = 0;
  function scan(node, depth = 0, shape = '') {
    if (++scanned > 250000 || depth > 128) fail('knowledge_html_complexity');
    const tag = node.tagName || '';
    if (['script','style','iframe','object','embed','template','svg','math'].includes(tag)) return;
    if (node.nodeName === '#comment') {
      // Word hides VML in MS Office conditional comments. Parse those images in
      // the isolated parser, including their normal HTML fallback, exactly once.
      const conditional = String(node.data || '').match(/^\s*\[if\s[^\]]+\]>([\s\S]*?)<!\[endif\]\s*$/i);
      if (!conditional || !/v:imagedata\b/i.test(conditional[1])) return;
      node.wordFragment = parse5.parseFragment(conditional[1]);
      scan(node.wordFragment, depth + 1, shape);
      return;
    }
    const attrs = Object.fromEntries((node.attrs || []).map((a) => [a.name, a.value]));
    if (tag === 'v:shape') shape = attrs.id || shape;
    if (tag === 'img' || tag === 'v:imagedata') {
      const shapeId = (attrs['v:shapes'] || shape).trim();
      const previous = shapeId && shapes.get(shapeId);
      if (previous) {
        node.duplicateImage = true;
        if (attrs.src && !previous.sources.includes(attrs.src)) previous.sources.push(attrs.src);
        if (attrs.alt || attrs.title) previous.alt = attrs.alt || attrs.title;
      } else {
        const entry = {sources: attrs.src ? [attrs.src] : [], alt: attrs.alt || attrs.title || '', ordinal: imageNodes.length};
        node.importImage = entry; imageNodes.push(entry);
        if (shapeId) shapes.set(shapeId, entry);
        if (imageNodes.length > LIMITS.images) fail('knowledge_image_count_limit');
      }
    }
    for (const child of node.childNodes || []) scan(child, depth + 1, shape);
  }
  scan(tree);
  const singleImageSource = options.singleImageKey && new Set(imageNodes.flatMap((node) => node.sources)).size === 1;
  const ordered = options.orderedImageKeys?.length === imageNodes.length ? options.orderedImageKeys : [];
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
      if (node.wordFragment) return walk(node.wordFragment, depth + 1);
      return '';
    }
    const attrs = Object.fromEntries((node.attrs || []).map((a) => [a.name, a.value]));
    // Preserve merged cells as inert HTML rather than flattening their meaning.
    if (tag==='table') {
      const rows=[];
      const visit=(n) => {if (n.tagName==='tr') rows.push(n);else for (const child of n.childNodes || []) visit(child);};
      visit(node);
      const captions=[];
      for (const child of node.childNodes || []) if (child.tagName==='caption') captions.push(await walk(child,depth+1));
      const merged=rows.some((r) => (r.childNodes || []).some((c) => (c.attrs || []).some((a) => ['rowspan','colspan'].includes(a.name) && Number(a.value)>1)));
      if (merged) {
        const rendered=[];
        for (const row of rows) {
          const cells=[];
          for (const cell of (row.childNodes || []).filter((c) => ['td','th'].includes(c.tagName))) {
            const spans=(cell.attrs || []).filter((a) => ['rowspan','colspan'].includes(a.name) && /^\d{1,3}$/.test(a.value)).map((a) => ' '+a.name+'="'+a.value+'"').join('');
            const parts=[];for (const child of cell.childNodes || []) parts.push(await walk(child,depth+2));
            cells.push('<'+cell.tagName+spans+'>'+parts.join('').trim().replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/\n/g,'<br>')+'</'+cell.tagName+'>');
          }
          rendered.push('<tr>'+cells.join('')+'</tr>');
        }
        return captions.join('')+'\n\n<table>\n'+rendered.join('\n')+'\n</table>\n\n';
      }
      const rendered=[];
      for (const row of rows) rendered.push((await walk(row,depth+1)).trim());
      if (!rendered.length) return captions.join('');
      const cells=(rows[0].childNodes || []).filter((c) => ['td','th'].includes(c.tagName)).length;
      rendered.splice(1,0,'| '+Array(Math.max(1,cells)).fill('---').join(' | ')+' |');
      return captions.join('')+'\n\n'+rendered.join('\n')+'\n\n';
    }
    if (tag === 'img' || tag === 'v:imagedata') {
      if (node.duplicateImage) return '';
      if (++imageCount > LIMITS.images) fail('knowledge_image_count_limit');
      const occurrenceId = 'figure-' + imageCount;
      const entry = node.importImage;
      const alt = String(entry?.alt || '이미지 ' + imageCount).replace(/[\[\]\r\n]/g, ' ').slice(0, 1000);
      const candidates = [...(entry?.sources || []), ordered[entry?.ordinal], singleImageSource ? options.singleImageKey : ''].filter(Boolean);
      let blobId = null;
      for (const src of candidates) {
        blobId = await imageResolver(src, occurrenceId);
        if (blobId) break;
      }
      if (blobId) return '![' + alt + '](kb-asset:' + blobId + ')';
      unresolved.push({ occurrenceId, alt, reason: '클립보드 또는 문서에 사용할 수 있는 이미지 바이트가 없습니다.' });
      return '[이미지 연결 필요: ' + occurrenceId + ']';
    }
    const values = [];
    for (const child of node.childNodes || []) values.push(await walk(child, depth + 1));
    const text = values.join('');
    if (tag==='dt' && /^comment-\d+$/.test(attrs.id || '')) return '\n\n[^'+attrs.id+']: '+text.trim()+' — ';
    if (tag==='dd') return text.trim()+'\n\n';
    if (tag === 'br') return '  \n';
    if (tag === 'hr') return '\n\n---\n\n';
    const wordHeading = tag === 'p' && String(attrs.class || '').match(/\b(?:Mso)?Heading([1-6])\b/i);
    if (/^h[1-6]$/.test(tag) || wordHeading) return '\n\n' + '#'.repeat(Number(wordHeading ? wordHeading[1] : tag[1])) + ' ' + text.trim() + '\n\n';
    if (tag==='blockquote') return '\n\n'+text.trim().split('\n').map((line) => '> '+line).join('\n')+'\n\n';
    if (tag==='figcaption' || tag==='caption') return '\n\n'+(/^\s*(그림|표|Figure|Fig\.|Table)\s/i.test(text) ? text.trim() : (tag==='caption' ? '표 설명: ' : '그림 설명: ')+text.trim())+'\n\n';
    if (['p', 'div', 'section', 'figure'].includes(tag)) return '\n\n' + text.trim() + '\n\n';
    if (['strong', 'b'].includes(tag)) return '**' + text + '**';
    if (['em', 'i'].includes(tag)) return '*' + text + '*';
    if (tag === 'a') {
      if (/^#(?:footnote|endnote|comment|_ftn|_edn)[-_]?\d+$/i.test(attrs.href || '')) return '[^'+attrs.href.slice(1)+']';
      if (/^#(?:footnote-ref|endnote-ref|comment-ref|_ftnref|_ednref)/i.test(attrs.href || '')) return '';
      const href = safeLink(attrs.href); return href ? '[' + text + '](' + href + ')' : text;
    }
    if (tag === 'li') return (/^(?:footnote|endnote|comment)[-_]?\d+$/i.test(attrs.id || '') ? '[^'+attrs.id+']: ' : '- ') + text.trim().replace(/\n/g, '\n  ') + '\n';
    if (tag === 'ul' || tag === 'ol') return '\n\n' + text + '\n';
    if (tag === 'td' || tag === 'th') return text.trim().replace(/\|/g, '\\|').replace(/\n+/g, '<br>') + ' | ';
    if (tag === 'tr') return '| ' + text + '\n';
    return text;
  }
  const body = (await walk(tree)).replace(/\n{3,}/g, '\n\n').trim() + '\n';
  boundedText(body, LIMITS.textBytes, 'canonical_text');
  return { body, extraction: { imageCount, unresolved, warnings: [...new Set(warnings)], accepted: false, parserVersion: 'html-v2' } };
}
module.exports = { htmlToMarkdown };
