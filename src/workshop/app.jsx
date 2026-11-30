import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { App as McpApp } from '@modelcontextprotocol/ext-apps';
import { Inspector, Property, submitOnEnter } from './inspector.jsx';
import { blank, clamp, inversePoint, Kind, kindNames, makeLayer, maxLayers, maxPoints, maxSide, normalizePoint,
  parseLayer, parseProject, resize, stroke } from './model.mjs';
import { hit, loadImages, paint } from './render.mjs';
import { download, photoTypes, projectBlob, readPhoto, readProject, renderImage } from './files.mjs';
import { examples, stock, svgBytes } from './examples.mjs';
import { arrangeLayers, bounds, fitPicture, guidesFrom, localToWorld, measure, paperSizes, rotateLayers, scaleLayers, selectionProject } from './workspace.mjs';
import { dataUrl, printPage, webPage } from './output.mjs';
import { CanvasOptions, Choice, ColorPalette, Dialog, EditorMenu, EffectControls, MaskControls, OutputPreview, useDialogFocus } from './panels.jsx';
import { LayerThumbnail, PictureThumbnail } from './thumbnail.jsx';
import { Ribbon } from './ribbon.jsx';
import { followEdges } from './pixels.mjs';

const app = new McpApp({ name: 'Canvas Workshop', version: '0.1.0' }, { availableDisplayModes: ['inline', 'fullscreen'] },
  { autoResize: false });
const cardRevision = document.documentElement.dataset.cardRevision;
const kinds = [Kind.Rectangle, Kind.Ellipse, Kind.Triangle, Kind.Star, Kind.Arrow, Kind.Diamond, Kind.Callout, Kind.Banner];
const freshHistory = project => ({ current: { project: parseProject(project), selected: -1, selection: [] }, before: [], after: [] });
const makeDocument = (id, project, name) => {
  const history = freshHistory(project);
  return { id, history, name, saved: history.current.project };
};
function Ruler({ pixels, css, origin, units, dpi, vertical }) {
  const factor = measure(units, dpi), scale = css / pixels;
  const target = 42 / scale / factor;
  const base = 10 ** Math.floor(Math.log10(target));
  const gap = ([1, 2, 5, 10].find(step => step * base >= target) || 10) * base;
  const values = [];
  for (let value = Math.ceil(-origin / (gap * factor)) * gap; value * factor < pixels - origin; value += gap)
    values.push([value, (origin + value * factor) * scale]);
  return <svg className={'ruler ' + (vertical ? 'vertical' : 'horizontal')} aria-hidden="true"
    width={vertical ? 20 : css} height={vertical ? css : 20}>
    {values.map(([value, position]) => <g key={position} transform={vertical ? `translate(0 ${position})` : `translate(${position} 0)`}>
      <path d={vertical ? 'M14 0h6' : 'M0 14v6'} />
      <text x={vertical ? 2 : 3} y={vertical ? 10 : 11}>{Number(value.toFixed(3))}</text>
    </g>)}
  </svg>;
}
const initialDefaults = { Units: 'px', Resolution: 96, Width: 1200, Height: 800, Background: '#FFFFFF',
  HighContrast: false, ShowTools: true, Quality: .92 };

