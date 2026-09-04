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
        if (/^word\/(header|footer)/.test(name)) warnings.push('머리글·바닥글은 본문에서 제외됩니다: ' + name);
      } else inventory.push({ name, hash: await saveImage(data) });
    });
    const result = await mammoth.convertToHtml({ buffer: bytes }, {
      externalFileAccess: false, includeEmbeddedStyleMap: false,
      convertImage: mammoth.images.imgElement(async (image) => {
        const data = await image.read();
        return {src: 'import-image:' + await saveImage(Buffer.from(data))};
      })
    });
    const parsed = await htmlToMarkdown(result.value, async (src) => /^import-image:[a-f0-9]{64}$/.test(src) && imageByHash.has(src.slice(13)) ? src.slice(13) : null);
    parsed.extraction.warnings.push(...warnings, ...result.messages.map((m) => String(m.message)));
    parsed.extraction.parserVersion = 'mammoth-' + require('mammoth/package.json').version + '/html-v1';
    const referenced = new Set(Array.from(parsed.body.matchAll(/kb-asset:([a-f0-9]{64})/g)).map((m: any) => m[1]));
    for (const media of inventory) if (!referenced.has(media.hash)) parsed.extraction.warnings.push('본문에 표시되지 않은 첨부 원본: ' + media.name);
    for (const image of images) if (image.unsupported) parsed.extraction.warnings.push('미리보기를 지원하지 않는 이미지 원본이 보관됩니다: ' + image.blobId.slice(0, 12));
    return { ...parsed, images };
  }
  if (input.kind === 'html') {
    const html = new TextDecoder('utf-8', {fatal: true}).decode(bytes);
    const mapping = new Map((input.attachments || []).map((a) => [a.key, a.file]));
    const parsed = await htmlToMarkdown(html, async (src) => {
      const data = src.match(/^data:image\/(?:png|jpeg|webp|gif);base64,([A-Za-z0-9+/=\r\n]+)$/i);
      if (data) {
        if (data[1].length > LIMITS.imageBytes * 1.4) fail('knowledge_image_size_limit');
        return saveImage(Buffer.from(data[1], 'base64'));
      }
      // Only explicit event-local blob/cid mappings. Never read file:// or fetch URLs.
      if (mapping.has(src) && /^(blob:|cid:|clipboard-image:)/.test(src)) return saveImage(fs.readFileSync(mapping.get(src)));
      return null;
    }, {singleImageKey: mapping.size === 1 ? [...mapping.keys()][0] : ''});
    return { ...parsed, images };
  }
  const body = new TextDecoder('utf-8', {fatal: true}).decode(bytes);
  boundedText(body, LIMITS.textBytes, 'text');
  if (/kb-asset:/i.test(body)) fail('knowledge_untrusted_asset_reference');
  return { body, images, extraction: { imageCount: 0, unresolved: [], warnings: [], accepted: false, parserVersion: 'utf8-v1' } };
}
module.exports = { parseDocument, prepareImage, imageMime };
