// Shared by the standalone build and browser audits. Leave older releases in place.
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const version = require('../package.json').version;
const target = path.resolve(root, process.env.MANIA_SINGLE_OUTPUT || 'rhythm4k-single-v' + version + '.html');
if (!target.startsWith(root + path.sep) || !/\.html$/i.test(target)) throw new Error('Expected an HTML output inside the project');
module.exports = target;
