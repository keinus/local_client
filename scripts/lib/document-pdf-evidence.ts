const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const sharp = require('sharp');
const { hash } = require('../../src/agentic/documentOrganizationStore');
const { pdfPython } = require('./document-pdf-runtime');
const fontCache = new Map();

function formattingEvidence(root, manifest, source, start, end) {
  const file = path.join(root, 'source-font-evidence.json');
  if (!fs.existsSync(file)) return null;
  const modified = fs.statSync(file).mtimeMs;
  if (fontCache.get(file)?.modified !== modified) {
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.equal(data.sourceHash, manifest.sourceHash);
    for (const block of data.blocks) for (const run of block.runs) assert.equal(source.slice(run.start, run.end), run.text, 'PDF font run must quote unchanged source');
    fontCache.set(file, { modified, data });
  }
  const { data } = fontCache.get(file);
  return { basis: data.basis,
    interpretation: 'Native font flags are authoritative: italic:false is regular/upright, bold:false is NOT bold. Follow each run at its source line, including regular text before an italic change; identical words can have different styles in different occurrences. A correction from regular to italic is meaningful, but do not invent boldness, case or punctuation changes. Ordinary decorative styling need not be copied.',
    blocks: data.blocks.filter(block => block.end > start && block.start < end).map(block => ({ page: block.page,
      sourceLine: source.slice(start, Math.max(start, block.start)).split('\n').length,
      runs: block.runs.filter(run => run.end > start && run.start < end).map(run => ({ text: source.slice(Math.max(start, run.start), Math.min(end, run.end)), italic: run.italic, bold: run.bold })) })),
    unmatchedBlocks: data.unmatchedBlocks.filter(block => block.end > start && block.start < end) };
}

// Geometric XY cuts preserve original strings but avoid presenting adjacent
// columns as consecutive name/role lines. These are reading views, not claims
// inferred by code; the native source accounting and page image remain intact.
function readingRegions(manifest, fullSource, start, end) {
  const output = [];
  const gap = (rows, axis, minimum) => {
    const intervals = rows.map(row => [row.bbox[axis], row.bbox[axis + 2]]).sort((a, b) => a[0] - b[0]);
    let right = intervals[0][1], best = null;
    for (const [left, nextRight] of intervals.slice(1)) {
      if (left - right >= minimum && (!best || left - right > best.size)) best = { at: (left + right) / 2, size: left - right };
      right = Math.max(right, nextRight);
    }
    return best;
  };
  const cut = (rows, column = false) => {
    if (!rows.length) return [];
    const vertical = gap(rows, 0, 4);
    if (vertical) return [...cut(rows.filter(row => row.bbox[2] < vertical.at), true), ...cut(rows.filter(row => row.bbox[0] > vertical.at), true)];
    let horizontal = !column && gap(rows, 1, 6);
    if (column && !horizontal) {
      // A spanning heading can bridge two inner columns while leaving outer
      // columns separable. Peel it off before treating that region as prose.
      const levels = [...new Set<number>(rows.map(row => Number(row.bbox[3])))].sort((a, b) => a - b);
      for (const bottom of levels) {
        const above = rows.filter(row => row.bbox[3] <= bottom);
        const below = rows.filter(row => row.bbox[1] >= bottom + 2);
        if (above.length + below.length === rows.length && below.length && gap(below, 0, 4)) {
          horizontal = { at: bottom + 1, size: 2 }; break;
        }
      }
    }
    if (horizontal) return [...cut(rows.filter(row => row.bbox[3] < horizontal.at)), ...cut(rows.filter(row => row.bbox[1] > horizontal.at))];
    return [rows.sort((a, b) => a.bbox[1] - b.bbox[1] || a.bbox[0] - b.bbox[0])];
  };
  const selected = manifest.blocks.filter(row => row.end > start && row.start < end && row.bbox && row.upright);
  for (const page of [...new Set(selected.map(row => row.page))]) {
    const rows = selected.filter(row => row.page === page), groups = cut(rows);
    assert.deepEqual(groups.flat().map(row => row.start).sort((a, b) => a - b), rows.map(row => row.start).sort((a, b) => a - b), 'PDF region partition must preserve every selected block once');
    for (const group of groups) output.push({ page,
      bbox: [Math.min(...group.map(row => row.bbox[0])), Math.min(...group.map(row => row.bbox[1])),
        Math.max(...group.map(row => row.bbox[2])), Math.max(...group.map(row => row.bbox[3]))].map(Math.round),
      sourceLines: group.map(row => fullSource.slice(start, Math.max(start, row.start)).split('\n').length),
      text: group.map(row => fullSource.slice(Math.max(start, row.start), Math.min(end, row.end))).join('') });
  }
  return output.sort((a, b) => a.page - b.page || a.bbox[1] - b.bbox[1] || a.bbox[0] - b.bbox[0]);
}

function visualPageContext(manifest, fullSource, start, end) {
  const pages = [...new Set(manifest.blocks.filter(row => row.visualSlot && row.end > start && row.start < end).map(row => row.page))];
  return pages.map(page => {
    const rows = manifest.blocks.filter(row => row.page === page);
    const from = Math.min(...rows.map(row => row.start)), to = Math.max(...rows.map(row => row.end));
    return { page, purpose: 'Surrounding text labels for interpreting this assigned visual slot. Use their relationships in the figure; unrelated page text remains owned by its original range and must not be duplicated.',
      regions: readingRegions(manifest, fullSource, from, to) };
  });
}

