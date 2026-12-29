// Minimal animated GIF encoder: per-frame palette, changed pixels only.

const TOLERANCE = 3; // per-channel change treated as noise

// Returns a palette of up to maxColors and an RGB565 → palette index lookup.
function buildPalette(rgba, isChanged, maxColors) {
  const count = new Uint32Array(65536);
  const sums = [0, 1, 2].map(() => new Float64Array(65536));
  for (let p = 0, i = 0; p < isChanged.length; p++, i += 4) {
    if (!isChanged[p]) continue;
    const bin = (rgba[i] >> 3) << 11 | (rgba[i + 1] >> 2) << 5 | rgba[i + 2] >> 3;
    count[bin]++;
    sums[0][bin] += rgba[i];
    sums[1][bin] += rgba[i + 1];
    sums[2][bin] += rgba[i + 2];
  }

  const makeBox = (bins) => {
    let total = 0;
    for (const b of bins) total += count[b];
    const box = { bins, mean: [0, 0, 0], axis: 0, error: 0 };
    for (let c = 0; c < 3; c++) {
      let sum = 0, squares = 0;
      for (const b of bins) {
        sum += sums[c][b];
        squares += sums[c][b] ** 2 / count[b];
      }
      box.mean[c] = sum / total;
      const error = squares - sum * sum / total;
      if (error > box.error) { box.error = error; box.axis = c; }
    }
    if (bins.length < 2) box.error = 0;
    return box;
  };

  const used = [];
  for (let b = 0; b < 65536; b++) if (count[b]) used.push(b);
  const boxes = [makeBox(used)];

  while (boxes.length < maxColors) {
    let worst = 0;
    for (let i = 1; i < boxes.length; i++) if (boxes[i].error > boxes[worst].error) worst = i;
    const { bins, mean, axis, error } = boxes[worst];
    if (error <= 0.5) break;
    const low = [], high = [];
    for (const b of bins) (sums[axis][b] / count[b] <= mean[axis] ? low : high).push(b);
    if (!low.length || !high.length) { boxes[worst].error = 0; continue; }
    boxes[worst] = makeBox(low);
    boxes.push(makeBox(high));
  }

  const lookup = new Uint8Array(65536);
  boxes.forEach((box, i) => { for (const b of box.bins) lookup[b] = i; });
  return { colors: boxes.map(box => box.mean.map(Math.round)), lookup };
}

// GIF LZW, split into sub-blocks.
function lzw(indexes, codeSize) {
  const bytes = [];
  let bits = 0, bitCount = 0;
  const clear = 1 << codeSize;
  const HASH = 8191;
  const keys = new Int32Array(HASH);
  const codes = new Int32Array(HASH);
  let width, next;

  const emit = (code) => {
    bits |= code << bitCount;
    bitCount += width;
    while (bitCount >= 8) { bytes.push(bits & 255); bits >>>= 8; bitCount -= 8; }
  };
  const reset = () => { keys.fill(-1); width = codeSize + 1; next = clear + 2; };

  reset();
  emit(clear);
  let prefix = indexes[0];
  for (let i = 1; i < indexes.length; i++) {
    const key = prefix << 8 | indexes[i];
    let slot = (key ^ key >> 7) % HASH;
    while (keys[slot] !== -1 && keys[slot] !== key) slot = (slot + 1) % HASH;
    if (keys[slot] === key) { prefix = codes[slot]; continue; }

    emit(prefix);
    prefix = indexes[i];
    if (next === 4096) {
      emit(clear);
      reset();
      continue;
    }
    if (next === 1 << width) width++;
    keys[slot] = key;
    codes[slot] = next++;
  }
  emit(prefix);
  if (next === 1 << width && width < 12) width++;
  emit(clear + 1);
  if (bitCount) bytes.push(bits & 255);

  const out = new Uint8Array(bytes.length + Math.ceil(bytes.length / 255) + 1);
  let pos = 0;
  for (let i = 0; i < bytes.length; i += 255) {
    const size = Math.min(255, bytes.length - i);
    out[pos++] = size;
    for (let j = 0; j < size; j++) out[pos++] = bytes[i + j];
  }
  return out; // trailing 0 ends the blocks
}

const le16 = n => [n & 255, n >> 8 & 255];

class GifEncoder {
  constructor(width, height) {
    this.width = width;
    this.height = height;
    this.drawn = null; // source colours last written per pixel
    this.lastHeader = null;
    this.lastDelay = 0;
    this.parts = [
      new Uint8Array([
        ...new TextEncoder().encode('GIF89a'), ...le16(width), ...le16(height), 0x70, 0, 0,
        0x21, 0xFF, 11, ...new TextEncoder().encode('NETSCAPE2.0'), 3, 1, 0, 0, 0 // loop forever
      ])
    ];
  }

  addFrame(rgba, delay) {
    const { width, height, drawn } = this;
    const isChanged = new Uint8Array(width * height);
    let left = width, top = height, right = -1, bottom = -1;

    for (let y = 0, p = 0, i = 0; y < height; y++) {
      for (let x = 0; x < width; x++, p++, i += 4) {
        if (drawn
          && Math.abs(rgba[i] - drawn[i]) <= TOLERANCE
          && Math.abs(rgba[i + 1] - drawn[i + 1]) <= TOLERANCE
          && Math.abs(rgba[i + 2] - drawn[i + 2]) <= TOLERANCE) continue;
        isChanged[p] = 1;
        if (x < left) left = x;
        if (x > right) right = x;
        if (y < top) top = y;
        bottom = y;
      }
    }

    if (right < 0) { // identical frame: extend the previous one
      this.lastDelay += delay;
      this.lastHeader.set(le16(this.lastDelay), 4);
      return;
    }
    if (!drawn) this.drawn = new Uint8ClampedArray(rgba.length);

    const { colors, lookup } = buildPalette(rgba, isChanged, 255);
    const transparent = colors.length;
    const codeSize = Math.max(2, Math.ceil(Math.log2(colors.length + 1)));
    const w = right - left + 1, h = bottom - top + 1;
    const indexes = new Uint8Array(w * h);

    for (let y = 0, n = 0; y < h; y++) {
      let p = (top + y) * width + left;
      for (let x = 0; x < w; x++, p++, n++) {
        if (!isChanged[p]) { indexes[n] = transparent; continue; }
        const i = p * 4;
        indexes[n] = lookup[(rgba[i] >> 3) << 11 | (rgba[i + 1] >> 2) << 5 | rgba[i + 2] >> 3];
        this.drawn[i] = rgba[i];
        this.drawn[i + 1] = rgba[i + 1];
        this.drawn[i + 2] = rgba[i + 2];
      }
    }

    const table = new Uint8Array(3 << codeSize);
    table.set(colors.flat());
    this.lastDelay = delay;
    this.lastHeader = new Uint8Array([
      0x21, 0xF9, 4, 0x05, ...le16(delay), transparent, 0,
      0x2C, ...le16(left), ...le16(top), ...le16(w), ...le16(h), 0x80 | codeSize - 1,
      ...table, codeSize
    ]);
    this.parts.push(this.lastHeader, lzw(indexes, codeSize));
  }

  finish() {
    return [...this.parts, new Uint8Array([0x3B])];
  }
}
