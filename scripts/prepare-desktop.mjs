import fs from 'node:fs/promises';

if (process.platform !== 'win32' || process.arch !== 'x64' || Number(process.versions.node.split('.')[0]) < 24)
  throw Error('Build Pannrum with x64 Node.js 24 or later on Windows.');
await import('./build-desktop-assets.mjs');
await fs.copyFile(process.execPath, 'src-tauri/resources/node.exe');
await fs.copyFile('vendor/NODE_LICENSE.txt', 'src-tauri/resources/NODE_LICENSE.txt');
