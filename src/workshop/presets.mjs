const effect = (Name, Amount = .55, Color = '#DB9B66', Angle = 45) => ({ Name, Amount, Color, Angle, Bevel: .35, Light: .6 });
const fill = (Color, Appearance = {}) => ({ Color, Appearance: { GradientColor: null, GradientMiddle: null,
  GradientStyle: 'linear', Pattern: 'none', PatternImage: null, PatternPng: null, ...Appearance } });
const edge = (OutlineColor, OutlineWidth, Edge = 'solid', EdgePattern = 'none') => ({ Appearance: { OutlineColor, OutlineWidth, Edge, EdgePattern } });
const gradient = (Color, GradientColor, GradientMiddle, GradientStyle, GradientAngle) =>
  fill(Color, { GradientColor, GradientMiddle, GradientStyle, GradientAngle });
export const presets = {
  'Designer Text': [
    ['Coastal Letterpress', { ...gradient('#A94D36','#F9A96D','#D87050','linear',80),
      Typography: { Font: 'Georgia', Bold: true }, Effects: [effect('Emboss',.4)] }],
    ['Afterglow', { ...gradient('#FFDE8D','#926CF1','#D88EF0','radial',0),
      Typography: { Bold: true, Italic: true }, Effects: [effect('Glow',.65,'#FFE699')] }],
    ['Arched Banner', { Color: '#2D777B', Typography: { Font: 'Georgia', Bend: 76, Alignment: 1 },
      Appearance: { OutlineColor: '#F8D0A1', OutlineWidth: 2 } }]
  ],
  '3-D Text': [
    ['Copper Relief', { Color: '#D78254', Effects: [effect('Extrude',.6,'#994838',60)] }],
    ['Deep Teal', { Color: '#6AC9B4', Effects: [effect('Extrude',.8,'#205C62',35)] }]
  ],
  'Color Scheme': [
    ['Coastal Ink', { colors: ['#246E69', '#72B9AC', '#F6D4A2', '#1A4054'] }],
    ['Warm Clay', { colors: ['#BE654D', '#E2A37A', '#F1D2AC', '#713B39'] }],
    ['Orchard', { colors: ['#769B65', '#BCBE68', '#FFE2A3', '#41634B'] }],
    ['Night Paper', { colors: ['#172D42', '#4F7193', '#A896AE', '#F3DBCA'] }]
  ],
  'Texture': [['Paper', fill('#D6B58F', { Pattern: 'paper' })], ['Linen', fill('#678680', { Pattern: 'linen' })],
    ['Ripples', fill('#268688', { Pattern: 'waves' })]],
  'Theme Texture': [['Wayfinder Grid', fill('#255357', { Pattern: 'linen', PatternScale: 1.75 })],
    ['Garden Petals', fill('#9B7768', { Pattern: 'dots', PatternScale: 2 })]],
  'Artistic Fill': [['Paper Grain', fill('#A27166', { Pattern: 'paper', PatternScale: .45 })],
    ['Ink Hatching', fill('#32596C', { Pattern: 'linen', PatternScale: .7, GradientAngle: 35 })]],
  'Designer Gradient': [
    ['Sunset', gradient('#67385A','#F2BC71','#D57058','linear',70)],
    ['Lagoon', gradient('#A0E0C7','#17445C','#38A4A0','radial',0)],
    ['Orchard Bands', gradient('#657A51','#E9CE87','#99B36C','bands',32)]
  ],
  'Plain Edge': [['Solid', edge('#253B45',5)], ['Dashed', edge('#253B45',5,'dash')], ['Dotted', edge('#253B45',5,'dot')]],
  'Artistic Edges': [['Chalk Thread', edge('#D8B592',8,'dot','paper')], ['Ink Wash', edge('#46748A',11,'dash','waves')]],
  'Picture Edges': [['Coastal Border', edge('#319C9E',13,'solid','picture')], ['Coastal Dashes', edge('#9E715A',13,'dash','picture')]],
  'Theme Brushes': [['Wayfinder Ink', edge('#24535A',8,'double')], ['Garden Stitch', edge('#8A6761',8,'dash','linen')]],
  'Designer Edges': [['Ticket Stitch', edge('#BD633F',7,'dot','paper')], ['Double Ink', edge('#217675',9,'double')],
    ['Triple Frame', edge('#826252',12,'triple','linen')]],
  'Distort': [['Wave', { Effects: [effect('Wave')] }], ['Bulge', { Effects: [effect('Bulge')] }],
    ['Kaleidoscope', { Effects: [effect('Kaleidoscope')] }]],
  '3-D': [['Copper', { Effects: [effect('Extrude',.65,'#B67550',40)] }], ['Slate', { Effects: [effect('Extrude',.75,'#456475',65)] }]],
  'Designer Effects': [['Pencil Sketch', { Effects: [effect('Sketch')] }], ['Painted Canvas', { Effects: [effect('Canvas')] }],
    ['Poster Ink', { Effects: [effect('Posterize')] }]],
  'Emboss and Embed': [['Raised', { Effects: [effect('Emboss')] }], ['Inset', { Effects: [effect('Embed')] }]],
  'Styles': [['Raised Copper', { Color: '#CE8863', Effects: [effect('Emboss')],
    Appearance: { ShadowBlur: 8, ShadowX: 3, ShadowY: 6 } }], ['Soft Sea Glass',
    { Color: '#67ABAA', Opacity: .72, Effects: [effect('Glow',.45,'#EDF9C3')], Appearance: { Feather: .18 } }]],
  'Artistic Brushes': [['Chalk', { brush: 'chalk' }], ['Marker', { brush: 'marker' }], ['Dash', { brush: 'theme' }]],
  'Photo Stamps': [['Compass Stamp', { brush: 'stamp', source: 'Compass' }], ['Coastal Ribbon', { brush: 'ribbon', source: 'Coast' }],
    ['Garden Sprig', { brush: 'stamp', source: 'Sprig' }]]
};

export function applyScheme(layer, color) {
  return applyPreset(layer, fill(color));
}

export function applyPreset(layer, changes) {
  const { Appearance, Typography, Effects, ...properties } = changes;
  return { ...layer, ...properties, Appearance: { ...layer.Appearance, ...Appearance },
    Typography: { ...layer.Typography, ...Typography }, Effects: Effects ? [...layer.Effects, ...Effects].slice(-12) : layer.Effects };
}
