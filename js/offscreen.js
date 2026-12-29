// Turns X's MP4 "GIFs" back into GIF files.

// Finds the first MP4 box matching the path.
function findBox(view, path, start = 0, end = view.byteLength) {
  for (let pos = start; pos + 8 <= end;) {
    let size = view.getUint32(pos);
    let header = 8;
    if (size === 1) { size = Number(view.getBigUint64(pos + 8)); header = 16; }
    if (size === 0) size = end - pos;
    if (size < header) break;
    if (String.fromCharCode(...new Uint8Array(view.buffer, pos + 4, 4)) === path[0]) {
      const box = { start: pos + header, end: Math.min(pos + size, end) };
      return path.length === 1 ? box : findBox(view, path.slice(1), box.start, box.end);
    }
    pos += size;
  }
  return null;
}

// Reads the H.264 frames with their display times (seconds), which keep the original GIF delays.
function readMp4(buffer) {
  const view = new DataView(buffer);
  const u32 = pos => view.getUint32(pos);
  const mdia = ['moov', 'trak', 'mdia'];
  const table = name => findBox(view, [...mdia, 'minf', 'stbl', name])?.start;
  const required = (value) => {
    if (value === null || value === undefined) throw new Error('Unsupported MP4');
    return value;
  };

  // Expands a run-length table to one value per frame.
  const readRuns = (pos) => {
    const values = [];
    for (let i = 0; i < u32(pos + 4); i++) {
      const count = u32(pos + 8 + i * 8);
      for (let n = 0; n < count; n++) values.push(view.getInt32(pos + 12 + i * 8));
    }
    return values;
  };

  const mdhd = required(findBox(view, [...mdia, 'mdhd'])).start;
  const timescale = u32(mdhd + (view.getUint8(mdhd) === 1 ? 20 : 12));
  const durations = readRuns(required(table('stts')));
  const offsets = table('ctts') === undefined ? [] : readRuns(table('ctts'));

  // Skip the stsd header (8), avc1 box header (8) and avc1 fixed fields (78).
  const stsd = required(findBox(view, [...mdia, 'minf', 'stbl', 'stsd']));
  const avcC = required(findBox(view, ['avcC'], stsd.start + 8 + 8 + 78, stsd.end));
  const description = new Uint8Array(buffer, avcC.start, avcC.end - avcC.start);
  const codec = 'avc1.' + [...description.subarray(1, 4)].map(b => b.toString(16).padStart(2, '0')).join('');

  // stsc: frames per chunk, stco/co64: chunk offsets, stss: key frames.
  const stsz = required(table('stsz'));
  const stsc = required(table('stsc'));
  const wide = table('stco') === undefined;
  const chunks = required(table(wide ? 'co64' : 'stco'));
  const stss = table('stss');
  const keyFrames = new Set();
  if (stss !== undefined) for (let i = 0; i < u32(stss + 4); i++) keyFrames.add(u32(stss + 8 + i * 4) - 1);

  const frames = [];
  let decodeTime = 0;
  for (let chunk = 0, run = 0; chunk < u32(chunks + 4); chunk++) {
    if (run + 1 < u32(stsc + 4) && u32(stsc + 8 + (run + 1) * 12) === chunk + 1) run++;
    let pos = wide ? Number(view.getBigUint64(chunks + 8 + chunk * 8)) : u32(chunks + 8 + chunk * 4);
    for (let n = u32(stsc + 12 + run * 12); n > 0; n--) {
      const i = frames.length;
      const size = u32(stsz + 4) || u32(stsz + 12 + i * 4);
      frames.push({
        data: new Uint8Array(buffer, pos, size),
        isKey: stss === undefined || keyFrames.has(i),
        time: decodeTime + (offsets[i] ?? 0)
      });
      decodeTime += durations[i];
      pos += size;
    }
  }
  if (!frames.length) throw new Error('Unsupported MP4');

  const first = frames.reduce((min, f) => Math.min(min, f.time), Infinity);
  for (const frame of frames) frame.time = (frame.time - first) / timescale;
  return { config: { codec, description }, frames, end: decodeTime / timescale };
}

async function convert(url, onProgress) {
  const res = await fetch(url, { credentials: 'omit' });
  if (!res.ok) throw new Error(`Video request failed: ${res.status}`);
  const { config, frames, end } = readMp4(await res.arrayBuffer());

  // GIF delays are in 1/100 s, and viewers slow down anything below 2.
  const kept = new Map(); // timestamp (µs) → delay
  let last = null;
  for (const { time } of [...frames].sort((a, b) => a.time - b.time)) {
    const tick = Math.round(time * 100);
    if (last && tick - last.tick < 2) continue;
    if (last) kept.set(last.key, tick - last.tick);
    last = { tick, key: Math.round(time * 1e6) };
  }
  kept.set(last.key, Math.max(2, Math.round(end * 100) - last.tick));

  let gif, ctx, failure = null, written = 0;
  const writeFrame = (frame) => {
    const { displayWidth: width, displayHeight: height } = frame;
    if (!gif) {
      gif = new GifEncoder(width, height);
      ctx = new OffscreenCanvas(width, height).getContext('2d', { willReadFrequently: true });
    }
    ctx.drawImage(frame, 0, 0, gif.width, gif.height);
    gif.addFrame(ctx.getImageData(0, 0, gif.width, gif.height).data, kept.get(frame.timestamp));
    onProgress(`${Math.floor(++written / kept.size * 100)}%`);
  };

  const decoder = new VideoDecoder({
    output: (frame) => {
      try {
        if (kept.has(frame.timestamp)) writeFrame(frame);
      } catch (err) {
        failure ??= err;
      } finally {
        frame.close();
      }
    },
    error: (err) => { failure ??= err; }
  });
  decoder.configure(config);
  for (const { data, isKey, time } of frames) {
    decoder.decode(new EncodedVideoChunk({
      type: isKey ? 'key' : 'delta',
      timestamp: Math.round(time * 1e6),
      data
    }));
  }
  await decoder.flush();
  decoder.close();
  if (failure) throw failure;
  if (written !== kept.size) throw new Error('Some frames could not be decoded');
  return new Blob(gif.finish(), { type: 'image/gif' });
}

const inUse = new Set(); // running jobs and blob URLs still being saved
let closeTimer;

function release(entry) {
  inUse.delete(entry);
  clearTimeout(closeTimer);
  closeTimer = setTimeout(() => { if (!inUse.size) window.close(); }, 30000);
}

chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== 'gif') return;
  port.onMessage.addListener(async (url) => {
    inUse.add(port);
    try {
      const blob = await convert(url, progress => port.postMessage({ progress }));
      const blobUrl = URL.createObjectURL(blob);
      inUse.add(blobUrl);
      port.postMessage({ blobUrl });
    } catch (err) {
      port.postMessage({ error: err.message });
    } finally {
      release(port);
    }
  });
});

chrome.runtime.onMessage.addListener(({ releaseBlob }) => {
  if (!releaseBlob) return;
  URL.revokeObjectURL(releaseBlob);
  release(releaseBlob);
});
