import React, { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { App as McpApp } from '@modelcontextprotocol/ext-apps';
import { formatLength } from '../../vendor/pannrum-rapid/src/rapid/connection.ts';
import { Inspector, Property, submitOnEnter } from './inspector.jsx';
import { blank, canEditObject, clamp, inversePoint, Kind, kindNames, shapeKinds, makeLayer, maxLayers, maxNamedLayers, maxPixels, maxPoints,
  maxSide, namedLayer, normalizePoint, objectOrder, parseLayer, parseProject, resize, stroke } from './model.mjs';
import { hit, loadImages, paint } from './render.mjs';
import {RapidCreationDialog, useRapidEditor} from './rapid-editor.jsx';
import {RapidTextDialog} from './rapid-text-dialog.jsx';
import { canvasServiceOrigin, listenForArtwork } from './canvas-inbox.mjs';
import { readDrawingLink } from './drawing-link.mjs';
import { appendRefusalCodes, diagnosticFor, diagnosticMessage, diagnosticSchema, readDiagnosticLink } from './request-diagnostic.mjs';
import { LayoutMeasurements } from './layout-measurements.jsx';
import { useTouchViewport } from './touch-viewport.mjs';
import { SelectionToolbar } from './selection-toolbar.jsx';
import {checkRapidEdit,openRapid,writeRapid} from './rapid.mjs';
import { download, photoTypes, projectBlob, readPhoto, readProject, renderImage } from './files.mjs';
import { examples, stock, svgBytes } from './examples.mjs';
import { arrangeLayers, bounds, fitPicture, guidesFrom, localToWorld, measure, paperSizes, rotateLayers, scaleLayers, selectionProject } from './workspace.mjs';
import { resizeSelection, rotateSelection, selectionFrame, selectionHandles, transformHandleRadius } from './selection.mjs';
import { dataUrl, printPage, webPage } from './output.mjs';
import { CanvasOptions, Choice, Dialog, EditorMenu, EffectControls, MaskControls, OutputPreview, RequestDetails, useDialogFocus } from './panels.jsx';
import { ColourChooser, ColourField } from './colours.jsx';
import { LayerThumbnail, PictureThumbnail } from './thumbnail.jsx';
import { CommandButton, FlatButton, Ribbon, RibbonIcon, ToolbarButton } from './ribbon.jsx';
import { applyPreset, applyScheme, presets } from './presets.mjs';
import { ExampleCatalog, OpenPictures, PresetCatalog, StockCatalog, VisualBrowser } from './catalog.jsx';
import { followEdges } from './pixels.mjs';
import { applyPictureAppend, applyPictureEdits, describePicture, parsePictureAppend, pictureTools, runPictureTool } from './prompt-tools.mjs';

const app = new McpApp({ name: 'Canvas Workshop', version: '0.1.0' }, { availableDisplayModes: ['inline', 'fullscreen'], tools: {} },
  { autoResize: false });
const cardRevision = document.documentElement.dataset.cardRevision;
const emptyStatus = 'Add an object, drop a photo, or open a picture.';
const readOnlyDialogs = new Set(['About Canvas Workshop', 'Contents and Index', 'Format support', 'Shortcuts', 'Tutorial', 'What’s This?']);
const canvasToolIcons = { Move: 'pointer', Region: 'region', Pan: 'pan', Brush: 'brush', Line: 'line',
  Curve: 'curve', Freeform: 'freeform', Arrow: 'arrowLine', Rectangle: 'rectangle', Ellipse: 'ellipse', Nodes: 'nodes' };
const dragShapes = Object.fromEntries(shapeKinds.filter(kind => kind !== Kind.Arrow).map(kind => [kindNames[kind], kind]));
const insertShapes = Object.fromEntries(shapeKinds.map(kind => ['Insert ' + kindNames[kind], kind]));
const shapeKind = tool => insertShapes[tool] ?? dragShapes[tool];
const drawingTools = ['Move', 'Brush', 'Region', 'Pan', 'Line', 'Curve', 'Freeform', 'Arrow', 'Rectangle', 'Ellipse'];
const narrowPanels = '(max-width: 810px)';
const freshHistory = source => {
  const project = parseProject(source);
  return { current: { project: { ...project, Layers: objectOrder(project).map(index => project.Layers[index]) },
    selected: -1, selection: [], activeLayerId: project.NamedLayers.at(-1).Id }, before: [], after: [] };
};
const makeDocument = (id, project, name) => {
  const history = freshHistory(project);
  return { id, history, name, saved: history.current.project };
};

function drawingInputKey(input) {
  return JSON.stringify(input, (_, value) => value && typeof value === 'object' && !Array.isArray(value)
    ? Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]])) : value);
}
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
      <text x={vertical ? 2 : 3} y={vertical ? 10 : 11}>{formatLength(value)}</text>
    </g>)}
  </svg>;
}
const initialDefaults = { Units: 'px', Resolution: 96, Width: 1200, Height: 800, Background: '#FFFFFF',
  HighContrast: false, ShowTools: true, Quality: .92 };
const blankWithDefaults = ({ Width, Height, Background, Units, Resolution }) =>
  ({ ...blank(Width, Height, Background), Units, Resolution });
const embeddedImage = /^data:(image\/(?:png|jpeg|gif|webp|svg\+xml))(?:;charset=[\w-]+)?(;base64)?,([\s\S]*)$/i;

function FileDialog({ mode, project, filename, close, apply, busy, hasSelection, defaultQuality, preset }) {
  const focus = useDialogFocus();
  const initialScale = preset?.format === 'gif' ? Math.min(1, 640 / Math.max(project.Width, project.Height)) : 1;
  const [width, setWidth] = useState(Math.max(1, Math.round(project.Width * initialScale)));
  const [height, setHeight] = useState(Math.max(1, Math.round(project.Height * initialScale)));
  const [dimensionDraft, setDimensionDraft] = useState(null);
  const [left, setLeft] = useState(0);
  const [top, setTop] = useState(0);
  const [background, setBackground] = useState(project.Background);
  const [name, setName] = useState(filename);
  const [extension, setExtension] = useState(preset?.format ?? 'png');
  const [units, setUnits] = useState(project.Units);
  const [dpi, setDpi] = useState(project.Resolution);
  const [lock, setLock] = useState(false);
  const [scope, setScope] = useState('background');
  const [quality, setQuality] = useState(defaultQuality);
  const [matte, setMatte] = useState(false);
  const [duration, setDuration] = useState(2);
  const [fps, setFps] = useState(8);
  const [plays, setPlays] = useState(0);
  const [selection, setSelection] = useState(preset?.selection ?? false);
  const exporting = mode === 'Export image';
  const sizes = mode === 'New canvas' || mode === 'Canvas size and crop';
  const crop = mode === 'Canvas size and crop';
  const number = (label, value, onChange, min, max) => <Property label={label} type="number" required
    value={value} onChange={onChange} min={min} max={max} />;
  const submit = () => apply({ width: +width, height: +height, left: +left, top: +top, units, dpi: +dpi, scope,
    background, name: name.trim(), extension, quality: +quality, matte, duration: +duration, fps: +fps, plays: +plays, selection });
  const factor = measure(units, +dpi || 96);
  const dimension = (label, value, onChange, otherValue, onOtherChange) => {
    const draft = dimensionDraft?.label === label ? dimensionDraft.value : undefined;
    const shown = formatLength(value / factor);
    const validDisplay = draft === undefined && value >= 1 && value <= maxSide;
    // Rounded display values can fall just outside the exact limits in physical units.
    return <Property label={label + ' (' + units + ')'} type="number" required step="any"
      min={validDisplay ? Math.min(1 / factor, Number(shown)) : 1 / factor}
      max={validDisplay ? Math.max(maxSide / factor, Number(shown)) : maxSide / factor}
      value={draft ?? shown} onBlur={() => setDimensionDraft(null)} onChange={next => {
        setDimensionDraft({ label, value: next });
        const pixels = Math.round(Number(next) * factor);
        onChange(pixels);
        if (lock && value) onOtherChange(Math.max(1, Math.round(pixels * otherValue / value)));
      }} />;
  };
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
          <FlatButton icon="rotate" onClick={() => { setWidth(height); setHeight(width); }}>Swap orientation</FlatButton>
          <FlatButton icon="undo" onClick={() => { setWidth(project.Width); setHeight(project.Height); setUnits(project.Units); setDpi(project.Resolution); setLeft(0); setTop(0); }}>Reset</FlatButton></div>
        <ColourField label="Background colour" value={background} onChange={setBackground} />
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
          {hasSelection && <Property label="Selected objects only" type="checkbox" value={selection} onChange={setSelection} />}
          {extension === 'jpg' && <><Property label="JPEG quality" type="number" value={quality} onChange={setQuality}
            min=".1" max="1" step=".01" /><p className="panel-empty">Higher quality increases the file size.</p></>}
          {extension === 'gif' && <div className="field-grid">{number('Duration (seconds)', duration, setDuration, 1, 15)}
            {number('Frames per second', fps, setFps, 1, 24)}{number('Plays (0 repeats continuously)', plays, setPlays, 0, 99)}</div>}
        </>}
      </>}
      <div className="dialog-actions">
        <FlatButton icon="close" disabled={busy} onClick={close}>Cancel</FlatButton>
        <FlatButton icon={exporting ? 'output' : sizes ? 'check' : 'save'} className="accent" disabled={busy}
          onClick={event => { if (event.currentTarget.form.reportValidity()) submit(); }}>
          {sizes ? 'Apply' : mode === 'Export image' ? 'Export' : 'Save'}
        </FlatButton>
      </div>
    </form>
  </div>;
}

