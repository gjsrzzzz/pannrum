import React, { useEffect, useState } from 'react';
import { Choice, Dialog } from './panels.jsx';
import { examples, stock, svgBytes } from './examples.mjs';
import { parseProject } from './model.mjs';
import { PictureThumbnail } from './thumbnail.jsx';
import { readProject } from './files.mjs';
import { RibbonIcon } from './ribbon.jsx';

export function ExampleCatalog({ title, close, open, categories }) {
  const [category, setCategory] = useState('All');
  const items = examples.filter(item => !categories || categories.includes(item.category));
  const options = ['All', ...new Set(items.map(item => item.category))];
  return <Dialog title={title} close={close}>
    <Choice label="Template category" value={category} change={setCategory} options={options} />
    <div className="catalog-grid">{items.filter(item => category === 'All' || item.category === category).map(item =>
      <button type="button" key={item.id} onClick={() => open(item)}><PictureThumbnail project={item.create()} />{item.name}</button>)}</div>
  </Dialog>;
}

export function StockCatalog({ title, close, choose }) {
  const [category, setCategory] = useState('All');
  const groups = { Coast: 'Scenes', Picnic: 'Objects', Shuttlecocks: 'Objects', Compass: 'Symbols', Sprig: 'Botanical' };
  return <Dialog title={title} close={close}>
    <Choice label="Artwork category" value={category} change={setCategory} options={['All', ...new Set(Object.values(groups))]} />
    <div className="catalog-grid">{Object.keys(stock).filter(name => category === 'All' || groups[name] === category).map(name =>
      <button key={name} type="button" onClick={() => choose(name)}>
        <img alt="" src={'data:image/svg+xml;base64,' + svgBytes(stock[name])} />{name}
      </button>)}</div>
  </Dialog>;
}

export function PresetCatalog({ title, items, icon, choose, close }) {
  return <Dialog title={title} close={close}><div className="catalog-grid">{items.map(([name, changes]) =>
    <button key={name} type="button" onClick={() => choose(changes)}>
      {changes.colors ? <span className="scheme-swatch" aria-hidden="true">
        {changes.colors.map(color => <span key={color} style={{ backgroundColor: color }} />)}
      </span> : <span className="preset-swatch" style={changes.Color ? { background: changes.Appearance?.GradientColor
        ? `linear-gradient(100deg, ${changes.Color}, ${changes.Appearance.GradientColor})` : changes.Color } : undefined}>
        <RibbonIcon name={icon} />
      </span>}{name}
    </button>)}</div></Dialog>;
}

export function VisualBrowser({ title, accept, close, choose }) {
  const [files, setFiles] = useState([]);
  const [entries, setEntries] = useState([]);
  useEffect(() => {
    let active = true;
    (async () => {
      const ready = [];
      for (const file of files) {
        if (!active) break;
        try {
          const project = parseProject(await readProject(file));
          ready.push({ file, project: { ...project, Layers: project.Layers.slice(-16).map(layer =>
            layer.ImagePng?.length > 1500000 ? { ...layer, Visible: false } : layer) } });
        } catch (error) { ready.push({ file, error: error.message }); }
        if (active) setEntries([...ready]);
      }
    })();
    return () => { active = false; };
  }, [files]);
  return <Dialog title={title} close={close}>
    <label className="field">Choose up to 12 local files<input type="file" accept={accept} multiple
      onChange={event => { setEntries([]); setFiles(Array.from(event.target.files).slice(0, 12)); }} /></label>
    <div className="catalog-grid">{entries.map(({ file, project, error }, index) =>
      <button type="button" key={index} disabled={Boolean(error)} title={error} onClick={() => choose(file)}>
        {project ? <PictureThumbnail project={project} /> : <RibbonIcon name="file" />}{file.name}{error && <small>{error}</small>}
      </button>)}</div>
  </Dialog>;
}

export function OpenPictures({ title, close, documents, choose }) {
  return <Dialog title={title} close={close}>
    <div className={'catalog-grid ' + (title === 'Cascade pictures' ? 'picture-cascade' : 'picture-tiles')}>
      {documents.map(item => <button key={item.id} type="button" onClick={() => choose(item.id)}>
        <PictureThumbnail project={item.history.current.project} />{item.name}
      </button>)}
    </div>
  </Dialog>;
}
