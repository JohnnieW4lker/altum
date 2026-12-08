#!/usr/bin/env node
// Entry shim in ES5 CommonJS so that old Node versions reach the version check instead of a SyntaxError.
'use strict';
var version = process.versions.node;
var major = Number(version.split('.')[0]);
if (!(major >= 22)) {
  process.stderr.write('Altum needs Node.js 22 or newer (found v' + version + '). Run: nvm use\n');
  process.exit(1);
}
var cli = require('url').pathToFileURL(require('path').join(__dirname, '../dist/cli.js')).href;
// new Function keeps `import()` out of this file's syntax, which Node < 12 cannot parse.
new Function('p', 'return import(p)')(cli).catch(function (err) {
  process.stderr.write(String(err && err.stack ? err.stack : err) + '\n');
  process.exit(1);
});
