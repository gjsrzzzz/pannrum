const END = 0xfffffffe;
const FREE = 0xffffffff;
const classes = new Set([
  '20d0b818fdb4d011a97e00a0c905410d', '21d0b818fdb4d011a97e00a0c905410d',
  '0068615654c1ce11855300aa00a1f95b', '5028722d4b8cd011a96f00a0c905410d'
]);
const viewOf = bytes => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
const invalid = () => Error('This MIX file contains an invalid or incomplete compound document.');

function summaryStream(buffer) {
  const bytes = new Uint8Array(buffer), head = new DataView(buffer);
  if (bytes.length < 512 || head.getUint32(0, false) !== 0xd0cf11e0 || head.getUint32(4, false) !== 0xa1b11ae1)
    throw invalid();
  const shift = head.getUint16(30, true);
  if (![9, 12].includes(shift) || head.getUint16(32, true) !== 6) throw invalid();
  const size = 2 ** shift, maxSectors = Math.floor(bytes.length / size) - 1;
  const sector = id => {
    if (id >= maxSectors) throw invalid();
    return bytes.subarray((id + 1) * size, (id + 2) * size);
  };
  const fatIds = [];
  for (let i = 76; i < 512; i += 4) if (head.getUint32(i, true) !== FREE) fatIds.push(head.getUint32(i, true));
  const fatCount = head.getUint32(44, true), difatCount = head.getUint32(72, true);
  if (fatCount > maxSectors || difatCount > maxSectors) throw invalid();
  let difat = head.getUint32(68, true);
  for (let i = 0; i < difatCount && fatIds.length < fatCount; i++) {
    const data = viewOf(sector(difat));
    for (let offset = 0; offset < size - 4; offset += 4) if (data.getUint32(offset, true) !== FREE) fatIds.push(data.getUint32(offset, true));
    difat = data.getUint32(size - 4, true);
  }
  if (fatIds.length < fatCount) throw invalid();
  const fat = fatIds.slice(0, fatCount).map(id => viewOf(sector(id)));
  const pointer = id => fat[Math.floor(id / (size / 4))]?.getUint32(id * 4 % size, true) ?? FREE;
  function chain(id, unit, get, next, limit, exact) {
    const output = new Uint8Array(limit), seen = new Set();
    let written = 0;
    while (id !== END && written < limit) {
      if (seen.has(id)) throw invalid();
      seen.add(id);
      const chunk = get(id);
      if (chunk.length < unit) throw invalid();
      output.set(chunk.subarray(0, Math.min(unit, limit - written)), written);
      written += Math.min(unit, limit - written);
      id = next(id);
    }
    if (written !== limit && exact || written === limit && !exact && id !== END) throw invalid();
    return output.subarray(0, written);
  }
  const directory = chain(head.getUint32(48, true), size, sector, pointer, Math.min(bytes.length, 16_777_216), false);
  const entry = (type, name) => {
    for (let offset = 0; offset + 128 <= directory.length; offset += 128) {
      const record = directory.subarray(offset, offset + 128), data = viewOf(record);
      const end = data.getUint16(64, true);
      if (record[66] !== type || end < 2 || end > 64) continue;
      if (!name || new TextDecoder('utf-16le').decode(record.subarray(0, end - 2)) === name)
        return { block: data.getUint32(116, true), size: data.getUint32(120, true),
          cls: Array.from(record.subarray(80, 96), byte => byte.toString(16).padStart(2, '0')).join('') };
    }
    throw invalid();
  };
  const root = entry(5);
  if (!classes.has(root.cls)) throw Error('This compound document is not a recognized PhotoDraw or Picture It! MIX version.');
  const summary = entry(2, '\u0005SummaryInformation');
  if (summary.size < 48 || summary.size > 8 * 1024 * 1024) throw invalid();
  if (summary.size >= head.getUint32(56, true)) return chain(summary.block, size, sector, pointer, summary.size, true);
  if (root.size > bytes.length) throw invalid();
  const smallStream = chain(root.block, size, sector, pointer, root.size, true);
  const smallFatLength = head.getUint32(64, true) * size;
  if (smallFatLength > bytes.length) throw invalid();
  const smallFat = viewOf(chain(head.getUint32(60, true), size, sector, pointer, smallFatLength, true));
  return chain(summary.block, 64, id => smallStream.subarray(id * 64, id * 64 + 64),
    id => smallFat.getUint32(id * 4, true), summary.size, true);
}

export function mixThumbnail(buffer) {
  try {
    const summary = summaryStream(buffer), data = viewOf(summary);
    if (data.getUint16(0, true) !== 0xfffe || !data.getUint32(24, true)) throw invalid();
    const start = data.getUint32(44, true), size = data.getUint32(start, true), count = data.getUint32(start + 4, true);
    if (start + size > summary.length || count > (size - 8) / 8) throw invalid();
    for (let i = 0; i < count; i++) {
      const property = start + 8 + i * 8;
      if (data.getUint32(property, true) !== 17) continue;
      const offset = start + data.getUint32(property + 4, true);
      const length = data.getUint32(offset + 4, true) - 8;
      if (data.getUint32(offset, true) !== 71 || data.getUint32(offset + 8, true) !== FREE || data.getUint32(offset + 12, true) !== 8)
        throw Error('The saved MIX thumbnail uses an unsupported format.');
      const dib = offset + 16, w = data.getInt32(dib + 4, true), h = Math.abs(data.getInt32(dib + 8, true));
      if (length < 40 || dib + length > start + size || data.getUint32(dib, true) !== 40 ||
          data.getUint16(dib + 12, true) !== 1 || data.getUint16(dib + 14, true) !== 24 || data.getUint32(dib + 16, true) ||
          w < 1 || h < 1 || w > 8192 || h > 8192 || w * h > 24_000_000 || Math.ceil(w * 3 / 4) * 4 * h > length - 40) throw invalid();
      const bmp = new Uint8Array(length + 14), header = viewOf(bmp);
      bmp.set([66, 77]); header.setUint32(2, bmp.length, true); header.setUint32(10, 54, true);
      bmp.set(summary.subarray(dib, dib + length), 14);
      return bmp;
    }
    throw Error('This MIX document has no saved thumbnail.');
  } catch (error) {
    if (error instanceof RangeError) throw invalid();
    throw error;
  }
}
