import React, { useLayoutEffect, useRef, useState } from 'react';
import { Property } from './inspector.jsx';
import { effectNames, maxSide } from './model.mjs';
import { stock } from './examples.mjs';
import { FlatButton } from './ribbon.jsx';

export function EditorMenu({ name, children, disabled, icon }) {
  const [open, setOpen] = useState(false);
  return <div className="editor-menu" onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false); }}
    onKeyDown={event => { if (event.key === 'Escape') { setOpen(false); event.currentTarget.querySelector('button').focus(); } }}>
    <button type="button" aria-expanded={open} disabled={disabled} onClick={() => setOpen(!open)}
      className={icon ? 'tool-button' : undefined} aria-label={icon ? name : undefined} title={icon ? name : undefined}>
      {icon || name}
    </button>
    {open && <div className="menu-popup" aria-label={name + ' commands'} onClick={event => {
      if (event.target.closest('button')) setOpen(false);
    }}>{children}</div>}
  </div>;
}
export function Dialog({ title, children, close }) {
  const focus = useDialogFocus();
  return <div className="dialog-backdrop"><section {...focus} className="file-dialog" aria-modal="true" role="dialog" aria-label={title}>
    <h2>{title}</h2>{children}<FlatButton icon="close" onClick={close}>Close</FlatButton>
  </section></div>;
}
export function useDialogFocus() {
  const ref = useRef(null);
  const focusable = () => Array.from(ref.current?.querySelectorAll('button:not(:disabled),input:not(:disabled),select,textarea,a[href],iframe') ?? [])
    .filter(item => item.offsetParent);
  useLayoutEffect(() => {
    const previous = document.activeElement;
    focusable()[0]?.focus();
    return () => { if (previous?.isConnected) previous.focus(); };
  }, []);
  return { ref, onKeyDown: event => {
    if (event.key !== 'Tab') return;
    const items = focusable();
    if (event.shiftKey && document.activeElement === items[0]) { event.preventDefault(); items.at(-1)?.focus(); }
    if (!event.shiftKey && document.activeElement === items.at(-1)) { event.preventDefault(); items[0]?.focus(); }
  } };
}
export function Choice({ label, value, change, options }) {
  return <label className="field">{label}<select value={value} onChange={event => change(event.target.value)}>
    {options.map(option => Array.isArray(option) ? <option key={option[0]} value={option[0]}>{option[1]}</option> :
      <option key={option}>{option}</option>)}</select></label>;
}

