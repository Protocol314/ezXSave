// Runs in the page: picks media URLs out of the GraphQL responses X already receives.

(() => {
  const API = /^https:\/\/([\w-]+\.)?(x|twitter)\.com\/.*graphql\//;
  const PRIVATE = /graphql\/[^/?]+\/\w*(DM|Dm|Chat|Message|Inbox)/; // direct messages
  const isPostData = url => API.test(url) && !PRIVATE.test(url);

  function collect(node, found) {
    if (!node || typeof node !== 'object') return found;

    const variants = node.video_info?.variants;
    if (Array.isArray(variants) && node.media_url_https) {
      const best = variants
        .filter(v => v.content_type === 'video/mp4')
        .sort((a, b) => (b.bitrate ?? 0) - (a.bitrate ?? 0))[0];
      if (best) {
        found.push({
          url: best.url,
          poster: node.media_url_https,
          isGif: node.type === 'animated_gif',
          link: String(node.expanded_url ?? ''),
          id: String(node.id_str ?? '')
        });
      }
    }
    for (const child of Object.values(node)) collect(child, found);
    return found;
  }

  function report(text) {
    if (!text.includes('"video_info"')) return;
    try {
      const media = collect(JSON.parse(text), []);
      if (media.length) window.postMessage({ source: 'ezxsave', media }, location.origin);
    } catch (err) {
      console.debug('[ezXSave] unreadable response', err);
    }
  }

  const originalFetch = window.fetch;
  window.fetch = function (...args) {
    const promise = originalFetch.apply(this, args);
    promise
      .then(res => isPostData(res.url) && res.clone().text().then(report))
      .catch(() => {});
    return promise;
  };

  const originalSend = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.send = function (...args) {
    this.addEventListener('load', () => {
      if (!isPostData(this.responseURL)) return;
      if (this.responseType === '' || this.responseType === 'text') report(this.responseText);
      else if (this.responseType === 'json') report(JSON.stringify(this.response));
    });
    return originalSend.apply(this, args);
  };
})();
