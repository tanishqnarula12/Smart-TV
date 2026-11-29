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
                 "volume up", "skip", "sleep in 30 minutes"... run right
                 here, anything else goes back to TVX (background.js)
     text/submit type into the page's search box from the phone keyboard
     ptr/click/scroll  the phone's touchpad mouse: a pointer drawn on the page
     YouTube's TV app (youtube.com/tv) drives itself with arrow keys, so
                 there the remote's keys are passed on as key presses
     media       play/pause for music left playing in the background (Now playing)
   Kept light: the work only happens when a remote button is pressed.
   (TVX itself is handled by bridge.js; Continue watching by watch.js.)
   ========================================================================= */
(() => {
  'use strict';
  if (window.top !== window) return;                    // not inside iframes
  if (location.port === '8000') return;                 // TVX itself: see bridge.js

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

  // YouTube's TV app: its Skip button takes the focus by itself when skipping is
  // allowed, and is pressed with OK (Enter), like on a TV. A click does nothing there.
  const TV_SKIP = 'ytlr-skip-button-renderer';
  function tvSkipButton() {
    const b = document.querySelector(TV_SKIP);
    return b && b.getBoundingClientRect().width > 3 ? b : null;
  }
  function pressTvSkip(btn) {
    pressed.add(btn);
    if (!(document.activeElement && document.activeElement.closest(TV_SKIP))) btn.focus?.();
    tvKey('Enter');
    setTimeout(() => showOsd(tvSkipButton() === btn ? 'This ad can’t be skipped yet' : '⏭  Ad skipped', 1400), 600);
  }

  // Look for a Skip button twice a second, but only while a video is on the page
  // and the tab is visible (cheap: the search is limited to the player).
  let lastSkip = null;
  setInterval(() => {
    if (document.hidden || !document.querySelector('video')) return;
    if (isYouTubeTV()) {
      const tb = tvSkipButton();
      if (!tb) { lastSkip = null; return; }
      if (autoSkip) { if (!pressed.has(tb)) pressTvSkip(tb); return; }
      if (tb !== lastSkip) showOsd('Ad · press OK to skip', 4000);
      lastSkip = tb;
      return;
    }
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

  /* Sleep timer by voice, without leaving the app ("sleep in 30 minutes",
     "set a sleep timer for an hour", "cancel the sleep timer"). Returns
     minutes (0 = cancel), or null if it's not a sleep phrase. */
  const WORD_NUMBERS = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, ten: 10, fifteen: 15, twenty: 20, thirty: 30, forty: 40, 'forty five': 45, sixty: 60, ninety: 90 };
  function sleepMinutes(t) {
    if (/^(cancel|stop|turn off|remove|clear)( the)? sleep( timer)?$|^sleep timer off$/.test(t)) return 0;
    const m = t.match(/^(?:set )?(?:a |the )?sleep(?: timer)?(?: (?:in|for|after))? (half an?|\d+|[a-z]+(?: five)?) ?(minutes?|mins?|hours?|hrs?)$/);
    if (!m) return null;
    const n = /^half/.test(m[1]) ? 0.5 : /^\d+$/.test(m[1]) ? Number(m[1]) : WORD_NUMBERS[m[1]];
    if (!n) return null;
    return Math.min(600, Math.max(1, Math.round(/^h/.test(m[2]) ? n * 60 : n)));
  }

  /* Voice inside an app. Returns true if handled here; anything else goes to
     TVX ("open Netflix", "lofi beats on YouTube", "home"...). Understood here:
       pause / play / resume                     mute / unmute / louder / quieter
       next / next episode / previous / skip ad  subtitles on / off
       skip 30 seconds / back 2 minutes / rewind faster / slower / normal speed
       go back                                   full screen / exit full screen
       search for … / play … / watch … / find …  -> searched in THIS app
       sleep in 30 minutes / cancel the sleep timer                              */
  const SITE_SEARCH = [   // apps whose search box isn't always on screen
    [/(^|\.)youtube\.com$/, (q) => `https://www.youtube.com/results?search_query=${q}`],
    [/(^|\.)netflix\.com$/, (q) => `https://www.netflix.com/search?q=${q}`],
    [/(^|\.)primevideo\.com$/, (q) => `https://www.primevideo.com/search/?phrase=${q}`],
    [/(^|\.)hotstar\.com$/, (q) => `https://www.hotstar.com/in/explore?search_query=${q.replace(/%20/g, '+')}`],   // as Hotstar's own links
    [/(^|\.)spotify\.com$/, (q) => `https://open.spotify.com/search/${q}`],
  ];
  const NUMBER_WORDS = { a: 1, an: 1, one: 1, two: 2, three: 3, five: 5, ten: 10, fifteen: 15, twenty: 20, thirty: 30, forty: 40, 'forty five': 45, sixty: 60, ninety: 90 };
  const num = (w) => (/^\d+$/.test(w) ? Number(w) : NUMBER_WORDS[w]);

  function searchHere(query) {
    const q = query.trim();
    if (!q) return false;
    if (isYouTubeTV()) { tvSearch(q); showOsd(`🔎  ${q}`, 1500); return true; }
    const field = findSearchField();
    if (field && field.getClientRects().length) {
      typeText(q);
      submitText();
      showOsd(`🔎  ${q}`, 1500);
      return true;
    }
    const site = SITE_SEARCH.find(([re]) => re.test(location.hostname));
    if (!site) return false;                              // no search here: TVX searches YouTube/Google
    location.assign(site[1](encodeURIComponent(q)));
    return true;
  }

  function voiceHere(text) {
    const t = text.toLowerCase().replace(/[.,!?]+$/, '').replace(/\s+/g, ' ').trim();
    const sleep = sleepMinutes(t);
    if (sleep !== null) {
      try { chrome.runtime.sendMessage({ cmd: { sleep } }).catch(() => {}); } catch {}
      showOsd(sleep ? `💤  Sleep in ${sleep} min` : '💤  Sleep timer off', 1800);
      return true;
    }
    // Goes to TVX: other apps and sites, and TVX's own commands.
    if (/ on (youtube|netflix|spotify|google|prime( video)?|hotstar|jio ?hotstar)$/.test(t)) return false;
    if (/^(open|launch|start|go to|switch to) /.test(t) || /^(go )?(to )?home( screen)?$|^settings$/.test(t)) return false;

    if (/^(go )?back$/.test(t)) { if (!goBackInPage()) return false; showOsd('←  Back'); return true; }
    const m = mainVideo();
    const v = m ? m.video : (mediaEls().find((x) => !x.paused || x.currentTime > 0) || null);
    if (/^(next|next (episode|video|song|track|one)|skip (this )?(song|track|video|episode)|play next)$/.test(t)) return mediaCommand('next') || (showOsd('No next here'), true);
    if (/^(previous|previous (episode|video|song|track|one)|last (song|video)|go to (the )?previous( one)?)$/.test(t)) return mediaCommand('prev') || (showOsd('No previous here'), true);
    if (/^skip (the )?ads?$/.test(t)) {
      const btn = isYouTubeTV() ? tvSkipButton() : skipButton();
      if (btn) { if (isYouTubeTV()) pressTvSkip(btn); else pressSkip(btn); } else showOsd(adPlaying() ? 'This ad can’t be skipped yet' : 'No ad to skip', 1400);
      return true;
    }
    const cc = t.match(/^(?:turn |switch )?(?:subtitles?|captions?|cc)(?: (on|off))?$|^(?:turn |switch )(on|off) (?:the )?(?:subtitles?|captions?)$/);
    if (cc) {
      const want = cc[1] || cc[2];
      const now = captions(v);
      if (!now.has) { showOsd('No subtitles here'); return true; }
      if (!want || (want === 'on') !== now.on) toggleCaptions(v); else showOsd(now.on ? 'Subtitles on' : 'Subtitles off');
      return true;
    }
    if (/^(full ?screen|go full ?screen|make it (full ?screen|bigger))$/.test(t)) { if (!filled) setFill(true); return true; }
    if (/^(exit|leave|close) full ?screen$|^(small|smaller) screen$/.test(t)) { if (filled) setFill(false); return true; }
    const jump = t.match(/^(?:skip|forward|go forward|fast forward|jump)(?: ahead)?(?: by)? (\d+|[a-z]+(?: five)?) ?(seconds?|secs?|minutes?|mins?)$|^(?:go )?back(?: by)? (\d+|[a-z]+(?: five)?) ?(seconds?|secs?|minutes?|mins?)$|^rewind (\d+|[a-z]+(?: five)?) ?(seconds?|secs?|minutes?|mins?)$/);
    if (jump && v) {
      const n = num(jump[1] || jump[3] || jump[5]);
      const unit = jump[2] || jump[4] || jump[6];
      if (n) { seek(v, (jump[1] ? 1 : -1) * n * (/^m/.test(unit) ? 60 : 1)); return true; }
    }
    if (v) {
      if (/^(pause|stop)( it| the video| the song| this| playback)?$/.test(t)) { if (!v.paused) togglePlay(v); else showOsd('❚❚  Paused'); return true; }
      if (/^(play|resume|continue|unpause|start)( it| the video| the song| playing| playback)?$/.test(t)) { if (v.paused) togglePlay(v); else showOsd('▶  Play'); return true; }
      if (/^(un ?mute|mute)( it| the (video|sound|tv))?$/.test(t)) { if (v.muted !== /^mute/.test(t)) changeVolume(v, 0); else showOsd(v.muted ? '🔇  Muted' : '🔊  Sound on'); return true; }
      if (/^(volume up|louder|increase (the )?volume|turn (it )?up)$/.test(t)) { changeVolume(v, 0.2); return true; }
      if (/^(volume down|quieter|softer|decrease (the )?volume|turn (it )?down|lower (the )?volume)$/.test(t)) { changeVolume(v, -0.2); return true; }
      if (/^(skip|forward|fast forward|skip ahead)$/.test(t)) { seek(v, 30); return true; }
      if (/^(rewind|go back a bit|back a bit|back 10)$/.test(t)) { seek(v, -SEEK_SECONDS); return true; }
      if (/^(faster|speed up|play faster)$/.test(t) && !isNetflix) { v.playbackRate = Math.min(2, v.playbackRate + 0.25); showOsd(`Speed ${v.playbackRate}×`); return true; }
      if (/^(slower|slow down|play slower)$/.test(t) && !isNetflix) { v.playbackRate = Math.max(0.5, v.playbackRate - 0.25); showOsd(`Speed ${v.playbackRate}×`); return true; }
      if (/^(normal speed|regular speed|reset (the )?speed)$/.test(t)) { v.playbackRate = 1; showOsd('Speed 1×'); return true; }
    } else if (/^(pause|play|resume|stop)$/.test(t)) {
      return mediaCommand(t === 'pause' || t === 'stop' ? 'pause' : 'toggle');
    }
    // "search for …", "play …", "watch …": in this app.
    const s = t.match(/^(?:search(?: for)?|find|look (?:up|for)|play|watch|show me|put on) (.+)$/);
    if (s) return searchHere(text.replace(/^\s*(search( for)?|find|look (up|for)|play|watch|show me|put on)\s+/i, '').replace(/[.!?]+$/, ''));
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

  /* ---------- YouTube's TV app ----------
     youtube.com/tv is built for a TV remote: it moves its own focus with the
     arrow keys, OK is Enter and Back is Escape. So no ring here: the
     remote's keys are passed on as key presses. On YouTube's home screen,
     Back goes to TVX. Phone typing opens YouTube's search for that text. */
  const isYouTubeTV = () => location.hostname === 'www.youtube.com' && location.pathname.startsWith('/tv');
  const TV_KEYS = { ArrowUp: 38, ArrowDown: 40, ArrowLeft: 37, ArrowRight: 39, Enter: 13, Back: 27 };
  let tvSearchTimer = 0;
  let tvSearchText = '';

  function tvKey(k) {
    const key = k === 'Back' ? 'Escape' : k;
    const o = { key, code: key, keyCode: TV_KEYS[k], which: TV_KEYS[k], bubbles: true, cancelable: true, composed: true };
    const target = document.activeElement || document.body;
    target.dispatchEvent(new KeyboardEvent('keydown', o));
    target.dispatchEvent(new KeyboardEvent('keyup', o));
  }
  const tvSearch = (text) => { if (text.trim()) location.hash = '#/search?q=' + encodeURIComponent(text.trim()); };

  function handleYouTubeTV(msg) {
    if (msg.t === 'text') {
      tvSearchText = String(msg.v ?? '');
      clearTimeout(tvSearchTimer);
      tvSearchTimer = setTimeout(() => tvSearch(tvSearchText), 700);   // search once you pause typing
      return true;
    }
    if (msg.t === 'submit') {
      // Enter on the phone: search, then move down from YouTube's on-screen
      // keyboard to the first result, so OK plays it.
      clearTimeout(tvSearchTimer);
      tvSearch(tvSearchText);
      let tries = 0;
      const toResults = () => {
        const el = document.activeElement;
        if ((el && el.closest('yt-lockup-view-model, ytlr-tile-renderer')) || tries++ > 8) return;
        tvKey('ArrowDown');
        setTimeout(toResults, 300);
      };
      setTimeout(toResults, 1500);
      return true;
    }
    if (msg.t !== 'key') return undefined;
    if (msg.k in TV_KEYS) {
      if (msg.k === 'Back' && /^#?\/?$/.test(location.hash)) return false;   // YouTube's home: back to TVX
      tvKey(msg.k);
      return true;
    }
    if (msg.k === 'Search') { location.hash = '#/search'; return true; }
    if (msg.k === 'Forward' && tvSkipButton()) { pressTvSkip(tvSkipButton()); return true; }   // ⏩ skips an ad
    if (msg.k === 'Fullscreen') return false;          // already full screen: the window toggles
    return undefined;                                  // media and volume keys: handled below
  }

  /* ---------- Touchpad mouse (phone) ----------
     The phone's touchpad "Mouse" mode moves a pointer drawn on the page; a
     tap clicks whatever is under it, two fingers scroll. For the odd page
     that needs a mouse: sign-in pages, cookie banners, menus. */
  let cursor = null;
  let px = -1, py = -1;
  let cursorTimer = 0;
  let hoverAt = 0;

  function showCursor() {
    if (!cursor || !cursor.isConnected) {
      cursor = document.createElement('div');
      cursor.id = 'tvx-cursor';
      (document.body || document.documentElement).append(cursor);
    }
    if (px < 0) { px = innerWidth / 2; py = innerHeight / 2; }
    px = Math.min(Math.max(px, 0), innerWidth - 3);
    py = Math.min(Math.max(py, 0), innerHeight - 3);
    cursor.style.transform = `translate(${Math.round(px)}px, ${Math.round(py)}px)`;
    cursor.classList.add('is-on');
    clearTimeout(cursorTimer);
    cursorTimer = setTimeout(() => cursor.classList.remove('is-on'), 6000);
  }

  const mouseOpts = () => ({ bubbles: true, cancelable: true, composed: true, view: window, clientX: px, clientY: py, button: 0 });

  function movePointer(dx, dy) {
    if (current) { current = null; placeRing(); }       // one pointer at a time: the ring steps aside
    if (px < 0) { px = innerWidth / 2; py = innerHeight / 2; }   // first move: start from the middle
    px += Number(dx) || 0;
    py += Number(dy) || 0;
    showCursor();
    // Menus and players that react to hovering (YouTube's controls) see the pointer, a few times a second.
    const now = performance.now();
    if (now - hoverAt > 120) {
      hoverAt = now;
      const el = document.elementFromPoint(px, py);
      if (el) { el.dispatchEvent(new MouseEvent('mouseover', mouseOpts())); el.dispatchEvent(new MouseEvent('mousemove', mouseOpts())); }
    }
  }

  function clickPointer() {
    showCursor();
    const el = document.elementFromPoint(px, py);
    if (!el) return;
    const opts = mouseOpts();
    const pointer = { ...opts, pointerId: 1, pointerType: 'mouse', isPrimary: true };
    el.dispatchEvent(new PointerEvent('pointerdown', pointer));
    el.dispatchEvent(new MouseEvent('mousedown', opts));
    const focusable = el.closest(FOCUSABLE);
    if (focusable) { try { focusable.focus({ preventScroll: true }); } catch {} }
    el.dispatchEvent(new PointerEvent('pointerup', pointer));
    el.dispatchEvent(new MouseEvent('mouseup', opts));
    el.dispatchEvent(new MouseEvent('click', opts));
    cursor.classList.remove('is-click');
    void cursor.offsetWidth;
    cursor.classList.add('is-click');
  }

  function scrollPointer(dx, dy) {
    showCursor();
    // Scroll the box under the pointer if it scrolls (a list, a menu), else the page.
    let el = document.elementFromPoint(px, py);
    while (el && el !== document.body && el !== document.documentElement) {
      const cs = getComputedStyle(el);
      if ((/(auto|scroll)/.test(cs.overflowY) && el.scrollHeight > el.clientHeight + 2) ||
          (/(auto|scroll)/.test(cs.overflowX) && el.scrollWidth > el.clientWidth + 2)) break;
      el = el.parentElement;
    }
    const target = el && el !== document.body && el !== document.documentElement ? el : window;
    target.scrollBy({ left: Number(dx) || 0, top: Number(dy) || 0 });
  }

  /* ---------- Now playing: music left playing in the background ----------
     Home from a page playing sound with no video on screen keeps it playing
     (background.js asks 'np-info'). TVX can pause/play it; 'pause' is also
     sent to every tab by the sleep timer. Some players (Spotify) don't put
     their media element in the page, so their own Play/Pause button is used. */
  const PLAY_BUTTONS = [
    '[data-testid="control-button-playpause"]', '#play-pause-button', '.ytp-play-button',
    'button[aria-label^="Pause" i]', 'button[aria-label^="Play" i]',
  ].join(',');
  const mediaEls = () => [...document.querySelectorAll('video, audio')];

  function nowPlayingMeta() {
    const md = navigator.mediaSession && navigator.mediaSession.metadata;
    const art = md && md.artwork && md.artwork.length ? md.artwork[md.artwork.length - 1].src : '';
    const title = (md && md.title) || document.title.replace(/\s*[-–|•]\s*(Spotify|YouTube Music|YouTube|JioSaavn|Gaana|Wynk Music)\s*$/i, '');
    return { title: String(title || location.hostname).slice(0, 140), artist: String((md && md.artist) || '').slice(0, 140), artwork: /^https?:/.test(art) ? art : '' };
  }

  // Music, not video: a music app (YouTube Music shows a big video player even
  // for songs), or anything making sound with no video covering much of the screen.
  const MUSIC_SITES = /(^|\.)(music\.youtube\.com|spotify\.com|jiosaavn\.com|gaana\.com|wynk\.in|soundcloud\.com|music\.apple\.com|music\.amazon\.[a-z.]+|hungama\.com|deezer\.com|tidal\.com)$/;
  function isMusicPage() {
    if (MUSIC_SITES.test(location.hostname)) return true;
    const m = mainVideo();
    return !(m && m.coverage > 0.25 && !m.video.paused);
  }

  function mediaCommand(a, value) {
    const playing = mediaEls().filter((m) => !m.paused);
    if (a === 'pause') {
      playing.forEach((m) => m.pause());
      if (filled) setFill(false);
      if (!playing.length) {
        const btn = document.querySelector('button[aria-label^="Pause" i], [data-testid="control-button-playpause"][aria-label^="Pause" i]');
        if (btn) btn.click();
      }
      return true;
    }
    const el = playing[0] || (mainVideo() || {}).video || mediaEls().find((m) => m.currentTime > 0);
    if (a === 'toggle' || a === 'PlayPause') {
      if (el) togglePlay(el);
      else { const btn = document.querySelector(PLAY_BUTTONS); if (btn) btn.click(); }
      return true;
    }
    if (a === 'next' || a === 'prev') {
      const btn = findButton(a === 'next' ? NEXT_BUTTONS : PREV_BUTTONS);
      if (btn) { btn.click(); showOsd(a === 'next' ? '⏭  Next' : '⏮  Previous'); }
      else if (a === 'prev' && el) { el.currentTime = 0; showOsd('⏮  From the start'); }
      else return false;
      return true;
    }
    if (a === 'cc') return toggleCaptions(el);
    if (!el) return false;
    if (a === 'Rewind') seek(el, -SEEK_SECONDS);
    else if (a === 'Forward') seek(el, SEEK_SECONDS);
    else if (a === 'VolumeUp') changeVolume(el, 0.1);
    else if (a === 'VolumeDown') changeVolume(el, -0.1);
    else if (a === 'Mute') changeVolume(el, 0);
    else if (a === 'seekTo' && canSeek(el)) {
      el.currentTime = Math.min(Math.max(0, Number(value) || 0), el.duration - 1);
      showOsd(`${clock(el.currentTime)} / ${clock(el.duration)}`);
    } else if (a === 'speed' && !isNetflix) {
      const steps = [1, 1.25, 1.5, 2, 0.75];
      el.playbackRate = steps[(steps.indexOf(el.playbackRate) + 1) % steps.length] || 1;
      showOsd(`Speed ${el.playbackRate}×`);
    } else return false;
    return true;
  }

  /* ---------- What's playing, for the phone remote's Now playing panel ----------
     Sent to background.js when something starts, stops, seeks or changes,
     and every 4 s while it plays; background.js passes on the one that
     matters (the app on screen, else music left playing) to the phones.
     Muted previews (YouTube's home page) never count. */
  const NEXT_BUTTONS = '.ytp-next-button, [data-uia="control-next"], [data-testid="control-button-skip-forward"], ytmusic-player-bar .next-button, button[aria-label^="Next" i]';
  const PREV_BUTTONS = '.ytp-prev-button, [data-testid="control-button-skip-back"], ytmusic-player-bar .previous-button, button[aria-label^="Previous" i]';
  const CC_BUTTON = '.ytp-subtitles-button';
  const clock = (t) => {
    t = Math.max(0, Math.floor(t || 0));
    const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), sec = String(t % 60).padStart(2, '0');
    return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
  };
  function findButton(sel) {
    for (const b of document.querySelectorAll(sel)) {
      if (b.disabled || b.getAttribute('aria-disabled') === 'true') continue;
      if (b.getClientRects().length || b.closest('#movie_player, .html5-video-player')) return b;
    }
    return null;
  }
  const canSeek = (v) => !!v && Number.isFinite(v.duration) && v.duration > 0 && !isNetflix;
  function captions(v) {
    const yt = document.querySelector(CC_BUTTON);
    if (yt && yt.getClientRects().length) return { has: true, on: yt.getAttribute('aria-pressed') === 'true' };
    const tracks = v ? [...v.textTracks].filter((t) => t.kind === 'subtitles' || t.kind === 'captions') : [];
    return { has: tracks.length > 0, on: tracks.some((t) => t.mode === 'showing') };
  }
  function toggleCaptions(v) {
    const yt = document.querySelector(CC_BUTTON);
    if (yt && yt.getClientRects().length) { yt.click(); showOsd(yt.getAttribute('aria-pressed') === 'true' ? 'Subtitles on' : 'Subtitles off'); return true; }
    const tracks = v ? [...v.textTracks].filter((t) => t.kind === 'subtitles' || t.kind === 'captions') : [];
    if (!tracks.length) return false;
    const on = tracks.some((t) => t.mode === 'showing');
    tracks.forEach((t, i) => { t.mode = !on && i === 0 ? 'showing' : 'disabled'; });
    showOsd(on ? 'Subtitles off' : 'Subtitles on');
    return true;
  }

  const heard = new WeakSet();     // media that has played with sound (so not a muted preview)
  document.addEventListener('play', (e) => { if (!e.target.muted) heard.add(e.target); }, true);
  document.addEventListener('volumechange', (e) => { if (!e.target.muted && !e.target.paused) heard.add(e.target); }, true);

  // YouTube's TV app sets no title anywhere useful: ask YouTube (oEmbed), once per video.
  const ytTitles = new Map();
  function youtubeTitle(id) {
    if (ytTitles.has(id)) return ytTitles.get(id);
    ytTitles.set(id, '');
    fetch(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent('https://www.youtube.com/watch?v=' + id)}`)
      .then((r) => (r.ok ? r.json() : null)).then((j) => { if (j && j.title) { ytTitles.set(id, j.title); reportSoon(); } }, () => {});
    return '';
  }

  function playingState() {
    // Counts: anything that has played with sound, even if it started before this script loaded.
    const real = (x) => heard.has(x) || (!x.muted && (!x.paused || x.currentTime > 0));
    const m = mainVideo();
    const v = (m && real(m.video) && m.video) || mediaEls().find((x) => real(x) && (!x.paused || x.currentTime > 0)) || null;
    const md = navigator.mediaSession && navigator.mediaSession.metadata;
    const sessionPlaying = navigator.mediaSession && navigator.mediaSession.playbackState !== 'none' && md;
    if (!v && !sessionPlaying) return { media: false };
    const meta = nowPlayingMeta();
    const id = (location.pathname === '/watch' && new URLSearchParams(location.search).get('v')) || ((location.hash.match(/[?&]v=([\w-]{11})/) || [])[1]);
    let title = (md && md.title) || '';
    if (!title && id && location.hostname.endsWith('youtube.com')) title = youtubeTitle(id);
    const og = document.querySelector('meta[property="og:image"]');
    const cc = captions(v);
    return {
      media: true,
      title: String(title || meta.title).slice(0, 140),
      sub: meta.artist,
      site: location.hostname.replace(/^(www|m|open)\./, ''),
      art: meta.artwork || (id ? `https://i.ytimg.com/vi/${id}/mqdefault.jpg` : (og && /^https?:/.test(og.content) ? og.content : '')),
      pos: v ? Math.round(v.currentTime * 10) / 10 : 0,
      dur: v && Number.isFinite(v.duration) ? Math.round(v.duration) : 0,
      paused: v ? v.paused : navigator.mediaSession.playbackState !== 'playing',
      rate: v ? v.playbackRate : 1,
      ad: adPlaying() || !!document.querySelector('ytlr-skip-ad-renderer, ytlr-ad-skip-or-preview'),
      canSeek: canSeek(v),
      canNext: !!findButton(NEXT_BUTTONS),
      canPrev: !!findButton(PREV_BUTTONS) || !!v,
      cc: cc.has ? cc.on : null,
      canSpeed: !!v && !isNetflix,
    };
  }

  let lastState = '';
  let lastSentAt = 0;
  let reportTimer = 0;
  function report() {
    reportTimer = 0;
    const st = playingState();
    const key = JSON.stringify({ ...st, pos: Math.round(st.pos || 0) });
    // Changes go out at once; while playing, a refresh every 4 s keeps the phone's clock honest.
    if (key === lastState && !(st.media && !st.paused && Date.now() - lastSentAt > 3500)) return;
    if (!st.media && lastState === '') return;           // nothing has ever played here
    lastState = key;
    lastSentAt = Date.now();
    try { chrome.runtime.sendMessage({ npState: st }).catch(() => {}); } catch {}
  }
  const reportSoon = () => { if (!reportTimer) reportTimer = setTimeout(report, 150); };
  for (const type of ['play', 'pause', 'seeked', 'ratechange', 'loadedmetadata', 'emptied', 'ended']) {
    document.addEventListener(type, reportSoon, true);
  }
  setInterval(report, 4000);
  setTimeout(report, 600);                   // it may have started before this script loaded
  addEventListener('pagehide', () => { try { chrome.runtime.sendMessage({ npState: { media: false } }).catch(() => {}); } catch {} });

  // While this tab plays in the background, tell TVX when the song changes.
  let lastMeta = '';
  setInterval(() => {
    if (!document.hidden) return;
    const meta = nowPlayingMeta();
    const s = JSON.stringify(meta);
    if (s === lastMeta) return;
    lastMeta = s;
    try { chrome.runtime.sendMessage({ npMeta: meta }).catch(() => {}); } catch {}
  }, 5000);

  /* ---------- A video opened from TVX or the phone fills the screen ----------
     (Continue watching, links sent to the TV.) background.js remembers that
     this tab should; the first time a video plays here, we ask. */
  let askedFill = false;
  function askFill() {
    if (askedFill || isYouTubeTV()) return;
    askedFill = true;
    try {
      chrome.runtime.sendMessage({ askFill: true }).then((r) => {
        if (r && r.fill && !filled) { hideCursor(); setFill(true); }
      }, () => {});
    } catch {}
  }
  document.addEventListener('playing', (e) => {
    const m = mainVideo();
    if (e.target instanceof HTMLVideoElement && m && m.video === e.target) askFill();
  }, true);
  // The video may already be playing before this script loads.
  { const m = mainVideo(); if (m && !m.video.paused) askFill(); }

  /* ---------- Commands from background.js ---------- */
  function handle(msg) {
    if (msg.t === 'np-info') return { keep: isMusicPage(), meta: nowPlayingMeta() };
    if (msg.t === 'media') { const r = mediaCommand(String(msg.a), msg.v); reportSoon(); return r; }
    if (msg.t === 'osd') { showOsd(String(msg.v || ''), Number(msg.ms) || 2000); return true; }
    if (msg.t === 'ptr') { movePointer(msg.dx, msg.dy); return true; }
    if (msg.t === 'click') { clickPointer(); return true; }
    if (msg.t === 'scroll') { scrollPointer(msg.dx, msg.dy); return true; }
    if (isYouTubeTV()) {
      const r = handleYouTubeTV(msg);
      if (r !== undefined) return r;
    }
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

  /* Chrome's autoplay rule: this page may only unmute or start a video with
     sound after a real press (see background.js, SOUND AND PLAY ON NEW SITES).
     Before the first press that could need sound, ask the extension to give
     the page one; never on pages without video or audio, never for Pause. */
  const SOUND_KEYS = new Set(['Enter', 'PlayPause', 'Forward', 'Rewind', 'VolumeUp', 'VolumeDown', 'Mute', 'Fullscreen']);
  let unlocking = null;
  function needsUnlock(msg) {
    if (!navigator.userActivation || navigator.userActivation.hasBeenActive) return false;
    if (!document.querySelector('video, audio') && !(navigator.mediaSession && navigator.mediaSession.metadata)) return false;
    return (msg.t === 'key' && SOUND_KEYS.has(msg.k)) || (msg.t === 'media' && msg.a !== 'pause')
      || msg.t === 'click' || (msg.t === 'voice' && msg.s === 'final');
  }
  function unlock() {
    unlocking ||= chrome.runtime.sendMessage({ activate: true }).catch(() => null).finally(() => { unlocking = null; });
    return unlocking;
  }

  const MESSAGES = new Set(['key', 'text', 'submit', 'voice', 'ptr', 'click', 'scroll', 'media', 'np-info', 'osd']);
  chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
    if (!msg || !MESSAGES.has(msg.t)) return;          // not for us
    if (msg.t !== 'media' && msg.t !== 'np-info' && msg.t !== 'osd') hideCursor();
    const run = () => {
      let result = false;
      try { result = handle(msg); } catch (err) { console.warn('[TVX]', err); }
      reply(typeof result === 'object' && result ? result : { handled: !!result });
    };
    if (needsUnlock(msg)) { unlock().then(run, run); return true; }   // answers after the page is unlocked
    run();
  });
})();
