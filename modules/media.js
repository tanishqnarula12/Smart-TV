/* =========================================================================
   TVX module: On this device
   -------------------------------------------------------------------------
   A row with the videos and music on the Chromebook (newest first) and a
   full-screen player driven by the remote:
     OK / ⏯         play or pause            ← → / ⏪ ⏩   back / ahead 10 s
     ↑ ↓            show the progress bar     🔉 🔊 🔇     volume
     Back           close the player          Home         close, go home
   Videos remember where you stopped; songs play the next song when they end.
   Files come from server.py (/media/index.json), which looks in the Linux
   home folder and in ChromeOS folders shared with Linux (Files app →
   right-click Downloads or a USB drive → Share with Linux). Only the TV
   itself can list or play them. Settings → "On this device" hides the row.
   ========================================================================= */
(() => {
  'use strict';
  const MAX_CARDS = 40;
  const SEEK_S = 10;
  const BAR_MS = 3200;
  const POS_KEY = 'tvx:media-pos';
  const ICONS = {
    video: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2.5"/><path d="M10 9.2v5.6l4.6-2.8z"/></svg>',
    audio: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 18V5l11-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="17" cy="16" r="3"/></svg>',
    folder: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 7.5A1.5 1.5 0 0 1 4.5 6h4l2 2h9A1.5 1.5 0 0 1 21 9.5v8a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 17.5z"/></svg>',
  };
  const COLORS = { video: '#1f4e8c', audio: '#6b2fa0', folder: '#3a4152' };

  const clock = (s) => {
    s = Math.max(0, Math.floor(s || 0));
    const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = String(s % 60).padStart(2, '0');
    return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
  };
  const sizeText = (b) => (b >= 1e9 ? `${(b / 1e9).toFixed(1)} GB` : `${Math.max(1, Math.round(b / 1e6))} MB`);
  const readPositions = () => { try { return JSON.parse(localStorage.getItem(POS_KEY)) || {}; } catch { return {}; } };

  TVX.registerModule({
    id: 'media',
    init(tvx) {
      if (!/^https?:$/.test(location.protocol)) return;
      const row = tvx.makeShelf({ id: 'media', title: 'On this device', order: 20 });
      let files = [];

      /* ---- The row ---- */
      async function load() {
        if (tvx.prefs.mediaRow === false) { row.setItems([]); return; }
        let data;
        try {
          const r = await fetch('/media/index.json', { cache: 'no-store' });
          if (!r.ok) throw new Error(r.status);   // 403: not opened on the TV itself; 404: plain web server
          data = await r.json();
        } catch {
          row.setItems([]);
          return;
        }
        files = data.items || [];
        if (!files.length) {
          const tip = data.shared
            ? 'No videos or music in the shared folders yet'
            : 'Files app → right-click Downloads → Share with Linux';
          row.setItems([{
            id: 'media-hint', name: 'Add your videos and music', media: true, glyph: ICONS.folder, color: COLORS.folder,
            meta: tip,
            desc: 'In the Chromebook’s Files app, right-click Downloads (or a USB drive) and choose “Share with Linux”. Videos and music there show up here.',
            action: () => tvx.toast('Files app → right-click Downloads → Share with Linux', 4000),
          }]);
          return;
        }
        const saved = readPositions();
        row.setItems(files.slice(0, MAX_CARDS).map((f, i) => {
          const pos = saved[f.id];
          return {
            id: 'media-' + f.id,
            name: f.name,
            media: true,
            glyph: ICONS[f.kind],
            color: COLORS[f.kind],
            meta: `${f.kind === 'video' ? 'Video' : 'Music'} · ${f.folder}`,
            desc: `${f.folder} · ${f.ext.toUpperCase()} · ${sizeText(f.size)}`,
            progress: pos && pos.d ? pos.t / pos.d : 0,
            action: () => open(i),
          };
        }));
      }

      /* ---- The player ---- */
      const player = document.createElement('div');
      player.className = 'player';
      player.hidden = true;
      player.innerHTML = `
        <video class="player-video" playsinline preload="metadata"></video>
        <div class="player-audio">${ICONS.audio}<b></b><span></span></div>
        <div class="player-osd" aria-live="polite"></div>
        <div class="player-bar">
          <div class="player-title"></div>
          <div class="player-track"><i></i></div>
          <div class="player-times"><span data-cur>0:00</span><span data-hint>OK pause · ← → 10 s · Back close</span><span data-dur>0:00</span></div>
        </div>`;
      tvx.overlays.appendChild(player);
      const video = player.querySelector('video');
      const bar = player.querySelector('.player-bar');
      const fillEl = player.querySelector('.player-track i');
      const osd = player.querySelector('.player-osd');
      const $cur = player.querySelector('[data-cur]');
      const $dur = player.querySelector('[data-dur]');
      let index = -1;
      let barTimer = 0;
      let osdTimer = 0;
      let saveTimer = 0;
      let closeTimer = 0;
      const isOpen = () => player.classList.contains('is-open');

      function flash(text, ms = 1100) {
        osd.textContent = text;
        osd.classList.add('is-on');
        clearTimeout(osdTimer);
        osdTimer = setTimeout(() => osd.classList.remove('is-on'), ms);
      }

      function showBar() {
        player.classList.add('show-bar');
        clearTimeout(barTimer);
        if (!video.paused) barTimer = setTimeout(() => player.classList.remove('show-bar'), BAR_MS);
      }

      function paintTime() {
        const d = video.duration;
        $cur.textContent = clock(video.currentTime);
        $dur.textContent = Number.isFinite(d) ? clock(d) : '';
        fillEl.style.scale = `${Number.isFinite(d) && d > 0 ? Math.min(1, video.currentTime / d) : 0} 1`;
      }

      function savePosition() {
        const f = files[index];
        if (!f || f.kind !== 'video' || !Number.isFinite(video.duration)) return;
        const all = readPositions();
        const t = video.currentTime, d = video.duration;
        if (t < 30 || d - t < 30) delete all[f.id]; else all[f.id] = { t: Math.floor(t), d: Math.floor(d) };
        try { localStorage.setItem(POS_KEY, JSON.stringify(all)); } catch {}
      }

      function start(i) {
        const f = files[i];
        if (!f) return;
        index = i;
        player.dataset.kind = f.kind;
        player.querySelector('.player-title').textContent = f.name;
        player.querySelector('.player-audio b').textContent = f.name;
        player.querySelector('.player-audio span').textContent = f.folder;
        video.src = '/media/f/' + encodeURIComponent(f.id);
        const pos = f.kind === 'video' ? readPositions()[f.id] : null;
        video.addEventListener('loadedmetadata', () => {
          if (pos && pos.t > 0 && pos.t < video.duration - 30) {
            video.currentTime = pos.t;
            flash(`Continuing from ${clock(pos.t)}`, 1800);
          }
          paintTime();
        }, { once: true });
        video.play().catch(() => {});
        showBar();
      }

      function open(i) {
        clearTimeout(closeTimer);
        tvx.nowPlaying?.pause();                       // music left playing in another tab stops
        player.hidden = false;
        void player.offsetWidth;
        player.classList.add('is-open');
        document.body.classList.add('is-playing');
        start(i);
      }

      function close() {
        if (!isOpen()) return false;
        savePosition();
        video.pause();
        player.classList.remove('is-open', 'show-bar');
        document.body.classList.remove('is-playing');
        tvx.playing = false;
        clearInterval(saveTimer);
        setTimeout(() => publish(), 50);             // the phone's panel: nothing playing here any more
        closeTimer = setTimeout(() => {
          player.hidden = true;
          video.removeAttribute('src');
          video.load();                                // let go of the file
          load();                                      // progress bars on the row
        }, 300);
        return true;
      }

      function toggle() {
        if (video.paused) { video.play().catch(() => {}); flash('▶  Play', 700); }
        else { video.pause(); flash('❚❚  Paused', 700); }
        showBar();
      }

      function seek(s) {
        if (!Number.isFinite(video.duration)) return;
        video.currentTime = Math.min(Math.max(0, video.currentTime + s), video.duration - 0.5);
        flash(s < 0 ? `«  ${-s}s` : `${s}s  »`, 700);
        paintTime();
        showBar();
      }

      function volume(delta) {
        if (delta === 0) video.muted = !video.muted;
        else { video.muted = false; video.volume = Math.min(1, Math.max(0, Math.round((video.volume + delta) * 10) / 10)); }
        flash(video.muted ? '🔇  Muted' : `🔊  ${Math.round(video.volume * 100)}%`, 900);
      }

      video.addEventListener('timeupdate', paintTime);
      video.addEventListener('durationchange', paintTime);
      video.addEventListener('play', () => {
        tvx.playing = true;
        clearInterval(saveTimer);
        saveTimer = setInterval(savePosition, 10000);
        showBar();
      });
      video.addEventListener('pause', () => { tvx.playing = false; clearInterval(saveTimer); savePosition(); showBar(); });
      video.addEventListener('ended', () => {
        const f = files[index];
        if (f && f.kind === 'audio') {
          // An album keeps playing: the next song in the same folder, in name order.
          const album = files.filter((x) => x.kind === 'audio' && x.folder === f.folder)
            .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
          const next = album[album.indexOf(f) + 1];
          if (next) { start(files.indexOf(next)); return; }
        }
        const all = readPositions();
        if (f) { delete all[f.id]; try { localStorage.setItem(POS_KEY, JSON.stringify(all)); } catch {} }
        flash('Finished', 1200);
        setTimeout(close, 1200);
      });
      video.addEventListener('error', () => {
        if (!isOpen() || !video.getAttribute('src')) return;
        flash('Chrome can’t play this file. MP4, WebM, MP3 and M4A files work best.', 4000);
        setTimeout(close, 4000);
      });

      /* ---- Now playing on the phone remote ----
         The phone's Now playing panel shows the file and can seek, pause and
         skip, just like for apps (see extension/background.js, NOW PLAYING
         ON THE PHONE): {"t":"np","src":"tvx",…} out, {"t":"media","src":"tvx",…} in. */
      function neighbour(dir) {
        const f = files[index];
        if (!f) return -1;
        const same = files.filter((x) => x.kind === f.kind && x.folder === f.folder)
          .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
        const n = same[same.indexOf(f) + dir];
        return n ? files.indexOf(n) : -1;
      }
      let sentState = '';
      let sentAt = 0;
      function publish(force = false) {
        const f = files[index];
        const d = video.duration;
        const st = isOpen() && f
          ? { t: 'np', src: 'tvx', media: true, title: f.name, sub: f.folder, site: 'On this device', art: '',
              pos: Math.round(video.currentTime * 10) / 10, dur: Number.isFinite(d) ? Math.round(d) : 0,
              paused: video.paused, rate: video.playbackRate, canSeek: Number.isFinite(d) && d > 0,
              canNext: neighbour(1) >= 0, canPrev: true, cc: null, canSpeed: true }
          : { t: 'np', src: 'tvx', none: true };
        const s = JSON.stringify({ ...st, pos: Math.round(st.pos || 0) });
        if (!force && s === sentState && !(st.media && !st.paused && Date.now() - sentAt > 3500)) return;
        sentState = s;
        sentAt = Date.now();
        tvx.sendToRemotes?.(st);
      }
      const publishSoon = () => setTimeout(() => publish(), 120);
      for (const type of ['play', 'pause', 'seeked', 'ratechange', 'loadedmetadata', 'ended']) video.addEventListener(type, publishSoon);
      setInterval(() => { if (isOpen()) publish(); }, 4000);
      tvx.on('remote', (m) => {
        if (m.t === 'np?') publish(true);
        if (m.t !== 'media' || m.src !== 'tvx' || !isOpen()) return;
        if (m.a === 'toggle') toggle();
        else if (m.a === 'seekTo' && Number.isFinite(video.duration)) { video.currentTime = Math.min(Math.max(0, Number(m.v) || 0), video.duration - 0.5); showBar(); }
        else if (m.a === 'Rewind') seek(-SEEK_S);
        else if (m.a === 'Forward') seek(SEEK_S);
        else if (m.a === 'next' && neighbour(1) >= 0) start(neighbour(1));
        else if (m.a === 'prev') { if (video.currentTime > 5 || neighbour(-1) < 0) video.currentTime = 0; else start(neighbour(-1)); }
        else if (m.a === 'speed') {
          const steps = [1, 1.25, 1.5, 2, 0.75];
          video.playbackRate = steps[(steps.indexOf(video.playbackRate) + 1) % steps.length] || 1;
          flash(`Speed ${video.playbackRate}×`, 900);
        }
        publishSoon();
      });

      // While the player is open, every remote and keyboard key is for it.
      tvx.interceptKey((key) => {
        if (!isOpen()) return false;
        switch (key) {
          case 'Enter': case ' ': case 'PlayPause': toggle(); break;
          case 'ArrowLeft': case 'Rewind': seek(-SEEK_S); break;
          case 'ArrowRight': case 'Forward': seek(SEEK_S); break;
          case 'ArrowUp': case 'ArrowDown': showBar(); break;
          case 'VolumeUp': volume(0.1); break;
          case 'VolumeDown': volume(-0.1); break;
          case 'Mute': case 'm': volume(0); break;
          case 'Back': case 'Escape': case 'Backspace': close(); break;
          case 'Home': close(); return false;          // then TVX goes home as usual
        }
        return true;
      });
      tvx.onBack(() => close());                       // the Chromebook's own Back key
      addEventListener('pagehide', savePosition);

      load();
      document.addEventListener('visibilitychange', () => { if (!document.hidden && !isOpen()) load(); });
      tvx.on('settings-changed', ({ key }) => { if (key === 'mediaRow') load(); });
    },
  });
})();
