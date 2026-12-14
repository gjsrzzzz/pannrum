import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const desktop = path.join(root, 'desktop-dist/Pannrum');
const executable = path.join(desktop, 'Pannrum.exe');
const runtime = path.join(desktop, 'runtime');

async function launch() {
  if (process.platform !== 'win32' || !['x64', 'arm64'].includes(process.arch) || Number(process.versions.node.split('.')[0]) < 24)
    throw Error('Launch Pannrum with x64 or ARM64 Node.js 24 or later on Windows.');

  process.chdir(root);
  const packaged = await Promise.all([executable, path.join(runtime, 'node.exe')].map(file =>
    fs.access(file).then(() => true, error => {
      if (error.code === 'ENOENT') return false;
      throw error;
    })));

  if (packaged.every(Boolean)) {
    await import('./build-desktop-assets.mjs');
    const resources = path.join(root, 'src-tauri/resources');
    const codeModeRuntime = path.join(runtime, 'codemode');
    await fs.mkdir(codeModeRuntime, { recursive: true });
    for (const asset of ['host.cjs', 'host-public', 'plugins/canvas-workshop',
      'codemode/controller.cjs', 'codemode/mcp-broker.cjs', 'codemode/worker.cjs', 'codemode/launch.exe', 'codemode/workspace.cjs'])
      await fs.cp(path.join(resources, asset), path.join(runtime, asset), { recursive: true });
    for (const name of ['node.exe', 'NODE_LICENSE.txt']) {
      await fs.copyFile(path.join(runtime, name), path.join(codeModeRuntime, name), fs.constants.COPYFILE_EXCL)
        .catch(error => { if (error.code !== 'EEXIST') throw error; });
    }
  } else {
    if (process.arch !== 'x64')
      throw Error('Building Pannrum.exe for the first time requires x64 Node.js on Windows. Build once with x64 Node.js or place an existing portable build in desktop-dist/Pannrum, then rerun this launcher.');
    console.log('Building the portable Windows app on first launch.');
    const env = { ...process.env, PATH: path.dirname(process.execPath) + path.delimiter + process.env.PATH };
    await new Promise((resolve, reject) => {
      const build = spawn(process.env.ComSpec ?? 'cmd.exe',
        ['/d', '/c', 'scripts\\build-desktop-windows.cmd --no-bundle'], { cwd: root, env, stdio: 'inherit', windowsHide: true });
      build.once('error', reject);
      build.once('exit', (code, signal) => code === 0 ? resolve()
        : reject(Error('Pannrum build stopped with ' + (signal ?? 'exit code ' + code) + '.')));
    });
  }

  const child = spawn(executable, [], { cwd: desktop, stdio: 'inherit' });
  const stop = () => child.kill();
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  child.once('error', report);
  child.once('close', (code, signal) => {
    process.removeListener('SIGINT', stop);
    process.removeListener('SIGTERM', stop);
    process.exitCode ??= code ?? (signal ? 1 : 0);
  });
}

function report(error) {
  console.error(error.message);
  process.exitCode = 1;
}

await launch().catch(report);
