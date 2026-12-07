import React, { useLayoutEffect, useRef, useState } from 'react';
import { clamp } from './model.mjs';
import { cssColor } from './render.mjs';
import { FlatButton } from './ribbon.jsx';

const swatches = [
  '#000000', '#374151', '#6B7280', '#A3A3A3', '#D4D4D4', '#FFFFFF',
  '#DC2626', '#EA580C', '#F59E0B', '#FDE047', '#65A30D', '#16A34A',
  '#26726D', '#06B6D4', '#2563EB', '#4338CA', '#9333EA', '#DB2777',
  '#172D32', '#A8E8CF', '#FFF0CF', '#E9AC75', '#DC695F', '#4F84A7'
];

const normaliseHex = (value, alpha = true) => {
  const hex = value.trim().replace(/^#/, '');
  return (/^[0-9a-f]{6}$/i.test(hex) || (alpha && /^[0-9a-f]{8}$/i.test(hex))) ? '#' + hex.toUpperCase() : null;
};
const byte = value => Math.round(clamp(value, 0, 255)).toString(16).padStart(2, '0').toUpperCase();
const fromRgb = (rgb, alpha) => '#' + (alpha === 255 ? '' : byte(alpha)) + rgb.map(byte).join('');
function readColour(hex, previousHue = 0) {
  const text = hex.slice(-6);
  const rgb = [0, 2, 4].map(index => parseInt(text.slice(index, index + 2), 16));
  const [r, g, b] = rgb.map(channel => channel / 255);
  const v = Math.max(r, g, b);
  const delta = v - Math.min(r, g, b);
  const hue = delta ? (v === r ? (g - b) / delta : v === g ? 2 + (b - r) / delta : 4 + (r - g) / delta) * 60 : previousHue;
  return { hue: (hue + 360) % 360, saturation: v ? delta / v : 0, brightness: v,
    alpha: hex.length === 9 ? parseInt(hex.slice(1, 3), 16) : 255 };
}
function toRgb({ hue, saturation, brightness }) {
  return [5, 3, 1].map(offset => {
    const k = (offset + hue / 60) % 6;
    return Math.round(255 * brightness * (1 - saturation * Math.max(0, Math.min(k, 4 - k, 1))));
  });
}

const palettes = new Map();
function loadColours(key, limit) {
  if (palettes.has(key)) return palettes.get(key);
  try {
    const saved = JSON.parse(localStorage.getItem(key) || '[]');
    return Array.isArray(saved) ? saved.filter(value => typeof value === 'string').map(value => normaliseHex(value)).filter(Boolean).slice(0, limit) : [];
  } catch { return []; }
}
function saveColours(key, values) {
  palettes.set(key, values);
  try { localStorage.setItem(key, JSON.stringify(values)); } catch { /* Sandboxed cards keep their swatches in memory. */ }
}

function ColourChip({ value }) {
  return <span aria-hidden="true" className={'colour-chip' + (value ? '' : ' colour-none')}>
    {value && <span style={{ background: cssColor(value) }} />}
  </span>;
}

export function ColourField({ label, value, onChange, optional, compact, alpha = true }) {
  const [open, setOpen] = useState(false);
  return <div className={compact ? 'colour-field' : 'colour-field field'}>
    {!compact && <span aria-hidden="true">{label}</span>}
    <FlatButton className="colour-field-button" aria-label={label} aria-haspopup="dialog" aria-expanded={open}
      title={label + ' · ' + (value || 'None')} onClick={() => setOpen(true)}>
      <ColourChip value={value} />{!compact && <span>{value || 'None'}</span>}
    </FlatButton>
    {open && <ColourChooser title={label} value={value} optional={optional} alpha={alpha}
      close={() => setOpen(false)} apply={next => { onChange(next); setOpen(false); }} />}
  </div>;
}

export function ColourChooser({ title = 'Palette', value, apply, close, sample, optional, alpha = true }) {
  const [hex, setHex] = useState(() => (value ? (alpha ? value : '#' + value.slice(-6)) : '#000000').toUpperCase());
  const [colour, setColour] = useState(() => readColour(hex));
  const [recent] = useState(() => loadColours('workshop-colors', 8));
  const [custom, setCustom] = useState(() => loadColours('workshop-custom-colors', 24));
  const [error, setError] = useState('');
  const dialog = useRef(null);
  const valid = normaliseHex(hex, alpha);
  const rgb = toRgb(colour);

  useLayoutEffect(() => {
    const panel = dialog.current;
    const workspace = panel.closest('.workshop');
    panel.showModal();
    // An embedded host can scroll or clip the iframe even when its document viewport is larger.
    const bounds = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return;
      const { top, height } = entry.intersectionRect;
      panel.style.setProperty('--colour-centre', top + height / 2 + 'px');
      panel.style.setProperty('--colour-available', height + 'px');
    }, { threshold: [0, .1, .25, .5, .75, .9, 1] });
    // A scroll can move the clipped region without changing how much of the workspace is visible.
    const visibility = new IntersectionObserver(([entry]) => {
      if (entry.intersectionRatio >= .99) return;
      bounds.unobserve(workspace);
      bounds.observe(workspace);
    }, { threshold: [0, .25, .5, .75, .95, 1] });
    bounds.observe(workspace);
    visibility.observe(panel);
    return () => { visibility.disconnect(); bounds.disconnect(); panel.close(); };
  }, []);

  function choose(value) {
    const next = alpha ? value : '#' + value.slice(-6);
    setHex(next);
    setColour(previous => readColour(next, previous.hue));
  }
  function tune(changes) {
    const next = { ...colour, ...changes };
    setColour(next);
    setHex(fromRgb(toRgb(next), next.alpha));
  }
  function pickPosition(event) {
    const { left, top, width, height } = event.currentTarget.getBoundingClientRect();
    tune({ saturation: clamp((event.clientX - left) / width, 0, 1),
      brightness: clamp(1 - (event.clientY - top) / height, 0, 1) });
  }
  function confirm() {
    if (!valid) return;
    saveColours('workshop-colors', [valid, ...loadColours('workshop-colors', 8).filter(item => item !== valid)].slice(0, 8));
    apply(valid);
  }
  function updateCustom(values) {
    setCustom(values);
    saveColours('workshop-custom-colors', values);
  }

  const palette = [...new Set([...recent, ...custom, ...swatches])].filter(item => alpha || item.length === 7);
  return <dialog ref={dialog} className="file-dialog colour-chooser" aria-label={title} onCancel={event => {
    event.preventDefault();
    close();
  }} onKeyDown={event => {
    event.stopPropagation();
    if (event.key === 'Enter' && event.target.tagName === 'INPUT' && event.target.type !== 'file') {
      event.preventDefault();
      confirm();
    }
  }}>
    <h2>{title}</h2>
    <div className="colour-body">
      <div className="colour-plane" aria-hidden="true" style={{ '--hue': colour.hue + 'deg' }} onPointerDown={event => {
        if (event.button !== 0) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        pickPosition(event);
      }} onPointerMove={event => {
        if (event.currentTarget.hasPointerCapture(event.pointerId)) pickPosition(event);
      }}>
        <span style={{ left: colour.saturation * 100 + '%', top: (1 - colour.brightness) * 100 + '%' }} />
      </div>
      <label className="colour-slider">Hue<input type="range" min="0" max="359" value={Math.round(colour.hue) % 360}
        onChange={event => tune({ hue: Number(event.target.value) })} /></label>
      <div className="colour-values">
        <ColourChip value={valid || fromRgb(rgb, colour.alpha)} />
        <label className="field">Hex colour<input value={hex} maxLength={alpha ? 9 : 7} autoFocus
          spellCheck={false} aria-invalid={!valid} onChange={event => {
            const entered = event.target.value;
            setHex(entered);
            const next = normaliseHex(entered, alpha);
            if (next) setColour(previous => readColour(next, previous.hue));
          }} /></label>
        {alpha && <label className="field">Opacity (%)<input type="number" min="0" max="100"
          value={Math.round(colour.alpha / 255 * 100)} onChange={event => tune({ alpha: Math.round(255 * clamp(+event.target.value, 0, 100) / 100) })} /></label>}
      </div>
      {!valid && <p role="status">Enter {alpha ? '#RRGGBB or #AARRGGBB' : '#RRGGBB'}.</p>}
      <div className="colour-swatches" role="group" aria-label="Colour swatches">
        {palette.map(item => <button type="button" key={item} title={item} aria-label={'Use ' + item}
          aria-pressed={item === valid} onClick={() => choose(item)}><ColourChip value={item} /></button>)}
      </div>
      <details><summary>RGB and HSV</summary>
        <div className="colour-channels">
          {['Red', 'Green', 'Blue'].map((channel, index) => <label className="field" key={channel}>{channel}
            <input type="number" min="0" max="255" value={rgb[index]} onChange={event =>
              choose(fromRgb(rgb.map((item, i) => i === index ? +event.target.value : item), colour.alpha))} />
          </label>)}
          <label className="field">Hue (°)<input type="number" min="0" max="359" value={Math.round(colour.hue) % 360}
            onChange={event => tune({ hue: clamp(+event.target.value, 0, 359) })} /></label>
          <label className="field">Saturation (%)<input type="number" min="0" max="100" value={Math.round(colour.saturation * 100)}
            onChange={event => tune({ saturation: clamp(+event.target.value, 0, 100) / 100 })} /></label>
          <label className="field">Brightness (%)<input type="number" min="0" max="100" value={Math.round(colour.brightness * 100)}
            onChange={event => tune({ brightness: clamp(+event.target.value, 0, 100) / 100 })} /></label>
        </div>
      </details>
      <details><summary>Manage swatches</summary>
        <div className="button-wrap">
          <FlatButton icon="palette" onClick={() => choose(fromRgb(rgb.map(item => 51 * Math.round(item / 51)), colour.alpha))}>Nearest web-safe</FlatButton>
          <FlatButton icon="add" disabled={!valid} onClick={() => updateCustom([...new Set([valid, ...custom])].slice(0, 24))}>Add swatch</FlatButton>
        </div>
        <label className="field">Import palette (JSON)<input type="file" accept=".json" onChange={async event => {
          const input = event.currentTarget;
          const file = input.files[0];
          input.value = '';
          if (!file) return;
          try {
            if (file.size > 8192) throw Error('Use a palette JSON under 8 KB.');
            const list = JSON.parse(await file.text());
            if (!Array.isArray(list) || !list.length || list.length > 24 || list.some(item => typeof item !== 'string' || !normaliseHex(item)))
              throw Error('Use a JSON array with up to 24 hex colours.');
            updateCustom([...new Set(list.map(item => normaliseHex(item)))]);
            setError('');
          } catch (err) { setError(err.message); }
        }} /></label>
        {error && <p role="alert">{error}</p>}
        <a download="workshop-palette.json" href={'data:application/json,' + encodeURIComponent(JSON.stringify(custom.length ? custom : swatches))}>Download palette</a>
      </details>
    </div>
    <div className="dialog-actions colour-actions">
      {sample && <FlatButton icon="tint" onClick={sample}>Sample canvas</FlatButton>}
      {optional && <FlatButton icon="erase" onClick={() => apply(null)}>None</FlatButton>}
      <FlatButton icon="close" onClick={close}>{sample ? 'Close' : 'Cancel'}</FlatButton>
      <FlatButton icon="check" className="accent" disabled={!valid} onClick={confirm}>Apply colour</FlatButton>
    </div>
  </dialog>;
}
