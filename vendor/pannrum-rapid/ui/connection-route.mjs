export const connectionDiamond = 'M-4 0L0-4 4 0 0 4Z';
export const connectionDoubleDiamond = 'M-6 0L0-6 6 0 0 6Z M-2.5 0L0-2.5 2.5 0 0 2.5Z';

// Felix SmartSpring measures the gap in the direction the source edge faces.
// Scale its clearances to screen pixels so the turn stays legible at any zoom.
export function routePeerConnection(slot, source, target, targetEdge, unit) {
  const vertical = slot === 'top' || slot === 'bottom';
  const direction = slot === 'left' || slot === 'top' ? -1 : 1;
  const axis = vertical ? 'y' : 'x';
  const cross = vertical ? 'x' : 'y';
  const axisSize = vertical ? 'height' : 'width';
  const crossSize = vertical ? 'width' : 'height';
  const edgePosition = (rect, side) => rect[axis] + (side === 'right' || side === 'bottom' ? rect[axisSize] : 0);
  const point = (a, b) => vertical ? [b, a] : [a, b];
  const startEdge = edgePosition(source, slot);
  const endEdge = edgePosition(target, targetEdge);
  const startMin = source[cross];
  const startMax = startMin + source[crossSize];
  const middle = (startMin + startMax) / 2;
  const endMin = target[cross];
  const endMax = endMin + target[crossSize];
  const nearest = across => Math.max(endMin, Math.min(endMax, across));
  const start = point(startEdge, middle);
  const near = 11 * unit;
  const clearance = 15 * unit;

  if ((endEdge - startEdge) * direction > near) {
    const bend = point(endEdge, middle);
    const attachment = nearest(middle);
    return {
      line: [...start, ...bend],
      route: attachment === middle ? undefined : [bend, point(endEdge, attachment)],
    };
  }

  const turn = startEdge + 2 * near * direction;
  const bend = point(turn, middle);
  const endMiddle = (endMin + endMax) / 2;
  const towardsMax = middle < endMiddle;
  const gap = towardsMax ? endMin - middle : middle - endMax;
  const across = gap > clearance ? endMiddle : towardsMax ? startMax + clearance : startMin - clearance;
  const attachment = nearest(across);
  const route = [bend, point(turn, across), point(endEdge, across)];
  if (attachment !== across) route.push(point(endEdge, attachment));
  return { line: [...start, ...bend], route };
}

// Felix SmartSpring.updateDrag bends from the pointer onto the selected edge.
export function dragConnectionCurve(slot, pointer, edge, min, max, unit) {
  const vertical = slot === 'top' || slot === 'bottom';
  const along = vertical ? pointer.y : pointer.x;
  const across = vertical ? pointer.x : pointer.y;
  const attachment = Math.max(min, Math.min(max, across));
  const bend = Math.min(across, max) - 27 * unit;
  const point = (a, b) => vertical ? `${b} ${a}` : `${a} ${b}`;
  return `M${point(along, across)}C${point((2 * along + edge) / 3, bend)} ${point((along + 2 * edge) / 3, bend)} ${point(edge, attachment)}`;
}
