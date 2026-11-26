/* TVX Companion: in-page remote handling
   -------------------------------------------------------------------------
   Runs inside every site (Netflix, YouTube...) and turns phone-remote
   commands into something useful there:
     Arrows      move a white focus ring between items, one stop per
                 video/show card (like a smart TV), not every link in it
                 (while a video fills the screen: Left/Right seek 10s)
     Enter (OK)  click the item under the ring (video: play/pause)
     PlayPause, Rewind, Forward   control the main video
     Fullscreen  the video fills the whole screen (see setFill)
     VolumeUp/VolumeDown/Mute     the main video's volume
     Back        exit video fullscreen, else the previous page in this app
                 (history.back(), see goBackInPage), else TVX
     Ads         OK or ⏩ presses the site's own "Skip ad" button; optionally
                 pressed automatically (TVX Settings). Unskippable ads are left alone.
     voice       shows what you're saying; "pause", "play", "mute",
                 "volume up", "skip"... run right here, anything else
                 goes back to TVX (background.js)
     text/submit type into the page's search box from the phone keyboard
   Kept light: the work only happens when a remote button is pressed.
   ========================================================================= */
(() => {
  'use strict';
  if (window.top !== window) return;                    // not inside iframes
  if (location.port === '8000') {
    // On TVX itself: say we're installed, remember this TVX address for Home,
    // and pass on the TV-mode setting (full-screen window), now and when it changes.
    const root = document.documentElement;
    root.dataset.tvxCompanion = '1';
    const report = () => {
      // After the extension is reloaded, this page's old copy can't reach it: ignore that quietly.
      try {
        chrome.runtime.sendMessage({ tvxOrigin: location.origin, tvMode: root.dataset.tvMode || 'on', autoSkip: root.dataset.autoSkip || 'on' }).catch(() => {});
      } catch {}
    };
    report();
    new MutationObserver(report).observe(root, { attributes: true, attributeFilter: ['data-tv-mode', 'data-auto-skip'] });
    return;
  }

  // Like a TV: no mouse cursor while the remote is in use (moving the mouse brings it back).
  const hideCursor = () => document.documentElement.classList.add('tvx-no-cursor');
  addEventListener('mousemove', (e) => {
    if (e.movementX || e.movementY) document.documentElement.classList.remove('tvx-no-cursor');
  }, { passive: true });

  const SEEK_SECONDS = 10;
  const FOCUSABLE = [
    'a[href]', 'button', 'input:not([type=hidden])', 'select', 'textarea', 'summary',
    '[tabindex]:not([tabindex="-1"])', '[role=button]', '[role=link]', '[role=tab]',
    '[role=menuitem]', '[role=option]', '[role=checkbox]', '[contenteditable=true]',
  ].join(',');

  /* Cards that should be ONE stop for the remote, like on a smart TV: the
     thumbnail, title, channel name and "⋮" menu of a video all belong to one
     card. Add selectors here for other sites. */
  const TILE_SELECTORS = [
    // YouTube
    'ytd-rich-item-renderer', 'ytd-video-renderer', 'ytd-compact-video-renderer', 'ytd-grid-video-renderer',
    'ytd-playlist-renderer', 'ytd-compact-playlist-renderer', 'ytd-radio-renderer', 'ytd-compact-radio-renderer',
    'ytd-channel-renderer', 'ytd-reel-item-renderer', 'ytd-playlist-video-renderer', 'ytd-movie-renderer',
    'ytm-shorts-lockup-view-model', 'ytm-shorts-lockup-view-model-v2', 'yt-lockup-view-model',
    // Netflix
    '.title-card-container', '.slider-item', '.titleCard--container',
    // Common card markup on other streaming sites
    '[data-testid="card"]', '[data-testid="tile"]', '[data-card-type]',
  ].join(',');

  const isNetflix = /(^|\.)netflix\.com$/.test(location.hostname);

  let current = null;     // { el, box }: el gets focus/click, box is what the ring outlines
  let ring = null;
  let osd = null;
  let osdTimer = 0;
  let rafPending = false;

  /* ---------- Focus ring ---------- */
  function ensureUi() {
    if (ring && ring.isConnected) return;
    ring = document.createElement('div');
    ring.id = 'tvx-ring';
    osd = document.createElement('div');
    osd.id = 'tvx-osd';
    (document.body || document.documentElement).append(ring, osd);
  }

  const alive = () => current && current.el.isConnected && current.box.isConnected;

  function placeRing() {
    rafPending = false;
    if (!ring) return;
    const on = alive();
    document.documentElement.classList.toggle('tvx-ring-on', !!on);
    if (!on) { ring.classList.remove('is-on'); return; }
    const r = current.box.getBoundingClientRect();
    const pad = 5;
    ring.style.transform = `translate(${Math.round(r.left - pad)}px, ${Math.round(r.top - pad)}px)`;
    ring.style.width = `${Math.round(r.width + pad * 2)}px`;
    ring.style.height = `${Math.round(r.height + pad * 2)}px`;
    ring.classList.add('is-on');
  }
  const schedulePlace = () => {
    if (!current || rafPending) return;
    rafPending = true;
    requestAnimationFrame(placeRing);
  };
  addEventListener('scroll', schedulePlace, { passive: true, capture: true });
  addEventListener('resize', schedulePlace, { passive: true });
  // Using the mouse hides the ring, so it never fights the site's own focus.
  addEventListener('mousedown', () => { current = null; placeRing(); }, true);

  function setCurrent(c) {
    ensureUi();
    current = { el: c.el, box: c.box };
    try { c.el.focus({ preventScroll: true }); } catch {}
    const r = c.box.getBoundingClientRect();
    if (r.top < 70 || r.bottom > innerHeight - 40 || r.left < 0 || r.right > innerWidth) {
      c.box.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'smooth' });
    }
    placeRing();
  }

  /* ---------- Spatial navigation ----------
     Builds the list of stops near the screen:
       - everything inside one card (TILE_SELECTORS) becomes one stop: the
         card's main link, outlined as the whole card;
       - other links pointing to the same address are merged into one stop;
       - everything else (buttons, menus, search box) is a stop of its own. */
  function candidates() {
    const vw = innerWidth, vh = innerHeight;
    const tiles = new Map();   // card element -> best stop inside it
    const byHref = new Map();  // href -> stop
    const out = [];
    for (const el of document.querySelectorAll(FOCUSABLE)) {
      if (el.disabled || (ring && ring.contains(el))) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 10 || r.height < 10) continue;
      if (r.bottom < -vh || r.top > vh * 2 || r.right < -vw || r.left > vw * 2) continue;   // near the screen only
      if (el.closest('[aria-hidden="true"],[inert]')) continue;

      const tile = el.closest(TILE_SELECTORS);
      if (tile) {
        const tr = tile.getBoundingClientRect();
        if (tr.width * tr.height < vw * vh * 0.5) {          // a real card, not a page-sized wrapper
          // Inside a card prefer the biggest link (the thumbnail), then anything else.
          const score = (el.matches('a[href]') ? 1e7 : 0) + r.width * r.height;
          const prev = tiles.get(tile);
          if (!prev || score > prev.score) tiles.set(tile, { el, box: tile, r: tr, score });
          continue;
        }
      }
      const cs = getComputedStyle(el);
      if (cs.visibility === 'hidden' || cs.opacity === '0') continue;

      const href = el.matches('a[href]') ? el.href : '';
      if (href && !href.startsWith('javascript:')) {
        const prev = byHref.get(href);
        const area = r.width * r.height;
        if (prev) { if (area > prev.area) Object.assign(prev, { el, box: el, r, area }); continue; }
        const c = { el, box: el, r, area };
        byHref.set(href, c);
        out.push(c);
        continue;
      }
      out.push({ el, box: el, r });
    }
    for (const c of tiles.values()) out.push(c);
    return out;
  }

  const sameStop = (a, b) => a.el === b.el || a.box === b.box;

  function startStop(items) {
    const active = document.activeElement;
    const hit = items.find((c) => c.el === active || c.box.contains(active));
    if (hit && hit.r.bottom > 0 && hit.r.top < innerHeight) return hit;
    // Otherwise start from the stop nearest the top-left of the visible screen,
    // skipping the site's header bar.
    let best = null, bestD = Infinity;
    for (const c of items) {
      if (c.r.bottom < 0 || c.r.top > innerHeight) continue;
      const d = Math.max(c.r.top, 0) * 2 + Math.max(c.r.left, 0) + (c.box !== c.el ? 0 : 400);
      if (d < bestD) { bestD = d; best = c; }
    }
    return best;
  }

  function move(dir) {
    const items = candidates();
    const here = alive() && items.find((c) => sameStop(c, current));
    if (!here) {
      const start = startStop(items);
      if (start) setCurrent(start); else scrollPage(dir);
      return;
    }
    const a = here.r;
    const ax = a.left + a.width / 2, ay = a.top + a.height / 2;
    const horizontal = dir === 'left' || dir === 'right';
    const sign = dir === 'right' || dir === 'down' ? 1 : -1;
    let best = null, bestScore = Infinity;
    for (const c of items) {
      if (c === here || c.box.contains(here.box) || here.box.contains(c.box)) continue;
      const b = c.r;
      const bx = b.left + b.width / 2, by = b.top + b.height / 2;
      const along = (horizontal ? bx - ax : by - ay) * sign;
      if (along <= 2) continue;
      const across = Math.abs(horizontal ? by - ay : bx - ax);
      const inBeam = horizontal ? b.top < a.bottom && b.bottom > a.top : b.left < a.right && b.right > a.left;
      const score = (inBeam ? 0 : 1e6) + along + across * 2;
      if (score < bestScore) { bestScore = score; best = c; }
    }
    if (best) setCurrent(best);
    else scrollPage(dir);              // nothing further that way: scroll so more content loads
  }

  function scrollPage(dir) {
    if (dir === 'up' || dir === 'down') {
      scrollBy({ top: (dir === 'down' ? 1 : -1) * innerHeight * 0.6, behavior: 'smooth' });
    }
  }

  /* ---------- Ads: the site's own "Skip" button ----------
     Like the YouTube app on Android TV: when a site shows its Skip button,
     OK (or ⏩) presses it. With "Skip ads when possible" on (TVX Settings,
     default on), it's pressed for you as soon as it appears. Ads the site
     doesn't let you skip are left alone; TVX never seeks through an ad. */
  const SKIP_SELECTORS = [
    '.ytp-skip-ad-button', '.ytp-ad-skip-button', '.ytp-ad-skip-button-modern',
    '.ytp-ad-skip-button-slot button', 'button[id^="skip-button"]',
    'button[aria-label^="Skip ad" i]', 'button[aria-label^="Skip Ad" i]',
    '[data-testid*="skip-ad" i]', '[class*="skip-ad" i]', '[class*="skipAd"]',
  ].join(',');
  const AD_SHOWING = '.ad-showing, .ad-interrupting';   // YouTube marks its player like this during ads
  let autoSkip = true;
  try {
    chrome.storage.local.get('autoSkip').then((v) => { if (typeof v.autoSkip === 'boolean') autoSkip = v.autoSkip; }, () => {});
    chrome.storage.onChanged.addListener((c) => { if (c.autoSkip) autoSkip = c.autoSkip.newValue !== false; });
  } catch {}

  function skipButton() {
    const scope = document.querySelector('#movie_player, .html5-video-player') || document;
    for (const el of scope.querySelectorAll(SKIP_SELECTORS)) {
      // Only a real, clickable button that says "skip": never the wrapper that
      // holds the countdown before skipping is allowed.
      const btn = el.closest('button, [role="button"]');
      if (!btn) continue;
      const label = `${btn.textContent} ${btn.getAttribute('aria-label') || ''} ${btn.className} ${btn.id}`;
      if (!/skip/i.test(label)) continue;
      const r = btn.getBoundingClientRect();
      if (r.width < 4 || r.height < 4 || btn.disabled) continue;
      const cs = getComputedStyle(btn);
      if (cs.visibility === 'hidden' || cs.display === 'none' || Number(cs.opacity) < 0.1) continue;
      return btn;
    }
    return null;
  }
  const adPlaying = () => !!document.querySelector(AD_SHOWING);

  const pressed = new WeakSet();   // each Skip button is pressed once
  const visible = (el) => el.isConnected && el.getBoundingClientRect().width > 3 && getComputedStyle(el).display !== 'none';
  function pressSkip(btn) {
    pressed.add(btn);
    btn.click();
    // Only claim success if the button actually went away.
    setTimeout(() => {
      showOsd(visible(btn) ? 'This site didn’t accept the skip · try again in a moment' : '⏭  Ad skipped', 1400);
    }, 450);
  }

  // Look for a Skip button twice a second, but only while a video is on the page
  // and the tab is visible (cheap: the search is limited to the player).
  let lastSkip = null;
  setInterval(() => {
    if (document.hidden || !document.querySelector('video')) return;
    const btn = skipButton();
    if (!btn) { lastSkip = null; return; }
    if (autoSkip) { if (!pressed.has(btn)) pressSkip(btn); lastSkip = null; return; }
    if (btn !== lastSkip) showOsd('Ad · press OK to skip', 4000);
    lastSkip = btn;
  }, 500);

  /* ---------- Video ---------- */
  function mainVideo() {
    const vids = [...document.querySelectorAll('video')];
    let best = null, bestArea = 0;
    for (const v of vids) {
      const r = v.getBoundingClientRect();
      const area = Math.max(0, Math.min(r.right, innerWidth) - Math.max(r.left, 0)) *
                   Math.max(0, Math.min(r.bottom, innerHeight) - Math.max(r.top, 0));
      if (area > bestArea) { bestArea = area; best = v; }
    }
    return best ? { video: best, coverage: bestArea / (innerWidth * innerHeight) } : null;
  }

  // "Watching" = a video fills most of the screen. Then Left/Right seek and OK plays/pauses.
  function watching() {
    const m = mainVideo();
    return m && (m.coverage > 0.6 || document.fullscreenElement) ? m.video : null;
  }

  function togglePlay(video) {
    if (video.paused) { video.play().catch(() => {}); showOsd('▶  Play'); }
    else { video.pause(); showOsd('❚❚  Paused'); }
  }

  function seek(video, seconds) {
    if (isNetflix) {
      // Netflix's player breaks if currentTime is changed directly; use its own arrow-key shortcuts.
      const key = seconds < 0 ? 'ArrowLeft' : 'ArrowRight';
      const opts = { key, code: key, keyCode: seconds < 0 ? 37 : 39, which: seconds < 0 ? 37 : 39, bubbles: true, cancelable: true };
      const target = document.activeElement || document.body;
      target.dispatchEvent(new KeyboardEvent('keydown', opts));
      target.dispatchEvent(new KeyboardEvent('keyup', opts));
    } else {
      const end = Number.isFinite(video.duration) ? video.duration : Infinity;
      video.currentTime = Math.min(Math.max(0, video.currentTime + seconds), end);
    }
    showOsd(seconds < 0 ? `«  ${Math.abs(seconds)}s` : `${seconds}s  »`);
  }

  function showOsd(text, ms = 900) {
    ensureUi();
    osd.textContent = text;
    osd.classList.add('is-on');
    clearTimeout(osdTimer);
    osdTimer = setTimeout(() => osd.classList.remove('is-on'), ms);
  }

  function changeVolume(video, delta) {
    if (delta === 0) {
      video.muted = !video.muted;
      showOsd(video.muted ? '🔇  Muted' : `🔊  ${Math.round(video.volume * 100)}%`);
      return;
    }
    video.muted = false;
    video.volume = Math.min(1, Math.max(0, Math.round((video.volume + delta) * 10) / 10));
    showOsd(`🔊  ${Math.round(video.volume * 100)}%`);
  }

  // Voice phrases that make sense inside a playing app. Returns true if handled.
  function voiceHere(text) {
    const t = text.toLowerCase().replace(/[.,!?]+$/, '').trim();
    const m = mainVideo();
    if (!m) return false;
    const v = m.video;
    if (/^(pause|stop)( it| the video)?$/.test(t)) { if (!v.paused) togglePlay(v); else showOsd('❚❚  Paused'); return true; }
    if (/^(play|resume|continue)( it| the video)?$/.test(t)) { if (v.paused) togglePlay(v); else showOsd('▶  Play'); return true; }
    if (/^(un)?mute$/.test(t)) { changeVolume(v, 0); return true; }
    if (/^(volume up|louder|increase volume)$/.test(t)) { changeVolume(v, 0.2); return true; }
    if (/^(volume down|quieter|softer|decrease volume)$/.test(t)) { changeVolume(v, -0.2); return true; }
    if (/^(skip|forward|fast forward|skip ahead)$/.test(t)) { seek(v, 30); return true; }
    if (/^(rewind|go back( a bit)?|back 10)$/.test(t)) { seek(v, -SEEK_SECONDS); return true; }
    return false;
  }

  /* ---------- Typing from the phone ---------- */
  const isTextField = (el) => el && (el.matches?.('input:not([type=hidden]):not([type=checkbox]):not([type=radio]):not([type=button]):not([type=submit]), textarea') || el.isContentEditable);

  function findSearchField() {
    if (current && isTextField(current.el)) return current.el;
    if (isTextField(document.activeElement)) return document.activeElement;
    return document.querySelector('input[type=search], input[name=search_query], input[name=q], input[aria-label*="earch"], input[placeholder*="earch"]');
  }

  function typeText(value) {
    const field = findSearchField();
    if (!field) { showOsd('No search box here'); return; }
    if (document.activeElement !== field) { field.focus(); current = { el: field, box: field }; placeRing(); }
    if (field.isContentEditable) { field.textContent = value; }
    else {
      // Native setter + input event, so React-style sites notice the change.
      const proto = field instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(proto, 'value').set.call(field, value);
    }
    field.dispatchEvent(new Event('input', { bubbles: true }));
  }

  function submitText() {
    const field = findSearchField();
    if (!field) return;
    const opts = { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true };
    const notCancelled = field.dispatchEvent(new KeyboardEvent('keydown', opts));
    field.dispatchEvent(new KeyboardEvent('keyup', opts));
    if (notCancelled && field.form) field.form.requestSubmit();
  }

  /* ---------- Full screen video ----------
     Chrome only lets a site go full screen after a real tap or click, and the
     remote's presses don't count, so YouTube's own full-screen button can't
     work from the phone. Instead TVX makes the video's player fill the
     whole screen itself (and the extension puts the window in full screen).
     ⛶ toggles it; OK on a site's full-screen button, Back or Esc work too. */
  const FS_BUTTON = '.ytp-fullscreen-button, button[aria-label*="full screen" i], button[aria-label*="fullscreen" i], [data-uia*="fullscreen" i]';
  let filled = null;   // the player element currently filling the screen

  function playerFor(video) {
    return video.closest('#movie_player, .html5-video-player, [data-uia="player"], .watch-video--player-view, [class*="player" i]') || video.parentElement || video;
  }

  function setFill(on) {
    if (on) {
      const m = mainVideo();
      if (!m) return false;
      filled = playerFor(m.video);
      filled.classList.add('tvx-fill');
      document.documentElement.classList.add('tvx-filling');
      showOsd('⛶  Full screen · Back to exit', 1400);
    } else {
      if (!filled) return false;
      filled.classList.remove('tvx-fill');
      document.documentElement.classList.remove('tvx-filling');
      filled = null;
    }
    // Players (YouTube's included) re-measure themselves on resize.
    dispatchEvent(new Event('resize'));
    placeRing();
    return true;
  }

  addEventListener('keydown', (e) => { if (e.key === 'Escape' && filled) setFill(false); }, true);

  /* ---------- Back ----------
     Goes back from inside the page (history.back()), not with Chrome's Back
     button. Chrome's button skips every page that was opened without a real
     tap or click, and pages opened with the remote never have one, so it
     would jump straight past them to TVX. If nothing happens (no earlier page
     in this tab), TVX takes over (background.js → Home). */
  function goBackInPage() {
    if (history.length <= 1) return false;               // nothing before this page: TVX
    let moved = false;
    const mark = () => { moved = true; };
    addEventListener('popstate', mark, { once: true });   // same-page apps (YouTube, Netflix)
    addEventListener('pagehide', mark, { once: true });   // normal page loads
    history.back();
    setTimeout(() => {
      removeEventListener('popstate', mark);
      if (!moved && !document.hidden) {
        try { chrome.runtime.sendMessage({ goHome: true }).catch(() => {}); } catch {}
      }
    }, 900);
    return true;
  }

  /* ---------- Commands from background.js ---------- */
  function handle(msg) {
    if (msg.t === 'voice') {
      if (msg.s === 'listening' || msg.s === 'partial') { showOsd('🎤  ' + (msg.v || 'Listening…'), 4000); return true; }
      if (msg.s === 'final') { if (voiceHere(String(msg.v || ''))) return true; showOsd('🎤  “' + msg.v + '”'); return false; }
      if (osd) osd.classList.remove('is-on');
      return true;
    }
    if (msg.t === 'text') { typeText(String(msg.v ?? '')); return true; }
    if (msg.t === 'submit') { submitText(); return true; }

    const video = watching();
    // A Skip button on screen: OK and ⏩ press it (like Android TV).
    if (msg.k === 'Enter' || msg.k === 'Forward' || (msg.k === 'ArrowRight' && video && !current)) {
      const btn = skipButton();
      if (btn) { pressSkip(btn); return true; }
      if (msg.k !== 'Enter' && adPlaying()) { showOsd('Ad playing · skip appears when the site allows it', 1600); return true; }
    }
    switch (msg.k) {
      case 'ArrowLeft':  if (video && !current) { seek(video, -SEEK_SECONDS); return true; } move('left'); return true;
      case 'ArrowRight': if (video && !current) { seek(video, SEEK_SECONDS); return true; } move('right'); return true;
      case 'ArrowUp':    move('up'); return true;
      case 'ArrowDown':  move('down'); return true;
      case 'Fullscreen':
        if (document.fullscreenElement) { document.exitFullscreen().catch(() => {}); return { handled: true, filled: false }; }
        if (filled) { setFill(false); return { handled: true, filled: false }; }
        if (setFill(true)) return { handled: true, filled: true };
        return false;                                    // no video here: background toggles the window
      case 'Enter':
        if (alive() && current.el.matches(FS_BUTTON)) {  // the site's own full-screen button
          if (filled) setFill(false); else setFill(true);
          return { handled: true, filled: !!filled };
        }
        if (alive()) { current.el.click(); return true; }
        if (video) { togglePlay(video); return true; }
        move('down');
        return true;
      case 'PlayPause': { const m = mainVideo(); if (m) togglePlay(m.video); return true; }
      case 'Rewind':    { const m = mainVideo(); if (m) seek(m.video, -SEEK_SECONDS); return true; }
      case 'Forward':   { const m = mainVideo(); if (m) seek(m.video, SEEK_SECONDS); return true; }
      case 'VolumeUp':   { const m = mainVideo(); if (m) changeVolume(m.video, 0.1); else showOsd('No video playing'); return true; }
      case 'VolumeDown': { const m = mainVideo(); if (m) changeVolume(m.video, -0.1); else showOsd('No video playing'); return true; }
      case 'Mute':       { const m = mainVideo(); if (m) changeVolume(m.video, 0); else showOsd('No video playing'); return true; }
      case 'Back':
        if (filled) { setFill(false); return true; }
        if (current) { current = null; placeRing(); }
        if (document.fullscreenElement) { document.exitFullscreen().catch(() => {}); return true; }
        return goBackInPage();
      case 'Search': {
        const f = findSearchField();
        if (f) { setCurrent({ el: f, box: f }); return true; }
        return false;
      }
    }
    return false;
  }

  chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
    hideCursor();
    let result = false;
    try { result = handle(msg); } catch (err) { console.warn('[TVX]', err); }
    reply(typeof result === 'object' && result ? result : { handled: !!result });
  });
})();
