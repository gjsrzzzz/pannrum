import { blank, Kind, makeLayer, maxFile, maxPixels, maxSide, parseProject } from './model.mjs';
import { loadImages, paint } from './render.mjs';

export const photoTypes = 'image/png,image/jpeg,image/webp,image/gif,image/bmp,image/avif,.ico';

export async function readPhoto(file) {
  if (!file || file.size > 45 * 1024 * 1024) throw Error('Choose a photo up to 45 MB.');
  const bitmap = await createImageBitmap(file).catch(() => { throw Error('This image format could not be opened.'); });
  const { width, height } = bitmap;
  try {
    if (width > maxSide || height > maxSide || width * height > maxPixels) throw Error('Photo exceeds the canvas size limits.');
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    canvas.getContext('2d').drawImage(bitmap, 0, 0);
    const ImagePng = canvas.toDataURL('image/png').split(',')[1];
    if (ImagePng.length > 60 * 1024 * 1024) throw Error('The photo exceeds 45 MB after PNG conversion.');
    return { width, height, layer: makeLayer(Kind.Image, { X: 0, Y: 0, Width: width, Height: height,
      ImagePng, Name: file.name.replace(/\.[^.]+$/, '').slice(0, 150) || 'Photo' }) };
  } finally {
    bitmap.close();
  }
}

export async function readProject(file) {
  if (file.size > maxFile) throw Error('The project exceeds 160 MB.');
  if (file.name.toLowerCase().endsWith('.canvaswork')) {
    let value;
    try { value = JSON.parse((await file.text()).replace(/^\uFEFF/, '')); }
    catch { throw Error('This file does not contain valid Canvas Workshop JSON.'); }
    const project = parseProject(value);
    await loadImages(project.Layers);
    return project;
  }
  const { width, height, layer } = await readPhoto(file);
  return { ...blank(width, height, '#00FFFFFF'), Layers: [layer] };
}

export function download(blob, filename) {
  const href = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = href;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(href), 30000);
}

export function saveProject(project, filename) {
  const blob = new Blob([JSON.stringify(project)], { type: 'application/json' });
  if (blob.size > maxFile) throw Error('The project exceeds 160 MB.');
  download(blob, filename + '.canvaswork');
}

function encodeBmp(ctx, w, h) {
  const stride = Math.ceil(w * 3 / 4) * 4;
  const pixels = ctx.getImageData(0, 0, w, h).data;
  const data = new Uint8Array(54 + stride * h), view = new DataView(data.buffer);
  data.set([66, 77]);
  view.setUint32(2, data.length, true);
  view.setUint32(10, 54, true);
  view.setUint32(14, 40, true);
  view.setInt32(18, w, true);
  view.setInt32(22, h, true);
  view.setUint16(26, 1, true);
  view.setUint16(28, 24, true);
  view.setUint32(34, stride * h, true);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const from = ((h - 1 - y) * w + x) * 4, to = 54 + stride * y + x * 3;
    data[to] = pixels[from + 2];
    data[to + 1] = pixels[from + 1];
    data[to + 2] = pixels[from];
  }
  return new Blob([data], { type: 'image/bmp' });
}

function encodeTiff(ctx, w, h) {
  const tags = 12, bitsOffset = 8 + 2 + 12 * tags + 4, imageOffset = bitsOffset + 8;
  const data = new Uint8Array(imageOffset), view = new DataView(data.buffer);
  const word = (position, value) => view.setUint16(position, value, true);
  const long = (position, value) => view.setUint32(position, value, true);
  data.set([73, 73]);
  word(2, 42);
  long(4, 8);
  word(8, tags);
  const directory = [
    [256, 4, 1, w], [257, 4, 1, h], [258, 3, 4, bitsOffset], [259, 3, 1, 1],
    [262, 3, 1, 2], [273, 4, 1, imageOffset], [274, 3, 1, 1], [277, 3, 1, 4],
    [278, 4, 1, h], [279, 4, 1, w * h * 4], [284, 3, 1, 1], [338, 3, 1, 2]
  ];
  for (const [index, [tag, type, count, value]] of directory.entries()) {
    const offset = 10 + index * 12;
    word(offset, tag);
    word(offset + 2, type);
    long(offset + 4, count);
    long(offset + 8, value);
  }
  for (let channel = 0; channel < 4; channel++) word(bitsOffset + channel * 2, 8);
  return new Blob([data, ctx.getImageData(0, 0, w, h).data], { type: 'image/tiff' });
}

export async function exportImage(project, filename, extension) {
  const { Width: w, Height: h, Layers } = project;
  const images = await loadImages(Layers);
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: ['bmp', 'tiff'].includes(extension) });
  paint(ctx, project, images, { matte: extension === 'jpg' || extension === 'bmp' });
  let blob;
  if (extension === 'bmp') blob = encodeBmp(ctx, w, h);
  else if (extension === 'tiff') blob = encodeTiff(ctx, w, h);
  else blob = await new Promise(resolve => canvas.toBlob(resolve, extension === 'jpg' ? 'image/jpeg' : 'image/png', .92));
  if (!blob) throw Error('The image could not be encoded.');
  download(blob, filename + '.' + extension);
}
