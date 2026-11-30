import React, { useState } from 'react';
import { Kind, maxSide, parseLayer } from './model.mjs';

const display = (value, scale) => Math.round(value * scale * 10000) / 10000;

export function submitOnEnter(event, action) {
  if (event.key === 'Enter' && event.target.tagName === 'INPUT') {
    event.preventDefault();
    if (event.currentTarget.reportValidity()) action();
  }
}

export function Property({ label, value, onChange, type = 'text', ...props }) {
  return <label className={type === 'checkbox' ? 'check' : 'field'}>
    {type === 'checkbox' ? <><input type="checkbox" checked={value} onChange={e => onChange(e.target.checked)} />{label}</>
      : <>{label}<input type={type} value={value ?? ''} onChange={e => onChange(e.target.value)} {...props} /></>}
  </label>;
}

export function Inspector({ layer, apply, cutout, tracing }) {
  const [draft, setDraft] = useState({});
  const [error, setError] = useState('');
  if (!layer) return <p className="panel-empty">Select a layer to edit its properties.</p>;
  const field = (label, key, opts = {}) => {
    const { group, scale = 1, numeric, ...props } = opts;
    const original = group ? layer[group][key] : layer[key];
    const id = group ? group + '.' + key : key;
    const value = draft[id] ?? (numeric ? display(original, scale) : original);
    return <Property label={label} value={value} onChange={v => setDraft(previous => ({ ...previous, [id]: v }))}
      {...(numeric ? { type: 'number', step: 'any' } : {})} {...props} />;
  };
  const number = (label, key, min, max, group, scale) => field(label, key, { min, max, group, scale, numeric: true });
  const toggle = (label, key, group) => field(label, key, { group, type: 'checkbox' });
  const color = (label, key, group, placeholder) => field(label, key, { group, maxLength: 9, placeholder });
  const text = layer.Kind === Kind.Text, image = layer.Kind === Kind.Image, stroke = layer.Kind === Kind.Stroke;
  const scaled = { Opacity: 100, Brightness: 100, 'Photo.Contrast': 100, 'Photo.Saturation': 100 };

  function submit() {
    if (!Object.keys(draft).length) return;
    const next = { ...layer, Appearance: { ...layer.Appearance }, Typography: { ...layer.Typography }, Photo: { ...layer.Photo } };
    try {
      for (const [id, value] of Object.entries(draft)) {
        const [first, second] = id.split('.');
        const group = second ? next[first] : next;
        const key = second ?? first, previous = group[key];
        if (typeof previous === 'number' && String(value).trim() === '') throw Error('Enter a value for ' + key + '.');
        group[key] = typeof previous === 'number' ? Number(value) / (scaled[id] ?? 1)
          : key === 'GradientColor' ? (value.trim() || null) : value;
      }
      apply(parseLayer(next));
      setError('');
    } catch (err) { setError(err.message); }
  }

  return <form className="inspector" onSubmit={event => event.preventDefault()}
    onKeyDown={event => submitOnEnter(event, submit)}>
    {field('Name', 'Name', { maxLength: 150 })}
    <div className="field-grid">
      {number('Left', 'X', -32768, 32768)}
      {number('Top', 'Y', -32768, 32768)}
      {number('Width', 'Width', 1, maxSide)}
      {number('Height', 'Height', 1, maxSide)}
      {number('Angle (°)', 'Angle', -360, 360)}
      {number('Opacity (%)', 'Opacity', 0, 100, undefined, 100)}
    </div>
    {toggle('Visible', 'Visible')}
    {!image && color('Colour (hex)', 'Color')}
    {stroke && number('Brush width', 'BrushWidth', 1, 200)}
    {text && <>
      <label className="field">Text<textarea maxLength="4000" value={draft.Caption ?? layer.Caption}
        onChange={e => setDraft(previous => ({ ...previous, Caption: e.target.value }))} /></label>
      {number('Font size', 'FontSize', 1, 600)}
      <details><summary>Typography</summary>
        {field('Font family', 'Font', { group: 'Typography', maxLength: 150 })}
        <div className="field-grid">{toggle('Bold', 'Bold', 'Typography')}{toggle('Italic', 'Italic', 'Typography')}</div>
        <label className="field">Alignment<select value={draft['Typography.Alignment'] ?? layer.Typography.Alignment}
          onChange={e => setDraft(previous => ({ ...previous, 'Typography.Alignment': e.target.value }))}>
          <option value="0">Left</option><option value="1">Centre</option><option value="2">Right</option>
        </select></label>
      </details>
    </>}
    {!image && <details><summary>Gradient and outline</summary>
      {color('Second colour (hex)', 'GradientColor', 'Appearance', 'None')}
      {number('Gradient angle (°)', 'GradientAngle', -360, 360, 'Appearance')}
      {!stroke && <>{color('Outline colour (hex)', 'OutlineColor', 'Appearance')}
        {number('Outline width', 'OutlineWidth', 0, 200, 'Appearance')}</>}
    </details>}
    <details><summary>Drop shadow</summary>
      {color('Shadow colour (hex)', 'ShadowColor', 'Appearance')}
      <div className="field-grid">{number('Offset X', 'ShadowX', -1000, 1000, 'Appearance')}
        {number('Offset Y', 'ShadowY', -1000, 1000, 'Appearance')}</div>
    </details>
    {image && <>
      <details><summary>Photo adjustments</summary>
        {number('Brightness (%)', 'Brightness', -100, 100, undefined, 100)}
        {number('Contrast (%)', 'Contrast', -100, 100, 'Photo', 100)}
        {number('Saturation (%)', 'Saturation', 0, 200, 'Photo', 100)}
        {toggle('Grayscale', 'Grayscale')}{toggle('Negative', 'Negative', 'Photo')}
      </details>
      <details><summary>Flip and cutout</summary>
        {toggle('Flip horizontally', 'FlipHorizontal', 'Photo')}
        {toggle('Flip vertically', 'FlipVertical', 'Photo')}
        <div className="button-wrap">
          <button type="button" onClick={() => cutout(1)}>Oval</button>
          <button type="button" aria-pressed={tracing} onClick={() => cutout(2)}>Trace</button>
          <button type="button" onClick={() => cutout(0)}>Clear</button>
        </div>
      </details>
    </>}
    {error && <p role="alert">{error}</p>}
    <button type="button" className="accent apply" disabled={!Object.keys(draft).length}
      onClick={event => { if (event.currentTarget.form.reportValidity()) submit(); }}>Apply changes</button>
  </form>;
}
