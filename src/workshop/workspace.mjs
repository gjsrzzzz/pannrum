import { blank, clamp, maxSide, objectOrder } from './model.mjs';

export const paperSizes = {
  'Default canvas': [1200, 800], 'A4 paper': [794, 1123], 'US Letter': [816, 1056],
  'Business card': [336, 192], 'Postcard': [576, 384], 'Banner': [1200, 300],
  'DL envelope': [832, 416], 'Shipping label': [576, 384], 'Web page': [1280, 800], 'Desktop background': [1920, 1080]
};
export const measure = (units, dpi) => ({ px: 1, in: dpi, cm: dpi / 2.54, mm: dpi / 25.4 })[units];
export const guidesFrom = text => text.trim() === '' ? [] : text.split(',').map(value => {
  if (!value.trim() || !Number.isFinite(Number(value))) throw Error('Enter guide positions separated by commas.');
  return Number(value);
});
export function localToWorld(layer, point) {
  const x = (point.X - .5) * layer.Width * (layer.Transform.FlipX ? -1 : 1);
  const y = (point.Y - .5) * layer.Height * (layer.Transform.FlipY ? -1 : 1);
  const slantedX = x + y * Math.tan(layer.Transform.Shear * Math.PI / 180);
  const angle = layer.Angle * Math.PI / 180;
  return { X: layer.X + layer.Width / 2 + slantedX * Math.cos(angle) - y * Math.sin(angle),
    Y: layer.Y + layer.Height / 2 + slantedX * Math.sin(angle) + y * Math.cos(angle) };
}
export function bounds(layers) {
  if (!layers.length) return null;
  const xs = [], ys = [];
  for (const layer of layers) {
    const angle = layer.Angle * Math.PI / 180;
    const shear = Math.tan(layer.Transform.Shear * Math.PI / 180);
    for (const x of [-layer.Width / 2, layer.Width / 2]) for (const y of [-layer.Height / 2, layer.Height / 2]) {
      xs.push(layer.X + layer.Width / 2 + (x + y * shear) * Math.cos(angle) - y * Math.sin(angle));
      ys.push(layer.Y + layer.Height / 2 + (x + y * shear) * Math.sin(angle) + y * Math.cos(angle));
    }
  }
  return { X: Math.floor(Math.min(...xs)), Y: Math.floor(Math.min(...ys)), Right: Math.ceil(Math.max(...xs)), Bottom: Math.ceil(Math.max(...ys)) };
}
export function scaleLayers(layers, sx, sy, originX = 0, originY = 0) {
  return layers.map(layer => ({ ...layer, X: originX + (layer.X - originX) * sx, Y: originY + (layer.Y - originY) * sy,
    Width: clamp(layer.Width * sx, 1, maxSide), Height: clamp(layer.Height * sy, 1, maxSide),
    FontSize: clamp(layer.FontSize * sy, 1, 600), BrushWidth: clamp(layer.BrushWidth * Math.sqrt(sx * sy), 1, 200) }));
}
export function fitPicture(project) {
  const box = bounds(project.Layers);
  if (!box) return project;
  const width = Math.max(1, box.Right - box.X), height = Math.max(1, box.Bottom - box.Y);
  const scale = Math.min(project.Width / width, project.Height / height);
  return { ...project, Layers: scaleLayers(project.Layers, scale, scale, box.X, box.Y).map(layer => ({
    ...layer, X: layer.X - box.X + (project.Width - width * scale) / 2, Y: layer.Y - box.Y + (project.Height - height * scale) / 2
  })) };
}
export function rotateLayers(layers, indices, angle, pivot) {
  if (!indices.length) return layers;
  const box = pivot ? null : bounds(indices.map(index => layers[index]));
  const centerX = pivot?.X ?? (box.X + box.Right) / 2, centerY = pivot?.Y ?? (box.Y + box.Bottom) / 2;
  const cosine = Math.cos(angle * Math.PI / 180), sine = Math.sin(angle * Math.PI / 180);
  return layers.map((layer, index) => {
    if (!indices.includes(index)) return layer;
    const x = layer.X + layer.Width / 2 - centerX, y = layer.Y + layer.Height / 2 - centerY;
    return { ...layer, Angle: (layer.Angle + angle) % 360,
      X: clamp(centerX + x * cosine - y * sine - layer.Width / 2, -32768, 32768),
      Y: clamp(centerY + x * sine + y * cosine - layer.Height / 2, -32768, 32768) };
  });
}
export function selectionProject(project, selection) {
  const layers = objectOrder(project).filter(index => selection.includes(index)).map(index => project.Layers[index]);
  const box = bounds(layers);
  if (!box) throw Error('Select a layer to export.');
  const Width = Math.max(1, box.Right - box.X), Height = Math.max(1, box.Bottom - box.Y);
  return { ...blank(Width, Height, '#00FFFFFF'), Resolution: project.Resolution,
    Layers: layers.map(layer => ({ ...layer, LayerId: null, X: layer.X - box.X, Y: layer.Y - box.Y })) };
}
export function arrangeLayers(project, selection, operation, relative) {
  const set = new Set(selection), layers = project.Layers;
  const targets = layers.filter((_, i) => set.has(i));
  const box = relative === 'canvas' ? { X: 0, Y: 0, Right: project.Width, Bottom: project.Height } : bounds(targets);
  if (!box) return layers;
  return layers.map((layer, i) => {
    if (!set.has(i)) return layer;
    const item = bounds([layer]);
    const shifts = {
      Left: [box.X - item.X, 0], Center: [(box.X + box.Right - item.X - item.Right) / 2, 0], Right: [box.Right - item.Right, 0],
      Top: [0, box.Y - item.Y], Middle: [0, (box.Y + box.Bottom - item.Y - item.Bottom) / 2], Bottom: [0, box.Bottom - item.Bottom]
    };
    const [dx, dy] = shifts[operation];
    return { ...layer, X: layer.X + dx, Y: layer.Y + dy };
  });
}
