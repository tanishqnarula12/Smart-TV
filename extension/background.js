/* TVX Companion: background service worker
   -------------------------------------------------------------------------
   Keeps a WebSocket open to server.py and handles phone-remote commands
   while the TV is showing an app (any page that isn't the TVX dashboard):
     Home        -> TVX (music keeps playing in the background, see NOW PLAYING)
     Back        -> exit video fullscreen, else the app's previous page, else TVX
     Fullscreen  -> the video fills the screen, else the window toggles full screen
     voice       -> shown on the page; finished phrases go to TVX (#voice=...)
     open        -> a link sent from the phone opens here (SEND TO TV)
     ptr/click/scroll -> the phone's touchpad mouse (drawn by content.js)
     everything else -> passed to content.js in the page (move, OK, play...)
   Also: YouTube's TV app, Continue watching, Now playing and the sleep timer
   (sections below). It only connects after TVX has been opened in this
   browser session. On the TVX dashboard itself it only handles Fullscreen
   and sent links, because the dashboard handles the remote on its own.
   ========================================================================= */

const TVX_PORT = '8000';
const WS_URL = 'ws://localhost:8000/ws?role=tv';
const HEALTH_URL = 'http://localhost:8000/healthz';
// YouTube only serves its TV app to TVs. Keep in sync with rules.json and tv-ua.js.
const TV_UA = 'Mozilla/5.0 (SMART-TV; LINUX; Tizen 6.5) AppleWebKit/537.36 (KHTML, like Gecko) 85.0.4183.93/6.5 TV Safari/537.36';
// Chrome API calls can fail while the extension reloads; that's fine. The last
// few failures are kept for the diagnostic report (see DIAGNOSTICS).
const recent = { errors: [], homes: [], saves: 0 };
const quiet = (err) => {
  if (err) recent.errors.push(`${new Date().toISOString().slice(11, 19)} ${String(err.message || err).slice(0, 160)}`);
  if (recent.errors.length > 8) recent.errors.shift();
};
// The TVX address you actually use (localhost, penguin.linux.test, 127.0.0.1...).
// bridge.js reports it whenever TVX is open; Home goes back to the same one.
let tvxUrl = 'http://localhost:8000/';
chrome.storage.local.get('tvxUrl').then((v) => { if (v.tvxUrl) tvxUrl = v.tvxUrl; }, quiet);

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (!msg) return;
  const tab = sender.tab;
  // content.js: Back found nothing to go back to in this tab.
  if (msg.goHome && tab) { homeFrom(tab).catch(quiet); return; }
  if (msg.tvxOrigin) {
    tvxUrl = msg.tvxOrigin + '/';
    chrome.storage.local.set({ tvxUrl, autoSkip: msg.autoSkip !== 'off' }).catch(quiet);
    // TVX just loaded, so its server is up: start using the remote (and connect now).
    chrome.storage.session.set({ tvxInUse: true }).then(() => { retry = 0; connect(); }, quiet);
    if (tab) applyTvMode(tab, msg.tvMode).catch(quiet);
    refreshLanIp().catch(quiet);                   // TVX (re)loaded: the network may have changed
    chrome.storage.local.set({ keepAwake: msg.keepAwake !== 'off' }).then(syncKeepAwake, quiet);
    return;
  }
  if (msg.cw) { saveContinue(msg.cw).catch(quiet); return; }
  if (msg.npMeta && tab) { updateNowPlaying(tab.id, msg.npMeta).catch(quiet); return; }
  if (msg.npState && tab) { playing.set(tab.id, msg.npState); publishPlaying().catch(quiet); return; }
  if (msg.focusAudio && tab) { pauseMusicFor(tab.id).catch(quiet); return; }
  if (msg.askFill && tab) {
    takeFill(tab.id).then((fill) => {
      reply({ fill });
      if (fill) setWindowFullscreen(tab, true).catch(quiet);
    }, () => reply({ fill: false }));
    return true;                                     // answers asynchronously
  }
  if (msg.activate && tab) {
    activateTab(tab.id).then(() => reply({ ok: true }), (err) => { quiet(err); reply({ ok: false }); });
    return true;
  }
  if (msg.cmd) { runCommand(msg.cmd, tab).catch(quiet); return; }
});

