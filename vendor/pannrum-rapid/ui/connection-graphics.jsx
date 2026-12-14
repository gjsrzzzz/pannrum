import React from 'react';
import { connectionDiamond, connectionDoubleDiamond } from './connection-route.mjs';

const outbound = { left: 180, right: 0, top: -90, bottom: 90, width: 0, height: 90 };
const diagramColors = { unspecified: '#596d78', fixed: '#4338a0', preferred: '#00766c', minimum: '#965000' };
const routeColor = '#a92c84';

export function ConnectionDragGuide({ path, attached }) {
  return (
    <g fill="none" strokeLinecap="round" pointerEvents="none">
      <path d={path} stroke="white" opacity=".88" strokeWidth="5" vectorEffect="non-scaling-stroke" />
      <path data-connection-drag-guide={attached ? 'target' : 'free'} d={path} stroke={routeColor} strokeWidth="2.5"
        strokeDasharray={attached ? undefined : '4 4'} vectorEffect="non-scaling-stroke" />
    </g>
  );
}

function coilPath(start, end) {
  const count = Math.max(1, Math.min(24, Math.round((end - start) / 9)));
  const step = (end - start) / (count * 2);
  return [
    'M',
    start,
    0,
    ...Array.from({ length: count * 2 - 1 }, (_, i) => [
      'L',
      start + (i + 1) * step,
      (i % 2 ? 1 : -1) * 3.2,
    ]).flat(),
    'L',
    end,
    0,
  ].join(' ');
}

function Strut({ length, basis }) {
  const inset = Math.min(4, length / 4);
  if (basis === 'preferred')
    return (
      <path
        d={
          'M0 0L' +
          inset +
          ' -3H' +
          (length - inset) +
          'L' +
          length +
          ' 0 ' +
          (length - inset) +
          ' 3H' +
          inset +
          'Z'
        }
        className="connection-strut"
        fill="#fff"
      />
    );
  if (basis === 'minimum')
    return (
      <path
        d={'M0 -3H' + length + 'L' + (length - inset) + ' 0 ' + length + ' 3H0L' + inset + ' 0Z'}
        className="connection-strut"
        fill="#fff"
      />
    );
  return <rect className="connection-strut" y="-2.5" width={length} height="5" rx="1.25" fill="#fff" />;
}

function Diamond({ x, end, marker = 'tie' }) {
  const filled = marker === 'clamp';
  return <path d={marker === 'clamp-tie' ? connectionDoubleDiamond : connectionDiamond}
    transform={`translate(${x} 0)`} data-connection-diamond={end} data-marker={marker}
    fill={filled ? 'currentColor' : '#fff'} stroke={filled ? '#fff' : 'currentColor'} />;
}

function EndMark({ x, target, link, mirrored }) {
  if (link?.tie || link?.clamp)
    return <Diamond x={x} end="target" marker={!mirrored && link.clamp ? link.tie ? 'clamp-tie' : 'clamp' : 'tie'} />;
  if (target === 'peer')
    return (
      <path
        data-marker="one-way"
        d="M-4 -3L1 0l-5 3Z"
        transform={'translate(' + x + ' 0)'}
        fill="currentColor"
      />
    );
  if (target === 'guide') return <circle data-marker="guide" cx={x} r="3" fill="#fff" />;
  if (target === 'boundary') return <path d={'M' + x + ' -4v8'} />;
  return null;
}

function ConnectionRoute({ points, target, link, unit, large, mirrored }) {
  const path = points.map(([x, y], index) => `${index ? 'L' : 'M'}${x} ${y}`).join(' ');
  const [x, y] = points.at(-1);
  const [previousX, previousY] = points.at(-2);
  const angle = Math.atan2(y - previousY, x - previousX) * 180 / Math.PI;
  return (
    <g fill="none" color={routeColor} strokeLinecap="round" strokeLinejoin="round">
      <path d={path} stroke="white" opacity=".86" strokeWidth="4.5"
        vectorEffect="non-scaling-stroke" pointerEvents="none" />
      <path data-connection-route="" d={path} stroke="currentColor" strokeWidth="1.7"
        vectorEffect="non-scaling-stroke" pointerEvents="none" />
      <path d={path} stroke="transparent" strokeWidth={large ? 18 : 10}
        vectorEffect="non-scaling-stroke" pointerEvents="stroke" />
      <g data-route-end="" transform={`translate(${x} ${y}) rotate(${angle}) scale(${unit})`}
        stroke="currentColor" strokeWidth="1.5" pointerEvents="none">
        <EndMark x={0} target={target} link={link} mirrored={mirrored} />
      </g>
    </g>
  );
}

