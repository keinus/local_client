const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const assert = require('node:assert/strict');
const {pipeline} = require('node:stream/promises');
const yazl = require('yazl');
const {parseDocument} = require('../src/knowledge/documentParser');
const {documentIr} = require('../src/knowledge/documentIr');
const {walkZip} = require('../src/knowledge/zipStreams');
const {validateSections, semanticSplitPlan} = require('../src/knowledge/semanticSplitPlanner');
const {hash} = require('../src/knowledge/contracts');

async function zipFile(file, entries) {
  const zip = new yazl.ZipFile();
  const output = pipeline(zip.outputStream, fs.createWriteStream(file));
  for (const [name, data] of entries) zip.addBuffer(Buffer.isBuffer(data) ? data : Buffer.from(data), name);
  zip.end(); await output;
}
async function main() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'knowledge-parser-smoke-'));
  try {
    const png = await require('sharp')({create: {width: 12, height: 8, channels: 3, background: '#397ac2'}}).png().toBuffer();
    const docx = path.join(root, 'fixture.docx');
    await zipFile(docx, [
      ['[Content_Types].xml', '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>'],
      ['_rels/.rels', '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>'],
      ['word/_rels/document.xml.rels', '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/image1.png"/></Relationships>'],
      ['word/document.xml', '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><w:body><w:p><w:r><w:t>Word 이미지 보존 테스트</w:t></w:r></w:p><w:p><w:r><w:drawing><wp:inline><wp:docPr id="1" name="그림" descr="설계 그림"/><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:blipFill><a:blip r:embed="rId2"/></pic:blipFill></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p><w:p><w:r><w:t>Figure 1 원본 설명</w:t></w:r></w:p><w:tbl><w:tr><w:tc><w:p><w:r><w:t>열 A</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>열 B</w:t></w:r></w:p></w:tc></w:tr><w:tr><w:tc><w:p><w:r><w:t>10</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>20</w:t></w:r></w:p></w:tc></w:tr></w:tbl></w:body></w:document>'],
      ['word/media/image1.png', png]
    ]);
    const result = await parseDocument({file: docx, kind: 'docx', outputDir: path.join(root, 'parsed')});
    assert.match(result.body, /Word 이미지 보존 테스트/);
    assert.match(result.body, /!\[설계 그림\]\(kb-asset:/);
    assert.match(result.body, /\| 열 A \| 열 B \|/);
    assert.equal(result.images[0].blobId, hash(png));
    assert.equal(result.extraction.unresolved.length, 0);
    const ir = documentIr(result.body);
    assert.ok(ir.blocks.some((block) => {
      const text = result.body.slice(block.startUtf16, block.endUtf16);
      return text.includes('kb-asset:') && text.includes('Figure 1');
    }), 'figure/caption atomic');
    const text = ' \r\n# 제목\r\n\r\n설명 😀 e\u0301\r\n\r\n~~~js\r\nconst x = 1;\r\n\r\n~~~\r\n\r\n끝  ';
    assert.equal(documentIr(text).blocks.map((block) => text.slice(block.startUtf16, block.endUtf16)).join(''), text, 'UTF16/CRLF partition');
    const html = path.join(root, 'hostile.html');
    fs.writeFileSync(html, '<script>fetch("https://example.invalid/secret")</script><p onclick="bad()">보존</p><img src="file:///C:/secret.png"><img src="https://example.invalid/image.png"><a href="javascript:bad()">링크</a>');
    const hostile = await parseDocument({file: html, kind: 'html', outputDir: path.join(root, 'hostile')});
    assert.equal(hostile.extraction.unresolved.length, 2);
    assert.ok(!/script|javascript:|fetch\(|file:\/\/\/|https:\/\/example/.test(hostile.body));
    const unsafe = path.join(root, 'unsafe.zip');
    await zipFile(unsafe, [['xx/evil', 'evil']]);
    const bytes = fs.readFileSync(unsafe);
    for (let start = 0; (start = bytes.indexOf('xx/evil', start)) >= 0; start += 7) bytes.write('../evil', start);
    fs.writeFileSync(unsafe, bytes);
    await assert.rejects(walkZip(unsafe, {bytes: 1000, entries: 10}, async (_name, stream) => {for await (const _ of stream) {}}), /invalid relative path|knowledge_unsafe_archive/);
    const oversized = path.join(root, 'oversized.zip');
    await zipFile(oversized, [['payload', Buffer.alloc(10000)]]);
    await assert.rejects(walkZip(oversized, {bytes: 100, entries: 10}, async (_name, stream) => {for await (const _ of stream) {}}), /knowledge_archive_limit/);
    const entities = path.join(root, 'entities.docx');
    await zipFile(entities, [['word/document.xml', '<!DOCTYPE x [<!ENTITY x SYSTEM "file:///secret">]><x>&x;</x>']]);
    await assert.rejects(parseDocument({file: entities, kind: 'docx', outputDir: path.join(root, 'entities')}), /knowledge_xml_entities/);
    const window = {id: 'w0', first: 0, last: ir.blocks.length - 1};
    assert.throws(() => validateSections({schemaVersion: 1, windowId: 'w0', sections: [{title: '제목', summary: '', tags: [], startBlockId: 'invented', endBlockId: ir.blocks.at(-1).id}]}, window, result.body, ir, 40000), /knowledge_plan_coverage/);
    const longBody = Array.from({length: 42}, (_, i) => '문단 ' + i + ' ' + '설명 자료 '.repeat(8) + '\n\n').join('');
    const longIr = documentIr(longBody);
    const cache = new Map();
    const checkpoint = {get: (key, digest) => cache.get(key + digest), put: (key, digest, value) => cache.set(key + digest, value)};
    let contextCalls = 0, shrinkCalls = 0, boundaryCalls = 0, repairs = 0;
    const runtime = {baseUrl: 'http://127.0.0.1:1', model: 'knowledge-test-model', fetchImpl: async (_url, options) => {
      const message = JSON.parse(options.body).messages.at(-1).content;
      const payload = JSON.parse(message.split('\nYour previous')[0]);
      if (payload.context.length) contextCalls++;
      if (payload.windowId.startsWith('boundary-')) boundaryCalls++;
      if (payload.core.length > 6) {
        shrinkCalls++;
        return new Response(JSON.stringify({error: {message: 'maximum context length exceeded'}}), {status: 400, headers: {'content-type': 'application/json'}});
      }
      const bad = repairs++ === 0;
      const content = JSON.stringify({schemaVersion: 1, windowId: payload.windowId, sections: [{
        title: '분할 문서', summary: '', tags: [], startBlockId: bad ? 'invented' : payload.core[0].id, endBlockId: payload.core.at(-1).id
      }]});
      return new Response(JSON.stringify({choices: [{message: {role: 'assistant', content}, finish_reason: 'stop'}]}), {headers: {'content-type': 'application/json'}});
    }};
    const plan = await semanticSplitPlan({body: longBody, ir: longIr, runtime, checkpoint});
    assert.ok(contextCalls && shrinkCalls && boundaryCalls, 'context, context-limit recovery and adjacent boundary repair execute');
    assert.equal(plan.sections.map((section) => longBody.slice(longIr.blocks[section.first].startUtf16, longIr.blocks[section.last].endUtf16)).join(''), longBody);
    const replay = await semanticSplitPlan({body: longBody, ir: longIr, runtime, checkpoint});
    assert.equal(replay.calls, 0, 'completed checkpoints avoid new model calls');
    assert.deepEqual(replay.sections, plan.sections);
    const controller = new AbortController(); controller.abort();
    await assert.rejects(semanticSplitPlan({body: longBody, ir: longIr, runtime, signal: controller.signal}), /knowledge_canceled/);
    console.log(JSON.stringify({ok: true, suite: 'knowledge-document-parser', checks: ['docx-embedded-image','table','caption','unicode-CRLF','HTML-no-fetch','ZIP-traversal','ZIP-budget','XML-entities','invented-block-rejection']}));
  } finally {
    assert.ok(path.resolve(root).startsWith(path.resolve(os.tmpdir()) + path.sep + 'knowledge-parser-smoke-'));
    fs.rmSync(root, {recursive: true, force: true});
  }
}
main().catch((error) => {console.error('SMOKE FAIL:', error.stack || error); process.exitCode = 1;});
