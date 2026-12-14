const prefix = '#drawing=';
const maxEncodedLength = 12000;
const maxDrawingBytes = 1024 * 1024;

export async function makeDrawingLink(workshopUrl, args) {
  const bytes = new TextEncoder().encode(JSON.stringify(args));
  if (bytes.length > maxDrawingBytes) return;
  const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream('gzip'));
  const compressed = new Uint8Array(await new Response(stream).arrayBuffer());
  if (compressed.length * 4 > maxEncodedLength * 3) return;
  const encoded = btoa(String.fromCharCode(...compressed)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
  return workshopUrl + prefix + encoded;
}

export async function readDrawingLink(hash) {
  if (!hash.startsWith(prefix)) return;
  const encoded = hash.slice(prefix.length);
  if (encoded.length > maxEncodedLength || !/^[A-Za-z0-9_-]+$/.test(encoded)) throw Error('Invalid Canvas Workshop drawing link.');
  const raw = atob(encoded.replaceAll('-', '+').replaceAll('_', '/'));
  const stream = new Blob([Uint8Array.from(raw, char => char.charCodeAt(0))]).stream().pipeThrough(new DecompressionStream('gzip'));
  const reader = stream.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let byteCount = 0;
  let json = '';
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) return JSON.parse(json + decoder.decode());
      byteCount += value.length;
      if (byteCount > maxDrawingBytes) throw Error('The drawing link is too large.');
      json += decoder.decode(value, { stream: true });
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
}