/* ===========================================================================
   SOUND AND PLAY ON NEW SITES (Chrome's autoplay rule)
   Chrome only lets a page unmute a video or start it with sound after a real
   tap, click or key press on that page, unless it's a site you use a lot
   (YouTube). Presses from the phone remote don't count, so on a newer site
   (JioHotstar...) play was refused and unmuting paused the video. content.js
   asks once per page (only on a page with video or audio, on a press that
   needs sound); the extension then gives the page one real key press (F24)
   through Chrome's debugging interface, which unlocks it for good. Chrome
   shows "started debugging this browser" for a moment while it does.
   =========================================================================== */
const activating = new Map();   // tabId -> promise
function activateTab(tabId) {
  if (activating.has(tabId)) return activating.get(tabId);
  const target = { tabId };
  const job = (async () => {
    await chrome.debugger.attach(target, '1.3');
    try {
      for (const type of ['rawKeyDown', 'keyUp']) {
        // F24: a real key press (Chrome ignores Shift and other modifiers for this) that
        // no keyboard has and no site listens to.
        await chrome.debugger.sendCommand(target, 'Input.dispatchKeyEvent',
          { type, key: 'F24', code: 'F24', windowsVirtualKeyCode: 135, nativeVirtualKeyCode: 135 });
      }
    } finally {
      await chrome.debugger.detach(target).catch(() => {});
    }
  })().finally(() => activating.delete(tabId));
  activating.set(tabId, job);
  return job;
}

/* Requests from the TVX home screen (bridge.js). */
async function runCommand(cmd, tab) {
  if (cmd.fillNext && tab) return markFill(tab.id);
  if ('sleep' in cmd) return setSleep(Number(cmd.sleep) || 0);
  if (cmd.np) return nowPlayingCommand(cmd);
  if (cmd.clearContinue) return chrome.storage.local.set({ continue: [] });
  if (cmd.refreshIp) return refreshLanIp();
  if (cmd.awake) { await chrome.storage.session.set({ asleep: false }); return syncKeepAwake(); }   // woken from sleep
}

/* TV mode: whenever TVX opens, make its window full screen (no tabs, address
   bar or ChromeOS shelf). Window-level full screen stays on inside apps.
   If you turn full screen off with the remote's button, that's respected
   until Chrome restarts. */
async function applyTvMode(tab, mode) {
  const win = await chrome.windows.get(tab.windowId);
  const { userLeftFullscreen } = await chrome.storage.session.get('userLeftFullscreen');
  if (mode === 'off') {
    if (win.state === 'fullscreen') await leaveFullscreen(win.id);
  } else if (!userLeftFullscreen && win.state !== 'fullscreen') {
    await chrome.windows.update(win.id, { state: 'fullscreen' });
  }
}

/* ---- Connection to server.py ----------------------------------------------
   Quiet by design. Chrome logs every failed WebSocket attempt as an error on
   chrome://extensions, but a failed fetch() is silent. So the extension:
     - only connects once TVX has been opened in this browser session;
     - first asks the server "are you there?" (/healthz) and opens the
       WebSocket only when it answers;
     - after a "server restarting" goodbye, waits a few seconds (ChromeOS's
       port forwarding needs a moment to see the restarted server);
     - backs off while the server is unreachable (1.5s, 3s, 6s ... up to 1
       minute), but reconnects at once whenever TVX loads again. */
const RETRY_MS = [1500, 3000, 6000, 15000, 30000, 60000];
const AFTER_RESTART_MS = 4000;
let ws = null;
let retry = 0;
let retryTimer = 0;
let connecting = false;

async function serverUp() {
  try {
    const res = await fetch(HEALTH_URL, { cache: 'no-store', signal: AbortSignal.timeout(3000) });
    return res.ok;
  } catch {
    return false;
  }
}

async function connect() {
  if (connecting || (ws && ws.readyState <= WebSocket.OPEN)) return;   // already connecting or open
  connecting = true;
  try {
    const { tvxInUse } = await chrome.storage.session.get('tvxInUse');
    if (!tvxInUse) return;
    clearTimeout(retryTimer);
    retryTimer = 0;
    if (!(await serverUp())) { scheduleRetry(); return; }
    ws = new WebSocket(WS_URL);
    ws.onopen = () => { retry = 0; };
    ws.onmessage = (e) => { handle(e.data).catch(quiet); };
    ws.onclose = (e) => {
      ws = null;
      scheduleRetry(e.code === 1001 ? AFTER_RESTART_MS : undefined);
    };
  } catch {
    scheduleRetry();
  } finally {
    connecting = false;
  }
}

