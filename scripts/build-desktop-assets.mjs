import { spawnSync } from 'node:child_process';
import { access, copyFile } from 'node:fs/promises';
import path from 'node:path';
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';

await import('./build-host.mjs');
const sharedBroker = fileURLToPath(new URL('../../pannrum-codemode/', import.meta.url));
const codeMode = process.env.PANNRUM_CODEMODE_SOURCE ?? await access(path.join(sharedBroker, 'scripts/build.mjs'))
  .then(() => sharedBroker, () => fileURLToPath(new URL('../codemode/', import.meta.url)));
const output = fileURLToPath(new URL('../src-tauri/resources/codemode/', import.meta.url));
const sharedProvider = fileURLToPath(new URL('../../pannrum-local-codemode/', import.meta.url));
const localProvider = process.env.PANNRUM_LOCAL_CODEMODE_SOURCE ?? await access(path.join(sharedProvider, 'src/desktop.mjs'))
  .then(() => sharedProvider, () => fileURLToPath(new URL('../local-codemode/', import.meta.url)));
const result = spawnSync(process.execPath, ['scripts/build.mjs', output], { cwd: codeMode, stdio: 'inherit' });
if (result.status !== 0)
  throw Error('Initialize the codemode submodule with git submodule update --init and run npm --prefix codemode ci using the same Node.js runtime as the launcher.', { cause: result.error });
await Promise.all([
  build({ entryPoints: [path.resolve(localProvider, 'src/desktop.mjs')], outfile: path.join(output, 'workspace.cjs'),
    bundle: true, platform: 'node', format: 'cjs', target: 'node24' }),
  copyFile(path.resolve(localProvider, 'src/workspace-ui.mjs'), fileURLToPath(new URL('../src-tauri/resources/host-public/workspace-ui.js', import.meta.url))),
]);
