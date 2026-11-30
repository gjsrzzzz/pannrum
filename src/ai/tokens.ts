import type { QueryEstimate, QueryMetrics } from '../core/types.ts';
import { isRecord } from '../core/util.ts';

/** Local text heuristic, deliberately not a tokenizer or a billable token count. */
export const estimateTextTokens = (text: string): number => Math.ceil(new TextEncoder().encode(text).length / 4);
export function estimateRequest(request: { input: unknown; text: unknown }, outputText = ''): QueryEstimate {
  let images = false;
  const text = JSON.stringify({ input: request.input, text: request.text }, (_key, value) => { if (isRecord(value) && value.type === 'input_image') { images = true; return { type: 'input_image' }; } return value; });
  const input = estimateTextTokens(text);
  return { estimatedInputTokens: input, estimatedOutputTokens: outputText ? estimateTextTokens(outputText) : Math.min(8000, Math.max(500, Math.round(input / 3))), ...(images ? { imageTokensExcluded: true } : {}) };
}
export function providerUsage(payload: Record<string, unknown>): Partial<QueryMetrics> {
  const usage = isRecord(payload.usage) ? payload.usage : {};
  const finite = (value: unknown): number | undefined => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : undefined;
  const inputTokens = finite(usage.input_tokens), outputTokens = finite(usage.output_tokens);
  const reasoningTokens = finite(isRecord(usage.output_tokens_details) ? usage.output_tokens_details.reasoning_tokens : undefined);
  const cachedInputTokens = finite(isRecord(usage.input_tokens_details) ? usage.input_tokens_details.cached_tokens : undefined);
  return { ...(inputTokens !== undefined ? { inputTokens } : {}), ...(outputTokens !== undefined ? { outputTokens } : {}), ...(reasoningTokens !== undefined ? { reasoningTokens } : {}), ...(cachedInputTokens !== undefined ? { cachedInputTokens } : {}) };
}
