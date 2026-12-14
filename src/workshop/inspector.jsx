import React, { useState } from 'react';
import { formatLength } from '../../vendor/pannrum-rapid/src/rapid/connection.ts';
import { FlatButton } from './ribbon.jsx';
import { Kind, maxSide, parseLayer } from './model.mjs';
import { ColourField } from './colours.jsx';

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

export function Inspector({ layer, apply, cutout, tracing, advanced }) {
  const [draft, setDraft] = useState({});
  const [error, setError] = useState('');
  if (!layer) return <p className="panel-empty">Select a layer to edit its properties.</p>;
  const field = (label, key, opts = {}) => {
    const { group, scale = 1, numeric, length, colour, ...props } = opts;
    const original = group ? layer[group][key] : layer[key];
    const id = group ? group + '.' + key : key;
    const formatted = length ? formatLength(original) : numeric ? display(original, scale) : original;
    const value = draft[id] ?? formatted;
    const onChange = v => setDraft(previous => ({ ...previous, [id]: v }));
    if (colour) return <ColourField label={label} value={value} onChange={onChange} {...props} />;
    return <Property label={label} value={value} onChange={onChange}
      {...(numeric ? { type: 'number', step: 'any' } : {})} {...props} />;
  };
  const number = (label, key, min, max, group, scale) => field(label, key, { min, max, group, scale, numeric: true });
  const length = (label, key, min, max, group) => field(label, key, { min, max, group, numeric: true, length: true });
  const toggle = (label, key, group) => field(label, key, { group, type: 'checkbox' });
  const color = (label, key, group, options) => field(label, key, { group, colour: true, ...options });
  const choice = (label, key, group, values) => {
    const id = group + '.' + key;
    return <label className="field">{label}<select value={draft[id] ?? layer[group][key]}
      onChange={e => setDraft(previous => ({ ...previous, [id]: e.target.value }))}>
      {values.map(value => <option key={value}>{value}</option>)}
    </select></label>;
  };
  const text = layer.Kind === Kind.Text, image = layer.Kind === Kind.Image, stroke = layer.Kind === Kind.Stroke;
  const scaled = { Opacity: 100, Brightness: 100, 'Photo.Contrast': 100, 'Photo.Saturation': 100 };

  function submit() {
    if (!Object.keys(draft).length) return;
    const next = { ...layer, Appearance: { ...layer.Appearance }, Typography: { ...layer.Typography }, Photo: { ...layer.Photo },
      Transform: { ...layer.Transform }, Brush: { ...layer.Brush }, Web: { ...layer.Web } };
    try {
      for (const [id, value] of Object.entries(draft)) {
        const [first, second] = id.split('.');
        const group = second ? next[first] : next;
        const key = second ?? first, previous = group[key];
        if (typeof previous === 'number' && String(value).trim() === '') throw Error('Enter a value for ' + key + '.');
        group[key] = typeof previous === 'number' ? Number(value) / (scaled[id] ?? 1) : value;
      }
      apply(parseLayer(next));
      setError('');
    } catch (err) { setError(err.message); }
  }

  return <form className="inspector" onSubmit={event => event.preventDefault()}
    onKeyDown={event => submitOnEnter(event, submit)}>
    {field('Name', 'Name', { maxLength: 150 })}
    <div className="field-grid" data-section="opacity">
      {length('Left', 'X', -32768, 32768)}
      {length('Top', 'Y', -32768, 32768)}
      {length('Width', 'Width', 1, maxSide)}
      {length('Height', 'Height', 1, maxSide)}
      {number('Angle (°)', 'Angle', -360, 360)}
      {number('Opacity (%)', 'Opacity', 0, 100, undefined, 100)}
    </div>
    {toggle('Visible', 'Visible')}
    <details data-section="transform"><summary>Transform</summary>
      {number('Shear (°)', 'Shear', -65, 65, 'Transform')}
      {toggle('Mirror left to right', 'FlipX', 'Transform')}{toggle('Mirror top to bottom', 'FlipY', 'Transform')}
      {layer.Kind === Kind.Callout && number('Callout tip', 'Adjust', .05, .95, 'Transform')}
    </details>
    {!image && color('Colour', 'Color')}
    {stroke && <details data-section="brush"><summary>Path and brush</summary>
      {length('Brush width', 'BrushWidth', 1, 200)}
      {choice('Brush style', 'Style', 'Brush', ['plain','chalk','marker','stamp','ribbon','theme'])}
      {toggle('Smooth curve', 'Curve', 'Brush')}{toggle('Close and fill path', 'Closed', 'Brush')}
      {toggle('Start arrowhead', 'Start', 'Brush')}{toggle('End arrowhead', 'End', 'Brush')}
    </details>}
    {text && <>
      <label className="field">Text<textarea maxLength="4000" value={draft.Caption ?? layer.Caption}
        onChange={e => setDraft(previous => ({ ...previous, Caption: e.target.value }))} /></label>
      {length('Font size', 'FontSize', 1, 600)}
      <details data-section="typography"><summary>Typography</summary>
        {field('Font family', 'Font', { group: 'Typography', maxLength: 150 })}
        <div className="field-grid">{toggle('Bold', 'Bold', 'Typography')}{toggle('Italic', 'Italic', 'Typography')}</div>
        {toggle('Smooth text edges', 'Smoothing', 'Typography')}
        {choice('Text flow', 'Flow', 'Typography', ['horizontal','vertical'])}
        {number('Text bend (°)', 'Bend', -360, 360, 'Typography')}
        <label className="field">Alignment<select value={draft['Typography.Alignment'] ?? layer.Typography.Alignment}
          onChange={e => setDraft(previous => ({ ...previous, 'Typography.Alignment': e.target.value }))}>
          <option value="0">Left</option><option value="1">Centre</option><option value="2">Right</option>
        </select></label>
      </details>
    </>}
    {!image && <details data-section="appearance"><summary>Gradient and outline</summary>
      {color('Second colour', 'GradientColor', 'Appearance', { optional: true })}
      {color('Middle colour', 'GradientMiddle', 'Appearance', { optional: true })}
      {choice('Gradient style', 'GradientStyle', 'Appearance', ['linear','radial','bands'])}
      {number('Gradient angle (°)', 'GradientAngle', -360, 360, 'Appearance')}
      {choice('Fill pattern', 'Pattern', 'Appearance', ['none','paper','linen','waves','dots','image'])}
      {number('Pattern scale', 'PatternScale', .1, 12, 'Appearance')}
      <div className="field-grid">{length('Pattern offset X', 'PatternX', -1000, 1000, 'Appearance')}
        {length('Pattern offset Y', 'PatternY', -1000, 1000, 'Appearance')}</div>
      {!stroke && <>{color('Outline colour', 'OutlineColor', 'Appearance')}
        {length('Outline width', 'OutlineWidth', 0, 200, 'Appearance')}</>}
      {choice('Edge profile', 'Edge', 'Appearance', ['solid','dash','dot','double','triple'])}
    </details>}
    <details data-section="soft-edge"><summary>Soft edge</summary>{number('Edge feather', 'Feather', 0, 1, 'Appearance')}</details>
    <details data-section="shadow"><summary>Drop shadow</summary>
      {color('Shadow colour', 'ShadowColor', 'Appearance')}
      <div className="field-grid">{length('Offset X', 'ShadowX', -1000, 1000, 'Appearance')}
        {length('Offset Y', 'ShadowY', -1000, 1000, 'Appearance')}</div>
      {length('Softness', 'ShadowBlur', 0, 100, 'Appearance')}
      {number('Fade out', 'Fade', 0, 1, 'Appearance')}
    </details>
    {image && <>
      <details data-section="photo"><summary>Photo adjustments</summary>
        {number('Brightness (%)', 'Brightness', -100, 100, undefined, 100)}
        {number('Contrast (%)', 'Contrast', -100, 100, 'Photo', 100)}
        {number('Saturation (%)', 'Saturation', 0, 200, 'Photo', 100)}
        {toggle('Grayscale', 'Grayscale')}{toggle('Negative', 'Negative', 'Photo')}
        {number('Hue (°)', 'Hue', -180, 180, 'Photo')}
        {number('Tint', 'Tint', -1, 1, 'Photo')}
        {number('Blur / sharpen', 'Blur', -12, 12, 'Photo')}
        <div className="field-grid">{number('Red balance', 'Red', -1, 1, 'Photo')}
          {number('Green balance', 'Green', -1, 1, 'Photo')}{number('Blue balance', 'Blue', -1, 1, 'Photo')}</div>
        {color('Colorize colour', 'Colorize', 'Photo', { optional: true, alpha: false })}
      </details>
      <details><summary>Flip and cutout</summary>
        {toggle('Flip horizontally', 'FlipHorizontal', 'Photo')}
        {toggle('Flip vertically', 'FlipVertical', 'Photo')}
        <div className="button-wrap">
          <FlatButton icon="ellipse" onClick={() => cutout(1)}>Oval</FlatButton>
          <FlatButton icon="curve" aria-pressed={tracing} onClick={() => cutout(2)}>Trace</FlatButton>
          <FlatButton icon="erase" onClick={() => cutout(0)}>Clear</FlatButton>
        </div>
      </details>
    </>}
    <details data-section="web"><summary>Web and animation</summary>
      {field('Link', 'Link', { group: 'Web', maxLength: 2048 })}
      {choice('Rollover', 'Rollover', 'Web', ['none','lift','dim','brighten'])}
      {choice('Animation preset', 'Animation', 'Web', ['none','pulse','float','spin','fade'])}
      {toggle('Export as slice', 'Slice', 'Web')}
    </details>
    {error && <p role="alert">{error}</p>}
    <FlatButton icon="check" className="accent apply" disabled={!Object.keys(draft).length}
      onClick={event => { if (event.currentTarget.form.reportValidity()) submit(); }}>Apply changes</FlatButton>
    {Object.keys(draft).length > 0 && <FlatButton icon="undo" onClick={() => { setDraft({}); setError(''); }}>Reset changes</FlatButton>}
    {advanced}
  </form>;
}
