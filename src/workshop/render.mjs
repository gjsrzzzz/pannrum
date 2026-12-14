import { Kind, inversePoint, namedLayer, objectOrder } from './model.mjs';
import { adjustImage, finishLayer } from './pixels.mjs';
import { selectionFrame, selectionHandles } from './selection.mjs';
import { localToWorld } from './workspace.mjs';
import { rapidAppearances } from './rapid-appearance.mjs';

const points = list => list.map(([X, Y]) => ({ X, Y }));
const polygons = {
  [Kind.Triangle]: points([[.5, 0], [1, 1], [0, 1]]),
  [Kind.Diamond]: points([[.5, 0], [1, .5], [.5, 1], [0, .5]]),
  [Kind.Banner]: points([[0, 0], [1, 0], [.91, .5], [1, 1], [0, 1], [.09, .5]]),
  [Kind.Hexagon]: points([[.24, 0], [.76, 0], [1, .5], [.76, 1], [.24, 1], [0, .5]]),
  [Kind.Chevron]: points([[0, 0], [.72, 0], [1, .5], [.72, 1], [0, 1], [.28, .5]]),
  [Kind.Trapezoid]: points([[.23, 0], [.77, 0], [1, 1], [0, 1]]),
  [Kind.Pentagon]: points([[.5, 0], [1, .38], [.81, 1], [.19, 1], [0, .38]]),
  [Kind.Arrow]: points([[0, .32], [.57, .32], [.57, 0], [1, .5], [.57, 1], [.57, .68], [0, .68]]),
  [Kind.Star]: Array.from({ length: 10 }, (_, index) => {
    const angle = (index * 36 - 90) * Math.PI / 180, radius = index % 2 ? .21 : .5;
    return { X: .5 + radius * Math.cos(angle), Y: .5 + radius * Math.sin(angle) };
  })
};

export function shapePoints(kind, calloutTip = .5) {
  return kind === Kind.Callout ? points([[0, 0], [1, 0], [1, .72], [.53, .72], [calloutTip, 1], [.22, .72], [0, .72]]) : polygons[kind];
}

export const cssColor = value => value.length === 9 ? '#' + value.slice(3) + value.slice(1, 3) : value;
const bitmaps = new Map();

export const imageKey = layer => layer.ImageSvg ? 'svg:' + layer.ImageSvg : layer.ImagePng;
export function imageFor(bytes) {
  let pending = bitmaps.get(bytes);
  if (!pending) {
    const image = new Image();
    image.src = bytes.startsWith('svg:') ? 'data:image/svg+xml;base64,' + bytes.slice(4) : 'data:image/png;base64,' + bytes;
    pending = image.decode().then(() => {
      if (image.naturalWidth > 8192 || image.naturalHeight > 8192 || image.naturalWidth * image.naturalHeight > 24_000_000)
        throw Error('An embedded photo exceeds the image size limit.');
      return image;
    }, () => { throw Error('An embedded photo cannot be decoded.'); });
    bitmaps.set(bytes, pending);
    if (bitmaps.size > 12) bitmaps.delete(bitmaps.keys().next().value);
  }
  return pending;
}

function geometry(layer) {
  const path = new Path2D();
  const { Width: w, Height: h, Kind: kind, Photo, Path, BrushWidth } = layer;
  const data = kind === Kind.Stroke || kind === Kind.Image && Photo.Cutout === 2 ? Path : shapePoints(kind, layer.Transform?.Adjust);
  if (kind === Kind.Ellipse || kind === Kind.Image && Photo.Cutout === 1) path.ellipse(w / 2, h / 2, w / 2, h / 2, 0, 0, 2 * Math.PI);
  else if (kind === Kind.Stroke && data.length === 1) path.arc(data[0].X * w, data[0].Y * h, BrushWidth / 2, 0, 2 * Math.PI);
  else if (data?.length) {
    path.moveTo(data[0].X * w, data[0].Y * h);
    for (let index = 1; index < data.length; index++) {
      const point = data[index];
      if (kind === Kind.Stroke && layer.Brush.Curve && index + 1 < data.length) {
        const next = data[index + 1];
        path.quadraticCurveTo(point.X * w, point.Y * h, (point.X + next.X) * w / 2, (point.Y + next.Y) * h / 2);
      } else path.lineTo(point.X * w, point.Y * h);
    }
    if (kind !== Kind.Stroke || layer.Brush.Closed) path.closePath();
  } else path.rect(0, 0, w, h);
  return path;
}