export function CanvasOptions({ mode, project, defaults, close, save, fit, showGrid, setGrid, snap, setSnap, gridSize, setGridSize }) {
  const [draft, setDraft] = useState({ ...project, ...mode === 'Preferences' && defaults });
  const [guides, setGuides] = useState({ X: project.Guides.X.join(', '), Y: project.Guides.Y.join(', ') });
  const [custom, setCustom] = useState(Object.entries(project.Metadata.Custom).map(([k, v]) => k + '=' + v).join('\n'));
  const set = (key, value) => setDraft(current => ({ ...current, [key]: value }));
  const numeric = (label, key, min, max) => <Property label={label} value={draft[key]} onChange={v => set(key, v)} type="number" min={min} max={max} />;
  return <Dialog title={mode} close={close}>
    {mode === 'Preferences' && <>
      <div className="field-grid">{numeric('New width (px)', 'Width', 1, maxSide)}{numeric('New height (px)', 'Height', 1, maxSide)}
        {numeric('Resolution (ppi)', 'Resolution', 1, 1200)}
        <Choice label="Default units" value={draft.Units} change={v => set('Units', v)} options={['px','in','cm','mm']} /></div>
      <Property label="Default background (hex)" value={draft.Background} onChange={v => set('Background', v)} />
      <Property label="Default JPEG quality" type="number" min=".1" max="1" step=".01" value={draft.Quality} onChange={v => set('Quality', v)} />
      <Property label="High contrast" type="checkbox" value={draft.HighContrast} onChange={v => set('HighContrast', v)} />
      <Property label="Expand ribbon on startup" type="checkbox" value={draft.ShowTools} onChange={v => set('ShowTools', v)} />
    </>}
    {mode === 'Background and guides' && <>
      <Property label="Background (hex)" value={draft.Background} onChange={v => set('Background', v)} />
      <Choice label="Background finish" value={draft.Backdrop.Style} change={v => set('Backdrop', { ...draft.Backdrop, Style: v })}
        options={['solid','paper','linen','waves','dots','image']} />
      {draft.Backdrop.Style === 'image' && <Choice label="Background artwork" value={draft.Backdrop.Asset || 'Coast'}
        change={v => set('Backdrop', { ...draft.Backdrop, Asset: v })} options={Object.keys(stock)} />}
      <Property label="Tile artwork" type="checkbox" value={draft.Backdrop.Tile} onChange={v => set('Backdrop', { ...draft.Backdrop, Tile: v })} />
      <Property label="Tile scale" type="number" min=".1" max="12" step=".1" value={draft.Backdrop.Scale} onChange={v => set('Backdrop', { ...draft.Backdrop, Scale: v })} />
      <Property label="Vertical guides (px)" value={guides.X} onChange={v => setGuides(g => ({ ...g, X: v }))} />
      <Property label="Horizontal guides (px)" value={guides.Y} onChange={v => setGuides(g => ({ ...g, Y: v }))} />
      <Property label="Show grid" type="checkbox" value={showGrid} onChange={setGrid} />
      <Property label="Snap to grid and guides" type="checkbox" value={snap} onChange={setSnap} />
      <Property label="Grid interval (px)" type="number" value={gridSize} min="4" max="512" onChange={v => setGridSize(Math.min(512, Math.max(4, +v)))} />
      <div className="button-wrap"><FlatButton icon="fit" onClick={() => fit(false)}>Fit background to content</FlatButton>
        <FlatButton icon="region" onClick={() => fit(true)}>Fit background to selection</FlatButton></div>
    </>}
    {mode === 'Picture properties' && <>
      {['Title','Author','Keywords','Comments'].map(key => <Property key={key} label={key} value={draft.Metadata[key]}
        onChange={v => set('Metadata', { ...draft.Metadata, [key]: v })} />)}
      <label className="field">Custom properties (one key=value per line)<textarea value={custom} onChange={e => setCustom(e.target.value)} /></label>
    </>}
    <FlatButton icon="check" className="accent" onClick={() => save(draft, guides, custom)}>Apply</FlatButton>
  </Dialog>;
}

export function EffectControls({ layer, preview, commit, remove, copy, paste, applyStyle, request }) {
  const [draft, setDraft] = useState({ Name: request?.effect || 'Glow', Amount: .55, Color: '#E5AB72', Angle: 45, Bevel: .35, Light: .6 });
  useLayoutEffect(() => {
    if (request?.effect) setDraft(current => ({ ...current, Name: request.effect }));
  }, [request]);
  const set = (key, value) => setDraft(current => ({ ...current, [key]: value }));
  return <details data-section="effects"><summary>Effects stack</summary>
    <Choice label="Effect" value={draft.Name} change={v => set('Name', v)} options={effectNames} />
    <Property label="Amount" type="number" min="0" max="1" step=".05" value={draft.Amount} onChange={v => set('Amount', +v)} />
    <Property label="Effect colour" type="color" value={draft.Color} onChange={v => set('Color', v)} />
    <div className="field-grid">
      <Property label="Direction (°)" type="number" min="-360" max="360" value={draft.Angle} onChange={v => set('Angle', +v)} />
      <Property label="Bevel" type="number" min="0" max="1" step=".05" value={draft.Bevel} onChange={v => set('Bevel', +v)} />
      <Property label="Lighting" type="number" min="0" max="1" step=".05" value={draft.Light} onChange={v => set('Light', +v)} />
    </div>
    <div className="button-wrap">
      <FlatButton icon="eye" disabled={layer.Effects.length >= 12} onClick={() => preview(draft)}>Preview effect</FlatButton>
      <FlatButton icon="lock" disabled={layer.Effects.length >= 12} onClick={() => commit(draft)}>Lock effect</FlatButton>
      <FlatButton icon="eyeOff" onClick={() => preview(null)}>Clear preview</FlatButton>
      <FlatButton icon="clone" onClick={copy}>Copy effects</FlatButton><FlatButton icon="paste" onClick={paste}>Paste effects</FlatButton>
      <FlatButton icon="depth" onClick={applyStyle}>Apply raised style</FlatButton>
    </div>
    {layer.Effects.map((effect, i) => <FlatButton icon="erase" key={i} onClick={() => remove(i)}>Remove {effect.Name} {i + 1}</FlatButton>)}
  </details>;
}

