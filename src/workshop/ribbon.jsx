import React, { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { Kind, kindNames, shapeKinds } from './model.mjs';
import { shapePoints } from './render.mjs';

const shapeArtwork = Object.fromEntries(shapeKinds.map(kind => {
  const vertices = shapePoints(kind);
  const path = kind === Kind.Rectangle ? 'M3 5H21V19H3Z' :
    kind === Kind.Ellipse ? 'M3 12a9 7 0 1 0 18 0 9 7 0 1 0-18 0Z' :
    'M' + vertices.map(({ X, Y }) => `${3 + +(18 * X).toFixed(2)} ${4 + +(16 * Y).toFixed(2)}`).join('L') + 'Z';
  return [kindNames[kind].toLowerCase(), [path]];
}));

const artwork = {
  text: ['M5 8V5h14v3M12 5v14m-4 0h8', 'M3 14h4m-2-2v4'],
  crop: ['M7 3v14h14M3 7h14v14', 'M11 13l5-5'],
  templates: ['M4 4h16v16H4zM4 9h16m-9 0v11', 'M13.5 16l2-2.5 2 2.5'],
  draw: ['M5 16c2-3 4 2 6 0m-5-3L16 3l5 5-10 10-5 1zM14 5l5 5', 'M4 21h13'],
  fill: ['M4 8h16v12H4zM7 8V5h10v3', 'M5 15c3 0 4-3 7-3 2 0 3 2 7 2v5H5z'],
  edge: ['M19 16v4h-4M9 20H5v-4M5 8V4h4m6 0h4v4', 'M8 15l4-6 4 6'],
  retouch: ['M4 4h16v16H4zM4 17l5-6 4 4 3-3 4 5', 'M15 5v5m-2.5-2.5h5'],
  effects: ['M3 10l8-6 8 6-8 6zM4 15l7 5 7-5', 'M20 2v6m-3-3h6'],
  web: ['M3 5h18v14H3zM3 9h18', 'M9 16l3-4 3 4m-3-4v5'],
  output: ['M12 3v11m-4-4 4 4 4-4M5 14v6h14v-6', 'M8 17h8'],
  file: ['M6 3h8l4 4v14H6zM14 3v5h4', 'M9 13h6m-6 4h6'],
  open: ['M3 7h7l2 2h9l-3 11H3z', 'M7 7V4h10v4'],
  close: ['M5 5h14v14H5z', 'M8 8l8 8m0-8-8 8'],
  save: ['M4 4h14l2 3v13H4zM8 4v6h8V4', 'M8 17h8'],
  edit: ['M4 16 15 5l4 4L8 20H4z', 'M13 7l4 4'],
  bend: ['M4 17c3-12 13-12 16 0', 'M9 9l-1 4m4-6v4m3-2 1 4'],
  depth: ['m12 3 8 5v9l-8 4-8-4V8zm-8 5 8 5 8-5m-8 5v8', 'M12 3v5'],
  cut: ['M4 5h16v14H4zM7 9l10 7m0-7L7 16', 'M9 12h6'],
  erase: ['m3 14 9-10 8 7-8 9H9z', 'm7 10 8 7m-3 3h9'],
  resize: ['M4 4h16v16H4zM7 17 17 7', 'M11 7h6v6M7 11v6h6'],
  rotate: ['M5 8a8 8 0 1 1-1 7', 'M4 4v5h5'],
  flip: ['M3 17l6-10v10zm18 0-6-10v10z', 'M12 4v16'],
  gallery: ['M3 7h7v13H3zM14 4h7v7h-7zm0 10h7v6h-7z', 'M16 6h3'],
  shape: ['M3 18l6-12 6 12zM14 8a3 3 0 1 1 6 0 3 3 0 0 1-6 0', 'M17 15h4v4h-4z'],
  curve: ['M4 17c8 0 8-10 16-10', 'M3 15h3v3H3zm15-9h3v3h-3z'],
  brush: ['M9 14 18 4l2 2-9 10M9 14c-4-1-4 5-6 6 4 0 9-1 8-4', 'M15 7l2 2'],
  stamps: ['M4 5h16v14H4zm3 11 4-5 3 3 2-2 2 4z', 'M6 3v2m4-2v2m4-2v2m4-2v2M6 19v2m4-2v2m4-2v2m4-2v2'],
  palette: ['M12 4c7 0 9 6 6 9-1 2-5 1-5 3 0 5-9 2-9-4 0-4 4-8 8-8z', 'M8 9h.1M12 7h.1M16 9h.1M7 13h.1'],
  gradient: ['M3 5h18v14H3zM8 6v12m4-12v12m4-12v12', 'M19 7v10'],
  texture: ['M4 4h16v16H4zM5 9h14M5 14h14', 'M8 5v14m7-14v14'],
  outline: ['M4 4h16v16H4zm4 4h8v8H8z', 'M8 4h8'],
  feather: ['M5 17c4-8 10-13 15-13 0 6-2 11-8 12z', 'M4 20l10-10'],
  brightness: ['M12 7a5 5 0 1 0 0 10 5 5 0 0 0 0-10zM12 2v2m0 16v2M2 12h2m16 0h2', 'M5 5l2 2m10 10 2 2m0-14-2 2M7 17l-2 2'],
  tint: ['M12 3c2 4 6 7 6 11a6 6 0 0 1-12 0c0-4 4-7 6-11z', 'M9 15c0 2 1 3 3 3'],
  blur: ['M5 6h14M4 10h16M4 14h16M5 18h14', 'M8 10h8m-6 4h4'],
  eye: ['M3 12c5-8 13-8 18 0-5 8-13 8-18 0z', 'M12 9v6m-3-3h6'],
  dust: ['M5 5h.1M12 7h.1M18 5h.1M5 16h.1M11 19h.1M18 17h.1', 'M12 9v6m-3-3h6'],
  scratch: ['M5 5h14v14H5z', 'm7 16 4-7 2 5 4-6'],
  clone: ['M4 4h11v11H4zM9 9h11v11H9z', 'M14 12v5m-2-2.5h4'],
  smudge: ['M4 9c4-8 9 9 16 2M4 14c4-8 9 9 16 2', 'M8 18h5'],
  opacity: ['M4 4h11v11H4zM9 9h11v11H9z', 'M12 12h5m-5 3h5'],
  shadow: ['M4 4h12v12H4z', 'M8 20h12V8'],
  link: ['m8 16-2 2-3-3 5-5 3 3m2-2-1-1 5-5 3 3-4 4', 'm8 16 8-8'],
  motion: ['M5 4h14v16H5zM9 8l7 4-7 4z', 'M3 8v8m18-8v8'],
  print: ['M7 4h10v5M4 9h16v8h-3m-10 0H4zm3 5h10v7H7z', 'M16 11h2'],
  batch: ['M5 6h12v13H5zm3-3h12v13', 'm8 13 3 3 4-5'],
  pointer: ['M5 3l14 9-7 1-2 7z', 'M4 21h4'],
  line: ['M5 19 19 5', 'M4 17v3h3M17 4h3v3'],
  region: ['M4 9V4h5m6 0h5v5m0 6v5h-5m-6 0H4v-5', 'M9 12h6m-3-3v6'],
  selectMultiple: ['M3 4h11v11H3zM17 9h4v11H10v-2', 'm5 9 2 2 4-4'],
  pan: ['M12 4v16M4 12h16M9 7l3-3 3 3M9 17l3 3 3-3M7 9l-3 3 3 3m10-6 3 3-3 3', 'M12 12h.1'],
  freeform: ['M4 16c2 1 4-1 3-5s5-6 7-3-2 4-1 7 4 2 7-3', 'M4 16h.1M20 12h.1'],
  nodes: ['M6 17c3-7 7-3 12-10m-11 9 3-7m6-1-3 6', 'M4 17h3v3H4zm13-13h3v3h-3z'],
  more: ['M4 7h16M4 12h16M4 17h16', 'M8 5v4m7 1v4m-4 1v4'],
  menu: ['M4 6h16M4 12h16M4 18h16'],
  chevronRight: ['m9 5 7 7-7 7', 'M9 5h.1'],
  chevronLeft: ['m15 5-7 7 7 7', 'M15 5h.1'],
  chevronUp: ['m5 15 7-7 7 7', 'M5 15h.1'],
  back: ['M20 12H4', 'm10 6-6 6 6 6'],
  chevronDown: ['m5 9 7 7 7-7', 'M5 9h.1'],
  undo: ['M4 10h10a5 5 0 0 1 0 10h-3', 'M9 5l-5 5 5 5'],
  redo: ['M20 10H10a5 5 0 0 0 0 10h3', 'm15 5 5 5-5 5'],
  add: ['M12 5v14', 'M5 12h14'],
  addPhoto: ['M3 4h15v15H3zM3 15l5-5 5 5 2-2', 'M20 14v8m-4-4h8'],
  addText: ['M4 7V4h14v3M11 4v15m-3 0h6', 'M19 13v8m-4-4h8'],
  check: ['m5 12 4 4L19 6', 'M5 12h.1'],
  eyeOff: ['M3 12c3-5 8-7 12-5m3 2c1 1 2 2 3 3-3 5-8 7-12 5', 'M4 4l16 16'],
  lock: ['M6 11h12v9H6zM8 11V8a4 4 0 0 1 8 0v3', 'M12 14v3'],
  unlock: ['M6 11h12v9H6zM8 11V8a4 4 0 0 1 7-3', 'M12 14v3'],
  camera: ['M3 8h4l2-3h6l2 3h4v12H3zM12 10a4 4 0 1 0 0 8 4 4 0 0 0 0-8z', 'M18 10h.1'],
  pagePreview: ['M5 3h10l3 3v6M5 3v17h5', 'M16 12a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7zm3 6 3 3'],
  scissors: ['M9 10 20 4M9 14l11 6M9 10a3 3 0 1 1-6 0 3 3 0 0 1 6 0zm0 4a3 3 0 1 1-6 0 3 3 0 0 1 6 0z', 'M13 12h.1'],
  paste: ['M9 5V3h6v5H9zM9 5H5v16h14V5h-4', 'M8 13h8m-8 4h5'],
  copy: ['M8 8h12v13H8zM4 16V3h12v2', 'M11 12h6m-6 4h6'],
  delete: ['M4 7h16M9 7V4h6v3M6 7l1 14h10l1-14', 'M10 11v6m4-6v6'],
  arrange: ['M4 9v11h11v-4M9 4h11v11H9z', 'M13 11l3-3m-3 0h3v3'],
  arrowLine: ['M4 20 19 5', 'M11 5h8v8'],
  bold: ['M7 20V4h6c6 0 6 8 0 8H7m6 0c7 0 7 8 0 8H7', 'M7 4h3'],
  italic: ['M14 4 9 20', 'M11 4h8M5 20h8'],
  alignLeft: ['M4 5h16M4 15h16', 'M4 10h10M4 20h10'],
  alignCenter: ['M4 5h16M4 15h16', 'M7 10h10M7 20h10'],
  alignRight: ['M4 5h16M4 15h16', 'M10 10h10m-10 10h10'],
  fullscreen: ['M4 9V4h5m6 0h5v5', 'M20 15v5h-5m-6 0H4v-5'],
  exitFullscreen: ['M4 9h5V4m6 0v5h5', 'M20 15h-5v5m-6 0v-5H4'],
  zoomIn: ['M16.5 10.5a6 6 0 1 1-12 0 6 6 0 0 1 12 0zM15 15l5 5', 'M8 10.5h5m-2.5-2.5v5'],
  zoomOut: ['M16.5 10.5a6 6 0 1 1-12 0 6 6 0 0 1 12 0zM15 15l5 5', 'M8 10.5h5'],
  fit: ['M4 9V4h5m6 0h5v5M20 15v5h-5m-6 0H4v-5', 'M8 8h8v8H8z'],
  window: ['M3 4h18v16H3zM3 8h18', 'M12 9v10'],
  help: ['M4 4h16v16H4zM9 9c0-3 6-3 6 0 0 2-3 2-3 4', 'M12 16h.1'],
  info: ['M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z', 'M12 8h.1m0 3v5'],
  settings: ['M4 6h16M4 12h16M4 18h16', 'M8 4v4m7 2v4m-5 2v4'],
  search: ['M10 4a6 6 0 1 0 0 12 6 6 0 0 0 0-12zm5 11 5 5', 'M8 10h4'],
  // File, clipboard, and document output.
  newCanvas: ['M4 4h13v16H4Z', 'M19 3v6m-3-3h6'],
  examples: ['M3 5h18v14H3zM3 9h18M9 9v10', 'M12 15l2-3 2 2 2-1'],
  visualOpen: ['M3 6h8l2 2h8v12H3Z', 'm5 17 3-4 2 2 2-1 2 3'],
  openWeb: ['M3 11a8 8 0 1 1 15 4M3 11h16m-8-8c-3 3-3 12 0 16', 'M18 16v6m-3-3 3 3 3-3'],
  saveAs: ['M4 4h12l3 3v4M4 4v16h6M8 4v5h7V4', 'm12 18 7-7 2 2-7 7-3 1z'],
  saveSelection: ['M4 9V4h5m6 0h5v5M4 15v5h5', 'M12 11h7l2 2v8h-9zm2 0v4h4v-4m-4 8h5'],
  saveForUse: ['M4 4h13v8H4zM4 12v8h8m-3-8v8', 'M14 16h7m-3-3 3 3-3 3'],
  exportWeb: ['M3 5h18v14H3zM3 9h18', 'M8 14h8m-3-3 3 3-3 3'],
  webPreview: ['M3 4h18v16H3zM3 8h18', 'M6 14q6-6 12 0-6 6-12 0zm6 0h.01'],
  exportOpen: ['M3 5h14v10H3zm3 13h5m8-10h2v7', 'M15 15v6m-3-3 3 3 3-3'],
  downloadProject: ['M5 15v5h14v-5', 'M12 4v11m-4-4 4 4 4-4'],
  exportFiles: ['M4 6h5l3 3v11H4zm3-3h5l3 3v5', 'M18 11v10m-3-3 3 3 3-3'],
  exportFolder: ['M3 7h7l2 2h9v5M3 7v13h10', 'M18 15v6m-3-3 3 3 3-3'],
  pictureProperties: ['M4 4h16v16H4zm0 12 5-6 4 5', 'M14 10h3m-3 4h3m-3 3h3'],
  pasteProject: ['M8 5H4v16h16V5h-4M8 3h8v4H8z', 'M10 11l-2 3 2 3m4-6 2 3-2 3'],
  pasteBitmap: ['M8 5H4v16h16V5h-4M8 3h8v4H8z', 'M7 17l4-5 3 3 3-2v4z'],
  pastePicture: ['M8 5H4v16h9M8 3h8v4H8zm8 2h4v6', 'M17 13v8m-4-4h8'],
  pasteArtwork: ['M8 5H4v16h16V5h-4M8 3h8v4H8z', 'm12 10 1.3 2.9 3.2.5-2.3 2.1.5 3.1-2.7-1.5-2.7 1.5.5-3.1-2.3-2.1 3.2-.5Z'],
  rasterize: ['M4 4h13v13H4zm3 10 3-4 3 3 2-2', 'M8 20h12v-7m-6 1h.01m3 3h.01'],
  selectAll: ['M3 8V3h5m8 0h5v5m0 8v5h-5m-8 0H3v-5', 'M7 7h10v10H7zm2 5 2 2 4-4'],
  selectBackground: ['M3 5h18v14H3z', 'M7 10V8h2m6 0h2v2m0 4v2h-2m-6 0H7v-2'],
  deselect: ['M3 8V3h5m8 0h5v5m0 8v5h-5m-8 0H3v-5', 'm9 9 6 6m0-6-6 6'],
  history: ['M4 10a8 8 0 1 1 0 5M4 5v5h5', 'M12 7v5l3 2'],
  formatPainter: ['M4 4h13v6H4z', 'M17 7h3v6h-8v8h-3v-6'],
  copyFormat: ['M8 7h12v13H8zM4 16V3h12', 'M11 10h6m-3 0v7m-2 0h4'],
  applyFormat: ['M4 4h12v6H4zm12 3h3v5h-7v6', 'm10 19 3 3 7-7'],
  // Artwork, text, and templates.
  visualInsert: ['M3 4h16v14H3zm2 11 4-5 3 3 3-2', 'M19 14v8m-4-4h8'],
  clipArt: ['M7 4h10v3h4v11H3V7h4z', 'm12 9 1.3 2.5 2.7.5-2 2 .5 2.8-2.5-1.4-2.5 1.4.5-2.8-2-2 2.7-.5z'],
  artworkLibrary: ['M6 3h15v15H6zm-3 5v13h13', 'm8 14 4-5 3 4 2-2 2 3'],
  drawShapes: ['M3 19h11L8.5 8z', 'm11 10 7-7 3 3-7 7-4 1z'],
  formatText: ['M3 7V4h12v3m-6-3v16m-4 0h8', 'M16 10h5m-5 5h5m-5 5h5'],
  text3D: ['M4 4h13v4h-5v11H9V8H4z', 'm17 4 3 3v4h-5v10h-3l-3-2'],
  designerText: ['M4 7V4h12v3M10 4v16m-4 0h8', 'M19 10v7m-3.5-3.5h7'],
  webGraphics: ['M3 4h18v16H3zM3 8h18m-11 0v12', 'm13 15 3-4 3 4'],
  themeGraphics: ['M3 4h18v16H3zM3 8h18', 'M10 15c-2-1-1-4 2-4s4 3 2 4c0 3-4 3-4 0z'],
  businessGraphics: ['M3 8h18v12H3zm5 0V4h8v4', 'M3 13h18m-11 0v2h4v-2'],
  cards: ['M3 5h18v14H3zM12 5v14', 'M6 10h3m7 2h2m-2 3h2'],
  background: ['M3 4h18v16H3z', 'm3 15 5-4 5 2 5-3 3 2M3 17h18'],
  // Surface, edge, and picture adjustments.
  pictureFill: ['M3 4h18v16H3zM4 15l5-6 4 4 3-3 4 5', 'M4 18h16M16 7h.01'],
  themeTexture: ['M3 3h13v13H3zM16 8h5v13H8v-5', 'm5 9 4-4m-4 9 9-9m-5 9 5-5'],
  artisticFill: ['M4 4h16v16H4z', 'M6 15c4 0 1-6 4-6s1 7 4 7 1-6 4-6'],
  designerGradient: ['M3 5h18v14H3zm4 3v8m4-8v8', 'M17 8v7m-3.5-3.5h7'],
  artisticEdge: ['M3 6q3-5 6 0 3-5 6 0 3-5 6 0v12q-3 5-6 0-3 5-6 0-3 5-6 0Z', 'M8 9h8v6H8z'],
  pictureEdge: ['M3 3h18v18H3zm4 4h10v10H7z', 'm3 19 3-4m12-7 3-4'],
  themeBrush: ['M4 4h16v16H4zm3 3v10h10', 'm10 15 6-6 2 2-6 6Z'],
  designerEdge: ['M4 4h16v16H4zm4 4h8v8H8z', 'M20 2v4m-2-2h4'],
  eraseShape: ['M4 4h16v16H4z', 'M8 14l5-6 4 3-5 6H9zm3-3 4 3'],
  canvasSize: ['M4 4h16v16H4z', 'M8 8h8v8H8zm-4 3H2m2 4H2m9 5v2m4-2v2'],
  replaceImage: ['M3 4h14v10M3 4v16h10', 'M6 14l3-4 4 4m2 3h6m-2-2 2 2-2 2m-4 2h6'],
  redEye: ['M3 12q9-13 18 0-9 13-18 0zM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z', 'M12 12h.01'],
  cloneBrush: ['M8 5h8l1 5H7zm-2 8h12v4H6z', 'M3 21h8m4 0h6'],
  eraseBrush: ['m3 13 8-9 8 7-8 9H9z', 'm7 9 8 7M15 20h6'],
  fadeOut: ['M3 6h18v12H3z', 'M7 9v6m4-6v6m4-6v2m0 3v1m3-6h.01m0 6h.01'],
  colorEffects: ['M9 4a5 5 0 1 0 0 10 5 5 0 0 0 0-10zM15 4a5 5 0 1 0 0 10 5 5 0 0 0 0-10z', 'M12 10a5 5 0 1 0 0 10 5 5 0 0 0 0-10z'],
  plug: ['M7 10h10v4a5 5 0 0 1-10 0Z', 'M9 10V4m6 6V4m-3 15v3'],
  distort: ['M3 5c7 4 11-3 18 0-5 5 2 10 0 14-7-4-11 3-18 0 5-5-2-10 0-14Z', 'M9 7c4 4-4 8 0 11m6-12c4 4-4 8 0 11'],
  glow: ['M8 8h8v8H8z', 'm5 5 1 1m12 12 1 1m0-14-1 1M5 19l1-1M12 3v2m0 14v2M3 12h2m14 0h2'],
  emboss: ['M4 4h16v16H4zM8 8h8v8H8z', 'm6 13 7-7m-1 12 6-6'],
  highlight: ['m4 15 9-9 5 5-9 9H4z', 'm15 4 5 5M12 19h9'],
  effectStack: ['m3 10 8-5 8 5-8 5zM3 14l8 5 8-5m-16 4 8 5 8-5', 'M20 2v6m-3-3h6'],
  rollover: ['M4 5h16v14h-5M4 5v14h4', 'm8 9 8 4-3 1-1 4zM17 8h.01'],
  // Object layout and document views.
  group: ['M3 8V3h5m8 0h5v5m0 8v5h-5m-8 0H3v-5', 'M6 6h7v7H6zm5 5h7v7h-7z'],
  ungroup: ['M3 5h8v8H3zm10 6h8v8h-8z', 'M15 5h5m-2-2 2 2-2 2M4 19h5m-3-2-2 2 2 2'],
  rapidGroup: ['M4 8V4h4m8 0h4v4m0 8v4h-4m-8 0H4v-4', 'M6 9h4v6H6zm8 0h4v6h-4zm-4 3h4'],
  rapidEdit: ['M3 8h5v8H3zm13 0h5v8h-5z', 'M8 12h2l2-4 2 8 2-4'],
  rapidExit: ['M4 4h11v16H4z', 'M10 12h11m-3-3 3 3-3 3'],
  rapidText: ['M5 3h10l4 4v14H5zM15 3v5h4', 'M8 11h2v2H8zm6 4h2v2h-2zm-4-3h2v4h2'],
  bringFront: ['M3 4h18M6 14h12m-12 4h12m-12 3h12', 'M12 12V7m-3 3 3-3 3 3'],
  sendBack: ['M3 20h18M6 3h12M6 7h12', 'M12 10v7m-3-3 3 3 3-3'],
  raise: ['M5 15h14M5 19h14', 'M12 12V4m-3 3 3-3 3 3'],
  lower: ['M5 5h14M5 9h14', 'M12 12v8m-3-3 3 3 3-3'],
  rotateRight: ['M5 15a7 7 0 0 1 12-7m1-4v5h-5', 'M9 14h8v6H9z'],
  rotateLeft: ['M19 15a7 7 0 0 0-12-7M6 4v5h5', 'M7 14h8v6H7z'],
  flipAxes: ['M4 12h16M12 4v16', 'M4 8l-2 4 2 4m16-8 2 4-2 4M8 4l4-2 4 2m-8 16 4 2 4-2'],
  flipVertical: ['M7 3l10 6H7zm0 18 10-6H7z', 'M4 12h16'],
  objectLeft: ['M4 3v18', 'M4 6h13v4H4zm0 8h8v4H4z'],
  objectCenter: ['M12 3v18', 'M5 6h14v4H5zm3 8h8v4H8z'],
  objectRight: ['M20 3v18', 'M7 6h13v4H7zm5 8h8v4h-8z'],
  objectTop: ['M3 4h18', 'M6 4h4v13H6zm8 0h4v8h-4z'],
  objectMiddle: ['M3 12h18', 'M6 5h4v14H6zm8 3h4v8h-4z'],
  objectBottom: ['M3 20h18', 'M6 7h4v13H6zm8 5h4v8h-4z'],
  fitBackground: ['M4 6h16v12H4z', 'M12 4v4m0 8v4M2 12h4m12 0h4'],
  fitContent: ['M3 8V3h5m8 0h5v5m0 8v5h-5m-8 0H3v-5', 'M6 6h6v6H6zm7 7h5v5h-5z'],
  fitSelection: ['M4 9V4h5m6 0h5v5m0 6v5h-5m-6 0H4v-5', 'M8 8h8v8H8zm2 4 1 1 3-3'],
  fitPicture: ['M3 5h18v14H3zM7 8h10v8H7z', 'M5 7l3 3m11 7-3-3'],
  fitToSelection: ['M4 4h16v16H4zm4 4h8v8H8z', 'M4 8h4m8 8h4M8 4v4m8 8v4'],
  backgroundHandles: ['M5 5h14v14H5z', 'M3 3h4v4H3zm14 0h4v4h-4zm0 14h4v4h-4zM3 17h4v4H3z'],
  panZoom: ['M4 9h10M9 4v10M6 6l3-2 3 2M6 12l3 2 3-2', 'M19 13a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7zm2.4 6 2 2'],
  scratchArea: ['M3 3h18v18H3zM8 8h8v8H8z', 'M5 5h.01M19 5h.01M5 19h.01M19 19h.01'],
  ruler: ['M4 5h16v14H4z', 'M7 5v5m3-5v3m3-3v5m3-5v3m3-3v5'],
  layers: ['m3 8 9-5 9 5-9 5zM3 12l9 5 9-5', 'm3 17 9 5 9-5'],
  properties: ['M3 4h18v16H3zm6 0v16', 'M12 8h6m-6 4h6m-6 4h6'],
  snapGrid: ['M3 3h18v18H3zm6 0v18m6-18v18M3 9h18M3 15h18', 'm10 12 2 2 4-4'],
  play: ['M4 5h16v14H4z', 'm10 8 6 4-6 4z'],
  pause: ['M4 5h16v14H4z', 'M10 8v8m4-8v8'],
  guides: ['M3 3h18v18H3z', 'M8 3v18M3 15h18m-6-7h4'],
  ribbonSettings: ['M3 4h18v16H3zM3 9h18', 'M7 6h2m3 0h2m3 0h1m-8 7 2 2 2-2'],
  actualSize: ['M3 5h18v14H3z', 'm6 10 2-1v6m9-5 2-1v6m-6-4h.01m0 2h.01'],
  tileWindows: ['M3 4h18v16H3zM3 8h18M12 8v12', 'M6 12h3m6 0h3'],
  cascadeWindows: ['M3 3h13v4M3 3v13h4m0-9h11v4M7 7v11h4', 'M11 11h10v10H11zm0 3h10'],
  helpContents: ['M3 5c4-1 7 0 9 2 2-2 5-3 9-2v14c-4-1-7 0-9 2-2-2-5-3-9-2zm9 2v14', 'M6 9l3 1m6 0 3-1M6 13l3 1m6 0 3-1'],
  tutorial: ['M4 4h16v13H4zm5 13-3 4m9-4 3 4', 'm10 7 5 3-5 3z'],
  shortcuts: ['M3 6h18v12H3z', 'M6 9h.01m4 0h.01m4 0h.01m4 0h.01M6 12h.01m4 0h.01m4 0h.01m4 0h.01M8 15h8'],
  formats: ['M4 4h10l3 3v13H4zm10 0v4h3M8 12h5m-5 4h5', 'M17 8h4v9h-4'],
  ...shapeArtwork
};

export function RibbonIcon({ name }) {
  const paths = artwork[name] ?? artwork.settings;
  return <svg className="ribbon-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
    {paths.map(path => <path key={path} d={path} />)}
  </svg>;
}
export function FlatButton({ icon, children, className = '', type = 'button', ...props }) {
  return <button {...props} type={type} className={('flat-button ' + className).trim()}>
    {icon && <RibbonIcon name={icon} />}{children}
  </button>;
}
export function CommandButton({ command, onRun }) {
  const { label, icon, preview, run, unavailable } = command;
  return <button className="command-row" type="button" disabled={Boolean(unavailable)}
    title={unavailable || label} onClick={() => { onRun?.(); run(); }}>
    {preview ? <img alt="" src={preview} /> : <RibbonIcon name={icon} />}<span>{label}</span>
  </button>;
}

export function ToolbarButton({ command, pressed, disabled }) {
  const { label, icon, run, unavailable } = command;
  return <FlatButton className="tool-button" icon={icon} aria-label={label} aria-pressed={pressed}
    title={unavailable || label} disabled={disabled || Boolean(unavailable)} onClick={run} />;
}

export function Ribbon({ tabs, file, displayMode, collapsed, setCollapsed, disabled }) {
  const [active, setActive] = useState('home');
  const [temporary, setTemporary] = useState(false);
  const [fileOpen, setFileOpen] = useState(false);
  const [overflowOpen, setOverflowOpen] = useState(false);
  const [visibleCount, setVisibleCount] = useState(Infinity);
  const root = useRef(null);
  const tabsRow = useRef(null);
  const tabsList = useRef(null);
  const displayButton = useRef(null);
  const overflowButton = useRef(null);
  const id = useId();
  const allTabs = [{ id: 'file', label: 'File' }, ...tabs];
  const extraTabs = allTabs.slice(visibleCount);
  const current = tabs.find(tab => tab.id === active) ?? tabs[0];
  const visible = !fileOpen && (!collapsed || temporary);
  const tabId = key => id + '-' + key;

  useLayoutEffect(() => {
    const row = tabsRow.current;
    const list = tabsList.current;
    const buttons = Array.from(list.children);
    const measure = () => {
      const rowStyle = getComputedStyle(row);
      const gap = parseFloat(rowStyle.columnGap) || 0;
      const tabGap = parseFloat(getComputedStyle(list).columnGap) || 0;
      const padding = parseFloat(rowStyle.paddingLeft) + parseFloat(rowStyle.paddingRight);
      const available = row.clientWidth - padding - gap - displayButton.current.offsetWidth;
      const widths = buttons.map(button => button.getBoundingClientRect().width);
      const fullWidth = widths.reduce((total, width) => total + width, tabGap * (widths.length - 1));
      if (fullWidth <= available) { setVisibleCount(widths.length); setOverflowOpen(false); return; }
      const room = available - gap - overflowButton.current.offsetWidth;
      let used = 0, count = 0;
      while (count < widths.length && used + widths[count] <= room) {
        used += widths[count] + tabGap;
        count++;
      }
      setVisibleCount(count);
    };
    const size = new ResizeObserver(measure);
    size.observe(row);
    buttons.forEach(button => size.observe(button));
    measure();
    return () => size.disconnect();
  }, []);

  useEffect(() => {
    if (!temporary && !fileOpen && !overflowOpen) return;
    function dismiss(event) {
      if (root.current?.contains(event.target)) return;
      setTemporary(false);
      setFileOpen(false);
      setOverflowOpen(false);
    }
    document.addEventListener('pointerdown', dismiss);
    document.addEventListener('focusin', dismiss);
    return () => {
      document.removeEventListener('pointerdown', dismiss);
      document.removeEventListener('focusin', dismiss);
    };
  }, [temporary, fileOpen, overflowOpen]);

  useEffect(() => {
    if (!collapsed) setTemporary(false);
  }, [collapsed]);

  useEffect(() => {
    setTemporary(false);
    setFileOpen(false);
    setOverflowOpen(false);
  }, [displayMode]);

  function choose(key) {
    setOverflowOpen(false);
    if (key === 'file') {
      setFileOpen(value => !value);
      setTemporary(false);
    } else {
      setFileOpen(false);
      setActive(key);
      setTemporary(collapsed);
    }
  }

  function close(returnFocus = false) {
    setTemporary(false);
    setFileOpen(false);
    setOverflowOpen(false);
    if (returnFocus) {
      if (overflowOpen || extraTabs.some(tab => tab.id === active)) overflowButton.current?.focus();
      else root.current.querySelector('[role=tab][tabindex="0"]')?.focus();
    }
  }

  function keyboard(event) {
    if (event.key === 'Escape' && overflowOpen) {
      event.preventDefault();
      event.stopPropagation();
      setOverflowOpen(false);
      overflowButton.current.focus();
      return;
    }
    if (event.key === 'Escape' && (fileOpen || temporary)) {
      event.preventDefault();
      event.stopPropagation();
      close(true);
      return;
    }
    const tab = event.target.closest('[role=tab]');
    if (!tab || !['ArrowLeft','ArrowRight','Home','End','ArrowDown'].includes(event.key)) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.key === 'ArrowDown') {
      if (tab.dataset.ribbonTab !== 'file' || !fileOpen) choose(tab.dataset.ribbonTab);
      requestAnimationFrame(() => root.current?.querySelector('[role=tabpanel]:not([hidden]) button:not(:disabled)')?.focus());
      return;
    }
    const buttons = [...tabsList.current.querySelectorAll('[role=tab]:not([data-overflowed])')];
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 :
      (buttons.indexOf(tab) + (event.key === 'ArrowLeft' ? -1 : 1) + buttons.length) % buttons.length;
    buttons[next].focus();
    choose(buttons[next].dataset.ribbonTab);
  }

  const selected = fileOpen ? 'file' : current.id;
  const selectedOverflowed = extraTabs.some(tab => tab.id === selected);
  const focusableTab = selectedOverflowed ? allTabs[0].id : selected;
  return <section ref={root} className="ribbon" aria-label="Editing ribbon" onKeyDown={keyboard}>
    <div className="ribbon-tabs-row" ref={tabsRow}>
      <div ref={tabsList} role="tablist" aria-label="Ribbon tabs" className="ribbon-tabs">
        {allTabs.map((tab, index) =>
          <button key={tab.id} id={tabId(tab.id)} type="button" role="tab" data-ribbon-tab={tab.id}
            aria-controls={tabId(tab.id + '-panel')} aria-selected={selected === tab.id}
            data-overflowed={index >= visibleCount ? '' : undefined} aria-hidden={index >= visibleCount || undefined}
            tabIndex={index < visibleCount && focusableTab === tab.id ? 0 : -1}
            aria-expanded={tab.id === 'file' ? fileOpen : active === tab.id && visible}
            onClick={() => choose(tab.id)} onDoubleClick={tab.id === 'file' ? undefined : () => {
              setActive(tab.id); setTemporary(false); setCollapsed(!collapsed);
            }}>{tab.label}</button>)}
      </div>
      <FlatButton ref={displayButton} icon={collapsed ? 'chevronDown' : 'chevronUp'} className="ribbon-display"
        title={(collapsed ? 'Expand' : 'Collapse') + ' ribbon (Ctrl+F1)'}
        aria-label={(collapsed ? 'Expand' : 'Collapse') + ' ribbon'}
        onClick={() => { close(); setCollapsed(!collapsed); }} />
      <div className="ribbon-overflow" data-empty={extraTabs.length ? undefined : ''}>
        <FlatButton ref={overflowButton} icon="menu" className="ribbon-overflow-button" aria-label="More ribbon tabs"
          aria-expanded={overflowOpen} aria-controls={tabId('overflow')} aria-current={selectedOverflowed ? 'true' : undefined}
          title={selectedOverflowed ? `${allTabs.find(tab => tab.id === selected).label} is selected` : 'More ribbon tabs'}
          onClick={() => {
            setOverflowOpen(!overflowOpen);
            if (!overflowOpen) requestAnimationFrame(() => root.current?.querySelector('.ribbon-overflow-items button')?.focus());
          }} />
        {overflowOpen && extraTabs.length > 0 && <div id={tabId('overflow')} className="menu-popup ribbon-overflow-items"
          role="group" aria-label="More ribbon tabs" onBlur={event => {
            if (!event.currentTarget.parentElement.contains(event.relatedTarget)) setOverflowOpen(false);
          }}>
          {extraTabs.map(tab => <button type="button" key={tab.id} aria-current={tab.id === selected ? 'true' : undefined}
            onClick={() => { choose(tab.id); overflowButton.current.focus(); }}>{tab.label}</button>)}
        </div>}
      </div>
    </div>
    <div id={tabId('file-panel')} role="tabpanel" aria-labelledby={tabId('file')} hidden={!fileOpen} className="ribbon-file">
      {fileOpen && <>
        <div className="ribbon-file-heading">
          <FlatButton icon="back" onClick={() => close(true)}>Back to drawing</FlatButton>
          <h2>File</h2>
        </div>
        <div className="ribbon-file-groups">{file.map(group =>
          <RibbonGroup key={group.label} group={group} disabled={disabled} inFile onRun={() => close()} />)}</div>
      </>}
    </div>
    {tabs.map(tab => <div key={tab.id} id={tabId(tab.id + '-panel')} role="tabpanel" aria-labelledby={tabId(tab.id)}
      hidden={!visible || tab.id !== active} className={'ribbon-panel' + (temporary ? ' ribbon-temporary' : '')}>
      {visible && tab.id === active && tab.groups.map(group =>
        <RibbonGroup key={group.label} group={group} disabled={disabled} onRun={temporary ? () => close() : undefined} />)}
    </div>)}
  </section>;
}

