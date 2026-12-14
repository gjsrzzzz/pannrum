import { createTypeScriptViewer } from './typescript-viewer.js';
import { AppBridge, PostMessageTransport } from '@modelcontextprotocol/ext-apps/app-bridge';
import { findPluginCommand } from './plugin-command.js';
import { createWorkspaceLayout } from './workspace-layout.js';
const $ = id => document.getElementById(id);
const api = async (url, body) => { const response = await fetch(url, body === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); const value = await response.json(); if (!response.ok) throw Error(value.message ?? 'The local operation failed.'); return value; };
const guarded = (fn, errorId = 'error') => async (...args) => { try { $(errorId).textContent = ''; return await fn(...args); } catch (error) { $(errorId).textContent = error.message; } };
let state, chatId, currentWorkspace, sendingWorkspace, running = false, deleting = false, historyRequest = 0;
let trashRenderTimer;
let fileWorkspaces, workspaceUi;
const workshopId = 'canvas-workshop';
const workspaces = new Map();
const messageInput = $('message'), pluginPicker = $('plugin-picker');
const workspaceLayout = createWorkspaceLayout(display);
let mention, activeOption;

function closePluginPicker() {
  mention = undefined;
  pluginPicker.hidden = true;
  messageInput.removeAttribute('aria-activedescendant');
}
function highlightPlugin(index) {
  activeOption = index;
  for (const [position, item] of [...pluginPicker.children].entries())
    item.setAttribute('aria-selected', String(position === index));
  const item = pluginPicker.children[index];
  messageInput.setAttribute('aria-activedescendant', item.id);
  item.scrollIntoView({ block: 'nearest' });
}
function choosePlugin(id) {
  const { start, end } = mention;
  const replaceEnd = messageInput.value[end] === ' ' ? end + 1 : end;
  const prefix = state.plugins.find(plugin => plugin.id === id)?.openTool ? '@' : '@pannrum ';
  messageInput.setRangeText(prefix + id + ' ', start, replaceEnd, 'end');
  closePluginPicker();
  messageInput.focus();
  updateComposer();
}
function updatePluginPicker() {
  const { value, selectionStart: cursor, selectionEnd } = messageInput;
  const match = /(^|\s)@[ \t]*(?:pannrum[ \t]+)?([\w-]*)$/i.exec(value.slice(0, cursor));
  if (running || cursor !== selectionEnd || !match) { closePluginPicker(); return; }
  const compact = text => text.toLowerCase().replace(/[^a-z0-9]/g, '');
  const search = compact(match[2]);
  const plugins = state?.plugins.filter(plugin => plugin.enabled &&
    (search === 'pannrum' || [plugin.id, plugin.name].some(text => compact(text).includes(search)))) ?? [];
  if (!plugins.length) { closePluginPicker(); return; }
  const end = cursor + /^[\w-]*/.exec(value.slice(cursor))[0].length;
  mention = { start: match.index + match[1].length, end, plugins };
  pluginPicker.replaceChildren(...plugins.map((plugin, index) => {
    const item = document.createElement('li');
    item.id = 'plugin-option-' + index;
    item.setAttribute('role', 'option');
    item.textContent = plugin.name;
    item.onclick = () => choosePlugin(plugin.id);
    return item;
  }));
  pluginPicker.hidden = false;
  highlightPlugin(0);
}
function querySummary(query) {
  const summary = document.createElement('div'); summary.className = 'query-summary';
  if (query.source === 'simulated') { summary.textContent = 'Simulated · no API call'; return summary; }
  const source = query.source === 'live' ? 'AI' : query.source === 'replay' ? 'Replay · no API call' : query.source === 'cache' ? 'Cached · no API call' : query.source;
  for (const text of [`${source} · ${(query.durationMs / 1000).toFixed(1)}s · ${query.model}`, `Input ${query.inputTokens.toLocaleString()} · Output ${query.outputTokens.toLocaleString()} tokens`, `Reasoning ${query.reasoningTokens.toLocaleString()} tokens (included in output) · ${query.calls} requests`]) { const line = document.createElement('span'); line.textContent = text; summary.append(line); }
  return summary;
}
function updateComposer() {
  $('send').disabled = running || deleting || currentWorkspace?.view?.restorePending || !messageInput.value.trim();
}
function bubble(role, text, query) {
  const item = document.createElement('div'); item.className = 'message ' + role;
  const author = document.createElement('div'); author.className = 'message-author';
  if (role === 'assistant') author.append(document.querySelector('.assistant-mark').firstElementChild.cloneNode(true));
  author.querySelector('svg')?.setAttribute('width', '13'); author.querySelector('svg')?.setAttribute('height', '13');
  author.append(role === 'user' ? 'You' : 'Local Chat');
  const content = document.createElement('div'); content.className = 'message-content'; content.textContent = text;
  item.append(author, content); if (query) item.append(querySummary(query));
  $('messages').append(item); item.scrollIntoView({ block: 'end' }); return { item, content };
}
const showTypeScript = createTypeScriptViewer($('typescript-dialog'));

function toolActivity({ pluginId, name, source }, before) {
  const line = document.createElement('div');
  line.className = 'tool-event';
  line.append('Using ' + pluginId + ': ' + name);
  if (typeof source === 'string') {
    const button = $('typescript-icon').content.firstElementChild.cloneNode(true);
    button.onclick = () => showTypeScript(source);
    line.append(button);
  }
  if (before) before.before(line); else $('messages').append(line);
}

function markActiveChat() {
  for (const button of $('history').querySelectorAll('[data-chat-id]'))
    button.setAttribute('aria-current', String(button.dataset.chatId === chatId));
}
function clearComposer() {
  messageInput.value = '';
  $('error').textContent = '';
  closePluginPicker();
  updateComposer();
}
function workspaceFor(id, saved, storage) {
  if (workspaces.has(id)) return workspaces.get(id);
  const apps = new Map(storage?.apps);
  let active = storage?.active ?? null;
  if (!storage) {
    for (const message of saved?.messages ?? []) {
      for (const event of message.events ?? []) {
        if (event.resourceUri && !event.app) {
          const { name: tool, resourceUri, arguments: args, result } = event;
          apps.set(event.pluginId, { tool, resourceUri, args, result });
          active = event.pluginId;
        } else if (event.app && (event.resourceUri || event.pluginId === workshopId) && !event.result?.isError) {
          if (!apps.has(event.pluginId)) apps.set(event.pluginId, { tool: event.resourceUri ? event.name : 'open_canvas_workshop' });
          active = event.pluginId;
        }
      }
    }
    for (const [plugin, context] of Object.entries(saved?.uiContext ?? {})) {
      if (context) apps.set(plugin, { ...apps.get(plugin), context });
    }
  }
  const workspace = {
    id, active, apps, request: 0, persisted: Boolean(saved),
    skills: new Set(storage?.skills ?? saved?.skillIds ?? [workshopId + '/' + workshopId])
  };
  workspaces.set(id, workspace);
  return workspace;
}

function workspaceUrl(id) { return '/api/host/history/workspace?' + new URLSearchParams({ id }); }

async function rememberWorkspace(workspace) {
  if (!workspace.persisted) return;
  const save = async () => {
    const { id, active, apps, skills } = workspace;
    const savedApps = [...apps].map(([plugin, app]) => [plugin, app.brokerState
      ? { tool: app.tool, resourceUri: app.resourceUri, fileScope: app.fileScope }
      : app]);
    try { await api(workspaceUrl(id), { active, apps: savedApps, skills: [...skills] }); }
    catch {
      if (workspace === currentWorkspace && [...apps.values()].some(app => app.snapshot))
        $('error').textContent = 'Pannrum could not save the plugin workspace for this chat. Export your work to keep a copy.';
    }
  };
  const saving = (workspace.saving ?? Promise.resolve()).then(save);
  workspace.saving = saving;
  try { await saving; }
  finally { if (workspace.saving === saving) workspace.saving = undefined; }
}

