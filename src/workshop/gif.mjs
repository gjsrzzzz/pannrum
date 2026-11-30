// A fixed RGB palette makes export deterministic. Index 0 is reserved for alpha.
export function encodeGif(frames, width, height, fps, plays = 0) {
  const pixels = width * height, packed = Math.ceil(9 * (pixels + Math.ceil(pixels / 240) + 1) / 8);
  const bytes = new Uint8Array(1024 + frames.length * (packed + Math.ceil(packed / 255) + 32));
  let position = 0;
  const writeBytes = (...values) => { bytes.set(values, position); position += values.length; };
  const word = value => writeBytes(value & 255, value >>> 8 & 255);
  const ascii = value => { for (const char of value) bytes[position++] = char.charCodeAt(0); };
  ascii('GIF89a'); word(width); word(height); writeBytes(0xf7, 0, 0);
  writeBytes(0, 0, 0);
  for (let i = 0; i < 252; i++) writeBytes(
    Math.round(Math.floor(i / 42) * 255 / 5), Math.round(Math.floor(i / 6) % 7 * 255 / 6),
    Math.round(i % 6 * 255 / 5));
  writeBytes(0, 0, 0, 0, 0, 0, 0, 0, 0);
  if (plays !== 1) {
    writeBytes(0x21, 0xff, 11); ascii('NETSCAPE2.0');
    writeBytes(3, 1); word(plays ? plays - 1 : 0); writeBytes(0);
  }
  let frameNumber = 0;
  for (const frame of frames) {
    writeBytes(0x21, 0xf9, 4, 9); // Restore transparent background before each independent frame.
    word(Math.round((frameNumber + 1) * 100 / fps) - Math.round(frameNumber * 100 / fps));
    writeBytes(0, 0, 0x2c); word(0); word(0); word(width); word(height); writeBytes(0, 8);
    const data = new Uint8Array(packed);
    let bits = 0, bitCount = 0, length = 0;
    const write = code => {
      bits |= code << bitCount;
      bitCount += 9;
      while (bitCount >= 8) { data[length++] = bits & 255; bits >>>= 8; bitCount -= 8; }
    };
    // Reset before the code table requires 10-bit codes.
    for (let index = 0; index < frame.length; index += 4) {
      if (index % (240 * 4) === 0) write(256);
      write(frame[index + 3] < 128 ? 0 : 1 + Math.round(frame[index] * 5 / 255) * 42 +
        Math.round(frame[index + 1] * 6 / 255) * 6 + Math.round(frame[index + 2] * 5 / 255));
    }
    write(257);
    if (bitCount) data[length++] = bits & 255;
    for (let index = 0; index < length; index += 255) {
      const block = data.subarray(index, Math.min(length, index + 255));
      bytes[position++] = block.length;
      bytes.set(block, position);
      position += block.length;
    }
    writeBytes(0);
    frameNumber++;
  }
  writeBytes(0x3b);
  return new Blob([bytes.subarray(0, position)], { type: 'image/gif' });
}
