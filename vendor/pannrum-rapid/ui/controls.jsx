import React from 'react';
import { ConnectionDragGuide, ConnectionGraphic } from './connection-graphics.jsx';
import { clampOwner } from '../src/helix/clamp.ts';
import { dragConnectionCurve, routePeerConnection } from './connection-route.mjs';
import { attachmentMode, formatLength, setAttachment } from '../src/rapid/connection.ts';
import { peerConnectionActions } from './connection-toolbar.mjs';
const title = (s) => s[0].toUpperCase() + s.slice(1);
const size = (s) => s === 'width' || s === 'height';
const horizontal = (s) => ['left', 'right', 'width'].includes(s);
const opposite = { left: 'right', right: 'left', top: 'bottom', bottom: 'top' };
const edges = (b) => ({ left: b.x, right: b.x + b.width, top: b.y, bottom: b.y + b.height });
const connectionTypes = {
  fixed: 'Fixed',
  preferred: 'Preferred',
  minimum: 'Minimum',
  spring: 'Spring',
  'spring-fixed': 'Spring + Fixed',
  'spring-preferred': 'Spring + Preferred',
  'spring-minimum': 'Spring + Minimum',
};
function connectionType(link) {
  if (!link) return '';
  const basis = typeof link.basis === 'string' ? link.basis : 'fixed';
  return link.spring ? link.basis === undefined ? 'spring' : 'spring-' + basis : basis;
}
export function repeatedTap(previous, key, event) {
  return (
    previous?.key === key &&
    event.timeStamp - previous.time <= 420 &&
    Math.hypot(event.clientX - previous.x, event.clientY - previous.y) <= 16
  );
}

export function resizeRim(box, handle, dx, dy) {
  const x = handle.includes('w') ? -1 : handle.includes('e') ? 1 : 0;
  const y = handle.includes('n') ? -1 : handle.includes('s') ? 1 : 0;
  const width = Math.max(1, box.width + x * dx);
  const height = Math.max(1, box.height + y * dy);
  return {
    kind: 'move',
    rect: {
      ...(x && { width, x: x < 0 ? box.x + box.width - width : box.x }),
      ...(y && { height, y: y < 0 ? box.y + box.height - height : box.y }),
    },
  };
}

function RimHandles({ editor, box, unit, large }) {
  const editable = (s) => {
    const link = editor.inspect(s);
    return typeof link?.basis === 'number' && !link.locked && !link.spring;
  };
  const { x, y, width, height } = box;
  const middleX = x + width / 2;
  const middleY = y + height / 2;
  const handles = [
    ...(editable('width')
      ? [
          ['w', x, middleY, 0, width, height],
          ['e', x + width, middleY, 180, width, height],
        ]
      : []),
    ...(editable('height')
      ? [
          ['n', middleX, y, 90, height, width],
          ['s', middleX, y + height, -90, height, width],
        ]
      : []),
  ];
  // Each grip sits on the rim. Its hit area grows inward, clear of the external link,
  // and leaves room along the rim to select the internal connection itself.
  return handles.map(([direction, cx, cy, angle, depth, span]) => {
    const reach = Math.min(large ? 21 : 9, depth / unit / 3);
    const halfSpan = Math.min(large ? 14 : 7, span / unit / 5);
    return (
      <g
        key={direction}
        data-rim-resize={direction}
        className="rim-resize"
        transform={`translate(${cx} ${cy}) rotate(${angle}) scale(${unit})`}
      >
        <title>Resize member</title>
        <rect x="-3" y={-halfSpan} width={reach + 3} height={halfSpan * 2} fill="transparent" />
        <rect x="-3.5" y="-3.5" width="7" height="7" rx="1" fill="#fff" stroke="#4a3c9b" pointerEvents="none" />
      </g>
    );
  });
}
function exposedBoundaryPath(line, boxes, selected, unit) {
  const [x1, y1, x2, y2] = line;
  const alongX = y1 === y2;
  const start = alongX ? x1 : y1;
  const finish = alongX ? x2 : y2;
  const length = Math.abs(finish - start) / unit;
  if (length < 10) return;
  const direction = Math.sign(finish - start);
  const across = alongX ? y1 : x1;
  const covered = [];
  for (const [id, box] of Object.entries(boxes)) {
    if (id === selected) continue;
    const crossStart = alongX ? box.y : box.x;
    const crossSize = alongX ? box.height : box.width;
    if (across <= crossStart || across >= crossStart + crossSize) continue;
    const near = alongX ? box.x : box.y;
    const far = near + (alongX ? box.width : box.height);
    const a = (near - start) * direction / unit;
    const b = (far - start) * direction / unit;
    covered.push([Math.min(a, b), Math.max(a, b)]);
  }
  if (!covered.length) return;
  const segments = [];
  let next = 3;
  for (const [a, b] of covered.sort(([a], [b]) => a - b)) {
    if (a >= length) break;
    if (a > next) segments.push(`M${next} 0H${a}`);
    next = Math.max(next, b);
  }
  if (next < length) segments.push(`M${next} 0H${length}`);
  return segments.join(' ') || 'M3 0H8';
}

