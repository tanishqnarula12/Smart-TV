/* =========================================================================
   TVX Remote: phone side
   -------------------------------------------------------------------------
   1. Connection   WebSocket to server.py with automatic reconnect
   2. Buttons      instant pointerdown presses, hold-to-repeat, haptics
   3. Search       streams typed text to the TV's search bar
   4. Voice        5. Install as an app
   6. Touchpad     swipe for arrows, or a mouse pointer inside apps
   7. Send to TV   "Send link", and the phone's Share menu (installed app)
   8. Secure       switches to https://<ip>:8443 when the TVX certificate is
                   installed (one-tap voice, Install app), and its setup guide
   9. Now playing  what's on the TV, with a seek bar, next/previous, subtitles, speed

   Messages sent (tiny JSON):
     {"t":"key","k":"ArrowUp"}   a button press
     {"t":"text","v":"lofi"}     the whole search text, sent on every keystroke
     {"t":"submit"}              Enter on the phone keyboard
     {"t":"open","url":"…"}      open this link on the TV
     {"t":"ptr","dx":4,"dy":-2}  touchpad mouse: move the pointer (pixels)
     {"t":"click"}               touchpad mouse: tap
     {"t":"scroll","dy":120}     touchpad mouse: two-finger scroll
   ========================================================================= */
