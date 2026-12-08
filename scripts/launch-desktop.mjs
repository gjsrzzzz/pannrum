import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const desktop = path.join(root, 'desktop-dist/Pannrum');
const executable = path.join(desktop, 'Pannrum.exe');
const runtime = path.join(desktop, 'runtime');

async function launch() {
  if (process.platform !== 'win32' || process.arch !== 'x64' || Number(process.versions.node.split('.')[0]) < 24)
    throw Error('Launch Pannrum with x64 Node.js 24 or later on Windows.');

  process.chdir(root);
  const packaged = await Promise.all([executable, path.join(runtime, 'node.exe')].map(file =>
    fs.access(file).then(() => true, error => {
      if (error.code === 'ENOENT') return false;
      throw error;
    })));

  if (packaged.every(Boolean)) {
    await import('./prepare-desktop.mjs');
    const resources = path.join(root, 'src-tauri/resources');
    for (const asset of ['host.cjs', 'host-public', 'plugins/canvas-workshop', 'codemode'])
      await fs.cp(path.join(resources, asset), path.join(runtime, asset), { recursive: true });
  } else {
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