function createPdfEvidence(root) {
  const manifest = JSON.parse(fs.readFileSync(path.join(root, 'source-manifest.json'), 'utf8'));
  const fullSource = fs.readFileSync(path.join(root, 'source.extracted.txt'), 'utf8');
  const verify = () => {
    assert.equal(hash(fs.readFileSync(manifest.source)), manifest.sourceHash);
    assert.equal(hash(fs.readFileSync(path.join(root, 'source.original.pdf'))), manifest.sourceHash);
    assert.equal(fullSource.length, manifest.totalChars);
    let cursor = 0;
    for (const section of manifest.sections) {
      assert.equal(section.start, cursor);
      const text = fs.readFileSync(path.join(root, 'sources', section.filename), 'utf8');
      assert.equal(text, fullSource.slice(section.start, section.end));
      assert.equal(hash(text), section.sourceHash);
      cursor = section.end;
    }
    assert.equal(cursor, fullSource.length);
  };
  verify();
  const contextFor = (section, start, end, reread = false) => {
    const from = section.start + start, to = section.start + end;
    const rows = manifest.blocks.filter(b => b.end > from && b.start < to);
    return { sourcePdfHash: manifest.sourceHash, sourcePublicationIdentity: fullSource.slice(0, 500), bookmark: section.title, reread, globalStart: from, globalEnd: to,
      formatting: formattingEvidence(root, manifest, fullSource, from, to),
      visualPageContext: visualPageContext(manifest, fullSource, from, to),
      evidenceScope: 'Only these records are assigned. A page with an assigned visualSlot is shown completely so labels and arrow targets remain readable; its other text is context, not extra assigned content. Other pages mask out-of-range text. Blank masks are outside scope, never missing source. A visualSlot assigns non-text relationships; do not repeat unrelated page text.',
      pages: [...new Set(rows.map(b => b.page))],
      coordinateSystem: 'layoutRows entries are [lineNumber,page,x0,y0,x1,y1,upright]. lineNumber is 1-based in assigned source or concatenated pairs.source, including blank and visual-slot lines. Coordinates are PDF points from top-left. Read each column vertically: adjacent items on a physical row can belong to DIFFERENT organizations. Resolve a role using its x-coordinate and organization heading, never the next name in flattened reading order.',
      readingOrder: 'readingRegions group the exact source strings by geometric column. Prefer these explicit column views for name-role associations; adjacency in the flattened primary source is NOT an association. For row-based tables, use the original page image and line coordinates to align cells across regions.',
      readingRegions: readingRegions(manifest, fullSource, from, to),
      layoutRows: rows.filter(b => b.bbox).map(b => [fullSource.slice(from, Math.max(from, b.start)).split('\n').length,
        b.page, ...b.bbox.map(Math.round), b.upright ? 1 : 0]) };
  };
  const cache = new Map();
  const imageFor = async (page, context) => {
    const selected = manifest.blocks.filter(row => row.page === page && row.end > context.globalStart && row.start < context.globalEnd);
    const key = hash(JSON.stringify([page, context.reread, context.globalStart, context.globalEnd]));
    if (cache.has(key)) return cache.get(key);
    const file = path.join(root, 'pages', `${String(page).padStart(4, '0')}${context.reread ? '-reread' : ''}.jpg`);
    if (context.reread && !fs.existsSync(file)) execFileSync(pdfPython(root),
      ['-X', 'utf8', '-c', 'import sys,pdfplumber; p=pdfplumber.open(sys.argv[1]); p.pages[int(sys.argv[2])-1].to_image(resolution=168,antialias=True).original.convert("RGB").save(sys.argv[3],quality=80,optimize=True);p.close()', manifest.source, String(page), file], { windowsHide: true });
    const bytes = fs.readFileSync(file);
    // Masking labels outside the current text fragment destroys the meaning
    // of arrows/enclosures in an assigned visual slot. Keep that page whole.
    if (selected.some(row => row.visualSlot)) {
      cache.set(key, bytes);
      if (cache.size > 40) cache.delete(cache.keys().next().value);
      return bytes;
    }
    const dimensions = await sharp(bytes).metadata();
    const geometry = manifest.pages[page - 1];
    const xScale = dimensions.width / geometry.width, yScale = dimensions.height / geometry.height;
    const selectedBoxes = new Set(selected.filter(row => row.bbox).map(row => JSON.stringify(row.bbox)));
    const excluded = manifest.blocks.filter(row => row.page === page && row.bbox && !selectedBoxes.has(JSON.stringify(row.bbox)));
    const rectangles = excluded.map(row => {
      const [x0, y0, x1, y1] = row.bbox;
      return `<rect x="${Math.max(0, x0 * xScale - 1)}" y="${Math.max(0, y0 * yScale - 1)}" width="${(x1 - x0) * xScale + 2}" height="${(y1 - y0) * yScale + 2}" fill="white"/>`;
    }).join('');
    let pipeline = sharp(bytes);
    if (rectangles) pipeline = pipeline.composite([{ input: Buffer.from(`<svg width="${dimensions.width}" height="${dimensions.height}">${rectangles}</svg>`) }]);
    const image = await pipeline.jpeg({ quality: 82 }).toBuffer();
    cache.set(key, image);
    // Avoid retaining a second copy of the entire illustrated book in memory.
    if (cache.size > 40) cache.delete(cache.keys().next().value);
    return image;
  };
  const images = async payload => !payload.sourceContext ? [] : Promise.all(payload.sourceContext.pages.map(async page =>
    ({ page, url: `data:image/jpeg;base64,${(await imageFor(page, payload.sourceContext)).toString('base64')}` })));
  return { manifest, fullSource, verify, contextFor, imageFor, images };
}

module.exports = { createPdfEvidence, readingRegions, formattingEvidence, visualPageContext };
