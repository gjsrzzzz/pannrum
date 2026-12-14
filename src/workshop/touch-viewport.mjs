import { useEffect, useLayoutEffect, useRef } from 'react';

function measure(contacts) {
  const [a, b] = contacts.values();
  return {
    x: (a.clientX + b.clientX) / 2,
    y: (a.clientY + b.clientY) / 2,
    distance: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY),
  };
}

export function useTouchViewport({ stage, canvas, scale, zoom, padded, setView, cancelEdit }) {
  const contacts = useRef(new Map());
  const pinch = useRef(null);
  const suppressed = useRef(false);
  const offset = useRef(null);

  function placeArtwork() {
    if (!offset.current) return;
    const { midpoint, x, y } = offset.current;
    offset.current = null;
    const pane = stage.current;
    const rect = canvas.current.getBoundingClientRect();
    pane.scrollTo(
      pane.scrollLeft + rect.left + x * rect.width - midpoint.x,
      pane.scrollTop + rect.top + y * rect.height - midpoint.y,
    );
  }
  useLayoutEffect(placeArtwork);

  function reset() {
    const ids = [...contacts.current.keys()];
    contacts.current.clear();
    pinch.current = null;
    suppressed.current = false;
    offset.current = null;
    for (const id of ids) {
      if (stage.current?.hasPointerCapture(id)) stage.current.releasePointerCapture(id);
    }
  }
  useEffect(() => {
    function visibility() { if (document.hidden) reset(); }
    window.addEventListener('blur', reset);
    document.addEventListener('visibilitychange', visibility);
    return () => {
      window.removeEventListener('blur', reset);
      document.removeEventListener('visibilitychange', visibility);
    };
  }, []);

  function down(event) {
    if (event.pointerType !== 'touch') return;
    const points = contacts.current;
    points.set(event.pointerId, { clientX: event.clientX, clientY: event.clientY });
    if (points.size === 2 && !suppressed.current) {
      const midpoint = measure(points);
      const rect = canvas.current.getBoundingClientRect();
      cancelEdit();
      pinch.current = {
        ids: [...points.keys()],
        distance: Math.max(1, midpoint.distance),
        x: (midpoint.x - rect.left) / rect.width,
        y: (midpoint.y - rect.top) / rect.height,
        scale,
      };
      suppressed.current = true;
      for (const id of points.keys()) stage.current.setPointerCapture(id);
    }
    if (suppressed.current) {
      stage.current.setPointerCapture(event.pointerId);
      event.preventDefault();
      event.stopPropagation();
    }
  }

  function move(event) {
    const points = contacts.current;
    if (event.pointerType !== 'touch' || !points.has(event.pointerId)) return;
    points.set(event.pointerId, { clientX: event.clientX, clientY: event.clientY });
    if (!suppressed.current) return;
    event.stopPropagation();
    const gesture = pinch.current;
    if (!gesture?.ids.includes(event.pointerId)) return;
    const midpoint = measure(points);
    const nextZoom = Math.max(.01, Math.min(2, gesture.scale * midpoint.distance / gesture.distance));
    offset.current = { midpoint, x: gesture.x, y: gesture.y };
    setView(nextZoom);
    if (padded && nextZoom === zoom) placeArtwork();
  }

  function end(event) {
    if (event.pointerType !== 'touch' || !contacts.current.delete(event.pointerId)) return;
    if (!suppressed.current) return;
    event.stopPropagation();
    if (pinch.current?.ids.includes(event.pointerId)) pinch.current = null;
    if (!contacts.current.size) suppressed.current = false;
  }

  return {
    reset,
    events: {
      onPointerDownCapture: down,
      onPointerMoveCapture: move,
      onPointerUpCapture: end,
      onPointerCancelCapture: end,
      onLostPointerCapture: event => { if (event.target === stage.current) end(event); },
    },
  };
}
