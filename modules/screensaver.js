/* =========================================================================
   TVX module: Screensaver (ambient mode)
   -------------------------------------------------------------------------
   After TVX.settings.screensaverMinutes of no input, the screen fades to a
   dark ambient clock with the date and weather. It drifts slowly so nothing
   stays in one place (protects the TV panel). Any key, remote press, mouse
   movement or voice command wakes it; the waking press is not passed on.
   Only runs while the TVX tab is visible (never on top of an app).
   ========================================================================= */
(() => {
  'use strict';

  TVX.registerModule({
    id: 'screensaver',
    init(tvx) {
      const el = document.createElement('div');
      el.className = 'saver';
      el.hidden = true;
      el.innerHTML = `
        <div class="saver-glow"></div>
        <div class="saver-inner">
          <div class="saver-time"><span data-t></span><small data-p></small></div>
          <div class="saver-date" data-d></div>
          <div class="saver-weather" data-w hidden></div>
        </div>`;
      tvx.overlays.appendChild(el);
      const $ = (s) => el.querySelector(s);

      let idleTimer = 0;
      let hideTimer = 0;
      let active = false;

      function paint() {
        const now = new Date();
        const parts = new Intl.DateTimeFormat(undefined, {
          hour: 'numeric', minute: '2-digit', hour12: !tvx.settings.clock24h,
        }).formatToParts(now);
        $('[data-t]').textContent = parts.filter((p) => p.type !== 'dayPeriod').map((p) => p.value).join('').trim();
        const period = parts.find((p) => p.type === 'dayPeriod');
        $('[data-p]').textContent = period ? period.value.toUpperCase() : '';
        $('[data-d]').textContent = now.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' });
        const w = tvx.weather;
        const wEl = $('[data-w]');
        wEl.hidden = !w;
        if (w) wEl.textContent = `${Math.round(w.temp)}° · ${w.label}${w.place ? ' · ' + w.place : ''}`;
      }

      function start() {
        if (active || document.hidden) return;
        if (tvx.playing || tvx.sleeping) { arm(); return; }   // watching a file, or asleep (already black)
        active = true;
        clearTimeout(hideTimer);
        paint();
        el.hidden = false;
        void el.offsetWidth;
        el.classList.add('is-on');
        tvx.emit('screensaver', true);
      }

      function stop() {
        if (!active) return false;
        active = false;
        el.classList.remove('is-on');
        hideTimer = setTimeout(() => { el.hidden = true; }, 700);
        tvx.emit('screensaver', false);
        arm();
        return true;
      }

      function arm() {
        clearTimeout(idleTimer);
        const minutes = Number(tvx.settings.screensaverMinutes) || 0;
        if (minutes > 0 && !document.hidden && !active) idleTimer = setTimeout(start, minutes * 60_000);
      }

      // Every key and remote press goes through here first.
      tvx.interceptKey(() => {
        if (stop()) return true;          // the waking press is swallowed
        arm();
        return false;
      });
      for (const type of ['pointermove', 'pointerdown', 'wheel']) {
        addEventListener(type, () => { if (!stop()) arm(); }, { passive: true });
      }
      tvx.on('remote', (m) => { if (m.t === 'voice' || m.t === 'text') { stop(); arm(); } });
      tvx.on('minute', () => { if (active) paint(); });
      tvx.on('weather', () => { if (active) paint(); });
      tvx.on('screensaver:start', start);
      tvx.on('settings-changed', arm);
      document.addEventListener('visibilitychange', () => {
        if (document.hidden) { clearTimeout(idleTimer); stop(); } else arm();
      });
      arm();
    },
  });
})();
