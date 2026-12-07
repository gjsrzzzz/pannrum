import React, { useEffect, useId, useRef, useState } from 'react';

const artwork = {
  text: ['M5 8V5h14v3M12 5v14m-4 0h8', 'M3 14h4m-2-2v4'],
  crop: ['M7 3v14h14M3 7h14v14', 'M11 13l5-5'],
  templates: ['M4 4h16v16H4zM4 9h16m-9 0v11', 'M13.5 16l2-2.5 2 2.5'],
  draw: ['M5 16c2-3 4 2 6 0m-5-3L16 3l5 5-10 10-5 1zM14 5l5 5', 'M4 21h13'],
  fill: ['M4 8h16v12H4zM7 8V5h10v3', 'M5 15c3 0 4-3 7-3 2 0 3 2 7 2v5H5z'],
  edge: ['M19 16v4h-4M9 20H5v-4M5 8V4h4m6 0h4v4', 'M8 15l4-6 4 6'],
  retouch: ['M4 4h16v16H4zM4 17l5-6 4 4 3-3 4 5', 'M15 5v5m-2.5-2.5h5'],
  effects: ['M3 10l8-6 8 6-8 6zM4 15l7 5 7-5', 'M20 2v6m-3-3h6'],
  web: ['M3 5h18v14H3zM3 9h18', 'M9 16l3-4 3 4m-3-4v5'],
  output: ['M12 3v11m-4-4 4 4 4-4M5 14v6h14v-6', 'M8 17h8'],
  file: ['M6 3h8l4 4v14H6zM14 3v5h4', 'M9 13h6m-6 4h6'],
  open: ['M3 7h7l2 2h9l-3 11H3z', 'M7 7V4h10v4'],
  close: ['M5 5h14v14H5z', 'M8 8l8 8m0-8-8 8'],
  save: ['M4 4h14l2 3v13H4zM8 4v6h8V4', 'M8 17h8'],
  edit: ['M4 16 15 5l4 4L8 20H4z', 'M13 7l4 4'],
  bend: ['M4 17c3-12 13-12 16 0', 'M9 9l-1 4m4-6v4m3-2 1 4'],
  depth: ['m12 3 8 5v9l-8 4-8-4V8zm-8 5 8 5 8-5m-8 5v8', 'M12 3v5'],
  cut: ['M4 5h16v14H4zM7 9l10 7m0-7L7 16', 'M9 12h6'],
  erase: ['m3 14 9-10 8 7-8 9H9z', 'm7 10 8 7m-3 3h9'],
  resize: ['M4 4h16v16H4zM7 17 17 7', 'M11 7h6v6M7 11v6h6'],
  rotate: ['M5 8a8 8 0 1 1-1 7', 'M4 4v5h5'],
  flip: ['M3 17l6-10v10zm18 0-6-10v10z', 'M12 4v16'],
  gallery: ['M3 7h7v13H3zM14 4h7v7h-7zm0 10h7v6h-7z', 'M16 6h3'],
  shape: ['M3 18l6-12 6 12zM14 8a3 3 0 1 1 6 0 3 3 0 0 1-6 0', 'M17 15h4v4h-4z'],
  curve: ['M4 17c8 0 8-10 16-10', 'M3 15h3v3H3zm15-9h3v3h-3z'],
  brush: ['M9 14 18 4l2 2-9 10M9 14c-4-1-4 5-6 6 4 0 9-1 8-4', 'M15 7l2 2'],
  stamps: ['M8 4h8l2 7H6zm-2 9h12v4H6z', 'M4 20h16'],
  palette: ['M12 4c7 0 9 6 6 9-1 2-5 1-5 3 0 5-9 2-9-4 0-4 4-8 8-8z', 'M8 9h.1M12 7h.1M16 9h.1M7 13h.1'],
  gradient: ['M3 5h18v14H3zM8 6v12m4-12v12m4-12v12', 'M19 7v10'],
  texture: ['M4 4h16v16H4zM5 9h14M5 14h14', 'M8 5v14m7-14v14'],
  outline: ['M4 4h16v16H4zm4 4h8v8H8z', 'M8 4h8'],
  feather: ['M5 17c4-8 10-13 15-13 0 6-2 11-8 12z', 'M4 20l10-10'],
  brightness: ['M12 7a5 5 0 1 0 0 10 5 5 0 0 0 0-10zM12 2v2m0 16v2M2 12h2m16 0h2', 'M5 5l2 2m10 10 2 2m0-14-2 2M7 17l-2 2'],
  tint: ['M12 3c2 4 6 7 6 11a6 6 0 0 1-12 0c0-4 4-7 6-11z', 'M9 15c0 2 1 3 3 3'],
  blur: ['M5 6h14M4 10h16M4 14h16M5 18h14', 'M8 10h8m-6 4h4'],
  eye: ['M3 12c5-8 13-8 18 0-5 8-13 8-18 0z', 'M12 9v6m-3-3h6'],
  dust: ['M5 5h.1M12 7h.1M18 5h.1M5 16h.1M11 19h.1M18 17h.1', 'M12 9v6m-3-3h6'],
  scratch: ['M5 5h14v14H5z', 'm7 16 4-7 2 5 4-6'],
  clone: ['M4 4h11v11H4zM9 9h11v11H9z', 'M14 12v5m-2-2.5h4'],
  smudge: ['M4 9c4-8 9 9 16 2M4 14c4-8 9 9 16 2', 'M8 18h5'],
  opacity: ['M4 4h11v11H4zM9 9h11v11H9z', 'M12 12h5m-5 3h5'],
  shadow: ['M4 4h12v12H4z', 'M8 20h12V8'],
  link: ['m8 16-2 2-3-3 5-5 3 3m2-2-1-1 5-5 3 3-4 4', 'm8 16 8-8'],
  motion: ['M5 4h14v16H5zM9 8l7 4-7 4z', 'M3 8v8m18-8v8'],
  print: ['M7 4h10v5M4 9h16v8h-3m-10 0H4zm3 5h10v7H7z', 'M16 11h2'],
  batch: ['M5 6h12v13H5zm3-3h12v13', 'm8 13 3 3 4-5'],
  pointer: ['M5 3l14 9-7 1-2 7z', 'M4 21h4'],
  line: ['M5 19 19 5', 'M4 17v3h3M17 4h3v3'],
  region: ['M4 9V4h5m6 0h5v5m0 6v5h-5m-6 0H4v-5', 'M9 12h6m-3-3v6'],
  pan: ['M12 4v16M4 12h16M9 7l3-3 3 3M9 17l3 3 3-3M7 9l-3 3 3 3m10-6 3 3-3 3', 'M12 12h.1'],
  freeform: ['M4 16c2 1 4-1 3-5s5-6 7-3-2 4-1 7 4 2 7-3', 'M4 16h.1M20 12h.1'],
  nodes: ['M6 17c3-7 7-3 12-10m-11 9 3-7m6-1-3 6', 'M4 17h3v3H4zm13-13h3v3h-3z'],
  more: ['M4 7h16M4 12h16M4 17h16', 'M8 5v4m7 1v4m-4 1v4'],
  chevronRight: ['m9 5 7 7-7 7', 'M9 5h.1'],
  chevronLeft: ['m15 5-7 7 7 7', 'M15 5h.1'],
  chevronUp: ['m5 15 7-7 7 7', 'M5 15h.1'],
  back: ['M20 12H4', 'm10 6-6 6 6 6'],
  chevronDown: ['m5 9 7 7 7-7', 'M5 9h.1'],
  undo: ['M4 10h10a5 5 0 0 1 0 10h-3', 'M9 5l-5 5 5 5'],
  redo: ['M20 10H10a5 5 0 0 0 0 10h3', 'm15 5 5 5-5 5'],
  add: ['M12 5v14', 'M5 12h14'],
  addPhoto: ['M3 4h15v15H3zM3 15l5-5 5 5 2-2', 'M20 14v8m-4-4h8'],
  addText: ['M4 7V4h14v3M11 4v15m-3 0h6', 'M19 13v8m-4-4h8'],
  check: ['m5 12 4 4L19 6', 'M5 12h.1'],
  eyeOff: ['M3 12c3-5 8-7 12-5m3 2c1 1 2 2 3 3-3 5-8 7-12 5', 'M4 4l16 16'],
  lock: ['M6 11h12v9H6zM8 11V8a4 4 0 0 1 8 0v3', 'M12 14v3'],
  unlock: ['M6 11h12v9H6zM8 11V8a4 4 0 0 1 7-3', 'M12 14v3'],
  camera: ['M3 8h4l2-3h6l2 3h4v12H3zM12 10a4 4 0 1 0 0 8 4 4 0 0 0 0-8z', 'M18 10h.1'],
  pagePreview: ['M5 3h10l3 3v6M5 3v17h5', 'M16 12a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7zm3 6 3 3'],
  scissors: ['M9 10 20 4M9 14l11 6M9 10a3 3 0 1 1-6 0 3 3 0 0 1 6 0zm0 4a3 3 0 1 1-6 0 3 3 0 0 1 6 0z', 'M13 12h.1'],
  paste: ['M9 5V3h6v5H9zM9 5H5v16h14V5h-4', 'M8 13h8m-8 4h5'],
  copy: ['M8 8h12v13H8zM4 16V3h12v2', 'M11 12h6m-6 4h6'],
  delete: ['M4 7h16M9 7V4h6v3M6 7l1 14h10l1-14', 'M10 11v6m4-6v6'],
  arrange: ['M4 9v11h11v-4M9 4h11v11H9z', 'M13 11l3-3m-3 0h3v3'],
  arrow: ['M4 20 19 5', 'M11 5h8v8'],
  rectangle: ['M4 6h16v12H4z', 'M4 6h.1m15.9 12h.1'],
  ellipse: ['M20 12c0 3.5-3.6 6-8 6s-8-2.5-8-6 3.6-6 8-6 8 2.5 8 6z', 'M4 12h.1m15.9 0h.1'],
  bold: ['M7 20V4h6c6 0 6 8 0 8H7m6 0c7 0 7 8 0 8H7', 'M7 4h3'],
  italic: ['M14 4 9 20', 'M11 4h8M5 20h8'],
  alignLeft: ['M4 5h16M4 15h16', 'M4 10h10M4 20h10'],
  alignCenter: ['M4 5h16M4 15h16', 'M7 10h10M7 20h10'],
  alignRight: ['M4 5h16M4 15h16', 'M10 10h10m-10 10h10'],
  fullscreen: ['M4 9V4h5m6 0h5v5', 'M20 15v5h-5m-6 0H4v-5'],
  exitFullscreen: ['M4 9h5V4m6 0v5h5', 'M20 15h-5v5m-6 0v-5H4'],
  zoomIn: ['M16.5 10.5a6 6 0 1 1-12 0 6 6 0 0 1 12 0zM15 15l5 5', 'M8 10.5h5m-2.5-2.5v5'],
  zoomOut: ['M16.5 10.5a6 6 0 1 1-12 0 6 6 0 0 1 12 0zM15 15l5 5', 'M8 10.5h5'],
  fit: ['M4 9V4h5m6 0h5v5M20 15v5h-5m-6 0H4v-5', 'M8 8h8v8H8z'],
  window: ['M3 4h18v16H3zM3 8h18', 'M12 9v10'],
  help: ['M4 4h16v16H4zM9 9c0-3 6-3 6 0 0 2-3 2-3 4', 'M12 16h.1'],
  info: ['M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z', 'M12 8h.1m0 3v5'],
  settings: ['M4 6h16M4 12h16M4 18h16', 'M8 4v4m7 2v4m-5 2v4'],
  search: ['M10 4a6 6 0 1 0 0 12 6 6 0 0 0 0-12zm5 11 5 5', 'M8 10h4']
};

