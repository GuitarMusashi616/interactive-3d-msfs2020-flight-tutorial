import fs from 'node:fs';
import { Texture2DDecoder } from 'texture2ddecoder.js';
/**
 * DDS (BC1 / BC2 (DXT3) / BC3 / BC4 / BC5 / signed BC5 / BC7) decoding for setup-assets.
 */
const FOURCC = (s) => s.charCodeAt(0) | (s.charCodeAt(1) << 8) | (s.charCodeAt(2) << 16) | (s.charCodeAt(3) << 24);

export function parseDds(buf) {
  if (buf.readUInt32LE(0) !== 0x20534444) throw new Error('not a DDS file');
  const height = buf.readUInt32LE(12);
  const width = buf.readUInt32LE(16);
  const mips = Math.max(1, buf.readUInt32LE(28));
  const fourcc = buf.readUInt32LE(84);
  let offset = 128;
  let format;
  if (fourcc === FOURCC('DX10')) {
    const dxgi = buf.readUInt32LE(128);
    offset = 148;
    format = { 71: 'BC1', 72: 'BC1', 74: 'BC2', 75: 'BC2', 77: 'BC3', 78: 'BC3', 80: 'BC4', 83: 'BC5', 84: 'BC5S', 98: 'BC7', 99: 'BC7' }[dxgi] || `DXGI_${dxgi}`;
  } else {
    format = { [FOURCC('DXT1')]: 'BC1', [FOURCC('DXT3')]: 'BC2', [FOURCC('DXT5')]: 'BC3', [FOURCC('ATI1')]: 'BC4', [FOURCC('BC4U')]: 'BC4',
      [FOURCC('ATI2')]: 'BC5', [FOURCC('BC5U')]: 'BC5', [FOURCC('BC5S')]: 'BC5S' }[fourcc] ||
      buf.toString('latin1', 84, 88);
  }
  return { width, height, mips, format, offset };
}

const blockBytes = (fmt) => (fmt === 'BC1' || fmt === 'BC4' ? 8 : 16);

/** Pick the largest mip level whose size is ≤ maxSize and return its compressed bytes. */
function selectMip(buf, dds, maxSize) {
  const bb = blockBytes(dds.format);
  let off = dds.offset;
  let w = dds.width;
  let h = dds.height;
  for (let level = 0; level < dds.mips; level++) {
    const size = Math.max(1, Math.ceil(w / 4)) * Math.max(1, Math.ceil(h / 4)) * bb;
    if ((w <= maxSize && h <= maxSize) || level === dds.mips - 1) {
      return { data: new Uint8Array(buf.buffer, buf.byteOffset + off, size), w, h };
    }
    off += size;
    w = Math.max(1, w >> 1);
    h = Math.max(1, h >> 1);
  }
  throw new Error('no mip');
}

/** BC2 (DXT3): explicit 4-bit alpha + a four-colour BC1 block, decoded in JavaScript (RGBA). */
function decodeBc2(data, w, h) {
  const out = new Uint8Array(w * h * 4);
  const bw = Math.max(1, Math.ceil(w / 4));
  const c = [[0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0]];
  const rgb = (v, o) => { o[0] = ((v >> 11) & 31) * 255 / 31; o[1] = ((v >> 5) & 63) * 255 / 63; o[2] = (v & 31) * 255 / 31; };
  for (let by = 0; by < Math.ceil(h / 4); by++)
    for (let bx = 0; bx < bw; bx++) {
      const o = (by * bw + bx) * 16;
      if (o + 16 > data.length) continue;
      rgb(data[o + 8] | (data[o + 9] << 8), c[0]);
      rgb(data[o + 10] | (data[o + 11] << 8), c[1]);
      for (let k = 0; k < 3; k++) {
        c[2][k] = (2 * c[0][k] + c[1][k]) / 3;
        c[3][k] = (c[0][k] + 2 * c[1][k]) / 3;
      }
      const idx = data[o + 12] | (data[o + 13] << 8) | (data[o + 14] << 16) | (data[o + 15] << 24);
      for (let i = 0; i < 16; i++) {
        const x = bx * 4 + (i & 3), y = by * 4 + (i >> 2);
        if (x >= w || y >= h) continue;
        const p = (y * w + x) * 4;
        const col = c[(idx >>> (2 * i)) & 3];
        out[p] = col[0]; out[p + 1] = col[1]; out[p + 2] = col[2];
        const a = (data[o + (i >> 1)] >> ((i & 1) * 4)) & 15;
        out[p + 3] = a * 17;
      }
    }
  return out;
}

