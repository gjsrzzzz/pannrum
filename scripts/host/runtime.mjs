import fs from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { randomBytes, randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { DiskKV } from '../disk.mjs';
import { PluginManager } from './plugins.mjs';
import { HostChat, renameChat } from './chat.mjs';
import { createHostLog } from './log.mjs';
import { ChatTrash } from './chat-trash.mjs';
import { ChatWorkspaces } from './workspaces.mjs';
import { AzureFoundry, azureEndpoint, subscriptionId } from './azure.mjs';
import { protectCredential, readOpenAIKey } from './credentials.mjs';
import { json, readJson, checkOrigin, errorResponse } from '../../src/host/http.ts';
import { DomainError } from '../../src/core/types.ts';
import { isRecord } from '../../src/core/util.ts';

async function main() {
const arg = name => { const at = process.argv.indexOf(name); return at < 0 ? undefined : process.argv[at + 1]; };
const data = path.resolve(arg('--data') ?? process.env.PANNRUM_DESKTOP_DATA ?? path.join(process.env.LOCALAPPDATA ?? '.', 'com.jalindi.pannrum'));
const runtime = path.dirname(path.resolve(process.argv[1]));
const publicRoot = path.resolve(arg('--public') ?? path.join(runtime, 'host-public'));
const bundled = path.resolve(arg('--plugins') ?? path.join(runtime, 'plugins'));
const store = new DiskKV(path.join(data, 'host', 'application'));
const trash = new ChatTrash(store);
const workspaces = new ChatWorkspaces(path.join(data, 'host', 'workspaces'));
const savedChat = id => store.get('host/chat/' + id);
async function purgeExpiredChats() {
  await trash.purge();
  await workspaces.prune(savedChat);
}
await purgeExpiredChats();
let trashTimer, scheduleVersion = 0;
async function scheduleTrash() {
  const version = ++scheduleVersion;
  const bin = await trash.entries();
  if (version !== scheduleVersion) return;
  clearTimeout(trashTimer);
  if (bin.length) trashTimer = setTimeout(purgeTrash, Math.max(0, Math.min(...bin.map(entry => entry.expiresAt)) - Date.now())).unref();
}
async function purgeTrash() {
  try { await purgeExpiredChats(); await scheduleTrash(); }
  catch { trashTimer = setTimeout(purgeTrash, 60000).unref(); }
}
await scheduleTrash();
const codeModeDirectory = path.join(runtime, 'codemode');
const controller = path.join(codeModeDirectory, 'controller.cjs');
const broker = path.join(codeModeDirectory, 'mcp-broker.cjs');
const codeMode = await fs.access(controller).then(() => ({
  ...createRequire(path.resolve(process.argv[1]))(controller), directory: codeModeDirectory,
  broker: existsSync(broker) ? broker : undefined,
}), () => null);
const workspaceBundle = path.join(codeModeDirectory, 'workspace.cjs');
const localWorkspaces = existsSync(workspaceBundle) ? createRequire(path.resolve(process.argv[1]))(workspaceBundle) : undefined;
const fileWorkspaces = localWorkspaces?.createLocalWorkspaceCatalog({
  load: () => store.get('host/fileWorkspaces'), save: value => store.put('host/fileWorkspaces', value),
});
const plugins = new PluginManager({ data, bundled, store, codeMode, workspaceProvider: fileWorkspaces && workspaceBundle,
  activeWorkspace: fileWorkspaces && (() => fileWorkspaces.active()) });
await plugins.discover();
const context = Object.create(null), busy = new Set(), appCalls = new Map();
const azure = new AzureFoundry();
const configuredKey = await readOpenAIKey().catch(error => {
  console.error(error.message);
});
const openaiKey = configuredKey || process.env.OPENAI_API_KEY?.trim();
const openaiProfile = openaiKey && {
  id: 'environment', endpoint: 'https://api.openai.com/v1/responses',
  model: process.env.TEXT_MODEL || 'gpt-6-luna', authHeader: 'Authorization',
  effort: process.env.HOST_REASONING_EFFORT || 'low', tier: 'default', credential: openaiKey
};
async function profiles() { return await store.get('host/profiles') ?? []; }
const publicProfile = p => ({ ...p, secret: undefined, hasCredential: Boolean(p.secret) });
async function selectedProfile(id) {
  const list = await profiles();
  if (id === 'simulated') return;
  if (id === 'environment' || !id && (openaiProfile || !list.length)) return openaiProfile;
  const selected = id ? list.find(p => p.id === id) : list[0];
  if (!selected) throw Error('This AI connection no longer exists. Choose a saved connection.');
  if (selected.authHeader === 'azure-cli') return {
    ...selected, getCredential: alternate => azure.token(selected.endpoint, selected.azureSubscription, alternate)
  };
  return { ...selected, credential: selected.secret ? await protectCredential(selected.secret, true) : undefined };
}
const log = createHostLog(path.join(data, 'host', 'logs', 'host.log'));
const chat = new HostChat({ store, plugins, profiles: selectedProfile, recordings: path.join(data, 'host', 'ai-recordings'), log });
const token = randomBytes(32).toString('hex'), cookie = 'localchat_' + token.slice(0, 12);
const server = http.createServer(async (req, res) => {
  const aborted = new AbortController(); res.on('close', () => aborted.abort());
  try {
    const origin = `http://127.0.0.1:${server.address().port}`;
    if (req.headers.host !== new URL(origin).host) throw Error('Invalid local host.');
    const url = new URL(req.url, origin);
    if (url.pathname === '/launch/' + token) { res.writeHead(302, { 'Set-Cookie': `${cookie}=${token}; HttpOnly; SameSite=Strict; Path=/`, Location: '/' }); res.end(); return; }
    if (!req.headers.cookie?.split(';').some(v => v.trim() === `${cookie}=${token}`) && req.headers.authorization !== 'Bearer ' + token) { res.writeHead(401); res.end('Open the local chat host from its desktop launcher.'); return; }
    const init = { method: req.method, headers: req.headers, signal: aborted.signal };
    if (!['GET', 'HEAD'].includes(req.method)) { init.body = Readable.toWeb(req); init.duplex = 'half'; }
    const request = new Request(url, init); checkOrigin(request);
    let response;
    if (url.pathname === '/api/host/state') response = json({ plugins: plugins.list(), profiles: (await profiles()).map(publicProfile), environmentCredential: Boolean(openaiProfile), configCredential: Boolean(configuredKey), chats: await store.get('host/chats') ?? [], trash: (await trash.entries()).filter(chat => chat.expiresAt > Date.now()), mode: await store.get('host/mode') ?? 'auto', panelSizes: await store.get('host/panelSizes') });
    else if (url.pathname === '/api/host/file-workspaces' && fileWorkspaces) {
      if (req.method === 'GET') response = json(await fileWorkspaces.list());
      else {
        const { action, id, folder } = await readJson(request, 10000);
        if (action === 'select') response = json(await fileWorkspaces.select(id));
        else if (action === 'register' || action === 'create') response = json(await fileWorkspaces.add(folder, action === 'create'));
        else throw Error('Choose a workspace action.');
      }
    } else if (url.pathname === '/api/host/workspace-files' && req.method === 'POST' && fileWorkspaces) {
      const { workspaceId, operation, ...args } = await readJson(request, 46_000_000);
      try { response = json(await fileWorkspaces.use(workspaceId,
        ({ files }) => localWorkspaces.callWorkspaceFiles(files, operation, args))); }
      catch (error) { throw Error(localWorkspaces.fileErrorMessage(error)); }
    } else if (url.pathname === '/api/host/layout' && req.method === 'POST') {
      const { sidebar, chat } = await readJson(request, 1000);
      if ((sidebar !== undefined && (!Number.isFinite(sidebar) || sidebar < 0 || sidebar > 10000)) ||
          (chat !== undefined && (!Number.isFinite(chat) || chat < 0 || chat > 1)))
        throw new DomainError('panel_sizes', 'Invalid panel sizes.', 400);
      await store.put('host/panelSizes', { sidebar, chat });
      response = json({});
    }
    else if (url.pathname === '/api/host/logs' && req.method === 'GET') response = json({ entries: await log.recent() });
    else if (url.pathname === '/api/host/azure/subscriptions' && req.method === 'GET') response = json(await azure.subscriptions());
    else if (url.pathname === '/api/host/azure/resources' && req.method === 'GET')
      response = json(await azure.resources(url.searchParams.get('subscription')));
    else if (url.pathname === '/api/host/azure/deployments' && req.method === 'GET')
      response = json(await azure.deployments(url.searchParams.get('subscription'), url.searchParams.get('group'), url.searchParams.get('name')));
    else if (url.pathname === '/api/host/profile' && req.method === 'POST') {
      const body = await readJson(request), cli = body.authHeader === 'azure-cli';
      const endpoint = cli ? azureEndpoint(body.endpoint) : new URL(body.endpoint);
      if (endpoint.username || endpoint.password || endpoint.hash || (endpoint.protocol !== 'https:' && !(endpoint.protocol === 'http:' && endpoint.hostname === '127.0.0.1'))) throw Error('Use HTTPS, or a loopback HTTP endpoint, without credentials in its URL.');
      if (!body.model?.trim() || !['Authorization', 'api-key', 'azure-cli'].includes(body.authHeader) || !['none', 'low', 'medium', 'high', 'xhigh', 'max'].includes(body.effort) || !['default', 'fast'].includes(body.tier)) throw Error('Provide a model/deployment, authentication type, reasoning effort and processing tier.');
      const list = await profiles(), id = body.id ?? randomUUID(); if (!/^[\w-]{8,80}$/.test(id)) throw Error('Invalid connection ID.');
      const old = list.find(p => p.id === id);
      const p = { id, name: String(body.name ?? body.model).slice(0, 100), endpoint: endpoint.href, model: body.model.trim(), authHeader: body.authHeader, effort: body.effort, tier: body.tier,
        azureSubscription: cli && body.azureSubscription ? subscriptionId(body.azureSubscription) : undefined,
        secret: cli ? undefined : body.credential ? await protectCredential(body.credential) : old?.endpoint === endpoint.href ? old.secret : undefined };
      await store.put('host/profiles', [...list.filter(p => p.id !== id), p]); response = json(publicProfile(p));
    } else if (url.pathname === '/api/host/profile/remove' && req.method === 'POST') {
      const body = await readJson(request); await store.put('host/profiles', (await profiles()).filter(p => p.id !== body.id)); response = json({ removed: true });
    } else if (url.pathname === '/api/host/mode' && req.method === 'POST') {
      const { mode } = await readJson(request); if (!['live', 'auto', 'replay'].includes(mode)) throw Error('Invalid AI mode.'); await store.put('host/mode', mode); response = json({ mode });
    } else if (['/api/host/plugins/inspect', '/api/host/plugins/install'].includes(url.pathname) && req.method === 'POST') {
      const { bytes, selected, replacementId } = await readJson(request, 34000000);
      if (typeof bytes !== 'string') throw Error('Choose a .mcpb file.');
      const bundle = Buffer.from(bytes, 'base64');
      if (url.pathname.endsWith('/inspect')) response = json(plugins.inspect(bundle));
      else {
        const installed = await plugins.install(bundle, selected, replacementId);
        for (const id of installed.replaced ?? []) delete context[id];
        response = json(installed);
      }
    } else if (url.pathname === '/api/host/plugins/change' && req.method === 'POST') {
      const { id, enabled, remove } = await readJson(request); if (remove) await plugins.remove(id); else await plugins.setEnabled(id, Boolean(enabled)); delete context[id]; response = json({ plugins: plugins.list() });
    } else if (url.pathname === '/api/host/plugin/open' && req.method === 'POST') {
      const { id, toolName, chatId } = await readJson(request);
      if (chatId !== undefined && (typeof chatId !== 'string' || !/^[\w-]{8,80}$/.test(chatId))) throw Error('Invalid chat ID.');
      const plugin = await plugins.connect(id);
      const opener = toolName ?? plugin.definition?.openTool;
      const tool = plugin.tools.find(t => t._meta?.ui?.resourceUri &&
        (opener === undefined ? t._meta['pannrum/appTool'] !== true && !t.inputSchema.required?.length : t.name === opener));
      if (!tool) throw Error('This plugin provides tools and skills but no launchable MCP App.');
      const resource = await plugins.resource(id, tool._meta.ui.resourceUri);
      // Older Workflow bundles do not declare broker-owned state on their UI resource.
      const brokerState = plugin.manifest.name === 'workflow' && Boolean(plugin.definition?.turnLifecycle);
      const app = { id, tool: tool.name, resource, ...(brokerState && { brokerState }) };
      response = toolName === undefined ?
        json({ ...app, arguments: {}, result: await plugins.call(id, tool.name, {}, { chatId, signal: aborted.signal }) }) : json(app);
    } else if (url.pathname === '/api/host/tool' && req.method === 'POST') {
      const { id, name, arguments: args, chatId } = await readJson(request);
      if (chatId !== undefined && (typeof chatId !== 'string' || !/^[\w-]{8,80}$/.test(chatId))) throw Error('Invalid chat ID.');
      response = json(await plugins.call(id, name, args, { chatId, signal: aborted.signal }));
    } else if (url.pathname === '/api/host/context' && req.method === 'POST') {
      const { id, value } = await readJson(request, 24000); if (!plugins.plugins.get(id)?.enabled) throw Error('Unknown active plugin.'); context[id] = value; response = json({});
    } else if (url.pathname === '/api/host/history/local-open' && req.method === 'POST') {
      const { id, message, workspacePath } = await readJson(request, 12000);
      if (typeof id !== 'string' || !/^[\w-]{8,80}$/.test(id) || typeof message !== 'string' || typeof workspacePath !== 'string') {
        throw Error('Invalid workspace open command.');
      }
      const reply = `Opened ${workspacePath}.`;
      await store.transaction(async tx => {
        const existing = await tx.get('host/chat/' + id);
        const entry = { id, items: [], ...existing, title: existing?.customTitle || existing?.messages.length ? existing.title : message.slice(0, 70),
          updatedAt: new Date().toISOString(), messages: [...(existing?.messages ?? []), { role: 'user', text: message }, { role: 'assistant', text: reply }] };
        await tx.put('host/chat/' + id, entry);
        const index = await tx.get('host/chats') ?? [];
        await tx.put('host/chats', [{ id, title: entry.title, updatedAt: entry.updatedAt }, ...index.filter(chat => chat.id !== id)]);
      });
      response = json({ reply });
    } else if (url.pathname === '/api/host/history/create' && req.method === 'POST') {
      const entry = { id: randomUUID(), title: 'New chat', updatedAt: new Date().toISOString() };
      await store.transaction(async tx => {
        await tx.put('host/chat/' + entry.id, { ...entry, items: [], messages: [] });
        const index = await tx.get('host/chats') ?? [];
        await tx.put('host/chats', [entry, ...index]);
      });
      response = json({ chat: entry }, 201);
    } else if (url.pathname === '/api/host/history/rename' && req.method === 'POST') {
      const { id, title } = await readJson(request, 1000);
      response = json({ chat: await renameChat(store, id, title) });
    } else if (url.pathname === '/api/host/history') {
      const id = url.searchParams.get('id'); if (!/^[\w-]{8,80}$/.test(id ?? '')) throw Error('Invalid chat ID.');
      if ((await trash.entries()).some(chat => chat.id === id)) throw Error('Restore this chat from the Recycle Bin first.');
      const saved = await savedChat(id), pending = await store.get('host/pending/' + id);
      response = json({ ...(saved ? { id, messages: saved.messages, title: saved.title, pluginIds: saved.pluginIds, skillIds: saved.skillIds,
        profileId: saved.profileId, uiContext: saved.uiContext } : { id, messages: [] }), pendingWarning: pending?.warning, pendingCodeRuns: pending?.codeRuns });
    } else if (url.pathname === '/api/host/history/workspace') {
      const id = url.searchParams.get('id');
      if (!/^[\w-]{8,80}$/.test(id ?? '')) throw Error('Invalid chat ID.');
      if (req.method === 'GET') {
        if ((await trash.entries()).some(chat => chat.id === id)) throw Error('Restore this chat from the Recycle Bin first.');
        const file = await savedChat(id) && await workspaces.open(id);
        if (file) {
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
          await pipeline(file, res);
          return;
        }
        response = json(null);
      } else if (req.method === 'POST') {
        if (!request.body || request.headers.get('content-type')?.split(';')[0] !== 'application/json')
          throw new DomainError('content_type', 'Expected application/json.', 415);
        if (await savedChat(id)) await workspaces.save(id, request, savedChat);
        else await request.body.cancel();
        response = json({});
      } else response = json({ message: 'Method not allowed.' }, 405);
    } else if (['/api/host/history/delete', '/api/host/history/restore'].includes(url.pathname) && req.method === 'POST') {
      const { id } = await readJson(request);
      if (typeof id !== 'string' || !/^[\w-]{8,80}$/.test(id)) throw Error('Invalid chat ID.');
      if (busy.has(id)) throw Error('Wait for this chat’s current operation to finish.');
      busy.add(id);
      try {
        const chat = url.pathname.endsWith('/delete') ? await trash.remove(id) : await trash.restore(id);
        await scheduleTrash();
        response = json({ chat });
      } finally { busy.delete(id); }
    } else if (url.pathname === '/api/host/chat/app-result' && req.method === 'POST') {
      const { requestId, result, transportError } = await readJson(request, 750000);
      const call = appCalls.get(requestId);
      if (!call) throw Error('That app tool request has expired.');
      if (!Array.isArray(result?.content) || result.content.some(item => item?.type !== 'text' || typeof item.text !== 'string'))
        throw Error('Invalid app tool result.');
      call.finish({ isError: result.isError === true, content: result.content.map(({ type, text }) => ({ type, text })),
        ...(call.codeMode && isRecord(result.structuredContent) && { structuredContent: result.structuredContent }) },
      call.codeMode && transportError === true);
      response = json({});
    } else if (url.pathname === '/api/host/chat' && req.method === 'POST') {
      const body = await readJson(request), id = body.chatId ?? randomUUID();
      const uiContext = body.uiContext ?? context;
      if (!isRecord(uiContext) || Object.values(uiContext).some(value => JSON.stringify(value ?? null).length > 24000))
        throw new DomainError('context', 'The plugin context is invalid or too large.', 400);
      if (busy.has(id)) throw Error('A response is already running in this chat.'); busy.add(id);
      res.writeHead(200, { 'Content-Type': 'application/x-ndjson', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
      const emit = event => { if (!res.destroyed) res.write(JSON.stringify(event) + '\n'); };
      const callApp = (pluginId, name, args, resourceUri, options) => new Promise((resolve, reject) => {
        const requestId = randomUUID(), signal = AbortSignal.any([aborted.signal, AbortSignal.timeout(20000),
          ...(options?.signal ? [options.signal] : [])]);
        const cleanup = () => { appCalls.delete(requestId); signal.removeEventListener('abort', cancel); };
        const cancel = () => { cleanup(); reject(Error('The plugin did not acknowledge the tool request. Check its current state before retrying.')); };
        if (signal.aborted) { cancel(); return; }
        signal.addEventListener('abort', cancel, { once: true });
        appCalls.set(requestId, { codeMode: Boolean(options?.opener), finish: (result, failed) => {
          cleanup();
          if (failed) reject(Error('The editor did not acknowledge the Code Mode request.'));
          else resolve(result);
        } });
        emit({ type: 'app-tool', requestId, pluginId, name, arguments: args, resourceUri, codeModeOpener: options?.opener });
      });
      try {
        if ((await trash.entries()).some(chat => chat.id === id)) throw Error('Restore this chat from the Recycle Bin first.');
        await chat.send({ ...body, chatId: id, uiContext, callApp, signal: aborted.signal }, emit);
      }
      catch (error) { emit({ type: 'error', message: error.message }); }
      finally { busy.delete(id); res.end(); }
      return;
    } else {
      const name = decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname), file = path.resolve(publicRoot, '.' + name);
      if (!file.startsWith(publicRoot + path.sep)) throw Error('Invalid asset path.');
      const mime = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.ico': 'image/x-icon' };
      response = new Response(await fs.readFile(file), { headers: { 'Content-Type': mime[path.extname(file)] ?? 'application/octet-stream', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' } });
    }
    res.writeHead(response.status, Object.fromEntries(response.headers)); if (response.body) Readable.fromWeb(response.body).pipe(res); else res.end();
  } catch (error) { if (res.headersSent) { res.end(); return; } const response = error instanceof DomainError || error.code ? errorResponse(error) : json({ error: 'local_host', message: error.message }, 400); res.writeHead(response.status, Object.fromEntries(response.headers)); res.end(await response.text()); }
});
server.listen(0, '127.0.0.1', () => process.stdout.write(JSON.stringify({ url: `http://127.0.0.1:${server.address().port}/launch/${token}`, pid: process.pid }) + '\n'));
let stopping = false;
async function stop() { if (stopping) return; stopping = true; clearTimeout(trashTimer); await plugins.close(); server.closeAllConnections(); server.close(); process.exit(0); }
for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, stop);
if (process.argv.includes('--parent')) { process.stdin.resume(); process.stdin.on('end', stop); }
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