function Workshop() {
  const nextId = useRef(1);
  const [defaults, setDefaults] = useState(() => {
    try { return { ...initialDefaults, ...JSON.parse(localStorage.getItem('canvas-workshop-defaults') || '{}') }; }
    catch { return initialDefaults; }
  });
  const [documents, setDocuments] = useState(() => {
    try { return [makeDocument(0, blankWithDefaults(defaults), 'untitled')]; }
    catch { return [makeDocument(0, blankWithDefaults(initialDefaults), 'untitled')]; }
  });
  const [activeId, setActiveId] = useState(0);
  const [expandedLayers, setExpandedLayers] = useState(() => new Map());
  const layerListId = useId();
  const active = documents.find(item => item.id === activeId) ?? documents[0];
  const { history, name: filename } = active;
  const updateActive = modify => setDocuments(items => items.map(item => item.id === active.id ? modify(item) : item));
  const setHistory = update => updateActive(item => ({ ...item, history: typeof update === 'function' ? update(item.history) : update }));
  const [status, setStatus] = useState(emptyStatus);
  const [error, setError] = useState('');
  const [requestDetails, setRequestDetails] = useState(null);
  const [mode, setMode] = useState('inline');
  const [canFullscreen, setCanFullscreen] = useState(false);
  const [tool, setTool] = useState('Move');
  const [pen, setPen] = useState({ color: '#26726D', width: 8, style: 'plain', opacity: 1, source: 'Compass' });
  const [narrow, setNarrow] = useState(() => matchMedia(narrowPanels).matches);
  const [narrowPanel, setNarrowPanel] = useState(null);
  const [widePanels, setWidePanels] = useState({ Layers: true, Properties: true });
  const layersVisible = narrow ? narrowPanel === 'Layers' : widePanels.Layers;
  const propertiesVisible = narrow ? narrowPanel === 'Properties' : widePanels.Properties;
  const panelsId = useId();
  const [panelRequest, setPanelRequest] = useState(null);
  const [catalog, setCatalog] = useState(null);
  const [exportPreset, setExportPreset] = useState(null);
  const [recent, setRecent] = useState([]);
  const [sourceUrl, setSourceUrl] = useState('');
  const [pageImages, setPageImages] = useState([]);
  const [contextHelp, setContextHelp] = useState(false);
  const [helpText, setHelpText] = useState('');
  const [backgroundHandles, setBackgroundHandles] = useState(false);
  const [navigator, setNavigator] = useState(false);
  const [inlineRibbonCollapsed, setInlineRibbonCollapsed] = useState(true);
  const [fullscreenRibbonCollapsed, setFullscreenRibbonCollapsed] = useState(!defaults.ShowTools);
  const ribbonCollapsed = mode === 'fullscreen' ? fullscreenRibbonCollapsed : inlineRibbonCollapsed;
  const setRibbonCollapsed = mode === 'fullscreen' ? setFullscreenRibbonCollapsed : setInlineRibbonCollapsed;
  const [quickAccessVisible, setQuickAccessVisible] = useState(true);
  const [solidPalette, setSolidPalette] = useState(false);
  const copiedFormat = useRef(null);
  const fillInput = useRef(null), captureInput = useRef(null);
  const [zoom, changeZoom] = useState(null);
  const [touchPadding, setTouchPadding] = useState(false);
  const [viewport, setViewport] = useState({ width: 560, height: 388 });
  const [images, setImages] = useState(new Map());
  const [preview, setPreview] = useState(null);
  const [dialog, setDialog] = useState('');
  const [layerDraft, setLayerDraft] = useState('');
  const [layerNaming, setLayerNaming] = useState(null);
  const [moveOnCreate, setMoveOnCreate] = useState(false);
  const [busy, setBusy] = useState(false);
  const [inspectorRevision, setInspectorRevision] = useState(0);
  const [connected, setConnected] = useState(false);
  const workspaceFiles = connected && Boolean(app.getHostCapabilities()?.experimental?.['io.pannrum.workspaceFiles']);
  const canBrowse = workspaceFiles || window.parent === window;
  const [scratch, setScratch] = useState(false);
  const [grid, setGrid] = useState(false), [snap, setSnap] = useState(false), [showGuides, setShowGuides] = useState(false);
  const [gridSize, setGridSize] = useState(16);
  const [play, setPlay] = useState(false);
  const [time, setTime] = useState(0);
  const [effectPreview, setEffectPreview] = useState(null);
  const [output, setOutput] = useState(null);
  const [print, setPrint] = useState({ orientation: 'portrait', copies: 1, columns: 1, scale: 100, marks: false, position: 'center' });
  const [relative, setRelative] = useState('canvas');
  const [mask, setMask] = useState({ type: 'ellipse', action: 'keep', angle: 0, softness: 0, target: 'copy', combine: true });
  const [repair, setRepair] = useState({ mode: 'erase', radius: .08, strength: 1, tolerance: 40, global: false, invert: false });
  const [cloneSource, setCloneSource] = useState(null);
  const [cursor, setCursor] = useState(null);
  const [cursorMode, setCursorMode] = useState(null);
  const [selectionPointer, setSelectionPointer] = useState(() => matchMedia('(hover: none)').matches ? 'touch' : 'mouse');
  const [keyboardCanvas, setKeyboardCanvas] = useState(false);
  const [largeHandles, setLargeHandles] = useState(() => matchMedia('(any-pointer: coarse)').matches);
  const [sampleColor, setSampleColor] = useState('');
  const [transfer, setTransfer] = useState(null);
  const [transferInput, setTransferInput] = useState('');
  const [appendAddress, setAppendAddress] = useState('');
  const [rulers, setRulers] = useState(false);
  const [query, setQuery] = useState(''), [savedSearches, setSavedSearches] = useState([]);
  const drag = useRef(null), objectDrag = useRef(null), pending = useRef(false), canvas = useRef(), stage = useRef(), root = useRef();
  const [hostContext, setHostContext] = useState(null);
  const [showLayoutMeasurements, setShowLayoutMeasurements] = useState(false);
  const openInput = useRef(), photoInput = useRef(), replaceInput = useRef(), batchInput = useRef(), folderInput = useRef(),
    clipboard = useRef([]), copiedEffects = useRef(null);
  const { project, selected, selection = [], activeLayerId } = history.current;
  const layers = project.Layers, layer = layers[selected];
  const activeLayer = namedLayer(project, activeLayerId);
  const usableLayer = item => item.Visible && !item.Locked;
  const layerBlocked = !usableLayer(activeLayer);
  const hasLockedObjects = layers.some(item => namedLayer(project, item.LayerId).Locked);
  const workspaceBounds = scratch && bounds(layers.filter(item => item.Visible && namedLayer(project, item.LayerId).Visible));
  const origin = scratch ? { X: 36 - Math.min(workspaceBounds?.X ?? 0, 0), Y: 36 - Math.min(workspaceBounds?.Y ?? 0, 0) } : { X: 0, Y: 0 };
  const layoutWidth = Math.max(project.Width, workspaceBounds?.Right ?? 0) + origin.X + (scratch ? 36 : 0);
  const layoutHeight = Math.max(project.Height, workspaceBounds?.Bottom ?? 0) + origin.Y + (scratch ? 36 : 0);
  const fit = Math.max(.01, Math.min(1, (viewport.width - 44) / project.Width, (viewport.height - 44) / project.Height));
  const scale = zoom ?? fit;
  const zoomPercent = Math.round(scale * 100);
  const cssWidth = Math.max(1, Math.round(layoutWidth * scale));
  const cssHeight = Math.max(1, Math.round(layoutHeight * scale));
  const uiScale = cssWidth / layoutWidth;
  const transformFrame = selectionFrame(layers, selection);
  const drawingShape = shapeKind(tool) !== undefined;
  const rapid=useRapidEditor({project,selection,selected,enabled:(tool==='Move'||drawingShape)&&!play,drawing:drawingShape,
    onChange:next=>commit(next,selected,selection,activeLayer.Id,true),
    onInsert:({project:next,index,indices})=>{
      commit(next,index,indices,activeLayer.Id,true);
      setLayerExpanded(activeLayer.Id,true);
      setStatus('Added ' + next.Layers[index].Name.toLowerCase() + ' to the Rapid Group.');
    },
    onStart:()=>{setTool('Move');setPlay(false);setEffectPreview(null);setError('');openPanel('Properties',true);
      setStatus('Editing Rapid Group. Drag an object or connect its edges. Escape exits one level.');},
    onExit:()=>setStatus('Exited group editing.'),
    onError:setError,canvas,origin,layoutWidth,layoutHeight,uiScale,largeHandles});
  const touch = useTouchViewport({ stage, canvas, scale, zoom, padded: touchPadding,
    setView: value => { setTouchPadding(true); changeZoom(value); },
    cancelEdit: () => { cancelCanvasGesture(); rapid.cancel(); setCursor(null); } });
  const pixelRatio = Math.min(devicePixelRatio || 1, 2, maxSide / Math.max(cssWidth, cssHeight),
    Math.sqrt(24_000_000 / (cssWidth * cssHeight)));

  function setZoom(value) {
    if (value === null) {
      touch.reset();
      setTouchPadding(false);
    }
    changeZoom(value);
  }

  function commit(next, nextSelected = selected, nextSelection = nextSelected === selected ? selection : nextSelected < 0 ? [] : [nextSelected],
    nextActiveLayerId = activeLayer.Id, rapidChange=false) {
    if(!rapidChange){
      try {checkRapidEdit(project,next)}catch(err){setError(err.message);return}
    }
    const order = objectOrder(next);
    const eligible = nextSelection.map(index => order.indexOf(index)).filter(index => canEditObject(next, next.Layers[order[index]]));
    const primary = order.indexOf(nextSelected);
    const current = { project: { ...next, Layers: order.map(index => next.Layers[index]) },
      selected: eligible.includes(primary) ? primary : eligible.at(-1) ?? -1,
      selection: eligible, activeLayerId: namedLayer(next, nextActiveLayerId).Id };
    setHistory(value => ({ current,
      before: [...value.before.slice(-49), value.current], after: [] }));
    setInspectorRevision(value => value + 1);
    setEffectPreview(null);
  }
  function objectIndices(index, individual = false) {
    if (!canEditObject(project, layers[index])) return [];
    const group = layers[index]?.Group;
    return group && (!individual || layers[index].Rapid) ? layers.flatMap((item, i) => item.Group === group && canEditObject(project, item) ? [i] : []) : [index];
  }
  function select(next, additive = false, individual = false) {
    const targets = objectIndices(next, individual);
    const indices = !additive ? targets : targets.every(index => selection.includes(index)) ?
      selection.filter(index => !targets.includes(index)) : [...new Set([...selection, ...targets])];
    selectIndices(indices, indices.includes(next) ? next : indices.at(-1) ?? -1);
  }
  function selectIndices(indices, primary = indices.at(-1) ?? -1, nextActive = layers[primary]?.LayerId ?? activeLayer.Id) {
    const eligible = indices.filter(index => canEditObject(project, layers[index]));
    setHistory(value => ({ ...value, current: { ...value.current,
      selected: eligible.includes(primary) ? primary : eligible.at(-1) ?? -1, selection: eligible, activeLayerId: nextActive } }));
    if (['Trace','Mask','Repair','Nodes'].includes(tool)) setTool('Move');
    setEffectPreview(null);
    setCloneSource(null);
  }
  function travel(direction) {
    rapid.cancel();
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
  function replace(next, name, unsaved = false) {
    const id = nextId.current++;
    const document = makeDocument(id, next, name);
    if (unsaved) document.saved = null;
    setDocuments(items => {
      const untouched = active.name === 'untitled' && active.saved === project && !layers.length && !history.before.length;
      return [...(untouched ? items.filter(item => item.id !== active.id) : items), document];
    });
    activate(id);
  }
  function activate(id) {
    if (busy || drag.current) return;
    rapid.exit();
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
      rest.push(makeDocument(id, blankWithDefaults(defaults), 'untitled'));
    }
    setDocuments(rest);
    resetLayerExpansion(active.id);
    setActiveId(rest.at(-1).id);
    setTool('Move'); setZoom(null); setPlay(false); setDialog(''); setEffectPreview(null);
  }
  function resetLayerExpansion(documentId) {
    setExpandedLayers(current => {
      if (!current.has(documentId)) return current;
      const next = new Map(current);
      next.delete(documentId);
      return next;
    });
  }
  function setLayerExpanded(id, expanded) {
    setExpandedLayers(current => {
      const previous = current.get(active.id);
      if (Boolean(previous?.has(id)) === expanded) return current;
      const next = new Set(previous);
      if (expanded) next.add(id);
      else next.delete(id);
      return new Map(current).set(active.id, next);
    });
  }
  function add(next) {
    if (layerBlocked) { setError('Select a visible, unlocked layer to add objects.'); return; }
    if (layers.length >= maxLayers) { setError('This project already has 250 objects.'); return; }
    commit({ ...project, Layers: [...layers, { ...next, LayerId: activeLayer.Id }] }, layers.length);
    setLayerExpanded(activeLayer.Id, true);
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
    if (!canEditObject(project, layer)) return;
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
    if (!selection.length) return;
    const order = layers.map((_, index) => index);
    const set = new Set(selection);
    if (Math.abs(delta) === 2) order.sort((a, b) => Math.sign(delta) * (Number(set.has(a)) - Number(set.has(b))));
    else {
      const indices = delta > 0 ? [...order].reverse() : order.slice();
      for (const i of indices) if (set.has(order[i]) && i + delta >= 0 && i + delta < order.length &&
          layers[order[i]].LayerId === layers[order[i + delta]].LayerId && !set.has(order[i + delta]))
        [order[i], order[i + delta]] = [order[i + delta], order[i]];
    }
    commit({ ...project, Layers: order.map(index => layers[index]) }, order.indexOf(selected),
      order.flatMap((index, i) => set.has(index) ? [i] : []));
    setTool('Move');
  }
  function dropObject(event, index) {
    if (!objectDrag.current || busy) return;
    event.preventDefault();
    const { primary, indices } = objectDrag.current;
    objectDrag.current = null;
    const destination = layers[index]?.LayerId;
    if (indices.includes(index) || !canEditObject(project, layers[index])) return;
    const row = event.currentTarget.getBoundingClientRect();
    const above = event.clientY < row.top + row.height / 2;
    const order = layers.map((_, i) => i).filter(i => !indices.includes(i));
    order.splice(order.indexOf(index) + Number(above), 0, ...indices);
    if (order.every((value, i) => value === i) && indices.every(i => layers[i].LayerId === destination)) return;
    commit({ ...project, Layers: order.map(i => indices.includes(i) ? { ...layers[i], LayerId: destination } : layers[i]) },
      order.indexOf(primary), order.flatMap((i, next) => indices.includes(i) ? [next] : []), destination);
  }
  function moveObjectsToLayer(id, indices = selection, primary = selected) {
    const target = namedLayer(project, id);
    if (!usableLayer(target) || !indices.some(index => layers[index].LayerId !== id)) return;
    const moving = new Set(indices);
    const remaining = layers.filter((_, index) => !moving.has(index));
    const moved = layers.flatMap((item, index) => moving.has(index) ? [{ ...item, LayerId: id }] : []);
    const nextSelected = remaining.length + indices.slice().sort((a, b) => a - b).indexOf(primary);
    commit({ ...project, Layers: [...remaining, ...moved] }, nextSelected,
      moved.map((_, index) => remaining.length + index), id);
    setLayerExpanded(id, true);
  }
  function updateNamedLayer(id, changes) {
    commit({ ...project, NamedLayers: project.NamedLayers.map(item => item.Id === id ? { ...item, ...changes } : item) });
    setTool('Move');
  }
  function moveNamedLayer(id, offset) {
    const next = [...project.NamedLayers];
    const from = next.findIndex(item => item.Id === id);
    if (!next[from + offset]) return;
    [next[from], next[from + offset]] = [next[from + offset], next[from]];
    commit({ ...project, NamedLayers: next });
  }
  function nameLayer(id = null, moveSelection = false) {
    const existing = project.NamedLayers.find(item => item.Id === id);
    let number = project.NamedLayers.length + 1;
    while (project.NamedLayers.some(item => item.Name.toLowerCase() === ('Layer ' + number).toLowerCase())) number++;
    setLayerDraft(existing?.Name ?? 'Layer ' + number);
    setLayerNaming(id);
    setMoveOnCreate(moveSelection);
    beginDialog(existing ? 'Rename Layer' : moveSelection ? 'Move to New Layer' : 'New Layer');
  }
  function saveLayerName() {
    const Name = layerDraft.trim();
    if (!Name || Name.length > 100) { setError('Enter a layer name of up to 100 characters.'); return; }
    if (project.NamedLayers.some(item => item.Id !== layerNaming && item.Name.toLowerCase() === Name.toLowerCase())) {
      setError('A layer already has that name.'); return;
    }
    if (layerNaming) updateNamedLayer(layerNaming, { Name });
    else {
      if (project.NamedLayers.length >= maxNamedLayers) return;
      const Id = crypto.randomUUID();
      const Layers = moveOnCreate ? layers.map((item, index) => selection.includes(index) ? { ...item, LayerId: Id } : item) : layers;
      commit({ ...project, Layers, NamedLayers: [...project.NamedLayers, { Id, Name, Visible: true, Locked: false }] },
        moveOnCreate ? selected : -1, moveOnCreate ? selection : [], Id);
      if (moveOnCreate) {
        setLayerExpanded(Id, true);
        setStatus('Moved the selection to ' + Name + '.');
      }
      setTool('Move');
    }
    closeDialog();
  }
  function deleteNamedLayer(id) {
    if (project.NamedLayers.length < 2 || layers.some(item => item.LayerId === id)) return;
    const NamedLayers = project.NamedLayers.filter(item => item.Id !== id);
    commit({ ...project, NamedLayers }, selected, selection, activeLayer.Id === id ? NamedLayers.at(-1).Id : activeLayer.Id);
  }
  function removeLayer() {
    if (!layer) return;
    const remaining = layers.filter((_, index) => !selection.includes(index));
    const next = remaining.findLastIndex(item => item.LayerId === activeLayer.Id);
    commit({ ...project, Layers: remaining }, next, next < 0 ? [] : [next]);
    setTool('Move');
    setStatus('Deleted ' + layer.Name + '.');
  }
  function paste(source = clipboard.current) {
    if (!source.length) return;
    if (layerBlocked) { setError('Select a visible, unlocked layer to paste objects.'); return; }
    if (layers.length + source.length > maxLayers) { setError('This project would exceed 250 objects.'); return; }
    const groups = new Map();
    const placed = source.map(item => {
      if (item.Group && !groups.has(item.Group)) groups.set(item.Group, crypto.randomUUID());
      return { ...item, LayerId: activeLayer.Id, Group: groups.get(item.Group) ?? null, X: clamp(item.X + 18, -32768, 32768),
        Y: clamp(item.Y + 18, -32768, 32768) };
    });
    commit({ ...project, Layers: [...layers, ...placed] }, layers.length + placed.length - 1, placed.map((_, i) => layers.length + i));
    setLayerExpanded(activeLayer.Id, true);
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
    else setStatus('Copied ' + selection.length + ' object(s).');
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
  async function openWorkspaceFile({ path, data }) {
    const name = path.split('/').at(-1);
    if (!/\.canvaswork$/i.test(name) || pending.current) throw Error('Choose a Canvas Workshop project when the editor is ready.');
    const file = new File([Uint8Array.fromBase64(data)], name);
    replace(await readProject(file), name.replace(/\.canvaswork$/i, ''));
    setStatus('Opened ' + name + '.');
  }
  async function requestProjectOpen() {
    if (!app.getHostCapabilities()?.experimental?.['io.pannrum.workspaceFiles']) { openInput.current.click(); return; }
    try {
      const result = await app.callServerTool({ name: 'pannrum_pick_workspace_file', arguments: {} });
      if (result.isError) throw Error(result.content?.[0]?.text ?? 'Could not browse the workspace.');
      if (!result.structuredContent) return;
      await openWorkspaceFile(result.structuredContent);
      const { path, revision } = result.structuredContent;
      await app.callServerTool({ name: 'pannrum_workspace_file_opened', arguments: { path, revision } });
    } catch (error) { setError(error.message); }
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
          resetLayerExpansion(open.id);
          activate(open.id);
        } else replace(await readProject(file), name);
        setRecent(items => [file, ...items.filter(item => item.name !== file.name)].slice(0, 8));
        setStatus(/\.mix$/i.test(file.name) ? 'Imported the saved MIX thumbnail as one image layer.' : 'Opened ' + file.name + '.');
      }
    });
  }
  async function deliver(blob, name, downloadCopy = false) {
    if (workspaceFiles && !downloadCopy) {
      const result = await app.callServerTool({ name: 'pannrum_save_workspace_file', arguments: {
        filename: name, data: (await dataUrl(blob)).split(',')[1],
      } });
      if (result.isError) throw Error(result.content?.[0]?.text ?? 'The workspace file could not be saved.');
      return Boolean(result.structuredContent?.saved);
    }
    if (connected && app.getHostCapabilities()?.downloadFile) {
      const resource = { uri: 'file:///' + encodeURIComponent(name), mimeType: blob.type,
        blob: (await dataUrl(blob)).split(',')[1],
        ...(downloadCopy && { _meta: { 'io.pannrum.downloadCopy': true } }) };
      const result = await app.downloadFile({ contents: [{ type: 'resource', resource }] });
      if (result.isError) throw Error('The host declined the download. The picture is still open.');
      return true;
    }
    if (window.parent === window || connected && app.getHostVersion()?.name === 'Pannrum') {
      download(blob, name);
      return true;
    }
    if (window.openai?.uploadFile && window.openai?.getFileDownloadUrl) {
      setTransfer({ name, blob });
      setDialog('Download through ChatGPT');
      return false;
    }
    setTransfer({ name, data: blob.type === 'application/json' || blob.type === 'text/html' ?
      await blob.text() : await dataUrl(blob) });
    setDialog('Copy output');
    return false;
  }
  async function saveProject(name, downloadCopy = false) {
    const basename = name.replace(/\.canvaswork$/i, '');
    if (!basename || /[<>:"/\\|?*\u0000-\u001f]/.test(basename)) throw Error('Enter a valid file name.');
    if (!await deliver(projectBlob(project), basename + '.canvaswork', downloadCopy)) return false;
    if (!workspaceFiles || !downloadCopy) updateActive(item => ({ ...item, name: basename, saved: project }));
    setStatus(workspaceFiles && !downloadCopy ? 'Saved to workspace.' : 'Prepared ' + basename + '.canvaswork for download.');
    return true;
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
        else if (scope === 'picture') {
          if (hasLockedObjects) throw Error('Unlock the layers before resizing all objects.');
          commit(parseProject({ ...updated, Width: width, Height: height, Layers: scaleLayers(layers, width / project.Width, height / project.Height) }));
        }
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
          if (!await saveProject(name)) return;
          if (dialog === 'Save and close') { closeDocument(); return; }
        }
      }
      setDialog('');
    });
  }
  function beginDialog(name) { setError(''); setExportPreset(null); setDialog(name); }
  function openExport(format = 'png', selection = false) {
    beginDialog('Export image');
    setExportPreset({ format, selection });
  }
  function showCatalog(type, title, kind, categories) {
    setCatalog({ type, title, kind, categories });
    beginDialog('Catalog');
  }
  function selectPreset(changes) {
    if (changes.colors) {
      let nextColor = 0;
      editSelection(item => item.Kind === Kind.Image ? item : parseLayer(applyScheme(item, changes.colors[nextColor++ % changes.colors.length])));
      setStatus('Applied the scheme to the selected layers.');
      setDialog('');
      return;
    }
    if (changes.brush) {
      setPen(value => ({ ...value, style: changes.brush, source: changes.source || value.source }));
      setEditorTool('Brush');
    } else if (layer) {
      changeLayer(parseLayer(applyPreset(layer, changes)));
    }
    setDialog('');
  }
  function importEffectPreset(event) {
    const file = event.target.files[0];
    event.target.value = '';
    if (!file || !layer) return;
    run(async () => {
      if (file.size > 20000) throw Error('Use an effect preset smaller than 20 KB.');
      const data = JSON.parse(await file.text());
      if (data.format !== 'canvas-workshop-effects' || !Array.isArray(data.effects)) throw Error('Choose a Canvas Workshop effects JSON file.');
      changeLayer(parseLayer({ ...layer, Effects: data.effects }));
      setDialog('');
    });
  }
  function importPictureFill(event) {
    const file = event.target.files[0];
    event.target.value = '';
    if (!file || !layer) return;
    run(async () => {
      const { layer: asset } = await readPhoto(file);
      changeLayer(parseLayer({ ...layer, Appearance: { ...layer.Appearance, Pattern: 'image',
        PatternImage: asset.ImageSvg, PatternPng: asset.ImagePng } }));
    });
  }
  function discoverPageImages(event) {
    const file = event.target.files[0];
    event.target.value = '';
    if (!file) return;
    run(async () => {
      setPageImages([]);
      if (file.size > 50 * 1024 * 1024) throw Error('Choose a saved web page under 50 MB.');
      const page = document.createElement('template');
      page.innerHTML = await file.text();
      const assets = [];
      for (const image of page.content.querySelectorAll('img[src]')) {
        const source = image.getAttribute('src').trim();
        if (embeddedImage.test(source)) assets.push({ source, name: image.getAttribute('alt')?.trim() || 'Embedded image ' + (assets.length + 1) });
        if (assets.length >= 12) break;
      }
      if (!assets.length) throw Error('The saved page has no embedded images. Save an image separately and open it from File.');
      setPageImages(assets);
    });
  }
  function importWebImage(source = sourceUrl, name = 'Web image') {
    return run(async () => {
      const match = embeddedImage.exec(source.trim());
      if (!match) throw Error('Paste an image data URL or choose a saved page with embedded images.');
      const [, type, encoding, content] = match;
      if (content.length > 63 * 1024 * 1024) throw Error('Choose an image file up to 45 MB.');
      const bytes = encoding ? Uint8Array.from(atob(content), character => character.charCodeAt(0)) : decodeURIComponent(content);
      const file = new File([bytes], name.slice(0, 120), { type });
      replace(await readProject(file), 'web-image');
      setDialog(''); setStatus('Opened web image.');
    });
  }
  function openExample(item) {
    replace(item.create(), item.id);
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
        setFullscreenRibbonCollapsed(!next.ShowTools);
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
    const next = stroke(points, ['Line','Arrow'].includes(name), pen.color, pen.width);
    return { ...next, Opacity: pen.opacity, Brush: { ...next.Brush, Style: pen.style, Curve: name === 'Curve',
      Closed: name === 'Freeform', End: name === 'Arrow' && points.length > 1, Source: pen.source },
      Name: ['Curve','Freeform','Arrow'].includes(name) ? name : next.Name };
  }
  function objectAt(at) {
    const ctx = canvas.current.getContext('2d');
    return layers.findLastIndex(item => canEditObject(project, item) && hit(ctx, item, at));
  }
  function transformAt(at, pointerType, large = largeHandles) {
    if (play) return null;
    const radius = transformHandleRadius(pointerType);
    if (backgroundHandles && Math.hypot(at.X - project.Width, at.Y - project.Height) * uiScale <= radius)
      return { type: 'Resize background', cursor: 'nwse-resize' };
    if (!transformFrame) return null;
    let nearest = null, distance = radius;
    for (const handle of selectionHandles(transformFrame, uiScale, large).handles) {
      const d = Math.hypot(handle.X - at.X, handle.Y - at.Y) * uiScale;
      if (d < distance) { nearest = handle; distance = d; }
    }
    return nearest;
  }
  function movePointer(event) {
    const at = point(event);
    setSelectionPointer(event.pointerType);
    setCursor(at);
    if (tool === 'Move') setCursorMode(drag.current?.cursor ??
      (event.altKey ? null : transformAt(at, event.pointerType)?.cursor) ?? (objectAt(at) >= 0 ? 'move' : 'default'));
    const frame = updateGesture(event, at);
    if (frame) setPreview(frame);
  }
  function down(event) {
    if (event.button !== 0 || drag.current || pending.current) return;
    setSelectionPointer(event.pointerType);
    setCursor(null);
    const large = event.pointerType === 'touch' || event.pointerType === 'pen' || largeHandles;
    if (large !== largeHandles) setLargeHandles(large);
    if (layerBlocked && (['Brush','Line','Curve','Freeform','Arrow'].includes(tool) || drawingShape)) {
      setError('Select a visible, unlocked layer to draw.'); return;
    }
    const at = point(event);
    const tap = action => {
      if (event.pointerType !== 'touch') return action();
      drag.current = { id: event.pointerId, tool: 'Tap', action };
      canvas.current.setPointerCapture(event.pointerId);
    };
    if (tool === 'SelectMultiple') {
      const index = objectAt(at);
      if (index >= 0) tap(() => select(index, true));
      return;
    }
    if (tool === 'Format Painter') {
      const index = objectAt(at);
      if (index < 0) return;
      tap(() => {
        const next = layers.map((item, i) => i === index ? parseLayer({ ...item, ...copiedFormat.current }) : item);
        commit({ ...project, Layers: next }, index);
        setTool('Move');
        setStatus('Applied formatting to ' + next[index].Name + '.');
      });
      return;
    }
    if (tool === 'Sample') {
      tap(() => {
        const x = Math.floor((at.X + origin.X) * canvas.current.width / layoutWidth);
        const y = Math.floor((at.Y + origin.Y) * canvas.current.height / layoutHeight);
        const pixel = canvas.current.getContext('2d').getImageData(x, y, 1, 1).data;
        const bytes = Array.from(pixel, value => value.toString(16).padStart(2, '0'));
        const hex = '#' + (pixel[3] === 255 ? '' : bytes[3]) + bytes.slice(0, 3).join('');
        setSampleColor(hex); setTool('Move'); setDialog('Palette');
      });
      return;
    }
    if (tool === 'Repair' && repair.mode === 'clone' && (event.altKey || !cloneSource)) {
      tap(() => {
        setCloneSource(photoPoint(at));
        setStatus('Clone source set. Paint on the destination area. Use Alt-click to pick a new source.');
      });
      return;
    }
    if (drawingShape) {
      if (layers.length >= maxLayers) { setError('This project already has 250 objects.'); return; }
      const placement = rapid.shapePlacement(at);
      const start = drawPoint(at);
      drag.current = { id: event.pointerId, tool, placement, exitGroup: rapid.active && !placement,
        start: placement ? placement.toLocal(start) : start };
    } else if (tool === 'Move') {
      const handle = event.altKey ? null : transformAt(at, event.pointerType, large);
      if (handle) {
        drag.current = { id: event.pointerId, start: at, indices: selection, frame: transformFrame,
          handle, tool: handle.type, cursor: handle.cursor };
        setCursorMode(handle.cursor);
        canvas.current.setPointerCapture(event.pointerId); return;
      }
      const index = objectAt(at);
      const additive = event.shiftKey || event.ctrlKey || event.metaKey;
      if (index < 0) {
        drag.current = { id: event.pointerId, points: [drawPoint(at)], tool: 'Region', additive };
      } else {
        const targets = objectIndices(index, event.altKey);
        const keep = !event.altKey && targets.every(target => selection.includes(target));
        const indices = keep ? selection : targets;
        if (additive || !keep) select(index, additive, event.altKey);
        if (additive) return;
        drag.current = { id: event.pointerId, start: at, index, indices, source: layers[index], tool, cursor: 'move' };
      }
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
      drag.current = { id: event.pointerId, points: [drawPoint(at)], tool,
        additive: event.shiftKey || event.ctrlKey || event.metaKey };
    }
    if (drag.current) canvas.current.setPointerCapture(event.pointerId);
  }
  function updateGesture(event, at = point(event)) {
    const gesture = drag.current;
    if (!gesture || gesture.id !== event.pointerId || gesture.tool === 'Tap') return;
    if (gesture.tool === 'Resize background') {
      const width = clamp(Math.round(project.Width + at.X - gesture.start.X), 1, maxSide);
      const proposed = event.shiftKey ? width * project.Height / project.Width : project.Height + at.Y - gesture.start.Y;
      const height = clamp(Math.round(proposed), 1, Math.min(maxSide, Math.floor(maxPixels / width)));
      gesture.next = { ...project, Width: width, Height: height };
      return { project: gesture.next, selected: -1 };
    }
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
      const { indices, frame, handle, start } = gesture;
      const moved = Math.hypot(at.X - start.X, at.Y - start.Y) * uiScale >= .5;
      if(frame.rapid){
        gesture.next=null;
        if(moved)try {
          gesture.context??=openRapid(project,indices);
          const single={...frame,multiple:false};
          const [target]=gesture.tool==='Resize'?
            resizeSelection([single],[0],single,handle,start,at,event.ctrlKey||event.metaKey):
            rotateSelection([single],[0],single,start,at);
          gesture.next=writeRapid(gesture.context,{width:target.Width,height:target.Height,
            x:target.X,y:target.Y,angle:target.Angle}).Layers;
          setError('');
        } catch(err){setError(err.message)}
        return {project:gesture.next?{...project,Layers:gesture.next}:project,selected:indices};
      }
      gesture.next = !moved ? null : gesture.tool === 'Resize'
        ? resizeSelection(layers, indices, frame, handle, start, at, event.ctrlKey || event.metaKey)
        : rotateSelection(layers, indices, frame, start, at);
      return { project: gesture.next ? { ...project, Layers: gesture.next } : project, selected: indices };
    }
    if (gesture.tool === 'Move') {
      const { source, start, index } = gesture;
      if (!gesture.moved && Math.hypot(at.X - start.X, at.Y - start.Y) * uiScale < .5) {
        gesture.next = null;
        return { project, selected: gesture.indices };
      }
      const nearest = (value, guides) => {
        if (!snap || event.altKey) return value;
        const position = guides.find(guide => Math.abs(guide - value) < 8 / scale);
        return position ?? Math.round(value / gridSize) * gridSize;
      };
      const dx = nearest(source.X + at.X - start.X, project.Guides.X) - source.X;
      const dy = nearest(source.Y + at.Y - start.Y, project.Guides.Y) - source.Y;
      gesture.next = layers.map((item, i) => gesture.indices.includes(i) ?
        { ...item, X: clamp(item.Rapid?item.X+dx:Math.round((item.X + dx) * 10) / 10, -32768, 32768),
          Y: clamp(item.Rapid?item.Y+dy:Math.round((item.Y + dy) * 10) / 10, -32768, 32768) } : item);
      gesture.moved = dx || dy;
      return { project: { ...project, Layers: gesture.next }, selected: gesture.indices };
    }
    const kind = shapeKind(gesture.tool);
    if (kind !== undefined) {
      const { start, placement } = gesture;
      const finish = placement ? placement.toLocal(drawPoint(at)) : drawPoint(at);
      const dx = finish.X - start.X, dy = finish.Y - start.Y;
      const side = Math.min(Math.abs(dx), Math.abs(dy));
      const Width = Math.min(maxSide, event.shiftKey ? side : Math.abs(dx));
      const Height = Math.min(maxSide, event.shiftKey ? side : Math.abs(dy));
      const box = { X: start.X - (dx < 0 ? Width : 0), Y: start.Y - (dy < 0 ? Height : 0), Width, Height };
      gesture.bounds = box;
      gesture.next = Width >= 1 && Height >= 1 ? makeLayer(kind, {
        ...box, ...placement?.toWorld(box),
        Color: Object.hasOwn(insertShapes, gesture.tool) ? '#26726D' : pen.color,
        Opacity: Object.hasOwn(insertShapes, gesture.tool) ? 1 : pen.opacity, LayerId: activeLayer.Id
      }) : null;
      if (gesture.next && gesture.exitGroup) {
        rapid.exit();
        gesture.exitGroup = false;
      }
      return { project: gesture.next ? { ...project, Layers: [...layers, gesture.next] } : project, selected: -1 };
    }
    const last = gesture.points.at(-1), next = drawPoint(at);
    if (Math.hypot(last.X - next.X, last.Y - next.Y) > .25) {
      if (['Line','Arrow','Region'].includes(gesture.tool) && gesture.points.length === 2 || gesture.points.length === maxPoints)
        gesture.points[gesture.points.length - 1] = next;
      else gesture.points.push(next);
    }
    if (['Trace','Mask','Repair','Region'].includes(gesture.tool))
      return { project, selected, trace: [...gesture.points], region: gesture.tool === 'Region' };
    return { project: { ...project, Layers: [...layers, { ...paintedStroke(gesture.points, gesture.tool), LayerId: activeLayer.Id }] }, selected: -1 };
  }
  function end(event, cancel = false) {
    if (!drag.current || drag.current.id !== event.pointerId) return;
    if (!cancel) updateGesture(event);
    const gesture = drag.current;
    drag.current = null;
    setPreview(null);
    if (cancel) return;
    setCursor(point(event));
    if (gesture.tool === 'Tap') return gesture.action();
    if (gesture.tool === 'Resize background') {
      if (gesture.next && (project.Width !== gesture.next.Width || project.Height !== gesture.next.Height)) commit(gesture.next);
    } else if (shapeKind(gesture.tool) !== undefined) {
      if (!gesture.next) return;
      if (gesture.placement) {
        if (!rapid.addShape(gesture.next, gesture.bounds)) return;
      } else add(gesture.next);
      if (Object.hasOwn(insertShapes, gesture.tool)) setTool('Move');
    } else if (gesture.tool === 'Move') {
      if (gesture.next && gesture.moved) commit({ ...project, Layers: gesture.next }, gesture.index, gesture.indices);
    } else if (['Resize','Rotate','Nodes'].includes(gesture.tool)) {
      if (gesture.next) commit({ ...project, Layers: gesture.next },selected,selection,activeLayer.Id,!!gesture.frame?.rapid);
    } else if (gesture.tool === 'Region') {
      setTool('Move');
      const [a, b = a] = gesture.points;
      const tapped = Math.hypot(b.X - a.X, b.Y - a.Y) * uiScale < 5;
      if (tapped) {
        select(objectAt(b), gesture.additive);
        return;
      }
      const touched = new Set(gesture.additive ? selection : []);
      layers.forEach((item, index) => {
        if (!item.Visible || !canEditObject(project, item)) return;
        const box = bounds([item]);
        if (box.X <= Math.max(a.X, b.X) && box.Y <= Math.max(a.Y, b.Y) &&
            box.Right >= Math.min(a.X, b.X) && box.Bottom >= Math.min(a.Y, b.Y))
          for (const member of objectIndices(index)) touched.add(member);
      });
      selectIndices([...touched]);
      setStatus(touched.size ? `Selected ${touched.size} ${touched.size === 1 ? 'object' : 'objects'}.` :
        'No editable objects in the selection area.');
    } else if (gesture.tool === 'Repair') {
      if (layer.Photo.Repairs.length >= 80) { setError('This image already has 80 repair edits.'); return; }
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
    } else if (gesture.tool !== 'Pan' && (gesture.tool !== 'Arrow' || gesture.points.length > 1))
      add(paintedStroke(gesture.points, gesture.tool));
  }

  function cancelCanvasGesture() {
    const gesture = drag.current;
    if (!gesture) return;
    drag.current = null;
    if (canvas.current?.hasPointerCapture(gesture.id)) canvas.current.releasePointerCapture(gesture.id);
    setPreview(null);
    setCursorMode(null);
  }

  const pictureRevision = useRef();
  const importedDrafts = useRef(new Set());
  const initialDrawingInput = useRef(null);
  const appliedAdditions = useRef(new Set());
  const diagnosticReferences = useRef(new Set());
  const clientFailures = useRef(new Set());
  const receivePicture = useRef(null);
  const openDrawingInput = useRef(null);
  const receiveAppend = useRef(null);
  const reportAppendRefusal = useRef(null);
  function appendError(code) { return Error(diagnosticMessage({ code }), { cause: code }); }
  function addArtwork(packet, fromDialog = false) {
    const key = active.id + '/' + packet?.id;
    if (appliedAdditions.current.has(key)) return 'This artwork was already added to ' + filename + '.';
    if (busy || pending.current) throw appendError('editor_busy');
    if (drag.current || objectDrag.current || rapid.dragging) throw appendError('gesture_active');
    if (dialog && !fromDialog && !readOnlyDialogs.has(dialog)) throw appendError('dialog_open');
    const result = applyPictureAppend(project, activeLayer.Id, packet);
    appliedAdditions.current.add(key);
    pictureRevision.current = crypto.randomUUID();
    rapid.exit();
    commit(result.project, result.indices.at(-1), result.indices, activeLayer.Id, true);
    setTool('Move');
    setPlay(false);
    setLayerExpanded(activeLayer.Id, true);
    const message = 'Added ' + result.title + ' to ' + filename + '.';
    setStatus(message);
    return message;
  }
  function showRequestDetails(diagnostic, message = diagnosticMessage(diagnostic), logging = 'recorded') {
    if (diagnosticReferences.current.has(diagnostic.reference)) return;
    diagnosticReferences.current.add(diagnostic.reference);
    setContextHelp(false);
    setRequestDetails({ diagnostic, message, logging });
    if (logging !== 'pending') return;
    void fetch(canvasServiceOrigin + '/canvas-diagnostics', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'omit',
      body: JSON.stringify(diagnostic), signal: AbortSignal.timeout(5000)
    }).then(response => response.ok, () => false).then(recorded => setRequestDetails(current =>
      current?.diagnostic.reference === diagnostic.reference ? { ...current, logging: recorded ? 'recorded' : 'unavailable' } : current));
  }
  function isChatGPTCard() {
    return window.parent !== window && Boolean(window.openai || app.getHostCapabilities()?.experimental?.['openai/modelContext'] ||
      /chatgpt/i.test(app.getHostVersion()?.name ?? ''));
  }
  function showCardFailure(tool, code, message) {
    if (!isChatGPTCard()) return setError(message);
    const key = `${tool}:${code}`;
    if (clientFailures.current.has(key)) return;
    clientFailures.current.add(key);
    showRequestDetails(diagnosticFor(tool, code, cardRevision), message, 'pending');
  }
  useLayoutEffect(() => {
    pictureRevision.current = crypto.randomUUID();
  }, [active.id, history.current]);
  useLayoutEffect(() => {
    receiveAppend.current = ({ revision, packet }) => {
      if (revision !== pictureRevision.current) throw appendError('picture_changed');
      if (drag.current && !canvas.current?.hasPointerCapture(drag.current.id)) cancelCanvasGesture();
      return addArtwork(packet);
    };
    reportAppendRefusal.current = ({ packet }, error) => {
      if (!isChatGPTCard()) return;
      const code = appendRefusalCodes.includes(error.cause) ? error.cause : 'refused';
      showRequestDetails(diagnosticFor('append_to_picture', code, cardRevision, { reference: packet.id }),
        error.message, 'delivery');
    };
    const showChatPicture = (next, title) => {
      replace(next, title, true);
      setError('');
      setRequestDetails(current => current?.diagnostic.code === 'missing_result' ? null : current);
      setStatus('Created ' + title + ' from chat.');
    };
    openDrawingInput.current = args => {
      // A final tool input can outlast a missing result notification on a reopened card.
      if (importedDrafts.current.size || initialDrawingInput.current ||
          (!args?.layers?.length && !args?.rapidText)) return;
      try {
        runPictureTool('create_picture', args, { create(next, title) {
          replace(next, title, true);
          setError('');
          setRequestDetails(current => current?.diagnostic.code === 'missing_result' ? null : current);
          setStatus('Opened ' + title + ' from the drawing request.');
        } });
        initialDrawingInput.current = drawingInputKey(args);
      } catch { /* A complete drawing can still arrive in the tool result. */ }
    };
    receivePicture.current = result => {
      const expectsPicture = app.getHostContext()?.toolInfo?.tool?.name === 'create_picture';
      const diagnostic = diagnosticSchema.safeParse(result?._meta?.['pannrum/requestDiagnostic']);
      if (diagnostic.success && window.parent !== window) {
        const text = result.content?.find(item => item.type === 'text')?.text;
        showRequestDetails(diagnostic.data, text?.split('\nReference ')[0].slice(0, 1200));
        return;
      }
      const draft = result?.structuredContent?.picture ?? result?._meta?.['pannrum/picture'];
      if (result?.isError || typeof draft?.id !== 'string') {
        if (expectsPicture && !importedDrafts.current.size && (result?.isError || result?.structuredContent && !initialDrawingInput.current)) {
          const message = result.content?.find(item => item.type === 'text')?.text;
          const code = result.isError ? 'host_rejected' : 'missing_result';
          showCardFailure('create_picture', code, result.isError ? message || 'Canvas Workshop could not prepare the drawing.' :
            'ChatGPT’s result did not include the drawing. Reopen the result to try loading it again.');
        }
        return;
      }
      if (importedDrafts.current.has(draft.id)) return;
      try {
        if (initialDrawingInput.current && initialDrawingInput.current === drawingInputKey(draft.args)) {
          initialDrawingInput.current = null;
          setError('');
        } else runPictureTool('create_picture', draft.args, { create: showChatPicture });
        importedDrafts.current.add(draft.id);
      }
      catch (error) { showCardFailure('create_picture', 'invalid_result', error.message); }
    };
    app.oncalltool = async ({ name, arguments: args = {} }) => {
      try {
        if (name === 'pannrum_open_workspace_file' && app.getHostCapabilities()?.experimental?.['io.pannrum.workspaceFiles']) {
          await openWorkspaceFile(args);
          return { content: [] };
        }
        if (app.getHostVersion()?.name === 'Pannrum' && name === 'pannrum_save_workspace') {
          return { content: [], structuredContent: {
            activeIndex: documents.findIndex(document => document.id === active.id),
            fullscreenRibbonCollapsed,
            documents: documents.map(({ name, saved, history }) => ({
              name, ...history.current, unsaved: saved !== history.current.project
            }))
          } };
        }
        if (app.getHostVersion()?.name === 'Pannrum' && name === 'pannrum_restore_workspace') {
          const snapshot = args.snapshot;
          if (!snapshot || !Array.isArray(snapshot.documents) || !snapshot.documents.length ||
              !Number.isInteger(snapshot.activeIndex) || snapshot.activeIndex < 0 || snapshot.activeIndex >= snapshot.documents.length)
            throw Error('Invalid Canvas Workshop workspace.');
          const restored = snapshot.documents.map((item, id) => {
            if (typeof item.name !== 'string') throw Error('Invalid Canvas Workshop picture name.');
            const doc = makeDocument(id, item.project, item.name);
            const count = doc.history.current.project.Layers.length;
            const inBounds = index => Number.isInteger(index) && index >= 0 && index < count &&
              canEditObject(doc.history.current.project, doc.history.current.project.Layers[index]);
            doc.history.current.selection = (Array.isArray(item.selection) ? item.selection : []).filter(inBounds);
            doc.history.current.selected = inBounds(item.selected) ? item.selected : -1;
            doc.history.current.activeLayerId = namedLayer(doc.history.current.project, item.activeLayerId ??
              doc.history.current.project.Layers[doc.history.current.selected]?.LayerId ?? doc.history.current.activeLayerId).Id;
            if (item.unsaved) doc.saved = null;
            return doc;
          });
          flushSync(() => {
            setDocuments(restored);
            setExpandedLayers(new Map());
            if (typeof snapshot.fullscreenRibbonCollapsed === 'boolean')
              setFullscreenRibbonCollapsed(snapshot.fullscreenRibbonCollapsed);
            nextId.current = restored.length;
            activate(snapshot.activeIndex);
          });
          return { content: [] };
        }
        const text = runPictureTool(name, args, {
          get picture() { return describePicture(project, pictureRevision.current, selection); },
          unavailable: busy || !!dialog || !!drag.current || rapid.dragging,
          create: (next, title) => flushSync(() => showChatPicture(next, title)),
          edit: operations => {
            const next = applyPictureEdits(project, operations, activeLayer.Id);
            let selectedLayers = selection, primary = selected;
            for (const operation of operations) {
              if (operation.op !== 'remove') continue;
              const removed = operation.index;
              const remap = index => index === removed ? -1 : index > removed ? index - 1 : index;
              selectedLayers = selectedLayers.map(remap).filter(index => index >= 0);
              primary = remap(primary);
            }
            flushSync(() => {
              commit(next, primary < 0 ? selectedLayers.at(-1) ?? -1 : primary, selectedLayers, activeLayer.Id, true);
              setStatus('Applied chat edits.');
            });
          }
        });
        return { content: [{ type: 'text', text }] };
      } catch (error) {
        return { isError: true, content: [{ type: 'text', text: error.message }] };
      }
    };
  });
  useEffect(() => {
    if (window.parent === window) {
      let active = true;
      const openLinkedDrawing = async () => {
        const hash = window.location.hash;
        try {
          const diagnostic = readDiagnosticLink(hash);
          if (diagnostic) { showRequestDetails(diagnostic); return; }
          const args = await readDrawingLink(hash);
          if (active && args && hash === window.location.hash)
            receivePicture.current({ structuredContent: { picture: { id: hash, args } } });
        } catch {
          if (active && hash === window.location.hash) setError('This Canvas Workshop drawing link could not be opened.');
        }
      };
      window.addEventListener('hashchange', openLinkedDrawing);
      openLinkedDrawing();
      return () => { active = false; window.removeEventListener('hashchange', openLinkedDrawing); };
    }
    app.onlisttools = () => ({ tools: pictureTools });
    app.ontoolinput = ({ arguments: args }) => openDrawingInput.current(args);
    app.ontoolresult = result => receivePicture.current(result);
    let drawingTimer;
    const readChatResult = event => {
      const updates = event?.detail?.globals;
      const metadata = updates?.toolResponseMetadata ?? window.openai?.toolResponseMetadata;
      const output = updates?.toolOutput ?? window.openai?.toolOutput;
      const result = metadata?.mcp_tool_result ?? metadata?.call_tool_result;
      if (result?.isError || result?.structuredContent?.picture || result?._meta?.['pannrum/picture'] || result?._meta?.['pannrum/requestDiagnostic'])
        receivePicture.current(result);
      else if (output?.picture || metadata?.['pannrum/picture'] || metadata?.['pannrum/requestDiagnostic'])
        receivePicture.current({ structuredContent: output, _meta: metadata });
      else {
        openDrawingInput.current(updates?.toolInput ?? window.openai?.toolInput);
        if (result) receivePicture.current(result);
      }
    };
    const onHost = context => {
      setHostContext(context);
      if (context?.toolInfo?.tool?.name === 'create_picture' && !importedDrafts.current.size) {
        setStatus(value => value === emptyStatus ? 'Opening the drawing from chat…' : value);
        if (isChatGPTCard() && !drawingTimer) drawingTimer = window.setTimeout(() => {
          if (!importedDrafts.current.size && !initialDrawingInput.current && !diagnosticReferences.current.size)
            showCardFailure('create_picture', 'missing_result', 'ChatGPT has not delivered the drawing data to Canvas Workshop.');
        }, 10000);
      }
      setMode(context?.displayMode === 'fullscreen' ? 'fullscreen' : 'inline');
      setCanFullscreen(context?.availableDisplayModes?.includes('fullscreen') ?? false);
      const dimensions = context?.containerDimensions;
      const height = dimensions?.height ?? dimensions?.maxHeight;
      const bottom = context?.safeAreaInsets?.bottom;
      const hasBottomInset = Number.isFinite(bottom) && bottom > 0;
      root.current?.toggleAttribute('data-host-bottom-inset', hasBottomInset);
      root.current?.style.setProperty('--host-bottom-inset', hasBottomInset ? `${bottom}px` : '0px');
      root.current?.style.setProperty('--host-height', height ? height + 'px' : '100vh');
      root.current?.style.setProperty('--inline-height', height ? height + 'px' : '1000px');
    };
    app.onhostcontextchanged = () => onHost(app.getHostContext());
    window.addEventListener('openai:set_globals', readChatResult);
    window.addEventListener('pageshow', readChatResult);
    readChatResult();
    app.connect().then(() => { onHost(app.getHostContext()); readChatResult(); setConnected(true); })
      .catch(() => {
        if (isChatGPTCard()) showCardFailure('open_canvas_workshop', 'connection_failed', 'Canvas Workshop could not connect to ChatGPT.');
        else setStatus('The editor is available. Its host connection could not be established.');
      });
    return () => {
      window.clearTimeout(drawingTimer);
      window.removeEventListener('openai:set_globals', readChatResult);
      window.removeEventListener('pageshow', readChatResult);
      app.close().catch(() => {});
    };
  }, []);
  useEffect(() => {
    if (!connected || app.getHostVersion()?.name !== 'Pannrum' || !app.getHostCapabilities()?.updateModelContext) return;
    // The standalone Pannrum host uses this selection summary in its local chat.
    app.updateModelContext({ content: [{ type: 'text',
      text: JSON.stringify({ app: 'canvas-workshop', width: project.Width, height: project.Height,
        layerCount: layers.length, selectedType: layer ? kindNames[layer.Kind] : null }) }] }).catch(() => {});
  }, [connected, project.Width, project.Height, layers.length, layer?.Kind]);
  useEffect(() => {
    if (!connected || app.getHostVersion()?.name === 'Pannrum' ||
        !app.getHostCapabilities()?.experimental?.['openai/modelContext']) return;
    return listenForArtwork({ online: setAppendAddress, receive: delivery => receiveAppend.current(delivery),
      onRefused: (delivery, error) => reportAppendRefusal.current(delivery, error) });
  }, [connected]);
  useEffect(() => {
    const blur = () => { cancelCanvasGesture(); objectDrag.current = null; };
    const visibility = () => { if (document.hidden) blur(); };
    window.addEventListener('blur', blur);
    document.addEventListener('visibilitychange', visibility);
    return () => {
      window.removeEventListener('blur', blur);
      document.removeEventListener('visibilitychange', visibility);
    };
  }, []);
  useEffect(() => {
    if (!connected || !app.getHostCapabilities()?.experimental?.['openai/modelContext']) return;
    app.updateModelContext({ content: [{ type: 'text', annotations: { audience: ['assistant'] }, text:
      JSON.stringify({ app: 'canvas-workshop',
        ...(appendAddress && { destination: appendAddress + '.' + pictureRevision.current }), width: project.Width,
        height: project.Height, mode, instruction: 'For additions to this picture use append_to_picture with this destination. For a new picture use create_picture.' })
    }] }).catch(() => {});
  }, [connected, mode, appendAddress, active.id, history.current]);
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
    const source = rapid.preview ?? preview?.project ?? project;
    const edited = effectPreview && selected >= 0 ? { ...source,
      Layers: source.Layers.map((item, index) => index === selected ? { ...item, Effects: [...item.Effects, effectPreview] } : item) } : source;
    paint(canvas.current.getContext('2d'), edited, images, {
      selected: play || rapid.active ? -1 : (preview?.selected ??
        (['Move', 'Nodes', 'Region', 'SelectMultiple'].includes(tool) ? selection : -1)),
      scale: canvas.current.width / layoutWidth, scaleY: canvas.current.height / layoutHeight, uiScale,
      transformHandles: tool === 'Move' && !play, largeHandles,
      trace: preview?.trace, region: preview?.region, origin, nodes: tool === 'Nodes', backgroundHandle: backgroundHandles,
      grid: grid ? gridSize : 0, guides: showGuides, time: play ? time : undefined,
      brush: tool === 'Repair' && layer ? { pointer: cursor, radius: Math.max(1, repair.radius * Math.min(layer.Width, layer.Height)),
        source: repair.mode === 'clone' && cloneSource ? localToWorld(layer, {
          X: layer.Photo.FlipHorizontal ? 1 - cloneSource.X : cloneSource.X,
          Y: layer.Photo.FlipVertical ? 1 - cloneSource.Y : cloneSource.Y
        }) : null } : null
    });
  }, [project, images, preview, rapid.active,rapid.preview, uiScale, pixelRatio, selected, selection, tool, cssWidth, cssHeight, largeHandles,
    layoutWidth, layoutHeight, origin.X, origin.Y, grid, gridSize, showGuides, play, time, effectPreview, layer, cloneSource,
    repair.mode, repair.radius, backgroundHandles, tool === 'Repair' ? cursor : null]);
  useEffect(() => {
    const query = matchMedia(narrowPanels);
    function onWidthChange() { setNarrow(query.matches); }
    query.addEventListener('change', onWidthChange);
    onWidthChange();
    return () => query.removeEventListener('change', onWidthChange);
  }, []);
  useEffect(() => {
    const panel = root.current.querySelector('.layers-panel');
    const focused = panel?.querySelector('.layer-list:not([hidden]) [aria-pressed=true]');
    if (!focused || !panel.clientHeight) return;
    const item = focused.getBoundingClientRect(), visible = panel.getBoundingClientRect();
    if (item.top < visible.top) panel.scrollTop += item.top - visible.top;
    if (item.bottom > visible.bottom) panel.scrollTop += item.bottom - visible.bottom;
  }, [selected, layers, layersVisible]);

  function openPanel(name, open) {
    if (narrow) setNarrowPanel(current => open ? name : current === name ? null : current);
    else setWidePanels(current => ({ ...current, [name]: open }));
  }
  function focusPanelToggle(name) {
    requestAnimationFrame(() => [...(root.current?.querySelectorAll('[data-panel-toggle]') ?? [])]
      .find(button => button.dataset.panelToggle === name && button.offsetParent)?.focus());
  }
  function panelToggle(name) {
    const left = name === 'Layers';
    const expanded = left ? layersVisible : propertiesVisible;
    const label = (expanded ? 'Collapse ' : 'Expand ') + name + ' panel';
    const icon = narrow ? (left ? 'arrange' : 'settings') : (left === expanded ? 'chevronLeft' : 'chevronRight');
    return <FlatButton className="panel-toggle" data-panel-toggle={name} icon={icon} aria-label={label} title={label}
      aria-controls={panelsId + name} aria-expanded={expanded} onClick={() => {
        openPanel(name, !expanded);
        if (!narrow) focusPanelToggle(name);
      }}>{narrow ? name : null}</FlatButton>;
  }

  function keyboard(event) {
    if (event.defaultPrevented) return;
    if (requestDetails && !dialog) {
      if (event.key === 'Escape') setRequestDetails(null);
      return;
    }
    if(rapid.active&&!dialog&&!busy){
      if(event.key==='Escape'){
        if(event.target.tagName==='INPUT')return;
        event.preventDefault();
        if (drawingShape) { cancelCanvasGesture(); setTool('Move'); }
        else rapid.escape();
        return;
      }
      if(!event.ctrlKey&&!event.metaKey&&(event.key==='Delete'||event.key.startsWith('Arrow')))return;
    }
    if (!dialog && (event.ctrlKey || event.metaKey) && event.key === 'F1') {
      event.preventDefault();
      setRibbonCollapsed(value => !value);
      return;
    }
    if (event.key === 'Escape') {
      if (!busy && dialog) setDialog('');
      touch.reset();
      cancelCanvasGesture();
      setTool('Move');
      setEffectPreview(null);
    }
    if (dialog || busy) return;
    if (event.key === 'F10') {
      event.preventDefault();
      root.current.querySelector('[role=tab][tabindex="0"]')?.focus();
      return;
    }
    const inField = /^(INPUT|TEXTAREA|SELECT)$/.test(event.target.tagName);
    if (inField && event.key !== 'F6') return;
    if (!(event.ctrlKey || event.metaKey)) {
      if (event.key === 'Delete') removeLayer();
      if (event.key === 'F2') { event.preventDefault(); openPanel('Properties', !propertiesVisible); }
      if (event.key === 'F3') { event.preventDefault(); openPanel('Layers', !layersVisible); }
      if (event.key === 'F6' || event.key === 'F9') {
        event.preventDefault();
        const regions = [root.current.querySelector('[role=tab][tabindex="0"]'), canvas.current,
          root.current.querySelector('.layers-panel button'), root.current.querySelector('.properties-panel input'),
          ...root.current.querySelectorAll('.panel-rail button, .panel-tabs button'),
          root.current.querySelector('.statusbar input')].filter(item => item?.offsetParent);
        if (event.key === 'F9') {
          openPanel('Layers', true);
          requestAnimationFrame(() => root.current?.querySelector('.layers-panel button')?.focus());
        } else {
          const current = regions.findIndex(item => item === event.target || item.closest('[role=tablist], aside, footer')?.contains(event.target));
          regions[(current + (event.shiftKey ? -1 : 1) + regions.length) % regions.length]?.focus();
        }
      }
      if (event.target === canvas.current && event.key.startsWith('Arrow') && selection.length) {
        event.preventDefault();
        const step = event.shiftKey ? gridSize : 1;
        editSelection(item => ({ ...item, X: clamp(item.X + (event.key === 'ArrowLeft' ? -step : event.key === 'ArrowRight' ? step : 0), -32768, 32768),
          Y: clamp(item.Y + (event.key === 'ArrowUp' ? -step : event.key === 'ArrowDown' ? step : 0), -32768, 32768) }));
      }
      return;
    }
    const key = event.key.toLowerCase();
    const actions = { z: () => travel(event.shiftKey ? 'after' : 'before'), y: () => travel('after'),
      n: () => beginDialog('New canvas'), o: canBrowse ? requestProjectOpen : undefined,
      s: () => workspaceFiles ? beginDialog('Save project') : run(() => saveProject(filename, true)),
      a: () => selectIndices(layers.map((_, index) => index)), c: () => copy(), x: () => copy(true), v: () => paste(),
      d: duplicate, g: () => groupSelection(event.shiftKey), arrowup: () => reorder(1), arrowdown: () => reorder(-1),
      '0': () => setZoom(1), '+': () => stepZoom(10), '=': () => stepZoom(10), '-': () => stepZoom(-10) };
    if (actions[key]) { event.preventDefault(); actions[key](); }
  }
  function groupSelection(clear = false) {
    if(selection.some(i=>layers[i]?.Rapid)){
      if(clear&&rapid.selectedGroup)rapid.ungroup();
      else setError('Select one complete Rapid Group to ungroup, or use Create Rapid Group to nest the selection.');
      return;
    }
    if (!clear && (selection.length < 2 || rapid.wholeGroup)) return;
    const regroup = ({ PausedRapid, ...item }, Group) => ({ ...item, Group });
    if (clear) {
      const groups = new Set(selection.map(index => layers[index].Group).filter(Boolean));
      if (!groups.size) return;
      const indices = layers.flatMap((item, index) => groups.has(item.Group) || selection.includes(index) ? [index] : []);
      commit({ ...project, Layers: layers.map(item => groups.has(item.Group) && canEditObject(project, item) ?
        regroup(item, null) : item) }, selected, indices);
      return;
    }
    const id = crypto.randomUUID();
    editSelection(item => regroup(item, id));
    setTool('Move');
    openPanel('Properties', true);
  }
  function setEditorTool(name) {
    setTool(name);
    setEffectPreview(null);
    setStatus(({ Move: 'Drag blank space to select objects, or drag an object to move the selection.', Pan: 'Drag to pan the workspace.', Nodes: 'Drag a node to move it, click to add one, or Alt-click to remove one.',
      Mask: 'Draw the mask on the selected image.', Repair: 'Paint the affected area. For clone, click the source first.',
      Sample: 'Click the canvas to sample a colour.',
      Region: 'Drag across objects to select them.',
      SelectMultiple: 'Tap objects to add or remove them from the selection.' })[name] || 'Drag on the canvas to draw.');
  }
  function stepZoom(amount) {
    const percent = Math.round(scale * 100);
    const target = amount > 0 ? Math.floor(percent / 10 + 1) * 10 : Math.ceil(percent / 10 - 1) * 10;
    setZoom(clamp(target, 1, 200) / 100);
  }
  function showInspector(section, focusLabel, effect) {
    openPanel('Properties', true);
    setPanelRequest({ section, focusLabel, effect });
  }
  useLayoutEffect(() => {
    if (!panelRequest) return;
    const properties = root.current.querySelector('.properties-panel');
    const details = properties?.querySelector(`[data-section="${panelRequest.section}"]`);
    if (details) {
      if (details.tagName === 'DETAILS') details.open = true;
      details.scrollIntoView({ block: 'nearest' });
      const target = panelRequest.focusLabel ? [...details.querySelectorAll('label, button[aria-label]')]
        .find(item => (item.getAttribute('aria-label') ?? item.firstChild?.textContent.trim()) === panelRequest.focusLabel) : null;
      const field = target?.tagName === 'BUTTON' ? target : target?.querySelector('input,select');
      (field || details.querySelector('summary,input'))?.focus({ preventScroll: true });
    }
  }, [panelRequest]);
  const closeDialog = () => { setDialog(''); setError(''); };
  const editAvailable = selection.length > 0 && !busy;
  const needsLayer = layer ? '' : 'Select an object first.';
  const needsImage = layer?.Kind === Kind.Image ? '' : 'Select an image object first.';
  const needsText = layer?.Kind === Kind.Text ? '' : 'Select a text object first.';
  const needsFill = !layer || layer.Kind === Kind.Image ? 'Select a text, shape, or drawing object first.' : '';
  const layerLimit = layerBlocked ? 'Select a visible, unlocked layer first.' :
    layers.length >= maxLayers ? 'This picture has reached its object limit.' : '';
  const command = (label, icon, run, unavailable = '') => ({ label, icon, run, unavailable });
  const inspect = (label, icon, section, unavailable = needsLayer, field) => command(label, icon, () => showInspector(section, field), unavailable);
  const dialogCommand = (label, icon, dialogName = label) => command(label, icon, () => beginDialog(dialogName));
  const gallery = (title, icon, unavailable = needsLayer) => command(title, icon, () => showCatalog('preset', title, icon), unavailable);
  const template = (title, icon, categories) => command(title, icon, () => showCatalog('examples', title, null, categories));
  const artwork = (title, icon) => command(title, icon, () => showCatalog('artwork', title), layerLimit);
  const maskCommand = (label, icon, action) => command(label, icon, () => {
    setMask(value => ({ ...value, action })); setEditorTool('Mask'); showInspector('masks', 'Mask shape');
  }, needsImage);
  const repairCommand = (label, icon, mode) => command(label, icon, () => {
    setRepair(value => ({ ...value, mode })); setCloneSource(null); setEditorTool('Repair'); showInspector('repair', 'Repair brush');
  }, needsImage);
  const effectCommand = (label, icon, name) => command(label, icon, () => showInspector('effects', 'Effect', name), needsLayer);
  const textCommand = command('Insert text', 'text', () => {
    addKind(Kind.Text); showInspector('typography');
  }, layerLimit);
  const shapes = shapeKinds.map(kind => {
    const shape = kindNames[kind].toLowerCase();
    return command('Insert ' + shape, shape, () => setEditorTool('Insert ' + kindNames[kind]), layerLimit);
  });
  const artworkCommands = [artwork('Designer Clip Art', 'clipArt'), artwork('PhotoDraw Content', 'artworkLibrary')];
  const backgroundCommand = dialogCommand('Format Background', 'background', 'Background and guides');
  const previewCommand = command('Preview in Browser', 'webPreview', () => previewOutput('web'));
  const rotateCommand = (label, angle) => command(label, angle > 0 ? 'rotateRight' : 'rotateLeft', () => rapid.selectedGroup?
    rapid.transform({angle:(rapid.selectedGroup.Angle+angle)%360}):commit({ ...project, Layers: rotateLayers(layers, selection, angle) }), needsLayer);
  const mirrorCommand = (label, axis) => command(label, axis === 'FlipX' ? 'flip' : 'flipVertical', () => editSelection(item => ({
    ...item, Transform: { ...item.Transform, [axis]: !item.Transform[axis] }
  })), needsLayer);
  const animation = command('Animated GIF', 'motion', () => openExport('gif'));
  const ribbonGroups = [
    { id: 'text', label: 'Text', actions: [
      textCommand, inspect('Format Text', 'formatText', 'typography', needsText), inspect('Bend Text', 'bend', 'typography', needsText, 'Text bend (°)'),
      gallery('3-D Text', 'text3D', needsText), gallery('Designer Text', 'designerText', needsText)
    ] },
    { id: 'crop', label: 'Crop & size', actions: [
      maskCommand('Cut Out', 'cut', 'cutout'), maskCommand('Crop by Shape', 'crop', 'keep'), maskCommand('Erase by Shape', 'eraseShape', 'erase'),
      dialogCommand('Canvas size and crop', 'canvasSize'), inspect('Rotate', 'rotate', 'opacity', needsLayer, 'Angle (°)'), inspect('Flip', 'flipAxes', 'transform')
    ] },
    { id: 'templates', label: 'Templates', actions: [
      template('Web Graphics', 'webGraphics', ['Web', 'Animation']), template('Theme Graphics', 'themeGraphics', ['Business', 'Illustration']),
      template('Business Graphics', 'businessGraphics', ['Business']), template('Cards', 'cards', ['Cards']), ...artworkCommands
    ] },
    { id: 'draw', label: 'Draw & paint', actions: [
      gallery('Photo Stamps', 'stamps', ''), gallery('Artistic Brushes', 'draw', '')
    ] },
    { id: 'fill', label: 'Fill', actions: [
      command('Solid Color', 'fill', () => { setSolidPalette(true); beginDialog('Palette'); }, needsFill), gallery('Color Scheme', 'palette', needsFill),
      command('Picture', 'pictureFill', () => fillInput.current.click(), needsFill), gallery('Texture', 'texture', needsFill),
      gallery('Theme Texture', 'themeTexture', needsFill), gallery('Artistic Fill', 'artisticFill', needsFill),
      gallery('Designer Gradient', 'designerGradient', needsFill), inspect('Two-Color Gradient', 'gradient', 'appearance', needsFill, 'Second colour')
    ] },
    { id: 'edge', label: 'Edge', actions: [
      gallery('Plain Edge', 'outline'), gallery('Artistic Edges', 'artisticEdge'), gallery('Picture Edges', 'pictureEdge'),
      gallery('Theme Brushes', 'themeBrush'), inspect('Soft Edges', 'feather', 'soft-edge'), gallery('Designer Edges', 'designerEdge')
    ] },
    { id: 'retouch', label: 'Retouch', actions: [
      inspect('Brightness and Contrast', 'brightness', 'photo', needsImage, 'Brightness (%)'),
      inspect('Correct Tint', 'tint', 'photo', needsImage, 'Tint'), inspect('Blur and Sharpen', 'blur', 'photo', needsImage, 'Blur / sharpen'),
      repairCommand('Fix Red Eye', 'redEye', 'red-eye'), repairCommand('Remove Dust', 'dust', 'dust'),
      repairCommand('Remove Scratch', 'scratch', 'scratch'), repairCommand('Clone', 'cloneBrush', 'clone'),
      repairCommand('Smudge', 'smudge', 'smudge'), repairCommand('Erase with Brush', 'eraseBrush', 'erase')
    ] },
    { id: 'effects', label: 'Effects', actions: [
      inspect('Shadow', 'shadow', 'shadow'), inspect('Transparency', 'opacity', 'opacity', needsLayer, 'Opacity (%)'),
      inspect('Fade Out', 'fadeOut', 'shadow', needsLayer, 'Fade out'), inspect('Color Effects', 'colorEffects', 'photo', needsImage),
      dialogCommand('Plug-ins', 'plug', 'Effect Presets'), gallery('Distort', 'distort'), gallery('3-D', 'depth'), gallery('Designer Effects', 'effects')
    ] },
    { id: 'web', label: 'Web effects', actions: [
      effectCommand('Glow', 'glow', 'Glow'), gallery('Emboss and Embed', 'emboss'), effectCommand('Highlight', 'highlight', 'Highlight'),
      gallery('Styles', 'gallery'), backgroundCommand, inspect('Hyperlink', 'link', 'web', needsLayer, 'Link'),
      inspect('Rollover', 'rollover', 'web', needsLayer, 'Rollover'), animation
    ] },
    { id: 'output', label: 'Output', actions: [
      dialogCommand('Save for Use In', 'saveForUse'), command('Save as Web Page', 'exportWeb', () => openExport('html')),
      dialogCommand('Batch Save', 'batch'), previewCommand, dialogCommand('Print Reprints', 'print', 'Print layout')
    ] }
  ];
  const ribbon = Object.fromEntries(ribbonGroups.map(group => [group.id, group.actions]));
  const openFile = canBrowse ? command('Open file', 'open', requestProjectOpen)
    : command('Upload file', 'open', () => openInput.current.click());
  const downloadProject = command('Download project', 'downloadProject', () => run(() => saveProject(filename, true)));
  const save = workspaceFiles ? command('Save project', 'save', () => filename === 'untitled' ? beginDialog('Save project') : run(() => saveProject(filename)))
    : downloadProject;
  const exportImageCommand = dialogCommand('Export image', 'output');
  const visual = (label, mode) => command(label, mode === 'insert' ? 'visualInsert' : 'visualOpen',
    () => showCatalog(mode, label), mode === 'insert' ? layerLimit : '');
  const replaceImage = command('Replace', 'replaceImage', () => replaceInput.current.click(), needsImage);
  const copyFormatting = () => {
    copiedFormat.current = { Appearance: layer.Appearance, Color: layer.Color, Effects: layer.Effects,
      Typography: layer.Typography, FontSize: layer.FontSize };
  };
  const copyFormat = command('Copy Format', 'copyFormat', () => {
    copyFormatting();
    setStatus('Copied layer formatting.');
  }, needsLayer);
  const formatPainter = command('Format Painter', 'formatPainter', () => {
    copyFormatting();
    setEditorTool('Format Painter');
    setStatus('Click the layer that should receive the formatting.');
  }, needsLayer);
  const applyFormat = command('Apply Copied Format', 'applyFormat', () => editSelection(item => parseLayer({
    ...item, ...copiedFormat.current
  })), needsLayer || (copiedFormat.current ? '' : 'Copy an object’s formatting first.'));
  const digitalCamera = command('Digital Camera', 'camera', () => captureInput.current.click());
  const printLayout = dialogCommand('Print and reprints', 'print', 'Print layout');
  const cutLayers = command('Cut objects', 'scissors', () => copy(true), needsLayer);
  const copyLayers = command('Copy objects', 'copy', () => copy(), needsLayer);
  const pasteLayers = command('Paste editable objects', 'paste', () => paste(), layerBlocked ?
    'Select a visible, unlocked layer.' : clipboard.current.length ? '' : 'Copy an object first.');
  const contextHelpCommand = command('What’s This?', 'help', () => {
    setContextHelp(true);
    setStatus('Choose a control for its description. Escape cancels.');
  });
  const canvasTool = name => command(name === 'Move' ? 'Select' : name === 'Region' ? 'Select area' : name,
    canvasToolIcons[name], () => setEditorTool(name),
    name === 'Nodes' && layer?.Kind !== Kind.Stroke ? 'Select a drawing layer first.' : '');
  const selectionTools = [
    { ...canvasTool('Move'), pressed: tool === 'Move' },
    { ...command('Select area', 'region', () => setEditorTool('Region')), pressed: tool === 'Region', directTouch: true },
    { ...command('Select multiple', 'selectMultiple', () => setEditorTool('SelectMultiple')), pressed: tool === 'SelectMultiple', directTouch: true }
  ];
  const commandCatalog = [
    ['File', [
      dialogCommand('New canvas', 'newCanvas'), template('New from Template', 'templates'), openFile, visual('Visual Open', 'open'),
      command('Open from Web', 'openWeb', () => { setPageImages([]); setSourceUrl(''); beginDialog('Open from Web'); }),
      digitalCamera,
      save, dialogCommand('Save As', 'saveAs'),
      command('Save Selection', 'saveSelection', () => openExport('png', true), needsLayer),
      exportImageCommand, ribbon.output[0], ribbon.output[1], ribbon.output[2],
      command('Export open projects', 'exportOpen', () => batchExport(documents)),
      command('Export selected files', 'exportFiles', () => batchInput.current.click()),
      command('Export a folder', 'exportFolder', () => folderInput.current.click()),
      printLayout, dialogCommand('Picture properties', 'pictureProperties'),
      command('Paste project data', 'pasteProject', () => { setTransferInput(''); beginDialog('Paste project data'); }),
      command('Close picture', 'close', () => active.saved === project ? closeDocument() : beginDialog('Close picture'))
    ]],
    ['Edit', [
      command('Undo edit', 'undo', () => travel('before'), history.before.length ? '' : 'There are no earlier edits.'),
      command('Redo edit', 'redo', () => travel('after'), history.after.length ? '' : 'There are no later edits.'),
      copyLayers, cutLayers, pasteLayers,
      command('Paste as a bitmap', 'pasteBitmap', pasteRendered, layerBlocked ?
        'Select a visible, unlocked layer.' : clipboard.current.length ? '' : 'Copy an object first.'),
      command('Paste as New Picture', 'pastePicture', () => {
        const source = clipboard.current;
        run(() => replace(selectionProject({ ...project, Layers: source }, source.map((_, index) => index)), 'pasted-picture'));
      }, clipboard.current.length ? '' : 'Copy an object first.'),
      command('Duplicate', 'clone', duplicate, needsLayer), command('Delete Selection', 'delete', removeLayer, needsLayer),
      command('Rasterize selection as copy', 'rasterize', flatten, needsLayer),
      command('Select all', 'selectAll', () => selectIndices(layers.map((_, index) => index))),
      command('Select in background', 'selectBackground', () => selectIndices(layers.flatMap((item, index) => item.X < project.Width && item.Y < project.Height &&
        item.X + item.Width > 0 && item.Y + item.Height > 0 ? [index] : []))),
      command('Select none', 'deselect', () => select(-1)), dialogCommand('Command history', 'history', 'History')
    ]],
    ['View', [
      command('Fit background', 'fitBackground', () => { setScratch(false); setZoom(null); }),
      command('Fit all content', 'fitContent', () => zoomTo(false)), command('Fit selection', 'fitSelection', () => zoomTo(true), needsLayer),
      command('Fit picture to background', 'fitPicture', () => run(() => commit(parseProject(fitPicture(project)))),
        hasLockedObjects ? 'Unlock the layers before resizing all objects.' : ''),
      command('Fit background to selection', 'fitToSelection', () => fitContent(true), needsLayer),
      command(backgroundHandles ? 'Hide Background Handles' : 'Show Background Handles', 'backgroundHandles', () => {
        setBackgroundHandles(value => !value);
        if (!backgroundHandles) { setScratch(true); setEditorTool('Move'); }
      }),
      command('Pan and Zoom', 'panZoom', () => { setNavigator(value => !value); setScratch(true); setEditorTool('Pan'); }),
      command(scratch ? 'Hide scratch area' : 'Show scratch area', 'scratchArea', () => setScratch(value => !value)),
      command(rulers ? 'Hide rulers' : 'Show rulers', 'ruler', () => setRulers(value => !value)),
      command(layersVisible ? 'Hide Layers' : 'Show Layers', 'layers', () => openPanel('Layers', !layersVisible)),
      command(propertiesVisible ? 'Hide properties' : 'Show properties', 'properties', () => openPanel('Properties', !propertiesVisible)),
      command(snap ? 'Disable Snap to Grid' : 'Enable Snap to Grid', 'snapGrid', () => setSnap(value => !value)),
      command(play ? 'Pause animation' : 'Play animation', play ? 'pause' : 'play', () => setPlay(value => !value)),
      dialogCommand('Background and guides', 'guides'), dialogCommand('Ribbon settings', 'ribbonSettings'),
      dialogCommand('Preferences', 'settings')
    ]],
    ['Insert', [textCommand, command('From File', 'addPhoto', () => photoInput.current.click(), layerLimit), visual('Visual Insert', 'insert'),
      ...artworkCommands, ...shapes, ribbon.web[5]]],
    ['Format', [...ribbon.text.slice(1), ...ribbon.fill, ...ribbon.edge, ribbon.web[3], backgroundCommand, formatPainter, copyFormat, applyFormat]],
    ['Effects', [...ribbon.effects, ...ribbon.web, inspect('Effects stack', 'effectStack', 'effects')]],
    ['Arrange', [
      command('Group selection', 'group', () => groupSelection(), selection.length < 2 ? 'Select at least two objects.' : ''),
      command('Ungroup selection', 'ungroup', () => groupSelection(true), needsLayer), inspect('Transform Object', 'resize', 'transform'),
      command('Bring to front', 'bringFront', () => reorder(2), needsLayer), command('Send to back', 'sendBack', () => reorder(-2), needsLayer),
      command('Raise object', 'raise', () => reorder(1), needsLayer), command('Lower object', 'lower', () => reorder(-1), needsLayer),
      rotateCommand('Rotate 90° right', 90), rotateCommand('Rotate 90° left', -90),
      mirrorCommand('Flip horizontal', 'FlipX'), mirrorCommand('Flip vertical', 'FlipY'),
      ...['Left','Center','Right','Top','Middle','Bottom'].map(operation => command('Align ' + operation.toLowerCase(), 'object' + operation,
        () => commit({ ...project, Layers: arrangeLayers(project, selection, operation, relative) }), needsLayer))
    ]],
    ['Window', [dialogCommand('Tile pictures', 'tileWindows'), dialogCommand('Cascade pictures', 'cascadeWindows'), dialogCommand('Find open pictures', 'search'),
      ...documents.map(item => command(item.name, 'window', () => activate(item.id)))]],
    ['Help', [command('Contents and Index', 'helpContents', () => { setHelpText(''); beginDialog('Contents and Index'); }), contextHelpCommand,
      dialogCommand('Tutorial', 'tutorial'),
      dialogCommand('Keyboard Shortcuts', 'shortcuts', 'Shortcuts'), dialogCommand('Format support', 'formats'), dialogCommand('About Canvas Workshop', 'info')]]
  ];
  const setTypography = changes => editSelection(item => item.Kind === Kind.Text
    ? { ...item, Typography: { ...item.Typography, ...changes } } : item);

  const penControls = <div className="pen">
        <ColourField label="Brush colour" value={pen.color} compact onChange={color => setPen(value => ({ ...value, color }))} />
        <input aria-label="Brush width" type="number" min="1" max="200" value={pen.width}
          onChange={e => setPen({ ...pen, width: clamp(Number(e.target.value), 1, 200) })} />
        <select aria-label="Drawing brush" value={pen.style} onChange={e => setPen({ ...pen, style: e.target.value })}>
          {['plain','chalk','marker','stamp','ribbon','theme'].map(style => <option key={style}>{style}</option>)}</select>
        <input aria-label="Brush opacity" type="range" min="0.05" max="1" step=".05" value={pen.opacity}
          onChange={e => setPen({ ...pen, opacity: +e.target.value })} />
      </div>;
  const fontControls = <div className="formatting-toolbar" role="group" aria-label="Text formatting">
        <select aria-label="Toolbar font family" title="Font family" disabled={busy || !!needsText}
          value={needsText ? '' : layer.Typography.Font} onChange={event => setTypography({ Font: event.target.value })}>
          {needsText && <option value="">Font family</option>}
          {[...new Set([...(needsText ? [] : [layer.Typography.Font]), 'Segoe UI', 'Arial', 'Georgia', 'Tahoma', 'Times New Roman', 'Courier New'])]
            .map(font => <option key={font}>{font}</option>)}
        </select>
        <select aria-label="Toolbar font size" title="Font size" disabled={busy || !!needsText}
          value={needsText ? '' : layer.FontSize} onChange={event => {
            const FontSize = Number(event.target.value);
            editSelection(item => item.Kind === Kind.Text ? { ...item, FontSize } : item);
          }}>
          {needsText && <option value="">Size</option>}
          {[...new Set([...(needsText ? [] : [layer.FontSize]), 8, 10, 12, 16, 20, 24, 32, 36, 48, 60, 72, 96])]
            .sort((a, b) => a - b).map(size => <option key={size}>{size}</option>)}
        </select>
        {['Bold', 'Italic'].map(name => <ToolbarButton key={name} disabled={busy}
          command={command(name, name.toLowerCase(), () => setTypography({ [name]: !layer.Typography[name] }), needsText)}
          pressed={!needsText && layer.Typography[name]} />)}
        {['Left', 'Center', 'Right'].map((side, Alignment) => <ToolbarButton key={side} disabled={busy}
          command={command('Align text ' + side.toLowerCase(), 'align' + side, () => setTypography({ Alignment }), needsText)}
          pressed={!needsText && layer.Typography.Alignment === Alignment} />)}
      </div>;
  const commands = Object.fromEntries(commandCatalog);
  const group = (label, actions, controls) => ({ label, actions, controls });
  const tab = (id, label, groups) => ({ id, label, groups });
  const withCaption = (item, caption) => ({ ...item, caption });
  const iconOnly = item => withCaption(item, '');
  const quick = [
    { ...commands.Edit[0], label: 'Undo' }, { ...commands.Edit[1], label: 'Redo' }
  ];
  const fileGroups = [
    group(canBrowse ? 'New and open' : 'New and upload', [
      withCaption(commands.File[0], 'New'), commands.File[1], withCaption(openFile, canBrowse ? 'Open' : 'Upload'),
      ...(canBrowse ? commands.File.slice(3, 6) : [digitalCamera]), template(canBrowse ? 'Open Examples' : 'Examples', 'examples')
    ]),
    group(workspaceFiles ? 'Save and export' : 'Download and export', [
      ...(workspaceFiles ? [withCaption(save, 'Save'), commands.File[7]] : []),
      withCaption(downloadProject, 'Download'), ...commands.File.slice(8, 16)
    ]),
    group('Print and manage', [...commands.File.slice(16), command('Print Preview', 'pagePreview', () => previewOutput('print', print))]),
    ...(recent.length ? [group('Recent files', recent.map(file => command(file.name, 'open', () => importFile(file, false))))] : [])
  ];
  const tabs = [
    tab('home', 'Home', [
      group('Clipboard', [withCaption(pasteLayers, 'Paste'), withCaption(copyLayers, 'Copy'), iconOnly(cutLayers),
        withCaption(commands.Edit[5], 'Paste as bitmap'), withCaption(commands.Edit[6], 'Paste as picture'),
        command('Paste artwork', 'pasteArtwork', () => { setTransferInput(''); beginDialog('Paste artwork'); }, layerLimit)]),
      group('History', [...commands.Edit.slice(0, 2).map(iconOnly), withCaption(commands.Edit.at(-1), 'History')]),
      group('Selection', [...selectionTools, ...commands.Edit.slice(10, 13)]),
      group('Objects', [{ ...withCaption(commands.Arrange[0], 'Group'), directTouch: true },
        commands.Edit[7], iconOnly(commands.Edit[8]), withCaption(commands.Edit[9], 'Rasterize copy')]),
      group('Formatting', [formatPainter, copyFormat, withCaption(applyFormat, 'Apply Format')])
    ]),
    tab('insert', 'Insert', [
      group('Artwork', [withCaption(textCommand, 'Text'), withCaption(commands.Insert[1], 'Photo'), ...commands.Insert.slice(2, 5)]),
      group('Shapes', [command('Shapes', 'shape', () => showCatalog('shapes', 'Shapes', 'shape'), layerLimit)]),
      group('Links', [iconOnly(ribbon.web[5])])
    ]),
    tab('draw', 'Draw', [
      group('Canvas tools', drawingTools.map(name => {
        const item = canvasTool(name);
        return { ...withCaption(item, ['Move', 'Brush', 'Freeform', 'Region'].includes(name) ? item.label : ''), pressed: tool === name };
      })),
      group('Paths and shapes', [iconOnly({ ...canvasTool('Nodes'), label: 'Edit path nodes', pressed: tool === 'Nodes' }),
        command('More Shapes', 'drawShapes', () => showCatalog('draw-shapes', 'More Shapes'), layerLimit)]),
      group('Brush presets', ribbon.draw),
      group('Brush settings', [], penControls)
    ]),
    tab('text', 'Text', [
      group('Insert and style', [withCaption(textCommand, 'Text'), ...ribbon.text.slice(1)]), group('Text controls', [], fontControls)
    ]),
    tab('design', 'Design', [
      group('Templates', ribbon.templates.slice(0, 4)), group('Background', [withCaption(backgroundCommand, 'Background')])
    ]),
    tab('format', 'Format', [
      group('Fill', ribbon.fill), group('Edges', ribbon.edge),
      group('Styles', [ribbon.web[3]])
    ]),
    tab('picture', 'Picture', [
      group('Crop and size', [...ribbon.crop.slice(0, 3),
        withCaption(ribbon.crop[3], 'Canvas Size'), ...ribbon.crop.slice(4), replaceImage]),
      group('Corrections', [withCaption(ribbon.retouch[0], 'Brightness / Contrast'), withCaption(ribbon.retouch[1], 'Tint'), ribbon.retouch[2]]),
      group('Repair', ribbon.retouch.slice(3))
    ]),
    tab('effects', 'Effects', [
      group('Appearance', ribbon.effects.slice(0, 4)), group('Presets and depth', ribbon.effects.slice(4)),
      group('Light and surface', [...ribbon.web.slice(0, 3), commands.Effects.at(-1)])
    ]),
    tab('arrange', 'Arrange', [
      group('Selection', selectionTools),
      group('Rapid layout',[
        { ...withCaption(command('Create Rapid Group','rapidGroup',()=>beginDialog('Create Rapid Group'),
          selection.length<2||rapid.selectedGroup?'Select two or more objects or groups.':''),'Rapid Group'), directTouch: true },
        withCaption(command(rapid.active?'Exit Rapid Group':'Edit Rapid Group',rapid.active?'rapidExit':'rapidEdit',()=>rapid.active?rapid.exit():rapid.start(),
          rapid.selectedGroup?'':'Select a Rapid Group.'),rapid.active?'Exit group':'Edit group'),
        command('Rapid Text','rapidText',()=>beginDialog('Rapid Text'))
      ]),
      group('Group and transform', commands.Arrange.slice(0, 3).map((item, index) => ({
        ...withCaption(item, ['Group', 'Ungroup', 'Transform'][index]), directTouch: index < 2
      }))),
      group('Order', commands.Arrange.slice(3, 7)),
      group('Rotate and flip', commands.Arrange.slice(7, 11)),
      group('Align', commands.Arrange.slice(11).map(item => withCaption(item, item.label.slice('Align '.length))),
        <Choice label="Align relative to" value={relative} change={setRelative} options={['canvas','selection']} />)
    ]),
    tab('publish', 'Publish', [
      group('Web and animation', ribbon.web.slice(5)), group('Output', [...ribbon.output, exportImageCommand])
    ]),
    tab('view', 'View', [
      group('Zoom', [...commands.View.slice(0, 5), commands.View[6], command('Actual size', 'actualSize', () => setZoom(1))]),
      group('Workspace', [commands.View[5], ...commands.View.slice(7, 12), commands.View[13]]),
      group('Animation', [commands.View[12]]),
      group('Windows', commands.Window),
      group('Settings', commands.View.slice(14))
    ]),
    tab('help', 'Help', [group('Canvas Workshop', commands.Help)])
  ];

  const actionBox = tool === 'Move' && transformFrame && !rapid.active && !play && !busy &&
    !dialog && !requestDetails && !contextHelp && !drag.current ? bounds([transformFrame]) : null;
  const hoverGap = 10 / uiScale;
  const overSelection = actionBox && cursor &&
    cursor.X >= actionBox.X - hoverGap && cursor.X <= actionBox.Right + hoverGap &&
    cursor.Y >= actionBox.Y - hoverGap && cursor.Y <= actionBox.Bottom + hoverGap;
  const selectionActions = [
    ...(rapid.wholeGroup ? [withCaption(command('Ungroup', 'ungroup', () => groupSelection(true)), 'Ungroup')] :
      selection.length > 1 && !selection.some(index => layers[index].Rapid) ?
        [withCaption(command('Group', 'group', () => groupSelection()), 'Group')] : []),
    ...(!layerBlocked && layers.length + selection.length <= maxLayers ?
      [command('Duplicate selected objects', 'clone', duplicate)] : []),
    command('Delete selected objects', 'delete', removeLayer),
  ];

  return <main ref={root} className={'workshop ' + mode + (defaults.HighContrast ? ' high-contrast' : '')}
    onKeyDown={event => {
      if (event.key === 'Escape') setContextHelp(false);
      keyboard(event);
    }}
    onClickCapture={event => {
      if (!contextHelp) return;
      const target = event.target.closest('button, input, select, summary');
      if (!target) return;
      event.stopPropagation(); event.preventDefault(); setContextHelp(false);
      const label = target.getAttribute('aria-label') || target.closest('label')?.firstChild?.textContent ||
        target.textContent.trim() || 'This control';
      const detail = target.getAttribute('title');
      setHelpText(detail && detail !== label ? label + '. ' + detail : label.trim() + '. See Contents and Index for related workflows.');
      beginDialog('What’s This?');
    }} aria-label="Canvas Workshop">
    <header className="topbar">
      <div className="brand"><span className="brand-icon" aria-hidden="true"><i /><i /><i /></span>
        <div><h1>Canvas Workshop</h1><span className="document-name">{filename}</span></div>
      </div>
      <div className="file-actions">
        {quickAccessVisible && <div role="toolbar" aria-label="Quick access" className="quick-access">
          {quick.map(item => <ToolbarButton key={item.label} command={item} disabled={busy} />)}
        </div>}
        {canFullscreen && <ToolbarButton command={command(mode === 'fullscreen' ? 'Exit full screen' : 'Full screen',
          mode === 'fullscreen' ? 'exitFullscreen' : 'fullscreen', () => run(async () => {
            const result = await app.requestDisplayMode({ mode: mode === 'fullscreen' ? 'inline' : 'fullscreen' });
            setMode(result.mode);
          }))} disabled={busy} />}
        {connected && app.getHostCapabilities()?.experimental?.['pannrum/close-plugin'] &&
          <ToolbarButton command={command('Close Canvas Workshop', 'close', () => run(async () => {
            const result = await app.callServerTool({ name: 'pannrum_close_plugin', arguments: {} });
            if (result.isError) throw Error(result.content.find(item => item.type === 'text')?.text ?? 'The plugin could not close.');
          }))} disabled={busy} />}
      </div>
      <input ref={openInput} type="file" aria-label="Open artwork" accept={'.canvaswork,' + photoTypes} hidden onChange={e => pickFile(e, false)} />
      <input ref={photoInput} type="file" aria-label="Add photo from file" accept={photoTypes} hidden onChange={e => pickFile(e, true)} />
      <input ref={fillInput} type="file" aria-label="Open picture fill" accept={photoTypes} hidden onChange={importPictureFill} />
      <input ref={captureInput} type="file" aria-label="Capture or select an image" accept="image/*" capture="environment" hidden onChange={e => pickFile(e, false)} />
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
    <Ribbon tabs={tabs} file={fileGroups} displayMode={mode} collapsed={ribbonCollapsed} setCollapsed={setRibbonCollapsed} disabled={busy} />
    {navigator && <div className="navigator" role="group" aria-label="Pan and zoom navigator">
        <button type="button" className="navigator-preview" aria-label="Center on artwork" onClick={event => {
          const pane = stage.current, artwork = canvas.current.getBoundingClientRect(), view = pane.getBoundingClientRect();
          const thumbnail = event.currentTarget.getBoundingClientRect();
          const x = event.detail ? (event.clientX - thumbnail.left) / thumbnail.width : .5;
          const y = event.detail ? (event.clientY - thumbnail.top) / thumbnail.height : .5;
          pane.scrollTo(pane.scrollLeft + artwork.left - view.left + (origin.X + x * project.Width) * scale - view.width / 2,
            pane.scrollTop + artwork.top - view.top + (origin.Y + y * project.Height) * scale - view.height / 2);
        }}><PictureThumbnail project={project} /></button>
        <ToolbarButton command={command('Zoom out', 'zoomOut', () => setZoom(clamp(scale / 1.25, .01, 2)))} />
        <output>{Math.round(scale * 100)}%</output>
        <ToolbarButton command={command('Zoom in', 'zoomIn', () => setZoom(clamp(scale * 1.25, .01, 2)))} />
        <FlatButton icon="fit" onClick={() => setZoom(null)}>Fit artwork</FlatButton>
        <FlatButton icon="region" onClick={() => zoomTo(true)} disabled={!selection.length}>Fit selection</FlatButton>
        <ToolbarButton command={command('Close navigator', 'close', () => setNavigator(false))} />
      </div>}
    {documents.length > 1 && <nav className="document-tabs" aria-label="Open pictures">
      {documents.map(item => <button key={item.id} aria-current={item.id === active.id ? 'page' : undefined}
        title={item.saved !== item.history.current.project ? 'Unsaved changes' : item.name}
        disabled={busy} onClick={() => activate(item.id)}><PictureThumbnail project={item.history.current.project} />
          {item.name}{item.saved !== item.history.current.project ? ' •' : ''}</button>)}
    </nav>}
    <div className="editor" data-hide-layers={!layersVisible} data-hide-properties={!propertiesVisible}>
      {!narrow && !layersVisible && <div className="panel-rail layers-rail">{panelToggle('Layers')}</div>}
      <aside id={panelsId + 'Layers'} className="layers-panel" aria-label="Layers" hidden={!layersVisible}>
        <div className="panel-head"><h2>Layers</h2>
          <div className="panel-head-actions">
            <ToolbarButton command={command('New Layer', 'add', () => nameLayer(),
              project.NamedLayers.length >= maxNamedLayers ? 'This picture has reached its layer limit.' : '')} disabled={busy} />
            {!narrow && panelToggle('Layers')}
          </div>
        </div>
        <div className="add-tools" role="group" aria-label="Add artwork">
          <ToolbarButton command={command('Add photo', 'addPhoto', () => photoInput.current.click(), layerLimit)} disabled={busy} />
          <ToolbarButton command={{ ...textCommand, label: 'Add text', icon: 'addText' }} disabled={busy} />
          <EditorMenu name="Add shape" icon={<RibbonIcon name="shape" />} disabled={busy || !!layerLimit}>
            {shapes.map(item => <CommandButton key={item.label} command={item} />)}
          </EditorMenu>
          <EditorMenu name="Stock artwork" icon={<RibbonIcon name="gallery" />} disabled={busy || !!layerLimit}>
            {Object.keys(stock).map(name => <CommandButton key={name} command={{
              ...command(name, 'gallery', () => addStock(name)), preview: 'data:image/svg+xml;base64,' + svgBytes(stock[name])
            }} />)}
          </EditorMenu>
        </div>
        <label className="field move-to-layer">Move selection to layer
          <select value="" disabled={busy || !layer} onChange={event => {
            if (event.target.value === '@new') nameLayer(null, true);
            else moveObjectsToLayer(event.target.value);
          }}>
            <option value="" disabled>{layer ? 'Choose destination' : 'Select objects first'}</option>
            {project.NamedLayers.slice().reverse().filter(item => usableLayer(item) && selection.some(index => layers[index].LayerId !== item.Id))
              .map(item => <option key={item.Id} value={item.Id}>{item.Name}</option>)}
            {project.NamedLayers.length < maxNamedLayers && <option value="@new">New layer…</option>}
          </select>
        </label>
        <div className="layer-stack">
          {project.NamedLayers.map((item, index) => ({ item, index })).reverse().map(({ item: container, index: layerIndex }) => {
            const objects = layers.map((item, index) => ({ item, index })).filter(({ item }) => item.LayerId === container.Id).reverse();
            const expanded = expandedLayers.get(active.id)?.has(container.Id) ?? false;
            const listId = layerListId + '-' + layerIndex;
            const toggleLabel = (expanded ? 'Collapse ' : 'Expand ') + container.Name;
            return <section key={container.Id} className="named-layer" aria-label={'Layer ' + container.Name}>
              <div className="named-layer-header" onDragOver={event => {
                if (objectDrag.current && usableLayer(container)) { event.preventDefault(); event.dataTransfer.dropEffect = 'move'; }
              }} onDrop={event => {
                if (!objectDrag.current || !usableLayer(container)) return;
                event.preventDefault();
                const { indices, primary } = objectDrag.current;
                objectDrag.current = null;
                moveObjectsToLayer(container.Id, indices, primary);
              }}>
                <FlatButton icon={expanded ? 'chevronDown' : 'chevronRight'} className="tool-button layer-toggle"
                  aria-expanded={expanded} aria-controls={listId} aria-label={toggleLabel + ' (' + objects.length + ' objects)'}
                  title={toggleLabel} onClick={() => setLayerExpanded(container.Id, !expanded)} />
                <FlatButton className="named-layer-name" title={container.Name} aria-pressed={activeLayer.Id === container.Id}
                  disabled={busy} onClick={() => { selectIndices([], -1, container.Id); setTool('Move'); }}><span>{container.Name}</span></FlatButton>
                <ToolbarButton command={command((container.Visible ? 'Hide ' : 'Show ') + container.Name,
                  container.Visible ? 'eye' : 'eyeOff', () => updateNamedLayer(container.Id, { Visible: !container.Visible }))} disabled={busy} />
                <ToolbarButton command={command((container.Locked ? 'Unlock ' : 'Lock ') + container.Name,
                  container.Locked ? 'lock' : 'unlock', () => updateNamedLayer(container.Id, { Locked: !container.Locked }))} disabled={busy} />
                <EditorMenu name={'Actions for ' + container.Name} icon={<RibbonIcon name="more" />} disabled={busy}>
                  {[
                    command('Rename Layer', 'edit', () => nameLayer(container.Id)),
                    command('Raise Layer', 'raise', () => moveNamedLayer(container.Id, 1),
                      layerIndex === project.NamedLayers.length - 1 ? 'This layer is already at the front.' : ''),
                    command('Lower Layer', 'lower', () => moveNamedLayer(container.Id, -1),
                      !layerIndex ? 'This layer is already at the back.' : ''),
                    command('Delete Empty Layer', 'delete', () => deleteNamedLayer(container.Id),
                      objects.length || project.NamedLayers.length === 1 ? 'Move its objects to another layer first.' : '')
                  ].map(item => <CommandButton key={item.label} command={item} />)}
                </EditorMenu>
              </div>
              <ol id={listId} className="layer-list" aria-label="Object stacking order" hidden={!expanded}>
              {expanded && objects.map(({ item, index }) => <li key={index}
            onDragOver={event => { if (objectDrag.current) { event.preventDefault(); event.dataTransfer.dropEffect = 'move'; } }}
            onDrop={event => dropObject(event, index)}>
            <button aria-pressed={selection.includes(index)} className={!item.Visible ? 'layer-hidden' : ''}
              disabled={busy || !usableLayer(container)} draggable={!busy && usableLayer(container)}
              title={item.Rapid?'Rapid Group. Double-click to edit connections.':item.Group ? 'Grouped object. Alt-click to edit this object on its own.' : 'Select object. Drag to change stacking order or layer.'}
              onDoubleClick={()=>{if(item.Rapid&&rapid.selectedGroup)rapid.start()}}
              onClick={event => select(index, event.shiftKey || event.ctrlKey || event.metaKey, event.altKey)}
              onDragStart={event => {
                objectDrag.current = { primary: index, indices: !event.altKey && selection.includes(index) ?
                  selection : objectIndices(index, event.altKey) };
                event.dataTransfer.effectAllowed = 'move';
                event.dataTransfer.setData('application/x-canvas-workshop-object', String(index));
              }} onDragEnd={() => { objectDrag.current = null; }}>
              <span className="layer-mark" aria-hidden="true"><LayerThumbnail layer={item} /></span>
              <span className="layer-label"><strong>{item.Name || 'Object'}</strong><small>{kindNames[item.Kind]}{item.Visible ? '' : ' · Hidden'}</small></span>
              {item.Group && <span className="object-group-icon" aria-hidden="true"><RibbonIcon name="clone" /></span>}
            </button>
          </li>)}
              </ol>
            </section>;
          })}
        </div>
        {!layers.length && <p className="panel-empty">Add a photo, text, or a shape.</p>}
        <div className="layer-actions" role="group" aria-label="Object actions">
          <ToolbarButton command={command('Raise', 'arrange', () => reorder(1))} disabled={!layer || selected === layers.length - 1 || busy} />
          <ToolbarButton command={command('Lower', 'arrange', () => reorder(-1))} disabled={selected <= 0 || busy} />
          <ToolbarButton command={command('Duplicate', 'clone', duplicate)} disabled={!layer || layers.length >= maxLayers || busy} />
          <ToolbarButton command={command('Delete', 'erase', removeLayer)} disabled={!layer || busy} />
        </div>
      </aside>
      <div className="artwork-pane">
      <section className={'stage tool-' + tool.toLowerCase().replaceAll(' ', '-') +
        (drawingShape ? ' drawing-shape' : '') + (scratch ? ' show-scratch' : '')} ref={stage} aria-label="Artwork viewport"
        {...touch.events}
        onPointerDown={event => {
          if (!event.target.classList.contains('canvas-position') && event.target !== event.currentTarget) return;
          if (rapid.active) rapid.background.press(event);
          else if (event.target !== event.currentTarget && (tool === 'Move' || tool === 'Region')) down(event);
        }}
        onPointerMove={rapid.background.move}
        onPointerUp={rapid.background.release}
        onPointerCancel={rapid.background.cancel}
        onLostPointerCapture={event => {
          touch.events.onLostPointerCapture(event);
          rapid.background.cancel(event);
        }}
        onDragOver={e => e.preventDefault()} onDrop={e => {
          e.preventDefault();
          const file = e.dataTransfer.files[0];
          if (file) importFile(file, !file.name.toLowerCase().endsWith('.canvaswork'));
        }}>
        <div className="canvas-position" style={touchPadding ? {
          paddingInline: Math.max(20, viewport.width), paddingBlock: Math.max(20, viewport.height),
        } : undefined}><div className="canvas-area">
          {rulers && <><Ruler pixels={layoutWidth} css={cssWidth} origin={origin.X} units={project.Units} dpi={project.Resolution} />
            <Ruler pixels={layoutHeight} css={cssHeight} origin={origin.Y} units={project.Units} dpi={project.Resolution} vertical /></>}
          <canvas ref={canvas} aria-label="Artwork canvas" tabIndex="0" width={Math.max(1, Math.round(cssWidth * pixelRatio))}
            height={Math.max(1, Math.round(cssHeight * pixelRatio))} data-cursor={tool === 'Move' ? cursorMode : undefined}
            style={{ width: cssWidth, height: cssHeight, cursor: tool === 'Move' && cursorMode !== 'rotate' ? cursorMode : undefined }}
            onFocus={event => setKeyboardCanvas(event.currentTarget.matches(':focus-visible'))}
            onBlur={() => setKeyboardCanvas(false)}
            onDoubleClick={event=>{if(tool==='Move'&&rapid.selectedGroup&&selection.includes(objectAt(point(event))))rapid.start()}}
            onPointerDown={down} onPointerMove={movePointer}
            onPointerLeave={() => { setCursor(null); if (!drag.current) setCursorMode(null); }}
            onPointerUp={e => end(e)} onPointerCancel={e => end(e, true)} onLostPointerCapture={e => end(e, true)} />
          {rapid.overlay}
        </div></div>
      </section>
      {actionBox && <SelectionToolbar stage={stage} canvas={canvas} box={actionBox} origin={origin}
        layoutWidth={layoutWidth} layoutHeight={layoutHeight} cssWidth={cssWidth} cssHeight={cssHeight}
        viewport={viewport} large={largeHandles} actions={selectionActions}
        revealed={Boolean(overSelection || keyboardCanvas || selectionPointer !== 'mouse')} />}
      </div>
      {!narrow && !propertiesVisible && <div className="panel-rail properties-rail">{panelToggle('Properties')}</div>}
      <aside id={panelsId + 'Properties'} className="properties-panel" aria-label="Object properties" hidden={!propertiesVisible}>
        <div className="panel-head"><h2>Object properties</h2>{!narrow && panelToggle('Properties')}</div>
        {rapid.wholeGroup && <label className="rapid-toggle">
          <input type="checkbox" checked={!!rapid.selectedGroup} disabled={busy || rapid.dragging}
            onChange={event=>{
              const checked = event.target.checked;
              if (checked && !selection.some(index => layers[index]?.PausedRapid)) beginDialog('Enable Rapid Group');
              else rapid.toggle(checked);
            }} />Rapid Group
        </label>}
        {rapid.contentScale !== undefined && <div className="rapid-scale" title="Content size relative to the group’s design size">
          <span>Content scale</span><output aria-label="Content scale">{Math.round(rapid.contentScale * 1000) / 10}%</output>
        </div>}
        {rapid.controls??<>
        {rapid.selectedGroup&&<button className="rapid-edit" onClick={()=>rapid.start()}>Edit Rapid Group connections</button>}
        <Inspector key={active.id + '/' + selected + '/' + inspectorRevision} layer={layer} apply={changeLayer} cutout={changeCutout} tracing={tool === 'Trace'}
          advanced={layer && <>
            <div className="button-wrap"><ToolbarButton command={command('Palette', 'palette', () => { setSolidPalette(false); beginDialog('Palette'); })} />
              {layer.Kind !== Kind.Image && <EditorMenu name="Fill with stock" icon={<RibbonIcon name="fill" />}>
                {Object.keys(stock).map(name => <CommandButton key={name} command={{
                  ...command(name, 'gallery', () => changeLayer({ ...layer,
                    Appearance: { ...layer.Appearance, Pattern: 'image', PatternImage: svgBytes(stock[name]), PatternPng: null } })),
                  preview: 'data:image/svg+xml;base64,' + svgBytes(stock[name])
                }} />)}
              </EditorMenu>}</div>
            <EffectControls layer={layer} preview={setEffectPreview} request={panelRequest}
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
          </>} /></>}
      </aside>
      {narrow && <div className="panel-tabs" role="group" aria-label="Editor panels">
        {panelToggle('Layers')}{panelToggle('Properties')}
      </div>}
    </div>
    <footer className="statusbar" aria-label="Drawing status">
      <div className="drawing-metrics">
        <FlatButton icon="canvasSize" className="canvas-size-control" aria-label="Canvas size and crop"
          title={`Canvas size and crop (${project.Width} × ${project.Height} px)`}
          onClick={() => beginDialog('Canvas size and crop')} disabled={busy}>
          <span className="canvas-size-label" title={'Canvas Workshop card ' + cardRevision}>{project.Width} × {project.Height} px</span>
        </FlatButton>
        <span title={project.NamedLayers.length + ' layers'}>{layers.length} {layers.length === 1 ? 'object' : 'objects'}</span>
        {selection.length > 0 && <span>{selection.length} selected</span>}
        {layer && selection.length === 1 && <span className="cursor-readout" title={layer.Name + ' size'}>
          Object {formatLength(layer.Width)} × {formatLength(layer.Height)} px
        </span>}
        {cursor && <span className="cursor-readout" title="Cursor coordinates">{formatLength(cursor.X)}, {formatLength(cursor.Y)} px</span>}
      </div>
      <span className="status-message" role={error && !dialog ? 'alert' : 'status'} title={error || status}>{dialog ? status : (error || status)}</span>
      <div className="zoom" role="group" aria-label="Document zoom">
        <ToolbarButton command={command('Fit drawing', 'fit', () => setZoom(null))} pressed={zoom === null} />
        <FlatButton className="zoom-step" aria-label="Zoom out" title="Zoom out" onClick={() => stepZoom(-10)}>−</FlatButton>
        <input className="zoom-slider" aria-label="Zoom percent" aria-valuetext={`${zoomPercent}%`} type="range" min="1" max="200" value={zoomPercent}
          onChange={e => setZoom(Number(e.target.value) / 100)} />
        <FlatButton className="zoom-step" aria-label="Zoom in" title="Zoom in" onClick={() => stepZoom(10)}>+</FlatButton>
        <label className="zoom-value"><input type="number" inputMode="numeric" aria-label="Exact zoom percent" min="1" max="200" value={zoomPercent}
          onChange={e => { if (e.target.value) setZoom(clamp(+e.target.value, 1, 200) / 100); }} /><span aria-hidden="true">%</span></label>
      </div>
    </footer>
    {['Create Rapid Group', 'Enable Rapid Group'].includes(dialog) && <RapidCreationDialog close={closeDialog} create={settings => {
      const created = dialog === 'Enable Rapid Group' ? rapid.toggle(true, settings) : rapid.start(true, settings);
      if (created) closeDialog();
    }} />}
    {dialog === 'Rapid Text' && <RapidTextDialog project={project} layerId={activeLayer.Id}
      indices={rapid.selectedGroup ? selection : []} close={closeDialog}
      apply={(next,ids,inserted)=>{
        if(inserted)rapid.exit();
        commit(next,inserted?ids.at(-1):selected,ids,activeLayer.Id,true);
        setTool('Move');setPlay(false);closeDialog();openPanel('Properties',true);
        setStatus(inserted?'Inserted Rapid Group.':'Updated Rapid connections.');
      }} />}
    {['New canvas','Canvas size and crop','Save project','Save As','Save and close','Export image'].includes(dialog) &&
      <FileDialog key={dialog} mode={dialog} project={dialog === 'New canvas' ? { ...blank(), ...defaults } : project}
        filename={filename} close={closeDialog} apply={applyDialog} busy={busy} hasSelection={!!selection.length}
        defaultQuality={defaults.Quality} preset={exportPreset} />}
    {dialog === 'Catalog' && catalog?.type === 'examples' && <ExampleCatalog title={catalog.title} categories={catalog.categories}
      close={closeDialog} open={item => { openExample(item); closeDialog(); }} />}
    {dialog === 'Catalog' && catalog?.type === 'artwork' && <StockCatalog title={catalog.title} close={closeDialog}
      choose={name => { addStock(name); closeDialog(); }} />}
    {dialog === 'Catalog' && catalog?.type === 'preset' && <PresetCatalog title={catalog.title} icon={catalog.kind}
      items={presets[catalog.title]} close={closeDialog} choose={selectPreset} />}
    {dialog === 'Catalog' && ['open','insert'].includes(catalog?.type) && <VisualBrowser title={catalog.title}
      accept={(catalog.type === 'open' ? '.canvaswork,' : '') + photoTypes} close={closeDialog}
      choose={file => { closeDialog(); importFile(file, catalog.type === 'insert'); }} />}
    {dialog === 'Catalog' && catalog?.type === 'shapes' && <Dialog title={catalog.title} close={closeDialog}>
      <div className="catalog-grid shape-catalog">
        {shapes.map(item => <CommandButton key={item.label} command={item} onRun={closeDialog} />)}
      </div>
    </Dialog>}
    {dialog === 'Catalog' && catalog?.type === 'draw-shapes' && <Dialog title={catalog.title} close={closeDialog}>
      <div className="catalog-grid shape-catalog">{Object.keys(dragShapes).filter(name => !drawingTools.includes(name)).map(name =>
        <button type="button" key={name} onClick={() => { setEditorTool(name); closeDialog(); }}>
          <RibbonIcon name={name.toLowerCase()} />{name}
        </button>)}</div>
    </Dialog>}
    {dialog === 'Open from Web' && <Dialog title={dialog} close={closeDialog}>
      <label className="field">Saved web page<input type="file" accept=".html,.htm,text/html" onChange={discoverPageImages} disabled={busy} /></label>
      <div className="catalog-grid">{pageImages.map(({ source, name }, index) =>
        <button key={index} type="button" disabled={busy} onClick={() => importWebImage(source, name)}>
          <RibbonIcon name="retouch" />{name}
        </button>)}</div>
      <Property label="Image data URL" value={sourceUrl} onChange={setSourceUrl} />
      <FlatButton icon="open" className="accent" disabled={!sourceUrl.trim() || busy} onClick={() => importWebImage()}>Open web image</FlatButton>
    </Dialog>}
    {dialog === 'Save for Use In' && <Dialog title={dialog} close={closeDialog}>
      <CommandButton command={command('Web page with links', 'exportWeb', () => openExport('html'))} />
      <CommandButton command={command('Image for a document or slide', 'retouch', () => openExport('png'))} />
      <CommandButton command={animation} />
      <CommandButton command={dialogCommand('Printable layout', 'print', 'Print layout')} />
    </Dialog>}
    {dialog === 'Batch Save' && <Dialog title={dialog} close={closeDialog}>
      <CommandButton command={command('All open pictures', 'exportOpen', () => batchExport(documents), busy ? 'Export in progress.' : '')} />
      <CommandButton command={command('Choose image files', 'exportFiles', () => { closeDialog(); batchInput.current.click(); })} />
      <CommandButton command={command('Choose a folder', 'exportFolder', () => { closeDialog(); folderInput.current.click(); })} />
    </Dialog>}
    {dialog === 'Effect Presets' && <Dialog title={dialog} close={closeDialog}>
      <p>Load a Canvas Workshop effects JSON file to apply a saved effect stack to the selected object. Windows DLL plug-ins require a native Windows editor.</p>
      <label className="field">Import effect preset<input type="file" accept=".json" disabled={!layer || busy} onChange={importEffectPreset} /></label>
      <FlatButton icon="save" disabled={!layer || busy} onClick={() => run(() => deliver(new Blob([JSON.stringify({
        format: 'canvas-workshop-effects', effects: layer.Effects
      })], { type: 'application/json' }), 'workshop-effects.json'))}>Save effect preset</FlatButton>
    </Dialog>}
    {['Tile pictures','Cascade pictures'].includes(dialog) && <OpenPictures title={dialog} documents={documents}
      close={closeDialog} choose={id => { activate(id); closeDialog(); }} />}
    {dialog === 'Contents and Index' && <Dialog title={dialog} close={closeDialog}>
      <Property label="Find a command" value={helpText} onChange={setHelpText} />
      {[['File', fileGroups.flatMap(group => group.actions)], ...tabs.map(item => [item.label, item.groups.flatMap(group => group.actions ?? [])])].map(([label, actions]) => {
        const matches = actions.filter(action => (label + ' ' + action.label).toLowerCase().includes(helpText.trim().toLowerCase())
          && action.label !== 'Contents and Index' && action.label !== 'What’s This?');
        if (!matches.length) return null;
        return <details key={label} open={Boolean(helpText.trim())}><summary><RibbonIcon name="help" />{label}</summary>
          {matches.map((action, index) => <CommandButton key={action.label + ':' + index} command={action} onRun={closeDialog} />)}</details>;
      })}
    </Dialog>}
    {dialog === 'What’s This?' && <Dialog title={dialog} close={closeDialog}><p>{helpText}</p></Dialog>}
    {dialog === 'Tutorial' && <Dialog title={dialog} close={closeDialog}>
      <ol className="tutorial-steps">
        <li>Open Coastal Field Day from File → Open Examples. Expand a layer to select its individual objects.</li>
        <li>Open Rapid Coast Card and double-click the coast illustration. Drag it to move the linked title and caption. Use Escape to finish editing.</li>
        <li>Add editable text with the Text ribbon. Use Designer Text to apply a style while keeping the words editable.</li>
        <li>Select an image object and use Crop &amp; size → Cut Out. Draw the mask and choose where the copy goes.</li>
        <li>Save the project and use Publish → Save for Use In to create a finished image.</li>
      </ol>
      <FlatButton icon="open" className="accent" onClick={() => { openExample(examples[1]); closeDialog(); }}>Open Coastal Field Day</FlatButton>
    </Dialog>}
    {dialog === 'About Canvas Workshop' && <Dialog title={dialog} close={closeDialog}>
      <p>Canvas Workshop is Pannrum’s local layer-based graphics editor. Card revision {cardRevision}.</p>
      {mode === 'fullscreen' && <FlatButton icon="info" onClick={() => {
        closeDialog();
        setShowLayoutMeasurements(true);
      }}>Measure full view</FlatButton>}
    </Dialog>}
    {mode === 'fullscreen' && showLayoutMeasurements && <LayoutMeasurements context={hostContext} stage={stage}
      close={() => setShowLayoutMeasurements(false)} />}
    {dialog === 'Ribbon settings' && <Dialog title={dialog} close={closeDialog}>
      <Property label="Collapse ribbon" type="checkbox" value={ribbonCollapsed} onChange={setRibbonCollapsed} />
      <Property label="Show quick access shortcuts" type="checkbox" value={quickAccessVisible} onChange={setQuickAccessVisible} />
    </Dialog>}
    {['New Layer','Rename Layer','Move to New Layer'].includes(dialog) && <Dialog title={dialog} close={closeDialog}>
      <form onSubmit={event => event.preventDefault()} onKeyDown={event => submitOnEnter(event, saveLayerName)}>
        <Property label="Layer name" value={layerDraft} onChange={setLayerDraft} required maxLength={100} />
        <FlatButton icon="check" className="accent" onClick={saveLayerName}>Save Layer</FlatButton>
      </form>
    </Dialog>}
    {['Preferences','Background and guides','Picture properties'].includes(dialog) && <CanvasOptions key={dialog}
      mode={dialog} project={project} defaults={{ ...defaults, ShowTools: !fullscreenRibbonCollapsed }} close={closeDialog} save={saveOptions} fit={fitContent}
      showGrid={grid} setGrid={setGrid} snap={snap} setSnap={setSnap} gridSize={gridSize} setGridSize={setGridSize} />}
    {dialog === 'Palette' && <ColourChooser value={sampleColor || layer?.Color || pen.color}
      close={() => { setSampleColor(''); setSolidPalette(false); closeDialog(); }}
      sample={() => { closeDialog(); setEditorTool('Sample'); }} apply={color => {
        setPen(value => ({ ...value, color }));
        if (layer && layer.Kind !== Kind.Image) changeLayer(solidPalette ?
          { ...layer, Color: color, Appearance: { ...layer.Appearance, GradientColor: null, GradientMiddle: null,
            Pattern: 'none', PatternImage: null, PatternPng: null } } : { ...layer, Color: color });
        setSampleColor(''); setSolidPalette(false); closeDialog();
      }} />}
    {dialog === 'Close picture' && <Dialog title={dialog} close={closeDialog}><p>Save changes to {filename} before closing?</p>
      <div className="dialog-actions"><FlatButton icon="erase" onClick={closeDocument}>Discard changes</FlatButton>
        <FlatButton icon="save" className="accent" onClick={() => beginDialog('Save and close')}>Save changes</FlatButton></div></Dialog>}
    {dialog === 'Output preview' && output && <OutputPreview output={output} close={closeDialog}
      deliver={(blob, name) => run(() => deliver(blob, name))} />}
    {dialog === 'Download through ChatGPT' && transfer?.blob && <Dialog title={dialog} close={() => { setTransfer(null); closeDialog(); }}>
      <p>Send a copy of {transfer.name} to ChatGPT to create a download link.</p>
      <FlatButton icon="save" className="accent" disabled={busy} onClick={() => run(async () => {
        const { fileId } = await window.openai.uploadFile(new File([transfer.blob], transfer.name, { type: transfer.blob.type }));
        const { downloadUrl } = await window.openai.getFileDownloadUrl({ fileId });
        if (new URL(downloadUrl).protocol !== 'https:') throw Error('Invalid download URL.');
        setTransfer({ name: transfer.name, downloadUrl });
        setDialog('Download ready');
      })}>Create download link</FlatButton>
    </Dialog>}
    {dialog === 'Download ready' && transfer?.downloadUrl && <Dialog title={dialog} close={() => { setTransfer(null); closeDialog(); }}>
      <a href={transfer.downloadUrl} download={transfer.name} target="_blank" rel="noreferrer">Download {transfer.name}</a>
    </Dialog>}
    {dialog === 'Copy output' && transfer && <Dialog title={dialog} close={() => { setTransfer(null); closeDialog(); }}>
      <p>This host has no file-download channel. Copy the output for {transfer.name}.</p>
      <textarea aria-label="Output data" readOnly value={transfer.data} onFocus={event => event.target.select()} />
    </Dialog>}
    {dialog === 'Paste project data' && <Dialog title={dialog} close={closeDialog}>
      <label className="field">Canvas Workshop JSON<textarea value={transferInput} onChange={event => setTransferInput(event.target.value)} /></label>
      <FlatButton icon="paste" className="accent" onClick={() => run(async () => {
        const project = await readProject(new File([transferInput], 'imported.canvaswork', { type: 'application/json' }));
        replace(project, 'imported'); setTransferInput(''); setDialog('');
      })}>Open pasted project</FlatButton>
    </Dialog>}
    {dialog === 'Paste artwork' && <Dialog title={dialog} close={closeDialog}>
      <p>Paste the data from Copy artwork to add objects to {filename} on {activeLayer.Name}.</p>
      <label className="field">Artwork data<textarea className="rapid-text" value={transferInput}
        onChange={event => setTransferInput(event.target.value)} /></label>
      <FlatButton icon="paste" className="accent" disabled={!transferInput.trim()} onClick={() => {
        try {
          addArtwork(parsePictureAppend(transferInput), true);
          setTransferInput('');
          closeDialog();
        } catch (err) { setError(err instanceof SyntaxError ? 'Paste the complete artwork data.' : err.message); }
      }}>Add artwork</FlatButton>
    </Dialog>}
    {dialog === 'Find open pictures' && <Dialog title={dialog} close={closeDialog}>
      <Property label="Name or picture metadata" value={query} onChange={setQuery} />
      <div className="button-wrap">{savedSearches.map(search => <FlatButton icon="search" key={search} onClick={() => setQuery(search)}>{search}</FlatButton>)}</div>
      <FlatButton icon="save" disabled={!query.trim()} onClick={() => setSavedSearches([...new Set([query.trim(), ...savedSearches])].slice(0, 12))}>Remember search</FlatButton>
      {documents.filter(item => (item.name + ' ' + JSON.stringify(item.history.current.project.Metadata)).toLowerCase().includes(query.trim().toLowerCase()))
        .map(item => <FlatButton icon="file" key={item.id} onClick={() => { activate(item.id); closeDialog(); }}>{item.name}</FlatButton>)}
    </Dialog>}
    {dialog === 'Print layout' && <Dialog title={dialog} close={closeDialog}>
      <Choice label="Orientation" value={print.orientation} change={v => setPrint(p => ({ ...p, orientation: v }))} options={['portrait','landscape']} />
      <Choice label="Position" value={print.position} change={v => setPrint(p => ({ ...p, position: v }))} options={['start','center','end']} />
      {Object.entries({ copies: [1, 20], columns: [1, 4], scale: [10, 100] }).map(([key, [min, max]]) =>
        <Property key={key} label={key} type="number" value={print[key]} min={min} max={max}
          onChange={v => setPrint(p => ({ ...p, [key]: clamp(Math.round(+v), min, max) }))} />)}
      <Property label="Crop marks" type="checkbox" value={print.marks} onChange={v => setPrint(p => ({ ...p, marks: v }))} />
      <FlatButton icon="pagePreview" className="accent" onClick={() => previewOutput('print', print)}>Preview printable layout</FlatButton>
    </Dialog>}
    {dialog === 'Format support' && <Dialog title={dialog} close={closeDialog}>
      <p>Editable projects use .canvaswork. Import uses the browser decoders for PNG, JPEG, WebP, GIF first frame, BMP, ICO and AVIF. SVG import preserves supported local vector markup as an image layer.</p>
      <p>PhotoDraw and Picture It! MIX import reads the saved thumbnail as one image layer. Full-size reconstruction, legacy effects and writing MIX are unavailable.</p>
      <p>Export PNG, JPEG, BMP, TIFF, GIF or offline HTML. Print layouts export as HTML for local printing.</p>
      <p>Export an image file to insert into a document or use as a slide background. Remote destinations, additional legacy graphics filters and Windows effect plug-ins require their original host.</p>
    </Dialog>}
    {dialog === 'Shortcuts' && <Dialog title={dialog} close={closeDialog}>
      <p>Ctrl+A selects all editable objects. Ctrl+C, X and V copy, cut and paste objects between open projects. Ctrl+D duplicates, Ctrl+G groups, and Ctrl+Shift+G ungroups.</p>
      <p>Ctrl+F1 collapses or expands the ribbon. F10 focuses the ribbon tabs. Use Left and Right to switch tabs, Down to enter a tab, and F6 to move between workspace areas.</p>
      <p>F2 and F3 toggle panels. Shift-click adds an object or group. Alt-click selects one object inside a group. Drag an object row to reorder it or move it to another visible, unlocked layer.</p>
      <p>With Select active, drag blank space to select objects. Drag any selected object to move the selection. Use Group in the floating selection toolbar to group multiple objects.</p>
      <p>Drag a corner to resize proportionally, an edge to resize on one axis, or the round handle to rotate. Ctrl-drag resizes around the centre.</p>
      <p>Ctrl+Z undoes an edit. Ctrl+Y redoes it. Escape cancels the current gesture or preview.</p>
      <p>On touch screens, drag with two fingers to pan the canvas. Pinch to zoom around the point between your fingers.</p>
      <p>Select a group and check Rapid Group in Object properties to edit connections. Uncheck to pause them. Use Arrange → Rapid Text to paste a group or change its links. Double-click a Rapid Group to edit, Alt-click to enter one level, Ctrl+Alt-click to select the deepest object and Escape to leave one level.</p>
    </Dialog>}
    {dialog === 'History' && <Dialog title={dialog} close={closeDialog}>
      <p>{history.before.length} earlier edits · {history.after.length} later edits</p>
      <div className="button-wrap"><FlatButton icon="undo" disabled={!history.before.length} onClick={() => travel('before')}>Undo edit</FlatButton>
        <FlatButton icon="redo" disabled={!history.after.length} onClick={() => travel('after')}>Redo edit</FlatButton></div>
    </Dialog>}
    {!dialog && requestDetails && <RequestDetails {...requestDetails} close={() => setRequestDetails(null)} />}
    {dialog && error && <div className="dialog-error" role="alert">{error}</div>}
  </main>;
}

createRoot(document.getElementById('workshop')).render(<Workshop />);
