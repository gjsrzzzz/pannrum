import { Kind, inversePoint } from './model.mjs';

const points = list => list.map(([X, Y]) => ({ X, Y }));
const polygons = {
  [Kind.Triangle]: points([[.5, 0], [1, 1], [0, 1]]),
  [Kind.Arrow]: points([[0, .32], [.57, .32], [.57, 0], [1, .5], [.57, 1], [.57, .68], [0, .68]]),
  [Kind.Star]: Array.from({ length: 10 }, (_, index) => {
    const angle = (index * 36 - 90) * Math.PI / 180, radius = index % 2 ? .21 : .5;
    return { X: .5 + radius * Math.cos(angle), Y: .5 + radius * Math.sin(angle) };
  })
};

export const cssColor = value => value.length === 9 ? '#' + value.slice(3) + value.slice(1, 3) : value;
const bitmaps = new Map();

export function imageFor(bytes) {
  let pending = bitmaps.get(bytes);
  if (!pending) {
    const image = new Image();
    image.src = 'data:image/png;base64,' + bytes;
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
  const data = kind === Kind.Stroke || kind === Kind.Image && Photo.Cutout === 2 ? Path : polygons[kind];
  if (kind === Kind.Ellipse || kind === Kind.Image && Photo.Cutout === 1) path.ellipse(w / 2, h / 2, w / 2, h / 2, 0, 0, 2 * Math.PI);
  else if (kind === Kind.Stroke && data.length === 1) path.arc(data[0].X * w, data[0].Y * h, BrushWidth / 2, 0, 2 * Math.PI);
  else if (data?.length) {
    path.moveTo(data[0].X * w, data[0].Y * h);
    for (const point of data.slice(1)) path.lineTo(point.X * w, point.Y * h);
    if (kind !== Kind.Stroke) path.closePath();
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
  const result = layer.Kind === Kind.Stroke && layer.Path.length > 1 ? ctx.isPointInStroke(path, x, y)
    : ctx.isPointInPath(path, x, y);
  ctx.restore();
  return result;
}

const adjustments = new WeakMap();
function adjustedPhoto(layer, source) {
  const { Brightness, Grayscale, Photo } = layer;
  if (!Brightness && !Grayscale && !Photo.Contrast && Photo.Saturation === 1 && !Photo.Negative) return source;
  const key = [Brightness, Grayscale, Photo.Contrast, Photo.Saturation, Photo.Negative].join('/');
  const previous = adjustments.get(source);
  if (previous?.key === key) return previous.canvas;
  const canvas = document.createElement('canvas');
  canvas.width = source.naturalWidth;
  canvas.height = source.naturalHeight;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(source, 0, 0);
  const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height), data = pixels.data;
  const contrast = 4 ** Photo.Contrast, saturation = Grayscale ? 0 : Photo.Saturation;
  for (let index = 0; index < data.length; index += 4) {
    const luma = .2126 * data[index] + .7152 * data[index + 1] + .0722 * data[index + 2];
    for (let channel = 0; channel < 3; channel++) {
      const color = luma + (data[index + channel] - luma) * saturation;
      const value = (color - 127.5) * contrast + 127.5 + Brightness * 255;
      data[index + channel] = Photo.Negative ? 255 - value : value;
    }
  }
  ctx.putImageData(pixels, 0, 0);
  adjustments.set(source, { key, canvas });
  return canvas;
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

function paintLayer(ctx, layer, image) {
  const { Width: w, Height: h, Appearance: style, Kind: kind, Photo, Typography } = layer;
  ctx.save();
  ctx.translate(layer.X + w / 2, layer.Y + h / 2);
  ctx.rotate(layer.Angle * Math.PI / 180);
  ctx.translate(-w / 2, -h / 2);
  ctx.globalAlpha = layer.Opacity;
  ctx.shadowColor = cssColor(style.ShadowColor);
  // Canvas shadows use device-space offsets.
  const scale = Math.hypot(ctx.getTransform().a, ctx.getTransform().b);
  ctx.shadowOffsetX = style.ShadowX * scale;
  ctx.shadowOffsetY = style.ShadowY * scale;
  if (!style.ShadowX && !style.ShadowY) ctx.shadowColor = 'transparent';
  if (kind === Kind.Image) {
    if (image) {
      if (Photo.Cutout) ctx.clip(geometry(layer));
      ctx.translate(Photo.FlipHorizontal ? w : 0, Photo.FlipVertical ? h : 0);
      ctx.scale(Photo.FlipHorizontal ? -1 : 1, Photo.FlipVertical ? -1 : 1);
      ctx.drawImage(adjustedPhoto(layer, image), 0, 0, w, h);
    }
    ctx.restore();
    return;
  }
  let fill = cssColor(layer.Color);
  if (style.GradientColor) {
    const angle = style.GradientAngle * Math.PI / 180;
    const dx = Math.cos(angle) * w / 2, dy = Math.sin(angle) * h / 2;
    const gradient = ctx.createLinearGradient(w / 2 - dx, h / 2 - dy, w / 2 + dx, h / 2 + dy);
    gradient.addColorStop(0, fill);
    gradient.addColorStop(1, cssColor(style.GradientColor));
    fill = gradient;
  }
  ctx.fillStyle = fill;
  ctx.strokeStyle = cssColor(style.OutlineColor);
  ctx.lineWidth = style.OutlineWidth || 1;
  ctx.lineJoin = ctx.lineCap = 'round';
  if (kind === Kind.Text) {
    ctx.clip(geometry(layer));
    ctx.font = (Typography.Italic ? 'italic ' : '') + (Typography.Bold ? 'bold ' : '') + layer.FontSize + 'px ' + JSON.stringify(Typography.Font) + ', sans-serif';
    ctx.textAlign = ['left', 'center', 'right'][Typography.Alignment];
    ctx.textBaseline = 'top';
    const x = [0, w / 2, w][Typography.Alignment];
    for (const [index, line] of textLines(ctx, layer.Caption, w).entries()) {
      const y = index * layer.FontSize * 1.13;
      if (y >= h) break;
      if (style.OutlineWidth) ctx.strokeText(line, x, y);
      ctx.fillText(line, x, y);
    }
  } else {
    const path = geometry(layer);
    if (kind === Kind.Stroke && layer.Path.length > 1) {
      ctx.strokeStyle = fill;
      ctx.lineWidth = layer.BrushWidth;
      ctx.stroke(path);
    } else {
      ctx.fill(path);
      if (style.OutlineWidth && kind !== Kind.Stroke) ctx.stroke(path);
    }
  }
  ctx.restore();
}

export function paint(ctx, project, images, options = {}) {
  const { selected = -1, scale = 1, matte = false, trace } = options;
  ctx.save();
  ctx.resetTransform();
  ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
  ctx.scale(scale, scale);
  if (matte) {
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, project.Width, project.Height);
  }
  ctx.fillStyle = cssColor(project.Background);
  ctx.fillRect(0, 0, project.Width, project.Height);
  for (const layer of project.Layers) if (layer.Visible && layer.Opacity > 0) paintLayer(ctx, layer, images.get(layer.ImagePng));
  const layer = project.Layers[selected];
  if (layer) {
    const { X, Y, Width: w, Height: h, Angle } = layer;
    ctx.translate(X + w / 2, Y + h / 2);
    ctx.rotate(Angle * Math.PI / 180);
    ctx.strokeStyle = '#072D32';
    ctx.lineWidth = 3 / scale;
    ctx.strokeRect(-w / 2, -h / 2, w, h);
    ctx.setLineDash([5 / scale, 3 / scale]);
    ctx.strokeStyle = '#B5FCDA';
    ctx.lineWidth = 1.5 / scale;
    ctx.strokeRect(-w / 2, -h / 2, w, h);
  }
  ctx.restore();
  if (trace?.length) {
    ctx.save();
    ctx.scale(scale, scale);
    ctx.setLineDash([5 / scale, 4 / scale]);
    ctx.lineWidth = 2 / scale;
    ctx.strokeStyle = '#71F7C5';
    ctx.beginPath();
    ctx.moveTo(trace[0].X, trace[0].Y);
    for (const p of trace.slice(1)) ctx.lineTo(p.X, p.Y);
    ctx.stroke();
    ctx.restore();
  }
}

export async function loadImages(layers) {
  const bytes = [...new Set(layers.filter(layer => layer.Kind === Kind.Image).map(layer => layer.ImagePng))];
  return new Map(await Promise.all(bytes.map(async value => [value, await imageFor(value)])));
}