export function MaskControls({ mask, setMask, repair, setRepair, start, clear, auto, replace }) {
  const set = (key, value) => setMask(current => ({ ...current, [key]: value }));
  const tune = (key, value) => setRepair(current => ({ ...current, [key]: value }));
  return <>
    <details data-section="masks"><summary>Masks and crops</summary>
      <Choice label="Operation" value={mask.action} change={v => set('action', v)} options={['keep','erase','cutout']} />
      <Choice label="Mask shape" value={mask.type} change={v => set('type', v)} options={['ellipse','rectangle','trace',['edge','Trace near edges']]} />
      <Property label="Mask angle (°)" type="number" min="-360" max="360" value={mask.angle} onChange={v => set('angle', +v)} />
      <Property label="Edge softness" type="number" min="0" max="1" step=".05" value={mask.softness} onChange={v => set('softness', +v)} />
      <Choice label="Cutout destination" value={mask.target} change={v => set('target', v)}
        options={[['copy','In this project'],['new','New project'],['clipboard','Editor clipboard']]} />
      <Property label="Combine with previous masks" type="checkbox" value={mask.combine} onChange={v => set('combine', v)} />
      <div className="button-wrap"><FlatButton icon="region" onClick={() => start('Mask')}>Draw mask</FlatButton>
        <FlatButton icon="erase" onClick={() => clear('mask')}>Clear masks</FlatButton></div>
    </details>
    <details data-section="repair"><summary>Local photo repair</summary>
      <Choice label="Repair brush" value={repair.mode} change={v => tune('mode', v)}
        options={['erase','red-eye','dust','scratch','clone','smudge','lighten','restore','bulge','shrink',['color','Color transparency']]} />
      <Property label="Brush radius" type="number" min=".001" max="1" step=".01" value={repair.radius} onChange={v => tune('radius', +v)} />
      <Property label="Repair strength" type="number" min="0" max="1" step=".05" value={repair.strength} onChange={v => tune('strength', +v)} />
      {repair.mode === 'color' && <>
        <Property label="Color tolerance" type="number" min="0" max="255" value={repair.tolerance} onChange={v => tune('tolerance', +v)} />
        <Property label="Match across the image" type="checkbox" value={repair.global} onChange={v => tune('global', v)} />
        <Property label="Keep matching color" type="checkbox" value={repair.invert} onChange={v => tune('invert', v)} />
      </>}
      <div className="button-wrap"><FlatButton icon="brush" onClick={() => start('Repair')}>Use repair brush</FlatButton>
        <FlatButton icon="undo" onClick={() => clear('last')}>Undo last repair</FlatButton>
        <FlatButton icon="erase" onClick={() => clear('all')}>Reset repair</FlatButton>
        <FlatButton icon="effects" onClick={auto}>Auto tone</FlatButton>
        <FlatButton icon="open" onClick={replace}>Replace source</FlatButton></div>
    </details>
  </>;
}

