function isMediaUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && url.hostname === 'video.twimg.com' && url.pathname.endsWith('.mp4');
  } catch {
    return false;
  }
}

let offscreenReady = null;

function ensureOffscreen() {
  offscreenReady ??= chrome.offscreen.createDocument({
    url: 'offscreen.html',
    reasons: ['BLOBS'],
    justification: 'Convert X GIF posts from MP4 back to GIF files'
  })
    .catch((err) => { if (!/single offscreen/i.test(err.message)) throw err; })
    .finally(() => { offscreenReady = null; });
  return offscreenReady;
}

async function convertToGif(url, onProgress) {
  await ensureOffscreen();
  return new Promise((resolve, reject) => {
    const port = chrome.runtime.connect({ name: 'gif' });
    port.onMessage.addListener((msg) => {
      if (msg.progress) { onProgress(msg.progress); return; }
      if (msg.blobUrl) resolve(msg.blobUrl);
      else reject(new Error(msg.error));
      port.disconnect();
    });
    port.onDisconnect.addListener(() => reject(new Error('GIF converter closed')));
    port.postMessage(url);
  });
}

function releaseBlob(blobUrl) {
  chrome.runtime.sendMessage({ releaseBlob: blobUrl }).catch(() => {});
}

chrome.downloads.onChanged.addListener(async ({ id, state }) => {
  if (!state || state.current === 'in_progress') return;
  const [item] = await chrome.downloads.search({ id });
  if (item?.url.startsWith(`blob:${location.origin}/`)) releaseBlob(item.url);
});

async function saveMedia({ url, isGif, name }, saveAs, onProgress) {
  if (!isMediaUrl(url)) throw new Error('Unexpected media URL');
  const base = String(name).replace(/[^\w-]/g, '_').slice(0, 100);

  if (!isGif) {
    await chrome.downloads.download({ url, filename: `${base}.mp4`, saveAs });
    return;
  }
  const blobUrl = await convertToGif(url, onProgress);
  try {
    await chrome.downloads.download({ url: blobUrl, filename: `${base}.gif`, saveAs });
  } catch (err) {
    releaseBlob(blobUrl);
    throw err;
  }
}

chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== 'save') return;
  let open = true;
  port.onDisconnect.addListener(() => { open = false; });
  const post = (msg) => { if (open) port.postMessage(msg); };

  port.onMessage.addListener(async (items) => {
    try {
      for (const item of items) {
        // Ask where to save only for a single file.
        await saveMedia(item, items.length === 1, progress => post({ progress }));
      }
      post({ result: 'Saved' });
    } catch (err) {
      if (/cancell?ed/i.test(err.message)) { post({ result: '' }); return; }
      console.error('[ezXSave]', err);
      post({ result: 'Failed' });
    }
  });
});
