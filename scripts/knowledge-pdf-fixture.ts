const {deflateSync} = require('node:zlib');

// Deterministic software fixture: two separate raster images, one vector chart,
// searchable text, and an image-only page. No embedded scripts or remote files.
function createPdfFixture(options: any = {}) {
  const objects = [];
  const add = (body) => {objects.push(Buffer.isBuffer(body) ? body : Buffer.from(body)); return objects.length;};
  const stream = (dict, data) => Buffer.concat([Buffer.from('<< ' + dict + ' /Length ' + data.length + ' >>\nstream\n'), data, Buffer.from('\nendstream')]);
  add('<< /Type /Catalog /Pages 2 0 R '+(options.pageLabels ? '/PageLabels << /Nums [0 << /S /r >>] >> ' : '')+'>>');
  add('');
  const font = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  const red = add(stream('/Type /XObject /Subtype /Image /Width ' + (options.imageWidth || 2) + ' /Height 2 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /' + (options.badImage ? 'DCTDecode' : 'FlateDecode'), deflateSync(Buffer.from([220,40,40,240,100,40,240,150,70,180,40,50]))));
  const blue = add(stream('/Type /XObject /Subtype /Image /Width 2 /Height 2 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /FlateDecode', deflateSync(Buffer.from([30,70,210,60,140,230,20,160,190,30,40,140]))));
  const commands = options.columns ? 'BT /F1 12 Tf 40 700 Td (Left column condition) Tj ET\nBT /F1 12 Tf 340 700 Td (Right column exception) Tj ET\n' : options.textOnly ? 'BT /F1 18 Tf 40 760 Td (PDF text-only fixture) Tj ET\n' : 'BT /F1 18 Tf 40 760 Td (PDF import fixture) Tj ET\n' +
    'BT /F1 12 Tf 40 720 Td (Separate figures and searchable text.) Tj ET\n' +
    'q 150 0 0 100 40 560 cm /Red Do Q\nq 150 0 0 100 340 560 cm /Blue Do Q\n' +
    'BT /F1 12 Tf 40 535 Td (Figure 1: red image) Tj ET\nBT /F1 12 Tf 340 535 Td (Figure 2: blue image) Tj ET\n' +
    'q 0.2 0.6 0.3 rg 40 340 200 120 re f 0 0 0 RG 2 w 40 340 m 240 460 l S Q\n' +
    'BT /F1 12 Tf 70 390 Td (Vector chart) Tj ET\n' +
    'BT /F1 12 Tf 40 280 Td (End of searchable page.) Tj ET\n';
  const content = add(stream('', Buffer.from(commands)));
  const scan = add(stream('', Buffer.from('q 500 0 0 700 40 60 cm /Blue Do Q\n')));
  const textContent = add(stream('', Buffer.from('BT /F1 18 Tf 40 760 Td (PDF text-only fixture) Tj ET\n')));
  const pages = [];
  const count = options.pages || 2;
  const leadingTextPages = options.leadingTextPages || 0;
  const annotation=options.annotations ? add('<< /Type /Annot /Subtype /Text /Rect [40 30 60 50] /Contents (Important qualification) /T (Reviewer) >>') : null;
  for (let i = 0; i < count; i++) {
    const pageContent = i < leadingTextPages ? textContent : (i === leadingTextPages || options.textOnly ? content : scan);
    pages.push(add('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] /Resources << /Font << /F1 ' + font + ' 0 R >> /XObject << /Red ' + red + ' 0 R /Blue ' + blue + ' 0 R >> >> /Contents ' + pageContent + ' 0 R '+(annotation ? '/Annots ['+annotation+' 0 R] ' : '')+'>>'));
  }
  objects[1] = Buffer.from('<< /Type /Pages /Count ' + count + ' /Kids [' + pages.map((id) => id + ' 0 R').join(' ') + '] >>');
  const chunks = [Buffer.from('%PDF-1.7\n%\xff\xff\xff\xff\n','binary')], offsets = [0];
  let offset = chunks[0].length;
  objects.forEach((object, i) => {
    offsets.push(offset);
    const chunk = Buffer.concat([Buffer.from((i+1) + ' 0 obj\n'),object,Buffer.from('\nendobj\n')]);
    chunks.push(chunk); offset += chunk.length;
  });
  chunks.push(Buffer.from('xref\n0 ' + (objects.length+1) + '\n0000000000 65535 f \n' + offsets.slice(1).map((n) => String(n).padStart(10,'0') + ' 00000 n \n').join('') +
    'trailer\n<< /Size ' + (objects.length+1) + ' /Root 1 0 R >>\nstartxref\n' + offset + '\n%%EOF\n'));
  return Buffer.concat(chunks);
}
module.exports = {createPdfFixture};
