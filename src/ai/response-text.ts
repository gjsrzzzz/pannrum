import { assert, isRecord } from '../core/util.ts';
export function responseText(payload: unknown): string {
  assert(isRecord(payload), 'provider_response', 'The AI returned an invalid response.', 502);
  if (typeof payload.output_text === 'string') return payload.output_text;
  const parts: string[] = [];
  for (const output of Array.isArray(payload.output) ? payload.output : []) if (isRecord(output)) {
    for (const part of Array.isArray(output.content) ? output.content : []) if (isRecord(part) && part.type === 'output_text' && typeof part.text === 'string') parts.push(part.text);
  }
  assert(parts.length, 'provider_response', 'The AI returned no usable text, or refused the request.', 502); return parts.join('');
}
