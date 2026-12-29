const mediaByKey = new Map();

// Size parameters and extensions vary, so files are matched by path.
function mediaKey(url) {
  try {
    return new URL(url).pathname.replace(/\.\w+$/, '');
  } catch {
    return '';
  }
}

window.addEventListener('message', (e) => {
  if (e.source !== window || e.origin !== location.origin) return;
  if (e.data?.source !== 'ezxsave' || !Array.isArray(e.data.media)) return;
  for (const media of e.data.media) {
    mediaByKey.set(mediaKey(media.poster), media);
    mediaByKey.set(mediaKey(media.url), media);
  }
  scheduleScan();
});

function findMedia(article) {
  const found = new Set();
  for (const el of article.querySelectorAll('video, img')) {
    const media = mediaByKey.get(mediaKey(el.poster)) || mediaByKey.get(mediaKey(el.currentSrc || el.src));
    if (media) found.add(media);
  }
  return [...found];
}

function toDownloads(mediaList) {
  const names = mediaList.map(({ link, id }) => {
    const m = link.match(/\/(\w+)\/status\/(\d+)/);
    return m ? `${m[1]}_${m[2]}` : `x_${id}`;
  });
  return mediaList.map((media, i) => {
    const sameName = names.filter(n => n === names[i]).length > 1;
    return { url: media.url, isGif: media.isGif, name: sameName ? `${names[i]}_${i + 1}` : names[i] };
  });
}

const ICON = `
<svg viewBox="0 0 24 24" width="18.75" height="18.75" fill="none" stroke="currentColor"
     stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
  <path d="M12 3v12M7 10.5l5 5 5-5M4 20.5h16"/>
</svg>`;

function save(btn) {
  const status = btn.querySelector('span');
  btn.disabled = true;
  status.textContent = '…';

  const finish = (text) => {
    status.textContent = text;
    setTimeout(() => {
      status.textContent = '';
      btn.disabled = false;
    }, text ? 2500 : 0);
  };

  let port;
  try {
    port = chrome.runtime.connect({ name: 'save' });
  } catch {
    finish('Reload page'); // extension updated while the tab was open
    return;
  }

  let settled = false;
  port.onMessage.addListener((msg) => {
    if (msg.progress) { status.textContent = msg.progress; return; }
    settled = true;
    finish(msg.result);
    port.disconnect();
  });
  port.onDisconnect.addListener(() => { if (!settled) finish('Failed'); });
  port.postMessage(toDownloads(btn.media));
}

function createButton() {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'ezxsave-dl-btn';
  btn.innerHTML = `${ICON}<span role="status"></span>`;
  btn.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (e.isTrusted) save(btn);
  });
  return btn;
}

function findActionBar(article) {
  const actions = article.querySelectorAll('[data-engagement-action], [data-testid="reply"], [data-testid="like"], [data-testid="unlike"]');
  return actions[actions.length - 1]?.closest('[role="group"]');
}

// X recycles post elements, so every scan re-checks each post.
function updateArticle(article) {
  if (article.parentElement?.closest('article')) return; // quoted post

  const media = findMedia(article);
  let btn = article.querySelector('.ezxsave-dl-btn');
  if (!media.length) { btn?.remove(); return; }

  const parent = findActionBar(article) || article;
  btn ??= createButton();
  if (btn.parentElement !== parent) parent.append(btn);

  btn.media = media;
  const label = media.length > 1 ? `Download ${media.length} files`
    : media[0].isGif ? 'Download GIF' : 'Download video';
  if (btn.title !== label) {
    btn.title = label;
    btn.setAttribute('aria-label', label);
  }
}

function injectStatusBadge() {
  // X removes unknown elements during startup.
  if (document.readyState !== 'complete' || document.getElementById('ezxsave-badge')) return;
  const badge = document.createElement('div');
  badge.id = 'ezxsave-badge';
  badge.textContent = 'ezXSave is working';
  document.body.appendChild(badge);
}

let scanQueued = false;

function scheduleScan() {
  if (scanQueued) return;
  scanQueued = true;
  requestAnimationFrame(() => {
    scanQueued = false;
    injectStatusBadge();
    document.querySelectorAll('article').forEach(updateArticle);
  });
}

new MutationObserver(scheduleScan).observe(document.documentElement, {
  childList: true,
  subtree: true,
  attributes: true,
  attributeFilter: ['src', 'poster']
});
window.addEventListener('load', scheduleScan);
