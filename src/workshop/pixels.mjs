import { Kind } from './model.mjs';

const cache = new WeakMap();
const canvasOf = (width, height) => Object.assign(document.createElement('canvas'), { width, height });
const limit = (value, max) => Math.min(max - 1, Math.max(0, value));
const colors = hex => [1, 3, 5].map(start => Number.parseInt(hex.slice(start, start + 2), 16));

export function adjustImage(layer, source) {
  const { Brightness, Grayscale, Photo } = layer;
  const { Hue, Tint, Red, Green, Blue, Blur, Colorize, Contrast, Saturation, Negative, Repairs } = Photo;
  if (!Brightness && !Grayscale && !Contrast && Saturation === 1 && !Negative && !Hue &&
      !Tint && !Red && !Green && !Blue && !Blur && !Colorize && !Repairs.length) return source;
  const key = JSON.stringify([Brightness, Grayscale, Hue, Tint, Red, Green, Blue, Blur, Colorize, Contrast, Saturation, Negative, Repairs]);
  const previous = cache.get(source);
  if (previous?.key === key) return previous.canvas;
  const scale = Math.min(1, 2048 / Math.max(source.naturalWidth, source.naturalHeight));
  const w = Math.max(1, Math.round(source.naturalWidth * scale)), h = Math.max(1, Math.round(source.naturalHeight * scale));
  const canvas = canvasOf(w, h), ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (Hue || Blur > 0) ctx.filter = `hue-rotate(${Hue}deg) blur(${Math.max(0, Blur)}px)`;
  ctx.drawImage(source, 0, 0, w, h);
  ctx.filter = 'none';
  const image = ctx.getImageData(0, 0, w, h), data = image.data;
  const original = Repairs.some(repair => repair.Mode === 'restore') ? (() => {
    ctx.clearRect(0, 0, w, h); ctx.drawImage(source, 0, 0, w, h);
    return ctx.getImageData(0, 0, w, h).data;
  })() : null;
  const contrast = 4 ** Contrast, saturation = Grayscale ? 0 : Saturation;
  const tint = Colorize ? colors(Colorize) : null, balance = [Red + Tint, Green, Blue - Tint];
  for (let index = 0; index < data.length; index += 4) {
    const luma = .2126 * data[index] + .7152 * data[index + 1] + .0722 * data[index + 2];
    for (let channel = 0; channel < 3; channel++) {
      const color = tint ? luma * tint[channel] / 128 : luma + (data[index + channel] - luma) * saturation;
      const value = (color - 127.5) * contrast + 127.5 + (Brightness + balance[channel]) * 255;
      data[index + channel] = Negative ? 255 - value : value;
    }
  }
  if (Blur < 0) {
    const input = data.slice(), amount = -Blur / 10;
    for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
      const i = (y * w + x) * 4;
      for (let c = 0; c < 3; c++) {
        const at = i + c;
        data[at] = input[at] * (1 + amount) - amount * (input[at - 4] + input[at + 4] + input[at - w * 4] + input[at + w * 4]) / 4;
      }
    }
  }
  for (const repair of Repairs) applyRepair(data, original, w, h, repair);
  ctx.putImageData(image, 0, 0);
  cache.set(source, { key, canvas });
  return canvas;
}

