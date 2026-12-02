import { z } from 'zod';
import { canEditObject, Kind, kindNames, maxLayers, maxSide, namedLayer, parseLayer, parseProject } from './model.mjs';

const color = z.string().regex(/^#[0-9a-f]{6}$/i);
const coordinate = z.number().min(-32768).max(32768);
const dimension = z.number().min(1).max(maxSide);
const name = z.string().trim().min(1).max(120);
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
  kind: z.enum(kindNames.filter(kind => !['Image', 'Stroke'].includes(kind)))
});
const index = z.number().int().min(0).max(maxLayers - 1);
const definitions = {
  inspect_picture: {
    description: 'Read the active Canvas Workshop picture, including its revision, selected layers, and layer indexes (back to front). Call before changing a picture.',
    schema: z.strictObject({})
  },
  create_picture: {
    description: 'Create and activate a new editable illustration in Canvas Workshop. Supply a title, canvas size and background, and draw a complete composition with positioned shape and text layers ordered back to front. Keep existing pictures open.',
    schema: z.strictObject({
      title: name, width: dimension.int(), height: dimension.int(), background: color,
      layers: z.array(shape).max(maxLayers)
    })
  },
  edit_picture: {
    description: 'Apply one undoable batch to the active picture using the latest revision from inspect_picture. Operations run in order. Update and remove use the current zero-based layer index, so remove changes subsequent indexes. Add puts a layer on top.',
    schema: z.strictObject({
      revision: z.string().describe('Copy the exact revision string returned by inspect_picture.'),
      operations: z.array(z.discriminatedUnion('op', [
        z.strictObject({ op: z.literal('add'), layer: shape }),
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

function newLayer({ kind, ...values }) {
  return parseLayer({ ...values, Kind: Kind[kind] });
}

export function describePicture(project, revision, selection) {
  return {
    revision, width: project.Width, height: project.Height, background: project.Background, selection,
    namedLayers: project.NamedLayers,
    layers: project.Layers.map(({ Kind, Name, X, Y, Width, Height, Angle, Opacity, Visible, Color, Caption, FontSize, LayerId }, index) => ({
      index, kind: kindNames[Kind], Name, X, Y, Width, Height, Angle, Opacity, Visible, Color, LayerId,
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
    const project = parseProject({
      Width: input.width, Height: input.height, Background: input.background, Layers: input.layers.map(newLayer)
    });
    create(project, input.title);
    return `Created “${input.title}” with ${project.Layers.length} editable layers.`;
  }
  if (input.revision !== picture.revision) throw Error('The active picture changed. Read it again before editing.');
  edit(input.operations);
  return `Applied ${input.operations.length} edit(s) to the active picture.`;
}

export function applyPictureEdits(project, operations, activeLayerId) {
  const Layers = [...project.Layers];
  let Background = project.Background;
  for (const operation of operations) {
    if (operation.op === 'background') Background = operation.color;
    else if (operation.op === 'add') {
      const layer = namedLayer(project, activeLayerId);
      if (!layer.Visible || layer.Locked) throw Error('Select a visible, unlocked layer before adding objects.');
      Layers.push({ ...newLayer(operation.layer), LayerId: layer.Id });
    }
    else {
      const current = Layers[operation.index];
      if (!current) throw Error('A requested layer does not exist.');
      if (!canEditObject(project, current)) throw Error('A requested object is on a hidden or locked layer.');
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
  return parseProject({ ...project, Layers, Background });
}
