import React, { useLayoutEffect, useState } from 'react';

const ticks = Array.from({ length: 21 }, (_, index) => index * 16);
const pixels = value => Number.isFinite(value) ? `${Math.round(value)} px` : 'Unavailable';

export function LayoutMeasurements({ context, stage, close }) {
  const [viewport, setViewport] = useState(null);
  useLayoutEffect(() => {
    const element = stage.current;
    const visual = window.visualViewport;
    const measure = () => {
      const frame = document.documentElement;
      const legacy = window.openai?.safeArea;
      setViewport({
        width: frame.clientWidth,
        height: frame.clientHeight,
        visibleHeight: visual?.height,
        canvasBottom: frame.clientHeight - element?.getBoundingClientRect().bottom,
        legacyBottom: legacy?.insets?.bottom ?? legacy?.bottom,
      });
    };
    const size = new ResizeObserver(measure);
    if (element) size.observe(element);
    window.addEventListener('resize', measure);
    window.addEventListener('openai:set_globals', measure);
    visual?.addEventListener('resize', measure);
    measure();
    return () => {
      size.disconnect();
      window.removeEventListener('resize', measure);
      window.removeEventListener('openai:set_globals', measure);
      visual?.removeEventListener('resize', measure);
    };
  }, [stage]);

  const dimensions = context?.containerDimensions;
  return <aside className="layout-measurements" aria-label="Full view layout measurements">
    <div className="layout-measurements-panel">
      <strong>Full view measurements</strong>
      <div>Frame: {viewport ? `${viewport.width} × ${viewport.height} px` : 'Measuring'}</div>
      <div>{dimensions?.height == null ? 'Host height limit' : 'Host height'}: {pixels(dimensions?.height ?? dimensions?.maxHeight)}</div>
      <div>Visible viewport height: {pixels(viewport?.visibleHeight)}</div>
      <div>MCP bottom inset: {pixels(context?.safeAreaInsets?.bottom)}</div>
      <div>ChatGPT bottom inset: {pixels(viewport?.legacyBottom)}</div>
      <div>Canvas viewport above frame bottom: {pixels(viewport?.canvasBottom)}</div>
      <p>Include the chat bar and ruler in the screenshot.</p>
      <button type="button" onClick={close}>Close measurements</button>
    </div>
    <div className="layout-measurements-ruler" aria-hidden="true">
      {ticks.map(tick => <span key={tick} style={{ bottom: tick }}>{tick}</span>)}
    </div>
  </aside>;
}
