import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { SafeZip } from '../../src/portable/zip.ts';

export function validateManifest(value) {
  if (!value || !['0.1', '0.2', '0.3', '0.4'].includes(value.manifest_version) || !/^[a-z][a-z0-9-]{1,60}$/.test(value.name) || !/^\d+\.\d+\.\d+(?:[-+][\w.-]+)?$/.test(value.version) || !value.author?.name || !value.description) throw Error('The plugin needs a valid MCPB manifest, name, version, description and author.');
  if (value.server?.type !== 'node' || typeof value.server.entry_point !== 'string' || !/\.(?:cjs|mjs|js)$/.test(value.server.entry_point)) throw Error('This host supports your bundled Node MCP servers.');
  const entry = value.server.entry_point;
  if (entry.startsWith('/') || /[\\:\x00]/.test(entry) || entry.split('/').some(p => !p || p === '.' || p === '..')) throw Error('The server entry must be a relative path inside the plugin.');
  const config = value.server.mcp_config;
  if (config?.command && config.command !== 'node') throw Error('Use the host-provided Node runtime.');
  if (config?.env && Object.keys(config.env).some(k => /^(PATH|NODE_OPTIONS|OPENAI_API_KEY|AZURE_OPENAI_API_KEY)$/i.test(k))) throw Error('Plugins cannot override runtime settings or receive host model credentials.');
  return value;
}

