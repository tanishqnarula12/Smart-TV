/* TVX Companion: bridge to the TVX home screen
   -------------------------------------------------------------------------
   Runs only on TVX itself (any page on port 8000):
     - marks <html data-tvx-companion="1"> so TVX knows the extension is here;
     - remembers this TVX address for Home and passes on TV mode / ad skipping;
     - hands TVX what the extension keeps (Continue watching, the music left
       playing, the sleep timer, the Chromebook's Wi-Fi address) as {tvxData: {...}} window messages, now and
       whenever it changes;
     - passes TVX's requests ({tvxCmd: {...}}, e.g. {sleep: 30}) to
       background.js.
   ========================================================================= */
(() => {
  'use strict';
  if (window.top !== window || location.port !== '8000') return;
  const root = document.documentElement;
  root.dataset.tvxCompanion = '1';
  try { root.dataset.tvxCompanionVersion = chrome.runtime.getManifest().version; } catch {}

  // After the extension is reloaded, this page's old copy can't reach it: ignore that quietly.
  const toExtension = (msg) => { try { chrome.runtime.sendMessage(msg).catch(() => {}); } catch {} };

  const report = () => toExtension({
    tvxOrigin: location.origin,
    tvMode: root.dataset.tvMode || 'on',
    autoSkip: root.dataset.autoSkip || 'on',
    keepAwake: root.dataset.keepAwake || 'on',
  });
  report();
  new MutationObserver(report).observe(root, { attributes: true, attributeFilter: ['data-tv-mode', 'data-auto-skip', 'data-keep-awake'] });

  /* ---- Extension -> TVX ---- */
  const KEYS = ['continue', 'nowPlaying', 'sleepAt', 'lanIp'];
  const post = (data) => postMessage({ tvxData: data }, location.origin);
  try {
    chrome.storage.local.get(KEYS).then((v) => {
      post({ continue: v.continue || [], nowPlaying: v.nowPlaying || null, sleepAt: v.sleepAt || null, lanIp: v.lanIp || null });
    }, () => {});
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== 'local') return;
      const data = {};
      for (const k of KEYS) if (k in changes) data[k] = changes[k].newValue ?? null;
      if (Object.keys(data).length) post(data);
    });
  } catch {}

  /* ---- TVX -> extension ---- */
  addEventListener('message', (e) => {
    if (e.source !== window || e.origin !== location.origin || !e.data || typeof e.data.tvxCmd !== 'object') return;
    toExtension({ cmd: e.data.tvxCmd });
  });
})();