function scheduleRetry(delay) {
  clearTimeout(retryTimer);
  const ms = delay ?? RETRY_MS[Math.min(retry++, RETRY_MS.length - 1)];
  retryTimer = setTimeout(() => { retryTimer = 0; connect(); }, ms);
}

// Chrome stops idle service workers after 30s. A message every 20s keeps the
// socket (and this worker) alive. If Chrome stopped the worker anyway, the
// alarm wakes it and reconnects, unless a retry is already waiting.
setInterval(() => { if (ws && ws.readyState === WebSocket.OPEN) ws.send('{"t":"hb"}'); }, 20000);
try { Promise.resolve(chrome.alarms.create('tvx-keepalive', { periodInMinutes: 1 })).catch(quiet); } catch {}
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === 'tvx-sleep') goToSleep().catch(quiet);
  else if (alarm.name === 'tvx-sleep-warn') warnSleep().catch(quiet);
  else {
    if (!retryTimer) connect();
    refreshLanIp(false).catch(quiet);              // every 5 minutes: Wi-Fi may have changed
    syncKeepAwake().catch(quiet);
  }
});
connect();

// Any page served on TVX's port counts as TVX, whatever host name was used to open it.
const isTVX = (url) => {
  try { const u = new URL(url); return u.port === TVX_PORT && /^https?:$/.test(u.protocol); } catch { return false; }
};

async function activeTab() {
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  return tab;
}

function goHome(tab) {
  if (tab) return chrome.tabs.update(tab.id, { url: tvxUrl });
  return chrome.tabs.create({ url: tvxUrl });
}

// Chrome doesn't always go straight from full screen to maximised (it can stay
// full screen), so leave full screen via "normal" first.
async function leaveFullscreen(winId) {
  await chrome.windows.update(winId, { state: 'normal' });
  await chrome.windows.update(winId, { state: 'maximized' });
}

async function setWindowFullscreen(tab, on) {
  const win = await chrome.windows.get(tab.windowId);
  if (on && win.state !== 'fullscreen') {
    await chrome.storage.session.set({ userLeftFullscreen: false });
    await chrome.windows.update(win.id, { state: 'fullscreen' });
  }
}

async function toggleFullscreen(tab) {
  const win = tab ? await chrome.windows.get(tab.windowId) : await chrome.windows.getLastFocused();
  const leaving = win.state === 'fullscreen';
  await chrome.storage.session.set({ userLeftFullscreen: leaving });
  if (leaving) await leaveFullscreen(win.id);
  else await chrome.windows.update(win.id, { state: 'fullscreen' });
}

// Ask the page's content script; resolves to its reply, or null if there is no
// content script (chrome:// pages, the new-tab page, a page still loading).
function toPage(tab, msg) {
  return chrome.tabs.sendMessage(tab.id, msg).catch(() => null);
}

const REMOTE_TYPES = ['key', 'text', 'submit', 'voice', 'open', 'ptr', 'click', 'scroll', 'diag', 'media', 'np?'];

