import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { build } from 'esbuild';
import { writeZip } from '../src/portable/zip.ts';

const resources = 'src-tauri/resources';
const plugin = path.join(resources, 'plugins/canvas-workshop');
const hostPublic = path.join(resources, 'host-public');
await Promise.all([fs.mkdir(hostPublic, { recursive: true }), fs.mkdir('dist', { recursive: true }),
  fs.mkdir(path.join(plugin, 'server'), { recursive: true }), fs.mkdir('desktop-dist/plugins', { recursive: true })]);
const bundle = { bundle: true, minify: true, legalComments: 'eof' };
const app = await build({ ...bundle, entryPoints: ['src/workshop/app.jsx'], write: false, platform: 'browser',
  format: 'iife', target: 'es2022', define: { 'process.env.NODE_ENV': '"production"' } });
const template = (await fs.readFile('src/workshop/index.html', 'utf8')).replaceAll('\r\n', '\n');
const style = (await Promise.all([
  fs.readFile('src/workshop/style.css', 'utf8'),
  fs.readFile('vendor/pannrum-rapid/ui/connection-toolbar.css', 'utf8'),
])).join('\n').replaceAll('\r\n', '\n');
const script = app.outputFiles[0].text.replace(/<\/script/gi, '<\\/script');
const unversioned = template.replace('<!-- STYLE -->', () => '<style>' + style + '</style>')
  .replace('<!-- SCRIPT -->', () => '<script>' + script + '</script>');
const revision = createHash('sha256').update(unversioned).digest('hex').slice(0, 16);
const html = unversioned.replaceAll('__CARD_REVISION__', revision);
const define = { __CARD_HTML__: JSON.stringify(html), __CARD_REVISION__: JSON.stringify(revision) };
await Promise.all([
  build({ ...bundle, entryPoints: ['scripts/host/runtime.mjs'], outfile: path.join(resources, 'host.cjs'), platform: 'node', format: 'cjs', target: 'node24' }),
  build({ ...bundle, entryPoints: ['src/mcp/stdio.mjs'], outfile: path.join(plugin, 'server/index.cjs'), platform: 'node', format: 'cjs', target: 'node24', define }),
  build({ ...bundle, entryPoints: ['src/host/host.js'], outfile: path.join(hostPublic, 'host.js'), platform: 'browser', format: 'esm', target: 'es2022' }),
  fs.writeFile('dist/card.html', html),
  fs.writeFile('dist/card.json', JSON.stringify({ revision }) + '\n'),
  ...['index.html', 'host.css'].map(name => fs.copyFile(path.join('src/host', name), path.join(hostPublic, name))),
  fs.copyFile('src-tauri/icons/icon.ico', path.join(hostPublic, 'favicon.ico')),
  fs.cp('plugins/canvas-workshop', plugin, { recursive: true })
]);
const files = {};
async function collect(directory, prefix = '') {
  for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
    const name = prefix + entry.name;
    const source = path.join(directory, entry.name);
    if (entry.isDirectory()) await collect(source, name + '/');
    else files[name] = new Uint8Array(await fs.readFile(source));
  }
}
await collect(plugin);
await fs.writeFile('desktop-dist/plugins/canvas-workshop.mcpb', writeZip(files, true));
console.log('Built Pannrum and Canvas Workshop card ' + revision);
