import React, { useState, useRef, useEffect, useMemo } from 'react';
import {
  Overlay,
  Properties,
  candidate,
  repeatedTap,
  resizeRim,
} from '../../vendor/pannrum-rapid/ui/controls.jsx';
import { attachmentMode, formatLength, setAttachment } from '../../vendor/pannrum-rapid/src/rapid/connection.ts';
import { defaultRapidLayouts, resolveRapidLayout, selectRapidLayout } from '../../vendor/pannrum-rapid/src/rapid/layouts.ts';
import { clampOwner } from '../../vendor/pannrum-rapid/src/helix/clamp.ts';
import { connectionToolbar } from '../../vendor/pannrum-rapid/ui/connection-toolbar.mjs';
import { changeRapidTitle, createRapid, insertRapidShape, openRapid, writeRapid, detachRapid, rapidCreationDefaults, rapidFrame, toggleRapid } from './rapid.mjs';
import { Kind } from './model.mjs';
import { FlatButton } from './ribbon.jsx';
import { Choice, Dialog } from './panels.jsx';
import { Property } from './inspector.jsx';

const validMargin = (value) => value !== '' && Number.isFinite(Number(value)) && Number(value) >= 0 && Number(value) <= 8192;

function MarginUnit({ value, set, commit }) {
  const [editing, setEditing] = useState(false);
  const valid = validMargin(value);
  return <>
    <Property label="Margin unit" value={editing || !valid ? value : formatLength(Number(value))}
      onChange={next => { setEditing(true); set(next); }} type="number" min="0" max="8192" step="any" placeholder="Use saved spacing"
      onBlur={() => { setEditing(false); commit?.(); }} onKeyDown={event => {
        if (event.key === 'Enter' && commit) event.currentTarget.blur();
      }} />
    {valid && <small>Preferred gap is {formatLength(Number(value) * 2)} for borders and between objects, and {formatLength(Number(value))} to a guide.</small>}
  </>;
}

function GroupMarginUnit({ value, apply }) {
  const [draft, setDraft] = useState();
  return <MarginUnit value={draft ?? value ?? ''} set={setDraft} commit={() => {
    if (draft !== undefined && validMargin(draft) && Number(draft) !== value) apply(Number(draft));
    setDraft(undefined);
  }} />;
}

function RapidTitle({ group, id, width, caption, apply }) {
  const layouts = group.layouts?.length ? group.layouts : defaultRapidLayouts;
  const current = selectRapidLayout(layouts, width)?.name;
  const [chosen, setChosen] = useState('');
  const name = layouts.some(layout => layout.name === chosen) ? chosen : current ?? layouts[0]?.name;
  const variant = layouts.find(layout => layout.name === name);
  const local = variant?.items.find(item => item.id === id)?.text;
  const inherited = variant && resolveRapidLayout({ ...group, layouts }, name).items.find(item => item.id === id)?.text;
  const parentText = variant?.extends && resolveRapidLayout({ ...group, layouts }, variant.extends)
    .items.find(item => item.id === id)?.text;
  const title = inherited ?? caption;
  return <>
    <label>Shared text
      <textarea key={caption} aria-label="Shared text" defaultValue={caption} maxLength={4000}
        onBlur={event => { if (event.target.value !== caption) apply(event.target.value); }} />
    </label>
    {variant && <>
      <label>Text breakpoint
        <select aria-label="Text breakpoint" value={name} onChange={event => setChosen(event.target.value)}>
          {layouts.map(layout => <option key={layout.name}>{layout.name}</option>)}
        </select>
      </label>
      {local === undefined
        ? <button onClick={() => apply(title, name)}>Override text for {name}</button>
        : <>
          <label>{name} text
            <textarea key={name + ':' + local} aria-label={name + ' text'} defaultValue={local} maxLength={4000}
              onBlur={event => { if (event.target.value !== local) apply(event.target.value, name); }} />
          </label>
          <button onClick={() => apply(undefined, name)}>{parentText === undefined ? 'Use shared text' : 'Use inherited text'}</button>
        </>}
    </>}
  </>;
}