export function hit(ctx, layer, point) {
  if (!layer.Visible || layer.Opacity <= 0) return false;
  const local = inversePoint(layer, point), x = local.X - layer.X, y = local.Y - layer.Y;
  ctx.save();
  ctx.resetTransform();
  ctx.lineWidth = Math.max(8, layer.BrushWidth);
  ctx.lineCap = ctx.lineJoin = 'round';
  const path = geometry(layer.Kind === Kind.Stroke ? { ...layer, BrushWidth: ctx.lineWidth } : layer);
  const result = layer.Kind === Kind.Stroke && layer.Path.length > 1 && !layer.Brush.Closed ? ctx.isPointInStroke(path, x, y)
    : ctx.isPointInPath(path, x, y);
  ctx.restore();
  return result;
}

const textures = new Map();
function texture(ctx, name, color, scale = 1, angle = 0, x = 0, y = 0, image) {
  if (name === 'none' || name === 'solid') return null;
  const key = name + color;
  let tile = image || textures.get(key);
  if (!tile) {
    tile = Object.assign(document.createElement('canvas'), { width: 32, height: 32 });
    const pen = tile.getContext('2d');
    pen.fillStyle = color;
    pen.fillRect(0, 0, 32, 32);
    pen.fillStyle = pen.strokeStyle = '#ffffff36';
    if (name === 'dots') {
      for (let y = 4; y < 32; y += 8) for (let x = 4; x < 32; x += 8) {
        pen.beginPath(); pen.arc(x, y, 1.4, 0, 2 * Math.PI); pen.fill();
      }
    } else if (name === 'waves') {
      for (let y = 4; y < 32; y += 8) {
        pen.beginPath(); pen.moveTo(0, y); pen.bezierCurveTo(8, y - 6, 24, y + 6, 32, y); pen.stroke();
      }
    } else {
      for (let i = 0; i < 32; i += 3) {
        pen.fillRect(0, i, 32, 1);
        if (name === 'linen' || i % 2) pen.fillRect(i, 0, 1, 32);
      }
    }
    textures.set(key, tile);
    if (textures.size > 32) textures.delete(textures.keys().next().value);
  }
  const pattern = ctx.createPattern(tile, 'repeat');
  pattern?.setTransform(new DOMMatrix().translate(x, y).rotate(angle).scale(scale));
  return pattern;
}

function textLines(ctx, caption, width) {
  const lines = [];
  for (const paragraph of caption.split(/\r?\n/)) {
    let line = '';
    for (const word of paragraph.trim().split(/\s+/)) {
      if (line && ctx.measureText(line + ' ' + word).width > width) {
        lines.push(line);
        line = '';
      }
      if (ctx.measureText(word).width > width) {
        for (const character of word) {
          if (line && ctx.measureText(line + character).width > width) {
            lines.push(line);
            line = '';
          }
          line += character;
        }
      } else line += (line ? ' ' : '') + word;
    }
    lines.push(line);
  }
  return lines;
}

function paintLayer(ctx, layer, images) {
  const { Width: w, Height: h, Appearance: style, Kind: kind, Photo, Typography } = layer;
  const image = images.get(imageKey(layer));
  ctx.save();
  ctx.translate(layer.X + w / 2, layer.Y + h / 2);
  ctx.rotate(layer.Angle * Math.PI / 180);
  ctx.transform(1, 0, Math.tan(layer.Transform.Shear * Math.PI / 180), 1, 0, 0);
  ctx.scale(layer.Transform.FlipX ? -1 : 1, layer.Transform.FlipY ? -1 : 1);
  ctx.translate(-w / 2, -h / 2);
  ctx.globalAlpha = layer.Opacity;
  ctx.shadowColor = cssColor(style.ShadowColor);
  // Canvas shadows use device-space offsets.
  const scale = Math.hypot(ctx.getTransform().a, ctx.getTransform().b);
  ctx.shadowOffsetX = style.ShadowX * scale;
  ctx.shadowOffsetY = style.ShadowY * scale;
  ctx.shadowBlur = style.ShadowBlur * scale;
  if (!style.ShadowX && !style.ShadowY && !style.ShadowBlur) ctx.shadowColor = 'transparent';
  if (style.Fade || style.Feather || layer.Masks.length || layer.Effects.length || kind === Kind.Text && !Typography.Smoothing) {
    const size = Math.min(1, 1536 / Math.max(w, h));
    const surface = Object.assign(document.createElement('canvas'), { width: Math.ceil(w * size), height: Math.ceil(h * size) });
    const drawing = surface.getContext('2d', { willReadFrequently: true });
    drawing.save();
    drawing.scale(size, size);
    paintContent(drawing, layer, images, image);
    drawing.restore();
    finishLayer(surface, layer, cssColor);
    ctx.drawImage(surface, 0, 0, w, h);
  } else paintContent(ctx, layer, images, image);
  ctx.restore();
}