async function handle(raw) {
  let msg;
  try { msg = JSON.parse(raw); } catch { return; }
  if (!REMOTE_TYPES.includes(msg.t)) return;

  if (msg.t === 'diag') return sendDiagnostics();
  if (msg.t === 'np?') return publishPlaying(true);
  if (msg.t === 'media') return phoneMediaCommand(msg);
  const tab = await activeTab();
  if (msg.t === 'open') return openLink(tab, msg.url);   // wherever you are, TVX included
  if (msg.t === 'key' && msg.k === 'Fullscreen') {
    // In an app with a video, the video fills the screen (and the window goes
    // full screen). Elsewhere (TVX, pages without video) the window toggles.
    if (tab && !isTVX(tab.url)) {
      const reply = await toPage(tab, msg);
      if (reply && reply.handled) {
        if (reply.filled) await setWindowFullscreen(tab, true);
        return;
      }
    }
    return toggleFullscreen(tab);
  }
  if (tab && isTVX(tab.url)) return;                 // the dashboard handles it

  if (msg.t === 'key' && msg.k === 'Home') return homeFrom(tab);

  // Voice inside an app: show it on the page; a finished phrase the page can't
  // handle itself ("pause", "mute"...) is run by TVX, e.g. "open Netflix".
  if (msg.t === 'voice') {
    const reply = tab ? await toPage(tab, msg) : null;
    if (msg.s === 'final' && msg.v && !(reply && reply.handled)) {
      const url = tvxUrl + '#voice=' + encodeURIComponent(msg.v);
      if (tab) await chrome.tabs.update(tab.id, { url }); else await chrome.tabs.create({ url });
    }
    return;
  }

  if (msg.t === 'key' && msg.k === 'Back') {
    // The page goes back itself (see content.js goBackInPage). Only when there's
    // no content script (new-tab page, chrome:// pages) or nothing earlier in
    // this tab do we fall back to Chrome's Back, then TVX.
    const reply = tab ? await toPage(tab, msg) : null;
    if (reply && reply.handled) { if (tab) backedAt.set(tab.id, Date.now()); return; }
    if (reply) return homeFrom(tab);                 // the page had nothing to go back to
    try { await chrome.tabs.goBack(tab.id); }
    catch { await goHome(tab); }
    return;
  }

  if (!tab) return goHome(null);
  const reply = await toPage(tab, msg);
  if (reply && reply.filled) await setWindowFullscreen(tab, true).catch(quiet);
  // No content script here (new-tab page, chrome:// pages): OK or Search brings you home.
  if (!reply && msg.t === 'key' && (msg.k === 'Enter' || msg.k === 'Search')) goHome(tab);
}

// If Back lands on a blank or New Tab page (the tab's first entry), a TV would
// be showing nothing: go to TVX instead.
const backedAt = new Map();   // tabId -> time of the last remote Back
const EMPTY_PAGE = /^(about:blank|chrome:\/\/newtab|chrome:\/\/new-tab-page|chrome-search:)/;
chrome.tabs.onUpdated.addListener((tabId, change, tab) => {
  const url = change.url || (change.status === 'complete' ? tab.url : '');
  if (!url || !backedAt.has(tabId)) return;
  if (Date.now() - backedAt.get(tabId) > 3000) { backedAt.delete(tabId); return; }
  if (EMPTY_PAGE.test(url)) { backedAt.delete(tabId); Promise.resolve(goHome(tab)).catch(quiet); }
});
chrome.tabs.onRemoved.addListener((tabId) => backedAt.delete(tabId));

// Toolbar button and Alt+Shift+H: back to TVX.
chrome.action.onClicked.addListener((tab) => { homeFrom(tab).catch(quiet); });
chrome.commands.onCommand.addListener((cmd) => {
  if (cmd === 'tvx-home') activeTab().then(homeFrom).catch(quiet);
});

/* ===========================================================================
   SEND TO TV
   A link shared from the phone opens in the current tab. YouTube video links
   open on YouTube's watch page (YouTube's TV app ignores links to a video),
   and the video fills the screen as soon as it plays.
   =========================================================================== */
const YT_ID = /^[\w-]{11}$/;

function youtubeId(u) {
  const host = u.hostname.replace(/^(www|m|music)\./, '');
  if (host === 'youtu.be') { const id = u.pathname.slice(1).split('/')[0]; return YT_ID.test(id) ? id : null; }
  if (host !== 'youtube.com' && host !== 'youtube-nocookie.com') return null;
  if (u.pathname === '/watch') { const id = u.searchParams.get('v') || ''; return YT_ID.test(id) ? id : null; }
  const m = u.pathname.match(/^\/(?:live|embed|v)\/([\w-]{11})(?:[/?]|$)/);
  return m ? m[1] : null;
}

// "90", "90s", "1m30s", "1h2m3s" -> seconds
function startSeconds(u) {
  const t = u.searchParams.get('t') || u.searchParams.get('start') || '';
  if (/^\d+s?$/.test(t)) return parseInt(t, 10);
  const m = t.match(/^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/);
  return m ? (+m[1] || 0) * 3600 + (+m[2] || 0) * 60 + (+m[3] || 0) : 0;
}

function linkFor(raw) {
  let u;
  try { u = new URL(String(raw || '').trim()); } catch { return null; }
  if (!/^https?:$/.test(u.protocol) || u.href.length > 2000) return null;
  const id = youtubeId(u);
  if (id) {
    const t = startSeconds(u);
    return { url: `https://www.youtube.com/watch?v=${id}${t ? `&t=${t}s` : ''}`, fill: true };
  }
  return { url: u.href, fill: false };
}

