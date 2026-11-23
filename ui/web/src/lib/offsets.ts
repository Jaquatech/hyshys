// The Go engine reports match offsets in UTF-8 bytes; JavaScript strings index UTF-16 code units.

// Maps every UTF-8 byte offset of `text` to its UTF-16 index. Bytes inside a multi-byte character
// map to that character's start.
function byteToCharMap(text: string): Uint32Array {
  const totalBytes = new TextEncoder().encode(text).length;
  const map = new Uint32Array(totalBytes + 1);
  let bytePos = 0;
  let charPos = 0;
  for (const ch of text) {
    const cp = ch.codePointAt(0) ?? 0;
    const size = cp < 0x80 ? 1 : cp < 0x800 ? 2 : cp < 0x10000 ? 3 : 4;
    for (let i = 0; i < size; i++) map[bytePos + i] = charPos;
    bytePos += size;
    charPos += ch.length;
  }
  map[totalBytes] = charPos;
  return map;
}

// Returns the matches with start/end converted from UTF-8 byte offsets to JavaScript string indices.
// Offsets outside the text are clamped to 0 .. text.length. Input order is kept.
export function byteToCharOffsets<T extends { start: number; end: number }>(
  text: string,
  matches: readonly T[],
): T[] {
  if (matches.length === 0) return [];
  const map = byteToCharMap(text);
  const last = map.length - 1;
  const convert = (byte: number): number => {
    const clamped = Number.isFinite(byte) ? Math.min(Math.max(Math.trunc(byte), 0), last) : 0;
    return map[clamped];
  };
  return matches.map((m) => ({ ...m, start: convert(m.start), end: convert(m.end) }));
}
