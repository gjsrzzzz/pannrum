import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

await import('./build-host.mjs');
const codeMode = process.env.PANNRUM_CODEMODE_SOURCE ?? fileURLToPath(new URL('../codemode/', import.meta.url));
const output = fileURLToPath(new URL('../src-tauri/resources/codemode/', import.meta.url));
const result = spawnSync(process.execPath, ['scripts/build.mjs', output], { cwd: codeMode, stdio: 'inherit' });
if (result.status !== 0)
  throw Error('Initialize the codemode submodule with git submodule update --init and run npm --prefix codemode ci using the same Node.js runtime as the launcher.', { cause: result.error });
