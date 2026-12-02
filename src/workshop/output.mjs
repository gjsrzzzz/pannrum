import { renderImage } from './files.mjs';
import { selectionProject } from './workspace.mjs';
import { namedLayer, objectOrder } from './model.mjs';

const escape = value => String(value).replace(/[&<>"']/g, char =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
export function safeLink(value) {
  if (/^#[a-z0-9_-]+$/i.test(value)) return value;
  try {
    const url = new URL(value);
    if (['https:', 'http:', 'mailto:'].includes(url.protocol)) return url.href;
  } catch {}
  return '';
}
export const dataUrl = blob => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(reader.result);
  reader.onerror = () => reject(Error('Could not read the rendered image.'));
  reader.readAsDataURL(blob);
});

export async function webPage(project) {
  const image = await dataUrl(await renderImage(project, 'png'));
  const overlays = [], slices = [];
  for (const index of objectOrder(project)) {
    const layer = project.Layers[index];
    if (!layer.Visible || !namedLayer(project, layer.LayerId).Visible) continue;
    const link = safeLink(layer.Web.Link);
    const position = `left:${layer.X / project.Width * 100}%;top:${layer.Y / project.Height * 100}%;width:${layer.Width / project.Width * 100}%;height:${layer.Height / project.Height * 100}%;transform:rotate(${layer.Angle}deg)`;
    if (link) overlays.push(`<a class="${layer.Web.Rollover}" href="${escape(link)}" aria-label="${escape(layer.Name)}" style="${position}"></a>`);
    if (layer.Web.Slice) {
      const slice = selectionProject(project, [index]);
      slices.push(`<li><a href="${await dataUrl(await renderImage(slice, 'png'))}" download="slice-${index + 1}.png">${escape(layer.Name || 'Slice')}</a></li>`);
    }
  }
  const title = escape(project.Metadata.Title || 'Canvas Workshop artwork');
  return `<!doctype html><html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${title}</title>
    <style>body{margin:20px;font:16px system-ui}figure{position:relative;margin:0;max-width:${project.Width}px;overflow:hidden}img{width:100%;display:block}figure a{position:absolute;display:block;outline-offset:-2px}
      a.lift:hover,a.lift:focus-visible{box-shadow:inset 0 -5px 0 #0006}a.dim:hover{background:#0004}a.brighten:hover{background:#fff4}figure a:active{background:#0005}</style>
    <figure><img alt="${title}" src="${image}">${overlays.join('')}</figure>${slices.length ? '<ul>' + slices.join('') + '</ul>' : ''}</html>`;
}

export async function printPage(project, { orientation, copies, columns, scale, marks, position }) {
  const image = await dataUrl(await renderImage(project, 'png', { matte: true }));
  const sheets = Array.from({ length: copies }, () => `<figure><img alt="" src="${image}"></figure>`).join('');
  return `<!doctype html><html><meta charset="utf-8"><title>Canvas Workshop print layout</title>
    <style>@page{size:${orientation};margin:12mm}body{margin:12mm}main{display:grid;grid-template-columns:repeat(${columns},1fr);gap:6mm;justify-items:${position}}
      figure{break-inside:avoid;margin:0;width:${scale}%;${marks ? 'outline:1px dashed #555;outline-offset:2mm' : ''}}
      img{display:block;width:100%;height:auto}@media print{body{margin:0}}</style><main>${sheets}</main></html>`;
}

