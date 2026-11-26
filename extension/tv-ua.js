/* TVX Companion: YouTube's TV app (youtube.com/tv)
   Runs in the page itself, before YouTube's own scripts. YouTube only serves
   its TV app to TVs, so on youtube.com/tv Chrome introduces itself as a smart
   TV. rules.json does the same for the page request, and background.js for
   the rest of that tab's requests. Keep the three UA strings identical. */
(() => {
  const UA = 'Mozilla/5.0 (SMART-TV; LINUX; Tizen 6.5) AppleWebKit/537.36 (KHTML, like Gecko) 85.0.4183.93/6.5 TV Safari/537.36';
  const set = (name, value) => {
    try { Object.defineProperty(Navigator.prototype, name, { get: () => value, configurable: true }); } catch {}
  };
  set('userAgent', UA);
  set('appVersion', UA.slice('Mozilla/'.length));
  set('userAgentData', undefined);
})();