let sessionColors = [];
export function ColorPalette({ sample, value, apply, close }) {
  const [color, setColor] = useState(value);
  const basic = ['#172D32','#26726D','#A8E8CF','#FFF0CF','#E9AC75','#DC695F','#4F84A7','#FFFFFF','#000000'];
  const [palette, setPalette] = useState(basic);
  const [recent, setRecent] = useState(() => { try { return JSON.parse(localStorage.getItem('workshop-colors') || '[]'); } catch { return sessionColors; } });
  const [error, setError] = useState('');
  const rgb = [1, 3, 5].map(index => parseInt(color.slice(index, index + 2), 16));
  const [r, g, b] = rgb.map(item => item / 255);
  const maximum = Math.max(r, g, b), minimum = Math.min(r, g, b), chroma = maximum - minimum;
  const hue = chroma ? ((maximum === r ? (g - b) / chroma : maximum === g ? 2 + (b - r) / chroma : 4 + (r - g) / chroma) * 60 + 360) % 360 : 0;
  const hsv = [hue, maximum ? chroma / maximum * 100 : 0, maximum * 100];
  const toHex = items => '#' + items.map(item => Math.round(Math.min(255, Math.max(0, item))).toString(16).padStart(2, '0')).join('');
  function hsvChange(index, value) {
    const vals = hsv.slice(); vals[index] = +value;
    const [h, s, v] = [vals[0] / 60, vals[1] / 100, vals[2] / 100];
    const fn = n => v * (1 - s * Math.max(0, Math.min((n + h) % 6, 4 - (n + h) % 6, 1))) * 255;
    setColor(toHex([fn(5), fn(3), fn(1)]));
  }
  return <Dialog title="Palette" close={close}>
    <Property label="Spectrum" type="color" value={color} onChange={setColor} />
    <div className="button-wrap">{[...new Set([...recent, ...palette])].map(item => <button type="button" className="swatch" title={item}
      aria-label={'Use ' + item} key={item} style={{ backgroundColor: item }} onClick={() => setColor(item)} />)}</div>
    <div className="field-grid">{['Red','Green','Blue'].map((name, i) => <Property key={name} label={name} type="number"
      min="0" max="255" value={rgb[i]} onChange={v => setColor(toHex(rgb.map((item, j) => i === j ? +v : item)))} />)}</div>
    <div className="field-grid">{['Hue','Saturation','Value'].map((name, i) => <Property key={name} label={name}
      type="number" min="0" max={i === 0 ? 359 : 100} value={Math.round(hsv[i])} onChange={v => hsvChange(i, v)} />)}</div>
    <div className="button-wrap">
      <FlatButton icon="tint" onClick={sample}>Sample canvas</FlatButton>
      <FlatButton icon="palette" onClick={() => setColor(toHex(rgb.map(item => 51 * Math.round(item / 51))))}>Nearest web-safe</FlatButton>
      <FlatButton icon="add" onClick={() => setPalette([...new Set([...palette, color])].slice(-24))}>Add swatch</FlatButton>
    </div>
    <label className="field">Import palette (JSON)<input type="file" accept=".json" onChange={async e => {
      try {
        const file = e.target.files[0]; if (!file) return;
        if (file.size > 8192) throw Error('Use a palette JSON under 8 KB.');
        const list = JSON.parse(await file.text());
        if (!Array.isArray(list) || !list.length || list.length > 24 || list.some(item => typeof item !== 'string' || !/^#[0-9a-f]{6}$/i.test(item)))
          throw Error('Use a JSON array with up to 24 hex colours.');
        setPalette(list); setError('');
      } catch (err) { setError(err.message); }
    }} /></label>
    {error && <p role="alert">{error}</p>}
    <a download="workshop-palette.json" href={'data:application/json,' + encodeURIComponent(JSON.stringify(palette))}>Download palette</a>
    <FlatButton icon="check" className="accent" onClick={() => {
      const next = [color, ...recent.filter(item => item !== color)].slice(0, 8);
      setRecent(next);
      sessionColors = next;
      try { localStorage.setItem('workshop-colors', JSON.stringify(next)); } catch {}
      apply(color);
    }}>Apply colour</FlatButton>
  </Dialog>;
}

export function OutputPreview({ output, close, deliver }) {
  const [view, setView] = useState('preview');
  return <Dialog title={output.kind === 'batch' ? 'Batch output' : 'Output preview'} close={close}>
    {output.kind === 'batch' ? <ul>{output.files.map(file => <li key={file.name}><FlatButton icon="output"
      onClick={() => deliver(file.blob, file.name)}>{file.name}</FlatButton></li>)}</ul> : <>
      {view === 'preview' ? <iframe title="Rendered output" sandbox="" srcDoc={output.html} /> :
        <textarea aria-label="Output HTML" readOnly value={output.html} />}
      <FlatButton icon={view === 'preview' ? 'file' : 'eye'} onClick={() => setView(view === 'preview' ? 'source' : 'preview')}>
        {view === 'preview' ? 'Show HTML source' : 'Show preview'}</FlatButton>
      <FlatButton icon="output" onClick={() => deliver(new Blob([output.html], { type: 'text/html' }), output.name + '.html')}>Download HTML</FlatButton>
    </>}
  </Dialog>;
}