function switchWorkspace(id, saved, storage) {
  const previous = currentWorkspace;
  chatId = id;
  currentWorkspace = workspaceFor(id, saved, storage);
  if (previous !== currentWorkspace) display('inline');
  syncWorkspace();
  if (previous && previous !== currentWorkspace && previous !== sendingWorkspace) {
    previous.request++;
    return retireView(previous);
  }
}

async function newChat(id = crypto.randomUUID(), saved) {
  historyRequest++;
  const retiring = switchWorkspace(id, saved);
  $('messages').replaceChildren($('chat-welcome').content.cloneNode(true));
  clearComposer();
  markActiveChat();
  await retiring;
}
async function createChat() {
  const button = $('new-chat');
  button.disabled = true;
  try {
    const { chat } = await api('/api/host/history/create', {});
    state.chats = [chat, ...state.chats.filter(item => item.id !== chat.id)];
    const retiring = newChat(chat.id, chat);
    renderHistory();
    messageInput.focus();
    await retiring;
  } finally { button.disabled = false; }
}
async function loadChat(id) {
  if (running || deleting || id === chatId) return;
  const request = ++historyRequest;
  const [saved, storage] = await Promise.all([
    api('/api/host/history?id=' + id),
    api(workspaceUrl(id)).catch(() => undefined)
  ]);
  if (request !== historyRequest || running || deleting) return;
  const retiring = switchWorkspace(id, saved, storage);
  const selected = currentWorkspace;
  clearComposer();
  if (saved.messages.length) $('messages').replaceChildren();
  else $('messages').replaceChildren($('chat-welcome').content.cloneNode(true));
  for (const message of saved.messages) {
    for (const run of message.codeRuns ?? []) toolActivity(run);
    bubble(message.role, message.text, message.query);
  }
  for (const run of saved.pendingCodeRuns ?? []) toolActivity(run);
  if (saved.profileId && [...$('connection').options].some(option => option.value === saved.profileId))
    $('connection').value = saved.profileId;
  if (saved.pendingWarning) $('error').textContent = saved.pendingWarning;
  markActiveChat();
  await retiring;
  if (request !== historyRequest || selected !== currentWorkspace || !selected.active) return;
  if (!state.plugins.some(plugin => plugin.id === selected.active && plugin.enabled)) {
    $('error').textContent = 'This chat’s plugin is unavailable.';
    return;
  }
  const view = await openPlugin(selected, selected.active);
  if (view?.restorePending) {
    try { await readyBridge(selected, view); }
    catch (error) {
      view.restorePending = false;
      if (selected === currentWorkspace && view === selected.view) {
        $('error').textContent = error.message;
        updateComposer();
      }
    }
  }
}
async function deleteChat(chat) {
  if (running || deleting) return;
  historyRequest++;
  deleting = true;
  state.chats = state.chats.filter(item => item.id !== chat.id);
  state.trash = [{ ...chat, pending: true }, ...state.trash];
  renderHistory();
  updateComposer();
  try {
    const { chat: recycled } = await api('/api/host/history/delete', { id: chat.id });
    state.chats = state.chats.filter(item => item.id !== chat.id);
    state.trash = [recycled, ...state.trash.filter(item => item.id !== chat.id)];
    if (chat.id === chatId) await newChat();
  } catch (error) {
    state.chats = [...state.chats.filter(item => item.id !== chat.id), chat].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    state.trash = state.trash.filter(item => item.id !== chat.id);
    throw error;
  } finally {
    deleting = false;
    renderHistory();
    updateComposer();
  }
}
async function restoreChat(id, undo) {
  undo.disabled = true;
  try {
    const { chat } = await api('/api/host/history/restore', { id });
    state.trash = state.trash.filter(item => item.id !== id);
    state.chats = [...state.chats.filter(item => item.id !== id), chat].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    renderHistory();
  } finally { undo.disabled = false; }
}

const renameDialog = $('rename-chat-dialog');
const renameInput = $('chat-name');
const renameSave = $('save-chat-name');
let renamingChatId;

function openChatRename(chat) {
  renamingChatId = chat.id;
  renameInput.value = chat.title;
  $('rename-error').textContent = '';
  renameDialog.showModal();
  renameInput.select();
}
const saveChatName = guarded(async () => {
  if (renameSave.disabled) return;
  renameSave.disabled = $('cancel-chat-rename').disabled = true;
  try {
    const { chat } = await api('/api/host/history/rename', { id: renamingChatId, title: renameInput.value });
    state.chats = state.chats.map(item => item.id === chat.id ? { ...item, title: chat.title } : item);
    renderHistory();
    renameDialog.close();
    $('history').querySelector(`[data-chat-id="${CSS.escape(chat.id)}"]`)?.focus();
  } finally { renameSave.disabled = $('cancel-chat-rename').disabled = false; }
}, 'rename-error');
renameDialog.onsubmit = event => { event.preventDefault(); void saveChatName(); };
renameDialog.oncancel = event => { if (renameSave.disabled) event.preventDefault(); };
$('cancel-chat-rename').onclick = () => renameDialog.close();

async function refresh() {
  const previous = $('connection').value; state = await api('/api/host/state');
  const retained = new Set([...state.chats, ...state.trash].map(chat => chat.id));
  if (currentWorkspace) retained.add(currentWorkspace.id);
  if (sendingWorkspace) retained.add(sendingWorkspace.id);
  for (const id of workspaces.keys()) if (!retained.has(id)) workspaces.delete(id);
  $('connection').replaceChildren();
  if (state.environmentCredential) $('connection').add(new Option(state.configCredential ? 'OpenAI · .pannrum' : 'OpenAI · environment', 'environment'));
  for (const p of state.profiles) $('connection').add(new Option(p.name, p.id));
  $('connection').add(new Option('Simulated chat', 'simulated'));
  if ([...$('connection').options].some(option => option.value === previous)) $('connection').value = previous;
  $('mode').value = state.mode; $('plugin-list').replaceChildren();
  for (const plugin of state.plugins) {
    const button = document.createElement('button'); button.textContent = plugin.name + (plugin.enabled ? '' : ' · disabled'); button.disabled = !plugin.enabled; button.title = plugin.error ?? ''; button.onclick = guarded(() => { if (!running) return openPlugin(currentWorkspace, plugin.id); }); $('plugin-list').append(button);
  }
  renderHistory();
}

async function configureFileWorkspaces() {
  try {
    fileWorkspaces = await api('/api/host/file-workspaces');
    workspaceUi = await import('./workspace-ui.js');
    $('file-workspaces-button').hidden = false;
    renderFileWorkspaces();
  } catch { fileWorkspaces = undefined; }
}

function renderFileWorkspaces() {
  const picker = $('file-workspace-select');
  picker.replaceChildren(...fileWorkspaces.entries.map(entry => new Option(entry.name, entry.id)));
  picker.value = fileWorkspaces.active;
  const active = fileWorkspaces.entries.find(entry => entry.id === fileWorkspaces.active);
  $('file-workspace-location').textContent = active.root;
  $('file-workspaces-button').title = active.root;
}

