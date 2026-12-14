import { clamp, inversePoint, maxSide } from './model.mjs';
import { bounds, localToWorld, rotateLayers, scaleLayers } from './workspace.mjs';
import {rapidFrame} from './rapid.mjs';

const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
const edges = [[0, -1], [1, 0], [0, 1], [-1, 0]];
const axes = ['ew-resize', 'nwse-resize', 'ns-resize', 'nesw-resize'];

export function selectionFrame(layers, indices) {
  const rapid=rapidFrame(layers,indices);
  if(rapid)return rapid;
  const targets = indices.map(index => layers[index]).filter(layer => layer?.Visible);
  if (!targets.length) return null;
  if (indices.length === 1) {
    const layer = targets[0];
    return { ...layer, Transform: { ...layer.Transform, FlipX: false, FlipY: false }, multiple: false };
  }
  const box = bounds(targets);
  return { X: box.X, Y: box.Y, Width: box.Right - box.X, Height: box.Bottom - box.Y,
    Angle: 0, Transform: { Shear: 0, FlipX: false, FlipY: false }, multiple: true };
}

export const transformHandleRadius = pointerType => pointerType === 'touch' ? 22 : pointerType === 'pen' ? 14 : 7;

export function selectionHandles(frame, scale, large = false) {
  const angle = frame.Angle * Math.PI / 180;
  const top = localToWorld(frame, { X: .5, Y: 0 });
  const rotationOffset = (large ? 38 : 20) / scale;
  const rotation = { X: top.X + Math.sin(angle) * rotationOffset, Y: top.Y - Math.cos(angle) * rotationOffset,
    type: 'Rotate', cursor: 'rotate' };
  const handles = (frame.multiple && !frame.rapid ? corners : [...corners, ...edges]).map(([x, y]) => {
    const direction = angle + Math.atan2(y, x + y * Math.tan(frame.Transform.Shear * Math.PI / 180));
    const axis = (Math.round(direction / (Math.PI / 4)) + 12) % 4;
    return { ...localToWorld(frame, { X: (x + 1) / 2, Y: (y + 1) / 2 }), x, y, type: 'Resize', cursor: axes[axis] };
  });
  return { corners: handles.slice(0, 4), handles: [...handles, rotation], top, rotation };
}

export function resizeSelection(layers, indices, frame, handle, start, point, centered) {
  const from = inversePoint(frame, start), at = inversePoint(frame, point);
  const amount = centered ? 2 : 1;
  const dx = handle.x * (at.X - from.X) * amount, dy = handle.y * (at.Y - from.Y) * amount;
  let width = clamp(frame.Width + dx, 1, maxSide), height = clamp(frame.Height + dy, 1, maxSide);
  if (handle.x && handle.y) {
    const raw = 1 + (dx * frame.Width + dy * frame.Height) / (frame.Width ** 2 + frame.Height ** 2);
    const targets = indices.map(index => layers[index]);
    const minimum = Math.max(...targets.map(item => 1 / Math.min(item.Width, item.Height)));
    const maximum = Math.min(...targets.map(item => maxSide / Math.max(item.Width, item.Height)));
    const ratio = clamp(raw, minimum, maximum);
    width = frame.Width * ratio;
    height = frame.Height * ratio;
  }
  const target = centered ? { X: .5, Y: .5 } : { X: (1 - handle.x) / 2, Y: (1 - handle.y) / 2 };
  const anchor = localToWorld(frame, target);
  if (frame.multiple) {
    return layers.map((item, index) => indices.includes(index) ? limitPosition(
      scaleLayers([item], width / frame.Width, height / frame.Height, anchor.X, anchor.Y)[0]) : item);
  }
  const [next] = scaleLayers([layers[indices[0]]], width / frame.Width, height / frame.Height,
    frame.X, frame.Y);
  const shifted = localToWorld({ ...frame, Width: width, Height: height }, target);
  return layers.map((item, index) => index === indices[0] ?
    limitPosition({ ...next, X: next.X + anchor.X - shifted.X, Y: next.Y + anchor.Y - shifted.Y }) : item);
}

function limitPosition(layer) {
  return { ...layer, X: clamp(layer.X, -32768, 32768), Y: clamp(layer.Y, -32768, 32768) };
}

export function rotateSelection(layers, indices, frame, start, point) {
  const cx = frame.X + frame.Width / 2, cy = frame.Y + frame.Height / 2;
  const delta = (Math.atan2(point.Y - cy, point.X - cx) - Math.atan2(start.Y - cy, start.X - cx)) * 180 / Math.PI;
  if (frame.multiple) return rotateLayers(layers, indices, delta, { X: cx, Y: cy });
  return layers.map((item, i) => i === indices[0] ? { ...item, Angle: (item.Angle + delta) % 360 } : item);
}
