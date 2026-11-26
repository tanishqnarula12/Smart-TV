/* =========================================================================
   TVX Remote: phone side
   -------------------------------------------------------------------------
   1. Connection   WebSocket to server.py with automatic reconnect
   2. Buttons      instant pointerdown presses, hold-to-repeat, haptics
   3. Search       streams typed text to the TV's search bar

   Messages sent (tiny JSON):
     {"t":"key","k":"ArrowUp"}   a button press
     {"t":"text","v":"lofi"}     the whole search text, sent on every keystroke
     {"t":"submit"}              Enter on the phone keyboard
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

    ws.onopen = () => { retry = 0; refreshStatus(); };
    ws.onmessage = (e) => {
      let msg;
      try { msg = JSON.parse(e.data); } catch { return; }
      if (msg.t === 'tvs') { tvCount = msg.n | 0; refreshStatus(); }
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

  function keyboardVoiceFallback() {
    openSearch();
    searchInput.placeholder = 'Tap 🎤 on your keyboard and speak';
    showHeard('One-tap voice needs a one-time Chrome setting on this phone. Until then, use the mic on your keyboard.', true);
  }

  function startVoice() {
    if (voiceBlocked) { keyboardVoiceFallback(); searchInput.focus(); return; }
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
        keyboardVoiceFallback();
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
    try { rec.start(); } catch { voiceBlocked = true; keyboardVoiceFallback(); }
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

  connect();
})();
