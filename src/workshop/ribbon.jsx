import React, { useId, useLayoutEffect, useRef, useState } from 'react';

const artwork = {
  text: ['M5 8V5h14v3M12 5v14m-4 0h8', 'M3 14h4m-2-2v4'],
  crop: ['M7 3v14h14M3 7h14v14', 'M11 13l5-5'],
  templates: ['M4 4h16v16H4zM4 9h16m-9 0v11', 'M13.5 16l2-2.5 2 2.5'],
  draw: ['M5 16c2-3 4 2 6 0m-5-3L16 3l5 5-10 10-5 1zM14 5l5 5', 'M4 21h13'],
  fill: ['M4 8h16v12H4zM7 8V5h10v3', 'M5 15c3 0 4-3 7-3 2 0 3 2 7 2v5H5z'],
  edge: ['M19 16v4h-4M9 20H5v-4M5 8V4h4m6 0h4v4', 'M8 15l4-6 4 6'],
  retouch: ['M4 4h16v16H4zM4 17l5-6 4 4 3-3 4 5', 'M15 5v5m-2.5-2.5h5'],
  effects: ['M3 10l8-6 8 6-8 6zM4 15l7 5 7-5', 'M20 2v6m-3-3h6'],
  web: ['M3 5h18v14H3zM3 9h18', 'M9 16l3-4 3 4m-3-4v5'],
  output: ['M12 3v11m-4-4 4 4 4-4M5 14v6h14v-6', 'M8 17h8']
};

function RibbonIcon({ name }) {
  const [outline, accent] = artwork[name];
  return <svg className="ribbon-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
    <path d={outline} />
    <path className="ribbon-icon-accent" d={accent} />
  </svg>;
}

export function Ribbon({ groups, disabled }) {
  const [active, setActive] = useState(null);
  const id = useId();
  const root = useRef(null), popup = useRef(null), trigger = useRef(null);
  const group = groups.find(item => item.id === active);

  useLayoutEffect(() => {
    if (!active) return;
    const place = () => {
      const bounds = root.current.getBoundingClientRect();
      const offset = trigger.current.getBoundingClientRect().left - bounds.left;
      popup.current.style.insetInlineStart = Math.max(4, Math.min(offset, bounds.width - popup.current.offsetWidth - 4)) + 'px';
    };
    const dismiss = event => { if (!root.current?.contains(event.target)) setActive(null); };
    const strip = root.current.querySelector('.ribbon-strip');
    place();
    popup.current.querySelector('button:not(:disabled)')?.focus({ preventScroll: true });
    strip.addEventListener('scroll', place);
    window.addEventListener('resize', place);
    document.addEventListener('pointerdown', dismiss);
    return () => {
      strip.removeEventListener('scroll', place);
      window.removeEventListener('resize', place);
      document.removeEventListener('pointerdown', dismiss);
    };
  }, [active]);

  function keyboard(event) {
    if (event.key === 'Escape' && active) {
      event.preventDefault();
      event.stopPropagation();
      setActive(null);
      trigger.current?.focus();
    } else if (['ArrowLeft', 'ArrowRight'].includes(event.key) && event.target.classList.contains('ribbon-button')) {
      const buttons = [...root.current.querySelectorAll('.ribbon-button:not(:disabled)')];
      const next = buttons.indexOf(event.target) + (event.key === 'ArrowLeft' ? -1 : 1);
      event.preventDefault();
      event.stopPropagation();
      setActive(null);
      buttons[(next + buttons.length) % buttons.length]?.focus();
    }
  }

  return <div ref={root} className="ribbon" role="region" aria-label="Editing ribbon" onKeyDown={keyboard}
    onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setActive(null); }}>
    <div className="ribbon-strip">
      {groups.map(item => <button key={item.id} type="button" className="ribbon-button" disabled={disabled}
        title={item.label} aria-expanded={active === item.id} aria-controls={active === item.id ? id : undefined}
        onClick={event => { trigger.current = event.currentTarget; setActive(active === item.id ? null : item.id); }}>
        <RibbonIcon name={item.id} /><span>{item.label}</span>
      </button>)}
    </div>
    {group && <div ref={popup} id={id} className="menu-popup ribbon-popup" role="group" aria-label={group.label + ' commands'}>
      {group.actions.map(({ label, run, unavailable }) => <button key={label} type="button" disabled={Boolean(unavailable)}
        title={unavailable || undefined} onClick={() => { trigger.current?.focus(); setActive(null); run(); }}>{label}</button>)}
    </div>}
  </div>;
}