function applyRepair(data, original, w, h, repair) {
  const { Mode, Points, Source, Strength, Radius, Tolerance, Global, Invert } = repair;
  const pixel = (x, y) => (limit(y, h) * w + limit(x, w)) * 4;
  if (!Points.length || !Strength) return;
  const input = data.slice();
  const px = Math.round(Points[0].X * (w - 1)), py = Math.round(Points[0].Y * (h - 1));
  if (Mode === 'color') {
    const sample = pixel(px, py);
    const close = index => input[index + 3] && Math.max(...[0, 1, 2].map(channel =>
      Math.abs(input[index + channel] - input[sample + channel]))) <= Tolerance;
    if (Global) {
      for (let i = 0; i < data.length; i += 4) if (Boolean(close(i)) !== Invert) data[i + 3] *= 1 - Strength;
    } else {
      const stack = [sample / 4], seen = new Uint8Array(w * h);
      seen[sample / 4] = 1;
      while (stack.length) {
        const index = stack.pop(), x = index % w, y = Math.floor(index / w);
        if (!close(index * 4)) continue;
        seen[index] = 2;
        for (const next of [x > 0 ? index - 1 : -1, x + 1 < w ? index + 1 : -1,
          y > 0 ? index - w : -1, y + 1 < h ? index + w : -1]) {
          if (next >= 0 && !seen[next]) { seen[next] = 1; stack.push(next); }
        }
      }
      for (let i = 0; i < seen.length; i++) if ((seen[i] === 2) !== Invert) data[i * 4 + 3] *= 1 - Strength;
    }
    return;
  }
  const radius = Math.max(1, Math.round(Radius * Math.min(w, h)));
  const touched = new Uint8Array(w * h);
  const offsetX = Source.length ? Math.round(Source[0].X * (w - 1)) - px : 0;
  const offsetY = Source.length ? Math.round(Source[0].Y * (h - 1)) - py : 0;
  for (const [pointIndex, point] of Points.entries()) {
    const cx = Math.round(point.X * (w - 1)), cy = Math.round(point.Y * (h - 1));
    const previous = Points[pointIndex - 1] || point;
    const x0 = Math.round(previous.X * (w - 1)), y0 = Math.round(previous.Y * (h - 1));
    const length = Math.hypot(cx - x0, cy - y0);
    const steps = Math.max(1, Math.ceil(length / Math.max(1, radius / 2)));
    for (let step = 0; step <= steps; step++) {
      const bx = Math.round(x0 + (cx - x0) * step / steps), by = Math.round(y0 + (cy - y0) * step / steps);
      for (let y = Math.max(0, by - radius); y <= Math.min(h - 1, by + radius); y++) {
        for (let x = Math.max(0, bx - radius); x <= Math.min(w - 1, bx + radius); x++) {
          const distance = Math.hypot(x - bx, y - by) / radius;
          if (distance > 1) continue;
          const weight = Math.round(255 * Strength * (1 - distance * distance));
          const index = y * w + x, i = index * 4;
          if (touched[index] >= weight) continue;
          touched[index] = weight;
          const k = weight / 255;
          if (Mode === 'erase') { data[i + 3] = input[i + 3] * (1 - k); continue; }
          if (Mode === 'red-eye') {
            data[i] = input[i] - k * Math.max(0, input[i] - (input[i + 1] + input[i + 2]) / 2);
            continue;
          }
          const radial = Mode === 'bulge' ? .5 : Mode === 'shrink' ? 1.6 : 1;
          const sample = Mode === 'clone' ? pixel(x + offsetX, y + offsetY) :
            Mode === 'smudge' ? pixel(x + x0 - cx, y + y0 - cy) :
            radial !== 1 ? pixel(Math.round(bx + (x - bx) * radial), Math.round(by + (y - by) * radial)) : i;
          const skip = Mode === 'scratch' ? Math.max(2, radius / 2 | 0) : Math.max(1, radius / 4 | 0);
          for (let channel = 0; channel < 3; channel++) {
            const current = input[i + channel];
            let target;
            if (Mode === 'restore') target = original[i + channel];
            else if (Mode === 'lighten') target = current + 70;
            else if (Mode === 'dust' || Mode === 'scratch') {
              target = (input[pixel(x - skip, y) + channel] + input[pixel(x + skip, y) + channel] +
                input[pixel(x, y - skip) + channel] + input[pixel(x, y + skip) + channel]) / 4;
            } else target = input[sample + channel];
            data[i + channel] = current + (target - current) * k;
          }
        }
      }
    }
  }
}

