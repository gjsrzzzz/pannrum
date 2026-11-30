import { DomainError } from '../core/types.ts';
import { assert, concat, id, isRecord } from '../core/util.ts';
export const json = (value: unknown, status = 200): Response => new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } });
export async function readLimited(request: Request, maximum: number): Promise<Uint8Array> {
  const declared = Number(request.headers.get('content-length') ?? 0); assert(declared <= maximum, 'too_large', 'The request exceeds the size limit.', 413);
  const reader = request.body?.getReader(); if (!reader) return new Uint8Array(); const chunks: Uint8Array[] = []; let total = 0;
  try { for (;;) { const { value, done } = await reader.read(); if (done) break; total += value.length; assert(total <= maximum, 'too_large', 'The request exceeds the size limit.', 413); chunks.push(value); } }
  catch (error) { await reader.cancel().catch(() => {}); throw error; } return concat(...chunks);
}
export async function readJson(request: Request, maximum = 5_000_000): Promise<Record<string, unknown>> {
  assert(request.headers.get('content-type')?.split(';')[0] === 'application/json', 'content_type', 'Expected application/json.', 415);
  const value: unknown = JSON.parse(new TextDecoder().decode(await readLimited(request, maximum))); assert(isRecord(value), 'json_object', 'Expected a JSON object.'); return value;
}
export function errorResponse(error: unknown): Response {
  const status = error instanceof DomainError ? error.status : error instanceof SyntaxError ? 400 : 500;
  return json({ error: error instanceof DomainError ? error.code : 'request_failed', message: error instanceof Error ? error.message.slice(0, 500) : 'The operation failed. No unvalidated changes were committed.', traceId: id() }, status);
}
export function checkOrigin(request: Request): void {
  if (['GET', 'HEAD', 'OPTIONS'].includes(request.method)) return;
  const origin = request.headers.get('Origin'); assert(!origin || origin === new URL(request.url).origin, 'origin', 'Cross-origin changes are not allowed.', 403);
  assert(request.headers.get('Sec-Fetch-Site') !== 'cross-site', 'origin', 'Cross-site changes are not allowed.', 403);
}
