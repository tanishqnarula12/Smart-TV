/* =========================================================================
   TVX — app.js
   -------------------------------------------------------------------------
   1. CONFIG       settings, search engines, apps, sections   <- edit here
   2. CORE         tiny event bus + the public `window.TVX` API
   3. RENDER       section renderers (add new kinds of shelf here)
   4. CLOCK
   5. SEARCH       filters apps as you type, then searches the web
   6. NAVIGATION   arrow-key focus movement + Back/Escape
   7. LAUNCH       opens apps and search results
   8. MODULES      plug-in point; built-in phone-remote receiver
   9. BOOT
   Extra features live in modules/ (settings.js, screensaver.js, voice.js)
   and use only the public TVX API, so each can be removed on its own.
   ========================================================================= */
(() => {
  'use strict';

  /* =======================================================================
     1. CONFIG
     ======================================================================= */

  const SETTINGS = {
    clock24h: false,          // true = 21:45, false = 9:45 PM
    screensaverMinutes: 5,    // idle minutes before the screensaver (0 = off)
    openInNewTab: false,      // false = the app replaces the dashboard (TV-style)
    defaultEngine: 'google',  // engine used when Enter finds no matching app
    launchDelayMs: 220,       // length of the launch animation before navigating
  };

  /* Each engine's search URL; the query is URL-encoded and added to the end.
     tvUrl is used instead when YouTube's TV app is on (see YOUTUBE_TV below). */
  const SEARCH_ENGINES = [
    { id: 'google',  name: 'Google',  url: 'https://www.google.com/search?q=' },
    { id: 'youtube', name: 'YouTube', url: 'https://www.youtube.com/results?search_query=', tvUrl: 'https://www.youtube.com/tv#/search?q=' },
  ];

  /* ---- Apps -------------------------------------------------------------
     To ADD an app, copy a line and change it:
       id     unique, lowercase, no spaces
       name   label shown on the card
       url    page that opens when the card is selected
       color  card colour (any CSS colour)
       logo   optional image shown large on the card (put white SVGs in icons/)
       badge  text shown instead when there's no logo: a few letters or a wordmark
       desc   one line shown under the app name in the spotlight when it's focused
       tags   optional extra words the search box should match
       tvUrl  optional TV version of the site, used when TV apps are on (Settings)
     To REMOVE an app, delete its line. To REORDER, move the lines.
  ------------------------------------------------------------------------ */
  const APPS = [
    { id: 'youtube',   name: 'YouTube',         url: 'https://www.youtube.com',          color: '#e62117', logo: 'icons/youtube.svg', desc: 'Videos, music and live streams', tags: ['video'],
      tvUrl: 'https://www.youtube.com/tv', tvDesc: 'YouTube’s TV app, made for the remote' },
    { id: 'netflix',   name: 'Netflix',         url: 'https://www.netflix.com',          color: '#b20710', logo: 'icons/netflix.svg', desc: 'Movies, series and Netflix originals', tags: ['movies', 'series'] },
    { id: 'prime',     name: 'Prime Video',     url: 'https://www.primevideo.com',       color: '#0f79d0', badge: 'prime video',      desc: 'Movies, series and Amazon Originals', tags: ['amazon', 'movies'] },
    { id: 'hotstar',   name: 'JioHotstar',      url: 'https://www.hotstar.com',          color: '#1b3f9c', badge: 'JioHotstar',       desc: 'Cricket, sports, movies and shows', tags: ['cricket', 'sports', 'disney'] },
    { id: 'spotify',   name: 'Spotify',         url: 'https://open.spotify.com',         color: '#1aa34a', logo: 'icons/spotify.svg', desc: 'Music and podcasts', tags: ['music', 'podcasts'] },
    { id: 'google',    name: 'Google',          url: 'https://www.google.com',           color: '#3b6fd8', logo: 'icons/google.svg',  desc: 'Search the web', tags: ['web', 'search'] },
    { id: 'twitch',    name: 'Twitch',          url: 'https://www.twitch.tv',            color: '#7a3fe0', logo: 'icons/twitch.svg',  desc: 'Live streams and gaming', tags: ['live', 'streams', 'gaming'] },
    { id: 'ytlibrary', name: 'YouTube Library', url: 'https://www.youtube.com/feed/you', color: '#5b2a2a', logo: 'icons/library.svg', desc: 'Your playlists, history and Watch Later', tags: ['playlists', 'history', 'watch later'] },
  ];

  /* ---- Sections (rows on the dashboard) ---------------------------------
     Rows render top to bottom in this order. `type` picks a renderer
     from section 3; `apps` is the only built-in type.
     To add a second row of apps:
       { id: 'music', title: 'Music', type: 'apps', items: [ ...app objects ] }
     For a new kind of row (local media, widgets...), register a renderer
     with TVX.registerSection('media', fn) and add { type: 'media', ... }.
  ------------------------------------------------------------------------ */
  /* ---- Saved preferences ------------------------------------------------
     Choices made in the Settings screen (modules/settings.js) are saved in
     this browser and override the defaults above. Apps added there are
     appended to APPS.
  ------------------------------------------------------------------------ */
  const PREFS_KEY = 'tvx:prefs';
  const prefs = (() => { try { return JSON.parse(localStorage.getItem(PREFS_KEY)) || {}; } catch { return {}; } })();
  for (const k of ['clock24h', 'screensaverMinutes']) if (k in prefs) SETTINGS[k] = prefs[k];
  if (Array.isArray(prefs.customApps)) APPS.push(...prefs.customApps);
  function savePrefs() {
    try { localStorage.setItem(PREFS_KEY, JSON.stringify(prefs)); } catch { /* storage full or blocked */ }
  }

  /* Rows added by modules (Continue watching, On this device) use
     TVX.makeShelf() and sit below these, ordered by `order`. */
  const SECTIONS = [
    { id: 'apps', title: 'Apps', type: 'apps', items: APPS, order: 0 },
  ];

  /* =======================================================================
     2. CORE: event bus and public API
     -----------------------------------------------------------------------
     Events emitted: 'ready', 'focus', 'search', 'launch'.
       TVX.on('launch', ({ url, item }) => console.log('opening', url));
     ======================================================================= */
  const listeners = {};
  const on = (event, fn) => ((listeners[event] ||= []).push(fn), fn);
  const emit = (event, data) => (listeners[event] || []).forEach((fn) => {
    try { fn(data); } catch (err) { console.error(`[TVX] "${event}" handler failed`, err); }
  });

  const $ = (sel, root = document) => root.querySelector(sel);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');

  /* ---- TVX Companion (the Chrome extension) ------------------------------
     Its bridge script marks <html data-tvx-companion="1"> and talks to this
     page with window messages:
       page -> extension  {tvxCmd: {...}}    e.g. {sleep: 30}, {np: 'toggle'}
       extension -> page  {tvxData: {...}}   continue, nowPlaying, sleepAt
     Modules listen with TVX.on('companion', data). */
  const hasCompanion = () => document.documentElement.dataset.tvxCompanion === '1';
  const companion = {
    data: {},
    available: hasCompanion,
    send(cmd) {
      if (!hasCompanion()) return false;
      postMessage({ tvxCmd: cmd }, location.origin);
      return true;
    },
  };
  addEventListener('message', (e) => {
    if (e.source !== window || e.origin !== location.origin || !e.data || typeof e.data.tvxData !== 'object') return;
    Object.assign(companion.data, e.data.tvxData);
    emit('companion', companion.data);
  });

  // YouTube's TV app needs the extension (it makes Chrome look like a TV to YouTube).
  const tvApps = () => prefs.tvApps !== false && hasCompanion();
  const appUrl = (app) => (app.tvUrl && tvApps() ? app.tvUrl : app.url);

  const dom = {
    sections: $('#sections'),
    input: $('#search-input'),
    form: $('#search'),
    actions: $('#search-actions'),
    digits: $('#clock-digits'),
    sec: $('#clock-sec'),
    ampm: $('#clock-ampm'),
    date: $('#clock-date'),
    overlays: $('#overlays'),
    greeting: $('#greeting'),
    spotlight: $('#spotlight'),
    spotTitle: $('#spot-title'),
    spotDesc: $('#spot-desc'),
    ambient: [...document.querySelectorAll('.ambient i')],
    offline: $('#offline'),
  };

  /* =======================================================================
     3. RENDER
     -----------------------------------------------------------------------
     A renderer takes a section config and returns a DOM element.
     Anything inside it with `data-nav` can be reached with the arrow keys.
     ======================================================================= */
  const renderers = {
    apps(section) {
      const shelf = document.createElement('section');
      shelf.className = 'shelf shelf--apps';
      shelf.dataset.section = section.id;
      shelf.innerHTML = `
        <h2 class="shelf-title">${esc(section.title)}</h2>
        <div class="grid" role="list"></div>
        <p class="empty" hidden></p>`;
      const grid = $('.grid', shelf);
      section.items.forEach((app, i) => grid.appendChild(appCard(app, i)));
      return shelf;
    },
  };

  const itemsById = new Map();   // card id -> app config, used by search and launch

  /* Cards. An item is an app (logo or wordmark), or with `media: true` a
     picture card: `image` (thumbnail; `glyph` SVG when there's none), `meta`
     (small line under the title) and `progress` (0..1, the red bar). An item
     can carry `action(item)` to run instead of opening `url`. */
  function appCard(app, index) {
    itemsById.set(app.id, app);
    // A <button>, not a link: links make Chrome show the URL in a bubble at the
    // bottom of the screen whenever a card is focused.
    const card = document.createElement('button');
    card.type = 'button';
    card.className = 'card';
    card.dataset.nav = '';
    card.dataset.id = app.id;
    card.setAttribute('aria-label', app.name);
    card.style.setProperty('--c', app.color || '#333');
    card.style.setProperty('--i', index);
    const label = app.badge || app.name;
    if (app.media) {
      card.classList.add('card--media');
      const progress = Number(app.progress);
      card.innerHTML = `
        <span class="card-art">${app.glyph || ''}</span>
        ${app.image ? `<img class="card-thumb" src="${esc(app.image)}" alt="" loading="lazy" decoding="async" draggable="false" referrerpolicy="no-referrer">` : ''}
        <span class="card-info">
          <span class="card-title">${esc(app.name)}</span>
          ${app.meta ? `<span class="card-meta">${esc(app.meta)}</span>` : ''}
        </span>
        ${progress > 0 ? `<span class="card-progress"><i style="scale:${Math.min(1, progress).toFixed(3)} 1"></i></span>` : ''}`;
      const img = $('.card-thumb', card);
      if (img) img.addEventListener('error', () => img.remove(), { once: true });   // broken thumbnail: show the glyph
      return card;
    }
    if (app.logo) {
      // width/height attributes keep the logo small even before style.css has loaded.
      card.innerHTML = `
        <span class="card-badge"><img class="card-logo" src="${esc(app.logo)}" alt="" width="56" height="56" decoding="async" draggable="false"></span>
        <span class="card-name">${esc(app.name)}</span>`;
    } else {
      // A text wordmark already names the app, so the label underneath is skipped.
      card.classList.add('card--wordmark');
      card.innerHTML = `
        <span class="card-badge"><span class="card-word${label.length > 4 ? ' card-word--long' : ''}">${esc(label)}</span></span>`;
    }
    return card;
  }

  // Rows are kept in `order` (data-order), whoever adds them.
  function placeShelf(shelf, order) {
    shelf.dataset.order = order;
    const next = [...dom.sections.children].find((s) => Number(s.dataset.order || 0) > order);
    dom.sections.insertBefore(shelf, next || null);
  }

  // Re-renders the SECTIONS rows. Rows added with makeShelf() are left alone.
  function render() {
    for (const shelf of dom.sections.querySelectorAll('[data-rendered]')) {
      for (const card of shelf.querySelectorAll('.card')) itemsById.delete(card.dataset.id);
      shelf.remove();
    }
    for (const section of SECTIONS) {
      const renderer = renderers[section.type];
      if (!renderer) { console.warn(`[TVX] No renderer for section type "${section.type}"`); continue; }
      const shelf = renderer(section);
      shelf.dataset.rendered = '';
      placeShelf(shelf, section.order ?? 0);
    }
  }

  /* ---- makeShelf(): a row a module fills in later -------------------------
       const row = TVX.makeShelf({ id: 'continue', title: 'Continue watching', order: 10 });
       row.setItems([{ id, name, url, media: true, image, meta, progress }, ...]);
     A row with no items is hidden. `rail: true` (default) is one line that
     scrolls sideways, like a TV; rows with hideOnSearch disappear while a
     search is typed. Focus stays on the same card when the items change. */
  function makeShelf({ id, title, order = 50, rail = true, hideOnSearch = true }) {
    const shelf = document.createElement('section');
    shelf.className = 'shelf shelf--row';
    shelf.dataset.section = id;
    if (hideOnSearch) shelf.dataset.hideOnSearch = '';
    shelf.hidden = true;
    shelf.innerHTML = `<h2 class="shelf-title"></h2><div class="${rail ? 'rail' : 'grid'}" role="list"></div>`;
    $('.shelf-title', shelf).textContent = title;
    const list = $('[role=list]', shelf);
    placeShelf(shelf, order);
    return {
      el: shelf,
      setTitle(text) { $('.shelf-title', shelf).textContent = text; },
      setItems(items) {
        const had = shelf.contains(document.activeElement) ? document.activeElement : null;
        const hadIndex = had ? [...list.children].indexOf(had) : -1;
        for (const card of list.children) itemsById.delete(card.dataset.id);
        list.replaceChildren(...items.map((item, i) => appCard(item, i)));
        shelf.hidden = items.length === 0;
        if (had) {
          const again = list.querySelector(`[data-id="${CSS.escape(had.dataset.id)}"]`)
            || list.children[Math.min(hadIndex, list.children.length - 1)];
          focusEl(again || firstCard());
        }
      },
    };
  }

  /* =======================================================================
     4. CLOCK
     Updates once a minute, on the minute, so it costs nothing in between.
     ======================================================================= */
  let clockTimer;
  let lastMinuteKey = '';

  function tick() {
    const now = new Date();
    const parts = new Intl.DateTimeFormat(undefined, {
      hour: 'numeric', minute: '2-digit', hour12: !SETTINGS.clock24h,
    }).formatToParts(now);
    const main = parts.filter((p) => p.type !== 'dayPeriod').map((p) => p.value).join('').trim();
    const period = parts.find((p) => p.type === 'dayPeriod');

    rollText(dom.digits, main);
    rollText(dom.sec, String(now.getSeconds()).padStart(2, '0'));
    dom.ampm.textContent = period ? period.value.toUpperCase() : '';

    // Date and greeting only change once a minute.
    const minuteKey = main + now.getDate();
    if (minuteKey !== lastMinuteKey) {
      lastMinuteKey = minuteKey;
      dom.date.textContent = now.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' });
      const h = now.getHours();
      dom.greeting.textContent = h < 5 ? 'Good night' : h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : h < 22 ? 'Good evening' : 'Good night';
      emit('minute', now);
    }

    clearTimeout(clockTimer);
    if (!document.hidden) clockTimer = setTimeout(tick, 1000 - now.getMilliseconds() + 5);
  }

  /* Rolling digits: each character has its own slot; when one changes, the old
     character slides up and out while the new one slides in. Only changed
     slots animate, and only with translate/opacity. */
  function rollText(box, text) {
    const animate = !reducedMotion.matches && box.dataset.ready === '1';
    if (box.dataset.ready !== '1') box.textContent = '';
    box.dataset.ready = '1';
    while (box.children.length < text.length) {
      const slot = document.createElement('span');
      slot.className = 'slot';
      box.appendChild(slot);
    }
    while (box.children.length > text.length) box.lastChild.remove();
    [...text].forEach((ch, i) => {
      const slot = box.children[i];
      if (slot.dataset.ch === ch) return;
      slot.dataset.ch = ch;
      slot.classList.toggle('slot--sep', !/\d/.test(ch));
      const old = slot.querySelector('.d:not(.is-out)');
      const next = document.createElement('span');
      next.className = 'd';
      next.textContent = ch;
      slot.appendChild(next);
      if (!old) return;
      if (!animate) { old.remove(); return; }
      old.classList.add('is-out');
      old.setAttribute('aria-hidden', 'true');
      const opts = { duration: 420, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)' };
      old.animate([{ translate: '0 0', opacity: 1 }, { translate: '0 -55%', opacity: 0 }], { ...opts, fill: 'forwards' })
        .onfinish = () => old.remove();
      next.animate([{ translate: '0 55%', opacity: 0 }, { translate: '0 0', opacity: 1 }], opts);
    });
  }

  // Background tabs throttle timers, so refresh as soon as the tab is visible again.
  document.addEventListener('visibilitychange', () => { if (!document.hidden) tick(); });

  /* =======================================================================
     4b. SPOTLIGHT & AMBIENT GLOW
     The spotlight shows the focused item's name and description, and the
     background glow takes on its colour. Both only update when focus
     changes, never per frame.
     ======================================================================= */
  const DEFAULT_GLOW = '#2a3a6a';
  let spotKey = '';
  let glowLayer = 0;
  let glowColor = '';

  function spotlightFor(el) {
    if (el?.classList?.contains('card')) {
      const app = itemsById.get(el.dataset.id);
      const desc = (app && app.tvDesc && app.tvUrl && tvApps() ? app.tvDesc : app?.desc) || 'Press OK to open';
      if (app) return { key: app.id + '|' + desc, title: app.name, desc, color: app.color };
    }
    if (el === dom.input) return { key: 'search', title: 'Search', desc: 'Find an app, or search Google and YouTube', color: DEFAULT_GLOW };
    if (el?.dataset?.engine) {
      const e = engine(el.dataset.engine);
      return { key: 'engine-' + e.id, title: `Search ${e.name}`, desc: `Press OK to search ${e.name} for “${query()}”`, color: DEFAULT_GLOW };
    }
    return null;
  }

  function updateSpotlight(el) {
    const s = spotlightFor(el);
    if (!s) return;
    setGlow(s.color);
    if (s.key === spotKey) return;
    spotKey = s.key;
    dom.spotTitle.textContent = s.title;
    dom.spotDesc.textContent = s.desc;
    if (!reducedMotion.matches) {
      dom.spotlight.animate(
        [{ opacity: 0.25, translate: '0 0.4rem' }, { opacity: 1, translate: '0 0' }],
        { duration: 260, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)' },
      );
    }
  }

  // Paint the new colour on the hidden layer, then crossfade (opacity only).
  function setGlow(color) {
    if (color === glowColor || dom.ambient.length < 2) return;
    glowColor = color;
    glowLayer ^= 1;
    dom.ambient[glowLayer].style.setProperty('--glow', color);
    dom.ambient[glowLayer].classList.add('is-on');
    dom.ambient[glowLayer ^ 1].classList.remove('is-on');
  }

  on('focus', ({ element }) => updateSpotlight(element));

  // Small "Offline" badge in the top bar when the Wi-Fi drops.
  const updateOnline = () => { dom.offline.hidden = navigator.onLine; };
  addEventListener('online', updateOnline);
  addEventListener('offline', updateOnline);
  updateOnline();

  /* =======================================================================
     5. SEARCH
     Typing filters the app cards. Enter opens the best matching app, or
     searches the web if nothing matches. The chips under the bar search a
     specific engine.
     ======================================================================= */
  const query = () => dom.input.value.trim();

  function matches(app, q) {
    const hay = [app.name, app.id, ...(app.tags || [])].join(' ').toLowerCase();
    return q.toLowerCase().split(/\s+/).every((word) => hay.includes(word));
  }

  function applyFilter() {
    const q = query();
    document.body.classList.toggle('is-searching', !!q);   // hides Continue watching etc. while searching
    for (const shelf of dom.sections.querySelectorAll('.shelf--apps')) {
      let visible = 0;
      for (const card of shelf.querySelectorAll('.card')) {
        const show = !q || matches(itemsById.get(card.dataset.id), q);
        card.classList.toggle('is-hidden', !show);
        if (show) visible++;
      }
      const empty = $('.empty', shelf);
      empty.hidden = visible > 0;
      if (!visible) empty.textContent = `No apps match “${q}”. Press Enter to search ${engine(SETTINGS.defaultEngine).name}.`;
    }
    renderSearchActions(q);
    emit('search', { query: q });
  }

  function renderSearchActions(q) {
    if (!q) { dom.actions.hidden = true; dom.actions.replaceChildren(); return; }
    // Update the existing chips while typing, so the entrance animation doesn't replay.
    if (dom.actions.hidden) {
      dom.actions.innerHTML = SEARCH_ENGINES.map((e) =>
        `<button type="button" class="chip" data-nav data-engine="${esc(e.id)}"></button>`).join('');
      dom.actions.hidden = false;
    }
    for (const chip of dom.actions.children) {
      chip.innerHTML = `Search ${esc(engine(chip.dataset.engine).name)} for <strong>“${esc(q)}”</strong>`;
    }
  }

  const engine = (id) => SEARCH_ENGINES.find((e) => e.id === id) || SEARCH_ENGINES[0];

  function webSearch(engineId, q = query()) {
    if (!q) return;
    const e = engine(engineId);
    launch((e.tvUrl && tvApps() ? e.tvUrl : e.url) + encodeURIComponent(q));
  }

  function clearSearch() {
    dom.input.value = '';
    applyFilter();
  }

  dom.input.addEventListener('input', applyFilter);

  dom.form.addEventListener('submit', (e) => {
    e.preventDefault();
    const q = query();
    if (!q) return;
    const firstMatch = dom.sections.querySelector('.card:not(.is-hidden)');
    if (firstMatch) launchCard(firstMatch);
    else webSearch(SETTINGS.defaultEngine, q);
  });

  dom.actions.addEventListener('click', (e) => {
    const chip = e.target.closest('[data-engine]');
    if (chip) webSearch(chip.dataset.engine);
  });

  /* =======================================================================
     6. NAVIGATION
     Spatial navigation: each arrow key moves focus to the nearest
     `[data-nav]` element in that direction. It works with any layout, so
     new rows and widgets are navigable just by adding `data-nav`.
     ======================================================================= */
  const DIRECTIONS = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right' };
  let lastCard = null;   // remembered so moving back down returns to the same card

  const isVisible = (el) => el.offsetParent !== null && !el.closest('[hidden]');
  // While a sheet (e.g. Settings) is open, the arrow keys stay inside it.
  const openSheet = () => document.querySelector('.sheet.is-open');
  const navItems = () => [...(openSheet() || document).querySelectorAll('[data-nav]')].filter(isVisible);
  const isTextField = (el) => !!el?.matches?.(
    'input:not([type=checkbox]):not([type=radio]):not([type=button]):not([type=submit]), textarea');

  function focusEl(el) {
    if (!el) return;
    el.focus({ preventScroll: true });
    el.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: reducedMotion.matches ? 'auto' : 'smooth' });
  }

  function firstCard() {
    return [...dom.sections.querySelectorAll('[data-nav]')].find(isVisible);
  }

  function move(dir) {
    const current = document.activeElement;
    const items = navItems();
    if (!items.includes(current)) { focusEl(openSheet() ? items[0] : firstCard() || items[0]); return; }

    // Moving down from the top bar returns to the card you were on before.
    if (dir === 'down' && current === dom.input && dom.actions.hidden && lastCard && isVisible(lastCard)) {
      focusEl(lastCard);
      return;
    }

    const a = current.getBoundingClientRect();
    const ax = a.left + a.width / 2;
    const ay = a.top + a.height / 2;
    const horizontal = dir === 'left' || dir === 'right';
    const sign = dir === 'right' || dir === 'down' ? 1 : -1;

    let best = null;
    let bestScore = Infinity;
    for (const el of items) {
      if (el === current) continue;
      const b = el.getBoundingClientRect();
      const bx = b.left + b.width / 2;
      const by = b.top + b.height / 2;
      const along = (horizontal ? bx - ax : by - ay) * sign;   // distance in the pressed direction
      if (along <= 1) continue;                               // behind us or level with us
      const across = Math.abs(horizontal ? by - ay : bx - ax);
      // Prefer items that overlap our row/column ("in the beam"), then the closest.
      const inBeam = horizontal
        ? b.top < a.bottom && b.bottom > a.top
        : b.left < a.right && b.right > a.left;
      const score = (inBeam ? 0 : 1e6) + along + across * 2;
      if (score < bestScore) { bestScore = score; best = el; }
    }
    if (best) focusEl(best);
  }

  /* ---- Back (Escape / Backspace) ----------------------------------------
     Modules can add their own back step, e.g. closing a player overlay:
       const off = TVX.onBack(() => { closePlayer(); return true; });
     Return true if the handler dealt with the key. The newest handler
     runs first.
  ------------------------------------------------------------------------ */
  const backHandlers = [];
  function onBack(fn) {
    backHandlers.push(fn);
    return () => { const i = backHandlers.indexOf(fn); if (i >= 0) backHandlers.splice(i, 1); };
  }

  function back() {
    if (back.closeTop()) return;
    const inSearch = document.activeElement === dom.input;
    if (query()) {                       // 1. clear an active search
      clearSearch();
      if (!inSearch) focusEl(firstCard());
      return;
    }
    if (inSearch) {                      // 2. leave the search bar
      focusEl(lastCard && isVisible(lastCard) ? lastCard : firstCard());
      return;
    }
    focusEl(firstCard());                // 3. go back to the first card
  }

  // Runs the newest back handler that wants the key. Returns true if one did.
  back.closeTop = () => {
    for (let i = backHandlers.length - 1; i >= 0; i--) {
      if (backHandlers[i]() === true) return true;
    }
    return false;
  };

  /* ---- press(): one entry point for every remote/keyboard action ---------
     The keyboard and the phone remote both call this, so they get exactly the
     same focus movement and animations. `fromKeyboard` is true for real key
     events: then native behaviour (cursor movement, Enter on a link) is kept
     where it already does the right thing.
     Keys: ArrowUp/Down/Left/Right, Enter, Back (or Escape/Backspace), Home, Search.
     Returns true if TVX handled the key.
  ------------------------------------------------------------------------ */
  /* Interceptors see every key first; returning true swallows it. Used by the
     screensaver so the press that wakes the TV doesn't also move focus. */
  const interceptors = [];
  const interceptKey = (fn) => { interceptors.push(fn); };

  function press(key, fromKeyboard = false) {
    for (const fn of interceptors) if (fn(key, fromKeyboard) === true) return true;
    const inText = isTextField(document.activeElement);
    const dir = DIRECTIONS[key];

    if (dir) {
      // Let the cursor move inside a text box (keyboard only).
      if (fromKeyboard && inText && (dir === 'left' || dir === 'right') && caretCanMove(document.activeElement, dir)) return false;
      move(dir);
      return true;
    }
    switch (key) {
      case 'Escape':
      case 'Back':
        back();
        return true;
      case 'Backspace':
        if (inText) return false;       // deletes text as normal
        back();
        return true;
      case 'Home':
        if (fromKeyboard && inText) return false;     // moves the cursor to the start
        goHome();
        return true;
      case '/':
      case 'Search':
        if (inText && key === '/') return false;      // type a real slash
        if (openSheet()) return true;
        focusEl(dom.input);
        dom.input.select();
        return true;
      case 'Enter':
        if (fromKeyboard) return false;  // a real Enter already clicks the link or submits the form
        activate();
        return true;
    }
    return false;
  }

  // Remote "OK": do what Enter would do on whatever is focused.
  function activate() {
    const el = document.activeElement;
    if (el === dom.input) dom.form.requestSubmit();
    else if (isTextField(el) && el.form) el.form.requestSubmit();
    else if (el && el.matches('[data-nav]')) el.click();
    else focusEl(firstCard());
  }

  function goHome() {
    while (openSheet()) { if (!back.closeTop()) break; }
    if (query()) clearSearch();
    window.scrollTo({ top: 0, behavior: reducedMotion.matches ? 'auto' : 'smooth' });
    focusEl(firstCard());
  }

  // Replace the search text (used by the phone keyboard) and show the results.
  function setSearch(text) {
    dom.input.value = text;
    applyFilter();
    if (document.activeElement !== dom.input) focusEl(dom.input);
  }

  document.addEventListener('keydown', (e) => {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    if (press(e.key, true)) { e.preventDefault(); return; }
    // Typing a letter anywhere starts a search with that letter.
    if (!isTextField(document.activeElement) && !openSheet() && e.key.length === 1 && e.key !== ' ' && !e.target.closest('#overlays')) {
      focusEl(dom.input);
    }
  });

  // Left/Right in a text box move the cursor until it reaches the start or end of the text.
  function caretCanMove(field, dir) {
    const { selectionStart: s, selectionEnd: end, value } = field;
    if (s == null) return false;
    if (s !== end) return true;
    return dir === 'left' ? s > 0 : s < value.length;
  }

  /* ---- Browser Back key on the home screen ------------------------------
     On a TV, Back on the home screen never leaves it. TVX keeps one extra
     history entry on top of itself: the browser's Back (or the Chromebook's
     Back key) lands on the entry below, TVX runs its own Back step and puts
     the entry back. Chrome ignores entries added before the user has touched
     the page, so it's added on the first key press or click. */
  const TRAP = { tvx: 'top' };
  function armBackTrap() {
    if (history.state && history.state.tvx === 'top') return;
    history.pushState(TRAP, '', location.pathname + location.search);
  }
  addEventListener('keydown', armBackTrap, true);
  addEventListener('pointerdown', armBackTrap, true);
  addEventListener('popstate', (e) => {
    if (e.state && e.state.tvx === 'top') return;   // moved forward onto our entry
    if (location.hash) return;                      // a #link (e.g. #voice=...), not the Back key
    history.pushState(TRAP, '', location.pathname + location.search);
    back();
  });

  document.addEventListener('focusin', (e) => {
    if (e.target.classList?.contains('card')) lastCard = e.target;
    emit('focus', { element: e.target });
  });

  // With a mouse or touchpad, hovering moves focus, so pointer and remote stay in sync.
  dom.sections.addEventListener('pointermove', (e) => {
    if (e.movementX === 0 && e.movementY === 0) return;   // content scrolled under a still mouse
    const card = e.target.closest('.card');
    if (card && card !== document.activeElement) card.focus({ preventScroll: true });
  });

  /* ---- Toast: a short message at the bottom of the screen ---------------- */
  let toastEl = null;
  let toastTimer = 0;
  function toast(text, ms = 2200) {
    if (!toastEl) {
      toastEl = document.createElement('div');
      toastEl.className = 'toast';
      toastEl.setAttribute('role', 'status');
      dom.overlays.appendChild(toastEl);
    }
    toastEl.textContent = text;
    toastEl.classList.add('is-on');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove('is-on'), ms);
  }

  /* =======================================================================
     7. LAUNCH
     ======================================================================= */
  const LAST_KEY = 'tvx:lastApp';

  function launchCard(card) {
    const app = itemsById.get(card.dataset.id);
    if (!app) return;
    card.classList.remove('is-launching');
    void card.offsetWidth;               // restart the press animation
    card.classList.add('is-launching');
    if (typeof app.action === 'function') { app.action(app); return; }   // e.g. play a file on this device
    try { sessionStorage.setItem(LAST_KEY, app.id); } catch { /* private mode */ }
    launch(appUrl(app), app);
  }

  // Open an app by id (used by voice commands).
  function launchApp(id) {
    const card = dom.sections.querySelector(`.card[data-id="${CSS.escape(id)}"]`);
    const app = itemsById.get(id) || APPS.find((a) => a.id === id);
    if (card) launchCard(card); else if (app) launch(appUrl(app), app);
  }

  /* A link sent from the phone ("Send to TV"). With the extension, the
     extension opens it (and fills the screen with the video), so this only
     runs without it. */
  function openLink(raw) {
    let url;
    try { url = new URL(String(raw)); } catch { return false; }
    if (!/^https?:$/.test(url.protocol)) return false;
    toast('Opening the link from your phone');
    launch(url.href);
    return true;
  }

  // `item.fill`: the video on the opened page fills the screen as soon as it
  // plays (Continue watching). The extension does that part.
  function launch(url, item = null) {
    emit('launch', { url, item });
    if (item && item.fill) companion.send({ fillNext: true });
    if (SETTINGS.openInNewTab) {
      window.open(url, '_blank', 'noopener');
      return;
    }
    document.body.classList.add('is-leaving');
    const delay = reducedMotion.matches ? 0 : SETTINGS.launchDelayMs;
    setTimeout(() => location.assign(url), delay);
  }

  dom.sections.addEventListener('click', (e) => {
    const card = e.target.closest('.card');
    if (!card) return;
    e.preventDefault();
    launchCard(card);
  });

  // Coming back from an app (browser Back) can restore this page from cache, so reset the launch state.
  window.addEventListener('pageshow', () => {
    document.body.classList.remove('is-leaving');
    document.querySelectorAll('.is-launching').forEach((c) => c.classList.remove('is-launching'));
    tick();
  });

  /* =======================================================================
     8. MODULES
     -----------------------------------------------------------------------
     A module is an object with an `init(TVX)` function. Put each one in its
     own file (e.g. modules/remote.js), load it after app.js in index.html,
     and call TVX.registerModule. Ideas:

       // Phone/Mac remote: poll a tiny local endpoint for key presses.
       TVX.registerModule({ id: 'remote', init(tvx) {
         setInterval(async () => {
           const keys = await fetch('/remote/queue').then(r => r.json()).catch(() => []);
           keys.forEach(k => document.dispatchEvent(new KeyboardEvent('keydown', { key: k })));
         }, 500);
       }});

       // A row of picture cards (see modules/media.js, modules/continue.js).
       const row = TVX.makeShelf({ id: 'mine', title: 'My row', order: 30 });
       row.setItems([{ id: 'x', name: 'Title', url: '…', media: true, image: '…' }]);

       // Voice/AI: listen for a phrase, then call TVX.search(text) or TVX.launch(url).
     ======================================================================= */
  const modules = [];
  let booted = false;

  function registerModule(mod) {
    modules.push(mod);
    if (booted) initModule(mod);
  }
  function initModule(mod) {
    try { mod.init?.(TVX); } catch (err) { console.error(`[TVX] module "${mod.id}" failed`, err); }
  }

  const TVX = {
    settings: SETTINGS,
    apps: APPS,
    sections: SECTIONS,
    engines: SEARCH_ENGINES,
    overlays: dom.overlays,
    on, emit, onBack,
    registerModule,
    registerSection: (type, fn) => { renderers[type] = fn; },
    render: () => { render(); applyFilter(); },
    makeShelf,
    prefs,
    savePrefs,
    focus: focusEl,
    press,
    interceptKey,
    back,
    goHome,
    setSearch,
    clearSearch,
    webSearch,
    launch,
    launchApp,
    openLink,
    toast,
    isTextField,
    refreshClock: tick,
    companion,                            // the TVX Companion extension (see CORE)
    tvApps,                               // true when YouTube's TV app is used
    playing: false,                       // a module sets this while it plays video (no screensaver)
    remoteInfo: { url: '', source: '', phones: 0 },   // phone-remote address (and where it came from) + phones connected
    search: (text, engineId) => {
      if (engineId) return webSearch(engineId, text);
      dom.input.value = text;
      applyFilter();
      focusEl(dom.input);
    },
  };
  window.TVX = TVX;

  /* ---- 8b. Phone remote receiver ----------------------------------------
     Connects to server.py's WebSocket (/ws?role=tv) and feeds phone presses
     into press(), so they look and behave exactly like the keyboard.
     Incoming messages:
       {"t":"key","k":"ArrowRight"}   ArrowUp/Down/Left/Right, Enter, Back, Home, Search
       {"t":"text","v":"lofi"}        replaces the search text
       {"t":"submit"}                 Enter in the search bar
       {"t":"voice",...}              handled by modules/voice.js via the 'remote' event
       {"t":"open","url":"…"}         a link sent from the phone (the extension opens it if installed)
       {"t":"click"}                  a tap in the phone's touchpad mouse mode: same as OK here
       {"t":"ptr"} / {"t":"scroll"}   touchpad mouse moves: only used inside apps (extension)
       {"t":"remotes","n":1}          how many phones are connected (sent by the server)
     If the page is served without server.py (e.g. plain http.server), it keeps
     retrying quietly every few seconds and nothing else changes.
  ------------------------------------------------------------------------ */
  registerModule({
    id: 'phone-remote',
    init() {
      if (!/^https?:$/.test(location.protocol)) return;
      const badge = document.getElementById('remote-status');
      let ws = null;
      let retry = 0;
      let timer = 0;

      const hint = document.getElementById('remote-hint');
      const showPhones = (n) => {
        if (badge) badge.hidden = !(n > 0);
        if (hint && hint.dataset.url) hint.hidden = n > 0;   // the address is only needed until a phone joins
      };

      // Media/volume keys only do something inside apps (via the TVX Companion extension),
      // in the player for files on this device, or for music left playing (modules/nowplaying.js).
      const MEDIA_KEYS = new Set(['PlayPause', 'Rewind', 'Forward', 'VolumeUp', 'VolumeDown', 'Mute', 'Fullscreen']);
      const mediaKeyHint = (k) => {
        if (k === 'Fullscreen') { if (!hasCompanion()) toast('Press the fullscreen key on the Chromebook, or install TVX Companion'); return; }
        toast(hasCompanion() ? 'Playback and volume work while something is playing in an app' : 'Install TVX Companion to control playback in apps');
      };

      const handle = (raw) => {
        let msg;
        try { msg = JSON.parse(raw); } catch { return; }
        // A TVX tab in the background must not react while you're in an app.
        if (document.hidden && ['key', 'text', 'submit', 'voice', 'open', 'click', 'ptr', 'scroll'].includes(msg.t)) return;   // 'diag' still answers
        const field = document.activeElement;
        const otherField = isTextField(field) && field !== dom.input;   // e.g. a box in Settings
        switch (msg.t) {
          case 'key':
            if (!press(String(msg.k)) && MEDIA_KEYS.has(msg.k)) mediaKeyHint(msg.k);
            break;
          case 'text':
            if (otherField) { field.value = String(msg.v ?? '').slice(0, 500); field.dispatchEvent(new Event('input', { bubbles: true })); }
            else setSearch(String(msg.v ?? '').slice(0, 200));
            break;
          case 'submit':
            if (otherField) { if (field.form) field.form.requestSubmit(); }
            else if (query()) dom.form.requestSubmit();
            break;
          case 'open': if (!hasCompanion()) openLink(msg.url); break;
          case 'diag':   // a remote asks what TVX sees (see extension/background.js DIAGNOSTICS)
            if (ws && ws.readyState === WebSocket.OPEN) {
              const d = companion.data;
              ws.send(JSON.stringify({ t: 'diag-tvx', visible: !document.hidden, companion: hasCompanion(),
                extVersion: document.documentElement.dataset.tvxCompanionVersion || (hasCompanion() ? 'older than 1.5.1' : null),
                bridgeData: Object.keys(d), continueCards: document.querySelectorAll('[data-section="continue"] .card').length,
                nowPlaying: !!d.nowPlaying, remoteUrl: TVX.remoteInfo.url, remoteFrom: TVX.remoteInfo.source, cachedContinue: (() => { try { return JSON.parse(localStorage.getItem('tvx:continue') || '[]').length; } catch { return -1; } })() }));
            }
            break;
          case 'click': press('Enter'); break;
          case 'remotes': showPhones(msg.n); TVX.remoteInfo.phones = msg.n | 0; break;
        }
        emit('remote', msg);
      };

      const connect = () => {
        clearTimeout(timer);
        const proto = location.protocol === 'https:' ? 'wss' : 'ws';
        ws = new WebSocket(`${proto}://${location.host}/ws?role=tv`);
        ws.onopen = () => { retry = 0; };
        ws.onmessage = (e) => handle(e.data);
        ws.onclose = () => {
          showPhones(0);
          TVX.remoteInfo.phones = 0;
          timer = setTimeout(connect, Math.min(300 * 2 ** retry++, 5000));
        };
      };

      /* ---- The phone's address (shown at the bottom and as the QR code) ----
         Never fixed in the code: it's worked out every time TVX loads, when
         the network comes back, and when TVX comes back from an app.
           1. TVX opened at an address phones can use (http://<chromebook-ip>:8000):
              that address.
           2. Opened at localhost (on the Chromebook itself):
                - a --public-host set on the server on purpose;
                - else the Chromebook's Wi-Fi address from TVX Companion (the
                  server, inside Linux, can't see it);
                - else what the server finds (/api/remote-info: its own
                  address on a normal computer, or the one phones last used).
           3. Nothing found: no address and no QR code, never a wrong one. */
      const LOCAL_HOST = /^(localhost|127(\.\d+){3}|\[?::1\]?|penguin|.*\.linux\.test)$/i;
      const port = location.port ? ':' + location.port : '';
      function setRemoteUrl(url, source) {
        TVX.remoteInfo.source = source;
        if (url === TVX.remoteInfo.url) return;
        TVX.remoteInfo.url = url;
        if (hint) {
          hint.dataset.url = url;
          hint.querySelector('b').textContent = url.replace(/^https?:\/\//, '');
          hint.hidden = !url || TVX.remoteInfo.phones > 0;
        }
        emit('remote', { t: 'hello', remote: url });   // modules/connect.js redraws the QR code
      }
      let resolving = 0;
      async function resolveRemoteUrl() {
        const run = ++resolving;
        if (!LOCAL_HOST.test(location.hostname)) {
          setRemoteUrl(`http://${location.hostname}${port}/remote`, 'address bar');
          return;
        }
        let server = null;
        try { server = await (await fetch('/api/remote-info', { cache: 'no-store' })).json(); } catch { /* plain web server */ }
        if (run !== resolving) return;                 // a newer check started meanwhile
        const lan = companion.data.lanIp;
        if (server && server.source === 'explicit') setRemoteUrl(server.url, 'server setting');
        else if (lan) setRemoteUrl(`http://${lan}${port}/remote`, 'TVX Companion');
        else if (server && server.url) setRemoteUrl(server.url, 'server ' + server.source);
        else setRemoteUrl('', '');
      }
      on('companion', (data) => { if ('lanIp' in data) resolveRemoteUrl(); });

      // Modules can tell the phones something (e.g. the player's Now playing state).
      TVX.sendToRemotes = (obj) => { if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(obj)); };
      addEventListener('online', () => { companion.send({ refreshIp: true }); resolveRemoteUrl(); });

      // When TVX comes back from an app (or the tab wakes up), make sure the link is live.
      document.addEventListener('visibilitychange', () => {
        if (document.hidden) return;
        if (!ws || ws.readyState > WebSocket.OPEN) { retry = 0; connect(); }
        resolveRemoteUrl();
      });
      connect();
      resolveRemoteUrl();
    },
  });

  /* =======================================================================
     9. BOOT
     ======================================================================= */
  render();
  tick();

  // Return focus to the app opened last, otherwise start on the first card.
  let lastId = null;
  try { lastId = sessionStorage.getItem(LAST_KEY); } catch { /* ignore */ }
  const startCard = (lastId && dom.sections.querySelector(`.card[data-id="${CSS.escape(lastId)}"]`)) || firstCard();
  focusEl(startCard);

  // Installable app (PWA) + offline shell. Needs a secure context (localhost is one).
  if ('serviceWorker' in navigator && window.isSecureContext) {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  }

  // Once the intro has played, switch cards to the quick re-entry animation.
  setTimeout(() => document.body.classList.add('is-ready'), 1200);

  booted = true;
  modules.forEach(initModule);
  emit('ready', TVX);
})();
