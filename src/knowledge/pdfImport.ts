const path = require('node:path');
const {LIMITS, fail, boundedText} = require('./contracts');
const escapeText = (text) => String(text).replace(/[\\`*_[\]<>!]/g, '\\$&');
// Inverse of escapeText for model input; never rewrite the stored Source.
const decodePdfMarkdownText = (text) => String(text).replace(/\\([\\`*_[\]<>!])/g, '$1');

function intersects(a, b, gap = 8) {
  return a[0] <= b[2] + gap && a[2] + gap >= b[0] && a[1] <= b[3] + gap && a[3] + gap >= b[1];
}
function union(a, b) { return [Math.min(a[0],b[0]), Math.min(a[1],b[1]), Math.max(a[2],b[2]), Math.max(a[3],b[3])]; }
function figureRegions(ops, boxes, pdfjs, width, height) {
  const imageOps = new Set(Object.entries(pdfjs.OPS).filter(([name]) => /^paint.*Image/.test(name)).map(([,op]) => op));
  const vectors = new Set([pdfjs.OPS.constructPath, pdfjs.OPS.shadingFill, pdfjs.OPS.rawFillPath]);
  const regions = [];
  for (let i = 0; i < ops.fnArray.length; i++) {
    const image = imageOps.has(ops.fnArray[i]);
    if ((!image && !vectors.has(ops.fnArray[i])) || boxes.isEmpty(i)) continue;
    const rect = [boxes.minX(i)*width, boxes.minY(i)*height, boxes.maxX(i)*width, boxes.maxY(i)*height];
    if (!rect.every(Number.isFinite) || rect[2] <= rect[0] || rect[3] <= rect[1]) continue;
    if (regions.length >= 1000) return {regions: [{rect: [0,0,width,height], kind: 'page_visual'}], fallback: true};
    regions.push({rect, kind: image ? 'raster_figure' : 'vector_figure'});
  }
  // Masks, adjacent vector strokes and overlapping image tiles form one visual.
  // Cropping the rendered page retains their clipping, colours and embedded labels.
  const merged = [];
  for (const region of regions) {
    let changed = true;
    while (changed) {
      changed = false;
      for (let i = merged.length - 1; i >= 0; i--) if (intersects(region.rect, merged[i].rect)) {
        region.rect = union(region.rect, merged[i].rect);
        if (merged[i].kind !== region.kind) region.kind = 'combined_figure';
        merged.splice(i, 1); changed = true;
      }
    }
    merged.push(region);
  }
  return {regions: merged.filter(({rect}) => rect[2]-rect[0] >= 8 && rect[3]-rect[1] >= 8), fallback: false};
}
function textLines(content, viewport, pdfjs) {
  const lines = [];
  let line = null;
  for (const item of content.items) {
    if (typeof item.str !== 'string' || !item.str.trim()) continue;
    const transform = pdfjs.Util.transform(viewport.transform, item.transform);
    const x = transform[4], y = transform[5];
    const height = Math.max(1, Math.hypot(transform[2], transform[3]));
    // Separate distant columns/cells even when PDF.js reports one baseline.
    // Combining their text here would erase the layout before LLM analysis.
    if (!line || Math.abs(line.baseline-y) > height*0.35 || x < line.x-5 || x-line.right>Math.max(height*4,viewport.width*0.08)) {
      line = {x, y: y-height, baseline: y, text: '', right: x, fontSize:height};
      lines.push(line);
    }
    line.text += (line.text && x-line.right > height*0.15 ? ' ' : '') + item.str;
    line.right = x + Math.abs(item.width * viewport.scale);
    if (item.hasEOL) line = null;
  }
  return lines;
}
async function parsePdf(bytes, saveImage) {
  if (!bytes.subarray(0,1024).includes(Buffer.from('%PDF-'))) fail('knowledge_invalid_pdf');
  // Node 22.13+/Electron provides synchronous ESM loading; PDF.js is pinned.
  const pdfjs = require('pdfjs-dist/legacy/build/pdf.mjs');
  const {createCanvas} = require('@napi-rs/canvas');
  const resourceRoot = path.dirname(require.resolve('pdfjs-dist/package.json')).replace(/\\/g,'/') + '/';
  let task, worker, streamFailed = false;
  // PDF.js 6.3 can resolve a partial operator list before rejecting its stream.
  // Observe errors at the dedicated worker port so missing figures cannot be
  // published as a successful import. The pinned protocol has regression tests.
  const observeStreamError = ({data}) => {
    if (data?.targetName !== task?.docId) return;
    if ((data.stream && data.reason) ||
        (data.action === 'obj' && data.data?.[2] === 'Image' && data.data[3] === null) ||
        (data.action === 'commonobj' && data.data?.[1] === 'Image' && data.data[2] === null)) streamFailed = true;
  };
  const assertComplete = () => {if (streamFailed) fail('knowledge_pdf_parse_failed');};
  const warnings = ['PDF의 읽기 순서·다단 편집·표는 원본과 다를 수 있습니다. 페이지별 본문과 그림을 확인하세요.'];
  const figures = [], pageResults = [], sections = [], layout = [];
  let bodyOffset=0;
  let totalPixels = 0, totalChars = 0, totalBodyBytes = 0, scans = 0;
  const appendPage = (section, pageResult, rows = []) => {
    // Account for headings, escaped text and image references as pages arrive.
    // Page count is not a proxy for resource use; bound the actual output.
    totalBodyBytes += Buffer.byteLength(section,'utf8') + (sections.length ? 1 : 0);
    if (totalBodyBytes > LIMITS.textBytes) fail('knowledge_input_limit','pdf_text');
    sections.push(section);
    pageResults.push(pageResult);
    let cursor=0;
    for (const row of rows) {
      const at=section.indexOf(row.markdown,cursor);
      if (at<0) continue;
      layout.push({startUtf16:bodyOffset+at,endUtf16:bodyOffset+at+row.markdown.length,page:pageResult.page,
        printedPageLabel:pageResult.printedPageLabel || null,bbox:row.bbox,fontSize:row.fontSize || null});
      cursor=at+row.markdown.length;
    }
    bodyOffset+=section.length+1;
  };
  try {
    worker = new pdfjs.PDFWorker({verbosity:0});
    await worker.promise;
    worker.port.addEventListener('message',observeStreamError);
    task = pdfjs.getDocument({
      worker,
      data: Uint8Array.from(bytes), isEvalSupported: false, enableXfa: false,
      useSystemFonts: false, useWorkerFetch: false, stopAtErrors: true,
      isOffscreenCanvasSupported: false, isImageDecoderSupported: false,
      maxImageSize: LIMITS.imagePixels, canvasMaxAreaInBytes: LIMITS.pdfPagePixels*4,
      cMapUrl: resourceRoot + 'cmaps/', cMapPacked: true,
      standardFontDataUrl: resourceRoot + 'standard_fonts/',
      wasmUrl: resourceRoot + 'wasm/', verbosity: 0
    });
    const pdf = await task.promise;
    const pageLabels=await pdf.getPageLabels?.() || [];
    for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber++) {
      const page = await pdf.getPage(pageNumber);
      let canvas = null;
      try {
        const base = page.getViewport({scale: 1});
        if (![base.width,base.height].every((n) => Number.isFinite(n) && n > 0)) fail('knowledge_pdf_page_size');
        const scale = Math.min(2, 3000/Math.max(base.width,base.height), Math.sqrt(LIMITS.pdfPagePixels/(base.width*base.height)));
        const viewport = page.getViewport({scale});
        const width = Math.ceil(viewport.width), height = Math.ceil(viewport.height);
        const content = await page.getTextContent({disableNormalization: false});
        assertComplete();
        if (content.items.length > LIMITS.pdfOperations) fail('knowledge_pdf_complexity');
        const lines = textLines(content, viewport, pdfjs);
        const annotations=await page.getAnnotations?.({intent:'display'}) || [];
        const notes=annotations.filter((a) => ['Text','FreeText'].includes(a.subtype) && (a.contentsObj?.str || a.contents)).map((a) => {
          const author=String(a.titleObj?.str || a.title || '').trim();
          return {markdown:'> 주석'+(author ? ' — '+escapeText(author) : '')+'\n> '+escapeText(String(a.contentsObj?.str || a.contents)).replace(/\n/g,'\n> '),bbox:null,fontSize:null};
        });
        totalChars += lines.reduce((n,line) => n+line.text.length, 0);
        if (totalChars > LIMITS.textBytes) fail('knowledge_input_limit');
        const ops = await page.getOperatorList({annotationMode: pdfjs.AnnotationMode.DISABLE});
        assertComplete();
        if (ops.fnArray.length > LIMITS.pdfOperations) fail('knowledge_pdf_complexity');
        const visualOps = new Set(Object.entries(pdfjs.OPS).filter(([name]) => /^paint.*Image|^(constructPath|shadingFill|rawFillPath)$/.test(name)).map(([,op]) => op));
        if (!ops.fnArray.some((op) => visualOps.has(op))) {
          // Text-only pages need no canvas and consume no figure render budget.
          lines.sort((a,b) => Math.abs(a.y-b.y) > 3 ? a.y-b.y : a.x-b.x);
          appendPage('## PDF 페이지 ' + pageNumber + '\n\n' + (lines.map((line) => escapeText(line.text)).join('\n\n') || '[빈 페이지]') + (notes.length ? '\n\n'+notes.map((n) => n.markdown).join('\n\n') : '')+'\n',
            {page:pageNumber,printedPageLabel:pageLabels[pageNumber-1] || null,textItems:lines.length,figures:0},
            [...lines.map((line) => ({markdown:escapeText(line.text),bbox:[line.x/width,line.y/height,line.right/width,(line.y+line.fontSize)/height],fontSize:line.fontSize/scale})),...notes]);
          continue;
        }
        totalPixels += width*height;
        if (totalPixels > LIMITS.pdfTotalPixels) fail('knowledge_pdf_render_limit');
        canvas = createCanvas(width,height);
        await page.render({canvas, canvasContext: canvas.getContext('2d'), viewport,
          annotationMode: pdfjs.AnnotationMode.DISABLE, recordOperations: true, background: '#ffffff'}).promise;
        assertComplete();
        if (!page.recordedBBoxes) fail('knowledge_pdf_geometry_missing');
        let {regions, fallback} = figureRegions(ops, page.recordedBBoxes, pdfjs, width, height);
        if (fallback) warnings.push(pageNumber + '페이지의 복잡한 도형을 페이지 이미지로 보관했습니다.');
        if (!lines.length) {
          scans++;
          // A scan can be many tiles. Keep its full-page appearance as one figure.
          regions = [{rect: [0,0,width,height], kind: 'scanned_page'}];
        }
        const items = lines.map((line) => ({x: line.x, y: line.y, markdown: escapeText(line.text),bbox:[line.x/width,line.y/height,line.right/width,(line.y+line.fontSize)/height],fontSize:line.fontSize/scale}));
        let figureNumber = 0;
        for (const region of regions) {
          if (figures.length >= LIMITS.images) fail('knowledge_image_count_limit');
          const left = Math.max(0, Math.floor(region.rect[0])-3), top = Math.max(0, Math.floor(region.rect[1])-3);
          const right = Math.min(width,Math.ceil(region.rect[2])+3), bottom = Math.min(height,Math.ceil(region.rect[3])+3);
          if (right <= left || bottom <= top) continue;
          const crop = createCanvas(right-left,bottom-top);
          try {
            crop.getContext('2d').drawImage(canvas,left,top,right-left,bottom-top,0,0,right-left,bottom-top);
            const provenance = {format: 'pdf', page: pageNumber, figure: ++figureNumber, kind: region.kind,
              representation: 'rendered_crop', bbox: [left/width,top/height,right/width,bottom/height]};
            const blobId = await saveImage(await crop.encode('png'), provenance);
            const alt = 'PDF ' + pageNumber + '페이지 그림 ' + figureNumber;
            figures.push({...provenance, blobId, alt});
            items.push({x: left, y: top, markdown: '![' + alt + '](kb-asset:' + blobId + ')\n\n그림 ' + figureNumber + ' — PDF ' + pageNumber + '페이지',bbox:provenance.bbox,fontSize:null});
          } finally {crop.width = crop.height = 1;}
        }
        items.sort((a,b) => Math.abs(a.y-b.y) > 3 ? a.y-b.y : a.x-b.x);
        items.push(...notes.map((n) => ({...n,x:0,y:height})));
        appendPage('## PDF 페이지 ' + pageNumber + '\n\n' + (items.map((item) => item.markdown).join('\n\n') || '[빈 페이지]') + '\n',
          {page: pageNumber,printedPageLabel:pageLabels[pageNumber-1] || null,textItems: lines.length, figures: figureNumber},items);
      } finally {if (canvas) canvas.width = canvas.height = 1; page.cleanup();}
    }
    if (figures.some((figure) => !['raster_figure','scanned_page'].includes(figure.kind))) {
      warnings.push('벡터 그림은 도형 영역을 묶어 PNG로 보관합니다. 배경·표·인접 도형이 함께 포함될 수 있습니다.');
    }
    if (scans) warnings.push('텍스트가 없는 ' + scans + '개 페이지를 이미지로 보관했습니다. 저장 시 OCR은 수행하지 않습니다. Wiki 생성 시 이미지 입력 모델로 설명·텍스트를 읽을 수 있습니다.');
    const body = sections.join('\n');
    assertComplete();
    boundedText(body,LIMITS.textBytes,'pdf_text');
    const repeated=new Map();
    for (const row of layout) if (row.bbox && (row.bbox[1]<0.1 || row.bbox[3]>0.9)) {
      const text=body.slice(row.startUtf16,row.endUtf16).trim();
      if (!text || text.length>180 || text.includes('kb-asset:')) continue;
      const key=(row.bbox[1]<0.1 ? 'header:' : 'footer:')+text.replace(/\d+/g,'#');
      if (!repeated.has(key)) repeated.set(key,[]);
      repeated.get(key).push(row);
    }
    const furniture=[];
    for (const [key,rows] of repeated) {
      const occurrences=new Set(rows.map((r) => r.page)).size;
      if (occurrences<2) continue;
      for (const row of rows) furniture.push({startUtf16:row.startUtf16,endUtf16:row.endUtf16,
        kind:/^(?:page\s*)?[\divxlcdm]+\s*$/i.test(body.slice(row.startUtf16,row.endUtf16).trim()) ? 'page' : key.startsWith('header:') ? 'header' : 'footer',repeated:true,occurrences});
    }
    return {body, extraction: {parserVersion: 'pdfjs-' + pdfjs.version + '/figures-v1', pageCount: pdf.numPages,
      imageCount: figures.length, figures, pages: pageResults, layout, furniture, warnings, unresolved: [], accepted: false}};
  } catch (error) {
    if (error.name === 'PasswordException') fail('knowledge_pdf_password_required');
    if (String(error.code || '').startsWith('knowledge_')) throw error;
    fail('knowledge_pdf_parse_failed');
  } finally {
    try {await task?.destroy();} finally {
      worker?.port?.removeEventListener('message',observeStreamError);
      worker?.destroy();
    }
  }
}
module.exports = {parsePdf, figureRegions, escapeText, decodePdfMarkdownText};
