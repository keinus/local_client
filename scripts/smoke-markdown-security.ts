/* eslint-disable no-console */
const fs = require('node:fs');
const path = require('node:path');

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function main() {
  const rootDir = path.resolve(__dirname, '..', '..');
  const diagram = fs.readFileSync(path.join(rootDir, 'renderer', 'markdown', 'mermaid-block.tsx'), 'utf8');
  const pkg = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8'));
  const mermaidVersion = String(pkg.devDependencies?.mermaid || '');
  const domPurifyVersion = String(pkg.devDependencies?.dompurify || '');

  assert(/^\^?11\.(1[6-9]|[2-9]\d)\./.test(mermaidVersion), `Mermaid must stay on the fixed 11.16+ line, got ${mermaidVersion}`);
  assert(/^\^?3\.(?:[5-9]|[1-9]\d)\./.test(domPurifyVersion) || /^\^?3\.4\.(?:1[1-9]|[2-9]\d)/.test(domPurifyVersion), `DOMPurify must stay on 3.4.11+, got ${domPurifyVersion}`);
  assert(/import\s+DOMPurify\s+from\s+'dompurify'/.test(diagram), 'Markdown renderer should import DOMPurify directly');
  assert(/function\s+sanitizeMermaidSvg/.test(diagram), 'Markdown renderer should define a Mermaid SVG sanitizer');
  assert(/flowchart:\s*\{\s*htmlLabels:\s*false\s*\}/.test(diagram), 'Mermaid should use SVG text labels so foreignObject can remain blocked');
  assert(/ADD_TAGS:\s*\['foreignObject'\]/.test(diagram), 'Mermaid sanitizer should preserve its HTML label container through the current DOMPurify boundary');
  assert(/ALLOWED_TAGS:\s*\['div',\s*'span',\s*'p',\s*'br'\]/.test(diagram), 'Mermaid HTML labels should use a narrow element allowlist');
  assert(/ALLOWED_ATTR:\s*\['class',\s*'xmlns'\]/.test(diagram), 'Mermaid HTML labels should use a narrow attribute allowlist');
  assert(/sanitizedDocument\.importNode\(template\.content,\s*true\)/.test(diagram), 'Only independently sanitized label fragments should be restored into the SVG');
  assert(/FORBID_TAGS:\s*\[[^\]]*'script'[^\]]*'iframe'[^\]]*'object'[^\]]*'embed'[^\]]*\]/s.test(diagram), 'Mermaid sanitizer should block executable embedded-content tags');
  assert(/const\s+nextSvg\s*=\s*sanitizeMermaidSvg\(rendered\.svg\s*\|\|\s*''\)/.test(diagram), 'Mermaid output must be sanitized before caching and rendering');
  assert(!/const\s+nextSvg\s*=\s*rendered\.svg\s*\|\|\s*''/.test(diagram), 'Raw Mermaid SVG must not be assigned to renderer state');

  console.log(JSON.stringify({ ok: true, mermaidVersion, domPurifyVersion }));
}

try {
  main();
} catch (err) {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
}