export function useCommandActivation() {
  const pressedTouch = useRef(null);
  const completedTouch = useRef(null);
  return (run, directTouch) => ({
    onPointerDown: directTouch ? event => {
      if (event.pointerType === 'touch' && event.isPrimary)
        pressedTouch.current = { id: event.pointerId, button: event.currentTarget, x: event.clientX, y: event.clientY };
    } : undefined,
    onPointerCancel: directTouch ? () => { pressedTouch.current = null; } : undefined,
    onPointerUp: directTouch ? event => {
      const start = pressedTouch.current;
      pressedTouch.current = null;
      if (!start || start.id !== event.pointerId || start.button !== event.currentTarget ||
          Math.hypot(event.clientX - start.x, event.clientY - start.y) > 10 ||
          !event.currentTarget.contains(event.currentTarget.ownerDocument.elementFromPoint(event.clientX, event.clientY))) return;
      // Some touch browsers suppress the click immediately after a canvas drag.
      completedTouch.current = { button: event.currentTarget, time: event.timeStamp };
      run();
    } : undefined,
    onClick: event => {
      const last = completedTouch.current;
      if (last?.button === event.currentTarget && event.detail > 0 &&
          event.nativeEvent.pointerType !== 'mouse' && event.timeStamp - last.time < 700) {
        completedTouch.current = null;
        return;
      }
      run();
    }
  });
}

function RibbonGroup({ group, disabled, inFile, onRun }) {
  const activation = useCommandActivation();
  return <section className="ribbon-group" aria-label={group.label}>
    <div className="ribbon-commands">
      {group.controls}
      {group.actions?.map((item, index) => {
        const iconOnly = item.caption === '';
        const layout = inFile ? '' : iconOnly ? ' ribbon-command-icon' : ' ribbon-command-tile';
        const run = () => { onRun?.(); item.run(); };
        return <FlatButton key={item.label + ':' + index} className={'ribbon-command' + layout}
          icon={item.icon} aria-label={item.label} aria-pressed={item.pressed}
          disabled={disabled || Boolean(item.unavailable)}
          title={item.unavailable ? item.label + ' — ' + item.unavailable : item.label}
          {...activation(run, item.directTouch)}>
          {!iconOnly && <span>{item.caption ?? item.label}</span>}
        </FlatButton>;
      })}
    </div>
    <h3>{group.label}</h3>
  </section>;
}
