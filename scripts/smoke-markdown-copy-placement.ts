/* eslint-disable no-console */
const fs = require('node:fs');
const path = require('node:path');

function assert(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
}

function functionBody(source, name) {
  const start = source.indexOf(`function ${name}`);
  assert(start >= 0, `${name} missing`);
  const next = source.indexOf('\nfunction ', start + 1);
  return source.slice(start, next >= 0 ? next : source.length);
}

function firstBlock(source, startToken, endToken) {
  const start = source.indexOf(startToken);
  assert(start >= 0, `${startToken} missing`);
  const end = source.indexOf(endToken, start);
  assert(end > start, `${endToken} missing after ${startToken}`);
  return source.slice(start, end);
}

function main() {
  const rootDir = path.join(__dirname, '..', '..');
  const viewer = fs.readFileSync(path.join(rootDir, 'renderer', 'chat-markdown-viewer.tsx'), 'utf8');
  const diagram = fs.readFileSync(path.join(rootDir, 'renderer', 'markdown', 'mermaid-block.tsx'), 'utf8');
  const styles = fs.readFileSync(path.join(rootDir, 'renderer', 'styles.css'), 'utf8');

  const mermaidBlock = functionBody(diagram, 'MermaidBlock');
  const mermaidToolbar = firstBlock(mermaidBlock, '<div className="markdown-code-toolbar">', '<div className="mermaid-stage">');
  assert(!mermaidToolbar.includes('<CopyButton'), 'Mermaid toolbar should not contain the copy button');
  assert(/<div className="markdown-code-footer">\s*<CopyButton text=\{source\} \/>/s.test(mermaidBlock), 'Mermaid copy button should render in the bottom footer');

  const preBlock = functionBody(viewer, 'MarkdownPre');
  const codeToolbar = firstBlock(preBlock, '<div className="markdown-code-toolbar">', '<pre className="markdown-pre">');
  assert(/\{display \? <div className="markdown-code-actions">[\s\S]*<CopyButton text=\{codeText\} \/>/s.test(codeToolbar), 'display code blocks should offer code copying in their toolbar');
  assert(/<pre className="markdown-pre">\{children\}<\/pre>\s*\{!display \? <div className="markdown-code-footer">[\s\S]*<CopyButton text=\{codeText\} \/>/s.test(preBlock), 'plain code blocks should offer copying below the code content');

  const messageBlock = functionBody(viewer, 'MessageCard');
  assert(
    /<div className="message-body markdown-viewer">[\s\S]*<\/div>\s*<div className="message-footer">\s*<CopyButton text=\{copyContent\} label="본문 복사" className="message-action message-copy-footer" \/>/s.test(messageBlock),
    'message body copy button should render below the message body'
  );
  assert(!messageBlock.includes('Copy body'), 'message body copy label should be Korean');
  assert(messageBlock.includes("role === 'user' ? '나' : 'Assistant'"), 'user message role should use the approved Korean label');

  const markdownElement = functionBody(viewer, 'renderMarkdownElement');
  assert(/payload\.showCopyButton && String\(payload\.content \|\| ''\)\.trim\(\)[\s\S]*<div className="message-footer">\s*(?:\{payload\.responseTiming[\s\S]*?null\}\s*)?<CopyButton text=\{payload.content\}/s.test(markdownElement), 'standalone assistant Markdown should offer body copying when requested and nonempty');

  assert(styles.includes('.markdown-code-footer'), 'styles should define the code footer');
  assert(/\.markdown-code-footer\s*\{[\s\S]*justify-content:\s*flex-end/.test(styles), 'code footer should align copy button to the bottom right');
  assert(styles.includes('.message-footer'), 'styles should define the message footer');
  assert(/\.message-footer\s*\{[\s\S]*justify-content:\s*flex-end/.test(styles), 'message footer should align body copy button to the bottom right');

  console.log(JSON.stringify({ ok: true }));
}

try {
  main();
} catch (err) {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
}