/** Signed BC5 (BC5_SNORM) → tangent-space normal map RGBA, with green flipped (DirectX → OpenGL/glTF). */
function decodeBc5Signed(data, w, h) {
  const out = new Uint8Array(w * h * 4);
  const bw = Math.ceil(w / 4);
  const bh = Math.ceil(h / 4);
  const ch = new Float32Array(16 * 2);
  const pal = new Float32Array(8);
  for (let by = 0; by < bh; by++) {
    for (let bx = 0; bx < bw; bx++) {
      const base = (by * bw + bx) * 16;
      for (let c = 0; c < 2; c++) {
        const o = base + c * 8;
        const r0 = (data[o] << 24) >> 24; // signed int8
        const r1 = (data[o + 1] << 24) >> 24;
        const a = Math.max(-127, r0) / 127;
        const b = Math.max(-127, r1) / 127;
        pal[0] = a;
        pal[1] = b;
        if (r0 > r1) for (let i = 1; i < 7; i++) pal[i + 1] = ((7 - i) * a + i * b) / 7;
        else {
          for (let i = 1; i < 5; i++) pal[i + 1] = ((5 - i) * a + i * b) / 5;
          pal[6] = -1;
          pal[7] = 1;
        }
        // 48 bits of 3-bit indices
        // (two 24-bit halves of 8 indices each: no BigInt, which made 4K maps slow)
        const lo = data[o + 2] | (data[o + 3] << 8) | (data[o + 4] << 16);
        const hi = data[o + 5] | (data[o + 6] << 8) | (data[o + 7] << 16);
        for (let p = 0; p < 8; p++) ch[p * 2 + c] = pal[(lo >> (3 * p)) & 7];
        for (let p = 0; p < 8; p++) ch[(p + 8) * 2 + c] = pal[(hi >> (3 * p)) & 7];
      }
      for (let p = 0; p < 16; p++) {
        const x = bx * 4 + (p & 3);
        const y = by * 4 + (p >> 2);
        if (x >= w || y >= h) continue;
        const nx = ch[p * 2];
        const ny = -ch[p * 2 + 1];
        const nz = Math.sqrt(Math.max(0, 1 - nx * nx - ny * ny));
        const i = (y * w + x) * 4;
        out[i] = Math.round((nx * 0.5 + 0.5) * 255);
        out[i + 1] = Math.round((ny * 0.5 + 0.5) * 255);
        out[i + 2] = Math.round((nz * 0.5 + 0.5) * 255);
        out[i + 3] = 255;
      }
    }
  }
  return out;
}

const bgraToRgba = (px) => {
  for (let i = 0; i < px.length; i += 4) {
    const b = px[i];
    px[i] = px[i + 2];
    px[i + 2] = b;
  }
  return px;
};

/** Decodes a DDS file's largest mip level of at most `maxSize` pixels a side to RGBA8. */
export async function decodeDds(file, maxSize) {
  const buf = fs.readFileSync(file);
  const dds = parseDds(buf);
  const { data, w, h } = selectMip(buf, dds, maxSize);
  const wasm = { BC1: 'decodeBc1', BC3: 'decodeBc3', BC4: 'decodeBc4', BC5: 'decodeBc5', BC7: 'decodeBc7' }[dds.format];
  let rgba;
  if (dds.format === 'BC5S') rgba = decodeBc5Signed(data, w, h);
  else if (dds.format === 'BC2') rgba = decodeBc2(data, w, h);
  else if (!wasm) throw new Error(`unsupported DDS format ${dds.format}`);
  else {
    // Decode in strips of block rows: a texture without mipmaps (e.g. 4096² with a single level)
    // would need more memory than the decoder's WebAssembly heap has in one go.
    rgba = new Uint8Array(w * h * 4);
    const rowBytes = Math.max(1, Math.ceil(w / 4)) * blockBytes(dds.format);
    const stripRows = Math.max(4, Math.floor(1048576 / Math.max(1, w)) & ~3);
    for (let y = 0; y < h; y += stripRows) {
      const sh = Math.min(stripRows, h - y);
      const part = data.subarray((y / 4) * rowBytes, (y / 4) * rowBytes + Math.ceil(sh / 4) * rowBytes);
      const px = bgraToRgba(await Texture2DDecoder[wasm](part, w, Math.ceil(sh / 4) * 4));
      rgba.set(px.subarray(0, w * sh * 4), y * w * 4);
    }
  }
  return { rgba: Buffer.from(rgba.buffer, rgba.byteOffset, rgba.byteLength), w, h, dds };
}


/** Size and format of a DDS file, from its header alone. */
export function ddsInfo(file) {
  const fd = fs.openSync(file, 'r');
  try {
    const head = Buffer.alloc(148);
    fs.readSync(fd, head, 0, 148, 0);
    return parseDds(head);
  } finally {
    fs.closeSync(fd);
  }
}
