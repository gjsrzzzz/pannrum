import { z } from 'zod';

const reasons = {
  invalid_arguments: ['validation', 'Some request fields were invalid. Correct the fields and try again.'],
  invalid_drawing: ['preparation', 'Canvas Workshop could not build the requested drawing.'],
  missing_destination: ['delivery', 'ChatGPT did not provide a destination. Open the existing picture and try again.'],
  unavailable: ['delivery', 'The open picture could not be reached.'],
  refused: ['delivery', 'The open picture declined the addition. Check its active layer and finish any edit.'],
  editor_busy: ['delivery', 'Canvas Workshop is finishing another operation. Try again when it completes.'],
  gesture_active: ['delivery', 'Release the drawing handle or finish your stroke before adding artwork.'],
  dialog_open: ['delivery', 'Finish or close the open editor dialog before adding artwork.'],
  picture_changed: ['delivery', 'The destination picture changed. Ask again with that picture open.'],
  unconfirmed: ['delivery', 'The picture did not confirm the addition. Check it before trying again.'],
  host_rejected: ['card', 'ChatGPT reported that the drawing request failed.'],
  missing_result: ['card', 'ChatGPT did not deliver the drawing data to this card.'],
  invalid_result: ['card', 'The card received drawing data that Canvas Workshop could not open.'],
  connection_failed: ['connection', 'The card could not establish a connection to ChatGPT.']
};
export const cardDiagnosticCodes = ['host_rejected', 'missing_result', 'invalid_result', 'connection_failed'];
export const appendWaitCodes = ['editor_busy', 'gesture_active', 'dialog_open'];
export const appendRefusalCodes = [...appendWaitCodes, 'picture_changed'];

const allowedField = /^(?:\d{1,3}|title|width|height|background|namedLayers|layers|rapidText|destination|position|kind|Name|X|Y|x|y|Width|Height|Color|Caption|Angle|Opacity|Visible|Appearance|Typography|FontSize|layerName|GradientColor|GradientAngle|OutlineColor|OutlineWidth|Font|Bold|Italic|Alignment)$/;
const issueCode = z.enum(['invalid_type', 'too_big', 'too_small', 'invalid_format', 'not_multiple_of',
  'unrecognized_keys', 'invalid_union', 'invalid_key', 'invalid_element', 'invalid_value', 'custom']);

export const diagnosticSchema = z.strictObject({
  reference: z.uuid(),
  tool: z.enum(['create_picture', 'append_to_picture', 'open_canvas_workshop']),
  code: z.enum(Object.keys(reasons)),
  stage: z.enum(['validation', 'preparation', 'delivery', 'card', 'connection']),
  revision: z.string().regex(/^[a-f0-9]{16}$/),
  timestamp: z.iso.datetime(),
  field: z.string().max(100).refine(value => value.split('.').every(part => allowedField.test(part))).optional(),
  issue: issueCode.optional()
}).refine(item => item.stage === reasons[item.code][0]);

export const diagnosticMessage = item => reasons[item.code][1];

export function diagnosticFor(tool, code, revision, { reference = crypto.randomUUID(), error } = {}) {
  const issue = error?.cause?.issues?.[0] ?? error?.issues?.[0];
  const field = issue?.path?.length && issue.path.every(part => allowedField.test(String(part))) ? issue.path.join('.') : undefined;
  const issueName = issueCode.safeParse(issue?.code);
  return {
    reference, tool, code, stage: reasons[code][0], revision, timestamp: new Date().toISOString(),
    ...(field && { field }), ...(issueName.success && { issue: issueName.data })
  };
}

const detailsPrefix = '#request-details=';
export function diagnosticLink(workshopUrl, diagnostic) {
  return workshopUrl + detailsPrefix + encodeURIComponent(JSON.stringify(diagnostic));
}

export function readDiagnosticLink(hash) {
  if (!hash.startsWith(detailsPrefix) || hash.length > 1200) return;
  return diagnosticSchema.parse(JSON.parse(decodeURIComponent(hash.slice(detailsPrefix.length))));
}
