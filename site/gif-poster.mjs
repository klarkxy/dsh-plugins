// Pure-Node.js GIF87a/GIF89a first-frame decoder and PNG encoder.
// Extracts a static PNG poster from an animated GIF without external binaries.
import { deflateSync } from "node:zlib";

const GIF_EXT = /\.gif$/i;

export function isGifPath(path) {
  return typeof path === "string" && GIF_EXT.test(path);
}

export function posterPathFor(gifPath) {
  return String(gifPath).replace(GIF_EXT, ".poster.png");
}

// Precomputed IEEE 802.3 CRC-32 table for PNG chunks.
const CRC_TABLE = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) {
    c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
  }
  CRC_TABLE[n] = c >>> 0;
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const typeBuf = Buffer.from(type, "ascii");
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcInput = Buffer.concat([typeBuf, data]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([lenBuf, crcInput, crcBuf]);
}

function encodePngRgba(width, height, rgba) {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0; // deflate
  ihdr[11] = 0; // adaptive filter
  ihdr[12] = 0; // non-interlaced

  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    const rowOut = y * (stride + 1);
    raw[rowOut] = 0; // filter type None
    rgba.copy(raw, rowOut + 1, y * stride, (y + 1) * stride);
  }
  const idat = deflateSync(raw, { level: 6 });
  return Buffer.concat([
    signature,
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", idat),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

function readSubBlocks(buf, offset) {
  const chunks = [];
  let pos = offset;
  while (pos < buf.length) {
    const size = buf[pos++];
    if (size === 0) break;
    const end = Math.min(pos + size, buf.length);
    chunks.push(buf.subarray(pos, end));
    pos = end;
  }
  return { data: Buffer.concat(chunks), nextOffset: pos };
}

function lzwDecode(minCodeSize, data, pixelCount) {
  const clearCode = 1 << minCodeSize;
  const eoiCode = clearCode + 1;
  const out = new Uint8Array(pixelCount);
  let outPos = 0;

  const prefix = new Int32Array(4096);
  const suffix = new Uint8Array(4096);
  const stack = new Uint8Array(4096);

  let codeSize = minCodeSize + 1;
  let codeMask = (1 << codeSize) - 1;
  let nextCode = eoiCode + 1;
  let prevCode = -1;
  let firstChar = 0;

  let bitBuf = 0;
  let bitCount = 0;
  let bytePos = 0;

  const reset = () => {
    codeSize = minCodeSize + 1;
    codeMask = (1 << codeSize) - 1;
    nextCode = eoiCode + 1;
    prevCode = -1;
  };

  while (outPos < pixelCount) {
    while (bitCount < codeSize) {
      if (bytePos >= data.length) return out;
      bitBuf |= data[bytePos++] << bitCount;
      bitCount += 8;
    }
    const code = bitBuf & codeMask;
    bitBuf >>>= codeSize;
    bitCount -= codeSize;

    if (code === clearCode) {
      reset();
      continue;
    }
    if (code === eoiCode) break;

    if (prevCode === -1) {
      if (code >= clearCode) break;
      out[outPos++] = code;
      prevCode = code;
      firstChar = code;
      continue;
    }

    let inCode = code;
    let sp = 0;
    if (inCode >= nextCode) {
      if (inCode > nextCode) break;
      stack[sp++] = firstChar;
      inCode = prevCode;
    }
    while (inCode >= clearCode) {
      stack[sp++] = suffix[inCode];
      inCode = prefix[inCode];
      if (sp >= 4096) break;
    }
    firstChar = inCode & 0xff;
    stack[sp++] = firstChar;

    while (sp > 0 && outPos < pixelCount) {
      out[outPos++] = stack[--sp];
    }

    if (nextCode < 4096) {
      prefix[nextCode] = prevCode;
      suffix[nextCode] = firstChar;
      nextCode++;
      if (nextCode === (1 << codeSize) && codeSize < 12) {
        codeSize++;
        codeMask = (1 << codeSize) - 1;
      }
    }
    prevCode = code;
  }

  return out;
}

/**
 * Decode the first frame of a GIF87a/GIF89a Buffer and return a static PNG Buffer.
 */
export function extractGifPosterPng(input) {
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(input);
  if (buf.length < 14) throw new Error("Invalid GIF: buffer too small");
  const header = buf.subarray(0, 6).toString("ascii");
  if (header !== "GIF87a" && header !== "GIF89a") {
    throw new Error(`Invalid GIF header: ${header}`);
  }

  const canvasWidth = buf.readUInt16LE(6);
  const canvasHeight = buf.readUInt16LE(8);
  if (canvasWidth === 0 || canvasHeight === 0) {
    throw new Error("Invalid GIF: zero canvas dimensions");
  }

  const packed = buf[10];
  const hasGct = (packed & 0x80) !== 0;
  const gctSize = hasGct ? 1 << ((packed & 0x07) + 1) : 0;
  const bgIndex = buf[11];

  let pos = 13;
  let gct = null;
  if (hasGct) {
    const gctBytes = gctSize * 3;
    if (pos + gctBytes > buf.length) throw new Error("Invalid GIF: truncated Global Color Table");
    gct = buf.subarray(pos, pos + gctBytes);
    pos += gctBytes;
  }

  let hasTransparency = false;
  let transparentIndex = -1;

  while (pos < buf.length) {
    const blockId = buf[pos++];
    if (blockId === 0x3b) break; // Trailer
    if (blockId === 0x21) {
      // Extension block
      if (pos >= buf.length) break;
      const label = buf[pos++];
      if (label === 0xf9) {
        // Graphic Control Extension
        const blockSize = buf[pos++];
        if (blockSize >= 4 && pos + blockSize <= buf.length) {
          const gcePacked = buf[pos];
          hasTransparency = (gcePacked & 0x01) !== 0;
          transparentIndex = buf[pos + 3];
        }
        pos += blockSize;
        // Skip terminator
        if (pos < buf.length && buf[pos] === 0) pos++;
      } else {
        const skipped = readSubBlocks(buf, pos);
        pos = skipped.nextOffset;
      }
      continue;
    }
    if (blockId === 0x2c) {
      // First Image Descriptor
      if (pos + 9 > buf.length) throw new Error("Invalid GIF: truncated Image Descriptor");
      const left = buf.readUInt16LE(pos);
      const top = buf.readUInt16LE(pos + 2);
      const width = buf.readUInt16LE(pos + 4);
      const height = buf.readUInt16LE(pos + 6);
      const imgPacked = buf[pos + 8];
      pos += 9;

      const hasLct = (imgPacked & 0x80) !== 0;
      const interlaced = (imgPacked & 0x40) !== 0;
      const lctSize = hasLct ? 1 << ((imgPacked & 0x07) + 1) : 0;

      let palette = gct;
      if (hasLct) {
        const lctBytes = lctSize * 3;
        if (pos + lctBytes > buf.length) throw new Error("Invalid GIF: truncated Local Color Table");
        palette = buf.subarray(pos, pos + lctBytes);
        pos += lctBytes;
      }
      if (!palette) throw new Error("Invalid GIF: missing color table");

      if (pos >= buf.length) throw new Error("Invalid GIF: missing LZW minimum code size");
      const minCodeSize = buf[pos++];
      if (minCodeSize < 2 || minCodeSize > 11) {
        throw new Error(`Invalid GIF: unsupported LZW minimum code size ${minCodeSize}`);
      }
      const { data } = readSubBlocks(buf, pos);
      const indices = lzwDecode(minCodeSize, data, width * height);

      const rgba = Buffer.alloc(canvasWidth * canvasHeight * 4);
      // Fill canvas with GCT background color if available and opaque.
      if (gct && bgIndex * 3 + 2 < gct.length && !(hasTransparency && bgIndex === transparentIndex)) {
        const br = gct[bgIndex * 3];
        const bg = gct[bgIndex * 3 + 1];
        const bb = gct[bgIndex * 3 + 2];
        for (let i = 0; i < rgba.length; i += 4) {
          rgba[i] = br;
          rgba[i + 1] = bg;
          rgba[i + 2] = bb;
          rgba[i + 3] = 255;
        }
      }

      const rowOrder = [];
      if (interlaced) {
        for (const [start, step] of [[0, 8], [4, 8], [2, 4], [1, 2]]) {
          for (let y = start; y < height; y += step) rowOrder.push(y);
        }
      }

      for (let srcY = 0; srcY < height; srcY++) {
        const dstY = top + (interlaced ? rowOrder[srcY] : srcY);
        if (dstY < 0 || dstY >= canvasHeight) continue;
        for (let srcX = 0; srcX < width; srcX++) {
          const dstX = left + srcX;
          if (dstX < 0 || dstX >= canvasWidth) continue;
          const colorIdx = indices[srcY * width + srcX];
          if (hasTransparency && colorIdx === transparentIndex) continue;
          const pOff = colorIdx * 3;
          if (pOff + 2 >= palette.length) continue;
          const outOff = (dstY * canvasWidth + dstX) * 4;
          rgba[outOff] = palette[pOff];
          rgba[outOff + 1] = palette[pOff + 1];
          rgba[outOff + 2] = palette[pOff + 2];
          rgba[outOff + 3] = 255;
        }
      }

      return encodePngRgba(canvasWidth, canvasHeight, rgba);
    }
    throw new Error(`Invalid GIF: unexpected block 0x${blockId.toString(16)}`);
  }

  throw new Error("Invalid GIF: no image frame found");
}

export function tryExtractGifPosterPng(input) {
  try {
    return extractGifPosterPng(input);
  } catch {
    return null;
  }
}

/**
 * Ensure every valid .gif entry in an assets map ({ [relPath]: base64 }) has a sibling .poster.png entry.
 */
export function ensureGifPosters(assets) {
  if (!assets || typeof assets !== "object") return assets;
  for (const [relPath, base64] of Object.entries(assets)) {
    if (!isGifPath(relPath) || typeof base64 !== "string") continue;
    const posterPath = posterPathFor(relPath);
    if (assets[posterPath]) continue;
    const png = tryExtractGifPosterPng(Buffer.from(base64, "base64"));
    if (png) assets[posterPath] = png.toString("base64");
  }
  return assets;
}