$('file-workspaces-button').onclick = () => $('file-workspaces').showModal();
$('file-workspace-done').onclick = () => $('file-workspaces').close();
for (const action of ['register', 'create']) $('file-workspace-' + action).onclick = guarded(async () => {
  fileWorkspaces = await api('/api/host/file-workspaces', { action, folder: $('file-workspace-folder').value.trim() });
  renderFileWorkspaces();
}, 'file-workspace-error');
$('file-workspace-select').onchange = guarded(async event => {
  const id = event.target.value;
  if (id === fileWorkspaces.active) return;
  event.target.value = fileWorkspaces.active;
  if (running || currentWorkspace?.view?.restorePending) throw Error('Wait for the current operation to finish.');
  if ([...workspaces.values()].some(workspace => workspace.view?.workspaceBound) &&
      !window.confirm('Close the workspace editor and switch? Cancel to save any changes first.')) return;
  for (const workspace of workspaces.values()) {
    workspace.request++;
    workspace.opening = undefined;
    if (!workspace.view?.workspaceBound) continue;
    workspace.active = null;
    await retireView(workspace);
  }
  fileWorkspaces = await api('/api/host/file-workspaces', { action: 'select', id });
  renderFileWorkspaces();
  syncWorkspace();
}, 'file-workspace-error');

function fileOperation(view, operation, args) {
  if (!view.fileScope || view.fileScope !== fileWorkspaces?.active || currentWorkspace?.view !== view) {
    throw Error('The editor’s workspace has closed.');
  }
  const { path, data, revision, name } = args ?? {};
  return api('/api/host/workspace-files', { workspaceId: view.fileScope, operation, path, data, revision, name });
}

async function openWorkspacePath(workspace, path) {
  const format = workspaceUi.editorFormat(path);
  const known = { canvaswork: [workshopId], docx: ['docx-editor', 'pannrum-docx', 'docx'], xlsx: ['xlsx-editor'], pdf: ['pdf-viewer'] };
  const id = known[format].find(id => state.plugins.some(plugin => plugin.id === id && plugin.enabled));
  if (!id) throw Error(`Install and enable the ${format.toUpperCase()} app first.`);
  const view = await openPlugin(workspace, id);
  if (!view?.fileScope) throw Error('This editor does not support workspace files.');
  const file = await fileOperation(view, 'read', { path });
  const result = await (await readyBridge(workspace, view)).callTool({ name: 'pannrum_open_workspace_file', arguments: file });
  if (result.isError) throw Error(result.content?.[0]?.text ?? 'The editor could not open the file.');
  view.openedFile = { path, revision: file.revision };
}

