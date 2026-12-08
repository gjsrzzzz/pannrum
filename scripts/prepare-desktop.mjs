import fs from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

if (process.platform !== 'win32' || process.arch !== 'x64' || Number(process.versions.node.split('.')[0]) < 24)
  throw Error('Build Pannrum with x64 Node.js 24 or later on Windows.');
await import('./build-host.mjs');
const codeMode = process.env.PANNRUM_CODEMODE_SOURCE ?? fileURLToPath(new URL('../codemode/', import.meta.url));
const built = spawnSync(process.execPath, ['scripts/build.mjs', fileURLToPath(new URL('../src-tauri/resources/codemode/', import.meta.url))],
  { cwd: codeMode, stdio: 'inherit' });
if (built.status !== 0) throw Error('Initialize the codemode submodule with git submodule update --init and run npm --prefix codemode ci.', { cause: built.error });
await fs.copyFile(process.execPath, 'src-tauri/resources/node.exe');
await fs.copyFile('vendor/NODE_LICENSE.txt', 'src-tauri/resources/NODE_LICENSE.txt');
