export const peerConnectionActions = {
  clamp: ['Clamp', 'M2 8h8m0 0 2-3 3 3-3 3Z', 'Follow the target’s perpendicular edges'],
  'clamp-tie': ['Clamp Tie', 'M1 8l2.5-2.5L6 8l-2.5 2.5ZM6 8h2m0 0 3.5-3.5L15 8l-3.5 3.5ZM10 8l1.5-1.5L13 8l-1.5 1.5Z',
    'Share the gap and follow the target’s perpendicular edges'],
  tie: ['Tie', 'M1 8l3-3 3 3-3 3Zm6 0h2m0 0 3-3 3 3-3 3Z', 'Share the gap between facing edges'],
};

const actions = Object.entries({
  ...peerConnectionActions,
  details: ['Show links', 'M3 4h10M3 8h10M3 12h10', 'Show or hide the generated clamp links'],
});

export function connectionToolbar(root, selector, state, change) {
  const bar = document.createElement('div');
  bar.className = 'rapid-connection-toolbar';
  bar.setAttribute('role', 'group');
  bar.setAttribute('aria-label', 'Connection actions');
  bar.hidden = true;
  const buttons = actions.map(([action, [label, path]]) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.innerHTML = `<svg viewBox="0 0 16 16" aria-hidden="true"><path d="${path}"/></svg><span>${label}</span>`;
    button.addEventListener('click', () => {
      const current = state();
      if (!current || current.key !== shown?.key) return;
      const checked = action === 'details' ? !current.details : current.mode !== action;
      message.textContent = change(action, checked) ?? '';
      refresh();
    });
    bar.append(button);
    return button;
  });
  const message = document.createElement('div');
  message.className = 'rapid-connection-toolbar-message';
  message.setAttribute('role', 'status');
  bar.append(message);
  document.body.append(bar);
  const events = new AbortController();
  const listen = (node, type, handler, options = {}) => node.addEventListener(type, handler, { ...options, signal: events.signal });
  let shown, timeout;
  function hide() {
    clearTimeout(timeout);
    shown = undefined;
    bar.hidden = true;
    message.textContent = '';
  }
  function refresh() {
    if (!shown) return;
    const current = state();
    if (!current || current.key !== shown.key) return hide();
    buttons.forEach((button, index) => {
      const [action, [, , title]] = actions[index];
      button.setAttribute('aria-pressed', action === 'details' ? Boolean(current.details) : current.mode === action);
      button.disabled = (action === 'tie' || action === 'clamp-tie') && !current.canTie;
      button.title = button.disabled ? 'Tie requires opposite edges' : title;
      if (action === 'details') {
        button.hidden = !current.canReveal;
        button.lastElementChild.textContent = current.details ? 'Hide links' : 'Show links';
      }
    });
    position(shown);
  }
  function position({ x, y }) {
    const { width, height } = bar.getBoundingClientRect();
    const frame = root.getBoundingClientRect();
    const left = Math.max(8, Math.min(Math.max(8, frame.left), innerWidth - width - 8),
      Math.min(x - width / 2, frame.right - width, innerWidth - width - 8));
    const above = y - height - 9;
    const top = above >= Math.max(8, frame.top) ? above : Math.min(y + 9, innerHeight - height - 8);
    bar.style.left = `${left}px`;
    bar.style.top = `${Math.max(8, top)}px`;
  }
  function show(event, key) {
    const current = state();
    if (!current || current.key !== key) return;
    clearTimeout(timeout);
    if (shown?.key === key && shown.pointerType === event.pointerType) return;
    shown = { key, pointerType: event.pointerType, x: event.clientX, y: event.clientY };
    bar.hidden = false;
    refresh();
  }
  function deferHide() {
    if (shown?.pointerType !== 'mouse' || bar.contains(document.activeElement)) return;
    clearTimeout(timeout);
    timeout = setTimeout(hide, 280);
  }
  listen(root, 'pointermove', event => {
    if (event.pointerType !== 'mouse') return;
    const hit = event.target.closest(selector);
    if (hit && !event.buttons) {
      const current = state();
      if (current?.matches(hit)) return show(event, current.key);
    }
    // Leave a corridor between the stroke and toolbar so the buttons can be reached.
    deferHide();
  });
  listen(root, 'pointerleave', deferHide);
  listen(bar, 'pointerenter', () => clearTimeout(timeout));
  listen(bar, 'pointerleave', deferHide);
  listen(document, 'pointerdown', event => { if (!bar.contains(event.target)) hide(); }, { capture: true });
  listen(window, 'resize', hide);
  listen(document, 'scroll', event => {
    if (event.target === document || event.target instanceof Element && event.target.contains(root)) hide();
  }, { capture: true });
  listen(document, 'keydown', event => { if (event.key === 'Escape') hide(); });
  return { show, refresh, hide, destroy() { hide(); events.abort(); bar.remove(); } };
}