function handles(local, overlay, editor, unit) {
  if (!overlay) return [];
  const { result, group } = local;
  const { boxes, guidePositions } = result.solution;
  const guide = group.guides?.find((g) => g.id === overlay.id);
  const { width, height } = result.logical;
  const box = boxes[overlay.id] ?? {
    x: guide.axis === 'x' ? guidePositions[overlay.id] : width / 2,
    y: guide.axis === 'y' ? guidePositions[overlay.id] : height / 2,
    width: 0,
    height: 0,
  };
  const from = edges(box);
  // Draw the dimension tracks first so edge links remain easy to grab where they cross.
  const slots = [...overlay.slots.filter(size), ...overlay.slots.filter((slot) => !size(slot))];
  return slots.map((slot) => {
    const link = editor.inspect(slot);
    if (size(slot)) {
      const across = slot === 'width';
      const pair = across ? [from.top, from.bottom] : [from.left, from.right];
      const lines = pair.map((edge, index) => ({
        line: across ? [from.left, edge, from.right, edge] : [edge, from.top, edge, from.bottom],
        outward: (index === 0 ? -1 : 1) * (across ? 1 : -1),
        depth: across ? box.height : box.width,
      }));
      return { slot, link, lines };
    }
    const resolved = result.resolved.items.find((item) => item.id === overlay.id)?.[slot];
    const target = typeof resolved === 'object' && resolved.to ? resolved.to : link?.to;
    const peer = target && Object.hasOwn(boxes, target) ? boxes[target] : undefined;
    if (peer && link) {
      const edge = (typeof resolved === 'object' && resolved.edge) || link.edge || opposite[slot];
      return { slot, link, lines: [{ ...routePeerConnection(slot, box, peer, edge, unit), target: 'peer' }] };
    }
    const toGuide = target != null && Object.hasOwn(guidePositions, target);
    const pos = toGuide ? guidePositions[target] : { left: 0, right: width, top: 0, bottom: height }[slot];
    const cx = box.x + box.width / 2,
      cy = box.y + box.height / 2;
    const line = horizontal(slot) ? [from[slot], cy, pos, cy] : [cx, from[slot], cx, pos];
    return {
      slot,
      link,
      lines: [
        {
          line,
          hitPath: link?.preferredLength === undefined ? undefined : exposedBoundaryPath(line, boxes, overlay.id, unit),
          target: toGuide ? 'guide' : 'boundary',
        },
      ],
    };
  });
}
function DragGuide({ drag, slot, local, line, unit }) {
  const { point, target } = drag;
  if (!target) return <ConnectionDragGuide path={`M${line[0]} ${line[1]}L${point.x} ${point.y}`} />;
  const { solution, logical } = local.result;
  const to = target.to;
  const peer = to !== undefined && Object.hasOwn(solution.boxes, to) && solution.boxes[to];
  const targetBox = peer || { x: 0, y: 0, ...logical };
  const edge = edges(targetBox);
  const guide = to !== undefined && Object.hasOwn(solution.guidePositions, to);
  const at = peer ? edge[target.edge ?? opposite[slot]] : guide ? solution.guidePositions[to] : edge[slot];
  const across = horizontal(slot) ? [edge.top, edge.bottom] : [edge.left, edge.right];
  return <ConnectionDragGuide attached path={dragConnectionCurve(slot, point, at, ...across, unit)} />;
}