export function ConnectionGraphic({ slot, line, link, unit, large, target, route, outward, depth, hitPath, mirrored }) {
  const [x1, y1, x2, y2] = line;
  const logicalLength = Math.hypot(x2 - x1, y2 - y1);
  const dimension = outward !== undefined;
  // An unspecified edge has no authored target. The dimension tracks still
  // span the selected item so its width and height are easy to distinguish.
  const length = dimension ? logicalLength / unit : link ? Math.max(10, logicalLength / unit) : 14;
  const angle = logicalLength ? (Math.atan2(y2 - y1, x2 - x1) * 180) / Math.PI : outbound[slot];
  const basis = !link ? 'unspecified' : typeof link.basis === 'string' ? link.basis : 'fixed';
  const spring = !!link?.spring;
  const strut = !!link && (!spring || !!link.basis);
  const inset = strut ? Math.min(8, length / 5) : 0;
  // Put most of the rim's hit area outside the member to leave room to drag it from the centre.
  const outerHit = large ? 17 : 8;
  const innerHit = dimension ? Math.min(large ? 7 : 4, depth / unit / 4) : 0;
  // The edge link's hit area starts past the rim where the two meet.
  const edgeHitStart = Math.min(3, length / 4);

  return (
    <>
      {route && <ConnectionRoute points={route} target={target} link={link} unit={unit} large={large} mirrored={mirrored} />}
      <g
        data-basis={basis}
        data-spring={spring}
        color={diagramColors[basis]}
        transform={'translate(' + x1 + ' ' + y1 + ') rotate(' + angle + ') scale(' + unit + ')'}
      >
        {dimension ? (
          <rect data-hit="" y={outward < 0 ? -outerHit : -innerHit}
            width={length} height={outerHit + innerHit} fill="transparent" />
        ) : (
          <path
            data-hit=""
            d={hitPath ?? `M${edgeHitStart} 0H${length + Math.min(5, length / 3)}`}
            fill="none"
            stroke="transparent"
            strokeWidth={outerHit * 2}
            strokeLinecap="butt"
            pointerEvents="stroke"
          />
        )}
        <rect className="connection-highlight" y="-5" width={length} height="10" rx="2"
          fill="#86dfc3" pointerEvents="none" />
        <g
          className="connection-glyph"
          stroke="currentColor"
          strokeWidth="1.55"
          fill="none"
          strokeLinecap="round"
          strokeLinejoin="round"
          pointerEvents="none"
        >
          <path className="connection-halo" d={'M0 0H' + length} stroke="#fff" strokeWidth="5" opacity=".87" />
          {dimension && (
            <path d={'M0 -4v8M' + length + ' -4v8'} strokeWidth="2" />
          )}
          {!link && <path d={'M0 0H' + length} strokeDasharray="2 4" />}
          {strut && <Strut length={length} basis={basis} />}
          {spring && <path className="connection-coil" d={coilPath(inset, length - inset)} />}
          {link?.tie && <Diamond x={0} end="source" marker={mirrored && link.clamp ? 'clamp-tie' : 'tie'} />}
          {link && !route && <EndMark x={length} target={target} link={link} mirrored={mirrored} />}
          {link?.locked && (
            <g data-marker="lock" transform={'translate(' + length / 2 + ' 0)'}>
              <rect x="-4.25" y="-1.5" width="8.5" height="6" rx="1.5" fill="#fff" />
              <path d="M-2.4 -1.5v-1.4a2.4 2.4 0 0 1 4.8 0v1.4" />
            </g>
          )}
        </g>
      </g>
    </>
  );
}
