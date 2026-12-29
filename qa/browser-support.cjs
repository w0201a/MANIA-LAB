const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { once } = require('node:events');
function loadPlaywright() { return require('playwright'); }

const root = path.resolve(__dirname, '..');
async function serve() {
  const server = http.createServer((req, res) => {
    if(req.url==='/favicon.ico'){res.writeHead(204).end();return;}
    let filename;
    try { filename = path.resolve(root, '.' + decodeURIComponent(new URL(req.url, 'http://localhost').pathname)); }
    catch { res.writeHead(400).end(); return; }
    if (!filename.startsWith(root + path.sep) || /[\\/]\.git(?:[\\/]|$)/.test(filename)) { res.writeHead(403).end(); return; }
    const type = { '.html':'text/html; charset=utf-8', '.css':'text/css', '.js':'text/javascript', '.json':'application/json' }[path.extname(filename)] || 'application/octet-stream';
    fs.readFile(filename, (error, data) => {
      if (error) res.writeHead(404).end();
      else res.writeHead(200, { 'content-type':type, 'cache-control':'no-store' }).end(data);
    });
  });
  // Windows can allocate low ephemeral ports which browsers reserve (e.g. 6665).
  // Bind only on localhost, using an available port in the private high range.
  for (let attempt = 0; ; attempt++) {
    try {
      server.listen(49152 + Math.floor(Math.random() * 16384), '127.0.0.1');
      await once(server, 'listening');
      break;
    } catch (error) {
      if (attempt >= 9 || !['EADDRINUSE', 'EACCES'].includes(error.code)) throw error;
    }
  }
  return { server, url:`http://127.0.0.1:${server.address().port}/rhythm4k.html` };
}
async function launch() {
  const { chromium } = loadPlaywright();
  const executablePath = process.env.CHROME_PATH;

  return chromium.launch({ headless:true, ...(executablePath ? { executablePath } : {}), args:['--autoplay-policy=no-user-gesture-required','--disable-background-timer-throttling','--disable-renderer-backgrounding'] });
}
const singlePath = require('../tools/single-target.cjs');
const singlePage = path.relative(root, singlePath).split(path.sep).map(encodeURIComponent).join('/');
module.exports = { root, serve, launch, singlePath, singlePage };