export function finishLayer(canvas, layer, cssColor) {
  const w = canvas.width, h = canvas.height, ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.resetTransform();
  if (layer.Kind === Kind.Text && !layer.Typography.Smoothing) {
    const raster = ctx.getImageData(0, 0, w, h);
    let opaque = 0;
    for (let i = 3; i < raster.data.length; i += 4) opaque = Math.max(opaque, raster.data[i]);
    for (let i = 3; i < raster.data.length; i += 4) raster.data[i] = raster.data[i] > opaque / 2 ? opaque : 0;
    ctx.putImageData(raster, 0, 0);
  }
  for (const mask of layer.Masks) {
    const surface = canvasOf(w, h), draw = surface.getContext('2d');
    draw.translate((mask.X + mask.Width / 2) * w, (mask.Y + mask.Height / 2) * h);
    draw.rotate(mask.Angle * Math.PI / 180);
    draw.filter = mask.Softness ? `blur(${mask.Softness * Math.min(w, h) / 7}px)` : 'none';
    draw.beginPath();
    if (mask.Type === 'trace' && mask.Points.length) {
      mask.Points.forEach(({ X, Y }, index) => draw[index ? 'lineTo' : 'moveTo'](
        (X - mask.X - mask.Width / 2) * w, (Y - mask.Y - mask.Height / 2) * h));
      draw.closePath();
    } else if (mask.Type === 'ellipse') draw.ellipse(0, 0, mask.Width * w / 2, mask.Height * h / 2, 0, 0, Math.PI * 2);
    else draw.rect(-mask.Width * w / 2, -mask.Height * h / 2, mask.Width * w, mask.Height * h);
    draw.fill();
    ctx.globalCompositeOperation = mask.Mode === 'erase' ? 'destination-out' : 'destination-in';
    ctx.drawImage(surface, 0, 0);
  }
  if (layer.Appearance.Feather) {
    const surface = canvasOf(w, h), draw = surface.getContext('2d');
    draw.filter = `blur(${Math.max(.4, layer.Appearance.Feather * Math.min(w, h) / 8)}px)`;
    draw.drawImage(canvas, 0, 0);
    ctx.globalCompositeOperation = 'destination-in';
    ctx.drawImage(surface, 0, 0);
  }
  if (layer.Appearance.Fade) {
    const gradient = ctx.createLinearGradient(0, 0, w, 0);
    gradient.addColorStop(0, '#000');
    gradient.addColorStop(1, `rgba(0,0,0,${1 - layer.Appearance.Fade})`);
    ctx.globalCompositeOperation = 'destination-in';
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, w, h);
  }
  ctx.globalCompositeOperation = 'source-over';
  for (const effect of layer.Effects) {
    if (!effect.Amount) continue;
    applyEffect(canvas, effect, cssColor);
  }
}