export function RibbonIcon({ name }) {
  const [outline, detail] = artwork[name] || artwork.settings;
  return <svg className="ribbon-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
    <path d={outline} />
    <path d={detail} />
  </svg>;
}
export function FlatButton({ icon, children, className = '', type = 'button', ...props }) {
  return <button {...props} type={type} className={('flat-button ' + className).trim()}>
    {icon && <RibbonIcon name={icon} />}{children}
  </button>;
}
export function CommandButton({ command, onRun }) {
  const { label, icon, preview, run, unavailable } = command;
  return <button className="command-row" type="button" disabled={Boolean(unavailable)}
    title={unavailable || label} onClick={() => { onRun?.(); run(); }}>
    {preview ? <img alt="" src={preview} /> : <RibbonIcon name={icon} />}<span>{label}</span>
  </button>;
}

export function ToolbarButton({ command, pressed, disabled }) {
  const { label, icon, run, unavailable } = command;
  return <FlatButton className="tool-button" icon={icon} aria-label={label} aria-pressed={pressed}
    title={unavailable || label} disabled={disabled || Boolean(unavailable)} onClick={run} />;
}

export function Ribbon({ tabs, file, displayMode, collapsed, setCollapsed, disabled }) {
  const [active, setActive] = useState('home');
  const [temporary, setTemporary] = useState(false);
  const [fileOpen, setFileOpen] = useState(false);
  const root = useRef(null);
  const id = useId();
  const current = tabs.find(tab => tab.id === active) ?? tabs[0];
  const visible = !fileOpen && (!collapsed || temporary);
  const tabId = key => id + '-' + key;

  useEffect(() => {
    if (!temporary && !fileOpen) return;
    function dismiss(event) {
      if (root.current?.contains(event.target)) return;
      setTemporary(false);
      setFileOpen(false);
    }
    document.addEventListener('pointerdown', dismiss);
    document.addEventListener('focusin', dismiss);
    return () => {
      document.removeEventListener('pointerdown', dismiss);
      document.removeEventListener('focusin', dismiss);
    };
  }, [temporary, fileOpen]);

  useEffect(() => {
    if (!collapsed) setTemporary(false);
  }, [collapsed]);

  useEffect(() => {
    setTemporary(false);
    setFileOpen(false);
  }, [displayMode]);

  function choose(key) {
    if (key === 'file') {
      setFileOpen(value => !value);
      setTemporary(false);
    } else {
      setFileOpen(false);
      setActive(key);
      setTemporary(collapsed);
    }
  }

  function close(returnFocus = false) {
    setTemporary(false);
    setFileOpen(false);
    if (returnFocus) root.current.querySelector('[role=tab][tabindex="0"]')?.focus();
  }

  function keyboard(event) {
    if (event.key === 'Escape' && (fileOpen || temporary)) {
      event.preventDefault();
      event.stopPropagation();
      close(true);
      return;
    }
    const tab = event.target.closest('[role=tab]');
    if (!tab || !['ArrowLeft','ArrowRight','Home','End','ArrowDown'].includes(event.key)) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.key === 'ArrowDown') {
      if (tab.dataset.ribbonTab !== 'file' || !fileOpen) choose(tab.dataset.ribbonTab);
      requestAnimationFrame(() => root.current?.querySelector('[role=tabpanel]:not([hidden]) button:not(:disabled)')?.focus());
      return;
    }
    const buttons = [...root.current.querySelectorAll('[role=tab]')];
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 :
      (buttons.indexOf(tab) + (event.key === 'ArrowLeft' ? -1 : 1) + buttons.length) % buttons.length;
    buttons[next].focus();
    choose(buttons[next].dataset.ribbonTab);
  }

  const selected = fileOpen ? 'file' : current.id;
  return <section ref={root} className="ribbon" aria-label="Editing ribbon" onKeyDown={keyboard}>
    <div className="ribbon-tabs-row">
      <div role="tablist" aria-label="Ribbon tabs" className="ribbon-tabs">
        {[{ id: 'file', label: 'File' }, ...tabs].map(tab =>
          <button key={tab.id} id={tabId(tab.id)} type="button" role="tab" data-ribbon-tab={tab.id}
            aria-controls={tabId(tab.id + '-panel')} aria-selected={selected === tab.id}
            tabIndex={selected === tab.id ? 0 : -1}
            aria-expanded={tab.id === 'file' ? fileOpen : active === tab.id && visible}
            onClick={() => choose(tab.id)} onDoubleClick={tab.id === 'file' ? undefined : () => {
              setActive(tab.id); setTemporary(false); setCollapsed(!collapsed);
            }}>{tab.label}</button>)}
      </div>
      <FlatButton icon={collapsed ? 'chevronDown' : 'chevronUp'} className="ribbon-display"
        title={(collapsed ? 'Expand' : 'Collapse') + ' ribbon (Ctrl+F1)'}
        aria-label={(collapsed ? 'Expand' : 'Collapse') + ' ribbon'}
        onClick={() => { close(); setCollapsed(!collapsed); }} />
    </div>
    <div id={tabId('file-panel')} role="tabpanel" aria-labelledby={tabId('file')} hidden={!fileOpen} className="ribbon-file">
      {fileOpen && <>
        <div className="ribbon-file-heading">
          <FlatButton icon="back" onClick={() => close(true)}>Back to drawing</FlatButton>
          <h2>File</h2>
        </div>
        <div className="ribbon-file-groups">{file.map(group =>
          <RibbonGroup key={group.label} group={group} disabled={disabled} inFile onRun={() => close()} />)}</div>
      </>}
    </div>
    {tabs.map(tab => <div key={tab.id} id={tabId(tab.id + '-panel')} role="tabpanel" aria-labelledby={tabId(tab.id)}
      hidden={!visible || tab.id !== active} className={'ribbon-panel' + (temporary ? ' ribbon-temporary' : '')}>
      {visible && tab.id === active && tab.groups.map(group =>
        <RibbonGroup key={group.label} group={group} disabled={disabled} onRun={temporary ? () => close() : undefined} />)}
    </div>)}
  </section>;
}

function RibbonGroup({ group, disabled, inFile, onRun }) {
  return <section className="ribbon-group" aria-label={group.label}>
    <div className="ribbon-commands">
      {group.controls}
      {group.actions?.map((item, index) => {
        const iconOnly = item.caption === '';
        const layout = inFile ? '' : iconOnly ? ' ribbon-command-icon' : ' ribbon-command-tile';
        return <FlatButton key={item.label + ':' + index} className={'ribbon-command' + layout}
          icon={item.icon} aria-label={item.label} aria-pressed={item.pressed}
          disabled={disabled || Boolean(item.unavailable)}
          title={item.unavailable ? item.label + ' — ' + item.unavailable : item.label}
          onClick={() => { onRun?.(); item.run(); }}>
          {!iconOnly && <span>{item.caption ?? item.label}</span>}
        </FlatButton>;
      })}
    </div>
    <h3>{group.label}</h3>
  </section>;
}
