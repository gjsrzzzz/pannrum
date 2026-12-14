import React, { useLayoutEffect, useRef } from 'react';
import { FlatButton, useCommandActivation } from './ribbon.jsx';
import { clamp } from './model.mjs';

export function SelectionToolbar({ stage, canvas, box, origin, layoutWidth, layoutHeight,
  cssWidth, cssHeight, viewport, large, revealed, actions }) {
  const toolbar = useRef(null);
  const activation = useCommandActivation();
  const { X, Y, Right, Bottom } = box;
  useLayoutEffect(() => {
    const pane = stage.current;
    const element = toolbar.current;
    function place() {
      const view = pane.getBoundingClientRect();
      const artwork = canvas.current.getBoundingClientRect();
      const scaleX = artwork.width / layoutWidth;
      const scaleY = artwork.height / layoutHeight;
      const left = artwork.left - view.left + (X + origin.X) * scaleX;
      const right = artwork.left - view.left + (Right + origin.X) * scaleX;
      const top = artwork.top - view.top + (Y + origin.Y) * scaleY;
      const bottom = artwork.top - view.top + (Bottom + origin.Y) * scaleY;
      const visible = right >= 0 && bottom >= 0 && left <= pane.clientWidth && top <= pane.clientHeight;
      element.dataset.inView = String(visible);
      if (!visible) return;
      const gap = 6;
      const above = top - element.offsetHeight - (large ? 49 : 30);
      element.style.left = clamp(right - element.offsetWidth, gap,
        Math.max(gap, pane.clientWidth - element.offsetWidth - gap)) + 'px';
      element.style.top = clamp(above >= gap ? above : bottom + 10, gap,
        Math.max(gap, pane.clientHeight - element.offsetHeight - gap)) + 'px';
    }
    place();
    const observer = new ResizeObserver(place);
    observer.observe(element);
    pane.addEventListener('scroll', place);
    return () => {
      pane.removeEventListener('scroll', place);
      observer.disconnect();
    };
  }, [X, Y, Right, Bottom, origin.X, origin.Y, stage, canvas, layoutWidth, layoutHeight,
    cssWidth, cssHeight, viewport.width, viewport.height, large]);

  return <div ref={toolbar} className="selection-toolbar" role="group" aria-label="Selection actions"
    data-revealed={revealed}>
    {actions.map(({ label, icon, run, caption }) =>
      <FlatButton key={icon === 'ungroup' ? 'group' : icon} icon={icon} aria-label={label} title={label} {...activation(run, true)}>
        {caption}
      </FlatButton>)}
  </div>;
}
