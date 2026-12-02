import { AppBridge, PostMessageTransport } from '@modelcontextprotocol/ext-apps/app-bridge';
const $ = id => document.getElementById(id);
const api = async (url, body) => { const response = await fetch(url, body === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); const value = await response.json(); if (!response.ok) throw Error(value.message ?? 'The local operation failed.'); return value; };
const guarded = (fn, errorId = 'error') => async (...args) => { try { $(errorId).textContent = ''; return await fn(...args); } catch (error) { $(errorId).textContent = error.message; } };
let state, chatId, bridge, activePlugin, activeResource, running = false, deleting = false, historyRequest = 0;
let appResize, bridgeReady, trashRenderTimer;
let chosenPlugins = new Set(['canvas-workshop']), chosenSkills = new Set(['canvas-workshop/canvas-workshop']);
const messageInput = $('message'), pluginPicker = $('plugin-picker');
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
  messageInput.setRangeText('@pannrum ' + id + ' ', start, replaceEnd, 'end');
  closePluginPicker();
  messageInput.focus();
  updateComposer();
}
function updatePluginPicker() {
  const { value, selectionStart: cursor, selectionEnd } = messageInput;
  const match = /(^|\s)@(?:pannrum[ \t]+)?([\w-]*)$/i.exec(value.slice(0, cursor));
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
function updateComposer() { $('send').disabled = running || deleting || !$('message').value.trim(); }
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
function newChat(id = crypto.randomUUID()) {
  historyRequest++;
  chatId = id;
  $('messages').replaceChildren($('chat-welcome').content.cloneNode(true));
  clearComposer();
  markActiveChat();
}
async function createChat() {
  const button = $('new-chat');
  button.disabled = true;
  try {
    const { chat } = await api('/api/host/history/create', {});
    state.chats = [chat, ...state.chats.filter(item => item.id !== chat.id)];
    newChat(chat.id);
    renderHistory();
    if (document.body.classList.contains('fullscreen')) display('inline');
    messageInput.focus();
  } finally { button.disabled = false; }
}
async function loadChat(id) {
  if (running) return;
  const request = ++historyRequest;
  const saved = await api('/api/host/history?id=' + id);
  if (request !== historyRequest || running) return;
  chatId = id;
  clearComposer();
  if (saved.messages.length) $('messages').replaceChildren();
  else $('messages').replaceChildren($('chat-welcome').content.cloneNode(true));
  for (const message of saved.messages) bubble(message.role, message.text, message.query);
  if (saved.pluginIds) chosenPlugins = new Set(saved.pluginIds);
  if (saved.skillIds) chosenSkills = new Set(saved.skillIds);
  if (saved.profileId && [...$('connection').options].some(option => option.value === saved.profileId))
    $('connection').value = saved.profileId;
  markActiveChat();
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
    if (chat.id === chatId) newChat();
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
async function refresh() {
  const previous = $('connection').value; state = await api('/api/host/state');
  $('connection').replaceChildren();
  if (state.environmentCredential) $('connection').add(new Option(state.configCredential ? 'OpenAI · .pannrum' : 'OpenAI · environment', 'environment'));
  for (const p of state.profiles) $('connection').add(new Option(p.name, p.id));
  $('connection').add(new Option('Simulated chat', 'simulated'));
  if ([...$('connection').options].some(option => option.value === previous)) $('connection').value = previous;
  $('mode').value = state.mode; $('plugin-list').replaceChildren();
  for (const plugin of state.plugins) {
    const button = document.createElement('button'); button.textContent = plugin.name + (plugin.enabled ? '' : ' · disabled'); button.disabled = !plugin.enabled; button.onclick = guarded(() => { if (!running) return openPlugin(plugin.id); }); $('plugin-list').append(button);
  }
  renderHistory();
}
function renderHistory() {
  $('history').replaceChildren();
  for (const chat of state.chats) {
    const row = document.createElement('div'), button = document.createElement('button'), remove = document.createElement('button');
    row.className = 'chat-history-row';
    button.textContent = button.title = chat.title;
    button.dataset.chatId = chat.id;
    button.onclick = guarded(() => loadChat(chat.id));
    remove.textContent = 'Delete';
    remove.className = 'delete-chat';
    remove.setAttribute('aria-label', 'Delete chat: ' + chat.title);
    remove.onclick = guarded(() => deleteChat(chat));
    row.append(button, remove);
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
function display(mode) { document.body.classList.toggle('fullscreen', mode === 'fullscreen'); $('display-mode').textContent = mode === 'fullscreen' ? 'Exit full screen' : 'Full screen'; bridge?.setHostContext({ displayMode: mode, availableDisplayModes: ['inline', 'fullscreen'] }); }
async function closeApp() { if (activePlugin) await api('/api/host/context', { id: activePlugin, value: null }).catch(() => {}); appResize?.disconnect(); await bridge?.close(); bridge = undefined; activePlugin = activeResource = undefined; $('chat-context').textContent = 'Local workspace'; $('app-container').replaceChildren(); $('display-mode').disabled = true; $('close-app').disabled = true; display('inline'); }
async function openPlugin(id, resultEvent) {
  if (activePlugin === id && bridge && (!resultEvent || activeResource === resultEvent.resourceUri)) {
    if (resultEvent) await (await readyBridge()).sendToolResult(resultEvent.result);
    return;
  }
  const opened = await api('/api/host/plugin/open', { id, toolName: resultEvent?.name });
  const args = resultEvent?.arguments ?? opened.arguments;
  const resource = opened.resource.contents.find(c => c.mimeType === 'text/html;profile=mcp-app' && typeof c.text === 'string'); if (!resource) throw Error('This plugin returned no MCP App HTML.');
  await closeApp();
  activePlugin = id; activeResource = resource.uri;
  chosenPlugins.add(id);
  state.plugins.find(p => p.id === id)?.skills.forEach(s => chosenSkills.add(`${id}/${s.name}`));
  const iframe = document.createElement('iframe'); iframe.title = state.plugins.find(p => p.id === id)?.name ?? id; iframe.setAttribute('sandbox', id === 'canvas-workshop' ? 'allow-scripts allow-downloads' : 'allow-scripts');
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
  $('app-container').append(iframe); $('app-title').textContent = iframe.title; $('chat-context').textContent = iframe.title; $('display-mode').disabled = false; $('close-app').disabled = false;
  const size = () => ({ width: iframe.clientWidth, height: iframe.clientHeight });
  bridge = new AppBridge(null, { name: 'Pannrum', version: '0.1.0' }, { serverTools: {}, updateModelContext: {}, message: { text: {} }, openLinks: {}, logging: {} }, { hostContext: { displayMode: 'inline', availableDisplayModes: ['inline', 'fullscreen'], containerDimensions: size(), theme: 'light', locale: navigator.language } });
  const thisBridge = bridge;
  let initialized;
  bridgeReady = new Promise(resolve => { initialized = resolve; });
  bridge.oncalltool = async params => api('/api/host/tool', { id, name: params.name, arguments: params.arguments ?? {} });
  bridge.onupdatemodelcontext = async value => api('/api/host/context', { id, value });
  bridge.onrequestdisplaymode = async ({ mode }) => { const supported = ['inline', 'fullscreen'].includes(mode) ? mode : 'inline'; display(supported); return { mode: supported }; };
  bridge.onmessage = async ({ content }) => { $('message').value = content.filter(c => c.type === 'text').map(c => c.text).join('\n'); if (!running) await send(); return {}; };
  bridge.onopenlink = async ({ url }) => {
    const target = new URL(url); if (target.protocol !== 'http:' || target.hostname !== '127.0.0.1') throw Error('This local host opens only local plugin editor links.');
    // Some local plugins provide a dedicated editor.
    const dialog = document.createElement('dialog'); dialog.style.cssText = 'width:96vw;max-width:none;height:94vh;padding:12px;';
    const close = document.createElement('button'); close.textContent = 'Close editor'; close.onclick = () => { dialog.close(); dialog.remove(); };
    const editor = document.createElement('iframe'); editor.title = 'Offline plugin editor'; editor.style.cssText = 'display:block;width:100%;height:calc(100% - 42px);border:0;margin-top:8px'; editor.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-downloads'); editor.src = target.href;
    dialog.append(close, editor); document.body.append(dialog); dialog.showModal(); return {};
  };
  bridge.oninitialized = async () => {
    appResize = new ResizeObserver(() => thisBridge.setHostContext({ containerDimensions: size() }));
    appResize.observe(iframe);
    await thisBridge.sendToolInput({ arguments: args });
    await thisBridge.sendToolResult(resultEvent?.result ?? opened.result);
    initialized();
  };
  await bridge.connect(new PostMessageTransport(iframe.contentWindow, iframe.contentWindow));
  iframe.srcdoc = html;
}
async function readyBridge() {
  const activeBridge = bridge;
  let timer;
  try {
    await Promise.race([bridgeReady, new Promise((_, reject) => {
      timer = setTimeout(() => reject(Error('The plugin app could not connect.')), 8000);
    })]);
  } finally { clearTimeout(timer); }
  if (!activeBridge || activeBridge !== bridge) throw Error('The active plugin app changed. Try again.');
  return activeBridge;
}
async function callAppTool(value) {
  let result;
  try {
    await openPlugin(value.pluginId);
    const activeBridge = await readyBridge();
    result = await activeBridge.callTool({ name: value.name, arguments: value.arguments }, { timeout: 8000 });
  } catch (error) {
    result = { isError: true, content: [{ type: 'text', text: error.message }] };
  }
  await api('/api/host/chat/app-result', { requestId: value.requestId, result });
}
async function send() {
  if (running || deleting || !$('message').value.trim()) return;
  closePluginPicker();
  const sendingChat = chatId;
  const message = $('message').value.trim(); $('message').value = ''; running = true; updateComposer(); $('plugins-button').disabled = true; $('error').textContent = '';
  $('messages').querySelector('.welcome')?.remove(); bubble('user', message); const answer = bubble('assistant', '');
  let tokens = {}, stage = $('connection').value === 'simulated' ? 'Preparing simulated reply' : 'Requesting AI', started = performance.now(), done = false;
  $('query').hidden = false;
  const tick = () => { $('query').textContent = sendingChat !== chatId ? 'Finishing a reply in another chat…' : `${stage} · ${((performance.now() - started) / 1000).toFixed(1)}s${tokens.estimatedInputTokens ? ` · Estimated input ${tokens.estimatedInputTokens.toLocaleString()} / output ${tokens.estimatedOutputTokens.toLocaleString()} tokens` : ''}`; };
  tick(); const timer = setInterval(tick, 250);
  try {
    const enabled = [...chosenPlugins].filter(id => state.plugins.some(p => p.id === id && p.enabled));
    const response = await fetch('/api/host/chat', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chatId: sendingChat, message, pluginIds: enabled, skillIds: [...chosenSkills].filter(id => enabled.includes(id.split('/')[0])), profileId: $('connection').value || undefined, mode: $('mode').value }) });
    if (!response.ok) { const failure = await response.json(); throw Error(failure.message); }
    const reader = response.body.getReader(), decoder = new TextDecoder(); let buffer = '';
    const event = async value => {
      if (value.type === 'estimate') tokens = value;
      if (value.type === 'delta') answer.content.textContent += value.text;
      if (value.type === 'tool') { stage = `Using ${value.pluginId}: ${value.name}`; const line = document.createElement('div'); line.className = 'tool-event'; line.textContent = stage; answer.item.before(line); }
      if (value.type === 'app-tool') await callAppTool(value);
      if (value.type === 'tool-result' && !value.app) {
        if (value.resourceUri) await openPlugin(value.pluginId, value);
        else if (activePlugin === value.pluginId) await bridge?.sendToolResult(value.result);
      }
      if (value.type === 'tool-error' && sendingChat === chatId) $('error').textContent = value.message;
      if (value.type === 'error') throw Error(value.message);
      if (value.type === 'done') { done = true; answer.content.textContent = value.reply; answer.item.append(querySummary(value.query)); }
    };
    while (true) { const chunk = await reader.read(); if (chunk.done) break; buffer += decoder.decode(chunk.value, { stream: true }); let at; while ((at = buffer.indexOf('\n')) >= 0) { const line = buffer.slice(0, at); buffer = buffer.slice(at + 1); if (line) await event(JSON.parse(line)); } }
    if (!done) throw Error('The chat response ended early. Review any completed plugin actions before retrying.');
  } catch (error) { if (sendingChat === chatId) $('error').textContent = error.message; answer.item.classList.add('message-error'); if (!answer.content.textContent) answer.content.textContent = 'The request did not complete.'; }
  finally { clearInterval(timer); $('query').textContent = ''; $('query').hidden = true; running = false; updateComposer(); $('plugins-button').disabled = false; await refresh(); }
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
$('display-mode').onclick = () => display(document.body.classList.contains('fullscreen') ? 'inline' : 'fullscreen');
$('close-app').onclick = guarded(() => { if (!running) return closeApp(); });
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
  for (const plugin of state.plugins) {
    const section = document.createElement('div'); section.className = 'plugin-setting'; const label = document.createElement('label'), checkbox = document.createElement('input'); checkbox.type = 'checkbox'; checkbox.checked = plugin.enabled;
    checkbox.onchange = guarded(async () => { await api('/api/host/plugins/change', { id: plugin.id, enabled: checkbox.checked }); if (!checkbox.checked) { chosenPlugins.delete(plugin.id); for (const id of chosenSkills) if (id.startsWith(plugin.id + '/')) chosenSkills.delete(id); if (activePlugin === plugin.id) await closeApp(); } else chosenPlugins.add(plugin.id); await refresh(); pluginSettings(); });
    label.append(checkbox, `${plugin.name} · ${plugin.version} · ${plugin.author}`); section.append(label);
    const toolLabel = document.createElement('label'), toolCheck = document.createElement('input'); toolCheck.type = 'checkbox'; toolCheck.checked = chosenPlugins.has(plugin.id); toolCheck.disabled = !plugin.enabled; toolCheck.onchange = () => { if (toolCheck.checked) chosenPlugins.add(plugin.id); else { chosenPlugins.delete(plugin.id); for (const id of chosenSkills) if (id.startsWith(plugin.id + '/')) chosenSkills.delete(id); } pluginSettings(); }; toolLabel.append(toolCheck, 'Use this plugin in this chat'); section.append(toolLabel);
    for (const skill of plugin.skills) { const label = document.createElement('label'), check = document.createElement('input'); label.className = 'skill'; check.type = 'checkbox'; check.checked = chosenSkills.has(`${plugin.id}/${skill.name}`); check.disabled = !plugin.enabled || !chosenPlugins.has(plugin.id); check.onchange = () => { const id = `${plugin.id}/${skill.name}`; if (check.checked) chosenSkills.add(id); else chosenSkills.delete(id); }; label.append(check, skill.name + ' — ' + skill.description); section.append(label); }
    if (!plugin.bundled) { const remove = document.createElement('button'); remove.textContent = 'Remove plugin'; remove.onclick = guarded(async () => { await api('/api/host/plugins/change', { id: plugin.id, remove: true }); chosenPlugins.delete(plugin.id); if (activePlugin === plugin.id) await closeApp(); await refresh(); pluginSettings(); }); section.append(remove); }
    $('plugin-settings').append(section);
  }
}
$('plugins-button').onclick = () => { pluginSettings(); $('plugins').showModal(); };
$('close-plugins').onclick = () => $('plugins').close();
$('plugin-file').onchange = guarded(async () => { const file = $('plugin-file').files[0]; if (!file) return; if (file.size > 24000000) throw Error('Plugin bundles must be below 24 MB.'); const bytes = new Uint8Array(await file.arrayBuffer()); let binary = ''; for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192)); await api('/api/host/plugins/install', { bytes: btoa(binary) }); $('plugin-file').value = ''; await refresh(); pluginSettings(); });
newChat();
await refresh();
$('new-chat').disabled = false;
