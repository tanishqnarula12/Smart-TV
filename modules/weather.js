/* =========================================================================
   TVX module: Weather
   -------------------------------------------------------------------------
   Live weather from Open-Meteo (free, no account or API key).
   Location: the city set in Settings, otherwise the Chromebook's own
   location (asked once), otherwise nothing is shown.
   The line under the clock switches between the date and the weather every
   few seconds. Data refreshes every 20 minutes, and the last reading is
   cached so it shows instantly after a reload.
   Emits 'weather' with { temp, high, low, label, icon, place, units } for other
   modules (the screensaver shows it too).
   ========================================================================= */
(() => {
  'use strict';
  const REFRESH_MS = 20 * 60 * 1000;
  const SWITCH_MS = 7000;              // date <-> weather swap
  const CACHE_KEY = 'tvx:weather';

  // WMO weather codes -> label + icon name
  const CODES = [
    [[0], 'Clear', 'clear'], [[1], 'Mostly clear', 'clear'], [[2], 'Partly cloudy', 'partly'],
    [[3], 'Cloudy', 'cloud'], [[45, 48], 'Fog', 'fog'], [[51, 53, 55, 56, 57], 'Drizzle', 'rain'],
    [[61, 63, 66, 80, 81], 'Rain', 'rain'], [[65, 67, 82], 'Heavy rain', 'rain'],
    [[71, 73, 75, 77, 85, 86], 'Snow', 'snow'], [[95, 96, 99], 'Thunderstorm', 'storm'],
  ];
  const describe = (code) => {
    const hit = CODES.find(([codes]) => codes.includes(code));
    return hit ? { label: hit[1], icon: hit[2] } : { label: 'Weather', icon: 'cloud' };
  };

  // Small line icons (stroke = currentColor).
  const ICONS = {
    clear: '<circle cx="12" cy="12" r="4.2"/><path d="M12 2.5v2.2M12 19.3v2.2M2.5 12h2.2M19.3 12h2.2M5.3 5.3l1.6 1.6M17.1 17.1l1.6 1.6M5.3 18.7l1.6-1.6M17.1 6.9l1.6-1.6"/>',
    night: '<path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z"/>',
    partly: '<path d="M8 3.5v1.6M3.5 8h1.6M4.8 4.8l1.1 1.1M11.2 4.8l-1.1 1.1"/><path d="M5.6 10.6a3.2 3.2 0 0 1 5.7-2.2"/><path d="M7.5 20h10a4 4 0 0 0 0-8 5 5 0 0 0-9.6 1.6A3.2 3.2 0 0 0 7.5 20z"/>',
    cloud: '<path d="M6.5 19h11a4.5 4.5 0 0 0 0-9 6 6 0 0 0-11.5 2A3.5 3.5 0 0 0 6.5 19z"/>',
    fog: '<path d="M4 9h16M3 13h18M5 17h14"/>',
    rain: '<path d="M6.5 15h11a4.5 4.5 0 0 0 0-9 6 6 0 0 0-11.5 2A3.5 3.5 0 0 0 6.5 15z"/><path d="M8 18l-1 2.5M12 18l-1 2.5M16 18l-1 2.5"/>',
    snow: '<path d="M6.5 14h11a4.5 4.5 0 0 0 0-9 6 6 0 0 0-11.5 2A3.5 3.5 0 0 0 6.5 14z"/><path d="M8 18h.01M12 19h.01M16 18h.01M10 21h.01M14 21h.01"/>',
    storm: '<path d="M6.5 14h11a4.5 4.5 0 0 0 0-9 6 6 0 0 0-11.5 2A3.5 3.5 0 0 0 6.5 14z"/><path d="M12.5 15l-2.5 4h3l-2 3.5"/>',
  };
  const icon = (name) => `<svg class="wx-icon" viewBox="0 0 24 24" aria-hidden="true">${ICONS[name] || ICONS.cloud}</svg>`;
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  TVX.registerModule({
    id: 'weather',
    init(tvx) {
      const sub = document.getElementById('clock-sub');
      const line = document.getElementById('clock-weather');
      if (!sub || !line) return;
      let refreshTimer = 0;
      let switchTimer = 0;
      let current = null;

      const units = () => (tvx.prefs.weatherUnits === 'F' ? 'F' : 'C');

      function show(w) {
        current = w;
        tvx.weather = w;
        line.innerHTML = `${icon(w.icon)}<b>${Math.round(w.temp)}°</b> ${esc(w.label)}` +
          `<span class="wx-range">${Math.round(w.high)}° / ${Math.round(w.low)}°</span>` +
          (w.place ? `<span class="wx-place">${esc(w.place)}</span>` : '');
        line.hidden = false;
        tvx.emit('weather', w);
        startSwitching();
      }

      function hide() {
        current = null;
        tvx.weather = null;
        line.hidden = true;
        sub.classList.remove('show-weather');
        clearInterval(switchTimer);
        tvx.emit('weather', null);
      }

      function startSwitching() {
        clearInterval(switchTimer);
        switchTimer = setInterval(() => {
          if (!document.hidden && current) sub.classList.toggle('show-weather');
        }, SWITCH_MS);
      }

      async function locate() {
        const city = (tvx.prefs.weatherCity || '').trim();
        if (city) {
          const r = await fetch(`https://geocoding-api.open-meteo.com/v1/search?count=1&language=en&format=json&name=${encodeURIComponent(city)}`);
          const j = await r.json();
          const hit = j.results && j.results[0];
          if (!hit) throw new Error(`City "${city}" not found`);
          return { lat: hit.latitude, lon: hit.longitude, place: hit.name };
        }
        // No city set: use the device's location (the browser asks once).
        return new Promise((resolve, reject) => {
          if (!navigator.geolocation) return reject(new Error('no geolocation'));
          navigator.geolocation.getCurrentPosition(
            (p) => resolve({ lat: p.coords.latitude, lon: p.coords.longitude, place: '' }),
            reject,
            { maximumAge: 6 * 3600 * 1000, timeout: 15000 },
          );
        });
      }

      async function refresh() {
        clearTimeout(refreshTimer);
        refreshTimer = setTimeout(refresh, REFRESH_MS);
        if (tvx.prefs.weatherOff) { hide(); return; }
        try {
          const loc = await locate();
          const u = units();
          const url = 'https://api.open-meteo.com/v1/forecast' +
            `?latitude=${loc.lat.toFixed(3)}&longitude=${loc.lon.toFixed(3)}` +
            '&current=temperature_2m,weather_code,is_day&daily=temperature_2m_max,temperature_2m_min' +
            `&timezone=auto&forecast_days=1${u === 'F' ? '&temperature_unit=fahrenheit' : ''}`;
          const j = await (await fetch(url)).json();
          const d = describe(j.current.weather_code);
          const w = {
            temp: j.current.temperature_2m,
            high: j.daily.temperature_2m_max[0],
            low: j.daily.temperature_2m_min[0],
            label: d.label,
            icon: d.icon === 'clear' && !j.current.is_day ? 'night' : d.icon,
            place: loc.place,
            units: u,
            at: Date.now(),
          };
          try { localStorage.setItem(CACHE_KEY, JSON.stringify(w)); } catch {}
          show(w);
        } catch (err) {
          console.info('[TVX] weather unavailable:', err.message || err);
          if (!current) hide();          // keep showing the last good reading if there is one
        }
      }

      // Show the cached reading straight away (if it's less than 2 hours old and units match).
      // TVX reloads every time you come back from an app, so a fresh reading is reused
      // instead of fetched again.
      let cachedAge = Infinity;
      try {
        const cached = JSON.parse(localStorage.getItem(CACHE_KEY));
        if (cached && Date.now() - cached.at < 2 * 3600 * 1000 && cached.units === units() && !tvx.prefs.weatherOff) {
          show(cached);
          cachedAge = Date.now() - cached.at;
        }
      } catch {}

      tvx.on('settings-changed', ({ key }) => {
        if (key === 'weatherCity' || key === 'weatherUnits' || key === 'weatherOff') {
          try { localStorage.removeItem(CACHE_KEY); } catch {}
          refresh();
        }
      });
      document.addEventListener('visibilitychange', () => {
        if (!document.hidden && current && Date.now() - current.at > REFRESH_MS) refresh();
      });
      if (cachedAge < REFRESH_MS) refreshTimer = setTimeout(refresh, REFRESH_MS - cachedAge);
      else refresh();
    },
  });
})();
