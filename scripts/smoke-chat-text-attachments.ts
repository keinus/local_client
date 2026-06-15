/* eslint-disable no-console */
const fs = require('node:fs');
const path = require('node:path');
const { sanitizeChatAttachmentMetadata } = require('../src/attachmentStore');
const { __test } = require('../src/providerServer');

function assert(cond, message) {
  if (!cond) throw new Error(message);
}

function readRepoText(...parts) {
  return fs.readFileSync(path.join(__dirname, '..', '..', ...parts), 'utf8');
}

function main() {
  const textMeta = sanitizeChatAttachmentMetadata({
    kind: 'text',
    name: 'sample.css',
    mime: 'text/css',
    size: 21,
    textLength: 19,
    preview: 'body { color: red; }'
  });
  assert(textMeta.kind === 'text', `text attachment kind mismatch: ${textMeta.kind}`);
  assert(textMeta.name === 'sample.css', `text attachment name mismatch: ${textMeta.name}`);
  assert(textMeta.mime === 'text/css', `text attachment mime mismatch: ${textMeta.mime}`);
  assert(textMeta.size === 21, `text attachment size mismatch: ${textMeta.size}`);
  assert(textMeta.textLength === 19, `text attachment length mismatch: ${textMeta.textLength}`);
  assert(textMeta.preview === 'body { color: red; }', `text attachment preview mismatch: ${textMeta.preview}`);
  assert(textMeta.thumbnailDataUrl === '', 'text attachments should not carry image thumbnails');

  const imageMeta = sanitizeChatAttachmentMetadata({
    name: 'sample.png',
    mime: 'image/png',
    size: 99,
    width: 1,
    height: 1,
    thumbnailDataUrl: 'data:image/png;base64,iVBORw0KGgo='
  });
  assert(imageMeta.kind === 'image', `image attachment kind mismatch: ${imageMeta.kind}`);
  assert(imageMeta.mime === 'image/png', `image attachment mime mismatch: ${imageMeta.mime}`);

  const sanitizedList = __test.sanitizeChatAttachmentList([
    {
      kind: 'text',
      name: 'index.html',
      mime: 'text/html',
      size: 33,
      textLength: 30,
      preview: '<main>Hello</main>'
    }
  ]);
  assert(sanitizedList.length === 1, `text metadata should be preserved, got ${sanitizedList.length}`);
  assert(sanitizedList[0].kind === 'text', `provider text metadata kind mismatch: ${sanitizedList[0].kind}`);
  assert(sanitizedList[0].mime === 'text/html', `provider text metadata mime mismatch: ${sanitizedList[0].mime}`);

  const extracted = __test.extractTextContent([
    { type: 'text', text: 'Please review this file.' },
    { type: 'text', text: '<attached_file name="sample.css" mime="text/css">\nbody { color: red; }\n</attached_file>' },
    { type: 'image_url', image_url: { url: 'data:image/png;base64,iVBORw0KGgo=' } }
  ]);
  assert(extracted.includes('Please review this file.'), 'prompt text should be preserved');
  assert(extracted.includes('<attached_file name="sample.css"'), 'text attachment block should be included in extracted text');
  assert(!extracted.includes('data:image/png'), 'image data URLs must stay out of extracted history text');

  const app = readRepoText('renderer', 'app.ts');
  assert(/CHAT_TEXT_MIME_TYPES/.test(app), 'renderer text MIME allowlist missing');
  assert(/CHAT_ATTACHMENT_ACCEPT/.test(app), 'renderer file input accept list missing');
  assert(/function\s+prepareChatTextAttachment/.test(app), 'renderer text attachment preparation missing');
  assert(/function\s+formatTextAttachmentForPrompt/.test(app), 'renderer text attachment prompt formatter missing');
  assert(/function\s+buildPromptWithTextAttachments/.test(app), 'renderer text attachment prompt merger missing');
  assert(/function\s+addChatAttachmentFiles/.test(app), 'chat should use the mixed file attachment helper');
  assert(!/addChatImageFiles/.test(app), 'chat paste must not call removed image-only helper');
  assert(!/chatImageFilesFromClipboard/.test(app), 'chat paste should no longer use image-only clipboard collection');
  assert(/function\s+chatAttachmentFilesFromClipboard/.test(app), 'chat clipboard attachment collector missing');
  assert(/function\s+isChatTextFile/.test(app), 'chat clipboard text-file detection missing');
  assert(/clipboardData\?\.\s*items/.test(app), 'chat paste should inspect clipboard items for Electron file paste');
  assert(/isChatImageFile\(file\) \|\| isChatTextFile\(file\)/.test(app), 'chat paste should accept image and text files from clipboard files');
  assert(/chatAttachmentFilesFromClipboard\(event\.clipboardData\)/.test(app), 'chat paste should collect mixed clipboard attachments');
  assert(/addChatAttachmentFiles\(files\)/.test(app), 'chat paste should use the mixed attachment helper');
  assert(/id="chatFileInput"/.test(app), 'chat file input should accept images and text files');
  assert(/accept="\$\{CHAT_ATTACHMENT_ACCEPT\}"/.test(app), 'chat file input should use the mixed accept list');
  assert(/agenticAttachments:\s*\[\]/.test(app), 'Agentic text attachment state missing');
  assert(/id="agenticAttachmentPreview"/.test(app), 'Agentic attachment preview missing');
  assert(/id="agenticFileInput"/.test(app), 'Agentic file input missing');
  assert(/function\s+addAgenticAttachmentFiles/.test(app), 'Agentic text attachment helper missing');
  assert(/buildPromptWithTextAttachments\(prompt,\s*agenticAttachmentsForSend\)/.test(app), 'Agentic start should merge text attachments into the prompt');

  console.log(JSON.stringify({ ok: true }));
}

try {
  main();
} catch (err) {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
}