async function openLink(tab, raw) {
  const link = linkFor(raw);
  if (!link) return;
  if (!tab) tab = await chrome.tabs.create({ url: 'about:blank' });
  if (link.fill) await markFill(tab.id);
  await chrome.tabs.update(tab.id, { url: link.url, active: true });
}

/* "Fill the screen when the video starts": set for a tab just before TVX or
   a sent link opens a video in it; content.js asks once the video plays. */
async function markFill(tabId) {
  const { fill = {} } = await chrome.storage.session.get('fill');
  fill[tabId] = Date.now();
  await chrome.storage.session.set({ fill });
}
async function takeFill(tabId) {
  const { fill = {} } = await chrome.storage.session.get('fill');
  const at = fill[tabId];
  if (!at) return false;
  delete fill[tabId];
  await chrome.storage.session.set({ fill });
  return Date.now() - at < 60000;
}

/* ===========================================================================
   YOUTUBE'S TV APP (youtube.com/tv)
   rules.json changes the page request's User-Agent; this adds the same for
   every other request that tab makes while it's on /tv, and removes it when
   the tab leaves. tv-ua.js does the same inside the page.
   =========================================================================== */
const isYouTubeTV = (url) => /^https:\/\/www\.youtube\.com\/tv(?:[/?#]|$)/.test(url || '');

async function syncTvRule(tabId, url) {
  if (tabId < 0) return;
  const want = isYouTubeTV(url);
  const has = (await chrome.declarativeNetRequest.getSessionRules()).some((r) => r.id === tabId);
  if (want === has) return;
  if (!want) return chrome.declarativeNetRequest.updateSessionRules({ removeRuleIds: [tabId] });
  return chrome.declarativeNetRequest.updateSessionRules({
    addRules: [{
      id: tabId,
      priority: 1,
      action: {
        type: 'modifyHeaders',
        requestHeaders: [
          { header: 'user-agent', operation: 'set', value: TV_UA },
          { header: 'sec-ch-ua', operation: 'remove' },
          { header: 'sec-ch-ua-mobile', operation: 'remove' },
          { header: 'sec-ch-ua-platform', operation: 'remove' },
        ],
      },
      // Not page loads (rules.json covers /tv): a page just leaving /tv must look like Chrome again.
      condition: { tabIds: [tabId], requestDomains: ['youtube.com'], excludedResourceTypes: ['main_frame'] },
    }],
  });
}
chrome.webNavigation.onBeforeNavigate.addListener((d) => { if (d.frameId === 0) syncTvRule(d.tabId, d.url).catch(quiet); });
chrome.webNavigation.onCommitted.addListener((d) => { if (d.frameId === 0) syncTvRule(d.tabId, d.url).catch(quiet); });
chrome.tabs.onRemoved.addListener((tabId) => {
  chrome.declarativeNetRequest.updateSessionRules({ removeRuleIds: [tabId] }).catch(quiet);
});

/* ===========================================================================
   CONTINUE WATCHING
   watch.js reports what's playing (title, picture, position). The newest 12
   are kept; a video watched to the end drops off. TVX shows them as a row.
   =========================================================================== */
async function saveContinue(e) {
  if (!e || typeof e.key !== 'string') return;
  const { continue: list = [] } = await chrome.storage.local.get('continue');
  const rest = list.filter((x) => x.key !== e.key);
  recent.saves++;
  const finished = e.dur > 0 && (e.pos / e.dur > 0.95 || e.dur - e.pos < 30);
  await chrome.storage.local.set({ continue: finished ? rest : [e, ...rest].slice(0, 12) });
}

/* ===========================================================================
   NOW PLAYING
   Home from an app that's playing music (sound, but no video on screen)
   leaves it playing in its own tab, like a TV, and opens TVX next to it.
   TVX shows a "Now playing" card: OK goes back to it, ⏯ on the phone
   pauses/plays it. A video starting in front pauses it. At most one such
   tab is kept; Home from anything else replaces the app with TVX as before.
   =========================================================================== */
const getNowPlaying = async () => (await chrome.storage.local.get('nowPlaying')).nowPlaying || null;
const setNowPlaying = (np) => chrome.storage.local.set({ nowPlaying: np || null });
const hostOf = (url) => { try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return ''; } };

async function findTVXTab(windowId, exceptId) {
  const tabs = await chrome.tabs.query({ windowId });
  return tabs.find((t) => t.id !== exceptId && isTVX(t.url || t.pendingUrl || '')) || null;
}

async function homeFrom(tab) {
  if (!tab) return goHome(null);
  if (isTVX(tab.url)) return;
  const info = tab.audible ? await toPage(tab, { t: 'np-info' }) : null;
  recent.homes.push({ at: new Date().toISOString().slice(11, 19), host: hostOf(tab.url), audible: !!tab.audible, keep: info ? info.keep : null });
  if (recent.homes.length > 5) recent.homes.shift();
  if (info && info.keep) {
    const old = await getNowPlaying();
    if (old && old.tabId !== tab.id) chrome.tabs.remove(old.tabId).catch(quiet);
    await setNowPlaying({ tabId: tab.id, ...info.meta, host: hostOf(tab.url), playing: true });
    const tvx = await findTVXTab(tab.windowId, tab.id);
    if (tvx) await chrome.tabs.update(tvx.id, { active: true });
    else await chrome.tabs.create({ windowId: tab.windowId, url: tvxUrl, active: true });
    return;
  }
  // TVX is already open in another tab (next to the music): go there and close this app.
  const tvx = await findTVXTab(tab.windowId, tab.id);
  if (tvx) {
    await chrome.tabs.update(tvx.id, { active: true });
    await chrome.tabs.remove(tab.id).catch(quiet);
    return;
  }
  return goHome(tab);
}

async function nowPlayingTab() {
  const np = await getNowPlaying();
  if (!np) return null;
  const tab = await chrome.tabs.get(np.tabId).catch(() => null);
  if (!tab || isTVX(tab.url)) { await setNowPlaying(null); return null; }
  return tab;
}

async function nowPlayingCommand(cmd) {
  const tab = await nowPlayingTab();
  if (!tab) return;
  if (cmd.np === 'open') return chrome.tabs.update(tab.id, { active: true });
  if (cmd.np === 'toggle' || cmd.np === 'pause') return toPage(tab, { t: 'media', a: cmd.np });
  if (cmd.np === 'key' && typeof cmd.k === 'string') return toPage(tab, { t: 'media', a: cmd.k });
}

async function updateNowPlaying(tabId, meta) {
  const np = await getNowPlaying();
  if (!np || np.tabId !== tabId) return;
  const next = { ...np, title: String(meta.title || '').slice(0, 140), artist: String(meta.artist || '').slice(0, 140), artwork: String(meta.artwork || '') };
  if (JSON.stringify(next) !== JSON.stringify(np)) await setNowPlaying(next);
}

// A video started in front: pause the music left playing in the background.
async function pauseMusicFor(tabId) {
  const np = await getNowPlaying();
  if (!np || np.tabId === tabId || !np.playing) return;
  const tab = await nowPlayingTab();
  if (tab) await toPage(tab, { t: 'media', a: 'pause' });
}

chrome.tabs.onUpdated.addListener((tabId, change, tab) => {
  if (!('audible' in change) && !change.url) return;
  getNowPlaying().then((np) => {
    if (!np || np.tabId !== tabId) return;
    if (change.url && isTVX(change.url)) return setNowPlaying(null);
    if ('audible' in change && change.audible !== np.playing) return setNowPlaying({ ...np, playing: change.audible });
  }).catch(quiet);
});
chrome.tabs.onRemoved.addListener((tabId) => {
  getNowPlaying().then((np) => { if (np && np.tabId === tabId) return setNowPlaying(null); }).catch(quiet);
});

/* ===========================================================================
   SLEEP TIMER
   Set from TVX (Settings, or "sleep in 30 minutes"). A minute before, the
   TV shows a warning; then every video and song is paused and TVX shows a
   black screen, so ChromeOS can switch the display off.
   =========================================================================== */
async function setSleep(minutes) {
  await chrome.alarms.clear('tvx-sleep');
  await chrome.alarms.clear('tvx-sleep-warn');
  if (!(minutes > 0)) return chrome.storage.local.set({ sleepAt: null });
  const at = Date.now() + minutes * 60000;
  await chrome.alarms.create('tvx-sleep', { when: at });
  if (minutes > 1) await chrome.alarms.create('tvx-sleep-warn', { when: at - 60000 });
  await chrome.storage.local.set({ sleepAt: at });
}

async function warnSleep() {
  const tab = await activeTab();
  if (tab && !isTVX(tab.url)) await toPage(tab, { t: 'osd', v: '💤  Sleeping in 1 minute', ms: 6000 });
}

async function goToSleep() {
  await chrome.storage.local.set({ sleepAt: null });
  await chrome.storage.session.set({ asleep: true });   // let ChromeOS switch the display off (KEEP THE SCREEN ON)
  await syncKeepAwake();
  const tabs = await chrome.tabs.query({});
  await Promise.all(tabs.map((t) => toPage(t, { t: 'media', a: 'pause' })));
  const tab = await activeTab();
  const url = tvxUrl + '#sleep';
  if (tab) await chrome.tabs.update(tab.id, { url }); else await chrome.tabs.create({ url });
}

// Chrome was restarted: an old timer or music tab doesn't exist any more.
chrome.runtime.onStartup.addListener(() => {
  chrome.alarms.clear('tvx-sleep').catch(quiet);
  chrome.alarms.clear('tvx-sleep-warn').catch(quiet);
  chrome.storage.local.set({ sleepAt: null, nowPlaying: null }).catch(quiet);
});

/* ===========================================================================
   PHONE ADDRESS
   The phone remote needs the Chromebook's address on the Wi-Fi (or hotspot).
   TVX's server runs in the Linux container, which only sees ChromeOS's
   internal network, and ChromeOS doesn't give extensions its network list
   (chrome.system.network is for Chrome Apps only). But WebRTC does: in the
   extension's own pages Chrome lists the device's real addresses as ICE
   candidates (web pages only get random .local names). So a tiny hidden
   page (offscreen.html) collects them, closes again, and the Wi-Fi address
   goes to TVX (bridge.js -> lanIp), which draws the QR code from it.
   Checked whenever TVX loads, when it says the network came back, and every
   5 minutes.
   =========================================================================== */
const INTERNAL_IP = /^(127\.|169\.254\.|0\.|100\.115\.9[23]\.)/;   // loopback, link-local, ChromeOS-internal
const PRIVATE_IP = /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/;   // home Wi-Fi and phone hotspots
let lanCheckAt = 0;
let lanChecking = null;

function pickLanIp(addresses) {
  const v4 = [...new Set(addresses)].filter((a) => /^\d+\.\d+\.\d+\.\d+$/.test(a) && !INTERNAL_IP.test(a));
  return v4.find((a) => PRIVATE_IP.test(a)) || v4[0] || null;
}

async function refreshLanIp(force = true) {
  if (!force && Date.now() - lanCheckAt < 5 * 60000) return;
  if (lanChecking || !chrome.offscreen) return;
  lanCheckAt = Date.now();
  lanChecking = (async () => {
    const got = new Promise((resolve) => {
      const onMsg = (msg) => { if (msg && Array.isArray(msg.lanAddresses)) { chrome.runtime.onMessage.removeListener(onMsg); resolve(msg.lanAddresses); } };
      chrome.runtime.onMessage.addListener(onMsg);
      setTimeout(() => { chrome.runtime.onMessage.removeListener(onMsg); resolve(null); }, 6000);
    });
    try {
      await chrome.offscreen.createDocument({ url: 'offscreen.html', reasons: ['WEB_RTC'], justification: 'Find this TV\'s Wi-Fi address for the phone remote' });
    } catch (err) {
      if (!/single offscreen/i.test(String(err && err.message))) throw err;   // one is already open: it reports too
    }
    const addresses = await got;
    await chrome.offscreen.closeDocument().catch(() => {});
    if (!addresses) return;                                // no answer: keep the last known address
    const ip = pickLanIp(addresses);
    const { lanIp = null } = await chrome.storage.local.get('lanIp');
    if (ip !== lanIp) await chrome.storage.local.set({ lanIp: ip });
  })().finally(() => { lanChecking = null; });
  return lanChecking;
}
refreshLanIp().catch(quiet);

/* ===========================================================================
   NOW PLAYING ON THE PHONE
   content.js reports what each tab is playing (title, picture, position,
   which controls the site has). The phones get the one that matters: the
   app on screen, else the music left playing in the background, as
   {"t":"np","src":"app","tab":…,"title":…,"pos":…,…} or {"t":"np","src":"app","none":true}.
   The remote's panel sends back {"t":"media","src":"app","tab":…,"a":"toggle"|
   "seekTo"|"next"|"prev"|"cc"|"speed"|"Rewind"|"Forward","v":…}.
   (TVX's own player reports itself the same way with "src":"tvx".)
   =========================================================================== */
const playing = new Map();     // tabId -> last state from that tab
let lastPublished = '';

async function publishPlaying(force = false) {
  const tab = await activeTab();
  let tabId = tab && !isTVX(tab.url) ? tab.id : null;
  let st = tabId != null ? playing.get(tabId) : null;
  if (!st || !st.media) {
    const np = await getNowPlaying();                // music left playing next to TVX
    tabId = np ? np.tabId : null;
    st = tabId != null ? playing.get(tabId) : null;
  }
  const out = st && st.media ? { t: 'np', src: 'app', tab: tabId, ...st } : { t: 'np', src: 'app', none: true };
  const s = JSON.stringify(out);
  if (!force && s === lastPublished) return;
  lastPublished = s;
  if (ws && ws.readyState === WebSocket.OPEN) ws.send(s);
}

async function phoneMediaCommand(msg) {
  if (msg.src !== 'app') return;                     // for TVX's own player
  const tab = await chrome.tabs.get(Number(msg.tab)).catch(() => null);
  if (!tab) return publishPlaying(true);
  const ok = ['toggle', 'seekTo', 'next', 'prev', 'cc', 'speed', 'Rewind', 'Forward'].includes(msg.a);
  if (ok) await toPage(tab, { t: 'media', a: msg.a, v: msg.v });
}

chrome.tabs.onActivated.addListener(() => { publishPlaying().catch(quiet); });
chrome.tabs.onRemoved.addListener((tabId) => { if (playing.delete(tabId)) publishPlaying().catch(quiet); });
chrome.tabs.onUpdated.addListener((tabId, change) => {
  if (change.url && playing.has(tabId)) { playing.delete(tabId); publishPlaying().catch(quiet); }   // a new page reports again
});

/* ===========================================================================
   KEEP THE SCREEN ON
   ChromeOS switches the display off after a few idle minutes, and only the
   Chromebook's own keyboard and touchpad count as activity, not the phone
   remote. So while TVX is in use, the extension asks ChromeOS to keep the
   display on (chrome.power), like a TV. It lets go when the sleep timer ends
   (so the display can switch off and the TV can go to standby), until you
   wake it, and when Settings → Keep screen on is off.
   =========================================================================== */
async function syncKeepAwake() {
  if (!chrome.power) return;
  const { keepAwake = true } = await chrome.storage.local.get('keepAwake');
  const { tvxInUse = false, asleep = false } = await chrome.storage.session.get(['tvxInUse', 'asleep']);
  if (keepAwake && tvxInUse && !asleep) chrome.power.requestKeepAwake('display');
  else chrome.power.releaseKeepAwake();
}
syncKeepAwake().catch(quiet);

/* ===========================================================================
   DIAGNOSTICS
   A phone (or any remote) sending {"t":"diag"} gets back what the extension
   sees: its version, what Continue watching and Now playing hold, the last
   few Home presses and errors. Only site names, never full addresses.
   =========================================================================== */
async function sendDiagnostics() {
  const { continue: cw = [], nowPlaying = null, sleepAt = null } = await chrome.storage.local.get(['continue', 'nowPlaying', 'sleepAt']);
  const tabs = await chrome.tabs.query({});
  const report = {
    t: 'diag-ext',
    version: chrome.runtime.getManifest().version,
    continue: cw.map((e) => ({ host: e.host, title: String(e.title).slice(0, 40), pos: e.pos, dur: e.dur })),
    saves: recent.saves,
    nowPlaying: nowPlaying && { host: nowPlaying.host, title: nowPlaying.title, playing: nowPlaying.playing },
    sleepAt,
    keepAwake: (await chrome.storage.local.get('keepAwake')).keepAwake !== false && !(await chrome.storage.session.get('asleep')).asleep,
    lanIp: (await chrome.storage.local.get('lanIp')).lanIp || null,
    tabs: tabs.map((t) => ({ host: hostOf(t.url || ''), active: t.active, audible: !!t.audible })),
    homes: recent.homes,
    errors: recent.errors,
  };
  if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(report));
}