function paintContent(ctx, layer, images, image) {
  const { Width: w, Height: h, Appearance: style, Kind: kind, Photo, Typography } = layer;
  const outline = cssColor(style.OutlineColor);
  const edge = texture(ctx, style.EdgePattern, outline, style.EdgePattern === 'picture' ? .18 : 1, 0, 0, 0,
    style.EdgePattern === 'picture' ? images.get('stock:Coast') : null) || outline;
  ctx.strokeStyle = edge;
  ctx.lineWidth = style.OutlineWidth || 1;
  ctx.lineJoin = ctx.lineCap = 'round';
  if (style.Edge === 'dash') ctx.setLineDash([ctx.lineWidth * 4, ctx.lineWidth * 2]);
  if (style.Edge === 'dot') ctx.setLineDash([ctx.lineWidth * .2, ctx.lineWidth * 2.5]);
  if (kind === Kind.Image) {
    if (image) {
      ctx.save();
      if (Photo.Cutout) ctx.clip(geometry(layer));
      ctx.translate(Photo.FlipHorizontal ? w : 0, Photo.FlipVertical ? h : 0);
      ctx.scale(Photo.FlipHorizontal ? -1 : 1, Photo.FlipVertical ? -1 : 1);
      ctx.drawImage(adjustImage(layer, image), 0, 0, w, h);
      ctx.restore();
      if (style.OutlineWidth) ctx.stroke(geometry(layer));
    }
    return;
  }
  let fill = cssColor(layer.Color);
  if (style.GradientColor) {
    const angle = style.GradientAngle * Math.PI / 180;
    const dx = Math.cos(angle) * w / 2, dy = Math.sin(angle) * h / 2;
    const gradient = style.GradientStyle === 'radial' ? ctx.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, Math.max(w, h) / 2) :
      ctx.createLinearGradient(w / 2 - dx, h / 2 - dy, w / 2 + dx, h / 2 + dy);
    gradient.addColorStop(0, fill);
    if (style.GradientStyle === 'bands' && style.GradientMiddle) {
      gradient.addColorStop(1 / 3, fill);
      gradient.addColorStop(1 / 3, cssColor(style.GradientMiddle));
      gradient.addColorStop(2 / 3, cssColor(style.GradientMiddle));
      gradient.addColorStop(2 / 3, cssColor(style.GradientColor));
    } else if (style.GradientMiddle) gradient.addColorStop(.5, cssColor(style.GradientMiddle));
    gradient.addColorStop(1, cssColor(style.GradientColor));
    fill = gradient;
  }
  fill = texture(ctx, style.Pattern, cssColor(layer.Color), style.PatternScale, style.GradientAngle,
    style.PatternX, style.PatternY, images.get(style.PatternImage ? 'svg:' + style.PatternImage : style.PatternPng)) || fill;
  ctx.fillStyle = fill;
  if (kind === Kind.Text) {
    ctx.clip(geometry(layer));
    ctx.font = (Typography.Italic ? 'italic ' : '') + (Typography.Bold ? 'bold ' : '') + layer.FontSize + 'px ' + JSON.stringify(Typography.Font) + ', sans-serif';
    ctx.textAlign = ['left', 'center', 'right'][Typography.Alignment];
    ctx.textBaseline = 'top';
    const x = [0, w / 2, w][Typography.Alignment];
    const draw = (text, x, y) => {
      if (style.OutlineWidth) ctx.strokeText(text, x, y);
      ctx.fillText(text, x, y);
    };
    if (Typography.Bend) {
      const glyphs = Array.from(layer.Caption.replace(/\s+/g, ' ')), arc = Typography.Bend * Math.PI / 180;
      const radius = Math.min(w, h * 2) * .42 / Math.max(.2, Math.abs(Math.sin(arc / 2)));
      ctx.textAlign = 'center';
      glyphs.forEach((glyph, index) => {
        const angle = arc * ((index + .5) / glyphs.length - .5);
        ctx.save();
        ctx.translate(w / 2 + radius * Math.sin(angle) * Math.sign(arc),
          h / 2 - layer.FontSize / 2 + radius * (1 - Math.cos(angle)) * Math.sign(arc));
        ctx.rotate(angle);
        draw(glyph, 0, 0);
        ctx.restore();
      });
    } else if (Typography.Flow === 'vertical') {
      ctx.textAlign = 'center';
      Array.from(layer.Caption).forEach((glyph, index) => draw(glyph, w / 2, index * layer.FontSize));
    } else for (const [index, line] of textLines(ctx, layer.Caption, w).entries()) {
      const y = index * layer.FontSize * 1.13;
      if (y >= h) break;
      draw(line, x, y);
    }
  } else {
    const path = geometry(layer);
    if (kind === Kind.Stroke && layer.Path.length > 1 && !layer.Brush.Closed) {
      if (style.OutlineWidth) {
        ctx.lineWidth = layer.BrushWidth + style.OutlineWidth * 2;
        ctx.stroke(path);
      }
      ctx.strokeStyle = fill;
      ctx.lineWidth = layer.BrushWidth;
      if (layer.Brush.Style === 'chalk') ctx.setLineDash([1, layer.BrushWidth / 3]);
      if (layer.Brush.Style === 'marker') ctx.globalAlpha *= .65;
      if (layer.Brush.Style === 'theme') ctx.setLineDash([ctx.lineWidth * 2, ctx.lineWidth]);
      if (layer.Brush.Style === 'stamp' || layer.Brush.Style === 'ribbon') {
        const points = layer.Path;
        const size = layer.BrushWidth;
        const stamp = images.get('stock:' + layer.Brush.Source);
        let distance = 0;
        for (let index = 1; index < points.length; index++) {
          const a = points[index - 1], b = points[index];
          const dx = (b.X - a.X) * w, dy = (b.Y - a.Y) * h, length = Math.hypot(dx, dy);
          while (stamp && distance < length) {
            ctx.save();
            ctx.translate(a.X * w + dx * distance / length, a.Y * h + dy * distance / length);
            ctx.rotate(Math.atan2(dy, dx));
            if (layer.Brush.Style === 'ribbon') ctx.drawImage(stamp, -size / 2, -size / 4, size, size / 2);
            else ctx.drawImage(stamp, -size / 2, -size / 2, size, size);
            ctx.restore();
            distance += size * (layer.Brush.Style === 'ribbon' ? .3 : 1);
          }
          distance -= length;
        }
      } else ctx.stroke(path);
      ctx.setLineDash([]);
      for (const [enabled, a, b] of [[layer.Brush.Start, layer.Path[0], layer.Path[1]],
        [layer.Brush.End, layer.Path.at(-1), layer.Path.at(-2)]]) {
        if (!enabled) continue;
        const angle = Math.atan2((a.Y - b.Y) * h, (a.X - b.X) * w), size = Math.max(6, layer.BrushWidth * 2.8);
        ctx.beginPath(); ctx.moveTo(a.X * w, a.Y * h);
        for (const side of [-.55, .55]) ctx.lineTo(a.X * w - size * Math.cos(angle + side), a.Y * h - size * Math.sin(angle + side));
        ctx.closePath(); ctx.fill();
      }
    } else {
      ctx.fill(path);
      if (style.OutlineWidth && (kind !== Kind.Stroke || layer.Brush.Closed)) {
        ctx.stroke(path);
        if (style.Edge === 'double' || style.Edge === 'triple') {
          ctx.lineWidth = style.OutlineWidth / (style.Edge === 'double' ? 3 : 5);
          ctx.strokeStyle = fill;
          ctx.stroke(path);
          if (style.Edge === 'triple') { ctx.lineWidth /= 3; ctx.strokeStyle = cssColor(style.OutlineColor); ctx.stroke(path); }
        }
      }
    }
  }
}

