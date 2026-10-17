const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const assert = require('node:assert/strict');
const {createPdfFixture} = require('./knowledge-pdf-fixture');
const {parseDocument} = require('../src/knowledge/documentParser');
const {documentIr} = require('../src/knowledge/documentIr');

async function main() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(),'knowledge-pdf-smoke-'));
  try {
    const file = path.join(root,'fixture.pdf');
    fs.writeFileSync(file,createPdfFixture());
    const result = await parseDocument({file,kind:'pdf',outputDir:path.join(root,'parsed')});
    assert.match(result.body,/PDF import fixture/);
    assert.match(result.body,/End of searchable page/);
    assert.equal(result.extraction.pageCount,2);
    const figures = result.extraction.figures;
    assert.equal(figures.filter((figure) => figure.page === 1 && figure.kind === 'raster_figure').length,2,'distinct raster figures');
    assert.equal(figures.filter((figure) => figure.kind === 'vector_figure').length,1,'vector strokes grouped');
    assert.equal(figures.filter((figure) => figure.kind === 'scanned_page').length,1,'image-only page retained');
    assert.match(result.extraction.warnings.join('\n'),/OCR/);
    assert.equal(result.images.length,4);
    const sharp = require('sharp');
    for (const image of result.images) {
      const meta = await sharp(image.file).metadata();
      assert.equal(meta.format,'png');
      assert.ok(meta.width >= 200 && meta.height >= 100);
      assert.equal(image.provenance.representation,'rendered_crop');
    }
    const red = result.images.find((image) => image.provenance.page === 1 && image.provenance.figure === 1);
    const sample = await sharp(red.file).resize(1,1).removeAlpha().raw().toBuffer();
    assert.ok(sample[0] > sample[2]*2,'crop contains red image, not a blank or wrong region');
    const ir = documentIr(result.body);
    assert.equal(ir.blocks.map((block) => result.body.slice(block.startUtf16,block.endUtf16)).join(''),result.body);
    assert.ok(ir.blocks.some((block) => /kb-asset:/.test(block.text || result.body.slice(block.startUtf16,block.endUtf16))));
    fs.writeFileSync(file,createPdfFixture({textOnly:true,pages:1000}));
    const textOnly = await parseDocument({file,kind:'pdf',outputDir:path.join(root,'text-only')});
    assert.equal(textOnly.extraction.pageCount,1000);
    assert.equal(textOnly.images.length,0,'text-only pages consume no figure render budget');
    assert.equal((textOnly.body.match(/PDF text-only fixture/g) || []).length,1000);
    assert.equal(textOnly.extraction.pages.length,1000);
    assert.equal(textOnly.extraction.pages.at(-1).page,1000);
    assert.match(textOnly.body,/## PDF 페이지 1000\n/,'long PDF reaches its last page without truncation');
    assert(textOnly.extraction.furniture.some((f) => f.kind==='header' && f.repeated),'repeated page furniture remains classified, not discarded');
    fs.writeFileSync(file,createPdfFixture({textOnly:true,columns:true,annotations:true,pageLabels:true,pages:2}));
    const structured=await parseDocument({file,kind:'pdf',outputDir:path.join(root,'structured')});
    assert.match(structured.body,/주석 — Reviewer\n> Important qualification/);
    assert.equal(structured.extraction.pages[0].printedPageLabel,'i');
    assert.equal(structured.extraction.pages[1].printedPageLabel,'ii');
    const columns=structured.extraction.layout.filter((row) => row.page===1 && row.bbox);
    assert(columns.some((row) => row.bbox[0]<0.2) && columns.some((row) => row.bbox[0]>0.5),'column coordinates survive for the structure reader');
    fs.writeFileSync(file,createPdfFixture({imageWidth:40000001}));
    await assert.rejects(parseDocument({file,kind:'pdf',outputDir:path.join(root,'huge-image')}),/knowledge_pdf_parse_failed/,'oversized PDF images must fail instead of silently disappearing');
    fs.writeFileSync(file,createPdfFixture({badImage:true}));
    await assert.rejects(parseDocument({file,kind:'pdf',outputDir:path.join(root,'bad-image')}),/knowledge_pdf_parse_failed/,'decode failures must not silently drop figures');
    fs.writeFileSync(file,'not a PDF');
    await assert.rejects(parseDocument({file,kind:'pdf',outputDir:path.join(root,'invalid')}),/knowledge_invalid_pdf/);
    fs.writeFileSync(file,'%PDF-1.7\ninvalid');
    await assert.rejects(parseDocument({file,kind:'pdf',outputDir:path.join(root,'broken')}),/knowledge_pdf_parse_failed/);
    const output = path.resolve(__dirname,'../../output/knowledge-pdf-import');
    fs.mkdirSync(output,{recursive:true});
    fs.writeFileSync(path.join(output,'fixture.pdf'),createPdfFixture());
    for (const image of result.images) fs.copyFileSync(image.file,path.join(output,'page-' + image.provenance.page + '-figure-' + image.provenance.figure + '.png'));
    fs.writeFileSync(path.join(output,'extraction.json'),JSON.stringify(result.extraction,null,2));
    console.log(JSON.stringify({ok:true,suite:'knowledge-pdf-import',pages:2,figures:figures.length,checks:['text','separate-raster-crops','vector-chart','scan-preserved','pixel-content','IR-coverage','1000-text-pages-no-truncation','oversized-image-fails','decode-failure-fails','invalid-PDF']}));
  } finally {
    assert.ok(path.resolve(root).startsWith(path.resolve(os.tmpdir()) + path.sep + 'knowledge-pdf-smoke-'));
    fs.rmSync(root,{recursive:true,force:true});
  }
}
main().catch((error) => {console.error('SMOKE FAIL:',error.stack || error); process.exitCode = 1;});