function Overlay({ editor, slot, zoom, large = false, connectionDrag, showClampLinks = false }) {
  const o = editor.overlay;
  if (!editor.editing) return null;
  const local = editor.local;
  const { result, group } = local;
  const unit = zoom ? 1 / (zoom * result.worldScale) : 1;
  const boxes = result.solution.boxes,
    box = boxes[o?.id];
  const showRim = !!box && o.slots.includes('width');
  const item = group.items.find(item => item.id === o?.id);
  const tracks = handles(local, o, editor, unit).filter(track => showClampLinks || track.slot === slot ||
    !item || !clampOwner(item, track.slot));
  const dragLine = connectionDrag && tracks.find((track) => track.slot === slot)?.lines[0].line;
  return (
    <g transform={`translate(${local.x} ${local.y}) scale(${result.worldScale})`}>
      {!!editor.scope.length && (
        <rect
          {...result.logical}
          fill="#6861e808"
          stroke="#6a5bdd"
          strokeDasharray="4 3"
          pointerEvents="none"
        />
      )}
      {group.guides?.map((g) => (
        <line
          key={g.id}
          data-guide={g.id}
          x1={g.axis === 'x' ? result.solution.guidePositions[g.id] : -14}
          x2={g.axis === 'x' ? result.solution.guidePositions[g.id] : result.logical.width + 14}
          y1={g.axis === 'y' ? result.solution.guidePositions[g.id] : -14}
          y2={g.axis === 'y' ? result.solution.guidePositions[g.id] : result.logical.height + 14}
          stroke="#0b9797"
          strokeDasharray="4 4"
          strokeWidth="1.4"
        />
      ))}
      {o?.aligned.map((id) => {
        const peer = boxes[id];
        const { left, right, top, bottom } = edges(peer);
        const gap = 5 * unit;
        const mark = 7 * unit;
        return (
          <path
            key={id}
            data-aligned={id}
            fill="none"
            pointerEvents="none"
            stroke="#8d3bba"
            strokeWidth="2.5"
            vectorEffect="non-scaling-stroke"
            d={[
              'M',
              left - gap,
              top - gap + mark,
              'v',
              -mark,
              'h',
              mark,
              'M',
              right + gap - mark,
              top - gap,
              'h',
              mark,
              'v',
              mark,
              'M',
              left - gap,
              bottom + gap - mark,
              'v',
              mark,
              'h',
              mark,
              'M',
              right + gap - mark,
              bottom + gap,
              'h',
              mark,
              'v',
              -mark,
            ].join(' ')}
          />
        );
      })}
      {box && !showRim && (
        <rect data-member-outline="" {...box} fill="none" stroke="#594ae6" vectorEffect="non-scaling-stroke" pointerEvents="none" />
      )}
      {tracks.map(({ slot: s, lines, link }) => (
        <g key={s} data-handle={s} className={'handle ' + (s === slot ? 'active' : '')}>
          <title>
            {title(s)} {'·'} {connectionTypes[connectionType(link)] ?? 'Unspecified'}
            {link?.locked ? ' · Drag locked' : ''}
            {peerConnectionActions[attachmentMode(link)] && ' · ' + peerConnectionActions[attachmentMode(link)][0]}
          </title>
          {lines.map((graphic, index) => (
            <ConnectionGraphic key={index} {...graphic} slot={s} link={link} unit={unit} large={large}
              mirrored={Boolean(link?.tie && !item?.[s]?.tie)} />
          ))}
        </g>
      ))}
      {showRim && <RimHandles editor={editor} box={box} unit={unit} large={large} />}
      {box && (
        <g
          data-sizes=""
          className="target"
          transform={`translate(${box.x - 18 * unit} ${box.y - 18 * unit}) scale(${unit})`}
        >
          <title>{o.slots.length === 6 ? 'Hide' : 'Show'} width and height connections</title>
          <circle r={large ? 17 : 10} fill="transparent" />
          <circle r="8" fill="white" stroke="#594ae6" strokeWidth="1.6" />
          <circle r="3.5" fill="#594ae6" />
        </g>
      )}
      {dragLine && <DragGuide drag={connectionDrag} slot={slot} local={local} line={dragLine} unit={unit} />}
    </g>
  );
}
function candidate(d, p) {
  const { slot, local, id, value } = d;
  const { boxes, guidePositions } = local.result.solution;
  const axis = horizontal(slot) ? 'x' : 'y';
  const coordinate = p[axis];
  const hit = Object.keys(boxes)
    .reverse()
    .find((k) => {
      const b = edges(boxes[k]);
      return k !== id && p.x >= b.left - 4 && p.x <= b.right + 4 && p.y >= b.top - 4 && p.y <= b.bottom + 4;
    });
  if (size(slot)) return hit && { kind: 'align', slot, peer: hit };
  const sides = axis === 'x' ? ['left', 'right'] : ['top', 'bottom'];
  const guide = local.group.guides?.find(
    (g) => g.axis === axis && Math.abs(coordinate - guidePositions[g.id]) <= 8,
  );
  const boundary = edges({ x: 0, y: 0, ...local.result.logical })[slot];
  const next = { ...value };
  delete next.to;
  delete next.edge;
  delete next.tie;
  delete next.clamp;
  if (guide) next.to = guide.id;
  else if (hit) {
    const b = edges(boxes[hit]);
    next.to = hit;
    next.edge = sides.sort((a, b2) => Math.abs(coordinate - b[a]) - Math.abs(coordinate - b[b2]))[0];
  } else if (Math.abs(coordinate - boundary) > 16) return;
  return { kind: 'connect', slot, value: next };
}

