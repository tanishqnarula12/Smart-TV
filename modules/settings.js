/* =========================================================================
   TVX module: Settings
   -------------------------------------------------------------------------
   A side panel (like Android TV's quick settings), opened from the gear
   button in the top bar or by saying "settings". Everything in it works
   with the remote: arrows move, OK changes a setting, Back closes it.
     - Clock: 12-hour / 24-hour
     - Screensaver: off, or after 2/5/10/15/30 minutes; "start now"
     - Keep screen on: the extension stops ChromeOS switching the display off
     - Skip ads when possible: the extension presses a site's own Skip button
     - YouTube: its TV app or the website; sleep timer; "On this device" row;
       clear Continue watching
     - Weather: on/off, °C/°F, city
     - Add an app: any website becomes a tile (type on the phone remote)
     - Your apps: remove apps you added
   Choices are saved in this browser (TVX.prefs / TVX.savePrefs).
   ========================================================================= */
(() => {
  'use strict';
  const SAVER_STEPS = [0, 2, 5, 10, 15, 30];
  const PALETTE = ['#c2410c', '#0e7490', '#7c3aed', '#be123c', '#15803d', '#1d4ed8', '#a16207', '#9d174d'];
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  TVX.registerModule({
    id: 'settings',
    init(tvx) {
      /* ---- Gear button in the top bar ---- */
      const gear = document.createElement('button');
      gear.type = 'button';
      gear.className = 'icon-btn';
      gear.dataset.nav = '';
      gear.setAttribute('aria-label', 'Settings');
      gear.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2.2"/><circle cx="9" cy="17" r="2.2"/></svg>`;
      document.querySelector('.topbar-tools')?.prepend(gear);

      /* ---- Panel ---- */
      const sheet = document.createElement('div');
      sheet.className = 'sheet';
      sheet.hidden = true;
      sheet.setAttribute('role', 'dialog');
      sheet.setAttribute('aria-label', 'Settings');
      sheet.innerHTML = `
        <div class="sheet-panel">
          <h2 class="sheet-title">Settings</h2>
          <div class="sheet-group">
            <button type="button" class="row" data-nav data-action="connect"><span>Connect a phone</span><b>QR code ›</b></button>
            <button type="button" class="row" data-nav data-action="tvmode"><span>TV mode (full screen)</span><b data-value="tvmode"></b></button>
            <button type="button" class="row" data-nav data-action="keepawake"><span>Keep screen on</span><b data-value="keepawake"></b></button>
            <button type="button" class="row" data-nav data-action="autoskip"><span>Skip ads when possible</span><b data-value="autoskip"></b></button>
            <button type="button" class="row" data-nav data-action="clock"><span>Clock</span><b data-value="clock"></b></button>
            <button type="button" class="row" data-nav data-action="saver"><span>Screensaver</span><b data-value="saver"></b></button>
            <button type="button" class="row" data-nav data-action="saver-now"><span>Start screensaver now</span><b>›</b></button>
          </div>

          <h3 class="sheet-sub">Watching</h3>
          <div class="sheet-group">
            <button type="button" class="row" data-nav data-action="sleep"><span>Sleep timer</span><b data-value="sleep"></b></button>
            <button type="button" class="row" data-nav data-action="tvapps"><span>YouTube</span><b data-value="tvapps"></b></button>
            <button type="button" class="row" data-nav data-action="mediarow"><span>On this device (row)</span><b data-value="mediarow"></b></button>
            <button type="button" class="row" data-nav data-action="clear-continue"><span>Clear Continue watching</span><b>›</b></button>
          </div>

          <h3 class="sheet-sub">Weather</h3>
          <div class="sheet-group">
            <button type="button" class="row" data-nav data-action="weather"><span>Show weather</span><b data-value="weather"></b></button>
            <button type="button" class="row" data-nav data-action="units"><span>Units</span><b data-value="units"></b></button>
          </div>
          <form class="inline-form" data-form="city" novalidate>
            <input data-nav name="city" placeholder="City (empty = this device's location)" maxlength="60" autocomplete="off" spellcheck="false">
            <button data-nav type="submit" class="btn">Set</button>
          </form>

          <h3 class="sheet-sub">Add an app</h3>
          <form class="add-app" data-form="app" novalidate>
            <input data-nav name="name" placeholder="Name, e.g. SonyLIV" maxlength="40" autocomplete="off" spellcheck="false">
            <input data-nav name="url" placeholder="Website, e.g. sonyliv.com" autocomplete="off" spellcheck="false" inputmode="url">
            <button data-nav type="submit" class="btn">Add app</button>
          </form>
          <p class="sheet-note">Select a box, then type on your phone remote.</p>

          <h3 class="sheet-sub" data-mine-title hidden>Your apps</h3>
          <div class="sheet-group" data-mine></div>

          <button type="button" class="btn btn--ghost" data-nav data-action="close">Done</button>
        </div>`;
      tvx.overlays.appendChild(sheet);

      // The TVX Companion extension reads this to know whether to press "Skip ad" by itself.
      const publishAutoSkip = () => { document.documentElement.dataset.autoSkip = tvx.prefs.autoSkip === false ? 'off' : 'on'; };
      publishAutoSkip();
      // The extension keeps the display on while TVX is in use, unless this is off.
      const publishKeepAwake = () => { document.documentElement.dataset.keepAwake = tvx.prefs.keepAwake === false ? 'off' : 'on'; };
      publishKeepAwake();

      const form = sheet.querySelector('.add-app');
      const mine = sheet.querySelector('[data-mine]');
      const mineTitle = sheet.querySelector('[data-mine-title]');
      let closeTimer = 0;

      function refresh() {
        sheet.querySelector('[data-value="clock"]').textContent = tvx.settings.clock24h ? '24-hour' : '12-hour';
        const m = tvx.settings.screensaverMinutes;
        sheet.querySelector('[data-value="saver"]').textContent = m ? `After ${m} min` : 'Off';
        sheet.querySelector('[data-value="autoskip"]').textContent = tvx.prefs.autoSkip === false ? 'Off' : 'On';
        sheet.querySelector('[data-value="tvmode"]').textContent = tvx.prefs.tvMode === false ? 'Off' : 'On';
        sheet.querySelector('[data-value="keepawake"]').textContent = tvx.prefs.keepAwake === false ? 'Off' : (tvx.companion.available() ? 'On' : 'On (needs TVX Companion)');
        sheet.querySelector('[data-value="sleep"]').textContent = tvx.sleep ? tvx.sleep.label() : 'Off';
        sheet.querySelector('[data-value="tvapps"]').textContent = tvx.prefs.tvApps === false ? 'Website'
          : tvx.companion.available() ? 'TV app' : 'TV app (needs TVX Companion)';
        sheet.querySelector('[data-value="mediarow"]').textContent = tvx.prefs.mediaRow === false ? 'Hidden' : 'Shown';
        sheet.querySelector('[data-value="weather"]').textContent = tvx.prefs.weatherOff ? 'Off' : 'On';
        sheet.querySelector('[data-value="units"]').textContent = tvx.prefs.weatherUnits === 'F' ? '°F' : '°C';
        const cityInput = sheet.querySelector('[name="city"]');
        if (document.activeElement !== cityInput) cityInput.value = tvx.prefs.weatherCity || '';
        const custom = tvx.prefs.customApps || [];
        mineTitle.hidden = custom.length === 0;
        mine.innerHTML = custom.map((a) => `
          <button type="button" class="row" data-nav data-remove="${esc(a.id)}">
            <span><i class="swatch" style="background:${esc(a.color)}"></i>${esc(a.name)}</span><b>Remove</b>
          </button>`).join('');
      }

      function open() {
        clearTimeout(closeTimer);
        refresh();
        sheet.hidden = false;
        void sheet.offsetWidth;          // apply the start position so the slide-in animates
        sheet.classList.add('is-open');
        tvx.focus(sheet.querySelector('[data-nav]'));
      }

      // The arrow keys leave the panel as soon as it starts sliding out.
      function close() {
        sheet.classList.remove('is-open');
        clearTimeout(closeTimer);
        closeTimer = setTimeout(() => { sheet.hidden = true; }, 280);
        tvx.focus(gear);
      }
      const isOpen = () => sheet.classList.contains('is-open');

      gear.addEventListener('click', open);
      tvx.on('settings:open', open);
      tvx.on('sleep:changed', () => { if (isOpen()) refresh(); });
      tvx.onBack(() => { if (isOpen()) { close(); return true; } return false; });

      function save(key, value) {
        tvx.settings[key] = value;
        tvx.prefs[key] = value;
        tvx.savePrefs();
        tvx.emit('settings-changed', { key, value });
      }

      sheet.addEventListener('click', (e) => {
        const btn = e.target.closest('button');
        if (!btn) return;
        const action = btn.dataset.action;
        if (action === 'clock') { save('clock24h', !tvx.settings.clock24h); tvx.refreshClock(); refresh(); }
        else if (action === 'saver') {
          const i = SAVER_STEPS.indexOf(tvx.settings.screensaverMinutes);
          save('screensaverMinutes', SAVER_STEPS[(i + 1) % SAVER_STEPS.length]);
          refresh();
        }
        else if (action === 'autoskip') { save('autoSkip', tvx.prefs.autoSkip === false); publishAutoSkip(); refresh(); }
        else if (action === 'tvmode') { save('tvMode', tvx.prefs.tvMode === false); refresh(); }
        else if (action === 'keepawake') { save('keepAwake', tvx.prefs.keepAwake === false); publishKeepAwake(); refresh(); }
        else if (action === 'sleep') { if (tvx.sleep) tvx.sleep.next(); refresh(); }
        else if (action === 'tvapps') { save('tvApps', tvx.prefs.tvApps === false); refresh(); }
        else if (action === 'mediarow') { save('mediaRow', tvx.prefs.mediaRow === false); refresh(); }
        else if (action === 'clear-continue') tvx.emit('continue:clear');
        else if (action === 'weather') { save('weatherOff', !tvx.prefs.weatherOff); refresh(); }
        else if (action === 'units') { save('weatherUnits', tvx.prefs.weatherUnits === 'F' ? 'C' : 'F'); refresh(); }
        else if (action === 'connect') { close(); setTimeout(() => tvx.emit('connect:open'), 300); }
        else if (action === 'saver-now') { close(); setTimeout(() => tvx.emit('screensaver:start'), 300); }
        else if (action === 'close') close();
        else if (btn.dataset.remove) removeApp(btn.dataset.remove);
      });

      sheet.querySelector('[data-form="city"]').addEventListener('submit', (e) => {
        e.preventDefault();
        const city = e.target.elements.city.value.trim();
        save('weatherCity', city);
        tvx.toast(city ? `Weather for ${city}` : 'Weather for this device’s location');
      });

      /* ---- Add / remove apps ---- */
      function normaliseUrl(raw) {
        let v = raw.trim();
        if (!v) return null;
        if (!/^https?:\/\//i.test(v)) v = 'https://' + v.replace(/^\/+/, '');
        try {
          const u = new URL(v);
          return u.hostname.includes('.') ? u.href : null;
        } catch { return null; }
      }

      form.addEventListener('submit', (e) => {
        e.preventDefault();
        const nameEl = form.elements.name;
        const urlEl = form.elements.url;
        const name = nameEl.value.trim();
        const url = normaliseUrl(urlEl.value);
        if (!name) { tvx.focus(nameEl); tvx.toast('Type a name for the app first'); return; }
        if (!url) { tvx.focus(urlEl); tvx.toast('Type a website, e.g. sonyliv.com'); return; }

        const host = new URL(url).hostname.replace(/^www\./, '');
        const hash = [...host].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);
        const words = name.split(/\s+/).filter(Boolean);
        const app = {
          id: 'custom-' + Date.now().toString(36),
          name,
          url,
          color: PALETTE[hash % PALETTE.length],
          badge: name.length <= 10 ? name : words.slice(0, 2).map((w) => w[0].toUpperCase()).join(''),
          desc: host,
          tags: [host.split('.')[0]],
          custom: true,
        };
        tvx.prefs.customApps = [...(tvx.prefs.customApps || []), app];
        tvx.savePrefs();
        tvx.apps.push(app);
        tvx.render();
        nameEl.value = '';
        urlEl.value = '';
        refresh();
        tvx.toast(`Added ${name}`);
        tvx.focus(nameEl);
      });

      function removeApp(id) {
        const app = (tvx.prefs.customApps || []).find((a) => a.id === id);
        tvx.prefs.customApps = (tvx.prefs.customApps || []).filter((a) => a.id !== id);
        tvx.savePrefs();
        const i = tvx.apps.findIndex((a) => a.id === id);
        if (i >= 0) tvx.apps.splice(i, 1);
        tvx.render();
        refresh();
        if (app) tvx.toast(`Removed ${app.name}`);
        tvx.focus(mine.querySelector('[data-nav]') || form.elements.name);
      }
    },
  });
})();
