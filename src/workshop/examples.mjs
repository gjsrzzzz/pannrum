import { blank, example, Kind, makeLayer } from './model.mjs';
import { createRapid, openRapid, writeRapid } from './rapid.mjs';

const graphic = (width, height, content) => `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">${content}</svg>`;
export const stock = {
  Coast: graphic(440, 260, `<rect width="440" height="260" fill="#91cbd6"/><circle cx="340" cy="66" r="36" fill="#ffe8a2"/>
    <path d="M0 138 82 77l51 35 61-46 98 74 63-38 85 39v119H0z" fill="#406971"/>
    <path d="M0 159q91-28 204 8t236-8v101H0z" fill="#3f9a99"/>
    <path d="M0 219q104-34 200-8t240 3v46H0z" fill="#f2d5a1"/>
    <path d="M15 181q70-13 122 2m92-3q92 10 188-5M12 208q68-25 170-10" fill="none" stroke="#e5faf0" stroke-width="3"/>`),
  Picnic: graphic(220, 220, `<rect width="220" height="220" rx="14" fill="#d88b61"/><path d="M0 30h220M0 83h220M0 136h220M0 189h220M32 0v220M85 0v220M138 0v220M191 0v220" stroke="#f3b190" stroke-width="8"/>
    <circle cx="109" cy="109" r="81" fill="#fff1cb"/><circle cx="109" cy="109" r="61" fill="#e4cbaa"/>
    <path d="m65 120 32-60 47 57-8 38-59-5z" fill="#6c945f"/><path d="m76 83 54 58m-45 2 61-51" stroke="#f9e497" stroke-width="12" stroke-linecap="round"/>
    <g fill="#bd4b36"><circle cx="87" cy="114" r="11"/><circle cx="128" cy="99" r="13"/><circle cx="113" cy="134" r="9"/></g>`),
  Shuttlecocks: graphic(200, 142, `<g transform="translate(51 39) rotate(23)"><path d="m-41-28 82 0-26 53h-30z" fill="#dc695f"/><path d="m-27-26 17 49m10-49v49m27-49-17 49" stroke="#ffae89" stroke-width="4"/><ellipse cy="29" rx="18" ry="14" fill="#fcf2d8"/></g>
    <g transform="translate(140 81) rotate(-37)"><path d="m-36-33 72 0-21 55h-30z" fill="#4f84a7"/><path d="m-23-31 15 50m8-50v50m23-50-15 50" stroke="#9acac9" stroke-width="4"/><ellipse cy="25" rx="16" ry="13" fill="#fcf2d8"/></g>`),
  Sprig: graphic(180, 280, `<path d="M75 260q58-84 17-222" fill="none" stroke="#547863" stroke-width="7" stroke-linecap="round"/>
    <path d="M107 202Q24 208 23 152q57-1 84 50zm-3-42q55-2 64-60-45 3-64 60zm0-31Q43 120 40 69q46 4 64 60zm-8-53q48-37 23-70-32 24-23 70z" fill="#7da98c"/>
    <circle cx="51" cy="135" r="13" fill="#e49a75"/><circle cx="142" cy="86" r="10" fill="#e49a75"/>`),
  Compass: graphic(160, 160, `<circle cx="80" cy="80" r="69" fill="#123c45" stroke="#e9ac75" stroke-width="7"/>
    <circle cx="80" cy="80" r="52" fill="none" stroke="#c1ddd4" stroke-width="1"/><path d="m105 33-13 58-43 36 14-59z" fill="#edefcf"/>
    <path d="m105 33-13 58-29-23z" fill="#e9ac75"/><circle cx="80" cy="80" r="5" fill="#123c45"/>`)
};
export const svgBytes = source => btoa(source);
const art = (key, X, Y, Width, Height) => makeLayer(Kind.Image, { Name: key, X, Y, Width, Height, ImageSvg: svgBytes(stock[key]) });
const shape = (KindId, Name, X, Y, Width, Height, Color, more = {}) => makeLayer(KindId, {
  Name, X, Y, Width, Height, Color, ...more
});
const label = (Name, Caption, X, Y, Width, Height, FontSize, Color, Typography = {}) => shape(
  Kind.Text, Name, X, Y, Width, Height, Color, { Caption, FontSize, Typography }
);