export function paint(ctx, project, images, options = {}) {
  const { selected = -1, scale = 1, matte = false, trace, origin = { X: 0, Y: 0 }, grid, time } = options;
  ctx.save();
  ctx.resetTransform();
  ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
  ctx.scale(scale, options.scaleY ?? scale);
  ctx.translate(origin.X, origin.Y);
  if (matte) {
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, project.Width, project.Height);
  }
  ctx.fillStyle = cssColor(project.Background);
  ctx.fillRect(0, 0, project.Width, project.Height);
  const backdrop = project.Backdrop;
  if (backdrop?.Style === 'image' && backdrop.Image && !backdrop.Tile) {
    const graphic = images.get('svg:' + backdrop.Image);
    if (graphic) ctx.drawImage(graphic, 0, 0, project.Width, project.Height);
  } else if (backdrop) {
    const pattern = texture(ctx, backdrop.Style, cssColor(project.Background), backdrop.Scale, 0, 0, 0, images.get('svg:' + backdrop.Image));
    if (pattern) { ctx.fillStyle = pattern; ctx.fillRect(0, 0, project.Width, project.Height); }
  }
  if (grid) {
    ctx.strokeStyle = '#55908666'; ctx.lineWidth = 1 / scale;
    ctx.beginPath();
    for (let x = grid; x < project.Width; x += grid) { ctx.moveTo(x, 0); ctx.lineTo(x, project.Height); }
    for (let y = grid; y < project.Height; y += grid) { ctx.moveTo(0, y); ctx.lineTo(project.Width, y); }
    ctx.stroke();
  }
  const appearance = rapidAppearances(project.Layers);
  for (const index of objectOrder(project)) {
    const layer = appearance(project.Layers[index]);
    if (!layer.Visible || !namedLayer(project, layer.LayerId).Visible || layer.Opacity <= 0) continue;
    let animated = layer;
    if (time !== undefined) {
      const phase = time * 2 * Math.PI;
      switch (layer.Web.Animation) {
        case 'float': animated = { ...layer, Y: layer.Y - Math.sin(phase) * 14 }; break;
        case 'spin': animated = { ...layer, Angle: layer.Angle + time * 360 }; break;
        case 'fade': animated = { ...layer, Opacity: layer.Opacity * (.6 + .4 * Math.cos(phase)) }; break;
        case 'pulse': {
          const change = Math.sin(phase) * .12;
          animated = { ...layer, Width: layer.Width * (1 + change), Height: layer.Height * (1 + change),
            X: layer.X - change * layer.Width / 2, Y: layer.Y - change * layer.Height / 2 };
          break;
        }
      }
    }
    paintLayer(ctx, animated, images);
  }
  const selectedIndices = Array.isArray(selected) ? selected : [selected];
  const frame = selectionFrame(project.Layers, selectedIndices);
  const uiScale = options.uiScale ?? scale;
  if (frame) {
    const { corners, handles, top, rotation } = selectionHandles(frame, uiScale, options.largeHandles);
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(corners[0].X, corners[0].Y);
    for (const corner of corners.slice(1)) ctx.lineTo(corner.X, corner.Y);
    ctx.closePath();
    ctx.strokeStyle = '#072D32';
    ctx.lineWidth = 3 / uiScale;
    ctx.stroke();
    ctx.setLineDash([5 / uiScale, 3 / uiScale]);
    ctx.strokeStyle = '#B5FCDA';
    ctx.lineWidth = 1.5 / uiScale;
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = '#B5FCDA';
    if (options.transformHandles) {
      ctx.beginPath();
      ctx.moveTo(top.X, top.Y);
      ctx.lineTo(rotation.X, rotation.Y);
      ctx.stroke();
      ctx.strokeStyle = '#072D32';
      ctx.lineWidth = 1 / uiScale;
      const halfSize = (options.largeHandles ? 6 : 3.5) / uiScale;
      for (const handle of handles) {
        ctx.beginPath();
        if (handle.type === 'Rotate') ctx.arc(handle.X, handle.Y, halfSize + 1 / uiScale, 0, Math.PI * 2);
        else ctx.rect(handle.X - halfSize, handle.Y - halfSize, halfSize * 2, halfSize * 2);
        ctx.fill();
        ctx.stroke();
      }
    }
    const nodeLayer = project.Layers[selectedIndices[0]];
    if (options.nodes && nodeLayer?.Kind === Kind.Stroke) for (const point of nodeLayer.Path) {
      const { X, Y } = localToWorld(nodeLayer, point);
      ctx.fillRect(X - 3 / uiScale, Y - 3 / uiScale, 6 / uiScale, 6 / uiScale);
    }
    ctx.restore();
  }
  if (options.guides) {
    ctx.strokeStyle = '#48A8F0'; ctx.lineWidth = 1 / scale; ctx.beginPath();
    for (const x of project.Guides.X) { ctx.moveTo(x, -origin.Y); ctx.lineTo(x, ctx.canvas.height / scale - origin.Y); }
    for (const y of project.Guides.Y) { ctx.moveTo(-origin.X, y); ctx.lineTo(ctx.canvas.width / scale - origin.X, y); }
    ctx.stroke();
  }
  if (options.backgroundHandle) {
    const size = 8 / uiScale;
    ctx.fillStyle = '#FBDB72';
    ctx.fillRect(project.Width - size / 2, project.Height - size / 2, size, size);
    ctx.strokeStyle = '#1B292B'; ctx.lineWidth = 1 / uiScale;
    ctx.strokeRect(project.Width - size / 2, project.Height - size / 2, size, size);
  }
  ctx.restore();
  if (trace?.length) {
    ctx.save();
    ctx.scale(scale, options.scaleY ?? scale);
    ctx.translate(origin.X, origin.Y);
    ctx.setLineDash([5 / scale, 4 / scale]);
    ctx.lineWidth = 2 / scale;
    ctx.strokeStyle = '#71F7C5';
    if (options.region) {
      const a = trace[0], b = trace.at(-1);
      ctx.strokeRect(a.X, a.Y, b.X - a.X, b.Y - a.Y);
    } else {
      ctx.beginPath();
      ctx.moveTo(trace[0].X, trace[0].Y);
      for (const p of trace.slice(1)) ctx.lineTo(p.X, p.Y);
      ctx.stroke();
    }
    ctx.restore();
  }
  if (options.brush) {
    const { pointer, source, radius } = options.brush;
    ctx.save();
    ctx.scale(scale, options.scaleY ?? scale);
    ctx.translate(origin.X, origin.Y);
    ctx.strokeStyle = '#FBDB72';
    ctx.lineWidth = 2 / scale;
    ctx.beginPath();
    if (pointer) ctx.arc(pointer.X, pointer.Y, radius, 0, Math.PI * 2);
    if (source) {
      const arm = 6 / scale;
      ctx.moveTo(source.X - arm, source.Y); ctx.lineTo(source.X + arm, source.Y);
      ctx.moveTo(source.X, source.Y - arm); ctx.lineTo(source.X, source.Y + arm);
    }
    ctx.stroke();
    ctx.restore();
  }
}

export async function loadImages(layers, backdrop) {
  const bytes = [...new Set([
    ...layers.filter(layer => layer.Kind === Kind.Image).map(imageKey),
    ...layers.flatMap(({ Appearance: style }) => style.PatternImage ? ['svg:' + style.PatternImage] : style.PatternPng ? [style.PatternPng] : []),
    ...(backdrop?.Image ? ['svg:' + backdrop.Image] : [])
  ])];
  const sources = new Set(layers.flatMap(layer => [
    ...(['stamp', 'ribbon'].includes(layer.Brush.Style) ? [layer.Brush.Source] : []),
    ...(layer.Appearance.EdgePattern === 'picture' ? ['Coast'] : [])
  ]));
  if (sources.size) {
    const { stock, svgBytes } = await import('./examples.mjs');
    return new Map([...await Promise.all(bytes.map(async value => [value, await imageFor(value)])),
      ...await Promise.all([...sources].map(async name => ['stock:' + name, await imageFor('svg:' + svgBytes(stock[name]))]))]);
  }
  return new Map(await Promise.all(bytes.map(async value => [value, await imageFor(value)])));
}