const workspaceConfiguration = configureFileWorkspaces();
function renderHistory() {
  $('history').replaceChildren();
  for (const chat of state.chats) {
    const row = document.createElement('div'), button = document.createElement('button'), remove = document.createElement('button');
    row.className = 'chat-history-row';
    button.textContent = button.title = chat.title;
    button.dataset.chatId = chat.id;
    button.onclick = guarded(() => loadChat(chat.id));
    const rename = document.createElement('button');
    rename.className = 'rename-chat';
    rename.textContent = '✎';
    rename.title = 'Rename chat';
    rename.setAttribute('aria-label', 'Rename chat: ' + chat.title);
    rename.onclick = () => openChatRename(chat);
    remove.innerHTML = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M3 6h18M9 6V4h6v2M5 6l1 14h12l1-14M10 10v6m4-6v6"/></svg>';
    remove.title = 'Delete chat';
    remove.className = 'delete-chat';
    remove.setAttribute('aria-label', 'Delete chat: ' + chat.title);
    remove.onclick = guarded(() => deleteChat(chat));
    row.append(button, rename, remove);
    $('history').append(row);
  }
  markActiveChat();
  renderTrash();
}
function renderTrash() {
  clearTimeout(trashRenderTimer);
  const now = Date.now(), bin = $('trash-chats');
  const chats = state.trash.filter(chat => chat.pending || chat.expiresAt > now);
  $('trash-count').textContent = chats.length ? '(' + chats.length + ')' : '';
  bin.replaceChildren();
  if (!chats.length) {
    const empty = document.createElement('p');
    empty.className = 'muted';
    empty.textContent = 'The Recycle Bin is empty.';
    bin.append(empty);
    return;
  }
  let nextExpiry = Infinity;
  for (const chat of chats) {
    const row = document.createElement('div'), title = document.createElement('span'), undo = document.createElement('button');
    row.className = 'chat-history-row';
    title.textContent = title.title = chat.title;
    undo.textContent = 'Undo';
    undo.setAttribute('aria-label', 'Undo deletion of ' + chat.title);
    undo.disabled = !!chat.pending;
    undo.onclick = guarded(() => restoreChat(chat.id, undo));
    row.append(title, undo);
    bin.append(row);
    if (!chat.pending) nextExpiry = Math.min(nextExpiry, chat.expiresAt);
  }
  if (Number.isFinite(nextExpiry)) trashRenderTimer = setTimeout(renderTrash, nextExpiry - now);
}
function appDisplayMode() {
  return workspaceLayout.mode === 'inline' ? 'inline' : 'fullscreen';
}
function display(mode) {
  const view = currentWorkspace?.view;
  workspaceLayout.set(mode, view?.iframe.title ?? currentWorkspace?.opening?.title ?? currentWorkspace?.codeModeStatus?.title);
  view?.bridge.setHostContext({ displayMode: appDisplayMode(), availableDisplayModes: ['inline', 'fullscreen'] });
  $('layout').dispatchEvent(new Event('layoutchange'));
}
function updateAppStatus() {
  const workspace = currentWorkspace;
  const view = workspace?.view;
  const loading = workspace?.opening || view?.initializing;
  const text = loading ? 'Initializing…' : view?.loadError ?? workspace?.codeModeStatus?.message;
  const status = $('app-status');
  status.hidden = !text;
  status.classList.toggle('working', !loading && !view?.loadError && Boolean(view));
  status.querySelector('.app-spinner').hidden = Boolean(view?.loadError && !loading);
  if ($('app-status-text').textContent !== (text ?? '')) $('app-status-text').textContent = text ?? '';
}
function syncWorkspace() {
  for (const iframe of $('app-container').querySelectorAll('iframe')) iframe.hidden = iframe !== currentWorkspace?.view?.iframe;
  const view = currentWorkspace?.view;
  const title = view?.iframe.title;
  $('chat-context').textContent = title ?? 'Local workspace';
  display(view ? workspaceLayout.mode : 'inline');
  updateAppStatus();
  updateComposer();
}
async function captureWorkspace(view) {
  if (!view?.supportsWorkspace || !view.initialized || view.restorePending) return;
  try {
    const result = await view.bridge.callTool({ name: 'pannrum_save_workspace', arguments: {} }, { timeout: 8000 });
    if (!result.isError && result.structuredContent) view.record.snapshot = result.structuredContent;
  } catch { /* Keep the last snapshot if the frame was disconnected. */ }
}
async function retireView(workspace) {
  const view = workspace.view;
  if (!view) {
    if (workspace.retiring) return workspace.retiring;
    return rememberWorkspace(workspace);
  }
  workspace.view = undefined;
  view.iframe.hidden = true;
  if (workspace === currentWorkspace) syncWorkspace();
  const retiring = (async () => {
    clearTimeout(view.initializationTimer);
    await captureWorkspace(view);
    view.editor?.close();
    view.editor?.remove();
    view.resize?.disconnect();
    await view.bridge.close().catch(() => {});
    view.iframe.remove();
    await rememberWorkspace(workspace);
  })();
  workspace.retiring = retiring;
  try { await retiring; }
  finally { if (workspace.retiring === retiring) workspace.retiring = undefined; }
}
async function closeApp() {
  const workspace = currentWorkspace;
  workspace.request++;
  workspace.opening = undefined;
  workspace.active = null;
  await retireView(workspace);
  if (workspace === currentWorkspace) syncWorkspace();
}
async function openPlugin(workspace, id, resultEvent, appTool) {
  await workspaceConfiguration;
  const current = workspace.view;
  const requestedUri = resultEvent?.resourceUri ?? appTool?.resourceUri;
  if (current?.id === id && (!requestedUri || current.record.resourceUri === requestedUri)) {
    if (resultEvent) {
      Object.assign(current.record, { tool: resultEvent.name, args: resultEvent.arguments, result: resultEvent.result });
      await (await readyBridge(workspace, current)).sendToolResult(resultEvent.result);
    }
    return current;
  }
  const request = ++workspace.request;
  const saved = workspace.apps.get(id);
  const tool = resultEvent?.name ?? (appTool?.resourceUri ? appTool.name : saved?.tool);
  const title = state.plugins.find(plugin => plugin.id === id)?.name ?? id;
  workspace.opening = { title, request };
  if (workspace === currentWorkspace) syncWorkspace();
  let opened, resource;
  try {
    opened = await api('/api/host/plugin/open', { id, toolName: tool, chatId: workspace.id });
    resource = opened.resource.contents.find(c => c.mimeType === 'text/html;profile=mcp-app' && typeof c.text === 'string');
    if (!resource) throw Error('This plugin returned no MCP App HTML.');
  } catch (error) {
    if (workspace.opening?.request === request) workspace.opening = undefined;
    if (workspace === currentWorkspace) syncWorkspace();
    throw error;
  }
  if (request !== workspace.request) return;
  const brokerState = opened.brokerState === true || resource._meta?.['io.pannrum.brokerState'] === true;
  const supportsWorkspace = !brokerState && (id === workshopId || resource._meta?.['pannrum/workspace'] === true);
  await retireView(workspace);
  if (request !== workspace.request) return;

  // The broker flag is kept in memory. A saved workspace can supply the opener only.
  const fileFormat = resource._meta?.['io.pannrum.workspaceFiles'];
  const fileScope = workspaceUi && ['canvaswork', 'docx', 'xlsx', 'pdf'].includes(fileFormat) ? fileWorkspaces.active : undefined;
  const workspaceBound = fileScope ?? (resource._meta?.['io.pannrum.workspaceContext'] ? fileWorkspaces?.active : undefined);
  const staleFileScope = workspaceBound && saved && (saved.fileScope ?? 'default') !== workspaceBound;
  const cached = (brokerState && !saved?.brokerState) || staleFileScope ? undefined : saved;
  const record = {
    ...cached, tool: opened.tool, resourceUri: resource.uri, brokerState, fileScope: workspaceBound,
    args: resultEvent?.arguments ?? cached?.args ?? opened.arguments ?? {},
    result: resultEvent?.result ?? cached?.result ?? opened.result
  };
  if (!resultEvent && id === workshopId && saved?.resourceUri && saved.resourceUri !== resource.uri) delete record.result;
  workspace.apps.set(id, record);
  workspace.active = id;
  const iframe = document.createElement('iframe');
  iframe.title = title;
  iframe.setAttribute('sandbox', id === workshopId ? 'allow-scripts allow-downloads' : 'allow-scripts');
  const resourceDomains = resource._meta?.ui?.csp?.resourceDomains;
  const mediaDomains = Array.isArray(resourceDomains) ? resourceDomains.flatMap(value => {
    try {
      const url = new URL(value);
      if (url.protocol === 'https:' && (value === url.origin || value === url.origin + '/')) return [url.origin];
    } catch {}
    return [];
  }) : [];
  const mediaSources = ['data:', 'blob:', ...mediaDomains].join(' ');
  const csp = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; media-src ${mediaSources}; connect-src 'none'; frame-src 'none'; form-action 'none'">`;
  const html = /<head(?:\s[^>]*)?>/i.test(resource.text) ? resource.text.replace(/<head(?:\s[^>]*)?>/i, match => match + csp) : '<head>' + csp + '</head>' + resource.text;
  $('app-container').append(iframe);
  const size = () => ({ width: iframe.clientWidth, height: iframe.clientHeight });
  const bridge = new AppBridge(null, { name: 'Pannrum', version: '0.1.0' }, {
    serverTools: {}, updateModelContext: {}, message: { text: {} }, openLinks: {}, logging: {},
    ...((id !== workshopId || fileScope) && { downloadFile: {} }),
    experimental: { 'pannrum/close-plugin': {}, ...(fileScope && { 'io.pannrum.workspaceFiles': {} }) }
  }, { hostContext: { displayMode: 'inline', availableDisplayModes: ['inline', 'fullscreen'], containerDimensions: size(), theme: 'light', locale: navigator.language } });
  let initialized;
  const ready = new Promise(resolve => { initialized = resolve; });
  const view = { id, record, iframe, bridge, ready, supportsWorkspace, fileScope, workspaceBound,
    initialized: false, initializing: true, restorePending: supportsWorkspace && Boolean(record.snapshot) };
  workspace.opening = undefined;
  workspace.view = view;
  if (workspace === currentWorkspace) syncWorkspace();

  bridge.oncalltool = async params => {
    if (params.name === 'pannrum_save_workspace_file' && fileScope) {
      const { filename, data } = params.arguments ?? {};
      view.usesWorkspaceSaveTool = true;
      const saved = await workspaceUi.saveWorkspaceFile({ filename, data, opened: view.openedFile,
        fileOperation: (operation, args) => fileOperation(view, operation, args) });
      if (saved) view.openedFile = saved;
      return { content: [], structuredContent: { saved: Boolean(saved) } };
    }
    const fileTool = /^pannrum_workspace_(list|read|write|append)$/.exec(params.name)?.[1];
    if (fileTool && fileScope) return { content: [], structuredContent: await fileOperation(view, fileTool, params.arguments) };
    if (params.name === 'pannrum_pick_workspace_file' && fileScope) {
      const selection = await workspaceUi.pickWorkspaceFile({ list: path => fileOperation(view, 'list', { path }),
        createFolder: (path, name) => fileOperation(view, 'createFolder', { path, name }),
        accepts: name => workspaceUi.editorFormat(name) === fileFormat });
      const file = selection && await fileOperation(view, 'read', selection);
      return { content: [], ...(file && { structuredContent: file }) };
    }
    if (params.name === 'pannrum_workspace_file_opened' && fileScope) {
      const { path, revision } = params.arguments ?? {};
      if (workspace.view === view && typeof path === 'string' && typeof revision === 'string') view.openedFile = { path, revision };
      return { content: [] };
    }
    if (params.name !== 'pannrum_close_plugin')
      return api('/api/host/tool', { id, name: params.name, arguments: params.arguments ?? {}, chatId: workspace.id });
    const isCurrent = () => workspace === currentWorkspace && workspace.view === view;
    if (!isCurrent() || running || view.restorePending)
      throw Error('Wait for the current operation to finish before closing this plugin.');
    // Acknowledge the request before closing its message channel.
    setTimeout(guarded(() => { if (isCurrent()) return closeApp(); }), 0);
    return { content: [] };
  };
  bridge.onupdatemodelcontext = async value => {
    if (JSON.stringify(value).length > 24000) throw Error('The plugin context is too large.');
    if (workspace.view === view) record.context = value;
    return {};
  };
  bridge.onrequestdisplaymode = async ({ mode }) => {
    if (workspace !== currentWorkspace || workspace.view !== view) return { mode: 'inline' };
    // The host's Full view control owns window fullscreen. The MCP fullscreen mode maps to the side dock.
    display(mode === 'fullscreen' || workspaceLayout.mode === 'full' ? 'side' : 'inline');
    return { mode: appDisplayMode() };
  };
  bridge.onmessage = async ({ content }) => {
    if (workspace === currentWorkspace && workspace.view === view) {
      messageInput.value = content.filter(c => c.type === 'text').map(c => c.text).join('\n');
      if (!running) await send();
    }
    return {};
  };
  if (id !== workshopId || fileScope) bridge.ondownloadfile = async ({ contents }) => {
    const [item] = contents;
    const resource = item?.resource;
    const legacySave = fileScope && !view.usesWorkspaceSaveTool && resource?._meta?.['io.pannrum.downloadCopy'] !== true;
    if (workspace !== currentWorkspace || workspace.view !== view || (!legacySave && !navigator.userActivation.isActive))
      throw Error('Use the download button in the active plugin.');
    const filename = /^file:\/\/\/([^/?#]+)$/.exec(resource?.uri ?? '')?.[1];
    if (contents.length !== 1 || item?.type !== 'resource' || !filename ||
        typeof resource.blob !== 'string' || resource.blob.length > 32_000_000)
      throw Error('The plugin must provide a single embedded file below 24 MB.');
    const name = decodeURIComponent(filename).replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').trim();
    if (!name || name === '.' || name === '..') throw Error('The plugin provided an invalid filename.');
    if (legacySave) {
      const saved = await workspaceUi.saveWorkspaceFile({ filename: name, data: resource.blob, opened: view.openedFile,
        fileOperation: (operation, args) => fileOperation(view, operation, args) });
      if (!saved) throw Error('Save cancelled.');
      view.openedFile = saved;
      return {};
    }
    const bytes = Uint8Array.fromBase64(resource.blob);
    const url = URL.createObjectURL(new Blob([bytes], { type: 'application/octet-stream' }));
    const link = document.createElement('a');
    link.href = url; link.download = name;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
    return {};
  };
  bridge.onopenlink = async ({ url }) => {
    if (workspace !== currentWorkspace || workspace.view !== view) throw Error('Open the corresponding chat to see this editor.');
    const target = new URL(url); if (target.protocol !== 'http:' || target.hostname !== '127.0.0.1') throw Error('This local host opens only local plugin editor links.');
    // Some local plugins provide a dedicated editor.
    view.editor?.close();
    view.editor?.remove();
    const dialog = document.createElement('dialog');
    view.editor = dialog; dialog.style.cssText = 'width:96vw;max-width:none;height:94vh;padding:12px;';
    const close = document.createElement('button'); close.textContent = 'Close editor'; close.onclick = () => { dialog.close(); dialog.remove(); };
    const editor = document.createElement('iframe'); editor.title = 'Offline plugin editor'; editor.style.cssText = 'display:block;width:100%;height:calc(100% - 42px);border:0;margin-top:8px'; editor.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-downloads'); editor.src = target.href;
    dialog.append(close, editor); document.body.append(dialog); dialog.showModal(); return {};
  };
  bridge.oninitialized = async () => {
    if (workspace.view !== view) { initialized(); return; }
    clearTimeout(view.initializationTimer);
    view.loadError = undefined;
    view.resize = new ResizeObserver(() => bridge.setHostContext({ containerDimensions: size() }));
    view.resize.observe(iframe);
    view.initialized = true;
    try {
      await bridge.sendToolInput({ arguments: record.args });
      if (record.result) await bridge.sendToolResult(record.result);
      if (view.restorePending) {
        const restored = await bridge.callTool({ name: 'pannrum_restore_workspace', arguments: { snapshot: record.snapshot } }, { timeout: 8000 });
        if (restored.isError) throw Error('The saved plugin workspace could not be restored.');
      }
    } catch (error) {
      if (workspace === currentWorkspace && workspace.view === view) $('error').textContent = error.message;
    } finally {
      view.restorePending = false;
      view.initializing = false;
      if (workspace === currentWorkspace && workspace.view === view) {
        updateAppStatus();
        updateComposer();
      }
      initialized();
    }
  };
  try {
    await bridge.connect(new PostMessageTransport(iframe.contentWindow, iframe.contentWindow));
    if (workspace.view !== view) return;
    view.initializationTimer = setTimeout(() => {
      if (workspace.view !== view || view.initialized) return;
      view.initializing = false;
      view.loadError = 'The plugin did not finish initializing.';
      if (workspace === currentWorkspace) updateAppStatus();
    }, 15_000);
    iframe.srcdoc = html;
    await rememberWorkspace(workspace);
    return view;
  } catch (error) {
    if (workspace.view === view) await retireView(workspace);
    throw error;
  }
}
async function readyBridge(workspace, view = workspace.view) {
  if (!view) throw Error('The plugin view is unavailable.');
  let timer;
  try {
    await Promise.race([view.ready, new Promise((_, reject) => {
      timer = setTimeout(() => reject(Error('The plugin app could not connect.')), 8000);
    })]);
  } finally { clearTimeout(timer); }
  if (workspace.view !== view || !view.initialized) throw Error('The plugin view is unavailable.');
  return view.bridge;
}
async function callAppTool(workspace, value, codeModeViews) {
  let result, transportError = false;
  try {
    let view;
    if (!value.codeModeOpener) view = await openPlugin(workspace, value.pluginId, undefined, value);
    else if (value.name === 'pannrum_codemode_begin') {
      view = await openPlugin(workspace, value.pluginId, undefined, { ...value, name: value.codeModeOpener });
      if (view) codeModeViews.set(value.arguments.runId, view);
    } else {
      view = codeModeViews.get(value.arguments.runId);
      if (view !== workspace.view || view?.id !== value.pluginId) throw Error('The Code Mode editor session has closed.');
    }
    const activeBridge = await readyBridge(workspace, view);
    result = await activeBridge.callTool({ name: value.name, arguments: value.arguments }, { timeout: 8000 });
  } catch (error) {
    result = { isError: true, content: [{ type: 'text', text: error.message }] };
    transportError = Boolean(value.codeModeOpener);
  }
  try { await api('/api/host/chat/app-result', { requestId: value.requestId, result, transportError }); }
  catch (error) { if (!value.codeModeOpener) throw error; }
}
async function send() {
  if (running || deleting || currentWorkspace?.view?.restorePending || !messageInput.value.trim()) return;
  closePluginPicker();
  const workspace = currentWorkspace;
  sendingWorkspace = workspace;
  const sendingChat = workspace.id;
  const message = $('message').value.trim(); $('message').value = ''; running = true; updateComposer(); $('plugins-button').disabled = true; $('error').textContent = '';
  $('messages').querySelector('.welcome')?.remove(); bubble('user', message); const answer = bubble('assistant', '');
  let tokens = {}, stage = $('connection').value === 'simulated' ? 'Preparing simulated reply' : 'Preparing request', started = performance.now(), done = false;
  $('query').hidden = false;
  const tick = () => { $('query').textContent = sendingChat !== chatId ? 'Finishing a reply in another chat…' : `${stage} · ${((performance.now() - started) / 1000).toFixed(1)}s${tokens.estimatedInputTokens ? ` · Estimated input ${tokens.estimatedInputTokens.toLocaleString()} / output ${tokens.estimatedOutputTokens.toLocaleString()} tokens` : ''}`; };
  tick(); const timer = setInterval(tick, 250);
  try {
    await workspaceConfiguration;
    const path = workspaceUi?.workspaceOpenCommand(message);
    if (path) {
      await openWorkspacePath(workspace, path);
      const { reply } = await api('/api/host/history/local-open', { id: sendingChat, message, workspacePath: path });
      workspace.persisted = true;
      answer.content.textContent = reply;
      return;
    }
    const defaultPlugin = [workspace.active, workshopId].find(id => state.plugins.some(plugin => plugin.id === id && plugin.enabled));
    const enabled = defaultPlugin ? [defaultPlugin] : [];
    const mentioned = findPluginCommand(message, () => state.plugins)?.plugin;
    const selected = mentioned ?? state.plugins.find(plugin => plugin.id === defaultPlugin);
    if (selected?.enabled && selected.codeModeRequired) {
      workspace.codeModeStatus = { title: selected.name, message: 'Preparing' };
      if (workspace === currentWorkspace) syncWorkspace();
    }
    if (mentioned?.enabled && (mentioned.openTool || mentioned.codeModeRequired)) await openPlugin(workspace, mentioned.id);
    const contextIds = mentioned?.enabled ? [mentioned.id] : enabled;
    const uiContext = Object.fromEntries(contextIds.filter(id => workspace.apps.get(id)?.context)
      .map(id => [id, workspace.apps.get(id).context]));
    const response = await fetch('/api/host/chat', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chatId: sendingChat, message, pluginIds: enabled, skillIds: [...workspace.skills].filter(id => enabled.includes(id.split('/')[0])), profileId: $('connection').value || undefined, mode: $('mode').value, uiContext }) });
    if (!response.ok) { const failure = await response.json(); throw Error(failure.message); }
    const reader = response.body.getReader(), decoder = new TextDecoder(), codeModeViews = new Map(); let buffer = '';
    const event = async value => {
      if (value.type === 'estimate') tokens = value;
      if (value.type === 'status') {
        stage = value.message; tick();
        if (workspace.codeModeStatus && value.message === 'Committing workflow changes…') {
          workspace.codeModeStatus.message = stage;
          if (workspace === currentWorkspace) updateAppStatus();
        }
      }
      if (value.type === 'delta') answer.content.textContent += value.text;
      if (value.type === 'tool') {
        stage = `Using ${value.pluginId}: ${value.name}`;
        toolActivity(value, answer.item);
        if (workspace.codeModeStatus && typeof value.source === 'string') {
          workspace.codeModeStatus.message = 'Processing';
          if (workspace === currentWorkspace) updateAppStatus();
        }
      }
      if (value.type === 'app-tool') await callAppTool(workspace, value, codeModeViews);
      if (value.type === 'tool-result' && !value.app) {
        const record = value.workflowCommit && workspace.apps.get(value.pluginId);
        if (record && value.result.structuredContent?.run) record.result = value.result;
        if (value.resourceUri) await openPlugin(workspace, value.pluginId, value);
        else if (workspace.view?.id === value.pluginId) {
          workspace.view.record.result = value.result;
          await workspace.view.bridge.sendToolResult(value.result);
        }
      }
      if (value.type === 'tool-error' && sendingChat === chatId) $('error').textContent = value.message;
      if (value.type === 'error') throw Error(value.message);
      if (value.type === 'done') { done = true; workspace.persisted = true; answer.content.textContent = value.reply; answer.item.append(querySummary(value.query)); }
    };
    while (true) { const chunk = await reader.read(); if (chunk.done) break; buffer += decoder.decode(chunk.value, { stream: true }); let at; while ((at = buffer.indexOf('\n')) >= 0) { const line = buffer.slice(0, at); buffer = buffer.slice(at + 1); if (line) await event(JSON.parse(line)); } }
    if (!done) throw Error('The chat response ended early. Review any completed plugin actions before retrying.');
  } catch (error) { if (sendingChat === chatId) $('error').textContent = error.message; answer.item.classList.add('message-error'); if (!answer.content.textContent) answer.content.textContent = 'The request did not complete.'; }
  finally {
    clearInterval(timer);
    workspace.codeModeStatus = undefined;
    if (workspace === currentWorkspace) syncWorkspace();
    $('query').textContent = '';
    $('query').hidden = true;
    if (workspace !== currentWorkspace) await retireView(workspace);
    else {
      await captureWorkspace(workspace.view);
      await rememberWorkspace(workspace);
    }
    sendingWorkspace = undefined;
    running = false;
    updateComposer();
    $('plugins-button').disabled = false;
    await refresh();
  }
}
$('composer').onsubmit = event => { event.preventDefault(); void send(); };
messageInput.oninput = event => {
  updateComposer();
  if (!event.isComposing) updatePluginPicker();
};
messageInput.oncompositionend = updatePluginPicker;
messageInput.onclick = updatePluginPicker;
messageInput.onblur = closePluginPicker;
pluginPicker.onmousedown = event => event.preventDefault();
messageInput.onkeydown = event => {
  if (event.isComposing) return;
  if (mention && !event.shiftKey) {
    if (event.key === 'Escape') { event.preventDefault(); closePluginPicker(); return; }
    if (event.key === 'Enter' || event.key === 'Tab') {
      event.preventDefault(); choosePlugin(mention.plugins[activeOption].id); return;
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const { length } = mention.plugins;
      highlightPlugin((activeOption + (event.key === 'ArrowDown' ? 1 : length - 1)) % length);
      return;
    }
  }
  if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); void send(); }
};
messageInput.onkeyup = event => {
  if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) updatePluginPicker();
};
$('new-chat').onclick = guarded(createChat);
const logsDialog = $('logs-dialog');
async function refreshLogs() {
  const refresh = $('refresh-logs'), status = $('logs-status'), content = $('logs-content');
  refresh.disabled = true;
  status.textContent = 'Loading recent logs…';
  try {
    const { entries } = await api('/api/host/logs');
    content.textContent = entries.map(entry => {
      const label = [entry.kind, entry.pluginId, entry.tool, entry.status && 'HTTP ' + entry.status,
        entry.code, entry.phase, entry.operation, entry.requestId].filter(Boolean).join(' · ');
      return [new Date(entry.at).toLocaleString() + '  ' + label, entry.message,
        entry.detail !== entry.message ? entry.detail : '', entry.runId && 'Run ' + entry.runId].filter(Boolean).join('\n');
    }).join('\n\n');
    content.hidden = !entries.length;
    status.textContent = entries.length ? '' : 'No log entries yet.';
    content.scrollTop = content.scrollHeight;
  } catch (error) {
    status.textContent = error.message;
  } finally { refresh.disabled = false; }
}
$('logs-button').onclick = () => { logsDialog.showModal(); void refreshLogs(); };
$('refresh-logs').onclick = refreshLogs;
$('mode').onchange = guarded(() => api('/api/host/mode', { mode: $('mode').value }));
const openAIEndpoint = 'https://api.openai.com/v1/responses';
const defaultModel = 'gpt-6-luna';
let azureSubscription, foundryResources = [], foundryRequest = 0;

