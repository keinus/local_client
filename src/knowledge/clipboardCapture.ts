const { LIMITS, hash, fail } = require('./contracts');

function normalizedClipboardText(value) {
  return String(value || '').replace(/\r\n?/g, '\n').replace(/\0+$/, '');
}
function normalizedClipboardHtml(value) {
  const html = normalizedClipboardText(value);
  return (html.match(/<!--StartFragment-->([\s\S]*?)<!--EndFragment-->/i)?.[1] || html)
    .replace(/^\s*<meta\s+charset=[^>]+>/i, '').trim();
}

async function captureClipboardSupplement(clipboard, captures, owner, input) {
  if (!input || ![input.textHash, input.htmlHash].every((value) => value === '' || /^[a-f0-9]{64}$/.test(value))) fail('knowledge_invalid_clipboard_request');
  if (!input.textHash && !input.htmlHash) return {attachments: []};
  // Snapshot synchronously before any file I/O; never consult the clipboard at
  // the later Import button click, when it may contain a different document.
  const text = normalizedClipboardText(clipboard.readText());
  const html = normalizedClipboardHtml(clipboard.readHTML());
  if (Buffer.byteLength(text) > LIMITS.textBytes || Buffer.byteLength(html) > LIMITS.clipboardBytes) fail('knowledge_clipboard_size_limit');
  if (input.htmlHash ? hash(html) !== input.htmlHash : hash(text) !== input.textHash) return {attachments: [], changed: true};
  const nativeRtf = process.platform === 'win32' && clipboard.readBuffer ? clipboard.readBuffer('Rich Text Format') : null;
  const rtf = nativeRtf?.length ? nativeRtf : Buffer.from(clipboard.readRTF() || '', 'latin1');
  const members = [];
  if (rtf.length) members.push({key: 'clipboard-rtf', kind: 'rtf', name: 'clipboard.rtf', bytes: rtf});
  // A native bitmap of a rich selection can be a screenshot of the entire
  // document. Prefer embedded RTF pictures over that composite bitmap.
  if (input.includeImage === true && rtf.indexOf(Buffer.from('\\pict')) < 0) {
    const image = clipboard.readImage();
    if (!image.isEmpty()) {
      const size = image.getSize();
      if (size.width * size.height > LIMITS.imagePixels) fail('knowledge_image_pixel_limit');
      members.push({key: 'clipboard-native-image', kind: 'image', name: 'clipboard.png', bytes: image.toPNG()});
    }
  }
  const attachments = [];
  try {
    for (const member of members) {
      const {captureId} = await captures.begin(owner, {...member, size: member.bytes.length});
      attachments.push({key: member.key, captureId, kind: member.kind});
      let sequence = 0;
      for (let start = 0; start < member.bytes.length; start += LIMITS.chunkBytes) {
        await captures.append(owner, {captureId, sequence: sequence++, bytes: member.bytes.subarray(start, start + LIMITS.chunkBytes)});
      }
      await captures.finish(owner, {captureId});
    }
    return {attachments};
  } catch (error) {
    for (const attachment of attachments) await captures.remove(owner, attachment.captureId);
    throw error;
  }
}
module.exports = { captureClipboardSupplement, normalizedClipboardText, normalizedClipboardHtml };