function Properties({ editor, slot, setSlot, run, toggleSizes = () => run(() => editor.toggleSizes()), prepare = (edit) => edit }) {
  const o = editor.overlay;
  if (!o) return <p>Select an element to edit its connections.</p>;
  const { group } = editor.local;
  const link = editor.inspect(slot);
  const v = link ?? {};
  const internal = size(slot);
  const alignment = group.items.find((i) => i.id === o.id)?.[slot === 'width' ? 'equalWidth' : 'equalHeight'];
  const axis = horizontal(slot) ? 'x' : 'y';
  const peers = group.items.filter((i) => i.id !== o.id);
  const item = group.items.find(i => i.id === o.id);
  const peer = editor.local.result.resolved.items.find(i => i.id === o.id)?.[slot]?.to ?? v.to;
  const mode = attachmentMode(v);
  const change = (value) => run(() => editor.apply(prepare({ kind: 'connect', slot, value })));
  const type = connectionType(link);
  const numeric = (label, key, defaultValue, min) => {
    const length = key === 'basis';
    const shown = length ? formatLength(defaultValue) : String(defaultValue);
    return (
      <label>
        {label}
        <input
          type="number"
          step="any"
          min={min}
          key={o.id + slot + key + defaultValue}
          defaultValue={shown}
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.currentTarget.blur();
            if (e.key === 'Escape') {
              e.currentTarget.value = shown;
              e.currentTarget.blur();
            }
          }}
          onBlur={(e) => {
            const input = e.currentTarget;
            const n = input.valueAsNumber;
            // Focusing a rounded value without editing it must keep the stored precision.
            if (!Number.isFinite(n) || n === defaultValue || n === Number(shown) || !change({ ...v, [key]: n }))
              input.value = shown;
            else if (length) input.value = formatLength(n);
          }}
        />
      </label>
    );
  };
  return (
    <div data-selection={o.id}>
      <div className="object">
        <strong>{o.id}</strong>
        <small>{o.target ? 'Element' : 'Guide'}</small>
      </div>
      <div className="slots">
        {o.slots.map((s) => (
          <button key={s} aria-pressed={slot === s} onClick={() => setSlot(s)}>
            {title(s)}
          </button>
        ))}
      </div>
      {!internal && (
        <label>
          Target
          <select
            value={link ? v.to ?? '' : '/'}
            onChange={(e) => {
              const { edge, to, tie, clamp, ...rest } = v;
              change(e.target.value ? { ...rest, to: e.target.value } : { basis: 'preferred', ...rest });
            }}
          >
            {!link && <option value="/" disabled>Choose target</option>}
            <option value="">Group boundary</option>
            {o.target && peers.map((i) => <option key={i.id}>{i.id}</option>)}
            {group.guides
              ?.filter((g) => g.id !== o.id && g.axis === axis)
              .map((g) => (
                <option key={g.id}>{g.id}</option>
              ))}
          </select>
        </label>
      )}
      {v.to && peers.some((i) => i.id === v.to) && (
        <label>
          Edge
          <select value={v.edge ?? opposite[slot]} onChange={(e) => change({ ...v, edge: e.target.value })}>
            {(axis === 'x' ? ['left', 'right'] : ['top', 'bottom']).map((s) => (
              <option key={s} value={s}>
                {title(s)}
              </option>
            ))}
          </select>
        </label>
      )}
      <label>
        Connection type
        <select
          value={type}
          onChange={(e) => {
            const next = e.target.value;
            if (next === 'fixed' && v.spring && typeof v.basis !== 'string') {
              run(() => editor.toggleSpring(slot));
              return;
            }
            const flexible = next.startsWith('spring');
            const mode = next.replace(/^spring-/, '');
            const { basis, preferredLength, spring, ...rest } = v;
            const sharedGap = !internal && basis === 'preferred' && group.marginUnit !== undefined
              ? group.marginUnit * (group.guides?.some(g => g.id === v.to) ? 1 : 2) : undefined;
            const fixed = typeof basis === 'number' ? basis : sharedGap ?? preferredLength ??
              (internal ? editor.local.result.solution.boxes[o.id][slot] : 0);
            change({
              ...rest,
              ...(mode !== 'spring' && { basis: mode === 'fixed' ? (flexible ? Math.max(0, fixed) : fixed) : mode }),
              ...(mode === 'preferred' && preferredLength !== undefined && { preferredLength }),
              ...(flexible && { spring: spring ?? 1 }),
            });
          }}
        >
          {!link && <option value="" disabled>Unspecified</option>}
          {Object.entries(connectionTypes).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
      </label>
      {(type === 'fixed' || type === 'spring-fixed') && numeric('Length', 'basis', v.basis ?? 0, internal ? 0 : v.spring ? 0 : undefined)}
      {v.spring && numeric('Weight', 'spring', v.spring, 0.01)}
      <label className="check">
        <input
          type="checkbox"
          checked={!!v.locked}
          onChange={(e) => change({ ...v, locked: e.target.checked })}
        />
        Drag lock
      </label>
      {!internal && item && peers.some(i => i.id === peer) && !clampOwner(item, slot) && (
        <div className="slots" role="group" aria-label="Peer connection options">
          {Object.entries(peerConnectionActions).map(([action, [label, , description]]) => {
            const disabled = action !== 'clamp' && !!v.edge && v.edge !== opposite[slot];
            return <button key={action} type="button" aria-pressed={mode === action} disabled={disabled}
              title={disabled ? 'Tie requires opposite edges' : description}
              onClick={() => change(setAttachment(v, mode === action ? 'none' : action))}>{label}</button>;
          })}
        </div>
      )}
      {internal && (
        <label>
          Match {slot} with
          <select
            value=""
            onChange={(ev) => run(() => editor.apply({ kind: 'align', slot, peer: ev.target.value }))}
          >
            <option value="" disabled>
              Choose a peer
            </option>
            {peers.map((i) => (
              <option key={i.id}>{i.id}</option>
            ))}
          </select>
        </label>
      )}
      {internal && alignment && (
        <label>
          Alignment
          <select
            value={alignment.align ?? 'stretch'}
            onChange={(ev) =>
              run(() => editor.apply({ kind: 'justify', slot, align: ev.target.value || undefined }))
            }
          >
            {['stretch', 'start', 'center', 'end'].map((a) => (
              <option key={a} value={a}>
                {title(a)}
              </option>
            ))}
            <option value="">Leave alignment group</option>
          </select>
        </label>
      )}
      {o.target && (
        <button className="secondary" onClick={toggleSizes}>
          {o.slots.length === 6 ? 'Hide' : 'Show'} size connections
        </button>
      )}
      {o.aligned.length > 0 && <p>Aligned with {o.aligned.filter((i) => i !== o.id).join(', ')}</p>}
    </div>
  );
}

export { Overlay, Properties, candidate };