async function skillsIn(root) {
  const result = [], base = path.join(root, 'skills');
  for (const entry of await fs.readdir(base, { withFileTypes: true }).catch(e => { if (e.code === 'ENOENT') return []; throw e; })) {
    if (!entry.isDirectory() || !/^[a-z0-9-]+$/.test(entry.name)) continue;
    const file = path.join(base, entry.name, 'SKILL.md'), content = await fs.readFile(file, 'utf8').catch(error => { if (error.code === 'ENOENT') return undefined; throw error; });
    if (content === undefined) continue;
    if (content.length > 32000 || !content.startsWith('---')) throw Error('Skills need bounded SKILL.md files with front matter.');
    const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/.exec(content);
    if (!match) throw Error('Invalid skill front matter.');
    const name = /^name:\s*["']?([^\r\n"']+)/m.exec(match[1])?.[1]?.trim();
    const description = /^description:\s*["']?([^\r\n"']+)/m.exec(match[1])?.[1]?.trim();
    if (!name || !/^[a-z0-9-]+$/.test(name) || !description || result.some(s => s.name === name)) throw Error('Skills require unique simple names and descriptions.');
    result.push({ name, description, content, directory: path.dirname(file) });
  }
  return result;
}

function readBundle(bytes) {
  const zip = new SafeZip(new Uint8Array(bytes));
  const raw = zip.read('manifest.json', 32000);
  if (!raw) throw Error('The .mcpb archive needs manifest.json at its root.');
  return { zip, manifest: validateManifest(JSON.parse(new TextDecoder().decode(raw))) };
}

export class PluginManager {
  constructor({ data, bundled, store, codeMode }) { this.data = path.resolve(data); this.bundled = path.resolve(bundled); this.store = store; this.codeMode = codeMode; this.plugins = new Map(); }
  codeModeDefinition(manifest) {
    if (!Object.hasOwn(manifest._meta ?? {}, 'io.pannrum')) return null;
    if (!this.codeMode?.runnerAvailable(this.codeMode.directory)) throw Error('This plugin requires the bundled Windows Code Mode sandbox.');
    return this.codeMode.definitionFor(manifest);
  }
  codeModeError(manifest) {
    try { this.codeModeDefinition(manifest); }
    catch (error) { return error.message; }
  }
  codeModeStatus(manifest) {
    const definitions = manifest._meta?.['io.pannrum']?.definitions;
    const codeModeRequired = Array.isArray(definitions) && definitions.some(item => item?.codeMode?.required === true);
    return { codeModeRequired, codeModeError: this.codeModeError(manifest) };
  }
  inspect(bytes) {
    const { manifest } = readBundle(bytes);
    return { name: manifest.display_name ?? manifest.name, ...this.codeModeStatus(manifest) };
  }
  async discover() {
    const disabled = await this.store.get('host/disabledPlugins') ?? [];
    for (const root of [this.bundled, path.join(this.data, 'host', 'plugins')]) {
      for (const name of await fs.readdir(root).catch(e => { if (e.code === 'ENOENT') return []; throw e; })) {
        if (!/^[a-z][a-z0-9-]{1,60}$/.test(name)) continue;
        const folder = path.join(root, name), manifest = validateManifest(JSON.parse(await fs.readFile(path.join(folder, 'manifest.json'), 'utf8')));
        if (manifest.name !== name) throw Error('Plugin folder and manifest name differ.');
        const old = this.plugins.get(name); if (old?.client) await old.client.close();
        this.plugins.set(name, { folder, manifest, skills: await skillsIn(folder), enabled: !disabled.includes(name), status: 'stopped', bundled: root === this.bundled });
      }
    }
  }
  list() { return [...this.plugins.values()].map(p => {
    const { codeModeRequired, codeModeError } = this.codeModeStatus(p.manifest);
    return { id: p.manifest.name, name: p.manifest.display_name ?? p.manifest.name, description: p.manifest.description, version: p.manifest.version, author: p.manifest.author.name,
      enabled: p.enabled && !codeModeError, status: codeModeError ? 'error' : p.status, error: codeModeError ?? p.error, bundled: p.bundled,
      codeModeRequired, codeModeError,
      skills: p.skills.map(({ name, description }) => ({ name, description })) };
  }); }
  async connect(id) {
    const plugin = this.plugins.get(id); if (!plugin?.enabled) throw Error('Enable the plugin before opening or using it.');
    const definition = this.codeModeDefinition(plugin.manifest);
    if (plugin.client) return plugin;
    if (plugin.connecting) return plugin.connecting;
    plugin.connecting = (async () => {
      const env = {};
      for (const key of ['SystemRoot', 'WINDIR', 'PATH', 'TEMP', 'TMP', 'LOCALAPPDATA', 'USERPROFILE', 'APPDATA', 'GIT_EXEC_PATH', 'GIT_SSL_CAINFO', 'GIT_CEILING_DIRECTORIES']) if (process.env[key]) env[key] = process.env[key];
      env.LOCAL_PLUGIN_DATA = path.join(this.data, 'host', 'plugin-data', id); env.LOCAL_HOST_DATA = this.data;
      const config = plugin.manifest.server.mcp_config ?? {};
      const substitute = value => {
        if (typeof value !== 'string') throw Error('Plugin configuration values must be strings.');
        const expanded = value.replaceAll('${__dirname}', plugin.folder);
        if (/\$\{/.test(expanded)) throw Error('This host currently supports only ${__dirname} substitutions.');
        return expanded;
      };
      for (const [key, value] of Object.entries(config.env ?? {})) env[key] = substitute(value);
      const args = config.args?.map(substitute) ?? [path.join(plugin.folder, plugin.manifest.server.entry_point)];
      if (path.resolve(args[0]) !== path.resolve(plugin.folder, plugin.manifest.server.entry_point)) throw Error('The first server argument must be the declared entry point.');
      const client = new Client({ name: 'Local Chat Host', version: '0.1.0' }, { capabilities: { extensions: { 'io.modelcontextprotocol/ui': { mimeTypes: ['text/html;profile=mcp-app'] } } } });
      const transport = new StdioClientTransport({ command: process.execPath, args, cwd: plugin.folder, env, stderr: 'pipe' });
      transport.stderr?.on('data', () => {});
      try {
        await client.connect(transport, { timeout: 60000 });
        plugin.tools = (await client.listTools()).tools;
        if (definition) plugin.codeMode = this.codeMode.resolveBindings(definition, plugin.tools);
        plugin.client = client; plugin.status = 'running'; plugin.error = undefined;
        client.onclose = () => { plugin.client = undefined; plugin.status = 'stopped'; };
        return plugin;
      } catch (error) { await client.close().catch(() => {}); plugin.status = 'error'; plugin.error = 'The local plugin could not start. Check its bundled runtime and project settings.'; throw error; }
    })();
    try { return await plugin.connecting; } finally { plugin.connecting = undefined; }
  }
  async call(id, name, args = {}) {
    const plugin = await this.connect(id);
    if (!plugin.tools.some(t => t.name === name)) throw Error('Unknown plugin tool.');
    return plugin.client.callTool({ name, arguments: args }, undefined, { timeout: 60000 });
  }
  async resource(id, uri) { if (!uri.startsWith('ui://')) throw Error('Only MCP App resources can be opened.'); return (await this.connect(id)).client.readResource({ uri }); }
  async offlineTool(id) {
    const plugin = await this.connect(id);
    const tool = plugin.tools.find(item => item._meta?.['pannrum/offlinePrompt'] === true);
    if (tool) return { id, name: tool.name, resourceUri: tool._meta.ui?.resourceUri };
  }
  async skillReference(skill, name) {
    if (typeof name !== 'string' || !name || name.includes('\\') || name.split('/').some(p => p === '..' || p === '.') || !/\.(md|txt|json)$/.test(name)) throw Error('Skill references must be relative text files.');
    const file = path.resolve(skill.directory, name); if (!file.startsWith(skill.directory + path.sep)) throw Error('Skill reference escapes its folder.');
    const content = await fs.readFile(file, 'utf8'); if (content.length > 32000) throw Error('Skill reference exceeds the text limit.'); return content;
  }
  async tools(ids, { appTools = false } = {}) {
    const tools = [], mapping = {};
    for (const id of ids) {
      const plugin = await this.connect(id);
      if (plugin.codeMode) {
        if (!appTools) continue;
        const name = id.replaceAll('-', '_') + '__run_typescript';
        const { bindings, opener, uri } = plugin.codeMode;
        mapping[name] = { id, name: 'run_typescript', app: true,
          run: (args, callApp, signal) => this.codeMode.runDocx({ directory: this.codeMode.directory, bindings, args, signal,
            callApp: (name, args, deadline) => callApp(id, name, args, uri, { opener, signal: deadline }) }) };
        tools.push({ type: 'function', name, description: this.codeMode.toolDescription(bindings),
          parameters: this.codeMode.sourceSchema, strict: false });
        continue;
      }
      for (const tool of plugin.tools) {
        if (tool._meta?.ui?.visibility?.length && !tool._meta.ui.visibility.includes('model')) continue;
        const resourceUri = tool._meta?.ui?.resourceUri;
        const app = tool._meta?.['pannrum/appTool'] === true;
        if (app && (!appTools || typeof resourceUri !== 'string' || !resourceUri.startsWith('ui://'))) continue;
        const name = `${id.replaceAll('-', '_')}__${tool.name}`;
        if (name.length > 64 || !/^[\w-]+$/.test(name)) throw Error('Tool names must fit the model function-name limit.');
        mapping[name] = { id, name: tool.name, resourceUri, ...(app && { app }) };
        tools.push({ type: 'function', name, description: tool.description ?? tool.name, parameters: tool.inputSchema, strict: false });
      }
    }
    return { tools, mapping };
  }
  async setEnabled(id, enabled) {
    const plugin = this.plugins.get(id); if (!plugin) throw Error('Unknown plugin.');
    if (!enabled) { await plugin.client?.close(); plugin.client = undefined; }
    plugin.enabled = enabled;
    await this.store.put('host/disabledPlugins', [...this.plugins.values()].filter(p => !p.enabled).map(p => p.manifest.name));
  }
  async install(bytes) {
    const { zip, manifest } = readBundle(bytes);
    if (this.plugins.get(manifest.name)?.bundled) throw Error('The bundled plugin is updated with the application. Use a different name for your other plugins.');
    const root = path.join(this.data, 'host', 'plugins'); await fs.mkdir(root, { recursive: true });
    const temporary = path.join(root, 'install-' + randomUUID()); await fs.mkdir(temporary);
    try {
      const filenames = new Set();
      for (const entry of zip.entries) {
        if (entry.name.endsWith('/')) continue;
        if (filenames.has(entry.name.toLowerCase())) throw Error('Plugin filenames must be unique on Windows.'); filenames.add(entry.name.toLowerCase());
        if (entry.name.split('/').some(part => !part || part.endsWith('.') || part.endsWith(' ') || /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(part))) throw Error('Unsupported plugin filename.');
        const target = path.resolve(temporary, entry.name); if (!target.startsWith(temporary + path.sep)) throw Error('Plugin paths must stay inside its folder.');
        await fs.mkdir(path.dirname(target), { recursive: true }); await fs.writeFile(target, zip.read(entry.name));
      }
      await fs.access(path.join(temporary, manifest.server.entry_point)); await skillsIn(temporary);
      const target = path.join(root, manifest.name);
      if (await fs.access(target).then(() => true, () => false)) throw Error('Remove the existing plugin before installing another version.');
      await fs.rename(temporary, target); await this.discover(); return manifest.name;
    } finally { await fs.rm(temporary, { recursive: true, force: true }); }
  }
  async remove(id) {
    const plugin = this.plugins.get(id); if (!plugin || plugin.bundled) throw Error('Only imported plugins can be removed.');
    await plugin.client?.close();
    const root = path.resolve(this.data, 'host', 'plugins'), target = path.resolve(plugin.folder);
    if (target !== path.join(root, id)) throw Error('Invalid plugin folder.');
    await fs.rm(target, { recursive: true }); this.plugins.delete(id);
  }
  async close() { await Promise.allSettled([...this.plugins.values()].map(p => p.client?.close())); }
}