function closeFoundryPicker() {
  foundryRequest++;
  $('foundry-picker').hidden = true;
  $('browse-foundry').setAttribute('aria-expanded', 'false');
}
function updateAuthFields() {
  const azure = $('auth').value === 'azure-cli';
  $('credential-field').hidden = azure;
  $('azure-auth-note').hidden = !azure;
  $('endpoint').placeholder = azure ? 'https://your-resource.services.ai.azure.com' : openAIEndpoint;
}
function editProfile(id) {
  const p = state.profiles.find(p => p.id === id);
  $('profile-name').value = p?.name ?? '';
  $('endpoint').value = p?.endpoint ?? openAIEndpoint;
  $('model').value = p?.model ?? defaultModel;
  $('auth').value = p?.authHeader ?? 'Authorization';
  $('effort').value = p?.effort ?? 'none';
  $('tier').value = p?.tier ?? 'default';
  $('credential').value = $('profile-error').textContent = '';
  azureSubscription = p?.azureSubscription;
  closeFoundryPicker();
  updateAuthFields();
}
function changeAuth() {
  if ($('auth').value === 'azure-cli') {
    if ($('endpoint').value === openAIEndpoint) $('endpoint').value = '';
    if (!$('endpoint').value && $('model').value === defaultModel) $('model').value = '';
  } else closeFoundryPicker();
  updateAuthFields();
}
function foundryOptions(id, label, options = []) {
  $(id).replaceChildren(new Option(label, ''), ...options);
  $(id).disabled = !options.length;
}
async function foundryLookup(route, query, loading, render) {
  const request = ++foundryRequest, status = $('foundry-status');
  status.textContent = loading;
  try {
    const rows = await api('/api/host/azure/' + route + '?' + new URLSearchParams(query));
    if (request !== foundryRequest) return;
    const message = render(rows);
    if (request === foundryRequest) status.textContent = message;
  } catch (error) {
    if (request === foundryRequest) status.textContent = error.message;
  }
}
function loadFoundryResources() {
  const subscription = $('foundry-subscription').value;
  foundryResources = [];
  foundryOptions('foundry-resource', 'Choose a resource');
  loadFoundryDeployments();
  if (!subscription) return;
  void foundryLookup('resources', { subscription }, 'Looking for Foundry resources…', resources => {
    foundryResources = resources;
    foundryOptions('foundry-resource', 'Choose a resource', resources.map((resource, index) =>
      new Option([resource.name, resource.group, resource.location].filter(Boolean).join(' · '), index)));
    return resources.length ? '' : 'No Foundry or Azure OpenAI resources were found in this subscription.';
  });
}
function loadFoundryDeployments() {
  foundryOptions('foundry-deployment', 'Choose a deployment');
  $('use-deployment').disabled = true;
  const resource = foundryResources[$('foundry-resource').value];
  if (!resource) { foundryRequest++; $('foundry-status').textContent = ''; return; }
  const subscription = $('foundry-subscription').value;
  void foundryLookup('deployments', { subscription, group: resource.group, name: resource.name }, 'Looking for model deployments…', deployments => {
    foundryOptions('foundry-deployment', 'Choose a deployment', deployments.map(deployment =>
      new Option(deployment.model && deployment.model !== deployment.name ? deployment.name + ' · ' + deployment.model : deployment.name, deployment.name)));
    return deployments.length ? '' : 'No ready model deployments were found in this resource.';
  });
}
$('browse-foundry').onclick = () => {
  if (!$('foundry-picker').hidden) { closeFoundryPicker(); return; }
  $('foundry-picker').hidden = false;
  $('browse-foundry').setAttribute('aria-expanded', 'true');
  foundryOptions('foundry-subscription', 'Choose a subscription');
  loadFoundryResources();
  void foundryLookup('subscriptions', {}, 'Looking for Azure subscriptions…', subscriptions => {
    foundryOptions('foundry-subscription', 'Choose a subscription', subscriptions.map(({ name, id }) => new Option(name, id)));
    const preferred = subscriptions.find(subscription => subscription.id === azureSubscription) ??
      subscriptions.find(subscription => subscription.isDefault) ?? subscriptions[0];
    if (preferred) {
      $('foundry-subscription').value = preferred.id;
      loadFoundryResources();
    }
    return subscriptions.length ? '' : 'No enabled Azure subscriptions were found. Check your account or run az login.';
  });
};
$('foundry-subscription').onchange = loadFoundryResources;
$('foundry-resource').onchange = loadFoundryDeployments;
$('foundry-deployment').onchange = () => { $('use-deployment').disabled = !$('foundry-deployment').value; };
$('use-deployment').onclick = () => {
  const resource = foundryResources[$('foundry-resource').value], model = $('foundry-deployment').value;
  azureSubscription = $('foundry-subscription').value;
  $('auth').value = 'azure-cli';
  $('endpoint').value = resource.endpoint;
  $('model').value = model;
  if (!$('profile-name').value.trim()) $('profile-name').value = resource.name + ' / ' + model;
  updateAuthFields();
  closeFoundryPicker();
  $('endpoint').focus();
};
$('endpoint').oninput = () => { azureSubscription = undefined; };
$('auth').onchange = changeAuth;
$('settings-button').onclick = () => { $('edit-profile').replaceChildren(new Option('New connection', '')); for (const p of state.profiles) $('edit-profile').add(new Option(p.name, p.id)); editProfile(''); $('settings').showModal(); };
$('edit-profile').onchange = () => editProfile($('edit-profile').value);
$('settings').onclose = closeFoundryPicker;
$('close-settings').onclick = () => $('settings').close();
$('profile-form').onsubmit = guarded(async event => {
  event.preventDefault();
  const saved = await api('/api/host/profile', {
    id: $('edit-profile').value || undefined, name: $('profile-name').value, endpoint: $('endpoint').value.trim(),
    model: $('model').value, authHeader: $('auth').value, effort: $('effort').value, tier: $('tier').value,
    credential: $('credential-field').hidden ? undefined : $('credential').value, azureSubscription
  });
  $('credential').value = '';
  $('settings').close();
  await refresh();
  $('connection').value = saved.id;
}, 'profile-error');
$('remove-profile').onclick = guarded(async () => { if ($('edit-profile').value) await api('/api/host/profile/remove', { id: $('edit-profile').value }); $('settings').close(); await refresh(); }, 'profile-error');
function pluginSettings() {
  $('plugin-settings').replaceChildren();
  const workspace = currentWorkspace;
  for (const plugin of state.plugins) {
    const section = document.createElement('div'); section.className = 'plugin-setting'; const label = document.createElement('label'), checkbox = document.createElement('input'); checkbox.type = 'checkbox'; checkbox.checked = plugin.enabled;
    checkbox.onchange = guarded(async () => {
      await api('/api/host/plugins/change', { id: plugin.id, enabled: checkbox.checked });
      if (!checkbox.checked && currentWorkspace.active === plugin.id) await closeApp();
      await refresh();
      pluginSettings();
    });
    label.append(checkbox, `${plugin.name} · ${plugin.version} · ${plugin.author}`); section.append(label);
    if (plugin.codeModeRequired) {
      const requirement = document.createElement('p');
      requirement.className = 'plugin-requirement';
      requirement.textContent = 'Requires Code Mode';
      section.append(requirement);
    }
    if (plugin.codeModeError) {
      const error = document.createElement('p');
      error.className = 'settings-error';
      error.textContent = plugin.codeModeError;
      section.append(error);
    }
    for (const skill of plugin.skills) {
      const label = document.createElement('label'), check = document.createElement('input');
      const id = `${plugin.id}/${skill.name}`;
      label.className = 'skill';
      check.type = 'checkbox';
      check.checked = workspace.skills.has(id);
      check.disabled = !plugin.enabled;
      check.onchange = () => {
        if (check.checked) workspace.skills.add(id); else workspace.skills.delete(id);
        void rememberWorkspace(workspace);
      };
      label.append(check, skill.name + ' — ' + skill.description);
      section.append(label);
    }
    if (!plugin.bundled) { const remove = document.createElement('button'); remove.textContent = 'Remove plugin'; remove.onclick = guarded(async () => { await api('/api/host/plugins/change', { id: plugin.id, remove: true }); if (currentWorkspace.active === plugin.id) await closeApp(); await refresh(); pluginSettings(); }); section.append(remove); }
    $('plugin-settings').append(section);
  }
}
$('plugins-button').onclick = () => { pluginSettings(); $('plugins').showModal(); };
$('close-plugins').onclick = () => $('plugins').close();
function confirmCodeModeInstall(plugin) {
  const dialog = $('code-mode-warning'), compatibility = $('code-mode-compatibility');
  $('code-mode-description').textContent = plugin.name + ' uses Pannrum’s bundled Code Mode sandbox to run scripts that can call the plugin’s allowed MCP tools.';
  compatibility.textContent = plugin.codeModeError ?? '';
  compatibility.hidden = !plugin.codeModeError;
  dialog.returnValue = '';
  return new Promise(resolve => {
    dialog.showModal();
    dialog.addEventListener('close', () => resolve(dialog.returnValue === 'install'), { once: true });
  });
}
function confirmPluginReplacement(plugin) {
  const dialog = $('replace-plugin');
  $('replace-plugin-heading').textContent = `Replace ${plugin.name}?`;
  $('installed-plugin-version').textContent = plugin.replacement.version;
  $('new-plugin-version').textContent = plugin.version;
  $('replace-plugin-requirement').hidden = !plugin.codeModeRequired && !plugin.choices?.some(choice => choice.codeModeRequired);
  dialog.returnValue = '';
  return new Promise(resolve => {
    dialog.addEventListener('close', () => resolve(dialog.returnValue === 'replace'), { once: true });
    dialog.showModal();
  });
}
function chooseBundlePlugins(bundle) {
  const dialog = $('bundle-plugins'), list = $('bundle-plugin-choices'), install = $('install-bundle-plugins');
  $('bundle-plugin-title').textContent = bundle.replacement ? `Choose plugins for ${bundle.name}` : `Install plugins from ${bundle.name}`;
  const inputs = bundle.choices.map(plugin => {
    const input = document.createElement('input');
    input.type = 'checkbox'; input.value = plugin.id; input.disabled = plugin.unavailable;
    input.checked = !plugin.unavailable && (!bundle.replacement || plugin.installed);
    const label = document.createElement('label'); label.className = 'bundle-plugin-choice'; label.append(input);
    const details = document.createElement('span'), name = document.createElement('strong'), description = document.createElement('small');
    name.textContent = plugin.name + (plugin.unavailable ? ' · used by another bundle' : plugin.installed ? ' · installed' : '');
    description.textContent = plugin.description + (plugin.codeModeRequired ? ' Requires Windows Code Mode.' : '');
    details.append(name, description); label.append(details);
    return { input, label };
  });
  const selection = () => inputs.filter(({ input }) => !input.disabled && input.checked).map(({ input }) => input.value);
  const update = () => { install.disabled = !selection().length; };
  for (const { input } of inputs) input.onchange = update;
  list.replaceChildren(...inputs.map(({ label }) => label));
  update(); dialog.returnValue = '';
  return new Promise(resolve => {
    dialog.addEventListener('close', () => resolve(dialog.returnValue === 'install' ? selection() : undefined), { once: true });
    dialog.showModal();
  });
}
async function refreshReplacedPlugins(replaced) {
  const available = new Set(state.plugins.map(plugin => plugin.id));
  for (const workspace of workspaces.values()) {
    if (workspace.view && replaced.includes(workspace.view.id)) {
      workspace.request++;
      workspace.opening = undefined;
      await retireView(workspace);
    }
    for (const id of replaced) {
      const cached = workspace.apps.get(id);
      if (cached?.snapshot && available.has(id)) workspace.apps.set(id, { snapshot: cached.snapshot });
      else workspace.apps.delete(id);
    }
    if (replaced.includes(workspace.active) && !available.has(workspace.active)) workspace.active = null;
    await rememberWorkspace(workspace);
  }
}
$('plugin-file').onchange = async () => {
  const input = $('plugin-file'), settings = $('plugins'), error = $('plugin-install-error');
  const file = input.files[0];
  if (!file) return;
  error.hidden = true;
  input.disabled = true;
  try {
    if (file.size > 24000000) throw Error('Plugin bundles must be below 24 MB.');
    const bytes = new Uint8Array(await file.arrayBuffer());
    let binary = '';
    for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
    const payload = { bytes: btoa(binary) };
    const plugin = await api('/api/host/plugins/inspect', payload);
    if (!settings.open) return;
    if (plugin.replacement) {
      if (!(await confirmPluginReplacement(plugin)) || !settings.open) return;
      payload.replacementId = plugin.replacement.id;
    }
    if (plugin.choices?.length) {
      const available = plugin.choices.filter(choice => !choice.unavailable);
      payload.selected = plugin.replacement && available.length === 1 ? [available[0].id] : await chooseBundlePlugins(plugin);
      if (!payload.selected?.length || !settings.open) return;
    } else if (!plugin.replacement && plugin.codeModeRequired && !(await confirmCodeModeInstall(plugin))) return;
    const installed = await api('/api/host/plugins/install', payload);
    await refresh();
    if (installed.replaced?.length) await refreshReplacedPlugins(installed.replaced);
    pluginSettings();
  } catch (failure) {
    error.textContent = failure.message;
    error.hidden = false;
  } finally {
    input.value = '';
    input.disabled = false;
  }
};
function enablePanelResizing(preferences, save) {
  const layout = $('layout');
  const sidebarHandle = $('sidebar-divider');
  const chatHandle = $('chat-divider');
  const widths = { ...preferences };
  const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
  let measures, drag, saveTimer;

  function render() {
    const room = layout.clientWidth - sidebarHandle.offsetWidth - chatHandle.offsetWidth;
    if (room <= 0) return;
    const hasSidebar = sidebarHandle.offsetWidth > 0;
    const sidebarMin = 144;
    const sidebarMax = Math.max(sidebarMin, room - 590);
    const sidebarDefault = Number.parseFloat(getComputedStyle(layout).getPropertyValue('--sidebar-default'));
    const sidebar = hasSidebar ? clamp(widths.sidebar ?? sidebarDefault, sidebarMin, sidebarMax) : 0;
    const mainWidth = room - sidebar;
    const chatMin = Math.round(Math.min(270, mainWidth * 0.42));
    const chatMax = mainWidth - Math.round(Math.min(320, mainWidth * 0.5));
    const chat = clamp(Math.round(mainWidth * (widths.chat ?? 0.415)), chatMin, chatMax);
    layout.style.setProperty('--sidebar-width', sidebar + 'px');
    layout.style.setProperty('--chat-width', chat + 'px');
    measures = {
      mainWidth, sidebar: { width: sidebar, min: sidebarMin, max: sidebarMax },
      chat: { width: chat, min: chatMin, max: chatMax }
    };
    for (const [part, handle] of [['sidebar', sidebarHandle], ['chat', chatHandle]]) {
      if (!handle.offsetWidth) continue;
      const { width, min, max } = measures[part];
      handle.setAttribute('aria-valuemin', String(min));
      handle.setAttribute('aria-valuemax', String(max));
      handle.setAttribute('aria-valuenow', String(width));
      handle.setAttribute('aria-valuetext', width + ' pixels');
    }
  }

  function change(part, width) {
    const { min, max } = measures[part];
    const next = clamp(width, min, max);
    widths[part] = part === 'sidebar' ? next : next / measures.mainWidth;
    render();
  }
  function persist(delay = 0) {
    clearTimeout(saveTimer);
    if (delay) saveTimer = setTimeout(() => save({ ...widths }), delay);
    else save({ ...widths });
  }

  for (const [part, handle] of [['sidebar', sidebarHandle], ['chat', chatHandle]]) {
    handle.onpointerdown = event => {
      if (event.button !== 0 || drag || !measures) return;
      handle.focus();
      drag = { pointer: event.pointerId, start: event.clientX, width: measures[part].width };
      handle.setPointerCapture(event.pointerId);
      layout.classList.add('resizing-panels');
    };
    handle.onpointermove = event => {
      if (drag?.pointer === event.pointerId && handle.hasPointerCapture(event.pointerId))
        change(part, drag.width + event.clientX - drag.start);
    };
    handle.onlostpointercapture = event => {
      if (drag?.pointer !== event.pointerId) return;
      drag = undefined;
      layout.classList.remove('resizing-panels');
      persist();
    };
    handle.onkeydown = event => {
      if (!measures) return;
      const { width, min, max } = measures[part];
      const step = event.shiftKey ? 40 : 12;
      const next = { ArrowLeft: width - step, ArrowRight: width + step, Home: min, End: max }[event.key];
      if (typeof next !== 'number') return;
      event.preventDefault();
      change(part, next);
      persist(180);
    };
    handle.ondblclick = () => { delete widths[part]; render(); persist(); };
  }

  render();
  layout.addEventListener('layoutchange', render);
  new ResizeObserver(render).observe(layout);
}

await refresh();
enablePanelResizing(state.panelSizes, widths => { void api('/api/host/layout', widths).catch(() => {}); });
await newChat();
$('new-chat').disabled = false;
