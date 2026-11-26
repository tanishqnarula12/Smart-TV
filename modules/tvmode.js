/* =========================================================================
   TVX module: TV mode
   -------------------------------------------------------------------------
   Makes the Chromebook look like a TV, not a computer:
     - Full screen: with the TVX Companion extension, the whole Chrome window
       goes full screen (no tabs, address bar or shelf) and stays that way in
       apps. Without it, TVX itself goes full screen on the first button press.
     - No mouse cursor while you use the remote or keyboard; moving the
       mouse shows it again for a few seconds.
   Settings → "TV mode (full screen)" turns this off (TVX.prefs.tvMode).
   The extension reads <html data-tv-mode="on|off"> to know the setting.
   ========================================================================= */
(() => {
  'use strict';

  TVX.registerModule({
    id: 'tv-mode',
    init(tvx) {
      const root = document.documentElement;
      const enabled = () => tvx.prefs.tvMode !== false;
      const hasCompanion = () => root.dataset.tvxCompanion === '1';
      const publish = () => { root.dataset.tvMode = enabled() ? 'on' : 'off'; };
      publish();

      /* ---- Cursor ---- */
      let cursorTimer = 0;
      const hideCursor = () => root.classList.add('no-cursor');
      const showCursor = (e) => {
        if (e && e.movementX === 0 && e.movementY === 0) return;   // ignore synthetic moves
        root.classList.remove('no-cursor');
        clearTimeout(cursorTimer);
        cursorTimer = setTimeout(hideCursor, 3000);
      };
      hideCursor();
      addEventListener('mousemove', showCursor, { passive: true });
      addEventListener('keydown', hideCursor, true);
      tvx.on('remote', (m) => { if (m.t === 'key') hideCursor(); });

      /* ---- Full screen without the extension ----
         Browsers only allow this from a real key press or click, so it
         happens on the first one. (It ends when an app opens; the extension's
         window-level full screen doesn't have that limit.) */
      function fullscreenFromGesture() {
        if (!enabled() || hasCompanion() || document.fullscreenElement) return;
        root.requestFullscreen?.({ navigationUI: 'hide' }).catch(() => {});
      }
      addEventListener('keydown', fullscreenFromGesture, true);
      addEventListener('pointerdown', fullscreenFromGesture, true);

      tvx.on('settings-changed', ({ key, value }) => {
        if (key !== 'tvMode') return;
        publish();
        if (!value && document.fullscreenElement) document.exitFullscreen().catch(() => {});
      });
    },
  });
})();