export function RapidCreationDialog({ close, create }) {
  const [settings, setSettings] = useState(rapidCreationDefaults);
  const set = (field, value) => setSettings((current) => ({ ...current, [field]: value }));
  return <Dialog title="Create Rapid Group" close={close}>
    <Choice label="Nearest boundary connections" value={settings.boundary}
      options={[["preferred", "Preferred"], ["fixed", "Fixed"]]} change={value => set('boundary', value)} />
    <MarginUnit value={settings.marginUnit} set={value => set('marginUnit', value)} />
    <div>
      {[
        ['horizontal', 'Link horizontal neighbours with fixed gaps'],
        ['vertical', 'Link vertical neighbours with fixed gaps'],
        ['stretch', 'Stretch objects in chains'],
      ].map(([field, label]) => <label className="check" key={field}>
        <input type="checkbox" checked={settings[field]} onChange={event => set(field, event.target.checked)} />{label}
      </label>)}
    </div>
    <FlatButton icon="rapidGroup" className="accent" disabled={!validMargin(settings.marginUnit)}
      onClick={() => create({ ...settings, marginUnit: Number(settings.marginUnit) })}>Create</FlatButton>
  </Dialog>;
}

const other = { left: 'right', right: 'left', top: 'bottom', bottom: 'top' };
function positions(b) {
  return { left: b.x, top: b.y, right: b.x + b.width, bottom: b.y + b.height };
}

// Retarget a fixed gap without making the object jump on connection.
function retarget(e, edit) {
  if (edit.kind !== 'connect' || !other[edit.slot] || !edit.value || !e.overlay.target) return edit;
  const { slot, value } = edit,
    old = e.inspect(slot);
  if (old?.to === value.to && old?.edge === value.edge) return edit;
  const fromCapturedBoundary = old?.preferredLength !== undefined && old.to === undefined && value.to !== undefined;
  if (!fromCapturedBoundary && (value.spring || typeof value.basis === 'string')) return edit;
  const { solution, logical } = e.local.result,
    boxes = solution.boxes;
  const at = positions(boxes[e.overlay.id])[slot];
  const target =
    value.to === undefined
      ? positions({ x: 0, y: 0, ...logical })[slot]
      : boxes[value.to]
        ? positions(boxes[value.to])[value.edge ?? other[slot]]
        : solution.guidePositions[value.to];
  const basis = (at - target) * (['left', 'top'].includes(slot) ? 1 : -1);
  const { preferredLength, spring, ...fixed } = value;
  return { ...edit, value: { ...(fromCapturedBoundary ? fixed : value), basis } };
}

