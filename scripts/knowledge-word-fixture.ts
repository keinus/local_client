async function createWordClipboardFixture() {
  const sharp = require('sharp');
  const png = await sharp({create: {width: 80, height: 40, channels: 3, background: '#2868b0'}}).png().toBuffer();
  const jpeg = await sharp({create: {width: 80, height: 40, channels: 3, background: '#dc8331'}}).jpeg().toBuffer();
  const picture = (number) => '<p><!--[if gte vml 1]><v:shape id="_x0000_i' + number + '"><v:imagedata src="file:///C:/Temp/mso/image' + number + '.png"/></v:shape><![endif]-->' +
    '<!--[if !vml]><!--><img v:shapes="_x0000_i' + number + '" alt="구성도 ' + number + '" src="file:///C:/Temp/mso/image' + number + '.png"><!--<![endif]--></p>';
  const html = '<html><body><!--StartFragment--><p class="MsoHeading1">Word 운영 문서</p><p>첫 번째 원문 설명입니다. 🧪</p>' + picture(1) +
    '<p>Figure 1 파란 구성도</p><p class="MsoHeading2">복구 절차</p><p>두 번째 원문 설명입니다.</p>' + picture(2) + '<p>Figure 2 주황 구성도</p><!--EndFragment--></body></html>';
  const rtf = '{\\rtf1\\ansi{\\fonttbl{\\f0 Arial;}} Word document\\par ' +
    '{\\*\\shppict{\\pict\\pngblip\\picw80\\pich40{\\*\\blipuid 0123456789abcdef0123456789abcdef}\n' + png.toString('hex') + '}}' +
    '{\\nonshppict{\\pict\\wmetafile8 01020304}}\\par ' +
    '{\\pict\\jpegblip\\picw80\\pich40\n' + jpeg.toString('hex') + '}}';
  return {html, text: 'Word 운영 문서\r\n첫 번째 원문 설명입니다. 🧪\r\n복구 절차\r\n두 번째 원문 설명입니다.', rtf, png, jpeg};
}
module.exports = { createWordClipboardFixture };
