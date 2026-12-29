// Build the portable HTML directly from the maintained source entry, without dependencies.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const root = path.resolve(__dirname, '..');
const output = require('./single-target.cjs');
if (!output.startsWith(root + path.sep)) throw new Error('Single-file output must stay inside project: ' + output);
const digest = text => crypto.createHash('sha256').update(text).digest('hex');
const jsonForHtml = value => JSON.stringify(value).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
const assets = [];
function readAsset(reference, kind) {
  const relative = reference.split('?')[0];
  const resolved = path.resolve(root, relative);
  if (!resolved.startsWith(root + path.sep)) throw new Error('Asset is outside project: ' + reference);
  const source = fs.readFileSync(resolved, 'utf8');
  assets.push({ path: relative, kind, sha256: digest(source) });
  return source;
}
let html = fs.readFileSync(path.join(root, 'rhythm4k.html'), 'utf8');
html = html.replace(/<link\b[^>]*rel="stylesheet"[^>]*href="([^"]+)"[^>]*>/g, (_, reference) => {
  const css = readAsset(reference, 'style');
  if (/@import\b|url\s*\(/i.test(css)) throw new Error('CSS has an unresolved resource: ' + reference);
  return '<style data-bundled-source="' + reference.split('?')[0] + '">\n' + css.replace(/<\/style/gi, '<\\/style') + '\n</style>';
});
html = html.replace(/<script\b[^>]*src="([^"]+)"[^>]*>\s*<\/script>/g, (_, reference) => {
  const source = readAsset(reference, 'script');
  return '<script data-bundled-source="' + reference.split('?')[0] + '">\n' + source.replace(/<\/script/gi, '<\\/script') + '\n</script>';
});
if (/<script\b[^>]*\bsrc\s*=|<link\b[^>]*rel="stylesheet"/i.test(html)) throw new Error('Unbundled script or stylesheet remains');
const docs = {};
for (const name of ['README.md', 'CODE_GUIDE.md', 'LICENSE', 'NOTICE.md', 'THIRD_PARTY_NOTICES.md', 'CHANGELOG.md', 'docs/hud-layout.md', 'docs/mod-source-audit.md', 'docs/lazer-source-audit.md']) docs[name] = readAsset(name, 'document');
html = html.replace(/href="(README\.md|CODE_GUIDE\.md)" target="_blank" rel="noreferrer"/g, (_, name) => 'href="#single-file-help" data-bundled-doc="' + name + '"');
const version = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version;
const manifest = { format: 'mania-lab-single-file', formatVersion: 1, version, assets };
const additions = `
<style>
#singleFileHelp{box-sizing:border-box;width:min(900px,94vw);max-height:88vh;padding:20px;border:1px solid #38505a;border-radius:12px;background:#111b22;color:#e7f0f4;box-shadow:0 20px 80px #0009}
#singleFileHelp::backdrop{background:#0009}
#singleFileHelp .single-file-help-toolbar{display:flex;align-items:center;gap:12px;flex-wrap:wrap;margin-bottom:16px}
#singleFileHelp select{flex:1;min-width:160px;background:#0c141b;color:inherit;padding:8px;border:1px solid #38505a;border-radius:6px}
#singleFileHelp pre{max-height:60vh;overflow:auto;white-space:pre-wrap;overflow-wrap:anywhere;font:13px/1.7 ui-monospace,Consolas,monospace;margin:0}
#singleFileHelp button{padding:8px 16px;border:1px solid #38505a;border-radius:6px;background:#1b2a33;color:inherit;cursor:pointer}
</style>
<dialog id="singleFileHelp" aria-labelledby="singleFileHelpTitle">
  <div class="single-file-help-toolbar"><strong id="singleFileHelpTitle">单文件版 · 说明与许可</strong><select id="singleFileDoc" aria-label="选择内置文档"></select><button id="singleFileHelpClose" type="button" autofocus>关闭</button></div>
  <pre id="singleFileDocContent" tabindex="0"></pre>
</dialog>
<script id="singleFileManifest" type="application/json">${jsonForHtml(manifest)}</script>
<script>
(() => {
  'use strict';
  const docs = ${jsonForHtml(docs)};
  const dialog = document.getElementById('singleFileHelp');
  const selector = document.getElementById('singleFileDoc');
  const content = document.getElementById('singleFileDocContent');
  for (const name of Object.keys(docs)) { const option = document.createElement('option'); option.value = option.textContent = name; selector.append(option); }
  function showDocument(name) { selector.value = name; content.textContent = docs[name]; content.scrollTop = 0; }
  selector.addEventListener('change', () => showDocument(selector.value));
  document.querySelectorAll('[data-bundled-doc]').forEach(link => link.addEventListener('click', event => { event.preventDefault(); showDocument(link.dataset.bundledDoc); dialog.showModal(); }));
  document.getElementById('singleFileHelpClose').addEventListener('click', () => dialog.close());
  // Document shortcuts must not trigger gameplay or the component editor behind this dialog.
  document.addEventListener('keydown', event => { if (!dialog.open) return; event.stopImmediatePropagation(); if (event.key === 'Escape') { event.preventDefault(); dialog.close(); } }, true);
  document.addEventListener('keyup', event => { if (dialog.open) event.stopImmediatePropagation(); }, true);
  const brand = document.querySelector('.brand');
  if (brand) brand.href = location.href.split('#')[0].split('?')[0];
})();
</script>
`;
html = html.replace('</head>', '  <meta name="mania-distribution" content="single-file" />\n</head>');
html = html.replace('</body>', additions + '\n</body>');
html = html.replace('<!-- MANIA PLAYER 页面入口：声明界面骨架与脚本加载顺序；游戏逻辑由 js/ 模块负责。 -->', '<!-- MANIA LAB standalone ' + version + '. Generated by tools/build-single-file.cjs. Application scripts, styles and notices are embedded. User beatmaps/skins are imported separately. -->');
if (!fs.existsSync(output) || fs.readFileSync(output, 'utf8') !== html) {
  fs.writeFileSync(output, html, {encoding:'utf8', flag:'wx'});
}
console.log(JSON.stringify({ output, version, bytes: Buffer.byteLength(html), scripts: assets.filter(a => a.kind === 'script').length, styles: assets.filter(a => a.kind === 'style').length, documents: Object.keys(docs).length, sha256: digest(html) }, null, 2));
