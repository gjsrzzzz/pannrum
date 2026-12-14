import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { SafeZip } from '../../src/portable/zip.ts';
import { Mutex } from '../../src/core/util.ts';
import { isPluginTool, pluginDefinitions } from './plugin-definitions.mjs';

const selectionsFile = '.installed-plugins.json';
const backupPrefix = '.replace-';
const packageName = /^[a-z][a-z0-9-]{1,60}$/;
const brokerProtocol = manifest => manifest._meta?.['io.pannrum.plugins']?.brokerProtocolVersion;

function codeModeDirectTools(manifest) {
  const tools = manifest._meta?.['io.pannrum']?.definitions?.[0]?.codeMode?.directTools;
  if (tools === undefined) return [];
  if (!Array.isArray(tools) || tools.some(name => typeof name !== 'string' || !/^[\w-]{1,64}$/.test(name) || name === 'run_typescript') ||
      new Set(tools).size !== tools.length) throw Error('Invalid Code Mode direct tool declarations.');
  return tools;
}

async function exists(file) {
  return fs.access(file).then(() => true, error => {
    if (error.code === 'ENOENT') return false;
    throw error;
  });
}

export function validateManifest(value) {
  if (!value || !['0.1', '0.2', '0.3', '0.4'].includes(value.manifest_version) || typeof value.name !== 'string' || !packageName.test(value.name) || !/^\d+\.\d+\.\d+(?:[-+][\w.-]+)?$/.test(value.version) || !value.author?.name || !value.description) throw Error('The plugin needs a valid MCPB manifest, name, version, description and author.');
  if (value.server?.type !== 'node' || typeof value.server.entry_point !== 'string' || !/\.(?:cjs|mjs|js)$/.test(value.server.entry_point)) throw Error('This host supports your bundled Node MCP servers.');
  const entry = value.server.entry_point;
  if (entry.startsWith('/') || /[\\:\x00]/.test(entry) || entry.split('/').some(p => !p || p === '.' || p === '..')) throw Error('The server entry must be a relative path inside the plugin.');
  const config = value.server.mcp_config;
  if (config?.command && config.command !== 'node') throw Error('Use the host-provided Node runtime.');
  if (config?.env && Object.keys(config.env).some(k => /^(PATH|NODE_OPTIONS|OPENAI_API_KEY|AZURE_OPENAI_API_KEY)$/i.test(k))) throw Error('Plugins cannot override runtime settings or receive host model credentials.');
  pluginDefinitions(value);
  codeModeDirectTools(value);
  if (brokerProtocol(value) !== undefined && brokerProtocol(value) !== 1) throw Error('Unsupported Code Mode broker protocol.');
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
  changes = new Mutex();
  constructor({ data, bundled, store, codeMode, workspaceProvider, activeWorkspace }) {
    this.data = path.resolve(data); this.bundled = path.resolve(bundled); this.store = store; this.codeMode = codeMode; this.plugins = new Map();
    this.workspaceProvider = workspaceProvider; this.activeWorkspace = activeWorkspace;
  }
  codeModeDefinition(manifest) {
    if (!Object.hasOwn(manifest._meta ?? {}, 'io.pannrum')) return null;
    if (!this.codeMode?.runnerAvailable(this.codeMode.directory)) throw Error('This plugin requires the bundled Windows Code Mode sandbox.');
    return this.codeMode.definitionFor(manifest);
  }
  codeModeError(manifest) {
    try {
      this.codeModeDefinition(manifest);
      if (brokerProtocol(manifest) === 1 && (!this.codeMode?.broker || !this.codeMode.runnerAvailable(this.codeMode.directory)))
        throw Error('This plugin requires the host Code Mode broker and sandbox.');
    }
    catch (error) { return error.message; }
  }
  codeModeStatus(manifest) {
    const definitions = manifest._meta?.['io.pannrum']?.definitions;
    const codeModeRequired = Array.isArray(definitions) && definitions.some(item => item?.codeMode?.required === true);
    return { codeModeRequired, codeModeError: this.codeModeError(manifest) };
  }
  inspect(bytes) {
    const { manifest } = readBundle(bytes);
    const installed = [...this.plugins.values()].find(plugin => plugin.manifest.name === manifest.name);
    if (installed?.bundled) throw Error('This plugin is updated with Pannrum.');
    const choices = pluginDefinitions(manifest).map(definition => {
      const current = this.plugins.get(definition.id);
      return { id: definition.id, name: definition.displayName, description: definition.description,
        codeModeRequired: Boolean(definition.codeModeRequired), installed: current?.manifest.name === manifest.name,
        unavailable: Boolean(current && current.manifest.name !== manifest.name) };
    });
    if (choices.length ? choices.every(choice => choice.unavailable) : this.plugins.has(manifest.name) && !installed)
      throw Error('Another bundle already uses this plugin name.');
    return { name: manifest.display_name ?? manifest.name, version: manifest.version, ...this.codeModeStatus(manifest),
      ...(installed && { replacement: { id: installed.installationId, version: installed.manifest.version } }),
      ...(choices.length && { choices }) };
  }
  async discover() {
    const disabled = await this.store.get('host/disabledPlugins') ?? [];
    const imported = path.join(this.data, 'host', 'plugins');
    for (const entry of await fs.readdir(imported).catch(error => { if (error.code === 'ENOENT') return []; throw error; })) {
      const name = entry.slice(backupPrefix.length);
      if (!entry.startsWith(backupPrefix) || !packageName.test(name)) continue;
      const backup = path.join(imported, entry), target = path.join(imported, name);
      if (await exists(target)) await fs.rm(backup, { recursive: true, force: true }).catch(() => {});
      else await fs.rename(backup, target);
    }
    for (const root of [this.bundled, imported]) {
      for (const name of await fs.readdir(root).catch(e => { if (e.code === 'ENOENT') return []; throw e; })) {
        if (!packageName.test(name)) continue;
        const folder = path.join(root, name), manifest = validateManifest(JSON.parse(await fs.readFile(path.join(folder, 'manifest.json'), 'utf8')));
        if (manifest.name !== name) throw Error('Plugin folder and manifest name differ.');
        const saved = await fs.readFile(path.join(folder, selectionsFile), 'utf8').catch(error => { if (error.code !== 'ENOENT') throw error; });
        this.register(folder, manifest, await skillsIn(folder), disabled, root === this.bundled, saved && JSON.parse(saved));
      }
    }
  }
  register(folder, manifest, skills, disabled, bundled, selected) {
    const definitions = pluginDefinitions(manifest);
    const bundle = { folder, manifest, skills, status: 'stopped', bundled, installationId: randomUUID() };
    if (!definitions.length) {
      this.plugins.set(manifest.name, { ...bundle, enabled: !disabled.includes(manifest.name) });
      return;
    }
    for (const definition of definitions.filter(item => !selected || selected.includes(item.id))) {
      if (this.plugins.has(definition.id)) throw Error(`Another plugin already uses ${definition.id}.`);
      this.plugins.set(definition.id, { ...bundle, bundle, definition, enabled: !disabled.includes(definition.id) });
    }
  }
  list() { return [...this.plugins.values()].map(p => {
    const def = p.definition;
    const { codeModeRequired, codeModeError } = def ? { codeModeRequired: Boolean(def.codeModeRequired),
      codeModeError: def.codeModeRequired && process.platform !== 'win32' ? 'This plugin requires Windows Code Mode.' : this.codeModeError(p.manifest) } : this.codeModeStatus(p.manifest);
    const connection = p.bundle ?? p;
    return { id: def?.id ?? p.manifest.name, name: def?.displayName ?? p.manifest.display_name ?? p.manifest.name, description: def?.description ?? p.manifest.description, version: p.manifest.version, author: p.manifest.author.name,
      enabled: p.enabled && !codeModeError, status: codeModeError ? 'error' : connection.status, error: codeModeError ?? connection.error, bundled: p.bundled,
      ...(def && { openTool: def.openTool }),
      codeModeRequired, codeModeError,
      skills: p.skills.map(({ name, description }) => ({ name, description })) };
  }); }
  async connect(id) {
    const plugin = this.plugins.get(id); if (!plugin?.enabled) throw Error('Enable the plugin before opening or using it.');
    if (plugin.definition?.codeModeRequired && process.platform !== 'win32') throw Error('This plugin requires Windows Code Mode.');
    const codeModeError = this.codeModeError(plugin.manifest);
    if (codeModeError) throw Error(codeModeError);
    const connection = plugin.bundle ?? plugin;
    await this.connectBundle(connection, plugin.manifest.name);
    if (plugin.definition) {
      plugin.tools = connection.tools.filter(tool => isPluginTool(plugin.definition, tool.name));
      if (!plugin.tools.some(tool => tool.name === plugin.definition.openTool && tool._meta?.ui?.resourceUri)) throw Error('The selected plugin has no registered app opener.');
    }
    return plugin;
  }
  async connectBundle(plugin, id) {
    if (plugin.replacing) throw Error('Wait for the plugin replacement to finish.');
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
      if (plugin.manifest.name === 'workflow' && brokerProtocol(plugin.manifest) === 1 && this.workspaceProvider) {
        env.PANNRUM_WORKSPACE_PROVIDER = this.workspaceProvider;
      }
      const args = config.args?.map(substitute) ?? [path.join(plugin.folder, plugin.manifest.server.entry_point)];
      if (path.resolve(args[0]) !== path.resolve(plugin.folder, plugin.manifest.server.entry_point)) throw Error('The first server argument must be the declared entry point.');
      const client = new Client({ name: 'Local Chat Host', version: '0.1.0' }, { capabilities: { extensions: { 'io.modelcontextprotocol/ui': { mimeTypes: ['text/html;profile=mcp-app'] } } } });
      const launchArgs = brokerProtocol(plugin.manifest) === 1 ? [args[0], '--code-mode-broker', this.codeMode.broker] : args;
      const transport = new StdioClientTransport({ command: process.execPath, args: launchArgs, cwd: plugin.folder, env, stderr: 'pipe' });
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
  async call(id, name, args = {}, { chatId, turnId, signal } = {}) {
    const plugin = await this.connect(id);
    if (!plugin.tools.some(t => t.name === name)) throw Error('Unknown plugin tool.');
    const workspace = id === 'workflow' && plugin.manifest.name === 'workflow' && await this.activeWorkspace?.();
    const meta = { ...(chatId && { 'io.pannrum.chatId': chatId }), ...(turnId && { 'io.pannrum.turnId': turnId }),
      ...(workspace && { 'io.pannrum.workspace': { id: workspace.id, root: workspace.root } }) };
    return (plugin.bundle ?? plugin).client.callTool({ name, arguments: args, ...(Object.keys(meta).length && { _meta: meta }) },
      undefined, { timeout: 60000, signal });
  }
  async resource(id, uri) {
    if (!uri.startsWith('ui://')) throw Error('Only MCP App resources can be opened.');
    const plugin = await this.connect(id);
    if (plugin.definition && !plugin.tools.some(tool => tool._meta?.ui?.resourceUri === uri)) throw Error('The UI resource is not part of this plugin.');
    return (plugin.bundle ?? plugin).client.readResource({ uri });
  }
  async offlineTool(id) {
    const plugin = await this.connect(id);
    const tool = plugin.tools.find(item => item._meta?.['pannrum/offlinePrompt'] === true);
    if (tool) return { id, name: tool.name, resourceUri: tool._meta.ui?.resourceUri };
  }
  async workflowOpener() {
    const plugin = await this.connect('workflow');
    const tool = plugin.tools.find(item => item.name === plugin.definition?.openTool && item.inputSchema.properties?.name);
    if (!tool) throw Error('Update the Workflow bundle to open a saved workflow by name.');
    return { id: 'workflow', name: tool.name, resourceUri: tool._meta.ui.resourceUri };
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
      let publicTools = plugin.tools;
      if (plugin.codeMode) {
        if (!appTools) continue;
        const name = id.replaceAll('-', '_') + '__run_typescript';
        const { bindings, opener, uri } = plugin.codeMode;
        mapping[name] = { id, name: 'run_typescript', app: true, codeMode: true,
          run: (args, callApp, signal) => this.codeMode.runDocx({ directory: this.codeMode.directory, bindings, args, signal,
            callApp: (name, args, deadline) => callApp(id, name, args, uri, { opener, signal: deadline }) }) };
        tools.push({ type: 'function', name, description: this.codeMode.toolDescription(bindings),
          parameters: this.codeMode.sourceSchema, strict: false });
        const directTools = codeModeDirectTools(plugin.manifest);
        publicTools = plugin.tools.filter(tool => directTools.includes(tool.name) &&
          tool._meta?.['pannrum/appTool'] !== true && !bindings.some(binding => binding.name === tool.name));
      }
      for (const tool of publicTools) {
        if (tool._meta?.ui?.visibility?.length && !tool._meta.ui.visibility.includes('model')) continue;
        const resourceUri = tool._meta?.ui?.resourceUri;
        const app = tool._meta?.['pannrum/appTool'] === true;
        if (app && (!appTools || typeof resourceUri !== 'string' || !resourceUri.startsWith('ui://'))) continue;
        const alias = plugin.definition && tool.name.startsWith(plugin.definition.toolPrefix) ? tool.name.slice(plugin.definition.toolPrefix.length) : tool.name;
        const name = `${id.replaceAll('-', '_')}__${alias}`;
        if (name.length > 64 || !/^[\w-]+$/.test(name)) throw Error('Tool names must fit the model function-name limit.');
        const codeMode = tool._meta?.['io.pannrum.codeMode'] === true || (plugin.definition?.codeModeRequired && alias === 'run_typescript');
        const turnLifecycle = plugin.definition?.turnLifecycle;
        mapping[name] = { id, name: tool.name, resourceUri, ...(app && { app }), ...(codeMode && { codeMode: true }),
          ...(turnLifecycle && { turnLifecycle }) };
        tools.push({ type: 'function', name, description: tool.description ?? tool.name, parameters: tool.inputSchema, strict: false });
      }
    }
    return { tools, mapping };
  }
  setEnabled(id, enabled) { return this.changes.run(() => this.changeEnabled(id, enabled)); }
  async changeEnabled(id, enabled) {
    const plugin = this.plugins.get(id); if (!plugin) throw Error('Unknown plugin.');
    plugin.enabled = enabled;
    const connection = plugin.bundle ?? plugin;
    if (!enabled && (!plugin.bundle || ![...this.plugins.values()].some(p => p.bundle === plugin.bundle && p.enabled))) {
      await connection.client?.close(); connection.client = undefined;
    }
    await this.store.put('host/disabledPlugins', [...this.plugins].filter(([, p]) => !p.enabled).map(([id]) => id));
  }
  install(bytes, selection, replacementId) { return this.changes.run(() => this.installBundle(bytes, selection, replacementId)); }
  async installBundle(bytes, selection, replacementId) {
    const { zip, manifest } = readBundle(bytes);
    const definitions = pluginDefinitions(manifest);
    const selected = selection ?? definitions.map(item => item.id);
    const old = [...this.plugins].filter(([, plugin]) => plugin.manifest.name === manifest.name);
    const existing = old[0]?.[1];
    if (existing?.bundled) throw Error('This plugin is updated with Pannrum.');
    const replacing = existing && existing.installationId === replacementId;
    if (replacementId !== undefined && !replacing) throw Error('The installed bundle changed. Choose the file again to review the replacement.');
    if (definitions.length && (!Array.isArray(selected) || !selected.length || new Set(selected).size !== selected.length ||
        selected.some(id => !definitions.some(definition => definition.id === id)))) throw Error('Choose available plugins from the bundle.');
    const ids = definitions.length ? selected : [manifest.name];
    if (ids.some(id => this.plugins.has(id) && this.plugins.get(id).manifest.name !== manifest.name)) throw Error('Another bundle already uses a selected plugin name.');
    const adding = existing?.bundle && definitions.length && existing.manifest.version === manifest.version && ids.every(id => !this.plugins.has(id));
    if (existing && !replacing && !adding) throw Error('Confirm the replacement before changing the installed bundle.');
    const root = path.join(this.data, 'host', 'plugins'); await fs.mkdir(root, { recursive: true });
    const temporary = await fs.mkdtemp(path.join(root, '.install-'));
    const target = path.join(root, manifest.name);
    try {
      const filenames = new Set();
      for (const entry of zip.entries) {
        if (entry.name.endsWith('/')) continue;
        if (filenames.has(entry.name.toLowerCase())) throw Error('Plugin filenames must be unique on Windows.'); filenames.add(entry.name.toLowerCase());
        if (entry.name.toLowerCase() === selectionsFile) throw Error('The bundle uses a reserved installer filename.');
        if (entry.name.split('/').some(part => !part || part.endsWith('.') || part.endsWith(' ') || /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(part))) throw Error('Unsupported plugin filename.');
        const target = path.resolve(temporary, entry.name); if (!target.startsWith(temporary + path.sep)) throw Error('Plugin paths must stay inside its folder.');
        await fs.mkdir(path.dirname(target), { recursive: true }); await fs.writeFile(target, zip.read(entry.name));
      }
      await fs.access(path.join(temporary, manifest.server.entry_point));
      const skills = (await skillsIn(temporary)).map(skill => ({ ...skill, directory: path.join(target, path.relative(temporary, skill.directory)) }));
      if (adding && !replacing) {
        const installed = existing.bundle;
        const additions = pluginDefinitions(installed.manifest).filter(definition => selected.includes(definition.id));
        if (additions.length !== selected.length) throw Error('The selected plugins are missing from the installed bundle.');
        await this.writeSelection(target, [...old.map(([id]) => id), ...selected]);
        for (const definition of additions) this.plugins.set(definition.id, { ...installed, bundle: installed, definition, enabled: true });
        return { ids: selected };
      }
      if (definitions.length) await this.writeSelection(temporary, selected);
      if (replacing) {
        const backup = path.join(root, backupPrefix + manifest.name);
        if (!await exists(target)) throw Error('The plugin folder is unavailable. Restart Pannrum to recover the installation.');
        await fs.rm(backup, { recursive: true, force: true });
        const connection = existing.bundle ?? existing;
        connection.replacing = true;
        try {
          await connection.connecting?.catch(() => {});
          await connection.client?.close();
          await fs.rename(target, backup);
          try { await fs.rename(temporary, target); }
          catch (error) { await fs.rename(backup, target); throw error; }
          for (const [id] of old) this.plugins.delete(id);
          this.register(target, manifest, skills, old.filter(([, plugin]) => !plugin.enabled).map(([id]) => id), false, selected);
          await fs.rm(backup, { recursive: true, force: true }).catch(() => {});
        } finally { connection.replacing = false; }
      } else {
        if (await exists(target)) throw Error('The plugin folder already exists. Restart Pannrum and try again.');
        await fs.rename(temporary, target);
        this.register(target, manifest, skills, [], false, selected);
      }
      return { ...(definitions.length ? { ids: selected } : { id: manifest.name }), ...(replacing && { replaced: old.map(([id]) => id) }) };
    } finally { await fs.rm(temporary, { recursive: true, force: true }); }
  }
  async writeSelection(folder, selection) {
    const target = path.join(folder, selectionsFile), temporary = target + '-' + randomUUID();
    try { await fs.writeFile(temporary, JSON.stringify(selection), { flag: 'wx' }); await fs.rename(temporary, target); }
    finally { await fs.rm(temporary, { force: true }); }
  }
  remove(id) { return this.changes.run(() => this.removePlugin(id)); }
  async removePlugin(id) {
    const plugin = this.plugins.get(id); if (!plugin || plugin.bundled) throw Error('Only imported plugins can be removed.');
    const root = path.resolve(this.data, 'host', 'plugins'), target = path.resolve(plugin.folder);
    if (target !== path.join(root, plugin.manifest.name)) throw Error('Invalid plugin folder.');
    const siblings = plugin.bundle ? [...this.plugins].filter(([otherId, other]) => otherId !== id && other.bundle === plugin.bundle) : [];
    if (siblings.length) await this.writeSelection(target, siblings.map(([otherId]) => otherId));
    else { await (plugin.bundle ?? plugin).client?.close(); await fs.rm(target, { recursive: true }); }
    this.plugins.delete(id);
  }
  async close() { await Promise.allSettled([...new Set([...this.plugins.values()].map(p => p.bundle ?? p))].map(p => p.client?.close())); }
}
