/* =========================================================================
   TVX module: Sleep timer
   -------------------------------------------------------------------------
   "Sleep in 30 minutes": when the time is up, every video and song is
   paused and the TV shows a black screen (ChromeOS then switches the
   display off, as it does when the Chromebook is left alone).
     Set it:    Settings → Sleep timer (Off, 15, 30, 45, 60, 90 min), or say
                "sleep in 30 minutes" / "set a sleep timer for an hour"
     Cancel:    the same row, or say "cancel the sleep timer"
   A "Sleep · 25 min" pill sits under the clock while it runs, and a minute
   before, the TV says so (in apps too).
   The timer lives in the TVX Companion extension, so it keeps counting
   while you watch something. Without the extension it only works while
   TVX itself is on screen.
   ========================================================================= */
(() => {
  'use strict';
  const STEPS = [0, 15, 30, 45, 60, 90];

  TVX.registerModule({
    id: 'sleep',
    init(tvx) {
      let sleepAt = null;           // when the TV goes to sleep (ms), or null
      let localTimer = 0;           // only without the extension
      let warnTimer = 0;
      let lastMinutes = 0;

      /* ---- Pill under the clock ---- */
      const pill = document.createElement('span');
      pill.className = 'pill pill--sleep';
      pill.hidden = true;
      document.querySelector('.status-row')?.prepend(pill);

      const minutesLeft = () => (sleepAt ? Math.max(1, Math.ceil((sleepAt - Date.now()) / 60000)) : 0);
      function paint() {
        pill.hidden = !sleepAt;
        if (sleepAt) pill.textContent = `Sleep · ${minutesLeft()} min`;
        tvx.emit('sleep:changed', sleepAt);
      }

      function setLocal(at) {
        sleepAt = at;
        clearTimeout(localTimer);
        clearTimeout(warnTimer);
        if (at && !tvx.companion.available()) {
          localTimer = setTimeout(() => { sleepAt = null; paint(); sleep(); }, at - Date.now());
        }
        if (at && at - Date.now() > 60000) {
          warnTimer = setTimeout(() => tvx.toast('💤  Sleeping in 1 minute', 5000), at - Date.now() - 60000);
        }
        paint();
      }

      function set(minutes) {
        minutes = Math.max(0, Math.round(Number(minutes) || 0));
        lastMinutes = minutes;
        // The extension keeps the real timer (and tells us back through 'companion').
        tvx.companion.send({ sleep: minutes });
        setLocal(minutes ? Date.now() + minutes * 60000 : null);
      }

      // Settings: each press goes to the next step (Off → 15 → 30 → 45 → 60 → 90 → Off).
      function next() {
        const i = STEPS.indexOf(lastMinutes);
        set(STEPS[(i + 1) % STEPS.length]);
        return sleepAt ? `In ${minutesLeft()} min` : 'Off';
      }

      tvx.on('companion', (data) => {
        if (!('sleepAt' in data)) return;
        const at = data.sleepAt && data.sleepAt > Date.now() ? data.sleepAt : null;
        if (!at) lastMinutes = 0;
        setLocal(at);
      });
      tvx.on('minute', () => { if (sleepAt) paint(); });

      /* ---- Asleep: a black screen; any button wakes it ---- */
      const screen = document.createElement('div');
      screen.className = 'sleep-screen';
      screen.hidden = true;
      screen.innerHTML = '<p>Good night</p>';
      tvx.overlays.appendChild(screen);
      let asleep = false;

      function sleep() {
        if (asleep) return;
        asleep = true;
        tvx.sleeping = true;
        while (document.querySelector('.sheet.is-open')) { if (!tvx.back.closeTop()) break; }
        screen.hidden = false;
        void screen.offsetWidth;
        screen.classList.add('is-on');
      }
      function wake() {
        if (!asleep) return false;
        asleep = false;
        tvx.sleeping = false;
        tvx.companion.send({ awake: true });           // the extension keeps the display on again
        screen.classList.remove('is-on');
        setTimeout(() => { screen.hidden = true; }, 600);
        return true;
      }
      tvx.interceptKey(() => wake());
      tvx.on('remote', (m) => { if (m.t === 'voice' || m.t === 'text') wake(); });
      addEventListener('pointerdown', wake, true);

      // The extension opens TVX with #sleep when the time is up.
      const fromHash = () => {
        if (location.hash !== '#sleep') return;
        history.replaceState(history.state, '', location.pathname + location.search);
        sleep();
      };
      addEventListener('hashchange', fromHash);
      fromHash();

      tvx.sleep = { set, next, cancel: () => set(0), minutesLeft, label: () => (sleepAt ? `In ${minutesLeft()} min` : 'Off') };
    },
  });
})();