function FileDialog({ mode, project, filename, close, apply, busy, hasSelection, defaultQuality }) {
  const focus = useDialogFocus();
  const [width, setWidth] = useState(project.Width);
  const [height, setHeight] = useState(project.Height);
  const [left, setLeft] = useState(0);
  const [top, setTop] = useState(0);
  const [background, setBackground] = useState(project.Background);
  const [name, setName] = useState(filename);
  const [extension, setExtension] = useState('png');
  const [units, setUnits] = useState(project.Units);
  const [dpi, setDpi] = useState(project.Resolution);
  const [lock, setLock] = useState(false);
  const [scope, setScope] = useState('background');
  const [quality, setQuality] = useState(defaultQuality);
  const [matte, setMatte] = useState(false);
  const [duration, setDuration] = useState(2);
  const [fps, setFps] = useState(8);
  const [plays, setPlays] = useState(0);
  const [selection, setSelection] = useState(false);
  const exporting = mode === 'Export image';
  const sizes = mode === 'New canvas' || mode === 'Canvas size and crop';
  const crop = mode === 'Canvas size and crop';
  const number = (label, value, onChange, min, max) => <Property label={label} type="number" required
    value={value} onChange={onChange} min={min} max={max} />;
  const submit = () => apply({ width: +width, height: +height, left: +left, top: +top, units, dpi: +dpi, scope,
    background, name: name.trim(), extension, quality: +quality, matte, duration: +duration, fps: +fps, plays: +plays, selection });
  const factor = measure(units, +dpi || 96);
  const dimension = (label, value, onChange, otherValue, onOtherChange) => <Property label={label + ' (' + units + ')'}
    type="number" required step="any" min={1 / factor} max={maxSide / factor} value={Number((value / factor).toFixed(4))}
    onChange={next => {
      const pixels = Math.round(Number(next) * factor);
      onChange(pixels);
      if (lock && value) onOtherChange(Math.max(1, Math.round(pixels * otherValue / value)));
    }} />;
  return <div className="dialog-backdrop">
    <form ref={focus.ref} className="file-dialog" role="dialog" aria-modal="true" aria-label={mode} onSubmit={e => e.preventDefault()}
      onKeyDown={event => { focus.onKeyDown(event); submitOnEnter(event, submit); }}>
      <h2>{mode}</h2>
      {sizes ? <>
        <label className="field">Preset<select defaultValue="" onChange={event => {
          const size = paperSizes[event.target.value];
          if (size) { setWidth(Math.round(size[0] * dpi / 96)); setHeight(Math.round(size[1] * dpi / 96)); }
        }}><option value="">Custom</option>{Object.keys(paperSizes).map(name => <option key={name}>{name}</option>)}</select></label>
        <div className="field-grid">
          <label className="field">Units<select value={units} onChange={e => setUnits(e.target.value)}>
            {['px','in','cm','mm'].map(item => <option key={item}>{item}</option>)}</select></label>
          {number('Resolution (ppi)', dpi, setDpi, 1, 1200)}
        </div>
        {crop && <label className="field">Resize<select value={scope} onChange={e => setScope(e.target.value)}>
          <option value="background">Background bounds</option><option value="picture">Entire picture</option>
          {hasSelection && <option value="object">Selected object</option>}</select></label>}
        <div className="field-grid">
          {dimension('Width', width, setWidth, height, setHeight)}
          {dimension('Height', height, setHeight, width, setWidth)}
          {crop && scope === 'background' && <>{number('Crop left (px)', left, setLeft, -maxSide, maxSide)}
            {number('Crop top (px)', top, setTop, -maxSide, maxSide)}</>}
        </div>
        <div className="button-wrap"><Property label="Lock proportions" type="checkbox" value={lock} onChange={setLock} />
          <button type="button" onClick={() => { setWidth(height); setHeight(width); }}>Swap orientation</button>
          <button type="button" onClick={() => { setWidth(project.Width); setHeight(project.Height); setUnits(project.Units); setDpi(project.Resolution); setLeft(0); setTop(0); }}>Reset</button></div>
        <Property label="Background (hex)" value={background} onChange={setBackground} required maxLength={9} />
      </> : <>
        <Property label="File name" value={name} onChange={setName} required maxLength={120} />
        {exporting && <>
          <label className="field">Format<select value={extension} onChange={e => {
            setExtension(e.target.value);
            if (e.target.value === 'gif' && Math.max(width, height) > 640) {
              const fit = 640 / Math.max(width, height);
              setWidth(Math.round(width * fit)); setHeight(Math.round(height * fit));
            }
          }}>
            <option value="png">PNG</option><option value="jpg">JPEG</option><option value="tiff">TIFF</option>
            <option value="bmp">BMP</option><option value="gif">GIF</option><option value="html">Web page</option>
          </select></label>
          <div className="field-grid">{number('Output width', width, setWidth, 1, maxSide)}{number('Output height', height, setHeight, 1, maxSide)}</div>
          {!['gif','html'].includes(extension) && number('Output resolution (ppi)', dpi, setDpi, 1, 1200)}
          <Property label="White background" type="checkbox" value={matte} onChange={setMatte} />
          {hasSelection && <Property label="Selected layers only" type="checkbox" value={selection} onChange={setSelection} />}
          {extension === 'jpg' && <><Property label="JPEG quality" type="number" value={quality} onChange={setQuality}
            min=".1" max="1" step=".01" /><p className="panel-empty">Higher quality increases the file size.</p></>}
          {extension === 'gif' && <div className="field-grid">{number('Duration (seconds)', duration, setDuration, 1, 15)}
            {number('Frames per second', fps, setFps, 1, 24)}{number('Plays (0 repeats continuously)', plays, setPlays, 0, 99)}</div>}
        </>}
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
  const nextId = useRef(1);
  const [documents, setDocuments] = useState(() => [makeDocument(0, examples[0].create(), examples[0].id)]);
  const [activeId, setActiveId] = useState(0);
  const active = documents.find(item => item.id === activeId) ?? documents[0];
  const { history, name: filename } = active;
  const updateActive = modify => setDocuments(items => items.map(item => item.id === active.id ? modify(item) : item));
  const setHistory = update => updateActive(item => ({ ...item, history: typeof update === 'function' ? update(item.history) : update }));
  const [defaults, setDefaults] = useState(() => {
    try { return { ...initialDefaults, ...JSON.parse(localStorage.getItem('canvas-workshop-defaults') || '{}') }; }
    catch { return initialDefaults; }
  });
  const [status, setStatus] = useState('Move a layer, or drop a photo onto the canvas.');
  const [error, setError] = useState('');
  const [mode, setMode] = useState('inline');
  const [canFullscreen, setCanFullscreen] = useState(false);
  const [tool, setTool] = useState('Move');
  const [pen, setPen] = useState({ color: '#26726D', width: 8, style: 'plain', opacity: 1 });
  const [panel, setPanel] = useState('Layers');
  const [panelRequest, setPanelRequest] = useState(null);
  const [zoom, setZoom] = useState(null);
  const [viewport, setViewport] = useState({ width: 560, height: 388 });
  const [images, setImages] = useState(new Map());
  const [preview, setPreview] = useState(null);
  const [dialog, setDialog] = useState('');
  const [busy, setBusy] = useState(false);
  const [inspectorRevision, setInspectorRevision] = useState(0);
  const [connected, setConnected] = useState(false);
  const [scratch, setScratch] = useState(false);
  const [grid, setGrid] = useState(false), [snap, setSnap] = useState(false), [showGuides, setShowGuides] = useState(false);
  const [gridSize, setGridSize] = useState(16);
  const [play, setPlay] = useState(false);
  const [time, setTime] = useState(0);
  const [effectPreview, setEffectPreview] = useState(null);
  const [output, setOutput] = useState(null);
  const [print, setPrint] = useState({ orientation: 'portrait', copies: 1, columns: 1, scale: 100, marks: false, position: 'center' });
  const [propertiesVisible, setPropertiesVisible] = useState(true);
  const [layersVisible, setLayersVisible] = useState(true);
  const [relative, setRelative] = useState('canvas');
  const [mask, setMask] = useState({ type: 'ellipse', action: 'keep', angle: 0, softness: 0, target: 'copy', combine: true });
  const [repair, setRepair] = useState({ mode: 'erase', radius: .08, strength: 1, tolerance: 40, global: false, invert: false });
  const [cloneSource, setCloneSource] = useState(null);
  const [cursor, setCursor] = useState(null);
  const [sampleColor, setSampleColor] = useState('');
  const [transfer, setTransfer] = useState(null);
  const [transferInput, setTransferInput] = useState('');
  const [rulers, setRulers] = useState(false);
  const [query, setQuery] = useState(''), [savedSearches, setSavedSearches] = useState([]);
  const drag = useRef(null), pending = useRef(false), canvas = useRef(), stage = useRef(), root = useRef();
  const openInput = useRef(), photoInput = useRef(), replaceInput = useRef(), batchInput = useRef(), folderInput = useRef(),
    clipboard = useRef([]), copiedEffects = useRef(null);
  const { project, selected, selection = [] } = history.current;
  const layers = project.Layers, layer = layers[selected];
  const workspaceBounds = scratch && bounds(layers);
  const origin = scratch ? { X: 36 - Math.min(workspaceBounds?.X ?? 0, 0), Y: 36 - Math.min(workspaceBounds?.Y ?? 0, 0) } : { X: 0, Y: 0 };
  const layoutWidth = Math.max(project.Width, workspaceBounds?.Right ?? 0) + origin.X + (scratch ? 36 : 0);
  const layoutHeight = Math.max(project.Height, workspaceBounds?.Bottom ?? 0) + origin.Y + (scratch ? 36 : 0);
  const fit = Math.max(.01, Math.min(1, (viewport.width - 44) / project.Width, (viewport.height - 44) / project.Height));
  const scale = zoom ?? fit;
  const cssWidth = Math.max(1, Math.round(layoutWidth * scale));
  const cssHeight = Math.max(1, Math.round(layoutHeight * scale));
  const pixelRatio = Math.min(devicePixelRatio || 1, 2, maxSide / Math.max(cssWidth, cssHeight),
    Math.sqrt(24_000_000 / (cssWidth * cssHeight)));

  function commit(next, nextSelected = selected, nextSelection = nextSelected === selected ? selection : nextSelected < 0 ? [] : [nextSelected]) {
    setHistory(value => ({ current: { project: next, selected: nextSelected, selection: nextSelection },
      before: [...value.before.slice(-49), value.current], after: [] }));
    setInspectorRevision(value => value + 1);
    setEffectPreview(null);
  }
  function select(next, additive = false) {
    const group = layers[next]?.Group;
    const targets = group && !additive ? layers.flatMap((item, index) => item.Group === group ? [index] : []) : [next];
    const indices = next < 0 ? [] : additive ? selection.includes(next) ? selection.filter(index => index !== next) : [...selection, next] : targets;
    selectIndices(indices, indices.includes(next) ? next : indices.at(-1) ?? -1);
  }
  function selectIndices(indices, primary = indices.at(-1) ?? -1) {
    setHistory(value => ({ ...value, current: { ...value.current, selected: primary, selection: indices } }));
    if (['Trace','Mask','Repair','Nodes'].includes(tool)) setTool('Move');
    setEffectPreview(null);
    setCloneSource(null);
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
    setEffectPreview(null);
    setCloneSource(null);
    setInspectorRevision(value => value + 1);
  }
  function replace(next, name) {
    const id = nextId.current++;
    setDocuments(items => [...items, makeDocument(id, next, name)]);
    activate(id);
  }
  function activate(id) {
    if (busy || drag.current) return;
    setActiveId(id);
    setZoom(null);
    setTool('Move');
    setPlay(false);
    setEffectPreview(null);
    setCloneSource(null);
    setInspectorRevision(value => value + 1);
  }
  function closeDocument() {
    const rest = documents.filter(item => item.id !== active.id);
    if (!rest.length) {
      const id = nextId.current++;
      rest.push(makeDocument(id, { ...blank(defaults.Width, defaults.Height, defaults.Background),
        Units: defaults.Units, Resolution: defaults.Resolution }, 'untitled'));
    }
    setDocuments(rest);
    setActiveId(rest.at(-1).id);
    setTool('Move'); setZoom(null); setPlay(false); setDialog(''); setEffectPreview(null);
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
    if (next.Kind === Kind.Stroke) setPen(previous => ({ ...previous, color: next.Color, width: next.BrushWidth }));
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
    const order = layers.map((_, index) => index);
    const set = new Set(selection);
    if (Math.abs(delta) === 2) order.sort((a, b) => Math.sign(delta) * (Number(set.has(a)) - Number(set.has(b))));
    else {
      const indices = delta > 0 ? [...order].reverse() : order.slice();
      for (const i of indices) if (set.has(order[i]) && i + delta >= 0 && i + delta < order.length && !set.has(order[i + delta]))
        [order[i], order[i + delta]] = [order[i + delta], order[i]];
    }
    commit({ ...project, Layers: order.map(index => layers[index]) }, order.indexOf(selected),
      order.flatMap((index, i) => set.has(index) ? [i] : []));
    setTool('Move');
  }
  function removeLayer() {
    if (!layer) return;
    const remaining = layers.filter((_, index) => !selection.includes(index));
    const next = Math.min(selected, remaining.length - 1);
    commit({ ...project, Layers: remaining }, next, next < 0 ? [] : [next]);
    setTool('Move');
    setStatus('Deleted ' + layer.Name + '.');
  }
  function paste(source = clipboard.current) {
    if (!source.length) return;
    if (layers.length + source.length > maxLayers) { setError('This project would exceed 250 layers.'); return; }
    const groups = new Map();
    const placed = source.map(item => {
      if (item.Group && !groups.has(item.Group)) groups.set(item.Group, crypto.randomUUID());
      return { ...item, Group: groups.get(item.Group) ?? null, X: clamp(item.X + 18, -32768, 32768),
        Y: clamp(item.Y + 18, -32768, 32768) };
    });
    commit({ ...project, Layers: [...layers, ...placed] }, layers.length + placed.length - 1, placed.map((_, i) => layers.length + i));
    setTool('Move');
  }
  function pasteRendered() {
    if (!clipboard.current.length) return;
    run(async () => {
      const artwork = selectionProject({ ...project, Layers: clipboard.current }, clipboard.current.map((_, index) => index));
      const picture = await renderImage(artwork, 'png');
      const { layer: bitmap } = await readPhoto(new File([picture], 'Clipboard.png', { type: 'image/png' }));
      paste([bitmap]);
    });
  }
  function duplicate() {
    paste(layers.filter((_, index) => selection.includes(index)).map(item => ({ ...item, Name: item.Name.slice(0, 145) + ' copy' })));
  }
  function copy(cut = false) {
    clipboard.current = layers.filter((_, index) => selection.includes(index));
    if (cut) removeLayer();
    else setStatus('Copied ' + selection.length + ' layers.');
  }
  function editSelection(update) {
    if (selection.length) commit({ ...project, Layers: layers.map((item, index) => selection.includes(index) ? update(item) : item) });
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
        const name = file.name.replace(/\.[^.]+$/, '');
        const open = /\.canvaswork$/i.test(file.name) && documents.find(item => item.name === name);
        if (open && open.saved === open.history.current.project) {
          const next = await readProject(file);
          setDocuments(items => items.map(item => item.id === open.id ? makeDocument(item.id, next, name) : item));
          activate(open.id);
        } else replace(await readProject(file), name);
        setStatus(/\.mix$/i.test(file.name) ? 'Imported the saved MIX thumbnail as one image layer.' : 'Opened ' + file.name + '.');
      }
    });
  }
  async function deliver(blob, name) {
    if (connected && app.getHostCapabilities()?.downloadFile) {
      const resource = { uri: 'file:///' + encodeURIComponent(name), mimeType: blob.type,
        blob: (await dataUrl(blob)).split(',')[1] };
      const result = await app.downloadFile({ contents: [{ type: 'resource', resource }] });
      if (result.isError) throw Error('The host declined the download. The picture is still open.');
      return true;
    }
    if (window.parent === window || connected && app.getHostVersion()?.name === 'Pannrum') {
      download(blob, name);
      return true;
    }
    setTransfer({ name, data: blob.type === 'application/json' || blob.type === 'text/html' ?
      await blob.text() : await dataUrl(blob) });
    setDialog('Copy output');
    return false;
  }
  function applyDialog(values) {
    return run(async () => {
      const { width, height, left, top, background, name, extension, units, dpi, scope } = values;
      if (dialog === 'New canvas') {
        replace(parseProject({ ...blank(width, height, background), Units: units, Resolution: dpi }), 'untitled');
        setStatus('Created a new canvas.');
      } else if (dialog === 'Canvas size and crop') {
        const updated = { ...project, Units: units, Resolution: dpi, Background: background };
        if (scope === 'object' && layer)
          commit(parseProject({ ...updated, Layers: layers.map((item, index) => index === selected ? { ...item, Width: width, Height: height } : item) }));
        else if (scope === 'picture')
          commit(parseProject({ ...updated, Width: width, Height: height, Layers: scaleLayers(layers, width / project.Width, height / project.Height) }));
        else commit(resize(updated, width, height, background, left, top));
        setZoom(null);
        setStatus('Updated canvas size and crop.');
      } else {
        if (!name || /[<>:"/\\|?*\u0000-\u001f]/.test(name)) throw Error('Enter a valid file name.');
        if (dialog === 'Export image') {
          const artwork = values.selection ? selectionProject(project, selection) : project;
          const blob = extension === 'html' ? new Blob([await webPage(artwork)], { type: 'text/html' }) :
            await renderImage(artwork, extension, { ...values,
            width: values.selection && width === project.Width ? artwork.Width : width,
            height: values.selection && height === project.Height ? artwork.Height : height });
          if (!await deliver(blob, name + '.' + extension)) return;
          setStatus('Prepared ' + name + '.' + extension + ' for download.');
        } else {
          const basename = name.replace(/\.canvaswork$/i, '');
          if (!basename) throw Error('Enter a file name.');
          if (!await deliver(projectBlob(project), basename + '.canvaswork')) return;
          updateActive(item => ({ ...item, name: basename, saved: project }));
          setStatus('Prepared ' + basename + '.canvaswork for download.');
          if (dialog === 'Save and close') { closeDocument(); return; }
        }
      }
      setDialog('');
    });
  }
  function beginDialog(name) { setError(''); setDialog(name); }
  function openExample(item) {
    replace(item.create(), item.id);
    setPanel('Layers');
    setStatus('Opened ' + item.name + '.');
  }
  function fitContent(onlySelection) {
    const box = bounds(onlySelection ? selection.map(index => layers[index]) : layers);
    if (!box) return;
    run(() => {
      commit(resize(project, Math.max(1, box.Right - box.X), Math.max(1, box.Bottom - box.Y), project.Background, box.X, box.Y));
      setZoom(null);
      setDialog('');
    });
  }
  function zoomTo(onlySelection) {
    const box = bounds(onlySelection ? selection.map(index => layers[index]) : layers);
    if (!box) return;
    const fitBox = Math.min(2, (viewport.width - 44) / (onlySelection ? box.Right - box.X : Math.max(project.Width, box.Right) - Math.min(0, box.X) + 72),
      (viewport.height - 44) / (onlySelection ? box.Bottom - box.Y : Math.max(project.Height, box.Bottom) - Math.min(0, box.Y) + 72));
    setScratch(true); setZoom(clamp(fitBox, .01, 2));
    requestAnimationFrame(() => {
      if (onlySelection && stage.current) {
        const placement = canvas.current.getBoundingClientRect(), view = stage.current.getBoundingClientRect();
        const padX = 36 - Math.min(0, bounds(layers)?.X || 0), padY = 36 - Math.min(0, bounds(layers)?.Y || 0);
        stage.current.scrollBy(placement.left - view.left + (padX + (box.X + box.Right) / 2) * fitBox - view.width / 2,
          placement.top - view.top + (padY + (box.Y + box.Bottom) / 2) * fitBox - view.height / 2);
      }
    });
  }
  function flatten() {
    run(async () => {
      const artwork = selectionProject(project, selection);
      const box = bounds(selection.map(index => layers[index]));
      const result = await readPhoto(new File([await renderImage(artwork, 'png')], 'Rendered selection.png', { type: 'image/png' }));
      if (layers.length >= maxLayers) throw Error('This project already has 250 layers.');
      add({ ...result.layer, X: box.X, Y: box.Y });
    });
  }
  function previewOutput(kind, options = {}) {
    run(async () => {
      const html = kind === 'print' ? await printPage(project, options) : await webPage(project);
      setOutput({ html, name: filename + '-' + kind, kind });
      setDialog('Output preview');
    });
  }
  function batchExport(items) {
    return run(async () => {
      if (items.length > 30) throw Error('Select up to 30 pictures per batch.');
      const names = new Set();
      const files = [];
      let bytes = 0;
      for (const item of items) {
        const artwork = item.history?.current.project ?? await readProject(item);
        const stem = (item.name || 'untitled').replace(/\.[^.]+$/, '').replace(/[<>:"/\\|?*]/g, '-');
        let name = stem, count = 1;
        while (names.has(name.toLowerCase())) name = stem + '-' + ++count;
        names.add(name.toLowerCase());
        const blob = await renderImage(artwork, 'png');
        bytes += blob.size;
        if (bytes > 100 * 1024 * 1024) throw Error('The batch exceeds 100 MB. Try fewer pictures.');
        files.push({ name: name + '.png', blob });
      }
      setOutput({ kind: 'batch', files });
      setDialog('Output preview');
    });
  }
  function saveOptions(draft, guides, custom) {
    run(() => {
      if (dialog === 'Preferences') {
        const revised = parseProject({ ...blank(+draft.Width, +draft.Height, draft.Background),
          Resolution: +draft.Resolution, Units: draft.Units });
        const next = { Width: revised.Width, Height: revised.Height, Background: revised.Background,
          Units: revised.Units, Resolution: revised.Resolution, HighContrast: draft.HighContrast, ShowTools: draft.ShowTools,
          Quality: clamp(Number(draft.Quality) || .92, .1, 1) };
        setDefaults(next);
        try { localStorage.setItem('canvas-workshop-defaults', JSON.stringify(next)); } catch {}
      } else if (dialog === 'Picture properties') {
        const entries = custom.split('\n').filter(line => line.trim()).map(line => {
          const divider = line.indexOf('=');
          if (divider < 1) throw Error('Custom properties use one key=value per line.');
          return [line.slice(0, divider).trim(), line.slice(divider + 1)];
        });
        commit(parseProject({ ...project, Metadata: { ...draft.Metadata, Custom: Object.fromEntries(entries) } }));
      } else {
        const back = { ...draft.Backdrop, Scale: +draft.Backdrop.Scale };
        if (back.Style === 'image') back.Image = back.Asset ? svgBytes(stock[back.Asset]) : back.Image || svgBytes(stock.Coast);
        commit(parseProject({ ...project, Background: draft.Background, Backdrop: back,
          Guides: { X: guidesFrom(guides.X), Y: guidesFrom(guides.Y) } }));
        setShowGuides(true);
      }
      setDialog('');
    });
  }
  function addStock(name) {
    add(makeLayer(Kind.Image, { Name: name, Width: Math.min(260, project.Width), Height: Math.min(160, project.Height),
      X: 0, Y: 0, ImageSvg: svgBytes(stock[name]) }));
  }
  function replaceSource(event) {
    const file = event.target.files[0];
    event.target.value = '';
    if (!file || layer?.Kind !== Kind.Image) return;
    run(async () => {
      const { layer: photo } = await readPhoto(file);
      changeLayer({ ...layer, ImagePng: photo.ImagePng, ImageSvg: photo.ImageSvg,
        Photo: { ...layer.Photo, Repairs: [] } });
    });
  }
  function autoTone() {
    const source = images.get(layer.ImageSvg ? 'svg:' + layer.ImageSvg : layer.ImagePng);
    if (!source) return;
    const thumbnail = Object.assign(document.createElement('canvas'), { width: 24, height: 24 });
    const ctx = thumbnail.getContext('2d');
    ctx.drawImage(source, 0, 0, 24, 24);
    const values = ctx.getImageData(0, 0, 24, 24).data;
    let min = 255, max = 0, sum = 0, count = 0;
    for (let index = 0; index < values.length; index += 4) if (values[index + 3] > 128) {
      const luma = .2126 * values[index] + .7152 * values[index + 1] + .0722 * values[index + 2];
      min = Math.min(min, luma); max = Math.max(max, luma); sum += luma; count++;
    }
    if (count) changeLayer({ ...layer, Brightness: clamp(.52 - sum / count / 255, -.4, .4),
      Photo: { ...layer.Photo, Contrast: clamp(Math.log(Math.max(1, 215 / (max - min || 1))) / Math.log(4), 0, .5) } });
  }
  function point(event) {
    const bounds = canvas.current.getBoundingClientRect();
    return { X: (event.clientX - bounds.left) * layoutWidth / bounds.width - origin.X,
      Y: (event.clientY - bounds.top) * layoutHeight / bounds.height - origin.Y };
  }
  const inCanvas = p => ({ X: clamp(p.X, 0, project.Width), Y: clamp(p.Y, 0, project.Height) });
  const drawPoint = p => scratch ? { X: clamp(p.X, -32768, 32768), Y: clamp(p.Y, -32768, 32768) } : inCanvas(p);
  const photoPoint = p => {
    const local = normalizePoint(layer, inversePoint(layer, p));
    return { X: layer.Photo.FlipHorizontal ? 1 - local.X : local.X, Y: layer.Photo.FlipVertical ? 1 - local.Y : local.Y };
  };
  function paintedStroke(points, name) {
    const next = stroke(points, name === 'Line', pen.color, pen.width);
    return { ...next, Opacity: pen.opacity, Brush: { ...next.Brush, Style: pen.style, Curve: name === 'Curve',
      Closed: name === 'Freeform' }, Name: ['Curve','Freeform'].includes(name) ? name : next.Name };
  }
  function down(event) {
    if (event.button !== 0 || drag.current || pending.current) return;
    const at = point(event);
    if (tool === 'Sample') {
      const x = Math.floor((at.X + origin.X) * canvas.current.width / layoutWidth);
      const y = Math.floor((at.Y + origin.Y) * canvas.current.height / layoutHeight);
      const pixel = canvas.current.getContext('2d').getImageData(x, y, 1, 1).data;
      const hex = '#' + Array.from(pixel.slice(0, 3), value => value.toString(16).padStart(2, '0')).join('');
      setSampleColor(hex); setTool('Move'); setDialog('Palette'); return;
    }
    if (tool === 'Repair' && repair.mode === 'clone' && (event.altKey || !cloneSource)) {
      setCloneSource(photoPoint(at));
      setStatus('Clone source set. Paint on the destination area. Use Alt-click to pick a new source.');
      return;
    }
    if (tool === 'Move') {
      const local = layer && inversePoint(layer, at);
      const resizeHandle = local && Math.hypot(local.X - layer.X - layer.Width, local.Y - layer.Y - layer.Height) < 10 / scale;
      const rotateHandle = local && Math.hypot(local.X - layer.X - layer.Width / 2, local.Y - layer.Y + 11 / scale) < 10 / scale;
      if (resizeHandle || rotateHandle) {
        drag.current = { id: event.pointerId, start: at, index: selected, source: layer, tool: resizeHandle ? 'Resize' : 'Rotate' };
        event.currentTarget.setPointerCapture(event.pointerId); return;
      }
      const index = layers.findLastIndex(item => hit(canvas.current.getContext('2d'), item, at));
      const additive = event.shiftKey || event.ctrlKey || event.metaKey;
      const group = layers[index]?.Group;
      const indices = selection.includes(index) ? selection : group ? layers.flatMap((item, i) => item.Group === group ? [i] : []) : [index];
      if (additive || !selection.includes(index)) select(index, additive);
      if (additive) return;
      if (index < 0) return;
      drag.current = { id: event.pointerId, start: at, index, indices, source: layers[index], tool };
    } else if (tool === 'Pan') {
      drag.current = { id: event.pointerId, tool, x: event.clientX, y: event.clientY, left: stage.current.scrollLeft, top: stage.current.scrollTop };
    } else if (tool === 'Nodes' && layer?.Kind === Kind.Stroke) {
      const target = normalizePoint(layer, inversePoint(layer, at));
      const near = layer.Path.findIndex(node => Math.hypot((node.X - target.X) * layer.Width, (node.Y - target.Y) * layer.Height) < 10 / scale);
      if (event.altKey && near >= 0 && layer.Path.length > 1) { changeLayer({ ...layer, Path: layer.Path.filter((_, i) => i !== near) }); return; }
      if (near < 0 && layer.Path.length >= maxPoints) return;
      const path = near < 0 ? [...layer.Path, target] : layer.Path.slice();
      drag.current = { id: event.pointerId, tool, index: selected, node: near >= 0 ? near : path.length - 1, path };
    } else if (!['Trace','Mask','Repair'].includes(tool) || layer?.Kind === Kind.Image) {
      drag.current = { id: event.pointerId, points: [drawPoint(at)], tool, additive: event.shiftKey };
    }
    if (drag.current) event.currentTarget.setPointerCapture(event.pointerId);
  }
  function updateGesture(event) {
    const gesture = drag.current;
    if (!gesture || gesture.id !== event.pointerId) return;
    const at = point(event);
    if (gesture.tool === 'Pan') {
      stage.current.scrollTo(gesture.left + gesture.x - event.clientX, gesture.top + gesture.y - event.clientY);
      return;
    }
    if (gesture.tool === 'Nodes') {
      gesture.path[gesture.node] = normalizePoint(layer, inversePoint(layer, at));
      gesture.next = layers.map((item, index) => index === selected ? { ...item, Path: gesture.path.slice() } : item);
      return { project: { ...project, Layers: gesture.next }, selected };
    }
    if (gesture.tool === 'Resize' || gesture.tool === 'Rotate') {
      const source = gesture.source;
      const local = inversePoint(source, at);
      const delta = inversePoint(source, gesture.start);
      const cx = source.X + source.Width / 2, cy = source.Y + source.Height / 2;
      const angle = (Math.atan2(at.Y - cy, at.X - cx) - Math.atan2(gesture.start.Y - cy, gesture.start.X - cx)) * 180 / Math.PI;
      const width = clamp(source.Width + local.X - delta.X, 1, maxSide);
      const height = clamp(event.shiftKey ? width * source.Height / source.Width : source.Height + local.Y - delta.Y, 1, maxSide);
      const next = gesture.tool === 'Resize' ? { ...source, Width: width, Height: height } :
        { ...source, Angle: (source.Angle + angle + 360) % 360 };
      gesture.next = layers.map((item, index) => index === gesture.index ? next : item);
      return { project: { ...project, Layers: gesture.next }, selected: gesture.index };
    }
    if (gesture.tool === 'Move') {
      const { source, start, index } = gesture;
      const nearest = (value, guides) => {
        if (!snap || event.altKey) return value;
        const position = guides.find(guide => Math.abs(guide - value) < 8 / scale);
        return position ?? Math.round(value / gridSize) * gridSize;
      };
      const dx = nearest(source.X + at.X - start.X, project.Guides.X) - source.X;
      const dy = nearest(source.Y + at.Y - start.Y, project.Guides.Y) - source.Y;
      gesture.next = layers.map((item, i) => gesture.indices.includes(i) ?
        { ...item, X: clamp(Math.round((item.X + dx) * 10) / 10, -32768, 32768),
          Y: clamp(Math.round((item.Y + dy) * 10) / 10, -32768, 32768) } : item);
      gesture.moved = dx || dy;
      return { project: { ...project, Layers: gesture.next }, selected: gesture.indices };
    }
    const last = gesture.points.at(-1), next = drawPoint(at);
    if (Math.hypot(last.X - next.X, last.Y - next.Y) > .25) {
      if (['Line','Region'].includes(gesture.tool) && gesture.points.length === 2 || gesture.points.length === maxPoints)
        gesture.points[gesture.points.length - 1] = next;
      else gesture.points.push(next);
    }
    if (['Trace','Mask','Repair','Region'].includes(gesture.tool))
      return { project, selected, trace: [...gesture.points], region: gesture.tool === 'Region' };
    return { project: { ...project, Layers: [...layers, paintedStroke(gesture.points, gesture.tool)] }, selected: -1 };
  }
  function end(event, cancel = false) {
    if (!drag.current || drag.current.id !== event.pointerId) return;
    if (!cancel) updateGesture(event);
    const gesture = drag.current;
    drag.current = null;
    setPreview(null);
    if (cancel) return;
    if (gesture.tool === 'Move') {
      if (gesture.next && gesture.moved) commit({ ...project, Layers: gesture.next }, gesture.index, gesture.indices);
    } else if (['Resize','Rotate','Nodes'].includes(gesture.tool)) {
      if (gesture.next) commit({ ...project, Layers: gesture.next });
    } else if (gesture.tool === 'Region') {
      const [a, b = a] = gesture.points;
      const touched = layers.flatMap((item, index) => item.Visible &&
        item.X < Math.max(a.X, b.X) && item.Y < Math.max(a.Y, b.Y) &&
        item.X + item.Width > Math.min(a.X, b.X) && item.Y + item.Height > Math.min(a.Y, b.Y) ? [index] : []);
      selectIndices(gesture.additive ? [...new Set([...selection, ...touched])] : touched);
    } else if (gesture.tool === 'Repair') {
      if (layer.Photo.Repairs.length >= 80) { setError('This layer already has 80 repair edits.'); return; }
      const applied = { Mode: repair.mode, Points: gesture.points.map(photoPoint), Source: cloneSource ? [cloneSource] : [],
        Radius: clamp(repair.radius, .001, 1), Strength: clamp(repair.strength, 0, 1),
        Tolerance: clamp(repair.tolerance, 0, 255), Global: repair.global, Invert: repair.invert };
      changeLayer({ ...layer, Photo: { ...layer.Photo, Repairs: [...layer.Photo.Repairs, applied] } });
    } else if (gesture.tool === 'Mask') {
      let points = gesture.points.map(p => normalizePoint(layer, inversePoint(layer, p)));
      if (mask.type === 'edge') {
        const source = images.get(layer.ImageSvg ? 'svg:' + layer.ImageSvg : layer.ImagePng);
        if (source) points = followEdges(source, points.map(p => ({ X: layer.Photo.FlipHorizontal ? 1 - p.X : p.X,
          Y: layer.Photo.FlipVertical ? 1 - p.Y : p.Y }))).map(p => ({ X: layer.Photo.FlipHorizontal ? 1 - p.X : p.X,
          Y: layer.Photo.FlipVertical ? 1 - p.Y : p.Y }));
      }
      const type = mask.type === 'edge' ? 'trace' : mask.type;
      const xs = points.map(p => p.X), ys = points.map(p => p.Y), X = Math.min(...xs), Y = Math.min(...ys);
      if (points.length < (type === 'trace' ? 3 : 2) || Math.max(...xs) === X || Math.max(...ys) === Y) return;
      if (mask.combine && layer.Masks.length >= 20) { setError('This layer already has 20 masks.'); return; }
      const entry = { Type: type, Mode: mask.action === 'erase' ? 'erase' : 'keep', X, Y,
        Width: Math.max(.001, Math.max(...xs) - X), Height: Math.max(.001, Math.max(...ys) - Y),
        Angle: clamp(mask.angle, -360, 360), Softness: clamp(mask.softness, 0, 1), Points: type === 'trace' ? points : [] };
      const edited = { ...layer, Masks: [...(mask.combine ? layer.Masks : []), entry] };
      if (mask.action !== 'cutout') changeLayer(edited);
      else {
        const copy = { ...edited, Name: (layer.Name.slice(0, 142) + ' cutout'), Group: null };
        if (mask.target === 'new') replace({ ...blank(project.Width, project.Height, '#00FFFFFF'), Layers: [copy] }, 'cutout');
        else if (mask.target === 'clipboard') { clipboard.current = [copy]; setStatus('Copied cutout to the editor clipboard.'); }
        else add(copy);
      }
      setTool('Move');
    } else if (gesture.tool === 'Trace') {
      const path = gesture.points.map(p => normalizePoint(layer, inversePoint(layer, p)));
      const area = Math.abs(path.reduce((sum, p, i) => {
        const next = path[(i + 1) % path.length];
        return sum + p.X * next.Y - p.Y * next.X;
      }, 0)) * layer.Width * layer.Height / 2;
      if (path.length < 3 || area < 1) { setStatus('Draw a closed area to apply the cutout.'); return; }
      changeLayer({ ...layer, Photo: { ...layer.Photo, Cutout: 2 }, Path: path });
      setTool('Move');
    } else if (gesture.tool !== 'Pan') add(paintedStroke(gesture.points, gesture.tool));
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
    loadImages(layers, project.Backdrop).then(value => { if (current) setImages(value); }, err => { if (current) setError(err.message); });
    return () => { current = false; };
  }, [layers, project.Backdrop]);
  useEffect(() => {
    if (!play) return;
    let frame;
    const start = performance.now();
    const update = now => { setTime((now - start) % 2000 / 2000); frame = requestAnimationFrame(update); };
    frame = requestAnimationFrame(update);
    return () => cancelAnimationFrame(frame);
  }, [play]);
  useLayoutEffect(() => {
    const source = preview?.project ?? project;
    const edited = effectPreview && selected >= 0 ? { ...source,
      Layers: source.Layers.map((item, index) => index === selected ? { ...item, Effects: [...item.Effects, effectPreview] } : item) } : source;
    paint(canvas.current.getContext('2d'), edited, images, {
      selected: play ? -1 : (preview?.selected ?? (tool === 'Move' || tool === 'Nodes' ? selection : -1)),
      scale: canvas.current.width / layoutWidth, scaleY: canvas.current.height / layoutHeight,
      trace: preview?.trace, region: preview?.region, origin, nodes: tool === 'Nodes',
      grid: grid ? gridSize : 0, guides: showGuides, time: play ? time : undefined,
      brush: tool === 'Repair' && layer ? { pointer: cursor, radius: Math.max(1, repair.radius * Math.min(layer.Width, layer.Height)),
        source: repair.mode === 'clone' && cloneSource ? localToWorld(layer, {
          X: layer.Photo.FlipHorizontal ? 1 - cloneSource.X : cloneSource.X,
          Y: layer.Photo.FlipVertical ? 1 - cloneSource.Y : cloneSource.Y
        }) : null } : null
    });
  }, [project, images, preview, scale, pixelRatio, selected, selection, tool, cssWidth, cssHeight,
    layoutWidth, layoutHeight, origin.X, origin.Y, grid, gridSize, showGuides, play, time, effectPreview, layer, cloneSource,
    repair.mode, repair.radius, tool === 'Repair' ? cursor : null]);
  useEffect(() => {
    const list = root.current.querySelector('.layer-list');
    const focused = list?.querySelector('[aria-pressed=true]');
    if (!focused || !list.clientHeight) return;
    const item = focused.getBoundingClientRect(), visible = list.getBoundingClientRect();
    if (item.top < visible.top) list.scrollTop += item.top - visible.top;
    if (item.bottom > visible.bottom) list.scrollTop += item.bottom - visible.bottom;
  }, [selected, layers, panel]);

  function keyboard(event) {
    if (event.key === 'Escape') {
      if (!busy && dialog) setDialog('');
      if (drag.current) { drag.current = null; setPreview(null); }
      setTool('Move');
      setEffectPreview(null);
    }
    if (dialog || busy || /^(INPUT|TEXTAREA|SELECT)$/.test(event.target.tagName)) return;
    if (!(event.ctrlKey || event.metaKey)) {
      if (event.key === 'Delete') removeLayer();
      if (event.key === 'F2') { event.preventDefault(); setPropertiesVisible(value => !value); }
      if (event.key === 'F3') { event.preventDefault(); setLayersVisible(value => !value); }
      if (event.key === 'F6' || event.key === 'F9') {
        event.preventDefault();
        const regions = [canvas.current, root.current.querySelector('.layers-panel button'), root.current.querySelector('.properties-panel input')].filter(item => item?.offsetParent);
        if (event.key === 'F9') regions[1]?.focus();
        else regions[(regions.indexOf(event.target) + 1) % regions.length]?.focus();
      }
      if (event.key.startsWith('Arrow') && selection.length) {
        event.preventDefault();
        const step = event.shiftKey ? gridSize : 1;
        editSelection(item => ({ ...item, X: clamp(item.X + (event.key === 'ArrowLeft' ? -step : event.key === 'ArrowRight' ? step : 0), -32768, 32768),
          Y: clamp(item.Y + (event.key === 'ArrowUp' ? -step : event.key === 'ArrowDown' ? step : 0), -32768, 32768) }));
      }
      return;
    }
    const key = event.key.toLowerCase();
    const actions = { z: () => travel(event.shiftKey ? 'after' : 'before'), y: () => travel('after'),
      n: () => beginDialog('New canvas'), o: () => openInput.current.click(), s: () => beginDialog('Save project'),
      a: () => selectIndices(layers.map((_, index) => index)), c: () => copy(), x: () => copy(true), v: () => paste(),
      d: duplicate, g: () => groupSelection(event.shiftKey), arrowup: () => reorder(1), arrowdown: () => reorder(-1) };
    if (actions[key]) { event.preventDefault(); actions[key](); }
  }
  function groupSelection(clear = false) {
    if (!clear && selection.length < 2) return;
    const id = clear ? null : crypto.randomUUID();
    editSelection(item => ({ ...item, Group: id }));
  }
  function setEditorTool(name) {
    setTool(name);
    setEffectPreview(null);
    setStatus(({ Move: 'Drag a layer to move it.', Pan: 'Drag to pan the workspace.', Nodes: 'Drag a node to move it, click to add one, or Alt-click to remove one.',
      Mask: 'Draw the mask on the selected image.', Repair: 'Paint the affected area. For clone, click the source first.',
      Region: 'Drag a region to select layers. Hold Shift to add to the selection.' })[name] || 'Drag on the canvas to draw.');
  }
  function showInspector(section) {
    setPropertiesVisible(true);
    setPanel('Properties');
    setPanelRequest({ section });
  }
  useLayoutEffect(() => {
    if (!panelRequest) return;
    const properties = root.current.querySelector('.properties-panel');
    const details = properties?.querySelector(`details[data-section="${panelRequest.section}"]`);
    if (details) {
      details.open = true;
      details.scrollIntoView({ block: 'nearest' });
      details.querySelector('summary')?.focus({ preventScroll: true });
    }
  }, [panelRequest]);
  const closeDialog = () => { setDialog(''); setError(''); };
  const editAvailable = selection.length > 0 && !busy;
  const needsLayer = layer ? '' : 'Select a layer first.';
  const needsImage = layer?.Kind === Kind.Image ? '' : 'Select an image layer first.';
  const needsText = layer?.Kind === Kind.Text ? '' : 'Select a text layer first.';
  const needsFill = !layer || layer.Kind === Kind.Image ? 'Select a text, shape, or drawing layer first.' : '';
  const command = (label, run, unavailable = '') => ({ label, run, unavailable });
  const inspect = (label, section, unavailable = needsLayer) => command(label, () => showInspector(section), unavailable);
  const dialogCommand = label => command(label, () => beginDialog(label));
  const drawing = label => command('Draw ' + label.toLowerCase(), () => setEditorTool(label));
  const ribbonGroups = [
    { id: 'text', label: 'Text', actions: [
      command('Insert text', () => { if (layers.length < maxLayers) { addKind(Kind.Text); showInspector('typography'); } },
        layers.length >= maxLayers ? 'This picture has reached its layer limit.' : ''),
      inspect('Format or bend text', 'typography', needsText), inspect('Text effects', 'effects', needsText)
    ] },
    { id: 'crop', label: 'Crop & size', actions: [
      dialogCommand('Canvas size and crop'), inspect('Crop, erase, or cut out', 'masks', needsImage),
      inspect('Transform layer', 'transform'), command('Fit background to selection', () => fitContent(true), needsLayer),
      command('Fit picture to background', () => run(() => commit(parseProject(fitPicture(project)))), needsLayer && !layers.length ? needsLayer : '')
    ] },
    { id: 'templates', label: 'Templates', actions: examples.map(item => command(item.name, () => openExample(item))) },
    { id: 'draw', label: 'Draw & paint', actions: [
      ...['Brush', 'Line', 'Curve', 'Freeform'].map(drawing),
      command('Edit path nodes', () => setEditorTool('Nodes'), layer?.Kind === Kind.Stroke ? '' : 'Select a drawing layer first.'),
      ...kinds.map(kind => command('Insert ' + kindNames[kind].toLowerCase(), () => addKind(kind),
        layers.length >= maxLayers ? 'This picture has reached its layer limit.' : ''))
    ] },
    { id: 'fill', label: 'Fill', actions: [
      inspect('Gradient and pattern', 'appearance', needsFill), dialogCommand('Palette'), dialogCommand('Background and guides')
    ] },
    { id: 'edge', label: 'Edge', actions: [
      inspect('Outline settings', 'appearance', needsFill), inspect('Soft edge', 'soft-edge'),
      inspect('Stroke and arrowheads', 'brush', layer?.Kind === Kind.Stroke ? '' : 'Select a drawing layer first.')
    ] },
    { id: 'retouch', label: 'Retouch', actions: [
      inspect('Photo adjustments', 'photo', needsImage), inspect('Local photo repair', 'repair', needsImage),
      command('Auto tone', autoTone, needsImage)
    ] },
    { id: 'effects', label: 'Effects', actions: [inspect('Effects stack', 'effects'), inspect('Drop shadow and fade', 'shadow')] },
    { id: 'web', label: 'Web effects', actions: [
      inspect('Links, rollover, and animation', 'web'), command('Preview web page', () => previewOutput('web')),
      command(play ? 'Pause animation' : 'Play animation', () => setPlay(value => !value))
    ] },
    { id: 'output', label: 'Output', actions: [
      dialogCommand('Save project'), dialogCommand('Export image'), dialogCommand('Print layout'),
      command('Export open projects', () => batchExport(documents))
    ] }
  ];

  return <main ref={root} className={'workshop ' + mode + (defaults.HighContrast ? ' high-contrast' : '')}
    onKeyDown={keyboard} aria-label="Canvas Workshop">
    <header className="topbar">
      <div className="brand"><span className="brand-icon" aria-hidden="true"><i /><i /><i /></span>
        <div><h1>Canvas Workshop</h1><span className="document-name">{filename}</span></div>
      </div>
      <div className="file-actions">
        <EditorMenu name="File" disabled={busy}>
          <button onClick={() => beginDialog('New canvas')}>New canvas</button>
          <button onClick={() => openInput.current.click()}>Open file</button>
          <details className="menu-submenu"><summary>Open Examples</summary>
            {examples.map(item => <button key={item.id} title={item.category} onClick={() => openExample(item)}>{item.name}</button>)}
          </details>
          <button onClick={() => beginDialog('Save project')}>Save project</button>
          <button onClick={() => beginDialog('Export image')}>Export image</button>
          <button onClick={() => previewOutput('web')}>Web preview</button>
          <button onClick={() => beginDialog('Print layout')}>Print and reprints</button>
          <button onClick={() => batchExport(documents)}>Export open projects</button>
          <button onClick={() => batchInput.current.click()}>Export selected files</button>
        <button onClick={() => folderInput.current.click()}>Export a folder</button>
          <button onClick={() => beginDialog('Picture properties')}>Picture properties</button>
        <button onClick={() => beginDialog('Find open pictures')}>Find open pictures</button>
          <button onClick={() => beginDialog('Format support')}>Format support</button>
          <button onClick={() => { setTransferInput(''); beginDialog('Paste project data'); }}>Paste project data</button>
          <button onClick={() => active.saved === project ? closeDocument() : beginDialog('Close picture')}>Close picture</button>
        </EditorMenu>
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
      <input ref={replaceInput} type="file" aria-label="Replace image source" accept={photoTypes} hidden onChange={replaceSource} />
      <input ref={batchInput} type="file" aria-label="Batch files" accept={'.canvaswork,' + photoTypes} multiple hidden onChange={event => {
        const files = Array.from(event.target.files); event.target.value = ''; if (files.length) batchExport(files);
      }} />
      <input ref={folderInput} type="file" aria-label="Batch folder" webkitdirectory="" multiple hidden onChange={event => {
        const files = Array.from(event.target.files).filter(file => /\.(canvaswork|svg|png|jpe?g|webp|gif|bmp|avif|ico|mix)$/i.test(file.name));
        event.target.value = '';
        if (files.length) batchExport(files);
        else setStatus('The folder has no supported pictures.');
      }} />
    </header>
    {defaults.ShowTools && <Ribbon groups={ribbonGroups} disabled={busy} />}
    <div className="toolbar">
      {defaults.ShowTools && <div className="tool-group" role="group" aria-label="Canvas tools">
        {['Move', 'Brush', 'Line'].map(name => <button key={name} aria-pressed={tool === name} onClick={() => {
          setEditorTool(name);
        }}>{name}</button>)}
        <EditorMenu name="More tools">
          {['Region','Pan','Curve','Freeform','Nodes'].map(name => <button key={name} disabled={name === 'Nodes' && layer?.Kind !== Kind.Stroke}
            onClick={() => setEditorTool(name)}>{name === 'Nodes' ? 'Edit path nodes' : name}</button>)}
        </EditorMenu>
      </div>}
      {['Brush','Line','Curve','Freeform'].includes(tool) && <div className="pen">
        <input aria-label="Brush colour" type="color" value={pen.color.length === 7 ? pen.color : '#' + pen.color.slice(3)}
          onChange={e => setPen({ ...pen, color: e.target.value })} />
        <input aria-label="Brush width" type="number" min="1" max="200" value={pen.width}
          onChange={e => setPen({ ...pen, width: clamp(Number(e.target.value), 1, 200) })} />
        <select aria-label="Drawing brush" value={pen.style} onChange={e => setPen({ ...pen, style: e.target.value })}>
          {['plain','chalk','marker','stamp','ribbon','theme'].map(style => <option key={style}>{style}</option>)}</select>
        <input aria-label="Brush opacity" type="range" min="0.05" max="1" step=".05" value={pen.opacity}
          onChange={e => setPen({ ...pen, opacity: +e.target.value })} />
      </div>}
      <div className="tool-group undo" role="group" aria-label="History">
        <button onClick={() => travel('before')} disabled={!history.before.length || busy} aria-label="Undo" title="Undo">↶</button>
        <button onClick={() => travel('after')} disabled={!history.after.length || busy} aria-label="Redo" title="Redo">↷</button>
      </div>
      <EditorMenu name="Edit" disabled={busy}>
        <button disabled={!editAvailable} onClick={() => copy()}>Copy layers</button>
        <button disabled={!editAvailable} onClick={() => copy(true)}>Cut layers</button>
        <button disabled={!clipboard.current.length} onClick={() => paste()}>Paste editable layers</button>
        <button disabled={!clipboard.current.length} onClick={pasteRendered}>Paste as a bitmap</button>
        <button disabled={!editAvailable} onClick={flatten}>Rasterize selection as copy</button>
        <button onClick={() => selectIndices(layers.map((_, index) => index))}>Select all</button>
        <button onClick={() => selectIndices(layers.flatMap((item, index) => item.X < project.Width && item.Y < project.Height &&
          item.X + item.Width > 0 && item.Y + item.Height > 0 ? [index] : []))}>Select in background</button>
        <button onClick={() => select(-1)}>Select none</button>
        <button onClick={() => beginDialog('History')}>Command history</button>
      </EditorMenu>
      <EditorMenu name="Arrange" disabled={!editAvailable}>
        <button onClick={() => groupSelection()} disabled={selection.length < 2}>Group selection</button>
        <button onClick={() => groupSelection(true)}>Ungroup selection</button>
        <button onClick={() => reorder(2)}>Bring to front</button><button onClick={() => reorder(-2)}>Send to back</button>
        <button onClick={() => commit({ ...project, Layers: rotateLayers(layers, selection, 90) })}>Rotate 90° right</button>
        <button onClick={() => commit({ ...project, Layers: rotateLayers(layers, selection, -90) })}>Rotate 90° left</button>
        <Choice label="Align relative to" value={relative} change={setRelative} options={['canvas','selection']} />
        {['Left','Center','Right','Top','Middle','Bottom'].map(operation => <button key={operation}
          onClick={() => commit({ ...project, Layers: arrangeLayers(project, selection, operation, relative) })}>Align {operation.toLowerCase()}</button>)}
      </EditorMenu>
      <EditorMenu name="View">
        <button onClick={() => { setScratch(false); setZoom(null); }}>Fit background</button>
        <button onClick={() => zoomTo(false)}>Fit all content</button>
        <button disabled={!editAvailable} onClick={() => zoomTo(true)}>Fit selection</button>
        <button onClick={() => setScratch(value => !value)}>{scratch ? 'Hide scratch area' : 'Show scratch area'}</button>
        <button onClick={() => setRulers(value => !value)}>{rulers ? 'Hide rulers' : 'Show rulers'}</button>
        <button onClick={() => setLayersVisible(value => !value)}>{layersVisible ? 'Hide layers' : 'Show layers'}</button>
        <button onClick={() => setPropertiesVisible(value => !value)}>{propertiesVisible ? 'Hide properties' : 'Show properties'}</button>
        <button onClick={() => setPlay(value => !value)}>{play ? 'Pause animation' : 'Play animation'}</button>
        <button onClick={() => beginDialog('Background and guides')}>Background and guides</button>
        <button disabled={!layers.length} onClick={() => run(() => commit(parseProject(fitPicture(project))))}>Fit picture to background</button>
        <button onClick={() => beginDialog('Preferences')}>Preferences</button>
        <button onClick={() => beginDialog('Shortcuts')}>Shortcuts</button>
      </EditorMenu>
      <div className="zoom">
        <button onClick={() => setZoom(null)} aria-pressed={zoom === null}>Fit</button>
        <input aria-label="Zoom percent" type="range" min="1" max="200" value={Math.round(scale * 100)}
          onChange={e => setZoom(Number(e.target.value) / 100)} />
        <input type="number" aria-label="Exact zoom percent" min="1" max="200" value={Math.round(scale * 100)}
          onChange={e => setZoom(clamp(+e.target.value, 1, 200) / 100)} />
      </div>
    </div>
    <nav className="document-tabs" aria-label="Open pictures">
      {documents.map(item => <button key={item.id} aria-current={item.id === active.id ? 'page' : undefined}
        title={item.saved !== item.history.current.project ? 'Unsaved changes' : item.name}
        disabled={busy} onClick={() => activate(item.id)}><PictureThumbnail project={item.history.current.project} />
          {item.name}{item.saved !== item.history.current.project ? ' •' : ''}</button>)}
    </nav>
    <div className="editor" data-panel={panel} data-hide-layers={!layersVisible} data-hide-properties={!propertiesVisible}>
      <aside className="layers-panel" aria-label="Layers" hidden={!layersVisible}>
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
        <EditorMenu name="Stock artwork" disabled={busy || layers.length >= maxLayers}>
          {Object.keys(stock).map(name => <button key={name} onClick={() => addStock(name)}>{name}</button>)}
        </EditorMenu>
        <ol className="layer-list">
          {layers.map((item, index) => ({ item, index })).reverse().map(({ item, index }) => <li key={index}>
            <button aria-pressed={selection.includes(index)} className={!item.Visible ? 'layer-hidden' : ''}
              onClick={event => select(index, event.shiftKey || event.ctrlKey || event.metaKey)}>
              <span className="layer-mark" aria-hidden="true"><LayerThumbnail layer={item} /></span>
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
      <section className={'stage tool-' + tool.toLowerCase() + (scratch ? ' show-scratch' : '')} ref={stage} aria-label="Artwork viewport"
        onDragOver={e => e.preventDefault()} onDrop={e => {
          e.preventDefault();
          const file = e.dataTransfer.files[0];
          if (file) importFile(file, !file.name.toLowerCase().endsWith('.canvaswork'));
        }}>
        <div className="canvas-position"><div className="canvas-area">
          {rulers && <><Ruler pixels={layoutWidth} css={cssWidth} origin={origin.X} units={project.Units} dpi={project.Resolution} />
            <Ruler pixels={layoutHeight} css={cssHeight} origin={origin.Y} units={project.Units} dpi={project.Resolution} vertical /></>}
          <canvas ref={canvas} aria-label="Artwork canvas" tabIndex="0" width={Math.max(1, Math.round(cssWidth * pixelRatio))}
            height={Math.max(1, Math.round(cssHeight * pixelRatio))} style={{ width: cssWidth, height: cssHeight }}
            onPointerDown={down} onPointerMove={e => { setCursor(point(e)); const frame = updateGesture(e); if (frame) setPreview(frame); }}
            onPointerLeave={() => setCursor(null)}
            onPointerUp={e => end(e)} onPointerCancel={e => end(e, true)} onLostPointerCapture={e => end(e, true)} />
        </div></div>
      </section>
      <aside className="properties-panel" aria-label="Layer properties" hidden={!propertiesVisible}>
        <div className="panel-head"><h2>Layer properties</h2></div>
        <Inspector key={active.id + '/' + selected + '/' + inspectorRevision} layer={layer} apply={changeLayer} cutout={changeCutout} tracing={tool === 'Trace'}
          advanced={layer && <>
            <div className="button-wrap"><button type="button" onClick={() => beginDialog('Palette')}>Palette</button>
              {layer.Kind !== Kind.Image && <EditorMenu name="Fill with stock">
                {Object.keys(stock).map(name => <button key={name} type="button" onClick={() => changeLayer({ ...layer,
                  Appearance: { ...layer.Appearance, Pattern: 'image', PatternImage: svgBytes(stock[name]) } })}>{name}</button>)}
              </EditorMenu>}</div>
            <EffectControls layer={layer} preview={setEffectPreview}
              commit={effect => run(() => editSelection(item => item.Effects.length >= 12 ? item :
                parseLayer({ ...item, Effects: [...item.Effects, effect] })))}
              remove={index => changeLayer({ ...layer, Effects: layer.Effects.filter((_, i) => i !== index) })}
              copy={() => { copiedEffects.current = layer.Effects; setStatus('Copied effect stack.'); }}
              paste={() => { if (copiedEffects.current) editSelection(item => ({ ...item, Effects: copiedEffects.current })); }}
              applyStyle={() => changeLayer({ ...layer, Appearance: { ...layer.Appearance, ShadowX: 2, ShadowY: 5, ShadowBlur: 8 },
                Effects: [{ Name: 'Emboss', Amount: .65, Color: '#E5AB72', Angle: 45, Bevel: .35, Light: .6 }] })} />
            {layer.Kind === Kind.Image && <MaskControls mask={mask} setMask={setMask} repair={repair} setRepair={setRepair}
              start={setEditorTool} replace={() => replaceInput.current.click()} auto={autoTone}
              clear={what => changeLayer(what === 'mask' ? { ...layer, Masks: [], Path: null, Photo: { ...layer.Photo, Cutout: 0 } } :
                { ...layer, Photo: { ...layer.Photo, Repairs: what === 'all' ? [] : layer.Photo.Repairs.slice(0, -1) } })} />}
          </>} />
      </aside>
      <div className="panel-tabs" role="group" aria-label="Editor panels">
        {['Layers', 'Properties'].map(name => <button key={name} aria-pressed={panel === name} onClick={() => setPanel(name)}>{name}</button>)}
      </div>
    </div>
    <footer className="statusbar">
      <button onClick={() => beginDialog('Canvas size and crop')} disabled={busy}>Canvas size and crop</button>
      <span role={error && !dialog ? 'alert' : 'status'}>{dialog ? status : (error || status)}</span>
      {cursor && <span className="cursor-readout">{Math.round(cursor.X)}, {Math.round(cursor.Y)} px</span>}
      {layer && <span className="cursor-readout">{Math.round(layer.Width)} × {Math.round(layer.Height)}</span>}
      <span className="dimensions" title={'Canvas Workshop card ' + cardRevision}>{project.Width} × {project.Height} px</span>
    </footer>
    {['New canvas','Canvas size and crop','Save project','Save and close','Export image'].includes(dialog) &&
      <FileDialog key={dialog} mode={dialog} project={dialog === 'New canvas' ? { ...blank(), ...defaults } : project}
        filename={filename} close={closeDialog} apply={applyDialog} busy={busy} hasSelection={!!selection.length} defaultQuality={defaults.Quality} />}
    {['Preferences','Background and guides','Picture properties'].includes(dialog) && <CanvasOptions key={dialog}
      mode={dialog} project={project} defaults={defaults} close={closeDialog} save={saveOptions} fit={fitContent}
      showGrid={grid} setGrid={setGrid} snap={snap} setSnap={setSnap} gridSize={gridSize} setGridSize={setGridSize} />}
    {dialog === 'Palette' && <ColorPalette value={sampleColor || (layer?.Color || pen.color).replace(/^#(..)(......)$/, '#$2')}
      close={closeDialog} sample={() => { closeDialog(); setEditorTool('Sample'); }} apply={color => {
        setPen(value => ({ ...value, color })); if (layer && layer.Kind !== Kind.Image) changeLayer({ ...layer, Color: color });
        setSampleColor(''); closeDialog();
      }} />}
    {dialog === 'Close picture' && <Dialog title={dialog} close={closeDialog}><p>Save changes to {filename} before closing?</p>
      <div className="dialog-actions"><button onClick={closeDocument}>Discard changes</button>
        <button className="accent" onClick={() => beginDialog('Save and close')}>Save changes</button></div></Dialog>}
    {dialog === 'Output preview' && output && <OutputPreview output={output} close={closeDialog}
      deliver={(blob, name) => run(() => deliver(blob, name))} />}
    {dialog === 'Copy output' && transfer && <Dialog title={dialog} close={() => { setTransfer(null); closeDialog(); }}>
      <p>This host has no file-download channel. Copy the output for {transfer.name}.</p>
      <textarea aria-label="Output data" readOnly value={transfer.data} onFocus={event => event.target.select()} />
    </Dialog>}
    {dialog === 'Paste project data' && <Dialog title={dialog} close={closeDialog}>
      <label className="field">Canvas Workshop JSON<textarea value={transferInput} onChange={event => setTransferInput(event.target.value)} /></label>
      <button className="accent" onClick={() => run(async () => {
        const project = await readProject(new File([transferInput], 'imported.canvaswork', { type: 'application/json' }));
        replace(project, 'imported'); setTransferInput(''); setDialog('');
      })}>Open pasted project</button>
    </Dialog>}
    {dialog === 'Find open pictures' && <Dialog title={dialog} close={closeDialog}>
      <Property label="Name or picture metadata" value={query} onChange={setQuery} />
      <div className="button-wrap">{savedSearches.map(search => <button key={search} onClick={() => setQuery(search)}>{search}</button>)}</div>
      <button disabled={!query.trim()} onClick={() => setSavedSearches([...new Set([query.trim(), ...savedSearches])].slice(0, 12))}>Remember search</button>
      {documents.filter(item => (item.name + ' ' + JSON.stringify(item.history.current.project.Metadata)).toLowerCase().includes(query.trim().toLowerCase()))
        .map(item => <button key={item.id} onClick={() => { activate(item.id); closeDialog(); }}>{item.name}</button>)}
    </Dialog>}
    {dialog === 'Print layout' && <Dialog title={dialog} close={closeDialog}>
      <Choice label="Orientation" value={print.orientation} change={v => setPrint(p => ({ ...p, orientation: v }))} options={['portrait','landscape']} />
      <Choice label="Position" value={print.position} change={v => setPrint(p => ({ ...p, position: v }))} options={['start','center','end']} />
      {Object.entries({ copies: [1, 20], columns: [1, 4], scale: [10, 100] }).map(([key, [min, max]]) =>
        <Property key={key} label={key} type="number" value={print[key]} min={min} max={max}
          onChange={v => setPrint(p => ({ ...p, [key]: clamp(Math.round(+v), min, max) }))} />)}
      <Property label="Crop marks" type="checkbox" value={print.marks} onChange={v => setPrint(p => ({ ...p, marks: v }))} />
      <button className="accent" onClick={() => previewOutput('print', print)}>Preview printable layout</button>
    </Dialog>}
    {dialog === 'Format support' && <Dialog title={dialog} close={closeDialog}>
      <p>Editable projects use .canvaswork. Import uses the browser decoders for PNG, JPEG, WebP, GIF first frame, BMP, ICO and AVIF. SVG import preserves supported local vector markup as an image layer.</p>
      <p>PhotoDraw and Picture It! MIX import reads the saved thumbnail as one image layer. Full-size reconstruction, legacy effects and writing MIX are unavailable.</p>
      <p>Export PNG, JPEG, BMP, TIFF, GIF or offline HTML. Print layouts export as HTML for local printing. Scanner and camera files can be opened after capture through your device software.</p>
      <p>Export an image file to insert into a document or use as a slide background. Remote destinations, additional legacy graphics filters and Windows effect plug-ins require their original host.</p>
    </Dialog>}
    {dialog === 'Shortcuts' && <Dialog title={dialog} close={closeDialog}>
      <p>Ctrl+A selects all. Ctrl+C, X and V copy, cut and paste editable layers between open projects. Ctrl+D duplicates, Ctrl+G groups, and Ctrl+Shift+G ungroups.</p>
      <p>F2 and F3 toggle panels. F6 cycles focus. Shift-click adds a layer, arrow keys nudge, Ctrl+up and down reorder, and Alt overrides snap.</p>
      <p>Ctrl+Z undoes an edit. Ctrl+Y redoes it. Escape cancels the current gesture or preview.</p>
    </Dialog>}
    {dialog === 'History' && <Dialog title={dialog} close={closeDialog}>
      <p>{history.before.length} earlier edits · {history.after.length} later edits</p>
      <div className="button-wrap"><button disabled={!history.before.length} onClick={() => travel('before')}>Undo edit</button>
        <button disabled={!history.after.length} onClick={() => travel('after')}>Redo edit</button></div>
    </Dialog>}
    {dialog && error && <div className="dialog-error" role="alert">{error}</div>}
  </main>;
}

createRoot(document.getElementById('workshop')).render(<Workshop />);
