import { z } from 'zod';
import {changeRapidText,checkRapidEdit,insertRapidText,rapidGroups,toggleRapid} from './rapid.mjs';
import { blank, canEditObject, Kind, kindNames, maxLayers, maxNamedLayers, maxSide, namedLayer, parseLayer, parseProject } from './model.mjs';
import { bounds } from './workspace.mjs';
import { canvasDestinationPattern } from './canvas-inbox.mjs';

const color = z.string().regex(/^#[0-9a-fA-F]{6}$/);
const coordinate = z.number().min(-32768).max(32768);
const dimension = z.number().min(1).max(maxSide);
const name = z.string().trim().min(1).max(120);
const layerName = name.max(100);
const fields = z.strictObject({
  Name: name, X: coordinate, Y: coordinate, Width: dimension, Height: dimension,
  Angle: z.number().min(-360).max(360), Opacity: z.number().min(0).max(1), Visible: z.boolean(),
  Color: color, Caption: z.string().max(1000), FontSize: z.number().min(1).max(600),
  Appearance: z.strictObject({
    GradientColor: color.nullable(), GradientAngle: z.number().min(-360).max(360),
    OutlineColor: color, OutlineWidth: z.number().min(0).max(200)
  }).partial(),
  Typography: z.strictObject({ Font: name, Bold: z.boolean(), Italic: z.boolean(), Alignment: z.number().int().min(0).max(2) }).partial()
}).partial();
const shape = z.strictObject({
  ...fields.shape, Name: name, X: coordinate, Y: coordinate, Width: dimension, Height: dimension, Color: color,
  kind: z.enum(kindNames.filter(kind => !['Image', 'Stroke'].includes(kind))),
  layerName: layerName.optional()
});
const index = z.number().int().min(0).max(maxLayers - 1);
export const rapidDragLockGuidance = 'Leave new connections unlocked. Add draglock only when the user explicitly asks to protect a particular connection from changes while dragging. Use a fixed length for fixed gaps and sizes. Preserve existing drag locks when editing unless the user asks to change them.';
export const rapidMarginGuidance = 'Use margin-unit 3 for shared Preferred spacing across a group. Preferred gaps use two units at borders and between objects, and one unit to a guide.';
const rapidText=z.string().min(1).max(100000).describe('Rapid Text. Start with group Card, then size 360 x 100. Each statement uses its own line, e.g. ellipse icon 60 x 60 #226655, text label "Hello" 180 x 40 #142E32 20, label.left -> icon.right + 12. Use update NAME to patch an existing group. ' + rapidMarginGuidance + ' ' + rapidDragLockGuidance);
const definitions = {
  inspect_picture: {
    description: 'Read the active picture revision, named layers, selection, editable object indexes, groups and their editable Rapid Text. Call before changing the picture.',
    schema: z.strictObject({})
  },
  create_picture: {
    description: 'Create an editable picture with layers, a connected group in rapidText, or both. For a Rapid Group use the rapid-create skill. For moderately complex drawings organize related objects into sensible named layers, such as Plate, Cake and Decorations. Honor explicit layer assignments. Supply namedLayers in back-to-front order and set layerName on each ordinary object. The Rapid Group uses the first named layer. Existing pictures stay open.',
    schema: z.strictObject({
      title: name, width: dimension.int(), height: dimension.int(), background: color,
      layers: z.array(shape).max(maxLayers).optional(),
      rapidText: rapidText.optional(),
      namedLayers: z.array(layerName).min(1).max(maxNamedLayers).optional()
    })
  },
  edit_picture: {
    description: 'Edit the active picture in one undoable batch. Use rapid_text without index to insert a group, or with one member index and update NAME to patch its connections. Use rapid_mode on a whole existing group. Use add_layer to create named layers and move_objects to assign existing objects by their zero-based indexes. Only remove changes the indexes of existing objects during the batch.',
    schema: z.strictObject({
      revision: z.string().describe('Copy the exact revision string returned by inspect_picture.'),
      operations: z.array(z.discriminatedUnion('op', [
        z.strictObject({op:z.literal('rapid_text'),text:rapidText,index:index.optional(),x:coordinate.optional(),y:coordinate.optional()}),
        z.strictObject({op:z.literal('rapid_mode'),indices:z.array(index).min(2).max(maxLayers),enabled:z.boolean()}),
        z.strictObject({ op: z.literal('add'), layer: shape }),
        z.strictObject({ op: z.literal('add_layer'), name: layerName }),
        z.strictObject({ op: z.literal('rename_layer'), layerName, name: layerName }),
        z.strictObject({ op: z.literal('move_objects'), indices: z.array(index).min(1).max(maxLayers), layerName }),
        z.strictObject({ op: z.literal('update'), index, changes: fields }),
        z.strictObject({ op: z.literal('remove'), index }),
        z.strictObject({ op: z.literal('background'), color })
      ])).min(1).max(maxLayers)
    })
  }
};

export const pictureTools = Object.entries(definitions).map(([name, { description, schema }]) => {
  const { $schema, ...inputSchema } = z.toJSONSchema(schema);
  return { name, description, inputSchema };
});

const appendArtwork = z.strictObject({
  title: name,
  layers: z.array(shape.omit({ layerName: true })).min(1).max(maxLayers).optional(),
  rapidText: rapidText.optional(),
  position: z.strictObject({ x: coordinate, y: coordinate }).optional()
});
const appendDestination = z.union([z.string().regex(canvasDestinationPattern), z.uuid()]);
const appendArguments = appendArtwork.extend({ destination: appendDestination.optional() });
const { $schema: _appendDialect, ...appendInputSchema } = z.toJSONSchema(appendArguments);
export const appendTool = {
  name: 'append_to_picture',
  description: 'Add new artwork to the current Canvas Workshop picture while keeping the existing drawing. Supply layers, rapidText, or both. Use coordinates relative to the added artwork. Omit position to place the artwork beside existing objects when space permits. Copy destination exactly from the active picture context. A failed delivery returns artwork data to paste in the original picture.',
  inputSchema: appendInputSchema
};
const appendFormat = 'canvas-workshop-append-v1';
const appendPacket = z.strictObject({
  format: z.literal(appendFormat),
  id: z.uuid(),
  artwork: appendArtwork
});
export function parsePictureAppend(value) {
  return appendPacket.parse(typeof value === 'string' ? JSON.parse(value) : value);
}

function buildAddition(artwork) {
  if (!artwork.layers && !artwork.rapidText) throw Error('Supply layers, rapidText, or both.');
  const source = blank();
  const layerId = source.NamedLayers[0].Id;
  source.Layers = (artwork.layers ?? []).map(layer => newObject(layer, layerId));
  return artwork.rapidText ? insertRapidText(source, artwork.rapidText, layerId).Layers : source.Layers;
}

export function preparePictureAppend(args) {
  const { destination, ...artwork } = appendArguments.parse(args);
  const count = buildAddition(artwork).length;
  return { packet: { format: appendFormat, id: crypto.randomUUID(), artwork }, destination, count };
}

function appendPosition(project, added) {
  const width = added.Right - added.X;
  const height = added.Bottom - added.Y;
  const occupied = bounds(project.Layers.filter(layer => layer.Visible && namedLayer(project, layer.LayerId).Visible));
  const gap = 16;
  const candidates = occupied ? [
    { x: occupied.Right + gap, y: Math.max(0, occupied.Y) },
    { x: Math.max(0, occupied.X), y: occupied.Bottom + gap },
    { x: occupied.X - width - gap, y: Math.max(0, occupied.Y) },
    { x: Math.max(0, occupied.X), y: occupied.Y - height - gap }
  ] : [{ x: gap, y: gap }];
  const open = candidates.find(({ x, y }) =>
    x >= 0 && y >= 0 && x + width <= project.Width && y + height <= project.Height);
  return open ? { x: open.x - added.X, y: open.y - added.Y } : {
    x: Math.max(0, Math.round((project.Width - width) / 2)) - added.X,
    y: Math.max(0, Math.round((project.Height - height) / 2)) - added.Y
  };
}

export function applyPictureAppend(project, activeLayerId, packet) {
  const { artwork } = parsePictureAppend(packet);
  const layer = namedLayer(project, activeLayerId);
  if (!layer.Visible || layer.Locked) throw Error('Select a visible, unlocked layer to paste artwork.');
  const source = buildAddition(artwork);
  if (project.Layers.length + source.length > maxLayers) throw Error('This picture would exceed 250 objects.');
  const { x, y } = artwork.position ?? appendPosition(project, bounds(source));
  const added = source.map(item => parseLayer({
    ...item, LayerId: layer.Id, X: item.X + x, Y: item.Y + y
  }));
  const next = { ...project, Layers: [...project.Layers, ...added] };
  checkRapidEdit(project, next);
  return { project: next, indices: added.map((_, i) => project.Layers.length + i), title: artwork.title };
}

function newObject({ kind, layerName, ...values }, LayerId) {
  return parseLayer({ ...values, LayerId, Kind: Kind[kind] });
}
function addNamedLayer(layers, Name) {
  if (layers.length >= maxNamedLayers) throw Error('This picture has reached its layer limit.');
  if (layers.some(item => item.Name.toLowerCase() === Name.toLowerCase())) throw Error('A layer already has that name.');
  layers.push({ Id: crypto.randomUUID(), Name, Visible: true, Locked: false });
}
function findNamedLayer(layers, name) {
  const layer = layers.find(item => item.Name.toLowerCase() === name.toLowerCase());
  if (!layer) throw Error('There is no layer named “' + name + '”. Create it first.');
  if (!layer.Visible || layer.Locked) throw Error('Show and unlock “' + layer.Name + '” before editing it.');
  return layer;
}

export function describePicture(project, revision, selection) {
  return {
    revision, width: project.Width, height: project.Height, background: project.Background, selection,
    namedLayers: project.NamedLayers, rapidGroups:rapidGroups(project),
    layers: project.Layers.map(({ Kind, Name, X, Y, Width, Height, Angle, Opacity, Visible, Color, Caption, FontSize, LayerId }, index) => ({
      index, kind: kindNames[Kind], Name, X, Y, Width, Height, Angle, Opacity, Visible, Color, LayerId,
      layerName: namedLayer(project, LayerId).Name,
      ...(project.Layers[index].Group?{group:project.Layers[index].Group,rapid:!!project.Layers[index].Rapid}:{}),
      ...(kindNames[Kind] === 'Text' ? { Caption: Caption.slice(0, 240), FontSize } : {})
    }))
  };
}

export function runPictureTool(name, args, { picture, create, edit, unavailable }) {
  if (!Object.hasOwn(definitions, name)) throw Error('Unknown Canvas Workshop tool.');
  const parsed = definitions[name].schema.safeParse(args);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw Error('Invalid Canvas Workshop input at ' + (issue.path.join('.') || 'arguments') + '. ' + issue.message, { cause: parsed.error });
  }
  const input = parsed.data;
  if (name === 'inspect_picture') return JSON.stringify(picture);
  if (unavailable) throw Error('Finish the current Canvas Workshop gesture or dialog and try again.');
  if (name === 'create_picture') {
    if (!input.layers && !input.rapidText) throw Error('Supply layers or rapidText.');
    const NamedLayers = [];
    for (const name of input.namedLayers ?? ['Layer 1']) addNamedLayer(NamedLayers, name);
    let project = parseProject({
      Width: input.width, Height: input.height, Background: input.background, NamedLayers,
      Layers: (input.layers??[]).map(item => newObject(item, item.layerName ? findNamedLayer(NamedLayers, item.layerName).Id : NamedLayers[0].Id))
    });
    if(input.rapidText)project=insertRapidText(project,input.rapidText,NamedLayers[0].Id);
    create(project, input.title);
    return `Created “${input.title}” with ${project.Layers.length} editable objects on ${NamedLayers.length} layer(s).`;
  }
  if (input.revision !== picture.revision) throw Error('The active picture changed. Read it again before editing.');
  edit(input.operations);
  return `Applied ${input.operations.length} edit(s) to the active picture.`;
}

