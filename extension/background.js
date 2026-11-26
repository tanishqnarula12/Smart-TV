/* TVX Companion: background service worker
   -------------------------------------------------------------------------
   Keeps a WebSocket open to server.py and handles phone-remote commands
   while the TV is showing an app (any page that isn't the TVX dashboard):
     Home        -> open TVX in the current tab
     Back        -> exit video fullscreen, else the app's previous page, else TVX
     Fullscreen  -> toggle the whole Chrome window fullscreen (TV mode)
     voice       -> shown on the page; finished phrases go to TVX (#voice=...)
     everything else -> passed to content.js in the page (move, OK, play...)
   It only connects after TVX has been opened in this browser session.
   On the TVX dashboard itself it does nothing (except Fullscreen), because
   the dashboard handles the remote on its own.
   ========================================================================= */

const TVX_PORT = '8000';
const WS_URL = 'ws://localhost:8000/ws?role=tv';
const HEALTH_URL = 'http://localhost:8000/healthz';
const quiet = () => {};   // Chrome API calls can fail while the extension reloads; that's fine
// The TVX address you actually use (localhost, penguin.linux.test, 127.0.0.1...).
// content.js reports it whenever TVX is open; Home goes back to the same one.
let tvxUrl = 'http://localhost:8000/';
chrome.storage.local.get('tvxUrl').then((v) => { if (v.tvxUrl) tvxUrl = v.tvxUrl; }, quiet);
chrome.runtime.onMessage.addListener((msg, sender) => {
  // content.js: Back found nothing to go back to in this tab.
  if (msg && msg.goHome && sender.tab) { Promise.resolve(goHome(sender.tab)).catch(quiet); return; }
  if (msg && msg.tvxOrigin) {
    tvxUrl = msg.tvxOrigin + '/';
    chrome.storage.local.set({ tvxUrl, autoSkip: msg.autoSkip !== 'off' }).catch(quiet);
    // TVX just loaded, so its server is up: start using the remote (and connect now).
    chrome.storage.session.set({ tvxInUse: true }).then(() => { retry = 0; connect(); }, quiet);
    if (sender.tab) applyTvMode(sender.tab, msg.tvMode).catch(quiet);
  }
});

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
chrome.alarms.onAlarm.addListener(() => { if (!retryTimer) connect(); });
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

async function handle(raw) {
  let msg;
  try { msg = JSON.parse(raw); } catch { return; }
  if (!['key', 'text', 'submit', 'voice'].includes(msg.t)) return;

  const tab = await activeTab();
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

  if (msg.t === 'key' && msg.k === 'Home') return goHome(tab);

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
    if (reply) return goHome(tab);                   // the page had nothing to go back to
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
chrome.action.onClicked.addListener((tab) => { Promise.resolve(goHome(tab)).catch(quiet); });
chrome.commands.onCommand.addListener((cmd) => {
  if (cmd === 'tvx-home') activeTab().then(goHome).catch(quiet);
});
