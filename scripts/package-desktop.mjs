import fs from 'node:fs/promises';
import path from 'node:path';

const target = process.argv[2] ?? 'x86_64-pc-windows-msvc';
const build = path.join(process.env.CARGO_TARGET_DIR ?? 'src-tauri/target', target, 'release');
const output = process.env.PANNRUM_DESKTOP_OUTPUT ?? 'desktop-dist';
const desktop = path.join(output, 'Pannrum');
await fs.mkdir(desktop, { recursive: true });
await fs.copyFile(path.join(build, 'pannrum-desktop.exe'), path.join(desktop, 'Pannrum.exe'));
await fs.cp('src-tauri/resources', path.join(desktop, 'runtime'), { recursive: true });
const installers = path.join(build, 'bundle/nsis');
for (const file of await fs.readdir(installers).catch(error => { if (error.code !== 'ENOENT') throw error; return []; })) {
  if (/^Pannrum_.+-setup\.exe$/i.test(file))
    await fs.copyFile(path.join(installers, file), path.join(output, file));
}
console.log('Packaged ' + path.join(desktop, 'Pannrum.exe'));
