import fs from 'node:fs/promises';
import path from 'node:path';
import http from 'node:http';
import { Readable } from 'node:stream';
import { randomBytes, randomUUID } from 'node:crypto';
import { DiskKV } from '../disk.mjs';
import { PluginManager } from './plugins.mjs';
import { HostChat } from './chat.mjs';
import { protectCredential } from './credentials.mjs';
import { json, readJson, checkOrigin, errorResponse } from '../../src/host/http.ts';
import { DomainError } from '../../src/core/types.ts';

async function main() {
const arg = name => { const at = process.argv.indexOf(name); return at < 0 ? undefined : process.argv[at + 1]; };
const data = path.resolve(arg('--data') ?? process.env.PANNRUM_DESKTOP_DATA ?? path.join(process.env.LOCALAPPDATA ?? '.', 'com.jalindi.pannrum'));
const runtime = path.dirname(path.resolve(process.argv[1]));
const publicRoot = path.resolve(arg('--public') ?? path.join(runtime, 'host-public'));
const bundled = path.resolve(arg('--plugins') ?? path.join(runtime, 'plugins'));
const store = new DiskKV(path.join(data, 'host', 'application'));
const plugins = new PluginManager({ data, bundled, store }); await plugins.discover();
const context = {}, busy = new Set();
async function profiles() { return await store.get('host/profiles') ?? []; }
const publicProfile = p => ({ ...p, secret: undefined, hasCredential: Boolean(p.secret) });
async function selectedProfile(id) {
  const list = await profiles();
  if (id === 'environment' || !id && !list.length) return process.env.OPENAI_API_KEY ? { id: 'environment', name: 'Environment OpenAI connection', endpoint: 'https://api.openai.com/v1/responses', model: process.env.TEXT_MODEL ?? 'gpt-6-luna', authHeader: 'Authorization', effort: process.env.HOST_REASONING_EFFORT ?? (process.env.TEXT_MODEL && !process.env.TEXT_MODEL.includes('luna') ? 'low' : 'none'), tier: 'default', credential: process.env.OPENAI_API_KEY } : undefined;
  const selected = id ? list.find(p => p.id === id) : list[0];
  if (!selected) throw Error('This AI connection no longer exists. Choose a saved connection.');
  return { ...selected, credential: selected.secret ? await protectCredential(selected.secret, true) : undefined };
}
const chat = new HostChat({ store, plugins, profiles: selectedProfile, recordings: path.join(data, 'host', 'ai-recordings') });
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
    if (url.pathname === '/api/host/state') response = json({ plugins: plugins.list(), profiles: (await profiles()).map(publicProfile), environmentCredential: Boolean(process.env.OPENAI_API_KEY), chats: await store.get('host/chats') ?? [], mode: await store.get('host/mode') ?? 'auto' });
    else if (url.pathname === '/api/host/profile' && req.method === 'POST') {
      const body = await readJson(request); const endpoint = new URL(body.endpoint);
      if (endpoint.username || endpoint.password || endpoint.hash || (endpoint.protocol !== 'https:' && !(endpoint.protocol === 'http:' && endpoint.hostname === '127.0.0.1'))) throw Error('Use HTTPS, or a loopback HTTP endpoint, without credentials in its URL.');
      if (!body.model?.trim() || !['Authorization', 'api-key'].includes(body.authHeader) || !['none', 'low', 'medium', 'high', 'xhigh', 'max'].includes(body.effort) || !['default', 'fast'].includes(body.tier)) throw Error('Provide a model/deployment, authentication type, reasoning effort and processing tier.');
      const list = await profiles(), id = body.id ?? randomUUID(); if (!/^[\w-]{8,80}$/.test(id)) throw Error('Invalid connection ID.');
      const old = list.find(p => p.id === id);
      const p = { id, name: String(body.name ?? body.model).slice(0, 100), endpoint: endpoint.href, model: body.model.trim(), authHeader: body.authHeader, effort: body.effort, tier: body.tier,
        secret: body.credential ? await protectCredential(body.credential) : old?.endpoint === endpoint.href ? old.secret : undefined };
      await store.put('host/profiles', [...list.filter(p => p.id !== id), p]); response = json(publicProfile(p));
    } else if (url.pathname === '/api/host/profile/remove' && req.method === 'POST') {
      const body = await readJson(request); await store.put('host/profiles', (await profiles()).filter(p => p.id !== body.id)); response = json({ removed: true });
    } else if (url.pathname === '/api/host/mode' && req.method === 'POST') {
      const { mode } = await readJson(request); if (!['live', 'auto', 'replay'].includes(mode)) throw Error('Invalid AI mode.'); await store.put('host/mode', mode); response = json({ mode });
    } else if (url.pathname === '/api/host/plugins/install' && req.method === 'POST') {
      const { bytes } = await readJson(request, 34000000); if (typeof bytes !== 'string') throw Error('Choose a .mcpb file.'); const id = await plugins.install(Buffer.from(bytes, 'base64')); response = json({ id });
    } else if (url.pathname === '/api/host/plugins/change' && req.method === 'POST') {
      const { id, enabled, remove } = await readJson(request); if (remove) await plugins.remove(id); else await plugins.setEnabled(id, Boolean(enabled)); delete context[id]; response = json({ plugins: plugins.list() });
    } else if (url.pathname === '/api/host/plugin/open' && req.method === 'POST') {
      const { id } = await readJson(request), plugin = await plugins.connect(id);
      const tool = plugin.tools.find(t => t._meta?.ui?.resourceUri && (!t.inputSchema.required || t.inputSchema.required.length === 0));
      if (!tool) throw Error('This plugin provides tools and skills but no launchable MCP App.');
      const result = await plugins.call(id, tool.name, {}), uri = tool._meta.ui.resourceUri, resource = await plugins.resource(id, uri);
      response = json({ id, tool: tool.name, arguments: {}, result, resource });
    } else if (url.pathname === '/api/host/tool' && req.method === 'POST') {
      const body = await readJson(request); response = json(await plugins.call(body.id, body.name, body.arguments));
    } else if (url.pathname === '/api/host/context' && req.method === 'POST') {
      const { id, value } = await readJson(request, 24000); if (!plugins.plugins.get(id)?.enabled) throw Error('Unknown active plugin.'); context[id] = value; response = json({});
    } else if (url.pathname === '/api/host/history') {
      const id = url.searchParams.get('id'); if (!/^[\w-]{8,80}$/.test(id ?? '')) throw Error('Invalid chat ID.');
      const saved = await store.get('host/chat/' + id), pending = await store.get('host/pending/' + id);
      response = json({ ...(saved ? { id, messages: saved.messages, title: saved.title, pluginIds: saved.pluginIds, skillIds: saved.skillIds, profileId: saved.profileId } : { id, messages: [] }), pendingWarning: pending?.warning });
    } else if (url.pathname === '/api/host/chat' && req.method === 'POST') {
      const body = await readJson(request), id = body.chatId ?? randomUUID();
      if (busy.has(id)) throw Error('A response is already running in this chat.'); busy.add(id);
      res.writeHead(200, { 'Content-Type': 'application/x-ndjson', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
      const emit = event => { if (!res.destroyed) res.write(JSON.stringify(event) + '\n'); };
      try { await chat.send({ ...body, chatId: id, uiContext: Object.fromEntries((body.pluginIds ?? []).map(id => [id, context[id] ?? null])) }, emit); }
      catch (error) { emit({ type: 'error', message: error.message }); }
      finally { busy.delete(id); res.end(); }
      return;
    } else {
      const name = decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname), file = path.resolve(publicRoot, '.' + name);
      if (!file.startsWith(publicRoot + path.sep)) throw Error('Invalid asset path.');
      const mime = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
      response = new Response(await fs.readFile(file), { headers: { 'Content-Type': mime[path.extname(file)] ?? 'application/octet-stream', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' } });
    }
    res.writeHead(response.status, Object.fromEntries(response.headers)); if (response.body) Readable.fromWeb(response.body).pipe(res); else res.end();
  } catch (error) { if (res.headersSent) { res.end(); return; } const response = error instanceof DomainError || error.code ? errorResponse(error) : json({ error: 'local_host', message: error.message }, 400); res.writeHead(response.status, Object.fromEntries(response.headers)); res.end(await response.text()); }
});
server.listen(0, '127.0.0.1', () => process.stdout.write(JSON.stringify({ url: `http://127.0.0.1:${server.address().port}/launch/${token}`, pid: process.pid }) + '\n'));
let stopping = false;
async function stop() { if (stopping) return; stopping = true; await plugins.close(); server.closeAllConnections(); server.close(); process.exit(0); }
for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, stop);
if (process.argv.includes('--parent')) { process.stdin.resume(); process.stdin.on('end', stop); }
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
