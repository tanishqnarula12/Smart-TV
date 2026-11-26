/* =========================================================================
   TVX module: Continue watching
   -------------------------------------------------------------------------
   A row under your apps with what you were watching, newest first: the
   video's picture, its title, the app it's in and a bar showing how far you
   got, like Android TV. OK picks it up where you stopped (YouTube jumps to
   the exact second; Netflix, Prime and others remember it themselves) and
   the video fills the screen.
   The TVX Companion extension does the remembering (extension/watch.js);
   this module only shows it. The last list is kept in this browser too, so
   the row is there the instant TVX opens.
   Settings → "Clear Continue watching" empties it.
   ========================================================================= */
(() => {
  'use strict';
  const CACHE_KEY = 'tvx:continue';
  const MAX_CARDS = 10;
  const PLAY_GLYPH = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.5v13l10.5-6.5z"/></svg>';

  const hostOf = (url) => { try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return ''; } };

  function timeLeft(seconds) {
    const m = Math.max(1, Math.round(seconds / 60));
    if (m < 60) return `${m} min left`;
    const h = Math.floor(m / 60);
    return `${h} h ${m % 60 ? `${m % 60} min ` : ''}left`;
  }

  TVX.registerModule({
    id: 'continue',
    init(tvx) {
      const row = tvx.makeShelf({ id: 'continue', title: 'Continue watching', order: 10 });

      // The app tile that owns a site gives the card its name and colour.
      function appFor(host) {
        const h = String(host || '').replace(/^www\./, '');
        return tvx.apps.find((a) => { const ah = hostOf(a.url); return ah && (h === ah || h.endsWith('.' + ah)); }) || null;
      }

      function toItem(e) {
        const app = appFor(e.host);
        const site = app ? app.name : String(e.host || '').replace(/^www\./, '');
        const left = e.dur > 0 ? timeLeft(e.dur - e.pos) : '';
        // YouTube: start 3 seconds early so you catch the last words again.
        const url = e.yt ? `https://www.youtube.com/watch?v=${e.yt}&t=${Math.max(0, Math.floor(e.pos) - 3)}s` : e.url;
        return {
          id: 'cw-' + e.key,
          name: e.title || site,
          url,
          media: true,
          fill: true,
          image: e.image || '',
          glyph: PLAY_GLYPH,
          color: app ? app.color : '#2b3550',
          meta: [site, left].filter(Boolean).join(' · '),
          desc: `${[site, left].filter(Boolean).join(' · ')} · Press OK to continue`,
          progress: e.dur > 0 ? e.pos / e.dur : 0,
        };
      }

      let shown = '';
      function show(list) {
        const clean = (Array.isArray(list) ? list : []).filter((e) => e && e.key && /^https?:\/\//.test(e.url || ''));
        const key = JSON.stringify(clean);
        if (key === shown) return;
        shown = key;
        row.setItems(clean.slice(0, MAX_CARDS).map(toItem));
        try { localStorage.setItem(CACHE_KEY, key); } catch {}
      }

      try { show(JSON.parse(localStorage.getItem(CACHE_KEY)) || []); } catch {}
      tvx.on('companion', (data) => { if ('continue' in data) show(data.continue); });
      tvx.on('continue:clear', () => {
        tvx.companion.send({ clearContinue: true });
        show([]);
        tvx.toast('Continue watching cleared');
      });
    },
  });
})();