function applyEffect(canvas, effect, cssColor) {
  const w = canvas.width, h = canvas.height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const { Name, Amount, Color, Angle, Bevel, Light } = effect;
  const input = ctx.getImageData(0, 0, w, h), original = input.data.slice();
  const angle = Angle * Math.PI / 180, direction = [Math.cos(angle), Math.sin(angle)];
  const depth = Math.max(1, Math.round(Amount * Math.min(w, h) / 6));
  const rgb = colors(cssColor(Color));
  const at = (x, y) => x >= 0 && x < w && y >= 0 && y < h ? (y * w + x) * 4 : -1;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const index = at(x, y), dx = x - w / 2, dy = y - h / 2;
    if (['Wave','Bulge','Kaleidoscope'].includes(Name)) {
      const distance = Math.hypot(dx / (w / 2), dy / (h / 2));
      let sx = x, sy = y;
      if (Name === 'Wave') sx += Math.sin(y / h * Math.PI * 4) * depth;
      else if (Name === 'Bulge' && distance < 1) {
        sx -= dx * (1 - distance) * Amount; sy -= dy * (1 - distance) * Amount;
      } else if (Name === 'Kaleidoscope') {
        const sector = Math.PI / (2 + Math.round(Amount * 5));
        const theta = Math.abs(((Math.atan2(dy, dx) + Math.PI * 2) % (sector * 2)) - sector);
        sx = w / 2 + Math.hypot(dx, dy) * Math.cos(theta);
        sy = h / 2 + Math.hypot(dx, dy) * Math.sin(theta);
      }
      const source = at(Math.round(sx), Math.round(sy));
      for (let c = 0; c < 4; c++) input.data[index + c] = original[source + c] && source >= 0 ? original[source + c] : 0;
      continue;
    }
    const step = Math.max(1, Math.round(depth * (Name === 'Extrude' ? 1 : Bevel)));
    const shade = at(Math.round(x - step * direction[0]), Math.round(y - step * direction[1]));
    const reverse = at(Math.round(x + step * direction[0]), Math.round(y + step * direction[1]));
    const mask = original[index + 3] / 255, edge = shade < 0 ? 0 : original[shade + 3] / 255;
    if (!mask && Name === 'Extrude' && shade >= 0 && edge) {
      for (let c = 0; c < 3; c++) input.data[index + c] = rgb[c] * (.5 + Light / 2);
      input.data[index + 3] = edge * 255;
      continue;
    }
    if (!mask) continue;
    for (let c = 0; c < 3; c++) {
      const value = original[index + c];
      switch (Name) {
        case 'Glow': input.data[index + c] = value + (rgb[c] - value) * Amount * (1 - edge); break;
        case 'Emboss': case 'Embed': case 'Extrude':
          input.data[index + c] = value + (edge - ((reverse < 0 ? 0 : original[reverse + 3]) || 0) / 255) *
            Amount * 180 * Light * (Name === 'Embed' ? -1 : 1); break;
        case 'Highlight': input.data[index + c] = value + (255 - value) * Amount *
          Math.max(0, 1 - Math.hypot((x - w * .28) / w, (y - h * .22) / h) * 3); break;
        case 'Sketch': input.data[index + c] = 255 - Math.abs(value - (shade >= 0 ? original[shade + c] : value)) * Amount * 4; break;
        case 'Canvas': input.data[index + c] = value + (Math.sin(x * 1.6) + Math.cos(y * 1.6)) * Amount * 24; break;
        case 'Posterize': { const levels = Math.round(3 + (1 - Amount) * 10); input.data[index + c] = Math.round(value / 255 * levels) * 255 / levels; break; }
      }
    }
  }
  ctx.putImageData(input, 0, 0);
}

export function followEdges(source, points) {
  const scale = Math.min(1, 600 / Math.max(source.naturalWidth, source.naturalHeight));
  const width = Math.max(1, Math.round(source.naturalWidth * scale)), height = Math.max(1, Math.round(source.naturalHeight * scale));
  if (width < 3 || height < 3) return points;
  const ctx = canvasOf(width, height).getContext('2d', { willReadFrequently: true });
  ctx.drawImage(source, 0, 0, width, height);
  const data = ctx.getImageData(0, 0, width, height).data;
  const luma = (x, y) => {
    const i = (y * width + x) * 4;
    return (.2126 * data[i] + .7152 * data[i + 1] + .0722 * data[i + 2]) * data[i + 3] / 255;
  };
  return points.map(point => {
    const x0 = Math.round(point.X * (width - 1)), y0 = Math.round(point.Y * (height - 1));
    let best = 2, next = point;
    for (let y = Math.max(1, y0 - 8); y <= Math.min(height - 2, y0 + 8); y++) {
      for (let x = Math.max(1, x0 - 8); x <= Math.min(width - 2, x0 + 8); x++) {
        const score = Math.hypot(luma(x + 1, y) - luma(x - 1, y), luma(x, y + 1) - luma(x, y - 1)) - 4 * Math.hypot(x - x0, y - y0);
        if (score > best) { best = score; next = { X: x / (width - 1), Y: y / (height - 1) }; }
      }
    }
    return next;
  });
}
