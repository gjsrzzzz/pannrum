import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { App as McpApp } from '@modelcontextprotocol/ext-apps';
import { Inspector, Property, submitOnEnter } from './inspector.jsx';
import { blank, clamp, example, inversePoint, Kind, kindNames, makeLayer, maxLayers, maxPoints, maxSide, normalizePoint,
  parseProject, resize, stroke } from './model.mjs';
import { hit, loadImages, paint } from './render.mjs';
import { exportImage, photoTypes, readPhoto, readProject, saveProject } from './files.mjs';

const app = new McpApp({ name: 'Canvas Workshop', version: '0.1.0' }, { availableDisplayModes: ['inline', 'fullscreen'] },
  { autoResize: false });
const cardRevision = document.documentElement.dataset.cardRevision;
const kinds = [Kind.Rectangle, Kind.Ellipse, Kind.Triangle, Kind.Star, Kind.Arrow];

function FileDialog({ mode, project, filename, close, apply, busy }) {
  const [width, setWidth] = useState(project.Width);
  const [height, setHeight] = useState(project.Height);
  const [left, setLeft] = useState(0);
  const [top, setTop] = useState(0);
  const [background, setBackground] = useState(project.Background);
  const [name, setName] = useState(filename);
  const [extension, setExtension] = useState('png');
  const sizes = mode === 'New canvas' || mode === 'Canvas size and crop';
  const crop = mode === 'Canvas size and crop';
  const number = (label, value, onChange, min, max) => <Property label={label} type="number" required
    value={value} onChange={onChange} min={min} max={max} />;
  const submit = () => apply({ width: +width, height: +height, left: +left, top: +top,
    background, name: name.trim(), extension });
  return <div className="dialog-backdrop">
    <form className="file-dialog" role="dialog" aria-modal="true" aria-label={mode} onSubmit={e => e.preventDefault()}
      onKeyDown={event => submitOnEnter(event, submit)}>
      <h2>{mode}</h2>
      {sizes ? <>
        <div className="field-grid">
          {number('Width (px)', width, setWidth, 1, maxSide)}
          {number('Height (px)', height, setHeight, 1, maxSide)}
          {crop && <>{number('Crop left (px)', left, setLeft, -maxSide, maxSide)}
            {number('Crop top (px)', top, setTop, -maxSide, maxSide)}</>}
        </div>
        <Property label="Background (hex)" value={background} onChange={setBackground} required maxLength={9} />
      </> : <>
        <Property label="File name" value={name} onChange={setName} required maxLength={120} />
        {mode === 'Export image' && <label className="field">Format<select value={extension} onChange={e => setExtension(e.target.value)}>
          <option value="png">PNG</option><option value="jpg">JPEG</option><option value="tiff">TIFF</option><option value="bmp">BMP</option>
        </select></label>}
      </>}
      <div className="dialog-actions">
        <button type="button" disabled={busy} onClick={close}>Cancel</button>
        <button className="accent" disabled={busy} type="button"
          onClick={event => { if (event.currentTarget.form.reportValidity()) submit(); }}>
          {sizes ? 'Apply' : mode === 'Export image' ? 'Export' : 'Save'}
        </button>
      </div>
    </form>
  </div>;
}

