/* =========================================================================
   TVX module: Connect a phone (QR code)
   -------------------------------------------------------------------------
   No typing addresses: the TV shows a QR code for the phone remote.
     - A small "Use your phone as the remote" card on the home screen while
       no phone is connected (it disappears once one connects).
     - A large QR panel: Settings → "Connect a phone", or say "connect phone".
   The QR library (vendor/qrcode.js, MIT) is only loaded when a code is shown.
   The address is worked out by app.js every time TVX loads (TVX.remoteInfo,
   see "The phone's address" there): it's never fixed, so the code always
   matches the network the Chromebook is on now.
   ========================================================================= */
(() => {
  'use strict';

  let libPromise = null;
  function loadQrLib() {
    libPromise ||= new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = 'vendor/qrcode.js';
      s.onload = () => resolve(window.qrcode);
      s.onerror = reject;
      document.head.appendChild(s);
    });
    return libPromise;
  }

  // QR code as a crisp SVG (dark modules on white, with the standard quiet zone).
  async function qrSvg(text) {
    const qrcode = await loadQrLib();
    const qr = qrcode(0, 'M');
    qr.addData(text);
    qr.make();
    const n = qr.getModuleCount();
    const q = 4;
    let d = '';
    for (let y = 0; y < n; y++) {
      for (let x = 0; x < n; x++) if (qr.isDark(y, x)) d += `M${x + q} ${y + q}h1v1h-1z`;
    }
    const size = n + q * 2;
    return `<svg viewBox="0 0 ${size} ${size}" shape-rendering="crispEdges" role="img" aria-label="QR code for ${text}">` +
      `<rect width="${size}" height="${size}" fill="#fff"/><path d="${d}" fill="#0a0c11"/></svg>`;
  }

  const prettyUrl = (u) => u.replace(/^https?:\/\//, '').replace(/\/$/, '');

  TVX.registerModule({
    id: 'connect',
    init(tvx) {
      /* ---- Home-screen card (next to the spotlight) ---- */
      const spotlight = document.querySelector('.spotlight');
      const card = document.createElement('aside');
      card.className = 'connect-card';
      card.hidden = true;
      card.innerHTML = `
        <div class="connect-qr"></div>
        <div class="connect-text">
          <b>Use your phone as the remote</b>
          <span>Point your phone’s camera at the code</span>
          <small></small>
        </div>`;
      spotlight?.appendChild(card);

      /* ---- Large QR panel ---- */
      const sheet = document.createElement('div');
      sheet.className = 'sheet sheet--center';
      sheet.hidden = true;
      sheet.setAttribute('role', 'dialog');
      sheet.setAttribute('aria-label', 'Connect a phone');
      sheet.innerHTML = `
        <div class="sheet-panel connect-panel">
          <h2 class="sheet-title">Connect a phone</h2>
          <div class="connect-qr connect-qr--big"></div>
          <ol class="connect-steps">
            <li>Open your phone’s camera and point it at the code</li>
            <li>Tap the link that appears: the remote opens</li>
            <li>Keep it: Chrome menu <b>⋮</b> → <b>Add to Home screen</b></li>
          </ol>
          <p class="connect-url"></p>
          <button type="button" class="btn btn--ghost" data-nav data-close>Done</button>
        </div>`;
      tvx.overlays.appendChild(sheet);
      let closeTimer = 0;

      let shownUrl = '';
      async function paint(url) {
        if (!url || url === shownUrl) return;
        shownUrl = url;
        try {
          const svg = await qrSvg(url);
          for (const box of document.querySelectorAll('.connect-qr')) box.innerHTML = svg;
          card.querySelector('small').textContent = prettyUrl(url);
          sheet.querySelector('.connect-url').textContent = prettyUrl(url);
        } catch (err) {
          console.warn('[TVX] QR code unavailable', err);
        }
      }

      function update() {
        const info = tvx.remoteInfo || {};
        if (info.url) paint(info.url);
        const show = !!info.url && !(info.phones > 0);
        card.hidden = !show;
        document.body.classList.toggle('has-connect-card', show);
      }

      function open() {
        if (!(tvx.remoteInfo && tvx.remoteInfo.url)) { tvx.toast('Can’t find this TV’s Wi-Fi address yet. Install TVX Companion, or open TVX at its IP address', 4000); return; }
        while (document.querySelector('.sheet.is-open')) { if (!tvx.back.closeTop()) break; }
        clearTimeout(closeTimer);
        paint(tvx.remoteInfo.url);
        sheet.hidden = false;
        void sheet.offsetWidth;
        sheet.classList.add('is-open');
        tvx.focus(sheet.querySelector('[data-nav]'));
      }
      function close() {
        sheet.classList.remove('is-open');
        clearTimeout(closeTimer);
        closeTimer = setTimeout(() => { sheet.hidden = true; }, 280);
        tvx.goHome();
      }
      sheet.querySelector('[data-close]').addEventListener('click', close);
      tvx.onBack(() => { if (sheet.classList.contains('is-open')) { close(); return true; } return false; });

      tvx.on('connect:open', open);
      let phones = 0;
      tvx.on('remote', (m) => {
        if (m.t === 'hello' || m.t === 'remotes') update();
        if (m.t !== 'remotes') return;
        // A new phone just connected while the big code was up: close it.
        if (m.n > phones && sheet.classList.contains('is-open')) close();
        phones = m.n | 0;
      });
      update();
    },
  });
})();