function rapidCoastCard() {
  const pine = '#153D44', rust = '#AF502F';
  const doc = { ...blank(640, 420, '#FCF6E6'), Layers: [
    label('Series', 'S C O T L A N D    /    F I E L D   N O T E S', 34, 32, 420, 24, 13, pine, { Bold: true }),
    label('Number', 'Nº 07', 514, 29, 92, 28, 19, pine, { Font: 'Georgia', Alignment: 2 }),
    shape(Kind.Rectangle, 'Header rule', 34, 68, 572, 2, pine),
    shape(Kind.Rectangle, 'Footer rule', 34, 328, 572, 1, pine),
    label('Region', 'M O R A Y   F I R T H', 34, 354, 240, 30, 12, rust, { Bold: true }),
    label('Distance', '8.4 km     /     2½ hours', 350, 350, 256, 40, 19, pine, { Font: 'Georgia', Alignment: 2 }),
    art('Coast', 34, 119, 264, 156),
    label('Title', 'Coast path', 322, 110, 284, 66, 50, pine, { Font: 'Georgia' }),
    label('Caption', 'Follow the headland above the bay, then return along the shore.', 322, 184, 280, 69, 16, pine),
    art('Compass', 322, 256, 36, 36),
    label('Route', 'C I R C U L A R   W A L K', 368, 266, 212, 22, 12, rust, { Bold: true })
  ] };
  const manualLinks = { horizontal: false, vertical: false };
  const legend = openRapid(createRapid(doc, [9, 10], manualLinks), [9, 10]);
  legend.editor.select(['Route']);
  legend.editor.apply({ kind: 'connect', slot: 'left', value: { to: 'Compass', basis: 10 } });
  const ids = [6, 7, 8, 9, 10];
  const card = openRapid(createRapid(writeRapid(legend), ids, manualLinks), ids);
  const connect = (id, slot, value) => {
    card.editor.select([id]);
    card.editor.apply({ kind: 'connect', slot, value });
  };
  connect('Title', 'left', { to: 'Coast', basis: 24, locked: true });
  connect('Caption', 'left', { to: 'Title', edge: 'left', basis: 0 });
  connect('Caption', 'top', { to: 'Title', basis: 8 });
  connect('Group', 'left', { to: 'Title', edge: 'left', basis: 0 });
  connect('Group', 'top', { to: 'Caption', basis: 3 });
  return writeRapid(card);
}

export const examples = [
  { id: 'after-the-rain', name: 'After the Rain', category: 'Illustration', create: example },
  { id: 'coastal-field-day', name: 'Coastal Field Day', category: 'Photo composition', create: () => ({
    ...blank(960, 620, '#F6EACF'), Layers: [
      art('Coast', 273, 124, 572, 338), art('Picnic', 79, 262, 220, 220), art('Shuttlecocks', 675, 352, 240, 170),
      label('Title', 'Coastal field day', 75, 46, 800, 72, 60, '#153D44', { Font: 'Georgia', Italic: true }),
      label('Details', 'PICNIC  /  BADMINTON  /  TIDE POOLS', 81, 535, 790, 42, 24, '#344D47', { Bold: true })
    ]
  }) },
  { id: 'garden-invitation', name: 'Garden Invitation', category: 'Cards', create: () => ({
    ...blank(600, 800, '#FFF2D8'), Layers: [
      shape(Kind.Rectangle, 'Frame', 27, 27, 546, 746, '#FFF8E6', { Appearance: { OutlineWidth: 3, OutlineColor: '#628D74' } }),
      art('Sprig', 37, 402, 170, 260), art('Sprig', 389, 62, 176, 271),
      label('Invitation', 'Garden\n supper', 78, 217, 444, 230, 75, '#285645', { Font: 'Georgia', Alignment: 1 }),
      label('Time and place', 'Saturday at six\nBring a dish to share', 127, 486, 343, 111, 28, '#285645', { Alignment: 1 })
    ]
  }) },
  { id: 'wayfinder-brand-kit', name: 'Wayfinder Brand Kit', category: 'Business', create: () => ({
    ...blank(1000, 640, '#11343D'), Layers: [
      art('Compass', 76, 65, 174, 174),
      label('Wordmark', 'WAYFINDER', 73, 254, 830, 112, 88, '#F6E6CD', { Bold: true }),
      label('Tagline', 'FIELD NOTES FOR CURIOUS PEOPLE', 81, 383, 810, 60, 31, '#AED6C7'),
      ...['#E9AC75','#ACCBBA','#F4E7C9'].map((Color, index) => shape(Kind.Rectangle, 'Swatch ' + (index + 1), 81 + index * 89, 497, 75, 50, Color))
    ]
  }) },
  { id: 'trail-guide-banner', name: 'Trail Guide Banner', category: 'Web', create: () => ({
    ...blank(1080, 380, '#D8EADD'), Layers: [
      art('Coast', 610, 0, 470, 380), art('Compass', 46, 39, 71, 71),
      label('Headline', 'Follow the coast', 47, 128, 555, 85, 57, '#123C45', { Font: 'Georgia' }),
      shape(Kind.Banner, 'Button background', 49, 242, 288, 62, '#1D574E', { Web: { Rollover: 'brighten', Link: '#trails', Slice: true } }),
      label('Button label', 'Explore the trails', 81, 253, 231, 38, 24, '#FFF2D8', { Bold: true })
    ]
  }) },
  { id: 'rapid-coast-card', name: 'Rapid Coast Card', category: 'Rapid layout', create: rapidCoastCard },
  { id: 'coastal-motion-study', name: 'Coastal Motion Study', category: 'Animation', create: () => ({
    ...blank(640, 380, '#F9E8CF'), Layers: [
      art('Coast', 0, 0, 640, 380), { ...art('Compass', 44, 64, 160, 160), Web: { Animation: 'spin' } },
      { ...art('Shuttlecocks', 401, 186, 190, 135), Web: { Animation: 'float' } },
      label('Title', 'Coastal air', 199, 75, 397, 80, 54, '#1A4045', { Font: 'Georgia' })
    ]
  }) }
];
