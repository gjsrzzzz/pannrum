import { DomainError, type Json } from './types.ts';
export const utf8 = new TextEncoder();
export const text = new TextDecoder('utf-8', { fatal: true });
export const looseText = new TextDecoder();
export function bytes(value: string): Uint8Array { return utf8.encode(value); }
export function concat(...chunks: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0)); let pos = 0;
  for (const chunk of chunks) { out.set(chunk, pos); pos += chunk.length; } return out;
}
export function hex(value: Uint8Array): string { return Array.from(value, x => x.toString(16).padStart(2, '0')).join(''); }
export function unhex(value: string): Uint8Array {
  if (!/^(?:[\da-f]{2})+$/i.test(value)) throw new DomainError('invalid_hex', 'Invalid hexadecimal data.');
  return Uint8Array.from(value.match(/../g)!, x => parseInt(x, 16));
}
export async function hash(value: string | Uint8Array, algorithm: 'SHA-1' | 'SHA-256' = 'SHA-256'): Promise<string> {
  return hex(new Uint8Array(await crypto.subtle.digest(algorithm, typeof value === 'string' ? bytes(value) : value)));
}
export function base64(value: Uint8Array): string {
  let out = ''; for (let i = 0; i < value.length; i += 0x4000) out += String.fromCharCode(...value.subarray(i, i + 0x4000));
  return btoa(out);
}
export function unbase64(value: string, max = 24_000_000): Uint8Array {
  if (value.length > max * 1.4) throw new DomainError('too_large', 'Encoded data exceeds the import limit.', 413);
  try { return Uint8Array.from(atob(value), c => c.charCodeAt(0)); } catch { throw new DomainError('bad_base64', 'Invalid base64 data.'); }
}
export function stable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`;
  if (value !== null && typeof value === 'object') return `{${Object.keys(value).sort().map(k => `${JSON.stringify(k)}:${stable((value as Record<string, unknown>)[k])}`).join(',')}}`;
  return JSON.stringify(value) ?? 'null';
}
export function same(a: unknown, b: unknown): boolean { return stable(a) === stable(b); }
export function clone<T>(value: T): T { return structuredClone(value); }
export function id(): string { return crypto.randomUUID(); }
export function escapeXml(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
}
export function decodeXml(value: string): string {
  return value.replace(/&#(x[0-9a-f]+|\d+);|&(amp|lt|gt|quot|apos);/gi, (_, code: string | undefined, name: string) => {
    if (code) { const n = code.startsWith('x') ? parseInt(code.slice(1), 16) : Number(code); return n <= 0x10ffff ? String.fromCodePoint(n) : '\ufffd'; }
    return ({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" } as Record<string, string>)[name] ?? '';
  });
}
export function assert(condition: unknown, code: string, message: string, status = 400): asserts condition {
  if (!condition) throw new DomainError(code, message, status);
}
export function isRecord(value: unknown): value is Record<string, unknown> { return value !== null && typeof value === 'object' && !Array.isArray(value); }
export function safePath(path: string, allowBinary = false): string {
  assert(typeof path === 'string' && path.length <= 240 && !path.includes('\\') && !path.startsWith('/') && !/[\u0000-\u001f:]/.test(path), 'unsafe_path', 'Unsafe repository path.');
  const parts = path.split('/');
  assert(parts.every(p => !!p && p !== '.' && p !== '..' && !p.startsWith('.')), 'unsafe_path', 'Hidden files and path traversal are not allowed.');
  if (!allowBinary) assert(path.endsWith('.md'), 'not_markdown', 'Knowledge edits must be Markdown files.');
  return path;
}
export function safeUrl(value: string): string {
  assert(!/[\x00-\x20\x7f]/.test(value), 'unsafe_url', 'Share links must not contain whitespace or control characters.');
  const url = new URL(value); assert(url.protocol === 'https:' || (url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname)), 'unsafe_url', 'Only HTTPS links are permitted.');
  assert(!url.username && !url.password && value.length < 2000, 'unsafe_url', 'Invalid share URL.'); return url.toString();
}
export function normalized(value: string): string { return value.toLocaleLowerCase('en').replace(/[^\p{L}\p{N}]+/gu, ' ').trim(); }
export function jsonValue(value: unknown): Json { return JSON.parse(JSON.stringify(value ?? null)) as Json; }
export class Mutex {
  private tail: Promise<void> = Promise.resolve();
  async run<T>(action: () => Promise<T>): Promise<T> {
    const previous = this.tail; let release!: () => void; this.tail = new Promise<void>(r => { release = r; });
    await previous; try { return await action(); } finally { release(); }
  }
}
export async function compress(value: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([value]).stream().pipeThrough(new CompressionStream('deflate'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}
export async function decompress(value: Uint8Array, maximum = 50_000_000): Promise<Uint8Array> {
  const reader = new Blob([value]).stream().pipeThrough(new DecompressionStream('deflate')).getReader();
  const chunks: Uint8Array[] = []; let length = 0;
  try { for (;;) { const next = await reader.read(); if (next.done) break; length += next.value.length;
    assert(length <= maximum, 'too_large', 'Expanded data exceeds the safe limit.', 413); chunks.push(next.value); }
  } catch (error) { await reader.cancel().catch(() => {}); throw error; } return concat(...chunks);
}
