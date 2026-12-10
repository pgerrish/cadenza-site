// Cadenza library backup v1: a ZIP32 archive with one uncompressed UTF-8
// JSON entry. Keeping the format narrow bounds work and avoids extraction,
// dependencies, and decompression bombs. Schema validation is a separate step.
export const MAX_LIBRARY_BYTES = 64 * 1024 * 1024;

const name = new TextEncoder().encode("cadenza-library.json");
const localLength = 30 + name.length;
const centralLength = 46 + name.length;
const endLength = 22;
const overhead = localLength + centralLength + endLength;
const utf8Flag = 0x0800;
const dosDate = 0x0021; // 1980-01-01 (fixed for deterministic output)
const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", {fatal: true, ignoreBOM: true});
const crcTable = Uint32Array.from({length: 256}, (_, i) => {
  for (let j = 0; j < 8; j++) i = (i >>> 1) ^ ((i & 1) ? 0xedb88320 : 0);
  return i >>> 0;
});

function crc32(bytes) {
  let crc = 0xffffffff;
  for (const b of bytes) crc = (crc >>> 8) ^ crcTable[(crc ^ b) & 255];
  return (crc ^ 0xffffffff) >>> 0;
}
function tooLarge() {
  return new Error("This library backup exceeds the 64 MiB limit.");
}
function invalid() {
  return new Error("This isn’t a valid Cadenza library backup ZIP.");
}
function header(length, signature) {
  const bytes = new Uint8Array(length);
  const view = new DataView(bytes.buffer);
  view.setUint32(0, signature, true);
  return {bytes, view};
}
function fitsUtf8(value) {
  if (value.length > MAX_LIBRARY_BYTES) return false;
  if (value.length * 3 <= MAX_LIBRARY_BYTES) return true;
  // Check exact width without allocating an oversized UTF-8 byte array.
  let size = 0;
  for (const char of value) {
    const cp = char.codePointAt(0);
    size += cp < 0x80 ? 1 : cp < 0x800 ? 2 : cp <= 0xffff ? 3 : 4;
    if (size > MAX_LIBRARY_BYTES) return false;
  }
  return true;
}

export async function encodeLibraryZip(value) {
  const json = JSON.stringify(value);
  if (typeof json !== "string") throw new Error("No library data to export.");
  if (!fitsUtf8(json)) throw tooLarge();
  const bytes = encoder.encode(json);
  const size = bytes.length;
  const crc = crc32(bytes);

  const local = header(localLength, 0x04034b50);
  local.view.setUint16(4, 10, true); // STORE needs ZIP 1.0.
  local.view.setUint16(6, utf8Flag, true);
  local.view.setUint16(12, dosDate, true);
  local.view.setUint32(14, crc, true);
  local.view.setUint32(18, size, true);
  local.view.setUint32(22, size, true);
  local.view.setUint16(26, name.length, true);
  local.bytes.set(name, 30);

  const central = header(centralLength, 0x02014b50);
  central.view.setUint16(4, 20, true);
  central.view.setUint16(6, 10, true);
  central.view.setUint16(8, utf8Flag, true);
  central.view.setUint16(14, dosDate, true);
  central.view.setUint32(16, crc, true);
  central.view.setUint32(20, size, true);
  central.view.setUint32(24, size, true);
  central.view.setUint16(28, name.length, true);
  central.bytes.set(name, 46);

  const end = header(endLength, 0x06054b50);
  end.view.setUint16(8, 1, true);
  end.view.setUint16(10, 1, true);
  end.view.setUint32(12, centralLength, true);
  end.view.setUint32(16, localLength + size, true);
  return new Blob([local.bytes, bytes, central.bytes, end.bytes], {type: "application/zip"});
}

export async function decodeLibraryZip(blob) {
  if (!(blob instanceof Blob) || blob.size <= overhead) throw invalid();
  if (blob.size > MAX_LIBRARY_BYTES + overhead) throw tooLarge();
  const buffer = await blob.arrayBuffer();
  if (buffer.byteLength !== blob.size) throw invalid();
  const bytes = new Uint8Array(buffer);
  const view = new DataView(buffer);
  const n = (offset) => view.getUint16(offset, true);
  const u = (offset) => view.getUint32(offset, true);
  const namedAt = (offset) => name.every((b, i) => b === bytes[offset + i]);

  // Fixed-size metadata at both ends, with no trailing or hidden entries.
  // All offsets below are derived from the already-bounded total file size.
  const end = bytes.length - endLength;
  const central = end - centralLength;
  const size = central - localLength;
  if (u(end) !== 0x06054b50 || n(end + 4) !== 0 || n(end + 6) !== 0 ||
      n(end + 8) !== 1 || n(end + 10) !== 1 || n(end + 20) !== 0 ||
      u(end + 12) !== centralLength || u(end + 16) !== central) throw invalid();

  if (u(central) !== 0x02014b50 || u(0) !== 0x04034b50 ||
      n(central + 28) !== name.length || n(central + 30) !== 0 || n(central + 32) !== 0 ||
      n(central + 34) !== 0 || u(central + 42) !== 0 || !namedAt(central + 46) ||
      n(26) !== name.length || n(28) !== 0 || !namedAt(30)) throw invalid();

  const flags = n(6);
  if ((flags & ~utf8Flag) !== 0 || n(central + 8) !== flags || n(8) !== 0 || n(central + 10) !== 0)
    throw new Error("This ZIP uses an unsupported backup format. Choose the original ZIP exported by Cadenza.");
  const crc = u(14);
  if (u(central + 16) !== crc || u(18) !== size || u(22) !== size ||
      u(central + 20) !== size || u(central + 24) !== size) throw invalid();
  const payload = bytes.subarray(localLength, central);
  if (crc32(payload) !== crc) throw new Error("This Cadenza backup ZIP is damaged (checksum mismatch).");
  try {
    return JSON.parse(decoder.decode(payload));
  } catch {
    throw new Error("This Cadenza backup ZIP does not contain valid UTF-8 JSON.");
  }
}
