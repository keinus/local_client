// Inline local dependencies so the finished prototype also opens via file://.
const { readFileSync, writeFileSync } = require('node:fs');
const assets = '../../../renderer/assets/';
const read = (file) => readFileSync(file, 'utf8');
const font = readFileSync(assets + 'fonts/PretendardVariable.woff2').toString('base64');
const licenses = [assets + 'fonts/Pretendard-LICENSE.txt', assets + 'shadcn-LICENSE.md',
  'node_modules/lucide-react/LICENSE', 'node_modules/react/LICENSE', 'node_modules/react-dom/LICENSE',
  'node_modules/radix-ui/LICENSE', 'node_modules/sonner/LICENSE.md'].map(read).join('\n');
const style = read('build/theme.css').replace('__PRETENDARD__', font);
writeFileSync('build/theme.css', style);
const html = read('index.html')
  .replace('<link rel="stylesheet" href="build/theme.css" />', () => '<style>/*\n' + licenses + '\n*/\n' + style + '</style>')
  .replace(/<script src="build\/main.js".*<\/script>/, () => '<script>' +
    read('build/main.js').replace(/<\/script/gi, '<\\/script') + '</script>');
writeFileSync('build/Agentic.html', html);
