/* TVX Companion: Continue watching
   -------------------------------------------------------------------------
   Remembers what you watch, like a TV's "Continue watching" row: the title,
   a picture and where you stopped. A video counts once it has played for
   20 seconds and fills a good part of the screen (so muted previews on
   YouTube's home page and Netflix's trailers don't). The position is sent
   to background.js every 15 seconds and when you leave the page; a video
   watched to the end drops off the list there.
     YouTube        the video's id, title (from YouTube's oEmbed) and thumbnail
     Netflix        only /watch pages; Netflix remembers the position itself
     other sites    the page's og:title / og:image (or its title)
   Also tells background.js when a video starts with sound, so music left
   playing in the background pauses (see Now playing there).
   ========================================================================= */
(() => {
  'use strict';
  if (window.top !== window || location.port === '8000') return;

  const TICK_MS = 5000;
  const SAVE_EVERY_MS = 15000;
  const MIN_WATCHED_S = 20;
  const MIN_LENGTH_S = 120;              // shorter clips (and most ads) aren't worth resuming
  const host = location.hostname;
  const isYouTube = /(^|\.)youtube\.com$/.test(host);
  const isNetflix = /(^|\.)netflix\.com$/.test(host);

  const send = (msg) => { try { chrome.runtime.sendMessage(msg).catch(() => {}); } catch {} };

  function bigVideo() {
    let best = null, bestArea = 0;
    for (const v of document.querySelectorAll('video')) {
      const r = v.getBoundingClientRect();
      const area = Math.max(0, Math.min(r.right, innerWidth) - Math.max(r.left, 0)) *
                   Math.max(0, Math.min(r.bottom, innerHeight) - Math.max(r.top, 0));
      if (area > bestArea) { bestArea = area; best = v; }
    }
    return best ? { video: best, coverage: bestArea / (innerWidth * innerHeight) } : null;
  }

  function youtubeId() {
    if (!isYouTube) return null;
    if (location.pathname === '/watch') return new URLSearchParams(location.search).get('v');
    if (location.pathname.startsWith('/tv')) { const m = location.hash.match(/[?&]v=([\w-]{11})/); return m && m[1]; }
    return null;
  }

  function worthRemembering(m) {
    if (!m) return false;
    const v = m.video;
    if (v.paused || v.ended || !Number.isFinite(v.duration) || v.duration < MIN_LENGTH_S) return false;
    // An ad is playing (the website marks its player; the TV app shows its ad bar).
    if (isYouTube && (!youtubeId() || document.querySelector('.ad-showing, ytlr-skip-ad-renderer, ytlr-ad-skip-or-preview'))) return false;
    if (isNetflix && !location.pathname.startsWith('/watch')) return false;
    return m.coverage >= 0.2 || !!document.fullscreenElement || document.documentElement.classList.contains('tvx-filling');
  }

  const metaTag = (name) => {
    const el = document.querySelector(`meta[property="${name}"], meta[name="${name}"]`);
    return el ? el.content || '' : '';
  };
  const cleanTitle = (t) => String(t || '').replace(/^\(\d+\)\s*/, '')
    .replace(/\s*[-–|]\s*(YouTube|Netflix|Prime Video|JioHotstar|Hotstar|Twitch)\s*$/i, '').trim();

  // YouTube titles come from oEmbed: the page title can still be the previous video's
  // for a moment after YouTube switches videos, and the TV app's title is always "YouTube on TV".
  const ytTitles = new Map();
  async function youtubeTitle(id) {
    if (ytTitles.has(id)) return ytTitles.get(id);
    let title = '';
    try {
      const r = await fetch(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent('https://www.youtube.com/watch?v=' + id)}`);
      if (r.ok) title = (await r.json()).title || '';
    } catch {}
    if (!title && location.pathname === '/watch') title = cleanTitle(document.title);
    if (title) ytTitles.set(id, title);
    return title;
  }

  let entry = null;          // what's being watched, updated every tick
  let watchedFor = 0;        // seconds, for this entry
  let savedAt = 0;

  async function describe(video) {
    const id = youtubeId();
    const base = { host, pos: Math.floor(video.currentTime), dur: Math.floor(video.duration), at: Date.now() };
    if (id) {
      return { ...base, key: 'yt:' + id, yt: id, url: 'https://www.youtube.com/watch?v=' + id,
        title: (await youtubeTitle(id)) || 'YouTube video', image: `https://i.ytimg.com/vi/${id}/mqdefault.jpg` };
    }
    if (isNetflix) {
      const m = location.pathname.match(/^\/watch\/(\d+)/);
      const title = document.querySelector('[data-uia="video-title"]')?.textContent?.trim();
      return { ...base, key: 'nf:' + (m ? m[1] : location.pathname), url: location.origin + location.pathname,
        title: title || 'Netflix', image: '' };
    }
    const image = metaTag('og:image');
    return { ...base, key: location.origin + location.pathname, url: location.href.split('#')[0],
      title: cleanTitle(metaTag('og:title') || document.title || host), image: /^https?:\/\//.test(image) ? image : '' };
  }

  function save() {
    if (!entry || watchedFor < MIN_WATCHED_S) return;
    entry.title = String(entry.title).slice(0, 140);
    send({ cw: entry });
    savedAt = Date.now();
  }

  setInterval(async () => {
    const m = bigVideo();
    if (!worthRemembering(m)) return;
    const next = await describe(m.video);
    if (!entry || entry.key !== next.key) watchedFor = 0;    // a different video
    entry = next;
    watchedFor += TICK_MS / 1000;
    if (Date.now() - savedAt >= SAVE_EVERY_MS) save();
  }, TICK_MS);

  // Leaving the page or the tab: save the exact spot.
  function flush() {
    const m = bigVideo();
    if (entry && m && Number.isFinite(m.video.duration) && Math.floor(m.video.duration) === entry.dur) {
      entry = { ...entry, pos: Math.floor(m.video.currentTime), at: Date.now() };
    }
    save();
  }
  addEventListener('pagehide', flush);
  document.addEventListener('visibilitychange', () => { if (document.hidden) flush(); });
  document.addEventListener('pause', (e) => { if (e.target instanceof HTMLVideoElement) flush(); }, true);
  // Watched to the end: background.js drops it from the list.
  document.addEventListener('ended', (e) => {
    if (entry && e.target instanceof HTMLVideoElement) { entry = { ...entry, pos: entry.dur, at: Date.now() }; save(); entry = null; }
  }, true);

  // A video started with sound in front of you: music playing in the background pauses.
  document.addEventListener('play', (e) => {
    const v = e.target;
    if (!(v instanceof HTMLVideoElement) || v.muted || document.hidden) return;
    const m = bigVideo();
    if (m && m.video === v && m.coverage >= 0.2) send({ focusAudio: true });
  }, true);
})();
