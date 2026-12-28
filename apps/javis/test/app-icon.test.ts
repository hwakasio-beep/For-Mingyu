import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { inflateSync } from 'node:zlib';

const ICON_URL = new URL('../public/icon.png', import.meta.url);

interface DecodedPng {
  width: number;
  height: number;
  /** RGBA pixels, 4 bytes per pixel, row-major. */
  pixels: Uint8Array;
}

function decodeRgbaPng(png: Buffer): DecodedPng {
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  assert.ok(png.subarray(0, 8).equals(signature), 'valid PNG signature');

  let offset = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  const idatChunks: Buffer[] = [];

  while (offset < png.length) {
    const length = png.readUInt32BE(offset);
    const type = png.subarray(offset + 4, offset + 8).toString('ascii');
    const data = png.subarray(offset + 8, offset + 8 + length);
    offset += 12 + length;

    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8];
      colorType = data[9];
      assert.equal(data[10], 0, 'compression method 0');
      assert.equal(data[11], 0, 'filter method 0');
      assert.equal(data[12], 0, 'non-interlaced');
    } else if (type === 'IDAT') {
      idatChunks.push(Buffer.from(data));
    } else if (type === 'IEND') {
      break;
    }
  }

  assert.equal(bitDepth, 8, '8-bit PNG');
  assert.equal(colorType, 6, 'RGBA PNG (color type 6)');

  const raw = inflateSync(Buffer.concat(idatChunks));
  const bytesPerPixel = 4;
  const stride = width * bytesPerPixel;
  const pixels = new Uint8Array(width * height * bytesPerPixel);
  let prev = new Uint8Array(stride);
  let src = 0;

  for (let y = 0; y < height; y++) {
    const filterType = raw[src++];
    const row = new Uint8Array(raw.subarray(src, src + stride));
    src += stride;

    for (let x = 0; x < stride; x++) {
      const a = x >= bytesPerPixel ? row[x - bytesPerPixel] : 0;
      const b = prev[x];
      const c = x >= bytesPerPixel ? prev[x - bytesPerPixel] : 0;
      let predictor = 0;
      if (filterType === 1) predictor = a;
      else if (filterType === 2) predictor = b;
      else if (filterType === 3) predictor = Math.floor((a + b) / 2);
      else if (filterType === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a);
        const pb = Math.abs(p - b);
        const pc = Math.abs(p - c);
        predictor = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      } else {
        assert.equal(filterType, 0, `unsupported PNG filter ${filterType}`);
      }
      row[x] = (row[x] + predictor) & 0xff;
    }

    pixels.set(row, y * stride);
    prev = row;
  }

  return { width, height, pixels };
}

test('app icon: public/icon.png is a valid 24x24 #F4F4F4 J-spark Even Hub icon (2x2 raster blocks)', () => {
  const png = readFileSync(ICON_URL);
  assert.ok(png.length <= 1024 * 1024, 'PNG at most 1 MB');

  const { width, height, pixels } = decodeRgbaPng(png);
  assert.equal(width, 24, 'icon width is exactly 24px');
  assert.equal(height, 24, 'icon height is exactly 24px');

  const lit = new Set<string>();
  const key = (x: number, y: number): string => `${x},${y}`;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      const r = pixels[i];
      const g = pixels[i + 1];
      const b = pixels[i + 2];
      const a = pixels[i + 3];

      if (a === 0) continue; // fully transparent background
      assert.equal(a, 255, `pixel (${x},${y}) is fully transparent or opaque`);
      assert.deepEqual(
        [r, g, b],
        [0xf4, 0xf4, 0xf4],
        `pixel (${x},${y}) uses the monochrome #F4F4F4 icon colour`
      );
      lit.add(key(x, y));
    }
  }

  assert.ok(lit.size > 0, 'icon has visible (lit) pixels');

  // CLI icon rule: scanning in raster order, every unconsumed lit pixel must
  // form a complete 2x2 block (right, below, below-right all lit).
  const remaining = new Set(lit);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (!remaining.has(key(x, y))) continue;
      assert.ok(
        remaining.has(key(x + 1, y)) &&
          remaining.has(key(x, y + 1)) &&
          remaining.has(key(x + 1, y + 1)),
        `lit pixel (${x},${y}) belongs to a complete 2x2 block`
      );
      remaining.delete(key(x, y));
      remaining.delete(key(x + 1, y));
      remaining.delete(key(x, y + 1));
      remaining.delete(key(x + 1, y + 1));
    }
  }
  assert.equal(remaining.size, 0, 'all lit pixels are consumed by 2x2 blocks');
});
