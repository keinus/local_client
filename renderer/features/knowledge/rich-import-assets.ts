async function textHash(text) {
  const value = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(value), (byte) => byte.toString(16).padStart(2, '0')).join('');
}
async function uploadKnowledgeFile(api, file, kind) {
  const {captureId} = await api.knowledgeCaptureBegin({name: file.name || '붙여넣기', size: file.size, kind});
  let sequence = 0;
  for (let offset = 0; offset < file.size; offset += 1024 * 1024) {
    const bytes = new Uint8Array(await file.slice(offset, offset + 1024 * 1024).arrayBuffer());
    await api.knowledgeCaptureAppend({captureId, sequence: sequence++, bytes});
  }
  await api.knowledgeCaptureFinish({captureId});
  return captureId;
}

module.exports = { textHash, uploadKnowledgeFile };