export function useRapidEditor({
  project,
  selection,
  selected,
  enabled,
  drawing,
  onChange,
  onInsert,
  onStart,
  onExit,
  onError,
  canvas,
  origin,
  layoutWidth,
  layoutHeight,
  uiScale,
  largeHandles,
}) {
  const [editing, setEditing] = useState(null),
    [slotName, setSlot] = useState('left');
  const [expandedClamp, setExpandedClamp] = useState();
  const [, refresh] = useState(0);
  const root = useRef(),
    toolbar = useRef(),
    toolbarCallbacks = useRef(),
    drag = useRef(),
    backgroundTap = useRef(),
    cursor = useRef(),
    showSizes = useRef(true),
    lastTap = useRef();
  function syncSizes(editor) {
    const overlay = editor.overlay;
    if (overlay?.target && overlay.slots.includes('width') !== showSizes.current) editor.toggleSizes();
  }
  const selectedGroup = rapidFrame(project.Layers, selection);
  const groupId = project.Layers[selected]?.Group;
  const wholeGroup =
    groupId &&
    selection.length > 1 &&
    selection.every((i) => project.Layers[i]?.Group === groupId) &&
    project.Layers.filter((l) => l.Group === groupId).length === selection.length;
  const active = enabled && !!editing && selectedGroup && project.Layers[selected]?.Group === editing;
  const state = useMemo(() => {
    if (!selectedGroup) return {};
    try {
      const ctx = openRapid(project, selection);
      if (!active) return { ctx };
      const e = ctx.editor;
      const focus = cursor.current;
      if (focus) {
        try {
          e.select(focus.path, 'deep');
          if (focus.enter && focus.path.length) e.enter();
        } catch {
          e.select([]);
        }
      } else e.select(project.Layers[selected].Rapid.path);
      syncSizes(e);
      ctx.definition = e.group;
      return { ctx };
    } catch (err) {
      return { error: err.message };
    }
  }, [active, project, selection, selected, editing]);
  const { ctx } = state;
  const e = active ? ctx?.editor : undefined;
  const o = e?.overlay;
  const slot = o?.slots.includes(slotName) ? slotName : o?.slots[0];
  const toolbarKey = o && slot && JSON.stringify([...e.scope, o.id, slot]);
  const clampKey = o && JSON.stringify([...e.scope, o.id]);
  toolbarCallbacks.current = {
    state() {
      if (!o?.target || !other[slot] || drawing || e.dragging) return;
      const { group, result } = e.local;
      const item = group.items.find(item => item.id === o.id);
      const link = e.inspect(slot);
      const peer = result.resolved.items.find(item => item.id === o.id)?.[slot]?.to ?? link?.to;
      if (!link || !group.items.some(item => item.id === peer) || clampOwner(item, slot)) return;
      return { key: toolbarKey, matches: node => node.dataset.handle === slot,
        mode: attachmentMode(link), canTie: !link.edge || link.edge === other[slot],
        canReveal: Boolean(item[slot]?.clamp), details: expandedClamp === clampKey };
    },
    change(action, checked) {
      lastTap.current = null;
      if (action === 'details') {
        setExpandedClamp(checked ? clampKey : undefined);
        return;
      }
      let message;
      run(() => e.apply({ kind: 'connect', slot, value: setAttachment(e.inspect(slot), checked ? action : 'none') }), (error) => {
        message = error;
        onError(error);
      });
      if (!message) setExpandedClamp(undefined);
      return message;
    },
  };
  const hasOverlay = !!e && !drawing;
  useEffect(() => {
    if (!hasOverlay) return;
    const control = connectionToolbar(root.current.ownerSVGElement, '[data-handle]',
      () => toolbarCallbacks.current.state(), (action, checked) => toolbarCallbacks.current.change(action, checked));
    toolbar.current = control;
    return () => { control.destroy(); toolbar.current = undefined; };
  }, [hasOverlay]);
  useEffect(() => toolbar.current?.refresh());
  function remember() {
    cursor.current = {
      path: [...e.scope, ...(e.overlay ? [e.overlay.id] : [])],
      enter: !e.overlay,
    };
  }
  function exit() {
    drag.current = null;
    backgroundTap.current = null;
    lastTap.current = null;
    e?.cancel();
    setEditing(null);
    setExpandedClamp(undefined);
    cursor.current = null;
    onError('');
    if (e) onExit();
  }
  useEffect(() => {
    drag.current = null;
    backgroundTap.current = null;
    if (editing && !e) {
      setEditing(null);
      if (state.error) onError(state.error);
    }
  }, [state]);
  function toggle(checked, options) {
    try {
      const next = toggleRapid(project, selection, checked, options);
      onChange(next);
      if (checked) enter(next);
      else exit();
      return true;
    } catch (err) {
      onError(err.message);
      return false;
    }
  }
  function enter(next) {
    cursor.current = null;
    showSizes.current = true;
    setSlot('left');
    setEditing(next.Layers[selected].Group);
    onStart();
  }
  function start(create = false, options) {
    try {
      const next = create ? createRapid(project, selection, options) : project;
      if (!create) openRapid(next, selection);
      if (create) onChange(next);
      enter(next);
      return true;
    } catch (err) {
      onError(err.message);
      return false;
    }
  }
  function ungroup() {
    try {
      onChange(detachRapid(project, selection));
      exit();
    } catch (err) {
      onError(err.message);
    }
  }
  function shapePlacement(point) {
    if (!e) return null;
    const { x, y, result } = e.local;
    const cx = ctx.width / 2, cy = ctx.height / 2;
    const angle = ctx.angle * Math.PI / 180;
    const cos = Math.cos(angle), sin = Math.sin(angle);
    function toLocal({ X, Y }) {
      const dx = X - ctx.x - cx, dy = Y - ctx.y - cy;
      return { X: cx + dx * cos + dy * sin, Y: cy - dx * sin + dy * cos };
    }
    const start = toLocal(point);
    const { width, height } = result.logical;
    if (start.X < x || start.Y < y || start.X > x + width * result.worldScale || start.Y > y + height * result.worldScale)
      return null;
    return {
      toLocal,
      toWorld({ X, Y, Width, Height }) {
        const dx = X + Width / 2 - cx, dy = Y + Height / 2 - cy;
        return { X: ctx.x + cx + dx * cos - dy * sin - Width / 2,
          Y: ctx.y + cy + dx * sin + dy * cos - Height / 2, Angle: ctx.angle };
      },
    };
  }
  function addShape(shape, bounds) {
    try {
      const next = insertRapidShape(ctx, shape, bounds);
      cursor.current = { path: next.path };
      onInsert(next);
      return true;
    } catch (err) {
      onError(err.message);
      return false;
    }
  }
  function run(fn, report = onError) {
    const previous = e.group;
    try {
      const blocked = fn();
      if (!e.dragging) syncSizes(e);
      remember();
      if (!e.editing) {
        exit();
        return true;
      }
      if (!e.dragging && e.group !== ctx.definition) {
        const next = writeRapid(ctx);
        onChange(next);
      }
      report(blocked?.length ? 'Drag constrained on ' + blocked.join(', ') : '');
      return true;
    } catch (err) {
      if (!e.dragging && e.group !== previous && e.canUndo) e.undo();
      report(err.message);
      return false;
    } finally {
      refresh((v) => v + 1);
    }
  }
  function cancel() {
    if (drag.current) lastTap.current = null;
    drag.current = null;
    backgroundTap.current = null;
    if (e?.dragging) {
      e.cancel();
      refresh((v) => v + 1);
    }
  }
  useEffect(() => {
    const abort = () => cancel();
    const visibility = () => { if (document.hidden) abort(); };
    window.addEventListener('blur', abort);
    document.addEventListener('visibilitychange', visibility);
    return () => {
      window.removeEventListener('blur', abort);
      document.removeEventListener('visibilitychange', visibility);
    };
  }, [e]);
  function escape() {
    if (!e) return;
    drag.current = null;
    backgroundTap.current = null;
    run(() => e.escape());
  }
  function choose(path, mode = 'local') {
    setSlot('left');
    return run(() => e.select(path, mode));
  }
  function toggleSizes() {
    lastTap.current = null;
    run(() => { showSizes.current = !showSizes.current; });
  }
  function pressBackground(event) {
    if (!e || event.button !== 0 || drag.current || backgroundTap.current) return;
    backgroundTap.current = { id: event.pointerId, x: event.clientX, y: event.clientY,
      tolerance: event.pointerType === 'touch' ? 6 : 3 };
    lastTap.current = null;
    event.currentTarget.setPointerCapture(event.pointerId);
  }
  function cancelBackground(event) {
    if (backgroundTap.current?.id === event.pointerId) backgroundTap.current = null;
  }
  function moveBackground(event) {
    const tap = backgroundTap.current;
    if (tap?.id === event.pointerId && Math.hypot(event.clientX - tap.x, event.clientY - tap.y) > tap.tolerance)
      cancelBackground(event);
  }
  function releaseBackground(event) {
    moveBackground(event);
    if (backgroundTap.current?.id !== event.pointerId) return;
    cancelBackground(event);
    const matrix = root.current?.getScreenCTM();
    if (!e || !matrix) return;
    const point = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse());
    const contains = (x, y, width, height) => point.x >= x && point.x <= x + width &&
      point.y >= y && point.y <= y + height;
    if (!contains(0, 0, ctx.width, ctx.height)) {
      exit();
      return;
    }
    function insideScope() {
      const { x, y, result } = e.local;
      return contains(x, y, result.logical.width * result.worldScale, result.logical.height * result.worldScale);
    }
    if (!e.scope.length || insideScope()) choose(e.scope);
    else run(() => {
      while (e.scope.length && !insideScope()) e.escape();
    });
  }
  function down(event) {
    if (event.button !== 0 || drag.current || backgroundTap.current) return;
    event.preventDefault();
    canvas.current.focus({ preventScroll: true });
    const find = (k) => event.target.closest('[data-' + k + ']')?.getAttribute('data-' + k);
    const handle = find('handle'),
      resize = find('rim-resize'),
      leaf = find('rapid-leaf'),
      guide = find('guide');
    if (find('sizes') !== undefined) {
      toggleSizes();
      return;
    }
    if (guide) {
      choose([...e.scope, guide]);
      return;
    }
    if (resize) {
      setSlot(/[ew]/.test(resize) ? 'width' : 'height');
    } else if (!handle) {
      if (!leaf) return pressBackground(event);
      const path = leaf.split('/');
      if (e.scope.some((s, i) => s !== path[i])) return pressBackground(event);
      if (
        !choose(path, event.altKey ? (event.ctrlKey || event.metaKey ? 'deep' : 'one') : 'local') ||
        event.altKey
      )
        return;
    } else setSlot(handle);
    const inverse = root.current.getScreenCTM().inverse();
    const start = new DOMPoint(event.clientX, event.clientY).matrixTransform(inverse);
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = {
      pointer: event.pointerId,
      pointerType: event.pointerType,
      id: e.overlay.id,
      local: e.local,
      start,
      inverse,
      slot: handle,
      resize,
      value: handle && e.inspect(handle),
    };
  }
  function move(event) {
    const d = drag.current;
    if (!d || event.pointerId !== d.pointer) return;
    const p = new DOMPoint(event.clientX, event.clientY).matrixTransform(d.inverse);
    const k = d.local.result.worldScale,
      dx = (p.x - d.start.x) / k,
      dy = (p.y - d.start.y) / k;
    if (!e.dragging && Math.hypot(dx, dy) * k * uiScale < (d.pointerType === 'touch' ? 6 : 3)) return;
    lastTap.current = null;
    const b = d.local.result.solution.boxes[d.id];
    const point = { x: (p.x - d.local.x) / k, y: (p.y - d.local.y) / k };
    const edit = d.resize
      ? resizeRim(b, d.resize, dx, dy)
      : d.slot
        ? candidate(d, point)
        : { kind: 'move', rect: { x: b.x + dx, y: b.y + dy } };
    e.cancel();
    e.begin();
    d.preview = undefined;
    d.connectionDrag = other[d.slot] ? { point } : undefined;
    try {
      if (!edit) throw Error('Drop on a compatible edge, guide or peer.');
      const blocked = e.preview(retarget(e, edit));
      if (d.connectionDrag && !blocked.length) d.connectionDrag.target = edit.value;
      if (e.group !== ctx.definition) d.preview = writeRapid(ctx);
      onError(blocked.length ? 'Drag constrained on ' + blocked.join(', ') : '');
    } catch (err) {
      e.cancel();
      e.begin();
      onError(err.message);
    }
    refresh((v) => v + 1);
  }
  function release(event) {
    const d = drag.current;
    if (!d || event.pointerId !== d.pointer) return;
    drag.current = null;
    if (e.dragging) {
      e.commit();
      remember();
      if (d.preview) onChange(d.preview);
      refresh((v) => v + 1);
    } else if (!d.resize) {
      const key = JSON.stringify([e.scope, d.id, d.slot]);
      if (repeatedTap(lastTap.current, key, event)) {
        lastTap.current = null;
        if (d.slot) run(() => e.toggleSpring(d.slot));
        else if (e.local.group.items.find((i) => i.id === d.id)?.group) run(() => e.enter());
      } else {
        lastTap.current = { key, x: event.clientX, y: event.clientY, time: event.timeStamp };
        if (d.slot) toolbar.current?.show(event, toolbarKey);
      }
    }
  }
  function transform(changes) {
    try {
      onChange(writeRapid(openRapid(project, selection), changes));
      onError('');
    } catch (err) {
      onError(err.message);
    }
  }
  const titlePath = o?.target ? [...e.scope, o.id] : undefined;
  const titleLayer = titlePath && project.Layers[ctx.indices[ctx.paths.findIndex(path =>
    JSON.stringify(path) === JSON.stringify(titlePath))]];
  function changeTitle(value, name) {
    try {
      onChange(changeRapidTitle(project, ctx.indices, titlePath, value, name));
      onError('');
    } catch (error) {
      onError(error.message);
    }
  }
  const controls = e && (
    <div className="rapid-panel">
      <div className="rapid-head">
        <strong>Rapid Group</strong>
        <button onClick={exit}>Exit group</button>
      </div>
      <div className="rapid-trail">
        {['Root', ...e.scope].map((name, i) => (
          <button key={i} onClick={() => run(() => e.breadcrumb(i))}>
            {i > 0 ? '› ' : ''}
            {name}
          </button>
        ))}
      </div>
      <GroupMarginUnit key={JSON.stringify([e.scope, e.local.group.marginUnit])} value={e.local.group.marginUnit}
        apply={value => run(() => e.setMarginUnit(value))} />
      <label className="field">
        Selected member
        <select value={o?.id ?? ''} onChange={(ev) => choose([...e.scope, ev.target.value])}>
          <option value="" disabled>
            Select an object
          </option>
          {[...e.local.group.items, ...(e.local.group.guides ?? [])].map((i) => (
            <option key={i.id}>{i.id}</option>
          ))}
        </select>
      </label>
      {titleLayer?.Kind === Kind.Text && <RapidTitle key={JSON.stringify(titlePath)}
        group={e.scope.reduce((node, id) => node.items.find(item => item.id === id).group, e.group)}
        id={o.id} width={e.local.result.allocated.width} caption={titleLayer.Caption} apply={changeTitle} />}
      {e.local.group.items.find((i) => i.id === o?.id)?.group && (
        <button onClick={() => run(() => e.enter())}>Enter nested group</button>
      )}
      <Properties editor={e} slot={slot} setSlot={setSlot} run={run} toggleSizes={toggleSizes} prepare={(edit) => retarget(e, edit)} />
      <small>
        Width and height connections form the selected object’s outline. Tap a connection to select it, or
        double-tap to toggle spring. The ring hides or shows the outline connections. Click outside the
        group to exit editing, or press Escape to cancel a drag or exit one level.
      </small>
    </div>
  );
  const overlay = e && (
    <svg
      className="rapid-overlay"
      aria-label="Rapid Group connections"
      style={drawing ? { pointerEvents: 'none' } : undefined}
      viewBox={`0 0 ${layoutWidth} ${layoutHeight}`}
      preserveAspectRatio="none"
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={release}
      onPointerCancel={cancel}
      onLostPointerCapture={cancel}
    >
      <g
        ref={root}
        transform={`translate(${origin.X + ctx.x} ${origin.Y + ctx.y}) rotate(${ctx.angle} ${ctx.width / 2} ${ctx.height / 2})`}
      >
        <rect
          x={drawing ? e.local.x : 0} y={drawing ? e.local.y : 0}
          width={drawing ? e.local.result.logical.width * e.local.result.worldScale : ctx.width}
          height={drawing ? e.local.result.logical.height * e.local.result.worldScale : ctx.height}
          stroke="#0c907e"
          strokeDasharray="5 4"
          vectorEffect="non-scaling-stroke"
          fill="none"
        />
        {!drawing && ctx.paths.map((path) => {
          const id = path.join('/');
          const leaf = e.result.leaves.find((l) => l.path.join('/') === id);
          return <rect key={id} data-rapid-leaf={id} {...leaf.box} fill="transparent" />;
        })}
        {!drawing && <Overlay editor={e} slot={slot} zoom={uiScale} large={largeHandles}
          connectionDrag={drag.current?.connectionDrag} showClampLinks={expandedClamp === clampKey} />}
      </g>
    </svg>
  );
  return {
    active: !!e,
    start,
    exit,
    escape,
    ungroup,
    shapePlacement,
    addShape,
    transform,
    controls,
    overlay,
    selectedGroup,
    wholeGroup,
    contentScale: (e?.local.result ?? ctx?.editor.result)?.worldScale,
    toggle,
    preview: e?.dragging ? drag.current?.preview : null,
    dragging: !!e?.dragging,
    cancel,
    background: { press: pressBackground, move: moveBackground, release: releaseBackground, cancel: cancelBackground },
  };
}
