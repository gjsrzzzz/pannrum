import { z } from 'zod';
import { canEditObject, Kind, kindNames, maxLayers, maxNamedLayers, maxSide, namedLayer, parseLayer, parseProject } from './model.mjs';

const color = z.string().regex(/^#[0-9a-f]{6}$/i);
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
const definitions = {
  inspect_picture: {
    description: 'Read the active picture revision, named layers, selection, and editable objects with their zero-based indexes and layer names. Call before changing the picture.',
    schema: z.strictObject({})
  },
  create_picture: {
    description: 'Create a new editable picture from positioned shapes and text. For moderately complex drawings always try to organize related objects into sensible named layers, such as Plate, Cake and Decorations. Honor explicit layer assignments. Supply namedLayers in back-to-front order and set layerName on each object. The layers array contains the individual objects. Existing pictures stay open.',
    schema: z.strictObject({
      title: name, width: dimension.int(), height: dimension.int(), background: color,
      layers: z.array(shape).max(maxLayers),
      namedLayers: z.array(layerName).min(1).max(maxNamedLayers).optional()
    })
  },
  edit_picture: {
    description: 'Edit the active picture in one undoable batch. Use add_layer to create named layers and move_objects to assign existing objects by their zero-based indexes. Preserve existing artwork when reorganizing it. Only remove changes the indexes of existing objects during the batch.',
    schema: z.strictObject({
      revision: z.string().describe('Copy the exact revision string returned by inspect_picture.'),
      operations: z.array(z.discriminatedUnion('op', [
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
    namedLayers: project.NamedLayers,
    layers: project.Layers.map(({ Kind, Name, X, Y, Width, Height, Angle, Opacity, Visible, Color, Caption, FontSize, LayerId }, index) => ({
      index, kind: kindNames[Kind], Name, X, Y, Width, Height, Angle, Opacity, Visible, Color, LayerId,
      layerName: namedLayer(project, LayerId).Name,
      ...(kindNames[Kind] === 'Text' ? { Caption: Caption.slice(0, 240), FontSize } : {})
    }))
  };
}

export function runPictureTool(name, args, { picture, create, edit, unavailable }) {
  if (!Object.hasOwn(definitions, name)) throw Error('Unknown Canvas Workshop tool.');
  const parsed = definitions[name].schema.safeParse(args);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw Error('Invalid Canvas Workshop input at ' + (issue.path.join('.') || 'arguments') + '. ' + issue.message);
  }
  const input = parsed.data;
  if (name === 'inspect_picture') return JSON.stringify(picture);
  if (unavailable) throw Error('Finish the current Canvas Workshop gesture or dialog and try again.');
  if (name === 'create_picture') {
    const NamedLayers = [];
    for (const name of input.namedLayers ?? ['Layer 1']) addNamedLayer(NamedLayers, name);
    const project = parseProject({
      Width: input.width, Height: input.height, Background: input.background, NamedLayers,
      Layers: input.layers.map(item => newObject(item, item.layerName ? findNamedLayer(NamedLayers, item.layerName).Id : NamedLayers[0].Id))
    });
    create(project, input.title);
    return `Created “${input.title}” with ${project.Layers.length} editable objects on ${NamedLayers.length} layer(s).`;
  }
  if (input.revision !== picture.revision) throw Error('The active picture changed. Read it again before editing.');
  edit(input.operations);
  return `Applied ${input.operations.length} edit(s) to the active picture.`;
}

export function applyPictureEdits(project, operations, activeLayerId) {
  const Layers = [...project.Layers];
  const NamedLayers = [...(project.NamedLayers ?? [namedLayer(project)])];
  let Background = project.Background;
  for (const operation of operations) {
    if (operation.op === 'background') Background = operation.color;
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
  return parseProject({ ...project, Layers, NamedLayers, Background });
}