(() => {
  'use strict';

  const REPEAT_DELAY_MS = 340;    // hold this long before a direction starts repeating
  const REPEAT_EVERY_MS = 105;    // then repeat at about 9.5 presses per second
  const HAPTIC_MS = 10;

  const $ = (s) => document.querySelector(s);
  const statusEl = $('#status');
  const statusText = $('#status-text');

  /* -----------------------------------------------------------------------
     1. Connection
     ----------------------------------------------------------------------- */
  let ws = null;
  let tvCount = 0;
  let retry = 0;
  let retryTimer = null;

  function setStatus(state, text) {
    statusEl.dataset.state = state;
    statusText.textContent = text;
  }

  function refreshStatus() {
    if (!ws || ws.readyState !== WebSocket.OPEN) setStatus('connecting', 'Reconnecting…');
    else if (tvCount > 0) setStatus('live', 'Connected');
    else setStatus('waiting', 'Open TVX on the TV');
  }

  function connect() {
    clearTimeout(retryTimer);
    if (ws) { ws.onclose = null; try { ws.close(); } catch {} }
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    ws = new WebSocket(`${proto}://${location.host}/ws?role=remote`);
    refreshStatus();

    ws.onopen = () => { retry = 0; refreshStatus(); send({ t: 'np?' }); };   // what's playing right now?
    ws.onmessage = (e) => {
      let msg;
      try { msg = JSON.parse(e.data); } catch { return; }
      if (msg.t === 'tvs') { tvCount = msg.n | 0; refreshStatus(); sendPendingLink(); }
      if (msg.t === 'np') onNowPlaying(msg);
    };
    ws.onclose = () => {
      refreshStatus();
      // Quick first retries (a Wi-Fi blip), backing off to at most 3s.
      retryTimer = setTimeout(connect, Math.min(250 * 2 ** retry++, 3000));
    };
  }

  /* Returns false if the press couldn't be sent. `optional` presses (auto-repeats)
     are skipped while earlier data is still waiting to go out, so a slow
     connection never builds up a backlog that keeps the TV moving after you let go. */
  function send(obj, optional = false) {
    if (!ws || ws.readyState !== WebSocket.OPEN) return false;
    if (optional && ws.bufferedAmount > 0) return false;
    ws.send(JSON.stringify(obj));
    return true;
  }

  // Phones freeze background pages and Android often kills their sockets while the
  // screen is off. Reconnect the moment the remote is visible again.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') { retry = 0; connect(); }
  });
  window.addEventListener('online', () => { retry = 0; connect(); });
  window.addEventListener('pageshow', (e) => { if (e.persisted) { retry = 0; connect(); } });

  /* -----------------------------------------------------------------------
     2. Buttons
     Presses fire on pointerdown (the instant a finger lands), with
     preventDefault, so there's no tap delay and no ghost clicks.
     ----------------------------------------------------------------------- */
  const held = new Map();   // pointerId -> { btn, delay, interval }

  function haptic() {
    if (navigator.vibrate) { try { navigator.vibrate(HAPTIC_MS); } catch {} }
  }

  function pressKey(key, isRepeat = false) {
    return send({ t: 'key', k: key }, isRepeat);
  }

  function release(pointerId) {
    const h = held.get(pointerId);
    if (!h) return;
    clearTimeout(h.delay);
    clearInterval(h.interval);
    h.btn.classList.remove('is-down');
    held.delete(pointerId);
  }

  for (const btn of document.querySelectorAll('[data-key]')) {
    btn.addEventListener('pointerdown', (e) => {
      if (e.button > 0) return;
      e.preventDefault();
      release(e.pointerId);
      try { btn.setPointerCapture(e.pointerId); } catch {}

      const key = btn.dataset.key;
      btn.classList.add('is-down');
      haptic();
      if (!pressKey(key)) refreshStatus();
      if (key === 'Search') openSearch();

      const h = { btn, delay: 0, interval: 0 };
      if (btn.hasAttribute('data-repeat')) {
        h.delay = setTimeout(() => {
          h.interval = setInterval(() => pressKey(key, true), REPEAT_EVERY_MS);
        }, REPEAT_DELAY_MS);
      }
      held.set(e.pointerId, h);
    });

    const end = (e) => release(e.pointerId);
    btn.addEventListener('pointerup', end);
    btn.addEventListener('pointercancel', end);
    btn.addEventListener('lostpointercapture', end);
    btn.addEventListener('contextmenu', (e) => e.preventDefault());   // long-press menu
  }

  // Stop all repeats if the page is hidden mid-hold (call, notification, lock screen).
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) [...held.keys()].forEach(release);
  });

  /* -----------------------------------------------------------------------
     3. Search
     ----------------------------------------------------------------------- */
  const searchForm = $('#search');
  const searchInput = $('#search-input');
  const searchBtn = $('#search-btn');

  function openSearch() {
    searchInput.value = '';
    searchForm.hidden = false;
    $('#send').hidden = true;
  }

  function closeSearch() {
    searchInput.blur();
    searchForm.hidden = true;
  }

  // The keyboard can only open from a gesture that counts as user activation.
  // pointerdown on touch doesn't count but pointerup does, so focus the field here.
  searchBtn.addEventListener('pointerup', () => {
    if (!searchForm.hidden) searchInput.focus();
  });

  searchInput.addEventListener('input', () => {
    send({ t: 'text', v: searchInput.value.slice(0, 200) });
  });

  searchForm.addEventListener('submit', (e) => {
    e.preventDefault();
    haptic();
    send({ t: 'submit' });
    closeSearch();
  });

  $('#search-close').addEventListener('click', closeSearch);

  /* -----------------------------------------------------------------------
     4. Voice
     Tap the mic and speak: words stream live to the TV and run as a
     command when you stop talking. Uses Chrome's built-in speech
     recognition, which needs the page to be allowed the microphone. On a
     plain http:// address Android Chrome blocks that (see the setup note in
     the project docs), so then the button opens the search box instead and
     you can use the mic key on your keyboard.
       {"t":"voice","s":"listening"}            mic opened
       {"t":"voice","s":"partial","v":"open ne"} live words
       {"t":"voice","s":"final","v":"open netflix"}
       {"t":"voice","s":"cancel"} / {"t":"voice","s":"error","v":"..."}
     ----------------------------------------------------------------------- */
  const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  const voiceBtn = $('#voice-btn');
  const heard = $('#heard');
  let rec = null;
  let finalText = '';
  let voiceBlocked = !Recognition || !window.isSecureContext;

  function showHeard(text, hint = false) {
    heard.textContent = text;
    heard.classList.toggle('is-hint', hint);
    heard.hidden = !text;
  }

  function keyboardVoiceFallback(note = true) {
    openSearch();
    searchInput.placeholder = 'Tap 🎤 on your keyboard and speak';
    if (note) showHeard('Tap the mic on your keyboard and speak.', true);
  }

  // Not on a secure connection: offer the one-time certificate setup (section 8)
  // if this TV can do HTTPS, otherwise the keyboard's mic.
  function voiceUnavailable() {
    if (location.protocol === 'http:' && secureInfo && secureInfo.httpsPort) { showSetup(); return; }
    keyboardVoiceFallback();
    searchInput.focus();
  }

  function startVoice() {
    if (voiceBlocked) { voiceUnavailable(); return; }
    finalText = '';
    rec = new Recognition();
    rec.lang = navigator.language || 'en-IN';
    rec.interimResults = true;
    rec.continuous = false;
    rec.maxAlternatives = 1;

    rec.onstart = () => {
      voiceBtn.classList.add('is-listening');
      showHeard('Listening…', true);
      send({ t: 'voice', s: 'listening' });
    };
    rec.onresult = (e) => {
      let interim = '';
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const r = e.results[i];
        if (r.isFinal) finalText += r[0].transcript;
        else interim += r[0].transcript;
      }
      const live = (finalText + interim).trim();
      showHeard(live);
      send({ t: 'voice', s: 'partial', v: live });
    };
    rec.onerror = (e) => {
      if (e.error === 'not-allowed' || e.error === 'service-not-allowed') {
        voiceBlocked = true;
        send({ t: 'voice', s: 'cancel' });
        voiceUnavailable();
      } else if (e.error === 'no-speech') {
        send({ t: 'voice', s: 'error', v: 'Didn’t hear anything' });
      } else if (e.error !== 'aborted') {
        send({ t: 'voice', s: 'error', v: 'Voice isn’t available right now' });
      }
    };
    rec.onend = () => {
      voiceBtn.classList.remove('is-listening');
      const text = finalText.trim();
      if (text) { send({ t: 'voice', s: 'final', v: text }); showHeard(`“${text}”`); setTimeout(() => showHeard(''), 2500); }
      else if (!voiceBlocked) { send({ t: 'voice', s: 'cancel' }); showHeard(''); }
      rec = null;
    };
    try { rec.start(); } catch { voiceBlocked = true; voiceUnavailable(); }
  }

  // Press feedback on pointerdown; the mic itself starts on pointerup, because
  // Chrome only opens the mic (or keyboard) from a gesture that counts as a tap.
  voiceBtn.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    voiceBtn.classList.add('is-down');
    haptic();
  });
  voiceBtn.addEventListener('pointerup', () => {
    voiceBtn.classList.remove('is-down');
    if (rec) rec.stop();          // tap again = done talking
    else startVoice();
  });
  voiceBtn.addEventListener('pointercancel', () => voiceBtn.classList.remove('is-down'));
  voiceBtn.addEventListener('contextmenu', (e) => e.preventDefault());

  /* -----------------------------------------------------------------------
     5. Install as an app (PWA)
     Chrome offers installation when the page counts as secure (see the
     voice setup note). Otherwise "⋮ → Add to Home screen" still works.
     ----------------------------------------------------------------------- */
  const installBtn = $('#install-btn');
  let installPrompt = null;
  addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    installPrompt = e;
    installBtn.hidden = false;
  });
  installBtn.addEventListener('click', async () => {
    installBtn.hidden = true;
    if (installPrompt) { installPrompt.prompt(); installPrompt = null; }
  });
  addEventListener('appinstalled', () => { installBtn.hidden = true; });
  if ('serviceWorker' in navigator && window.isSecureContext) {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  }

  /* -----------------------------------------------------------------------
     6. Touchpad
     "Swipe": swipe for the arrow keys (a long swipe moves several steps,
     like a TV remote's touch surface), tap for OK.
     "Mouse": drag to move a pointer on the TV, tap to click, two fingers
     to scroll. For pages that need a mouse (sign-in, cookie banners);
     it works inside apps, not on the TVX home screen.
     ----------------------------------------------------------------------- */
  const SWIPE_STEP = 56;           // px of finger travel per arrow press
  const TAP_MOVE = 12;             // px; less than this is a tap
  const TAP_MS = 300;
  const SEND_EVERY_MS = 30;        // pointer updates ~33 times a second
  const pad = $('#touchpad');
  const dpad = $('#dpad');
  const dot = $('#tp-dot');
  const tpHint = $('#tp-hint');
  const HINTS = {
    swipe: 'Swipe to move · tap for OK',
    mouse: 'Drag to move the pointer · tap to click · two fingers to scroll. Works inside apps.',
  };
  let mode = localStorage.getItem('tvx-remote-mode') === 'touchpad' ? 'touchpad' : 'buttons';
  let tpMode = localStorage.getItem('tvx-touchpad-mode') === 'mouse' ? 'mouse' : 'swipe';

  function setMode(m) {
    mode = m;
    localStorage.setItem('tvx-remote-mode', m);
    for (const b of document.querySelectorAll('[data-mode]')) {
      b.classList.toggle('is-on', b.dataset.mode === m);
      b.setAttribute('aria-checked', String(b.dataset.mode === m));
    }
    dpad.hidden = m !== 'buttons';
    pad.hidden = m !== 'touchpad';
  }
  function setTpMode(m) {
    tpMode = m;
    localStorage.setItem('tvx-touchpad-mode', m);
    for (const b of document.querySelectorAll('[data-tp]')) {
      b.classList.toggle('is-on', b.dataset.tp === m);
      b.setAttribute('aria-checked', String(b.dataset.tp === m));
    }
    pad.dataset.mode = m;
    tpHint.textContent = HINTS[m];
  }
  for (const b of document.querySelectorAll('[data-mode]')) b.addEventListener('click', () => { haptic(); setMode(b.dataset.mode); });
  for (const b of document.querySelectorAll('[data-tp]')) {
    b.addEventListener('pointerdown', (e) => e.stopPropagation());   // not a touch on the pad itself
    b.addEventListener('click', () => { haptic(); setTpMode(b.dataset.tp); });
  }
  setMode(mode);
  setTpMode(tpMode);

  const touches = new Map();      // pointerId -> {x, y}
  let gesture = null;             // the current one-finger (or two-finger) gesture
  let accX = 0, accY = 0, accScroll = 0, flushTimer = 0;

  function showDot(x, y) {
    const r = pad.getBoundingClientRect();
    dot.style.transform = `translate(${x - r.left}px, ${y - r.top}px)`;
    dot.classList.add('is-on');
  }

  // Pointer moves are added up and sent at most every 30 ms. A slow network
  // never queues them up: they wait here (still added up) until it catches up.
  function flushMouse() {
    flushTimer = 0;
    const dx = Math.round(accX), dy = Math.round(accY), sy = Math.round(accScroll);
    if (dx || dy) { if (send({ t: 'ptr', dx, dy }, true)) { accX -= dx; accY -= dy; } }
    if (sy) { if (send({ t: 'scroll', dy: sy }, true)) accScroll -= sy; }
    if (Math.round(accX) || Math.round(accY) || Math.round(accScroll)) flushTimer = setTimeout(flushMouse, SEND_EVERY_MS);
  }
  const queueMouse = () => { if (!flushTimer) flushTimer = setTimeout(flushMouse, SEND_EVERY_MS); };

  pad.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    try { pad.setPointerCapture(e.pointerId); } catch {}
    touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (touches.size === 1) {
      gesture = { id: e.pointerId, x0: e.clientX, y0: e.clientY, sx: e.clientX, sy: e.clientY, t0: performance.now(), lastT: performance.now(), moved: false, steps: 0, two: false };
      showDot(e.clientX, e.clientY);
    } else if (gesture) {
      gesture.two = true;            // a second finger: scrolling, not a tap
    }
  });

  pad.addEventListener('pointermove', (e) => {
    const prev = touches.get(e.pointerId);
    if (!prev || !gesture) return;
    const dx = e.clientX - prev.x, dy = e.clientY - prev.y;
    touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (Math.hypot(e.clientX - gesture.x0, e.clientY - gesture.y0) > TAP_MOVE) gesture.moved = true;

    if (tpMode === 'mouse') {
      if (gesture.two) {
        accScroll += (-dy / touches.size) * 3;          // natural scrolling: fingers up, page down
      } else if (e.pointerId === gesture.id) {
        // Faster finger, further pointer: slow drags stay precise.
        const now = performance.now();
        const speed = Math.hypot(dx, dy) / Math.max(1, now - gesture.lastT);   // px per ms
        gesture.lastT = now;
        const gain = 1.4 + Math.min(2.6, speed * 1.6);
        accX += dx * gain;
        accY += dy * gain;
        showDot(e.clientX, e.clientY);
      }
      queueMouse();
      return;
    }

    // Swipe: every SWIPE_STEP of travel in one direction is one arrow press.
    if (e.pointerId !== gesture.id) return;
    showDot(e.clientX, e.clientY);
    const tx = e.clientX - gesture.sx, ty = e.clientY - gesture.sy;
    if (Math.max(Math.abs(tx), Math.abs(ty)) < SWIPE_STEP) return;
    const key = Math.abs(tx) > Math.abs(ty) ? (tx > 0 ? 'ArrowRight' : 'ArrowLeft') : (ty > 0 ? 'ArrowDown' : 'ArrowUp');
    pressKey(key, gesture.steps > 0);
    haptic();
    gesture.steps++;
    gesture.sx = e.clientX;
    gesture.sy = e.clientY;
  });

  function endTouch(e) {
    if (!touches.delete(e.pointerId) || !gesture) return;
    if (touches.size > 0) return;                       // wait for the last finger
    const g = gesture;
    gesture = null;
    dot.classList.remove('is-on');
    const quick = performance.now() - g.t0 < TAP_MS;
    if (!g.moved && !g.two && quick && e.type === 'pointerup') {
      haptic();
      if (tpMode === 'mouse') send({ t: 'click' }); else pressKey('Enter');
      pad.classList.remove('is-tap');
      void pad.offsetWidth;
      pad.classList.add('is-tap');
      return;
    }
    // A short flick (less than one step) still counts as one press.
    if (tpMode === 'swipe' && g.steps === 0 && e.type === 'pointerup') {
      const tx = e.clientX - g.x0, ty = e.clientY - g.y0;
      if (Math.max(Math.abs(tx), Math.abs(ty)) >= 24) {
        pressKey(Math.abs(tx) > Math.abs(ty) ? (tx > 0 ? 'ArrowRight' : 'ArrowLeft') : (ty > 0 ? 'ArrowDown' : 'ArrowUp'));
        haptic();
      }
    }
  }
  pad.addEventListener('pointerup', endTouch);
  pad.addEventListener('pointercancel', endTouch);
  pad.addEventListener('contextmenu', (e) => e.preventDefault());

  /* -----------------------------------------------------------------------
     7. Send to TV
     "Send link" opens a box: paste any link (YouTube, Instagram, a web
     page) and the TV opens it. YouTube videos play full screen.
     Installed as an app, the remote also appears in the phone's Share
     menu: share a link to "TVX Remote" and it opens on the TV.
     ----------------------------------------------------------------------- */
  const sendForm = $('#send');
  const sendInput = $('#send-input');
  let pendingLink = '';
  let pendingTimer = 0;

  // The first web address in a piece of text ("Watch this! https://youtu.be/…").
  function findLink(text) {
    const s = String(text || '').trim();
    const m = s.match(/https?:\/\/[^\s<>"']+/i);
    if (m) return m[0].replace(/[).,!?]+$/, '');
    if (/^[\w-]+(\.[\w-]+)+(\/\S*)?$/i.test(s)) return 'https://' + s;   // "youtu.be/abc", "example.com"
    return '';
  }

  function sendLink(url) {
    if (tvCount > 0 && send({ t: 'open', url })) {
      haptic();
      showHeard('Opening on the TV ✓', true);
      setTimeout(() => showHeard(''), 2500);
      return true;
    }
    return false;
  }

  // Shared or pasted while the TV wasn't connected yet: send it as soon as it is.
  function sendPendingLink() {
    if (!pendingLink || !sendLink(pendingLink)) return;
    pendingLink = '';
    clearTimeout(pendingTimer);
  }
  function queueLink(url) {
    pendingLink = url;
    showHeard('Sending to the TV…', true);
    sendPendingLink();
    clearTimeout(pendingTimer);
    pendingTimer = setTimeout(() => {
      if (pendingLink) showHeard('The TV isn’t connected. Open TVX on the TV and the link will open.', true);
    }, 8000);
  }

  $('#send-btn').addEventListener('click', async () => {
    haptic();
    if (!sendForm.hidden) { sendForm.hidden = true; return; }
    searchForm.hidden = true;
    sendForm.hidden = false;
    sendInput.value = '';
    sendInput.focus();
    // On a secure address, offer what's on the clipboard straight away.
    if (navigator.clipboard && navigator.clipboard.readText && window.isSecureContext) {
      try { const clip = findLink(await navigator.clipboard.readText()); if (clip && !sendInput.value) sendInput.value = clip; } catch {}
    }
  });
  sendForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const url = findLink(sendInput.value);
    if (!url) { showHeard('That doesn’t look like a link. Copy one from YouTube, Instagram or a web page.', true); return; }
    sendInput.blur();
    sendForm.hidden = true;
    queueLink(url);
  });

  /* -----------------------------------------------------------------------
     8. Secure connection
     Android Chrome only gives a page the microphone, and only installs it
     as an app, over HTTPS. The TV signs a certificate for whatever address
     it has on this network; once the TVX certificate is installed on this
     phone (once, see the setup guide), that's trusted. So on every load of
     the plain http:// remote we check whether https://<same address>:8443
     is trusted here and, if it is, move there. The QR code can stay http://
     and keeps working on phones without the certificate.
     ----------------------------------------------------------------------- */
  let secureInfo = null;
  const setup = $('#voice-setup');
  const setupStatus = $('#setup-status');

  async function trustedSecureBase() {
    if (location.protocol !== 'http:') return null;
    try {
      secureInfo = await (await fetch('/api/remote-info', { cache: 'no-store' })).json();
    } catch { return null; }
    if (!secureInfo.httpsPort || !secureInfo.https) return null;
    const base = `https://${location.hostname}:${secureInfo.httpsPort}`;
    try {
      // Fails unless this phone trusts the TVX certificate (and port 8443 is forwarded).
      await fetch(base + '/healthz', { mode: 'no-cors', cache: 'no-store', signal: AbortSignal.timeout(2500) });
      return base;
    } catch { return null; }
  }

  function showSetup() {
    setupStatus.hidden = true;
    setup.hidden = false;
    setup.scrollIntoView({ block: 'start', behavior: 'smooth' });
  }
  $('#setup-later').addEventListener('click', () => { setup.hidden = true; keyboardVoiceFallback(); searchInput.focus(); });
  $('#setup-done').addEventListener('click', async () => {
    setupStatus.hidden = false;
    setupStatus.textContent = 'Checking…';
    const base = await trustedSecureBase();
    if (base) { setupStatus.textContent = 'All set. Switching to the secure remote…'; location.replace(base + location.pathname); return; }
    setupStatus.textContent = 'Not yet. Check that it was installed as a CA certificate, and that port 8443 is forwarded on the Chromebook (Settings → About ChromeOS → Developers → Linux → Port forwarding).';
  });

  const upgraded = trustedSecureBase().then((base) => {
    if (!base) return false;
    location.replace(base + location.pathname + location.search);   // keeps a shared link (?url=…)
    return true;
  });

  // Opened from the phone's Share menu (manifest share_target): /remote/?url=…&text=…
  // (After the move to the secure remote, if there is one, so it's sent once.)
  upgraded.then((moving) => {
    if (moving) return;
    const q = new URLSearchParams(location.search);
    if (!q.has('url') && !q.has('text') && !q.has('title')) return;
    const url = findLink(q.get('url')) || findLink(q.get('text')) || findLink(q.get('title'));
    history.replaceState(null, '', location.pathname);
    if (url) queueLink(url);
    else showHeard('There was no link in what you shared.', true);
  });

    /* -----------------------------------------------------------------------
     9. Now playing
     The TV tells the phone what's playing ({"t":"np",…}): from an app (via
     the extension, "src":"app") or TVX's own player ("src":"tvx"); the most
     recent one is shown. Between updates (every few seconds while playing)
     the time runs on here. Controls go back as {"t":"media","src","tab","a","v"}.
     ----------------------------------------------------------------------- */
  const np = $('#np');
  const npSeek = $('#np-seek');
  const npImg = $('#np-img');
  const SITES = { 'youtube.com': 'YouTube', 'music.youtube.com': 'YouTube Music', 'netflix.com': 'Netflix', 'spotify.com': 'Spotify',
    'primevideo.com': 'Prime Video', 'hotstar.com': 'JioHotstar', 'twitch.tv': 'Twitch', 'jiosaavn.com': 'JioSaavn' };
  const playingNow = { app: null, tvx: null };
  let npShown = null;
  let dragging = false;
  const clock = (t) => {
    t = Math.max(0, Math.floor(t || 0));
    const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), s = String(t % 60).padStart(2, '0');
    return h ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
  };

  function onNowPlaying(m) {
    if (m.src !== 'app' && m.src !== 'tvx') return;
    playingNow[m.src] = m.none ? null : { ...m, got: performance.now() };
    renderNowPlaying();
  }
  const current = () => [playingNow.app, playingNow.tvx].filter(Boolean).sort((a, b) => b.got - a.got)[0] || null;
  const positionNow = (st) => Math.min(st.dur || Infinity, st.pos + (st.paused ? 0 : ((performance.now() - st.got) / 1000) * (st.rate || 1)));

  function renderNowPlaying() {
    const st = current();
    np.hidden = !st;
    if (!st) { npShown = null; return; }
    const site = SITES[st.site] || st.site;
    $('#np-title').textContent = st.title || site;
    $('#np-sub').textContent = [st.sub && st.sub !== st.title ? st.sub : '', site].filter(Boolean).filter((v, i, a) => a.indexOf(v) === i).join(' · ');
    $('#np-ad').hidden = !st.ad;
    if (st.art && npImg.getAttribute('src') !== st.art) { npImg.hidden = true; npImg.src = st.art; }
    if (!st.art) { npImg.hidden = true; npImg.removeAttribute('src'); }
    np.dataset.paused = st.paused ? '1' : '0';
    np.classList.toggle('no-seek', !st.canSeek);
    $('#np-dur').textContent = st.dur ? clock(st.dur) : '';
    const btn = (a) => np.querySelector(`[data-np="${a}"]`);
    btn('prev').disabled = !st.canPrev;
    btn('next').disabled = !st.canNext;
    btn('cc').hidden = st.cc === null || st.cc === undefined;
    btn('cc').classList.toggle('is-on', !!st.cc);
    btn('speed').hidden = !st.canSpeed;
    btn('speed').textContent = `${st.rate || 1}×`;
    npShown = st;
    tickNowPlaying();
  }
  npImg.addEventListener('load', () => { npImg.hidden = false; });
  npImg.addEventListener('error', () => { npImg.hidden = true; });

  function tickNowPlaying() {
    const st = npShown;
    if (!st || dragging) return;
    const pos = positionNow(st);
    $('#np-cur').textContent = clock(pos);
    npSeek.value = st.dur ? Math.round((pos / st.dur) * 1000) : 0;
    npSeek.style.setProperty('--p', `${st.dur ? (pos / st.dur) * 100 : 0}%`);
  }
  setInterval(tickNowPlaying, 500);

  function npCommand(a, v) {
    const st = npShown;
    if (!st) return;
    haptic();
    send({ t: 'media', src: st.src, tab: st.tab, a, v });
  }
  npSeek.addEventListener('input', () => {
    dragging = true;
    const st = npShown;
    if (st && st.dur) {
      $('#np-cur').textContent = clock((npSeek.value / 1000) * st.dur);
      npSeek.style.setProperty('--p', `${npSeek.value / 10}%`);
    }
  });
  npSeek.addEventListener('change', () => {
    const st = npShown;
    dragging = false;
    if (!st || !st.dur) return;
    const to = (npSeek.value / 1000) * st.dur;
    npCommand('seekTo', Math.round(to));
    Object.assign(st, { pos: to, got: performance.now() });   // move now; the TV confirms in a moment
    tickNowPlaying();
  });
  for (const b of np.querySelectorAll('[data-np]')) {
    b.addEventListener('click', () => {
      const a = b.dataset.np;
      npCommand(a);
      if (a === 'toggle' && npShown) {                         // show it at once
        npShown.pos = positionNow(npShown);
        npShown.got = performance.now();
        npShown.paused = !npShown.paused;
        np.dataset.paused = npShown.paused ? '1' : '0';
      }
    });
  }
  // Tap the title: a slimmer panel, remembered.
  $('#np-head').addEventListener('click', () => {
    np.classList.toggle('is-mini');
    localStorage.setItem('tvx-np-mini', np.classList.contains('is-mini') ? '1' : '0');
  });
  np.classList.toggle('is-mini', localStorage.getItem('tvx-np-mini') === '1');

  connect();
})();
