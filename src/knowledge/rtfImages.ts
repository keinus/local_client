const { LIMITS, fail } = require('./contracts');

// Read picture destinations only. RTF text, fields, objects and external links
// are never executed or used as paths. Nested metadata is not picture data.
function extractRtfImages(bytes) {
  if (!Buffer.isBuffer(bytes) || bytes.length > LIMITS.clipboardBytes) fail('knowledge_clipboard_size_limit');
  const rtf = bytes.toString('latin1').replace(/\0+$/, '');
  if (!/^\{\\rtf\d/.test(rtf)) fail('knowledge_invalid_rtf');
  const stack: any[] = [], pictures = [];
  let i = 0, groups = 0, total = 0;
  function append(picture, data) {
    picture.size += data.length; total += data.length;
    if (picture.size > LIMITS.imageBytes || total > LIMITS.clipboardBytes) fail('knowledge_image_size_limit');
    picture.chunks.push(data);
  }
  while (i < rtf.length) {
    const char = rtf[i++];
    if (char === '{') {
      if (++groups > 250000 || stack.length >= 128) fail('knowledge_rtf_complexity');
      const parent = stack.at(-1);
      stack.push({skip: parent?.skip || false, wrapper: parent?.wrapper || '', picture: null});
    } else if (char === '}') {
      const group = stack.pop();
      if (!group) fail('knowledge_invalid_rtf');
      if (group.picture) {
        const picture = group.picture;
        if (picture.hex) fail('knowledge_invalid_rtf_image');
        if (picture.size) {
          const value = {bytes: Buffer.concat(picture.chunks), type: picture.type, wrapper: group.wrapper};
          const previous = pictures.at(-1);
          // Word emits a compatibility picture after a shppict. It represents
          // the same occurrence; prefer its raster alternative when necessary.
          if (group.wrapper === 'nonshppict' && previous?.wrapper === 'shppict') {
            if (!['pngblip', 'jpegblip'].includes(previous.type) && ['pngblip', 'jpegblip'].includes(value.type)) pictures[pictures.length - 1] = value;
            else previous.wrapper = 'paired';
          } else {
            if (pictures.length >= LIMITS.images) fail('knowledge_image_count_limit');
            pictures.push(value);
          }
        }
      }
    } else if (char === '\\') {
      if (i >= rtf.length) fail('knowledge_invalid_rtf');
      const group = stack.at(-1);
      const symbol = rtf[i];
      if (!/[a-z]/i.test(symbol)) {
        i++;
        if (symbol === "'") {
          if (!/^[a-f0-9]{2}$/i.test(rtf.slice(i, i + 2))) fail('knowledge_invalid_rtf');
          if (group?.picture) append(group.picture, Buffer.from(rtf.slice(i, i + 2), 'hex'));
          i += 2;
        }
        continue;
      }
      const start = i;
      while (i < rtf.length && /[a-z]/i.test(rtf[i])) i++;
      const word = rtf.slice(start, i).toLowerCase();
      const numberStart = i;
      if (rtf[i] === '-') i++;
      while (i < rtf.length && /[0-9]/.test(rtf[i])) i++;
      const parameter = rtf.slice(numberStart, i);
      if (rtf[i] === ' ') i++;
      if (word === 'bin') {
        const size = Number(parameter);
        if (!parameter || !Number.isSafeInteger(size) || size < 0 || i + size > rtf.length) fail('knowledge_invalid_rtf');
        if (group?.picture) append(group.picture, bytes.subarray(i, i + size));
        i += size;
      } else if (group) {
        if (/^(fonttbl|colortbl|stylesheet|info|object|objdata|header\w*|footer\w*)$/.test(word)) group.skip = true;
        if (word === 'shppict' || word === 'nonshppict') group.wrapper = word;
        if (word === 'pict' && !group.skip) group.picture = {chunks: [], size: 0, hex: '', type: ''};
        if (group.picture && /^(pngblip|jpegblip|emfblip|wmetafile|dibitmap|wbitmap|macpict)$/.test(word)) group.picture.type = word;
      }
    } else {
      const start = i - 1;
      while (i < rtf.length && !/[{}\\]/.test(rtf[i])) i++;
      const picture = stack.at(-1)?.picture;
      if (picture) {
        const hex = picture.hex + rtf.slice(start, i).replace(/\s/g, '');
        if (/[^a-f0-9]/i.test(hex)) fail('knowledge_invalid_rtf_image');
        const end = hex.length - hex.length % 2;
        if (end) append(picture, Buffer.from(hex.slice(0, end), 'hex'));
        picture.hex = hex.slice(end);
      }
    }
  }
  if (stack.length) fail('knowledge_invalid_rtf');
  return pictures;
}

module.exports = { extractRtfImages };
