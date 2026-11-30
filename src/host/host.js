import { AppBridge, PostMessageTransport } from '@modelcontextprotocol/ext-apps/app-bridge';
const $ = id => document.getElementById(id);
const api = async (url, body) => { const response = await fetch(url, body === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); const value = await response.json(); if (!response.ok) throw Error(value.message ?? 'The local operation failed.'); return value; };
const guarded = fn => async (...args) => { try { $('error').textContent = ''; return await fn(...args); } catch (error) { $('error').textContent = error.message; } };
let state, chatId = crypto.randomUUID(), bridge, activePlugin, activeArgs = {}, running = false;
let appResize;
let chosenPlugins = new Set(['canvas-workshop']), chosenSkills = new Set(['canvas-workshop/canvas-workshop']);
function querySummary(query) {
  const summary = document.createElement('div'); summary.className = 'query-summary';
  const source = query.source === 'live' ? 'AI' : query.source === 'replay' ? 'Replay · no API call' : query.source === 'cache' ? 'Cached · no API call' : query.source;
  for (const text of [`${source} · ${(query.durationMs / 1000).toFixed(1)}s · ${query.model}`, `Input ${query.inputTokens.toLocaleString()} · Output ${query.outputTokens.toLocaleString()} tokens`, `Reasoning ${query.reasoningTokens.toLocaleString()} tokens (included in output) · ${query.calls} requests`]) { const line = document.createElement('span'); line.textContent = text; summary.append(line); }
  return summary;
}
function updateComposer() { $('send').disabled = running || !$('message').value.trim(); }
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
async function refresh() {
  const previous = $('connection').value; state = await api('/api/host/state');
  $('connection').replaceChildren();
  for (const p of state.profiles) $('connection').add(new Option(p.name, p.id));
  if (state.environmentCredential) $('connection').add(new Option('Environment OpenAI connection', 'environment'));
  if (!state.profiles.length && !state.environmentCredential) $('connection').add(new Option('Configure AI connection…', ''));
  if (previous) $('connection').value = previous;
  $('mode').value = state.mode; $('plugin-list').replaceChildren(); $('history').replaceChildren();
  for (const plugin of state.plugins) {
    const button = document.createElement('button'); button.textContent = plugin.name + (plugin.enabled ? '' : ' · disabled'); button.disabled = !plugin.enabled; button.onclick = guarded(() => openPlugin(plugin.id)); $('plugin-list').append(button);
  }
  for (const chat of state.chats) { const button = document.createElement('button'); button.textContent = chat.title; button.onclick = guarded(async () => { if (running) return; const saved = await api('/api/host/history?id=' + chat.id); chatId = chat.id; $('messages').replaceChildren(); for (const message of saved.messages) bubble(message.role, message.text, message.query); if (saved.pluginIds) chosenPlugins = new Set(saved.pluginIds); if (saved.skillIds) chosenSkills = new Set(saved.skillIds); if (saved.profileId) $('connection').value = saved.profileId; }); $('history').append(button); }
}
function display(mode) { document.body.classList.toggle('fullscreen', mode === 'fullscreen'); $('display-mode').textContent = mode === 'fullscreen' ? 'Exit full screen' : 'Full screen'; bridge?.setHostContext({ displayMode: mode, availableDisplayModes: ['inline', 'fullscreen'] }); }
async function closeApp() { if (activePlugin) await api('/api/host/context', { id: activePlugin, value: null }).catch(() => {}); appResize?.disconnect(); await bridge?.close(); bridge = undefined; activePlugin = undefined; $('chat-context').textContent = 'Local workspace'; $('app-container').replaceChildren(); $('display-mode').disabled = true; $('close-app').disabled = true; display('inline'); }
async function openPlugin(id) {
  const opened = await api('/api/host/plugin/open', { id }); await closeApp();
  activePlugin = id; activeArgs = opened.arguments; chosenPlugins.add(id); state.plugins.find(p => p.id === id)?.skills.forEach(s => chosenSkills.add(`${id}/${s.name}`));
  const resource = opened.resource.contents.find(c => c.mimeType === 'text/html;profile=mcp-app' && typeof c.text === 'string'); if (!resource) throw Error('This plugin returned no MCP App HTML.');
  const iframe = document.createElement('iframe'); iframe.title = state.plugins.find(p => p.id === id)?.name ?? id; iframe.setAttribute('sandbox', id === 'canvas-workshop' ? 'allow-scripts allow-downloads' : 'allow-scripts');
  const csp = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; connect-src 'none'; frame-src 'none'; form-action 'none'">`;
  const html = /<head(?:\s[^>]*)?>/i.test(resource.text) ? resource.text.replace(/<head(?:\s[^>]*)?>/i, match => match + csp) : '<head>' + csp + '</head>' + resource.text;
  $('app-container').append(iframe); $('app-title').textContent = iframe.title; $('chat-context').textContent = iframe.title; $('display-mode').disabled = false; $('close-app').disabled = false;
  const size = () => ({ width: iframe.clientWidth, height: iframe.clientHeight });
  bridge = new AppBridge(null, { name: 'Pannrum', version: '0.1.0' }, { serverTools: {}, updateModelContext: {}, message: { text: {} }, openLinks: {}, logging: {} }, { hostContext: { displayMode: 'inline', availableDisplayModes: ['inline', 'fullscreen'], containerDimensions: size(), theme: 'light', locale: navigator.language } });
  const thisBridge = bridge;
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
    await thisBridge.sendToolInput({ arguments: activeArgs });
    await thisBridge.sendToolResult(opened.result);
  };
  await bridge.connect(new PostMessageTransport(iframe.contentWindow, iframe.contentWindow));
  iframe.srcdoc = html;
}
async function send() {
  if (running || !$('message').value.trim()) return;
  const message = $('message').value.trim(); $('message').value = ''; running = true; updateComposer(); $('new-chat').disabled = true; $('error').textContent = '';
  $('messages').querySelector('.welcome')?.remove(); bubble('user', message); const answer = bubble('assistant', '');
  let tokens = {}, stage = 'Requesting AI', started = performance.now(), done = false;
  $('query').hidden = false;
  const tick = () => { $('query').textContent = `${stage} · ${((performance.now() - started) / 1000).toFixed(1)}s${tokens.estimatedInputTokens ? ` · Estimated input ${tokens.estimatedInputTokens.toLocaleString()} / output ${tokens.estimatedOutputTokens.toLocaleString()} tokens` : ''}`; };
  tick(); const timer = setInterval(tick, 250);
  try {
    const enabled = [...chosenPlugins].filter(id => state.plugins.some(p => p.id === id && p.enabled));
    const response = await fetch('/api/host/chat', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chatId, message, pluginIds: enabled, skillIds: [...chosenSkills].filter(id => enabled.includes(id.split('/')[0])), profileId: $('connection').value || undefined, mode: $('mode').value }) });
    if (!response.ok) { const failure = await response.json(); throw Error(failure.message); }
    const reader = response.body.getReader(), decoder = new TextDecoder(); let buffer = '';
    const event = async value => {
      if (value.type === 'estimate') tokens = value;
      if (value.type === 'delta') answer.content.textContent += value.text;
      if (value.type === 'tool') { stage = `Using ${value.pluginId}: ${value.name}`; const line = document.createElement('div'); line.className = 'tool-event'; line.textContent = stage; $('messages').insertBefore(line, answer.item); }
      if (value.type === 'tool-result') {
        if (activePlugin === value.pluginId) await bridge?.sendToolResult(value.result);
        else if (['open_app', 'open_canvas_workshop'].includes(value.name)) await openPlugin(value.pluginId);
      }
      if (value.type === 'tool-error') $('error').textContent = value.message;
      if (value.type === 'error') throw Error(value.message);
      if (value.type === 'done') { done = true; answer.content.textContent = value.reply; answer.item.append(querySummary(value.query)); }
    };
    while (true) { const chunk = await reader.read(); if (chunk.done) break; buffer += decoder.decode(chunk.value, { stream: true }); let at; while ((at = buffer.indexOf('\n')) >= 0) { const line = buffer.slice(0, at); buffer = buffer.slice(at + 1); if (line) await event(JSON.parse(line)); } }
    if (!done) throw Error('The chat response ended early. Review any completed plugin actions before retrying.');
  } catch (error) { $('error').textContent = error.message; answer.item.classList.add('message-error'); if (!answer.content.textContent) answer.content.textContent = 'The request did not complete.'; }
  finally { clearInterval(timer); $('query').textContent = ''; $('query').hidden = true; running = false; updateComposer(); $('new-chat').disabled = false; await refresh(); }
}
$('composer').onsubmit = event => { event.preventDefault(); void send(); };
$('message').oninput = updateComposer;
$('message').onkeydown = event => { if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) { event.preventDefault(); void send(); } };
$('new-chat').onclick = () => { chatId = crypto.randomUUID(); $('messages').replaceChildren(); $('error').textContent = ''; };
$('display-mode').onclick = () => display(document.body.classList.contains('fullscreen') ? 'inline' : 'fullscreen');
$('close-app').onclick = guarded(closeApp);
$('mode').onchange = guarded(() => api('/api/host/mode', { mode: $('mode').value }));
function editProfile(id) { const p = state.profiles.find(p => p.id === id); $('profile-name').value = p?.name ?? ''; $('endpoint').value = p?.endpoint ?? 'https://api.openai.com/v1/responses'; $('model').value = p?.model ?? 'gpt-6-luna'; $('auth').value = p?.authHeader ?? 'Authorization'; $('effort').value = p?.effort ?? 'none'; $('tier').value = p?.tier ?? 'default'; $('credential').value = ''; }
$('settings-button').onclick = () => { $('edit-profile').replaceChildren(new Option('New connection', '')); for (const p of state.profiles) $('edit-profile').add(new Option(p.name, p.id)); editProfile(''); $('settings').showModal(); };
$('edit-profile').onchange = () => editProfile($('edit-profile').value);
$('close-settings').onclick = () => $('settings').close();
$('profile-form').onsubmit = guarded(async event => { event.preventDefault(); const saved = await api('/api/host/profile', { id: $('edit-profile').value || undefined, name: $('profile-name').value, endpoint: $('endpoint').value, model: $('model').value, authHeader: $('auth').value, effort: $('effort').value, tier: $('tier').value, credential: $('credential').value }); $('credential').value = ''; $('settings').close(); await refresh(); $('connection').value = saved.id; });
$('remove-profile').onclick = guarded(async () => { if ($('edit-profile').value) await api('/api/host/profile/remove', { id: $('edit-profile').value }); $('settings').close(); await refresh(); });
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
await refresh();
