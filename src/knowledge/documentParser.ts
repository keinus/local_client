const fs = require('node:fs');
const path = require('node:path');
const sharp = require('sharp');
const mammoth = require('mammoth');
const { LIMITS, hash, fail, boundedText } = require('./contracts');
const { htmlToMarkdown } = require('./htmlImport');
const { walkZip } = require('./zipStreams');

sharp.cache(false);
sharp.concurrency(1);
function imageMime(bytes) {
  if (bytes.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10]))) return 'image/png';
  if (bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return 'image/jpeg';
  if (/^GIF8[79]a/.test(bytes.subarray(0, 6).toString('ascii'))) return 'image/gif';
  if (bytes.subarray(0, 4).toString() === 'RIFF' && bytes.subarray(8, 12).toString() === 'WEBP') return 'image/webp';
  return 'application/octet-stream';
}
async function prepareImage(bytes, outputDir) {
  if (!bytes.length || bytes.length > LIMITS.imageBytes) fail('knowledge_image_size_limit');
  const blobId = hash(bytes);
  const mime = imageMime(bytes);
  const file = path.join(outputDir, blobId);
  fs.writeFileSync(file, bytes, {flag: 'w'});
  if (mime === 'application/octet-stream') return { blobId, file, mime: 'image/x-unsupported', unsupported: true };
  const opts = { limitInputPixels: LIMITS.imagePixels, failOn: 'error', animated: false };
  const meta = await sharp(bytes, opts).metadata();
  if (!meta.width || !meta.height || meta.width * meta.height > LIMITS.imagePixels) fail('knowledge_image_pixel_limit');
  const display = await sharp(bytes, opts).rotate().resize({width: 1600, height: 1600, fit: 'inside', withoutEnlargement: true})
    .webp({quality: 82}).timeout({seconds: LIMITS.imageTimeoutSeconds}).toBuffer();
  if (display.length > LIMITS.previewBytes) fail('knowledge_preview_size_limit');
  const displayFile = path.join(outputDir, blobId + '.webp');
  fs.writeFileSync(displayFile, display);
  return { blobId, file, mime, displayFile, width: meta.width, height: meta.height, pages: meta.pages || 1 };
}
async function parseDocument(input) {
  const outputDir = input.outputDir;
  fs.mkdirSync(outputDir, {recursive: true});
  const images = [];
  const imageByHash = new Map();
  async function saveImage(bytes, provenance = null) {
    const digest = hash(bytes);
    if (!imageByHash.has(digest)) {
      if (images.length >= LIMITS.images) fail('knowledge_image_count_limit');
      const image: any = await prepareImage(bytes, outputDir);
      if (provenance) image.provenance = provenance;
      images.push(image); imageByHash.set(digest, image);
    }
    return digest;
  }
  const bytes = fs.readFileSync(input.file);
  if (bytes.length > LIMITS.documentBytes) fail('knowledge_document_size_limit');
  if (input.kind === 'vision') {
    if (bytes.length > LIMITS.imageBytes || imageMime(bytes) === 'application/octet-stream') fail('knowledge_image_analysis_unsupported');
    const converted = await sharp(bytes,{limitInputPixels:LIMITS.imagePixels,failOn:'error',animated:false}).rotate()
      .resize({width:2048,height:2048,fit:'inside',withoutEnlargement:true}).flatten({background:'#ffffff'})
      .jpeg({quality:90,mozjpeg:true}).timeout({seconds:LIMITS.imageTimeoutSeconds}).toBuffer({resolveWithObject:true});
    if (converted.data.length > LIMITS.previewBytes) fail('knowledge_image_request_limit');
    const file = path.join(outputDir,hash(converted.data) + '.jpg');
    fs.writeFileSync(file,converted.data);
    return {file,mime:'image/jpeg',width:converted.info.width,height:converted.info.height};
  }
  if (input.kind === 'image') {
    await saveImage(bytes);
    return {images,body:'![원본 이미지](kb-asset:' + images[0].blobId + ')\n',
      extraction:{imageCount:1,unresolved:[],warnings:[],accepted:false,parserVersion:'image-source-v1'}};
  }
  if (input.kind === 'pdf') {
    const parsed = await require('./pdfImport').parsePdf(bytes, saveImage);
    return {...parsed, images};
  }
  if (input.kind === 'docx') {
    const warnings = [];
    const inventory = [];
    const furniture=[];
    await walkZip(input.file, {bytes: LIMITS.expandedBytes, entries: LIMITS.entries}, async (name, stream) => {
      const chunks = [];
      const relevant = /(\.xml|\.rels)$/.test(name) || /^word\/media\//.test(name);
      for await (const chunk of stream) if (relevant) chunks.push(chunk);
      if (!relevant) return;
      const data = Buffer.concat(chunks);
      if (/\.(xml|rels)$/.test(name)) {
        const xml = data.toString('utf8');
        if (/<!DOCTYPE|<!ENTITY/i.test(xml.replace(/\0/g, ''))) fail('knowledge_xml_entities');
        if (/<(?:\w+:)?(?:OLEObject|altChunk|smartTag)\b|TargetMode\s*=\s*["']External/i.test(xml)) {
          warnings.push('외부 참조 또는 복합 개체가 있습니다: ' + name);
        }
        if (/^word\/(header|footer)/.test(name)) {
          const text=[...xml.matchAll(/<w:t\b[^>]*>([\s\S]*?)<\/w:t>/g)].map((m) => m[1]).join(' ')
            .replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&quot;/g,'"').replace(/&apos;/g,"'").replace(/&amp;/g,'&');
          if (text.trim()) furniture.push({kind:name.startsWith('word/header') ? 'header' : 'footer',name,text:text.trim()});
        }
      } else inventory.push({ name, hash: await saveImage(data) });
    });
    const result = await mammoth.convertToHtml({ buffer: bytes }, {
      externalFileAccess: false, includeEmbeddedStyleMap: false,
      styleMap:['comment-reference => sup'],
      convertImage: mammoth.images.imgElement(async (image) => {
        const data = await image.read();
        return {src: 'import-image:' + await saveImage(Buffer.from(data))};
      })
    });
    const parsed = await htmlToMarkdown(result.value, async (src) => /^import-image:[a-f0-9]{64}$/.test(src) && imageByHash.has(src.slice(13)) ? src.slice(13) : null);
    parsed.extraction.warnings.push(...warnings, ...result.messages.map((m) => String(m.message)));
    parsed.extraction.parserVersion = 'mammoth-' + require('mammoth/package.json').version + '/html-v2';
    parsed.extraction.furniture=[];
    for (const item of furniture) {
      const startUtf16=parsed.body.length;
      parsed.body+='\n\n'+(item.kind==='header' ? '문서 머리말: ' : '문서 꼬리말: ')+item.text.replace(/[\\`*_[\]<>]/g,'\\$&')+'\n';
      parsed.extraction.furniture.push({kind:item.kind,sourcePart:item.name,startUtf16,endUtf16:parsed.body.length});
    }
    const referenced = new Set(Array.from(parsed.body.matchAll(/kb-asset:([a-f0-9]{64})/g)).map((m: any) => m[1]));
    for (const media of inventory) if (!referenced.has(media.hash)) parsed.extraction.warnings.push('본문에 표시되지 않은 첨부 원본: ' + media.name);
    for (const image of images) if (image.unsupported) parsed.extraction.warnings.push('미리보기를 지원하지 않는 이미지 원본이 보관됩니다: ' + image.blobId.slice(0, 12));
    return { ...parsed, images };
  }
  if (input.kind === 'html') {
    const html = new TextDecoder('utf-8', {fatal: true}).decode(bytes);
    const attachments = input.attachments || [];
    const mapping = new Map(attachments.filter((a) => !a.kind || a.kind === 'image').map((a) => [a.key, a.file]));
    const rtf = attachments.find((a) => a.kind === 'rtf' && a.key === 'clipboard-rtf');
    const rtfPictures = rtf ? require('./rtfImages').extractRtfImages(fs.readFileSync(rtf.file)) : [];
    const rtfKeys = rtfPictures.map((_picture, index) => 'rtf-image:' + index);
    const used = new Set();
    const parsed = await htmlToMarkdown(html, async (src) => {
      const data = src.match(/^data:image\/(?:png|jpeg|webp|gif);base64,([A-Za-z0-9+/=\r\n]+)$/i);
      if (data) {
        if (data[1].length > LIMITS.imageBytes * 1.4) fail('knowledge_image_size_limit');
        return saveImage(Buffer.from(data[1], 'base64'));
      }
      // Only explicit event-local blob/cid mappings. Never read file:// or fetch URLs.
      if (mapping.has(src) && /^(blob:|cid:|clipboard-image:|clipboard-native-image$)/.test(src)) return saveImage(fs.readFileSync(mapping.get(src)));
      const index = rtfKeys.indexOf(src);
      if (index >= 0) { used.add(index); return saveImage(rtfPictures[index].bytes); }
      return null;
    }, {singleImageKey: mapping.size === 1 ? [...mapping.keys()][0] : '', orderedImageKeys: rtfKeys});
    // Keep every supplied original, even when HTML does not describe its
    // location. Do not guess multi-image correspondence from arbitrary files.
    const referenced = new Map<string, number>();
    for (const match of parsed.body.matchAll(/kb-asset:([a-f0-9]{64})/g)) referenced.set(match[1], (referenced.get(match[1]) || 0) + 1);
    for (const index of used) {
      const digest = hash(rtfPictures[Number(index)].bytes);
      referenced.set(digest, Math.max(0, (referenced.get(digest) || 0) - 1));
    }
    for (let index = 0; index < rtfPictures.length; index++) {
      const blobId = await saveImage(rtfPictures[index].bytes);
      if (used.has(index)) continue;
      if (referenced.get(blobId)) referenced.set(blobId, referenced.get(blobId) - 1);
      else {
        parsed.body += '\n![클립보드 이미지 ' + (index + 1) + '](kb-asset:' + blobId + ')\n';
        parsed.extraction.imageCount++;
        parsed.extraction.warnings.push('클립보드 이미지의 본문 위치를 확인할 수 없어 문서 끝에 보관했습니다. 원본과 위치를 비교하세요.');
      }
    }
    const attached = new Set(Array.from(parsed.body.matchAll(/kb-asset:([a-f0-9]{64})/g)).map((match: any) => match[1]));
    for (const file of mapping.values()) {
      const blobId = await saveImage(fs.readFileSync(file));
      if (attached.has(blobId)) continue;
      attached.add(blobId);
      parsed.body += '\n![클립보드 첨부 이미지](kb-asset:' + blobId + ')\n';
      parsed.extraction.imageCount++;
      parsed.extraction.warnings.push('본문 위치가 없는 클립보드 첨부 이미지를 문서 끝에 보관했습니다. 원본과 위치를 비교하세요.');
    }
    const edited = attachments.find((a) => a.kind === 'text' && a.key === 'clipboard-text');
    if (edited) {
      const text = new TextDecoder('utf-8', {fatal: true}).decode(fs.readFileSync(edited.file));
      boundedText(text, LIMITS.textBytes, 'text');
      if (/kb-asset:/i.test(text)) fail('knowledge_untrusted_asset_reference');
      const figures = parsed.body.match(/!\[[^\]\r\n]*\]\(kb-asset:[a-f0-9]{64}\)|\[이미지 연결 필요: figure-\d+\]/g) || [];
      parsed.body = text + '\n\n' + figures.join('\n\n') + '\n';
    }
    for (const image of images) if (image.unsupported) parsed.extraction.warnings.push('미리보기를 지원하지 않는 이미지 원본이 보관됩니다: ' + image.blobId.slice(0, 12));
    parsed.extraction.warnings = [...new Set(parsed.extraction.warnings)];
    if (parsed.extraction.imageCount > LIMITS.images) fail('knowledge_image_count_limit');
    boundedText(parsed.body, LIMITS.textBytes, 'canonical_text');
    return { ...parsed, images };
  }
  const body = new TextDecoder('utf-8', {fatal: true}).decode(bytes);
  boundedText(body, LIMITS.textBytes, 'text');
  if (/kb-asset:/i.test(body)) fail('knowledge_untrusted_asset_reference');
  const warnings=[];
  const scan=node=>{
    if(node.type==='image' || node.type==='imageReference') warnings.push('Markdown 이미지 파일은 함께 선택되지 않았습니다. 이미지를 포함하려면 자료 폴더로 가져오거나 본문과 이미지를 함께 붙여넣으세요.');
    for(const child of node.children || [])scan(child);
  };
  scan(require('mdast-util-from-markdown').fromMarkdown(body));
  return { body, images, extraction: { imageCount: 0, unresolved: [], warnings: [...new Set(warnings)], accepted: false, parserVersion: 'utf8-v2' } };
}
module.exports = { parseDocument, prepareImage, imageMime };
