/* =========================================================================
   TVX module: Now playing
   -------------------------------------------------------------------------
   Music keeps playing when you go Home, like on a TV: press Home in Spotify
   or YouTube Music while a song plays and TVX opens next to it instead of
   replacing it (the TVX Companion extension decides; see background.js).
   This card at the top right shows the song, artist and artwork:
     OK on the card     back to the music app
     ⏯ on the phone     pause / play it from the home screen
     ⏪ ⏩ 🔉 🔊 🔇      seek and volume, when the player allows it
   A video you start pauses it. The card goes away when that tab closes.
   ========================================================================= */
(() => {
  'use strict';
  const NOTE = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 18V5l11-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="17" cy="16" r="3"/></svg>';
  const KEYS = new Set(['PlayPause', 'Rewind', 'Forward', 'VolumeUp', 'VolumeDown', 'Mute']);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  TVX.registerModule({
    id: 'now-playing',
    init(tvx) {
      const card = document.createElement('button');
      card.type = 'button';
      card.className = 'np-card';
      card.dataset.nav = '';
      card.hidden = true;
      document.querySelector('.spotlight')?.appendChild(card);
      let np = null;

      function paint() {
        const on = !!np;
        card.hidden = !on;
        document.body.classList.toggle('has-now-playing', on);
        if (!on) { if (document.activeElement === card) tvx.goHome(); return; }
        const app = tvx.apps.find((a) => { try { return np.host && new URL(a.url).hostname.replace(/^www\./, '').endsWith(np.host.replace(/^(open|music)\./, '')); } catch { return false; } });
        card.style.setProperty('--c', app ? app.color : '#4f7cff');
        card.dataset.playing = np.playing ? '1' : '0';
        card.setAttribute('aria-label', `Now playing: ${np.title}`);
        card.innerHTML = `
          <span class="np-art">${NOTE}${np.artwork ? `<img src="${esc(np.artwork)}" alt="" decoding="async" referrerpolicy="no-referrer">` : ''}</span>
          <span class="np-text">
            <small><i class="np-eq" aria-hidden="true"><b></b><b></b><b></b></i>${np.playing ? 'Now playing' : 'Paused'}${app ? ` · ${esc(app.name)}` : ''}</small>
            <b>${esc(np.title || 'Music')}</b>
            ${np.artist ? `<span>${esc(np.artist)}</span>` : ''}
          </span>`;
        const img = card.querySelector('img');
        if (img) img.addEventListener('error', () => img.remove(), { once: true });
      }

      tvx.on('companion', (data) => {
        if (!('nowPlaying' in data)) return;
        np = data.nowPlaying && data.nowPlaying.tabId ? data.nowPlaying : null;
        paint();
      });
      card.addEventListener('click', () => tvx.companion.send({ np: 'open' }));

      // ⏯ and friends control the music while you're on the home screen
      // (unless TVX's own player is open: then they're for that).
      tvx.interceptKey((key) => {
        if (!np || tvx.playing || !KEYS.has(key)) return false;
        if (key === 'PlayPause') {
          tvx.companion.send({ np: 'toggle' });
          // Chrome notices the sound stopping a couple of seconds later; show it now.
          np = { ...np, playing: !np.playing };
          paint();
        } else {
          tvx.companion.send({ np: 'key', k: key });
        }
        return true;
      });
      tvx.nowPlaying = { pause: () => { if (np && np.playing) tvx.companion.send({ np: 'pause' }); } };
    },
  });
})();
