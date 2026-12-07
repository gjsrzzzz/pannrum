export function createWorkspaceLayout(changeView) {
  const $ = id => document.getElementById(id);
  const composer = $('chat-composer'), grip = $('composer-grip'), toggle = $('composer-toggle');
  const nativeWindow = window.__TAURI__?.window?.getCurrentWindow();
  let mode = 'inline', position, drag, minimized = false;

  function place(x, y) {
    position = {
      x: Math.max(8, Math.min(x, innerWidth - composer.offsetWidth - 8)),
      y: Math.max(46, Math.min(y, innerHeight - composer.offsetHeight - 8))
    };
    composer.style.setProperty('--composer-left', position.x + 'px');
    composer.style.setProperty('--composer-top', position.y + 'px');
    composer.classList.add('positioned');
  }

  function minimize(value) {
    minimized = value;
    composer.classList.toggle('minimized', value);
    $('composer-content').hidden = value;
    const label = value ? 'Restore composer' : 'Minimize composer';
    toggle.textContent = value ? 'Open chat' : 'Minimize';
    toggle.setAttribute('aria-label', label);
    toggle.setAttribute('aria-expanded', String(!value));
    if (!value && position && mode === 'full') place(position.x, position.y);
  }

  grip.onpointerdown = event => {
    if (event.button !== 0 || minimized) return;
    const bounds = composer.getBoundingClientRect();
    drag = { id: event.pointerId, x: event.clientX - bounds.left, y: event.clientY - bounds.top };
    grip.setPointerCapture(event.pointerId);
  };
  grip.onpointermove = event => {
    if (drag?.id === event.pointerId) place(event.clientX - drag.x, event.clientY - drag.y);
  };
  grip.onlostpointercapture = () => { drag = undefined; };
  grip.onkeydown = event => {
    const shift = { ArrowLeft: [-16, 0], ArrowRight: [16, 0], ArrowUp: [0, -16], ArrowDown: [0, 16] }[event.key];
    if (!shift || minimized) return;
    event.preventDefault();
    const bounds = composer.getBoundingClientRect();
    place(bounds.left + shift[0], bounds.top + shift[1]);
  };
  toggle.onclick = () => minimize(!minimized);
  window.addEventListener('resize', () => {
    if (mode === 'full' && position && !minimized) place(position.x, position.y);
  });
  $('full-view').onclick = () => changeView(mode === 'full' ? 'side' : 'full');
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && mode === 'full' && !event.defaultPrevented) changeView('side');
  });
  document.addEventListener('fullscreenchange', () => {
    if (!nativeWindow && !document.fullscreenElement && mode === 'full') changeView('side');
  });

  return {
    get mode() { return mode; },
    set(next, name) {
      const wasFull = mode === 'full';
      mode = name ? next : 'inline';
      const full = mode === 'full';
      document.body.dataset.workspaceView = name ? mode : 'none';
      $('workspace').hidden = !name;
      $('workspace-name').textContent = name ?? '';
      $('workspace-tools').hidden = mode === 'inline';
      $('chat-divider').hidden = mode !== 'side';
      $('floating-controls').hidden = !full;
      $('full-view').textContent = full ? 'Exit full view' : 'Full view';
      if (full === wasFull) return;
      if (!full) minimize(false);
      if (nativeWindow) void nativeWindow.setFullscreen(full).catch(() => {});
      else if (full) void document.documentElement.requestFullscreen?.().catch(() => {});
      else if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
    }
  };
}
