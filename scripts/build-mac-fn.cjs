// 使用 Node 隨附的 Node-API 標頭，不需要另外下載 Electron headers。
if (process.platform !== 'darwin') process.exit(0);

const { execFileSync } = require('node:child_process');
const path = require('node:path');

execFileSync('clang', [
  '-arch', 'arm64', '-arch', 'x86_64', '-mmacosx-version-min=12.0',
  '-O2', '-bundle', '-undefined', 'dynamic_lookup',
  '-I', path.resolve(path.dirname(process.execPath), '../include/node'),
  '-framework', 'AppKit', '-framework', 'CoreGraphics', '-framework', 'CoreFoundation',
  'native/macFn.m', '-o', 'src/helpers/macFn.node',
], { cwd: path.resolve(__dirname, '..'), stdio: 'inherit' });