export function applyPictureEdits(project, operations, activeLayerId) {
  let Layers = [...project.Layers];
  let checked=project;
  const NamedLayers = [...(project.NamedLayers ?? [namedLayer(project)])];
  let Background = project.Background;
  for (const operation of operations) {
    if (operation.op === 'rapid_text'||operation.op==='rapid_mode'){
      // Check ordinary changes separately so an authorized solve cannot
      // mask a partial member edit earlier or later in the batch.
      const input={...project,Layers,NamedLayers,Background};
      checkRapidEdit(checked,input);
      if(operation.op==='rapid_mode') checked=toggleRapid(input,operation.indices,operation.enabled);
      else if(operation.index===undefined)checked=insertRapidText(input,operation.text,activeLayerId,operation.x,operation.y);
      else {
        if(operation.x!==undefined||operation.y!==undefined)throw Error('x and y apply only when inserting a group.');
        const member=Layers[operation.index];
        if(!member?.Rapid)throw Error('Choose a Rapid Group member index from inspect_picture.');
        const indices=Layers.flatMap((l,i)=>l.Group===member.Group?[i]:[]);
        checked=changeRapidText(input,indices,operation.text);
      }
      Layers=[...checked.Layers];
    }
    else if (operation.op === 'background') Background = operation.color;
    else if (operation.op === 'add_layer') addNamedLayer(NamedLayers, operation.name);
    else if (operation.op === 'rename_layer') {
      const target = findNamedLayer(NamedLayers, operation.layerName);
      if (NamedLayers.some(item => item.Id !== target.Id && item.Name.toLowerCase() === operation.name.toLowerCase()))
        throw Error('A layer already has that name.');
      NamedLayers[NamedLayers.indexOf(target)] = { ...target, Name: operation.name };
    }
    else if (operation.op === 'move_objects') {
      const destination = findNamedLayer(NamedLayers, operation.layerName);
      for (const index of operation.indices) {
        if (!canEditObject({ NamedLayers }, Layers[index])) throw Error('A requested object is missing or on a hidden or locked layer.');
        Layers[index] = { ...Layers[index], LayerId: destination.Id };
      }
    }
    else if (operation.op === 'add') {
      const layer = operation.layer.layerName ? findNamedLayer(NamedLayers, operation.layer.layerName) : namedLayer(project, activeLayerId);
      if (!layer.Visible || layer.Locked) throw Error('Select a visible, unlocked layer before adding objects.');
      Layers.push(newObject(operation.layer, layer.Id));
    }
    else {
      const current = Layers[operation.index];
      if (!current) throw Error('A requested object does not exist.');
      if (!canEditObject({ NamedLayers }, current)) throw Error('A requested object is on a hidden or locked layer.');
      if (operation.op === 'remove') Layers.splice(operation.index, 1);
      else {
        const { Appearance, Typography, ...changes } = operation.changes;
        Layers[operation.index] = parseLayer({
          ...current, ...changes, Appearance: { ...current.Appearance, ...Appearance },
          Typography: { ...current.Typography, ...Typography }
        });
      }
    }
  }
  const next=parseProject({ ...project, Layers, NamedLayers, Background });
  checkRapidEdit(checked,next);
  return next;
}
