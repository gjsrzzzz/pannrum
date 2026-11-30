import { blank, Kind, makeLayer, maxFile, maxPixels, maxSide, parseProject } from './model.mjs';
import { loadImages, paint } from './render.mjs';
import { encodeGif } from './gif.mjs';

export const photoTypes = 'image/png,image/jpeg,image/webp,image/gif,image/bmp,image/avif,image/svg+xml,.ico,.mix';

async function readSvg(file) {
  if (file.size > 1_000_000) throw Error('Choose an SVG under 1 MB.');
  const doc = new DOMParser().parseFromString(await file.text(), 'image/svg+xml');
  const svg = doc.documentElement;
  if (svg.localName !== 'svg' || svg.namespaceURI !== 'http://www.w3.org/2000/svg') throw Error('This file does not contain valid SVG.');
  const allowed = new Set('svg g defs title desc rect circle ellipse path line polyline polygon text tspan linearGradient radialGradient stop pattern mask clipPath'.split(' '));
  for (const element of [...svg.querySelectorAll('*')]) {
    if (!allowed.has(element.localName) || element.namespaceURI !== svg.namespaceURI) element.remove();
  }
  for (const element of [svg, ...svg.querySelectorAll('*')]) for (const attr of [...element.attributes]) {
    if (/^on|^(style|href|xlink:href)$/i.test(attr.name) ||
      /url\s*\(/i.test(attr.value) && !/^url\(#[a-z_][\w.:-]*\)$/i.test(attr.value)) element.removeAttributeNode(attr);
  }
  const box = svg.getAttribute('viewBox')?.trim().split(/[ ,]+/).map(Number);
  const dimension = name => /^\d+(?:\.\d+)?(?:px)?$/.test(svg.getAttribute(name) || '') ? parseFloat(svg.getAttribute(name)) : 0;
  const width = Math.round(dimension('width') || box?.[2] || 300);
  const height = Math.round(dimension('height') || box?.[3] || 150);
  if (width < 1 || height < 1 || width > maxSide || height > maxSide || width * height > maxPixels)
    throw Error('SVG dimensions exceed the canvas size limits.');
  svg.setAttribute('width', width);
  svg.setAttribute('height', height);
  const data = new TextEncoder().encode(new XMLSerializer().serializeToString(svg));
  let string = '';
  for (let index = 0; index < data.length; index += 8192) string += String.fromCharCode(...data.subarray(index, index + 8192));
  const layer = makeLayer(Kind.Image, { X: 0, Y: 0, Width: width, Height: height, ImageSvg: btoa(string),
    Name: file.name.replace(/\.svg$/i, '').slice(0, 150) || 'SVG artwork' });
  await loadImages([layer]);
  return { width, height, layer };
}

export async function readPhoto(file) {
  if (!file || file.size > 45 * 1024 * 1024) throw Error('Choose a photo up to 45 MB.');
  if (/\.svg$/i.test(file.name) || file.type === 'image/svg+xml') return readSvg(file);
  if (/\.mix$/i.test(file.name)) {
    const { mixThumbnail } = await import('./mix.mjs');
    const bitmap = mixThumbnail(await file.arrayBuffer());
    return readPhoto(new File([bitmap], file.name.replace(/\.mix$/i, '') + ' thumbnail.bmp', { type: 'image/bmp' }));
  }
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
    await loadImages(project.Layers, project.Backdrop);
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

export function projectBlob(project) {
  const blob = new Blob([JSON.stringify(project)], { type: 'application/json' });
  if (blob.size > maxFile) throw Error('The project exceeds 160 MB.');
  return blob;
}

function encodeBmp(ctx, w, h, dpi) {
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
  view.setInt32(38, Math.round(dpi / .0254), true);
  view.setInt32(42, Math.round(dpi / .0254), true);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const from = ((h - 1 - y) * w + x) * 4, to = 54 + stride * y + x * 3;
    data[to] = pixels[from + 2];
    data[to + 1] = pixels[from + 1];
    data[to + 2] = pixels[from];
  }
  return new Blob([data], { type: 'image/bmp' });
}

function encodeTiff(ctx, w, h, dpi) {
  const tags = 15, bitsOffset = 8 + 2 + 12 * tags + 4, resolutionOffset = bitsOffset + 8, imageOffset = resolutionOffset + 8;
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
    [278, 4, 1, h], [279, 4, 1, w * h * 4], [282, 5, 1, resolutionOffset], [283, 5, 1, resolutionOffset],
    [284, 3, 1, 1], [296, 3, 1, 2], [338, 3, 1, 2]
  ];
  for (const [index, [tag, type, count, value]] of directory.entries()) {
    const offset = 10 + index * 12;
    word(offset, tag);
    word(offset + 2, type);
    long(offset + 4, count);
    long(offset + 8, value);
  }
  for (let channel = 0; channel < 4; channel++) word(bitsOffset + channel * 2, 8);
  long(resolutionOffset, Math.round(dpi * 100));
  long(resolutionOffset + 4, 100);
  return new Blob([data, ctx.getImageData(0, 0, w, h).data], { type: 'image/tiff' });
}

async function setPngResolution(blob, dpi) {
  const buffer = await blob.arrayBuffer(), source = new DataView(buffer);
  const chunk = new Uint8Array(21), view = new DataView(chunk.buffer), ppm = Math.round(dpi / .0254);
  view.setUint32(0, 9); chunk.set([112, 72, 89, 115], 4);
  view.setUint32(8, ppm); view.setUint32(12, ppm); chunk[16] = 1;
  let crc = 0xffffffff;
  for (const value of chunk.subarray(4, 17)) {
    crc ^= value;
    for (let bit = 0; bit < 8; bit++) crc = crc >>> 1 ^ ((crc & 1) ? 0xedb88320 : 0);
  }
  view.setUint32(17, crc ^ 0xffffffff);
  let offset = 8;
  while (offset + 12 <= buffer.byteLength) {
    const end = offset + 12 + source.getUint32(offset);
    const type = source.getUint32(offset + 4);
    if (type === 0x70485973) return new Blob([buffer.slice(0, offset), chunk, buffer.slice(end)], { type: blob.type });
    if (type === 0x49444154) break;
    offset = end;
  }
  return new Blob([buffer.slice(0, offset), chunk, buffer.slice(offset)], { type: blob.type });
}

async function setJpegResolution(blob, dpi) {
  const prefix = new Uint8Array(await blob.slice(0, 18).arrayBuffer());
  if (prefix.length !== 18 || prefix[2] !== 255 || prefix[3] !== 224 ||
      ![74, 70, 73, 70, 0].every((byte, i) => prefix[i + 6] === byte)) return blob;
  prefix[13] = 1;
  const view = viewNumber(prefix);
  view.setUint16(14, Math.round(dpi));
  view.setUint16(16, Math.round(dpi));
  return new Blob([prefix, blob.slice(18)], { type: blob.type });
}
const viewNumber = data => new DataView(data.buffer);

export async function renderImage(project, extension, { width = project.Width, height = project.Height, quality = .92,
  matte = false, duration = 2, fps = 8, plays = 0, dpi = project.Resolution } = {}) {
  const w = Number(width), h = Number(height);
  if (!Number.isInteger(w) || !Number.isInteger(h) || w < 1 || h < 1 || w > maxSide || h > maxSide || w * h > maxPixels)
    throw Error('Choose valid output dimensions within the canvas limits.');
  if (!Number.isFinite(dpi) || dpi < 1 || dpi > 1200) throw Error('Choose a resolution from 1 to 1200 ppi.');
  const images = await loadImages(project.Layers, project.Backdrop);
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: ['bmp', 'tiff', 'gif'].includes(extension) });
  const draw = time => paint(ctx, project, images, { time, scale: w / project.Width, scaleY: h / project.Height,
    matte: matte || extension === 'jpg' || extension === 'bmp' });
  let blob;
  if (extension === 'gif') {
    const frameCount = Math.round(duration * fps);
    if (fps < 1 || fps > 24 || frameCount < 1 || frameCount > 120 || w * h * frameCount > 18_000_000)
      throw Error('Choose a smaller GIF, shorter duration, or slower playback speed.');
    const frames = [];
    for (let index = 0; index < frameCount; index++) {
      draw(index / frameCount);
      frames.push(ctx.getImageData(0, 0, w, h).data);
      if (index % 4 === 0) await new Promise(resolve => setTimeout(resolve, 0));
    }
    blob = encodeGif(frames, w, h, fps, plays);
  } else {
    draw();
    if (extension === 'bmp') blob = encodeBmp(ctx, w, h, dpi);
    else if (extension === 'tiff') blob = encodeTiff(ctx, w, h, dpi);
    else blob = await new Promise(resolve => canvas.toBlob(resolve, extension === 'jpg' ? 'image/jpeg' : 'image/png', quality));
  }
  if (!blob) throw Error('The image could not be encoded.');
  if (extension === 'png' && dpi !== 96) return setPngResolution(blob, dpi);
  if (extension === 'jpg' && dpi !== 96) return setJpegResolution(blob, dpi);
  return blob;
}
