import React from 'react';
import { Kind, namedLayer, objectOrder } from './model.mjs';
import { cssColor } from './render.mjs';
import { rapidAppearances } from './rapid-appearance.mjs';

const symbolPaths = {
  file: 'M5 2h7l3 3v9H5z M12 2v4h3',
  rectangle: 'M2.5 4h13v10h-13z',
  ellipse: 'M15.5 9a6.5 5 0 1 1-13 0 6.5 5 0 0 1 13 0',
  text: 'M3 5V3h12v2 M9 3v12 M6 15h6',
  image: 'M2 3h14v12H2z M3 13l4-5 3 3 2-2 3 4 M12 6h1',
  triangle: 'M9 2l7 13H2z',
  star: 'M9 2l2 4 5 1-3.5 3.3.5 5-4-2.4-4 2.4.5-5L2 7l5-1z',
  arrow: 'M2 9h13m-5-5 5 5-5 5',
  stroke: 'M2 12c3 0 2-7 5-7s2 7 5 7c2 0 2-4 4-4',
  diamond: 'M9 2l7 7-7 7-7-7z',
  callout: 'M2 3h14v9H8l-4 3v-3H2z',
  banner: 'M2 4h14l-2.5 5 2.5 5H2l2.5-5z',
  hexagon: 'M5.5 3h7L16 9l-3.5 6h-7L2 9z',
  chevron: 'M2 4h9l5 5-5 5H2l5-5z',
  trapezoid: 'M5 4h8l3 10H2z',
  pentagon: 'M9 2l7 5-2.5 8h-9L2 7z'
};
const names = ['rectangle','ellipse','text','image','triangle','star','arrow','stroke','diamond','callout','banner',
  'hexagon','chevron','trapezoid','pentagon'];
export function Symbol({ name }) {
  return <svg className="tool-symbol" aria-hidden="true" viewBox="0 0 18 18" width="15" height="15">
    <path d={symbolPaths[name]} stroke="currentColor" strokeWidth="1.35" strokeLinecap="round" strokeLinejoin="round" fill="none" />
  </svg>;
}

export function LayerThumbnail({ layer }) {
  if (layer.Kind === Kind.Image) return <svg aria-hidden="true" viewBox="0 0 20 20">
    <image width="20" height="20" href={layer.ImageSvg ? 'data:image/svg+xml;base64,' + layer.ImageSvg : 'data:image/png;base64,' + layer.ImagePng} />
  </svg>;
  return <Symbol name={names[layer.Kind]} />;
}

export function PictureThumbnail({ project }) {
  const appearance = rapidAppearances(project.Layers);
  return <svg className="picture-preview" viewBox={`0 0 ${project.Width} ${project.Height}`} aria-hidden="true">
    <rect width={project.Width} height={project.Height} fill={cssColor(project.Background)} />
    {objectOrder(project).map(index => appearance(project.Layers[index])).filter(layer =>
      layer.Visible && namedLayer(project, layer.LayerId).Visible).slice(-40).map((layer, index) => {
      const { X, Y, Width, Height } = layer;
      const transform = `translate(${X} ${Y}) rotate(${layer.Angle} ${Width / 2} ${Height / 2})`;
      if (layer.Kind === Kind.Image) return <image key={index} transform={transform} opacity={layer.Opacity} width={Width} height={Height}
        href={layer.ImageSvg ? 'data:image/svg+xml;base64,' + layer.ImageSvg : 'data:image/png;base64,' + layer.ImagePng} />;
      if (layer.Kind === Kind.Text) return <text key={index} transform={transform} fill={cssColor(layer.Color)}
        y={layer.FontSize} fontSize={layer.FontSize} opacity={layer.Opacity}>{layer.Caption.split('\n')[0]}</text>;
      return <g key={index} transform={transform} opacity={layer.Opacity}>
        <path d={symbolPaths[names[layer.Kind]]} transform={`scale(${Width / 18} ${Height / 18})`}
          fill={layer.Kind === Kind.Stroke ? 'none' : cssColor(layer.Color)} stroke={cssColor(layer.Color)} />
      </g>;
    })}
  </svg>;
}
