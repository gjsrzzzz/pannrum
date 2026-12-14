import { z } from 'zod';
import { rapidMember } from './rapid-schema.mjs';

export const Kind = { Rectangle: 0, Ellipse: 1, Text: 2, Image: 3, Triangle: 4, Star: 5, Arrow: 6, Stroke: 7,
  Diamond: 8, Callout: 9, Banner: 10, Hexagon: 11, Chevron: 12, Trapezoid: 13, Pentagon: 14 };
export const kindNames = Object.keys(Kind);
export const shapeKinds = [Kind.Rectangle, Kind.Ellipse, Kind.Triangle, Kind.Star, Kind.Arrow, Kind.Diamond, Kind.Callout,
  Kind.Banner, Kind.Hexagon, Kind.Chevron, Kind.Trapezoid, Kind.Pentagon];
export const maxSide = 8192;
export const maxPixels = 24_000_000;
export const maxFile = 160 * 1024 * 1024;
export const maxLayers = 250;
export const maxNamedLayers = 64;
const defaultNamedLayer = { Id: 'layer-1', Name: 'Layer 1', Visible: true, Locked: false };
export const maxPoints = 4096;
const maxImage = 45 * 1024 * 1024;
const number = (minimum, maximum) => z.number().min(minimum).max(maximum);
const color = z.string().regex(/^#[0-9a-f]{6}(?:[0-9a-f]{2})?$/i);
const vector = z.string().max(2_000_000).regex(/^[A-Za-z0-9+/]+={0,2}$/).nullable().default(null);
const coordinates = z.array(z.object({ X: number(0, 1), Y: number(0, 1) })).max(maxPoints);
export const effectNames = ['Glow', 'Emboss', 'Embed', 'Highlight', 'Extrude', 'Wave', 'Bulge', 'Kaleidoscope',
  'Sketch', 'Canvas', 'Posterize'];
const masks = z.object({
  Type: z.enum(['ellipse', 'rectangle', 'trace']).default('ellipse'),
  Mode: z.enum(['keep', 'erase']).default('keep'),
  X: number(0, 1).default(0), Y: number(0, 1).default(0),
  Width: number(.001, 1).default(1), Height: number(.001, 1).default(1),
  Angle: number(-360, 360).default(0), Softness: number(0, 1).default(0),
  Points: coordinates.default([])
});
const appearance = z.object({
  GradientColor: color.nullable().default(null), GradientAngle: number(-360, 360).default(90),
  GradientMiddle: color.nullable().default(null), GradientStyle: z.enum(['linear','radial','bands']).default('linear'),
  OutlineColor: color.default('#162329'), OutlineWidth: number(0, 200).default(0),
  ShadowColor: color.default('#66000000'), ShadowX: number(-1000, 1000).default(0), ShadowY: number(-1000, 1000).default(0),
  ShadowBlur: number(0, 100).default(0), Fade: number(0, 1).default(0), Feather: number(0, 1).default(0),
  Edge: z.enum(['solid','dash','dot','double','triple']).default('solid'),
  EdgePattern: z.enum(['none','paper','linen','waves','dots','picture']).default('none'),
  Pattern: z.enum(['none','paper','linen','waves','dots','image']).default('none'),
  PatternScale: number(.1, 12).default(1), PatternX: number(-1000, 1000).default(0),
  PatternY: number(-1000, 1000).default(0), PatternImage: vector,
  PatternPng: z.string().max(Math.ceil(maxImage / 3) * 4).regex(/^iVBORw0KGgo[A-Za-z0-9+/]*={0,2}$/).nullable().default(null)
});
const typography = z.object({
  Font: z.string().trim().min(1).max(150).default('Segoe UI'), Bold: z.boolean().default(false),
  Italic: z.boolean().default(false), Alignment: number(0, 2).int().default(0),
  Flow: z.enum(['horizontal','vertical']).default('horizontal'), Bend: number(-360, 360).default(0),
  Smoothing: z.boolean().default(true)
});
const photo = z.object({
  Contrast: number(-1, 1).default(0), Saturation: number(0, 2).default(1), Negative: z.boolean().default(false),
  FlipHorizontal: z.boolean().default(false), FlipVertical: z.boolean().default(false), Cutout: number(0, 2).int().default(0),
  Hue: number(-180, 180).default(0), Tint: number(-1, 1).default(0),
  Red: number(-1, 1).default(0), Green: number(-1, 1).default(0), Blue: number(-1, 1).default(0),
  Blur: number(-12, 12).default(0), Colorize: color.nullable().default(null),
  Repairs: z.array(z.object({ Mode: z.enum(['erase','red-eye','dust','scratch','clone','smudge','lighten','restore','color','bulge','shrink']),
    Points: coordinates, Source: coordinates.max(1).default([]), Radius: number(.001, 1), Strength: number(0, 1),
    Tolerance: number(0, 255).default(40), Global: z.boolean().default(false),
    Invert: z.boolean().default(false) })).max(80).default([])
});
const transform = z.object({ Shear: number(-65, 65).default(0), FlipX: z.boolean().default(false),
  FlipY: z.boolean().default(false), Adjust: number(.05, .95).default(.5) });
const brush = z.object({ Style: z.enum(['plain','chalk','marker','stamp','ribbon','theme']).default('plain'),
  Source: z.enum(['Compass','Coast','Sprig']).default('Compass'),
  Curve: z.boolean().default(false), Closed: z.boolean().default(false),
  Start: z.boolean().default(false), End: z.boolean().default(false) });
const web = z.object({ Link: z.string().max(2048).default(''), Rollover: z.enum(['none','lift','dim','brighten']).default('none'),
  Slice: z.boolean().default(false), Animation: z.enum(['none','pulse','float','spin','fade']).default('none') });
const layerSchema = z.object({
  Kind: number(0, kindNames.length - 1).int().default(0), Name: z.string().max(150).default('Layer'),
  X: number(-32768, 32768).default(0), Y: number(-32768, 32768).default(0),
  Width: number(1, maxSide).default(200), Height: number(1, maxSide).default(120),
  Angle: number(-360, 360).default(0), Opacity: number(0, 1).default(1), Visible: z.boolean().default(true),
  Color: color.default('#26726D'), Caption: z.string().max(4000).default('Your text'),
  FontSize: number(1, 600).default(36), Brightness: number(-1, 1).default(0), Grayscale: z.boolean().default(false),
  ImagePng: z.string().max(Math.ceil(maxImage / 3) * 4).nullable().default(null),
  ImageSvg: vector, Path: coordinates.nullable().default(null),
  Appearance: appearance.prefault({}), Typography: typography.prefault({}), Photo: photo.prefault({}),
  Transform: transform.prefault({}), Brush: brush.prefault({}), Web: web.prefault({}),
  Group: z.string().max(100).nullable().default(null),
  Rapid: rapidMember.optional(),
  PausedRapid: rapidMember.optional(),
  LayerId: z.string().min(1).max(100).nullable().default(null),
  Masks: z.array(masks).max(20).default([]),
  Effects: z.array(z.object({ Name: z.enum(effectNames), Amount: number(0, 1),
    Color: color.default('#D18B55'), Angle: number(-360, 360).default(45),
    Bevel: number(0, 1).default(.35), Light: number(0, 1).default(.6) })).max(12).default([]),
  BrushWidth: number(1, 200).default(8)
}).refine(layer => layer.Kind !== Kind.Image || !!layer.ImageSvg || /^iVBORw0KGgo[A-Za-z0-9+/]*={0,2}$/.test(layer.ImagePng ?? ''),
  { path: ['ImagePng'], message: 'Expected embedded image bytes.' })
  .refine(layer => (layer.Path?.length ?? 0) >= (layer.Photo.Cutout === 2 ? 3 : layer.Kind === Kind.Stroke ? 1 : 0),
    { path: ['Path'], message: 'The drawing or cutout has too few points.' });
const projectSchema = z.object({
  Version: z.literal(2).default(2), Resolution: number(1, 1200).default(96),
  Units: z.enum(['px','in','cm','mm']).default('px'),
  Backdrop: z.object({ Style: z.enum(['solid','paper','linen','waves','dots','image']).default('solid'),
    Image: vector, Tile: z.boolean().default(false), Scale: number(.1, 12).default(1) }).prefault({}),
  Metadata: z.object({ Title: z.string().max(150).default(''), Author: z.string().max(150).default(''),
    Keywords: z.string().max(1000).default(''), Comments: z.string().max(4000).default(''),
    Custom: z.record(z.string().max(100), z.string().max(500)).default({}) }).prefault({}),
  Guides: z.object({ X: z.array(number(-maxSide, maxSide)).max(50).default([]),
    Y: z.array(number(-maxSide, maxSide)).max(50).default([]) }).prefault({}),
  Width: number(1, maxSide).int(), Height: number(1, maxSide).int(),
  Background: color, Layers: z.array(layerSchema).max(maxLayers),
  NamedLayers: z.array(z.object({ Id: z.string().min(1).max(100), Name: z.string().trim().min(1).max(100),
    Visible: z.boolean().default(true), Locked: z.boolean().default(false) })).min(1).max(maxNamedLayers)
    .refine(items => new Set(items.map(item => item.Id)).size === items.length, 'Layer IDs must be unique.')
    .default([defaultNamedLayer])
}).refine(project => project.Width * project.Height <= maxPixels, { message: 'Canvas exceeds 24 megapixels.' });

export const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
export const blank = (Width = 1200, Height = 800, Background = '#FFFFFF') => ({
  Version: 2, Width, Height, Background, Resolution: 96, Units: 'px', Layers: [], NamedLayers: [{ ...defaultNamedLayer }],
  Backdrop: { Style: 'solid', Image: null, Tile: false, Scale: 1 }, Guides: { X: [], Y: [] },
  Metadata: { Title: '', Author: '', Keywords: '', Comments: '', Custom: {} }
});
export function makeLayer(Kind, values = {}) {
  const defaults = {
    Name: kindNames[Kind], X: 48, Y: 48, Width: 200, Height: 120, Angle: 0, Opacity: 1, Visible: true,
    Color: '#26726D', Caption: 'Your text', FontSize: 36, Brightness: 0, Grayscale: false, ImagePng: null,
    Path: null, BrushWidth: 8
  };
  return layerSchema.parse({ ...defaults, ...values, Kind });
}
export function parseLayer(layer) {
  const parsed = layerSchema.safeParse(layer);
  if (!parsed.success) throw Error('Check ' + (parsed.error.issues[0].path.join(' / ') || 'layer settings') + '.');
  return parsed.data;
}
export function parseProject(value) {
  const parsed = projectSchema.safeParse(value);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw Error(issue.path.length ? 'Invalid project field ' + issue.path.join(' / ') + '.' : issue.message);
  }
  const project = parsed.data;
  const ids = new Set(project.NamedLayers.map(item => item.Id));
  return { ...project, Layers: project.Layers.map(item => ids.has(item.LayerId) ? item :
    { ...item, LayerId: project.NamedLayers[0].Id }) };
}
export function namedLayer(project, id) {
  const named = project.NamedLayers ?? [defaultNamedLayer];
  return named.find(layer => layer.Id === id) ?? named[0];
}
export function canEditObject(project, item) {
  if (!item) return false;
  const layer = namedLayer(project, item.LayerId);
  return layer.Visible && !layer.Locked;
}
export function objectOrder(project) {
  const ranks = new Map(project.NamedLayers?.map((layer, i) => [layer.Id, i]));
  return project.Layers.map((_, i) => i).sort((a, b) =>
    (ranks.get(project.Layers[a].LayerId) ?? 0) - (ranks.get(project.Layers[b].LayerId) ?? 0));
}
export function resize(project, width, height, background, left, top) {
  return parseProject({ ...project, Width: width, Height: height, Background: background,
    Layers: project.Layers.map(layer => ({ ...layer, X: layer.X - left, Y: layer.Y - top })) });
}
export function inversePoint(layer, point) {
  const angle = -layer.Angle * Math.PI / 180;
  const cx = layer.X + layer.Width / 2, cy = layer.Y + layer.Height / 2;
  const dx = point.X - cx, dy = point.Y - cy;
  const y = dx * Math.sin(angle) + dy * Math.cos(angle);
  const x = dx * Math.cos(angle) - dy * Math.sin(angle) - y * Math.tan((layer.Transform?.Shear || 0) * Math.PI / 180);
  return { X: cx + x * (layer.Transform?.FlipX ? -1 : 1), Y: cy + y * (layer.Transform?.FlipY ? -1 : 1) };
}
export function normalizePoint(layer, point) {
  return { X: clamp((point.X - layer.X) / layer.Width, 0, 1), Y: clamp((point.Y - layer.Y) / layer.Height, 0, 1) };
}
export function stroke(points, line, Color, BrushWidth) {
  const xs = points.map(p => p.X), ys = points.map(p => p.Y);
  const X = Math.min(...xs), Y = Math.min(...ys);
  const box = { X, Y, Width: Math.max(1, Math.max(...xs) - X), Height: Math.max(1, Math.max(...ys) - Y) };
  return makeLayer(Kind.Stroke, { ...box, Color, BrushWidth, Name: line ? 'Line' : 'Brush stroke',
    Path: points.map(point => normalizePoint(box, point)) });
}
export function example() {
  return { ...blank(1080, 700, '#E9D8BA'), Layers: [
    makeLayer(Kind.Rectangle, { Name: 'Ink border', X: 40, Y: 40, Width: 1000, Height: 620, Color: '#102C32' }),
    makeLayer(Kind.Rectangle, { Name: 'Twilight', X: 53, Y: 53, Width: 974, Height: 594, Color: '#234751',
      Appearance: { GradientColor: '#102D34', GradientAngle: 96 } }),
    makeLayer(Kind.Ellipse, { Name: 'Sun', X: 663, Y: 105, Width: 229, Height: 229, Color: '#FFBE78',
      Appearance: { GradientColor: '#E8785E', GradientAngle: 105 } }),
    makeLayer(Kind.Triangle, { Name: 'Rear ridge', X: 467, Y: 238, Width: 490, Height: 308, Color: '#457F79' }),
    makeLayer(Kind.Triangle, { Name: 'Front ridge', X: 557, Y: 331, Width: 432, Height: 215, Color: '#285956' }),
    makeLayer(Kind.Rectangle, { Name: 'Lake', X: 53, Y: 544, Width: 974, Height: 103, Color: '#143B3F' }),
    makeLayer(Kind.Stroke, { Name: 'Reflection', X: 714, Y: 570, Width: 126, Height: 1, Color: '#CD946F',
      BrushWidth: 4, Path: [{ X: 0, Y: 0 }, { X: 1, Y: 0 }] }),
    makeLayer(Kind.Text, { Name: 'Title', X: 99, Y: 204, Width: 540, Height: 246, Color: '#FFF0CF',
      Caption: 'After the\nrain', FontSize: 94, Typography: { Font: 'Georgia' } })
  ] };
}