function Workshop() {
  const [history, setHistory] = useState(() => ({ current: { project: example(), selected: -1 }, before: [], after: [] }));
  const [filename, setFilename] = useState('after-the-rain');
  const [status, setStatus] = useState('Move a layer, or drop a photo onto the canvas.');
  const [error, setError] = useState('');
  const [mode, setMode] = useState('inline');
  const [canFullscreen, setCanFullscreen] = useState(false);
  const [tool, setTool] = useState('Move');
  const [pen, setPen] = useState({ color: '#26726D', width: 8 });
  const [panel, setPanel] = useState('Layers');
  const [zoom, setZoom] = useState(null);
  const [viewport, setViewport] = useState({ width: 560, height: 388 });
  const [images, setImages] = useState(new Map());
  const [preview, setPreview] = useState(null);
  const [dialog, setDialog] = useState('');
  const [busy, setBusy] = useState(false);
  const [inspectorRevision, setInspectorRevision] = useState(0);
  const [connected, setConnected] = useState(false);
  const drag = useRef(null), pending = useRef(false), canvas = useRef(), stage = useRef(), root = useRef();
  const openInput = useRef(), photoInput = useRef();
  const { project, selected } = history.current;
  const layers = project.Layers, layer = layers[selected];
  const fit = Math.max(.01, Math.min(1, (viewport.width - 44) / project.Width, (viewport.height - 44) / project.Height));
  const scale = zoom ?? fit;
  const cssWidth = Math.max(1, Math.round(project.Width * scale));
  const cssHeight = Math.max(1, Math.round(project.Height * scale));
  const pixelRatio = Math.min(devicePixelRatio || 1, 2, maxSide / Math.max(cssWidth, cssHeight),
    Math.sqrt(24_000_000 / (cssWidth * cssHeight)));

  function commit(next, nextSelected = selected) {
    setHistory(value => ({ current: { project: next, selected: nextSelected },
      before: [...value.before.slice(-49), value.current], after: [] }));
    setInspectorRevision(value => value + 1);
  }
  function select(next) {
    setHistory(value => ({ ...value, current: { ...value.current, selected: next } }));
    if (tool === 'Trace') setTool('Move');
  }
  function travel(direction) {
    setHistory(value => {
      const source = direction === 'before' ? value.before : value.after;
      if (!source.length) return value;
      return direction === 'before'
        ? { current: source.at(-1), before: source.slice(0, -1), after: [...value.after, value.current] }
        : { current: source.at(-1), before: [...value.before, value.current], after: source.slice(0, -1) };
    });
    setTool('Move');
    setInspectorRevision(value => value + 1);
  }
  function replace(next, name) {
    setHistory({ current: { project: next, selected: -1 }, before: [], after: [] });
    setFilename(name);
    setZoom(null);
    setTool('Move');
    setInspectorRevision(value => value + 1);
  }
  function add(next) {
    if (layers.length >= maxLayers) { setError('This project already has 250 layers.'); return; }
    commit({ ...project, Layers: [...layers, next] }, layers.length);
    setStatus('Added ' + next.Name.toLowerCase() + '.');
  }
  function addKind(kind) {
    setTool('Move');
    const width = Math.min(kind === Kind.Text ? 360 : 200, project.Width);
    const height = Math.min(kind === Kind.Text ? 110 : 160, project.Height);
    add(makeLayer(kind, { Width: width, Height: height, X: Math.round((project.Width - width) / 2),
      Y: Math.round((project.Height - height) / 2), Color: kind === Kind.Text ? '#0F3739' : '#26726D' }));
  }
  function changeLayer(next) {
    commit({ ...project, Layers: layers.map((item, index) => index === selected ? next : item) });
    if (next.Kind === Kind.Stroke) setPen({ color: next.Color, width: next.BrushWidth });
    setStatus('Updated ' + next.Name + '.');
  }
  function changeCutout(cutout) {
    if (cutout === 2) {
      setTool('Trace');
      setStatus('Drag around the part of the photo to keep.');
    } else {
      changeLayer({ ...layer, Photo: { ...layer.Photo, Cutout: cutout }, Path: null });
      setTool('Move');
    }
  }
  function reorder(delta) {
    const next = [...layers], index = selected + delta;
    [next[index], next[selected]] = [next[selected], next[index]];
    commit({ ...project, Layers: next }, index);
    setTool('Move');
  }
  function removeLayer() {
    if (!layer) return;
    commit({ ...project, Layers: layers.filter((_, index) => index !== selected) }, Math.min(selected, layers.length - 2));
    setTool('Move');
    setStatus('Deleted ' + layer.Name + '.');
  }
  function duplicate() {
    add({ ...layer, Name: (layer.Name.slice(0, 145) + ' copy'), X: clamp(layer.X + 18, -32768, 32768),
      Y: clamp(layer.Y + 18, -32768, 32768) });
    setTool('Move');
  }
  async function run(action) {
    if (pending.current || drag.current) return;
    pending.current = true;
    setBusy(true);
    setError('');
    try { await action(); }
    catch (err) { setError(err.message); }
    finally { pending.current = false; setBusy(false); }
  }
  function pickFile(event, addPhoto) {
    const file = event.target.files[0];
    event.target.value = '';
    if (file) importFile(file, addPhoto);
  }
  function importFile(file, addPhoto) {
    return run(async () => {
      if (addPhoto) {
        const { width, height, layer: photo } = await readPhoto(file);
        const fit = Math.min(1, project.Width / width, project.Height / height);
        const Width = Math.max(1, Math.round(width * fit)), Height = Math.max(1, Math.round(height * fit));
        add({ ...photo, Width, Height, X: Math.round((project.Width - Width) / 2), Y: Math.round((project.Height - Height) / 2) });
        setTool('Move');
      } else {
        replace(await readProject(file), file.name.replace(/\.[^.]+$/, ''));
        setStatus('Opened ' + file.name + '.');
      }
    });
  }
  function applyDialog(values) {
    return run(async () => {
      const { width, height, left, top, background, name, extension } = values;
      if (dialog === 'New canvas') {
        replace(parseProject(blank(width, height, background)), 'untitled');
        setStatus('Created a new canvas.');
      } else if (dialog === 'Canvas size and crop') {
        commit(resize(project, width, height, background, left, top));
        setZoom(null);
        setStatus('Updated canvas size and crop.');
      } else {
        if (!name || /[<>:"/\\|?*\u0000-\u001f]/.test(name)) throw Error('Enter a valid file name.');
        if (dialog === 'Export image') {
          await exportImage(project, name, extension);
          setStatus('Prepared ' + name + '.' + extension + ' for download.');
        } else {
          const basename = name.replace(/\.canvaswork$/i, '');
          if (!basename) throw Error('Enter a file name.');
          saveProject(project, basename);
          setFilename(basename);
          setStatus('Prepared ' + basename + '.canvaswork for download.');
        }
      }
      setDialog('');
    });
  }
  function beginDialog(name) { setError(''); setDialog(name); }
  function point(event) {
    const bounds = canvas.current.getBoundingClientRect();
    return { X: (event.clientX - bounds.left) * project.Width / bounds.width,
      Y: (event.clientY - bounds.top) * project.Height / bounds.height };
  }
  const inCanvas = p => ({ X: clamp(p.X, 0, project.Width), Y: clamp(p.Y, 0, project.Height) });
  function down(event) {
    if (event.button !== 0 || drag.current || pending.current) return;
    const at = point(event);
    if (tool === 'Move') {
      const index = layers.findLastIndex(item => hit(canvas.current.getContext('2d'), item, at));
      select(index);
      if (index < 0) return;
      drag.current = { id: event.pointerId, start: at, index, source: layers[index], tool };
    } else if (tool !== 'Trace' || layer?.Kind === Kind.Image) {
      drag.current = { id: event.pointerId, points: [inCanvas(at)], tool };
    }
    if (drag.current) event.currentTarget.setPointerCapture(event.pointerId);
  }
  function updateGesture(event) {
    const gesture = drag.current;
    if (!gesture || gesture.id !== event.pointerId) return;
    const at = point(event);
    if (gesture.tool === 'Move') {
      const { source, start, index } = gesture;
      const X = clamp(Math.round((source.X + at.X - start.X) * 10) / 10, -32768, 32768);
      const Y = clamp(Math.round((source.Y + at.Y - start.Y) * 10) / 10, -32768, 32768);
      gesture.next = { ...source, X, Y };
      return { project: { ...project, Layers: layers.map((item, i) => i === index ? gesture.next : item) }, selected: index };
    }
    const last = gesture.points.at(-1), next = inCanvas(at);
    if (Math.hypot(last.X - next.X, last.Y - next.Y) > .25) {
      if (gesture.tool === 'Line' && gesture.points.length === 2 || gesture.points.length === maxPoints)
        gesture.points[gesture.points.length - 1] = next;
      else gesture.points.push(next);
    }
    if (gesture.tool === 'Trace') return { project, selected, trace: [...gesture.points] };
    return { project: { ...project, Layers: [...layers, stroke(gesture.points, gesture.tool === 'Line', pen.color, pen.width)] }, selected: -1 };
  }
  function end(event, cancel = false) {
    if (!drag.current || drag.current.id !== event.pointerId) return;
    if (!cancel) updateGesture(event);
    const gesture = drag.current;
    drag.current = null;
    setPreview(null);
    if (cancel) return;
    if (gesture.tool === 'Move') {
      if (gesture.next && (gesture.next.X !== gesture.source.X || gesture.next.Y !== gesture.source.Y))
        commit({ ...project, Layers: layers.map((item, index) => index === gesture.index ? gesture.next : item) }, gesture.index);
    } else if (gesture.tool === 'Trace') {
      const path = gesture.points.map(p => normalizePoint(layer, inversePoint(layer, p)));
      const area = Math.abs(path.reduce((sum, p, i) => {
        const next = path[(i + 1) % path.length];
        return sum + p.X * next.Y - p.Y * next.X;
      }, 0)) * layer.Width * layer.Height / 2;
      if (path.length < 3 || area < 1) { setStatus('Draw a closed area to apply the cutout.'); return; }
      changeLayer({ ...layer, Photo: { ...layer.Photo, Cutout: 2 }, Path: path });
      setTool('Move');
    } else add(stroke(gesture.points, gesture.tool === 'Line', pen.color, pen.width));
  }

  useEffect(() => {
    if (window.parent === window) return;
    const onHost = context => {
      setMode(context?.displayMode === 'fullscreen' ? 'fullscreen' : 'inline');
      setCanFullscreen(context?.availableDisplayModes?.includes('fullscreen') ?? false);
      const dimensions = context?.containerDimensions;
      const height = dimensions?.height ?? dimensions?.maxHeight;
      root.current?.style.setProperty('--host-height', height ? height + 'px' : '100vh');
      root.current?.style.setProperty('--inline-height', height ? height + 'px' : '1000px');
    };
    app.onhostcontextchanged = () => onHost(app.getHostContext());
    app.ontoolresult = result => {
      if (result.structuredContent?.revision && result.structuredContent.revision !== cardRevision)
        setError('The card version differs from the server. Refresh the app connection and open a fresh card.');
    };
    app.connect().then(() => { onHost(app.getHostContext()); setConnected(true); })
      .catch(() => setStatus('The editor is available. Its host connection could not be established.'));
    return () => { app.close().catch(() => {}); };
  }, []);
  useEffect(() => {
    if (!connected || !app.getHostCapabilities()?.updateModelContext) return;
    // Keep file names, imported media and layer contents within the card.
    app.updateModelContext({ content: [{ type: 'text',
      text: JSON.stringify({ app: 'canvas-workshop', width: project.Width, height: project.Height,
        layerCount: layers.length, selectedType: layer ? kindNames[layer.Kind] : null }) }] }).catch(() => {});
  }, [connected, project.Width, project.Height, layers.length, layer?.Kind]);
  useEffect(() => {
    if (!connected || mode === 'fullscreen') return;
    const observer = new ResizeObserver(() => {
      app.sendSizeChanged({ height: Math.ceil(root.current.getBoundingClientRect().height) }).catch(() => {});
    });
    observer.observe(root.current);
    return () => observer.disconnect();
  }, [connected, mode]);
  useLayoutEffect(() => {
    const observer = new ResizeObserver(([entry]) => setViewport(entry.contentRect));
    observer.observe(stage.current);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    let current = true;
    loadImages(layers).then(value => { if (current) setImages(value); }, err => { if (current) setError(err.message); });
    return () => { current = false; };
  }, [layers]);
  useLayoutEffect(() => {
    paint(canvas.current.getContext('2d'), preview?.project ?? project, images, {
      selected: preview?.selected ?? (tool === 'Move' ? selected : -1),
      scale: canvas.current.width / project.Width, trace: preview?.trace
    });
  }, [project, images, preview, scale, pixelRatio, selected, tool]);

  function keyboard(event) {
    if (event.key === 'Escape') {
      if (!busy && dialog) setDialog('');
      if (drag.current) { drag.current = null; setPreview(null); }
      setTool('Move');
    }
    if (dialog || busy || /^(INPUT|TEXTAREA|SELECT)$/.test(event.target.tagName)) return;
    if (!(event.ctrlKey || event.metaKey)) {
      if (event.key === 'Delete') removeLayer();
      return;
    }
    const key = event.key.toLowerCase();
    const actions = { z: () => travel(event.shiftKey ? 'after' : 'before'), y: () => travel('after'),
      n: () => beginDialog('New canvas'), o: () => openInput.current.click(), s: () => beginDialog('Save project') };
    if (actions[key]) { event.preventDefault(); actions[key](); }
  }

  return <main ref={root} className={'workshop ' + mode} onKeyDown={keyboard} aria-label="Canvas Workshop">
    <header className="topbar">
      <div className="brand"><span className="brand-icon" aria-hidden="true"><i /><i /><i /></span>
        <div><h1>Canvas Workshop</h1><span className="document-name">{filename}</span></div>
      </div>
      <div className="file-actions">
        <button onClick={() => beginDialog('New canvas')} disabled={busy}>New</button>
        <button onClick={() => openInput.current.click()} disabled={busy}>Open</button>
        <button onClick={() => beginDialog('Save project')} disabled={busy}>Save</button>
        <button onClick={() => beginDialog('Export image')} disabled={busy} className="accent">Export</button>
        {canFullscreen && <button className="screen-button" aria-label={mode === 'fullscreen' ? 'Exit full screen' : 'Full screen'}
          title={mode === 'fullscreen' ? 'Exit full screen' : 'Full screen'} onClick={() => run(async () => {
            const result = await app.requestDisplayMode({ mode: mode === 'fullscreen' ? 'inline' : 'fullscreen' });
            setMode(result.mode);
          })}>⛶</button>}
      </div>
      <input ref={openInput} type="file" aria-label="Open artwork" accept={'.canvaswork,' + photoTypes} hidden onChange={e => pickFile(e, false)} />
      <input ref={photoInput} type="file" aria-label="Add photo from file" accept={photoTypes} hidden onChange={e => pickFile(e, true)} />
    </header>
    <div className="toolbar">
      <div className="tool-group" role="group" aria-label="Canvas tools">
        {['Move', 'Brush', 'Line'].map(name => <button key={name} aria-pressed={tool === name} onClick={() => {
          setTool(name); setStatus(name === 'Move' ? 'Drag a layer to move it.' : 'Drag on the canvas to draw.');
        }}>{name}</button>)}
      </div>
      {(tool === 'Brush' || tool === 'Line') && <div className="pen">
        <input aria-label="Brush colour" type="color" value={pen.color.length === 7 ? pen.color : '#' + pen.color.slice(3)}
          onChange={e => setPen({ ...pen, color: e.target.value })} />
        <input aria-label="Brush width" type="number" min="1" max="200" value={pen.width}
          onChange={e => setPen({ ...pen, width: clamp(Number(e.target.value), 1, 200) })} />
      </div>}
      <div className="tool-group undo" role="group" aria-label="History">
        <button onClick={() => travel('before')} disabled={!history.before.length || busy} aria-label="Undo" title="Undo">↶</button>
        <button onClick={() => travel('after')} disabled={!history.after.length || busy} aria-label="Redo" title="Redo">↷</button>
      </div>
      <div className="zoom">
        <button onClick={() => setZoom(null)} aria-pressed={zoom === null}>Fit</button>
        <input aria-label="Zoom percent" type="range" min="1" max="200" value={Math.round(scale * 100)}
          onChange={e => setZoom(Number(e.target.value) / 100)} />
        <output>{Math.round(scale * 100)}%</output>
      </div>
    </div>
    <div className="editor" data-panel={panel}>
      <aside className="layers-panel" aria-label="Layers">
        <div className="panel-head"><h2>Layers</h2><span>{layers.length}</span></div>
        <div className="add-tools">
          <button onClick={() => photoInput.current.click()} disabled={busy || layers.length >= maxLayers}>＋ Photo</button>
          <button onClick={() => addKind(Kind.Text)} disabled={busy || layers.length >= maxLayers}>＋ Text</button>
          <select aria-label="Add shape" value="" disabled={busy || layers.length >= maxLayers}
            onChange={e => { if (e.target.value !== '') addKind(Number(e.target.value)); }}>
            <option value="">＋ Shape</option>
            {kinds.map(kind => <option key={kind} value={kind}>{kindNames[kind]}</option>)}
          </select>
        </div>
        <ol className="layer-list">
          {layers.map((item, index) => ({ item, index })).reverse().map(({ item, index }) => <li key={index}>
            <button aria-pressed={index === selected} className={!item.Visible ? 'layer-hidden' : ''} onClick={() => select(index)}>
              <span className="layer-mark" aria-hidden="true">{['▭', '◯', 'T', '▧', '△', '☆', '➝', '∿'][item.Kind]}</span>
              <span className="layer-label"><strong>{item.Name || 'Layer'}</strong><small>{kindNames[item.Kind]}{item.Visible ? '' : ' · Hidden'}</small></span>
            </button>
          </li>)}
        </ol>
        {!layers.length && <p className="panel-empty">Add a photo, text, or a shape.</p>}
        <div className="layer-actions">
          <button onClick={() => reorder(1)} disabled={!layer || selected === layers.length - 1 || busy}>Raise</button>
          <button onClick={() => reorder(-1)} disabled={selected <= 0 || busy}>Lower</button>
          <button onClick={duplicate} disabled={!layer || layers.length >= maxLayers || busy}>Duplicate</button>
          <button onClick={removeLayer} disabled={!layer || busy}>Delete</button>
        </div>
      </aside>
      <section className={'stage tool-' + tool.toLowerCase()} ref={stage} aria-label="Artwork viewport"
        onDragOver={e => e.preventDefault()} onDrop={e => {
          e.preventDefault();
          const file = e.dataTransfer.files[0];
          if (file) importFile(file, !file.name.toLowerCase().endsWith('.canvaswork'));
        }}>
        <div className="canvas-position">
          <canvas ref={canvas} aria-label="Artwork canvas" tabIndex="0" width={Math.max(1, Math.round(cssWidth * pixelRatio))}
            height={Math.max(1, Math.round(cssHeight * pixelRatio))} style={{ width: cssWidth, height: cssHeight }}
            onPointerDown={down} onPointerMove={e => { const frame = updateGesture(e); if (frame) setPreview(frame); }}
            onPointerUp={e => end(e)} onPointerCancel={e => end(e, true)} onLostPointerCapture={e => end(e, true)} />
        </div>
      </section>
      <aside className="properties-panel" aria-label="Layer properties">
        <div className="panel-head"><h2>Layer properties</h2></div>
        <Inspector key={selected + '/' + inspectorRevision} layer={layer} apply={changeLayer} cutout={changeCutout} tracing={tool === 'Trace'} />
      </aside>
      <div className="panel-tabs" role="group" aria-label="Editor panels">
        {['Layers', 'Properties'].map(name => <button key={name} aria-pressed={panel === name} onClick={() => setPanel(name)}>{name}</button>)}
      </div>
    </div>
    <footer className="statusbar">
      <button onClick={() => beginDialog('Canvas size and crop')} disabled={busy}>Canvas size and crop</button>
      <span role={error && !dialog ? 'alert' : 'status'}>{dialog ? status : (error || status)}</span>
      <span className="dimensions" title={'Canvas Workshop card ' + cardRevision}>{project.Width} × {project.Height} px</span>
    </footer>
    {dialog && <FileDialog key={dialog} mode={dialog} project={dialog === 'New canvas' ? blank() : project}
      filename={filename} close={() => setDialog('')} apply={applyDialog} busy={busy} />}
    {dialog && error && <div className="dialog-error" role="alert">{error}</div>}
  </main>;
}

createRoot(document.getElementById('workshop')).render(<Workshop />);
