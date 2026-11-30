import { Inflate } from '../../vendor/inflate.mjs';
import { assert, bytes, concat, looseText, safePath } from '../core/util.ts';

export function crc32(value: Uint8Array): number {
  let crc = 0xffffffff; for (const byte of value) { crc ^= byte; for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0); } return (crc ^ 0xffffffff) >>> 0;
}
const u16 = (n: number): Uint8Array => { const b = new Uint8Array(2); new DataView(b.buffer).setUint16(0, n, true); return b; };
const u32 = (n: number): Uint8Array => { const b = new Uint8Array(4); new DataView(b.buffer).setUint32(0, n, true); return b; };
/** Standards-compliant stored ZIP. Images are already compressed; knowledge is small and bounded. */
export function writeZip(entries: Record<string, Uint8Array>, allowGit = false): Uint8Array {
  const locals: Uint8Array[] = [], central: Uint8Array[] = []; let offset = 0;
  assert(Object.keys(entries).length <= 10000, 'zip_count', 'Too many ZIP entries.');
  for (const [name, data] of Object.entries(entries)) {
    if (!allowGit) safePath(name, true);
    const encoded = bytes(name), crc = crc32(data);
    const local = concat(u32(0x04034b50), u16(20), u16(0x800), u16(0), u16(0), u16(33), u32(crc), u32(data.length), u32(data.length), u16(encoded.length), u16(0), encoded, data);
    central.push(concat(u32(0x02014b50), u16(20), u16(20), u16(0x800), u16(0), u16(0), u16(33), u32(crc), u32(data.length), u32(data.length), u16(encoded.length), u16(0), u16(0), u16(0), u16(0), u32(0), u32(offset), encoded));
    locals.push(local); offset += local.length;
  }
  const directory = concat(...central); return concat(...locals, directory, u32(0x06054b50), u16(0), u16(0), u16(central.length), u16(central.length), u32(directory.length), u32(offset), u16(0));
}
export interface ZipEntry { name: string; size: number; compressedSize: number; method: number; offset: number; crc: number }
export class SafeZip {
  readonly entries: ZipEntry[] = []; private readonly view: DataView;
  private readonly data: Uint8Array;
  private readonly maxExpanded: number;
  constructor(data: Uint8Array, maxExpanded = 48_000_000) {
    this.data = data;
    this.maxExpanded = maxExpanded;
    assert(data.length >= 22 && data.length <= 24_000_000, 'zip_size', 'ZIP/PPTX size must be below 24 MB.', 413); this.view = new DataView(data.buffer, data.byteOffset, data.byteLength);
    let end = -1;
    for (let p = data.length - 22; p >= Math.max(0, data.length - 65557); p--) if (this.view.getUint32(p, true) === 0x06054b50 && p + 22 + this.view.getUint16(p + 20, true) === data.length) { end = p; break; }
    assert(end >= 0, 'zip_directory', 'No valid ZIP directory was found.');
    assert(this.view.getUint16(end + 4, true) === 0 && this.view.getUint16(end + 6, true) === 0, 'zip_multidisk', 'Split ZIP archives are unsupported.');
    const count = this.view.getUint16(end + 10, true); let pos = this.view.getUint32(end + 16, true); const directorySize = this.view.getUint32(end + 12, true);
    assert(count <= 3000 && count !== 0xffff && pos + directorySize <= end, 'zip_limit', 'ZIP64, large directories, and corrupt archives are unsupported.');
    let expanded = 0; const names = new Set<string>();
    for (let i = 0; i < count; i++) {
      assert(pos + 46 <= end && this.view.getUint32(pos, true) === 0x02014b50, 'zip_corrupt', 'Corrupt ZIP directory.');
      const flags = this.view.getUint16(pos + 8, true), method = this.view.getUint16(pos + 10, true), crc = this.view.getUint32(pos + 16, true);
      const compressedSize = this.view.getUint32(pos + 20, true), size = this.view.getUint32(pos + 24, true), length = this.view.getUint16(pos + 28, true);
      const extra = this.view.getUint16(pos + 30, true), comment = this.view.getUint16(pos + 32, true), offset = this.view.getUint32(pos + 42, true);
      assert(pos + 46 + length + extra + comment <= end && !(flags & 1) && [0, 8].includes(method), 'zip_unsupported', 'Encrypted ZIPs and unsupported compression are not accepted.');
      const name = looseText.decode(data.subarray(pos + 46, pos + 46 + length));
      // OPC uses _rels/.rels and [Content_Types].xml; reject traversal, not these legitimate hidden parts.
      assert(!name.startsWith('/') && !name.includes('\\') && !/[\x00-\x1f:]/.test(name) && name.split('/').every(p => p !== '..' && p !== '.') && !names.has(name), 'zip_path', 'Unsafe or duplicate ZIP entry.'); names.add(name);
      expanded += size; assert(expanded <= maxExpanded && size <= 20_000_000, 'zip_bomb', 'Expanded ZIP content exceeds the safe limit.', 413);
      assert(offset + 30 <= data.length && compressedSize <= data.length, 'zip_corrupt', 'Corrupt ZIP entry offset.');
      this.entries.push({ name, size, compressedSize, method, offset, crc }); pos += 46 + length + extra + comment;
    }
  }
  has(name: string): boolean { return this.entries.some(e => e.name === name); }
  read(name: string, maxSize = this.maxExpanded): Uint8Array | undefined {
    const entry = this.entries.find(e => e.name === name); if (!entry) return undefined;
    assert(entry.size <= maxSize, 'zip_entry_size', 'ZIP entry exceeds its allowed size.', 413);
    const at = entry.offset; assert(this.view.getUint32(at, true) === 0x04034b50, 'zip_corrupt', 'Invalid local ZIP entry.');
    const length = this.view.getUint16(at + 26, true), extra = this.view.getUint16(at + 28, true), start = at + 30 + length + extra;
    assert(start + entry.compressedSize <= this.data.length && looseText.decode(this.data.subarray(at + 30, at + 30 + length)) === name, 'zip_corrupt', 'ZIP entry names or sizes disagree.');
    const compressed = this.data.subarray(start, start + entry.compressedSize); let out: Uint8Array;
    if (entry.method === 0) out = new Uint8Array(compressed);
    else {
      const chunks: Uint8Array[] = []; let total = 0; const inflater = new Inflate({ raw: true, chunkSize: 16384 });
      inflater.onData = chunk => { total += chunk.length; assert(total <= Math.min(entry.size, maxSize), 'zip_bomb', 'ZIP expanded beyond its declared limit.', 413); chunks.push(new Uint8Array(chunk)); };
      inflater.push(compressed, true); assert(!inflater.err, 'zip_inflate', 'Could not decompress this ZIP entry.'); out = concat(...chunks);
    }
    assert(out.length === entry.size && crc32(out) === entry.crc, 'zip_integrity', 'ZIP content failed its integrity check.'); return out;
  }
}
