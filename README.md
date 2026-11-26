<div align="center">

# TVX

**Turn an old Chromebook into a smart TV, with your phone as the remote.**

A 10-foot TV home screen, an instant phone remote over Wi-Fi, voice search, live weather, a screensaver and a Chrome extension that makes the remote work *inside* Netflix, YouTube and friends. Plain HTML, CSS and JavaScript plus one dependency-free Python server, built to stay smooth on a Celeron N3350 with 4 GB of RAM.

![TVX home screen](docs/screenshots/home.png)

</div>

---

## Contents

- [What it does](#what-it-does)
- [Screenshots](#screenshots)
- [How it all connects](#how-it-all-connects)
- [Setup](#setup)
- [Using it](#using-it)
- [Under the hood](#under-the-hood)
- [Customising](#customising)
- [Project structure](#project-structure)
- [Known limits](#known-limits)
- [Credits](#credits)
- [License](#license)

## What it does

| | |
|---|---|
| 📺 **TV home screen** | App tiles with real logos, a spotlight that names the focused app, a background glow that takes on its colour, rolling-digit clock with live seconds, date and weather taking turns underneath. |
| 📱 **Phone remote** | Open a web page on your phone (or scan the QR code on the TV): D-pad with hold-to-repeat, OK, Back, Home, voice, search, play/pause, ±10 s, full screen, volume. Installs to the home screen as an app. Median **~10 ms** from tap to the TV reacting on home Wi-Fi. |
| 🎙️ **Voice** | Tap the mic and talk: words appear on the TV as you speak, then run as a command. *"Open Netflix"*, *"lofi beats on YouTube"*, *"play Arijit Singh on Spotify"*, *"settings"*, *"home"*. Inside a video: *"pause"*, *"mute"*, *"skip"*. |
| 🧭 **Remote inside apps** | The TVX Companion extension moves a white focus ring through any site, one stop per video card (not every link in it), like a real TV. OK opens, Back goes to the app's previous page, Home always returns to TVX. |
| ⏭️ **Skip ads** | Like the YouTube app on Android TV: when a site shows its **Skip** button, OK (or ⏩) presses it, or TVX presses it for you as soon as it appears (*Settings → Skip ads when possible*). |
| 🖥️ **Looks like a TV** | Whole Chrome window goes full screen (no tabs, address bar or shelf), no mouse cursor, no scrollbars, a short boot splash. |
| 🌙 **Screensaver** | After a few idle minutes: a dark drifting clock with the weather, so nothing burns into the panel. Any button wakes it. |
| ⚙️ **Settings** | Clock 12/24 h, screensaver timer, weather (°C/°F, city), TV mode, **add any website as an app tile** by typing its name on your phone. |

## Screenshots

| Home & focus | Search |
|---|---|
| ![Focus moves with a glow in the app's colour](docs/screenshots/focus.png) | ![Search filters apps and offers Google / YouTube](docs/screenshots/search.png) |
| **Voice** | **Settings** |
| ![Live voice transcript on the TV](docs/screenshots/voice.png) | ![Settings side panel](docs/screenshots/settings.png) |
| **Connect a phone (QR)** | **Screensaver** |
| ![Scan the QR code to open the remote](docs/screenshots/connect.png) | ![Drifting ambient clock](docs/screenshots/screensaver.png) |

<p align="center">
  <img src="docs/screenshots/remote.png" width="300" alt="Phone remote"><br>
  <em>The phone remote: D-pad, Back / Home / Voice / Search, playback and volume.</em>
</p>

> Screenshots are taken in Chromium at 1600×900 with demo weather and a placeholder address (`192.168.1.20`).

## How it all connects

TVX was developed on a Mac and runs on a Chromebook plugged into the TV. Three devices, one small server:

```mermaid
flowchart LR
  subgraph Mac["💻 Mac (development)"]
    code["~/Developer/TVX"]
  end

  subgraph CB["Chromebook → HDMI → TV"]
    subgraph Linux["Linux container (Crostini)"]
      server["server.py :8000<br/>static files + WebSocket relay<br/>(systemd user service)"]
    end
    subgraph Chrome["ChromeOS Chrome (full screen)"]
      tvx["TVX home screen<br/>localhost:8000"]
      ext["TVX Companion extension<br/>(remote inside apps)"]
      apps["Netflix · YouTube · Prime …"]
    end
  end

  phone["📱 Phone<br/>TVX Remote (PWA)"]

  code -- "ssh + rsync (deploy.sh)" --> server
  tvx -- "ws://localhost:8000/ws?role=tv" --> server
  ext -- "ws://localhost:8000/ws?role=tv" --> server
  phone -- "Wi-Fi → ChromeOS port forward 8000<br/>ws://&lt;chromebook-ip&gt;:8000/ws?role=remote" --> server
  ext -. "focus ring, OK, Back, play/pause" .-> apps
  tvx -. "launch" .-> apps
```

**The pieces of the puzzle:**

1. **Mac → Chromebook over SSH.** The Chromebook's Linux container runs an SSH server; ChromeOS forwards it to the Wi-Fi network (port `8022`), and the Mac has a `tvx` host entry with key-based login. `deploy.sh` uses that one alias for everything.
2. **Deploy = rsync + restart.** `./deploy.sh` copies the project to `~/tvx/` on the Chromebook, stamps every CSS/JS link with a fresh `?v=` version (so the TV can never mix a cached old stylesheet with new code), and restarts the server. With `--autostart` it installs a **systemd user service**, so the server comes up whenever Linux starts and restarts if it ever crashes.
3. **TV ↔ server.** ChromeOS Chrome reaches the container's port `8000` as `localhost:8000` automatically. The TVX page and the extension both connect as `role=tv`.
4. **Phone ↔ server.** ChromeOS port forwarding (`8000/TCP`) exposes the server on the Chromebook's Wi-Fi address. The phone opens `/remote` and connects as `role=remote`.
5. **Relay.** The server forwards every remote message to every TV and tells each side how many of the other are connected (that's how the phone shows *Connected* and the TV shows *Phone remote*).

### Message protocol

Tiny JSON over one WebSocket (`/ws`):

| From | Message | Meaning |
|---|---|---|
| phone | `{"t":"key","k":"ArrowRight"}` | Arrows, `Enter`, `Back`, `Home`, `Search`, `PlayPause`, `Rewind`, `Forward`, `VolumeUp`, `VolumeDown`, `Mute`, `Fullscreen` |
| phone | `{"t":"text","v":"lofi"}` | Live text for the focused search/text box (whole value on every keystroke) |
| phone | `{"t":"submit"}` | Enter on the phone keyboard |
| phone | `{"t":"voice","s":"partial","v":"open net"}` | Voice: `listening` → `partial` … → `final` (or `cancel` / `error`) |
| server | `{"t":"tvs","n":1}` / `{"t":"remotes","n":1}` | How many TVs / phones are connected |
| server | `{"t":"hello","remote":"http://…/remote"}` | The phone address, so the TV can show the QR code |
| extension | `{"t":"hb"}` | Heartbeat that keeps Chrome's extension worker alive (not relayed) |

HTTP: `/` (TV), `/remote/` (phone), `/healthz` (204 if up), everything else is a static file.

## Setup

**You need:** a Chromebook with Linux (Crostini) turned on, Python 3.8+ in the container (Debian ships 3.11), and a phone on the same Wi-Fi. There is nothing to `pip install`.

1. **Get the code onto the Chromebook.** Either clone it inside the Linux terminal:
   ```bash
   git clone https://github.com/tanishqnarula12/Smart-TV.git ~/tvx
   cd ~/tvx && python3 server.py --public-host <chromebook-wifi-ip>
   ```
   or develop on another machine and deploy over SSH: add a host entry to `~/.ssh/config`
   ```sshconfig
   Host tvx
       HostName <chromebook-wifi-ip>
       User <your-linux-username>
       Port 8022
   ```
   then run `./deploy.sh` (or `./deploy.sh --autostart` once, to start it automatically from then on).
2. **Open TVX on the Chromebook:** `http://localhost:8000` in Chrome. Optionally install it as an app from the Chrome menu (*Install TVX*), and set Chrome to open it on startup.
3. **Let the phone in:** ChromeOS *Settings → About ChromeOS → Developers → Linux development environment → Port forwarding → Add* `8000`, TCP, switched on.
4. **Connect the phone:** scan the QR code on the TV (or open `http://<chromebook-wifi-ip>:8000/remote`). Keep it with Chrome ⋮ → *Add to Home screen*.
5. **Install the TVX Companion extension** (remote inside apps, full-screen TV mode): `chrome://extensions` → *Developer mode* → *Load unpacked* → pick `Linux files/tvx/extension`. After updating the code, click its reload icon.
6. **One-tap voice (optional):** Android Chrome only lets web pages use the microphone on secure addresses. On the phone open `chrome://flags/#unsafely-treat-insecure-origin-as-secure`, add `http://<chromebook-wifi-ip>:8000`, enable, relaunch. Without this, the Voice button falls back to your keyboard's mic, which works anywhere.
7. **Weather:** allow location once on the TV, or type a city in *Settings → Weather*.

> 💡 Reserve the Chromebook's IP in your router (DHCP reservation) so the phone address never changes.

## Using it

### Remote & keyboard

| Phone remote | Keyboard | What happens |
|---|---|---|
| D-pad (hold to repeat) | Arrow keys | Move focus |
| OK | Enter | Open the focused app / button |
| Back | Esc, Backspace, Chromebook Back key | Close panel → clear search → first app. Inside an app: the app's previous page, then TVX |
| Home | Home | Back to the TVX home screen from anywhere |
| Search | `/` or just start typing | Search box: filters apps, or searches Google / YouTube |
| Voice | | Speak a command (see below) |
| ⏪ ⏯ ⏩ | | Play/pause and ±10 s on the video playing in an app; OK or ⏩ presses an ad's **Skip** button |
| 🔉 🔇 🔊 | | Volume of the video playing in an app |
| ⛶ | | In an app: the video fills the whole screen (Back, ⛶ or Esc to exit). Elsewhere: toggle full-screen TV mode |

### Voice commands

| Say | Does |
|---|---|
| "Open Netflix", "launch Prime", "Hotstar" | Opens that app |
| "Lofi beats on YouTube", "search cats on YouTube" | YouTube search |
| "Play Arijit Singh", "watch cricket highlights" | YouTube search |
| "Play Arijit Singh on Spotify" | Spotify search |
| "Search weather tomorrow" / anything else | Google search (or matching apps) |
| "Home", "go back", "settings", "connect phone", "screensaver" | Navigation |
| In a video: "pause", "play", "mute", "volume up", "skip", "rewind" | Controls the player |

## Under the hood

### Built for a Celeron N3350

- **Animations only touch `transform`/`translate`/`scale` and `opacity`**, the properties the GPU composites without re-laying out the page. No `backdrop-filter`, no animated shadows (glows live on a pseudo-element that only fades), no blur.
- **Rolling clock digits:** every character has its own slot; only the slots that change animate (Web Animations API, 420 ms). Seconds tick live; the timer stops while the tab is hidden.
- **Ambient glow** follows the focused app's colour by painting a hidden layer and cross-fading it, so a colour change never repaints anything visible.
- **No framework, no bundler.** The core is one ~850-line `app.js`; features are separate modules that only use the public `window.TVX` API, so each can be deleted on its own.

### Spatial navigation (TV-style focus)

Every focusable thing has `data-nav`. On an arrow press TVX scores every candidate in that direction: anything overlapping the current row/column ("in the beam") wins, then the closest. It works with any layout, so new rows and widgets are navigable just by adding `data-nav`. Moving down from the top bar returns to the card you came from. Panels (Settings, QR) trap focus while open.

Inside other sites the extension uses the same algorithm with two extra rules that make YouTube feel like a TV app: everything inside one video card (`ytd-rich-item-renderer`, Netflix `.title-card-container`, …) collapses into **one stop**, outlined as a whole card, and links to the same address merge into one.

### A WebSocket server in the standard library

`server.py` (~330 lines) implements the HTTP/1.1 keep-alive static server and the WebSocket protocol (handshake, masking, fragmentation, ping/pong, close) on `asyncio` with no dependencies, which matters on a Debian container where `pip install` is blocked by default. `TCP_NODELAY` is on so key presses are never held back, files are served with `ETag` + `no-cache`, hidden files and path traversal are refused, and on restart it sends every client a clean `1001 going away` close.

### The phone remote

- Presses fire on **`pointerdown`** with `preventDefault()`: no 300 ms tap delay, no ghost clicks, no zoom.
- **Hold-to-repeat** (340 ms delay, then ~9.5/s). Repeats are dropped while the socket still has unsent data, so a slow network never builds a backlog that keeps the TV scrolling after you let go.
- **Reconnects** instantly when the phone wakes or comes back online; amber dot while reconnecting, green when a TV is listening.
- **Voice** uses Chrome's speech recognition with interim results streamed to the TV, and falls back to keyboard dictation when the page isn't allowed the mic.
- **PWA:** manifest + service worker (network-first, cached shell as fallback), installable with its own icon.

### The extension (TVX Companion, MV3)

- Keeps its own WebSocket to the server while you're inside apps. Chrome stops idle extension workers after 30 s, so it sends a heartbeat every 20 s and an alarm revives it if needed.
- **Quiet reconnects:** Chrome logs every failed WebSocket attempt on `chrome://extensions`, but a failed `fetch` is silent, so it checks `/healthz` first and backs off (1.5 s → 1 min) while the server is away, waiting a little longer after a restart because ChromeOS's port forwarder needs a moment to see the new server. It only connects once TVX has been opened.
- **Back that stays in the app.** Chrome's Back button skips every page opened without a real tap, and pages opened with the remote never have one, so it would jump straight past YouTube to TVX. The extension goes back from inside the page (`history.back()`, which isn't subject to that rule) and only falls back to TVX when there's nothing earlier in the tab. Home: the TVX address you actually use.
- **Full-screen video from the remote.** Chrome only grants a site full screen after a real tap or click, which the remote can't provide, so YouTube's own full-screen button can't work from the phone. Instead ⛶ (or OK on the site's full-screen button) makes the video's player cover the window with CSS, nudges the player to re-measure itself, and puts the window in full screen. Back, ⛶ or Esc restore it.
- **Skip ads:** watches the player for the site's own Skip button (twice a second, only while a video is on screen) and presses it, or shows *"Ad · press OK to skip"*. It reports *Ad skipped* only if the button actually went away, and never seeks through an ad the site doesn't let you skip. Voice phrases it can't handle in the page ("open Netflix") are handed to TVX as `#voice=…`.
- TV mode: makes the **window** full screen (stays on across page loads, unlike the page Fullscreen API), hides the cursor while the remote is in use and hides the site's own focus outline so there's only one ring.

### TV details that matter

- **Back never leaves the home screen:** TVX keeps one extra history entry; the browser/Chromebook Back key lands below it, TVX runs its own Back step and restores the entry (added after the first interaction, because Chrome skips entries pushed without one).
- **Cache-busting per deploy** plus `no-cache` revalidation: the TV can't run a stale stylesheet next to new code.
- **Cards are `<button>`s, not links**, so Chrome never shows a URL bubble in the corner of the TV.
- Boot splash only on the first open of a session, not every time you come back from an app.

### How it was tested

Everything was driven end to end in real Chromium with Playwright: an emulated Android phone, the TV page and the unpacked extension talking through the real server on the Chromebook. That covered navigation, search, launching and Back, the remote (latency, hold-to-repeat, typing), voice commands (with a simulated speech engine), settings, custom apps, screensaver, weather (stubbed API), QR, PWA and TV mode. A DevTools connection to the extension's worker confirmed that it logs zero errors through a server restart and a 25 s outage. In-app navigation was tested on stand-in pages shaped like YouTube and Netflix, not the live sites. The test scripts aren't part of this repo yet.

## Customising

**Add an app:** easiest is *Settings → Add an app* on the TV (type the name and website on your phone). To make it permanent for everyone, add a line to `APPS` at the top of `app.js`:

```js
{ id: 'sonyliv', name: 'SonyLIV', url: 'https://www.sonyliv.com', color: '#5a2d82',
  badge: 'SonyLIV', desc: 'Sports, movies and shows', tags: ['sports'] },
```

`logo: 'icons/name.svg'` shows a white SVG logo instead of the text `badge`.

**Add a row:** push a section to `SECTIONS` (`type: 'apps'`), or register a new kind with `TVX.registerSection('media', renderFn)`.

**Write a module:** a file in `modules/` that calls `TVX.registerModule({ id, init(tvx) { … } })`, loaded after `app.js`. Useful hooks: `tvx.on('focus' | 'launch' | 'remote' | 'minute' | 'weather' | 'settings-changed', fn)`, `tvx.onBack(fn)`, `tvx.interceptKey(fn)`, `tvx.toast(text)`, `tvx.launch(url)`, `tvx.webSearch(engine, q)`, `tvx.prefs` / `tvx.savePrefs()`.

## Project structure

```
├── index.html              TV home screen (top bar, spotlight, shelves, overlays)
├── style.css               10-foot dark theme; one font-size line scales the whole UI
├── app.js                  core: config, render, clock, search, spatial nav, launch, remote receiver
├── modules/
│   ├── settings.js         side panel: TV mode, clock, screensaver, weather, add/remove apps
│   ├── weather.js          Open-Meteo weather, date/weather line
│   ├── screensaver.js      ambient drifting clock
│   ├── voice.js            voice panel + command parser
│   ├── connect.js          QR code card and panel
│   └── tvmode.js           full screen, hidden cursor
├── remote/                 phone remote (index.html, remote.css, remote.js, manifest)
├── extension/              TVX Companion (Manifest V3): background.js, content.js, content.css
├── server.py               static files + WebSocket relay, standard library only
├── deploy.sh               rsync to the Chromebook + (re)start (+ --autostart)
├── sw.js, manifest.webmanifest   PWA
├── icons/                  app logos (white SVG) and app icons
├── vendor/qrcode.js        QR code generator (MIT)
└── docs/screenshots/       README images
```

## Known limits

- **Ads you can't skip stay.** TVX only presses a site's own Skip button. To get rid of ads entirely, use YouTube Premium, or install a content blocker (for example uBlock Origin Lite) in the Chromebook's Chrome.
- **The Chromebook's own Back key inside apps** is Chrome's Back button, so it can still skip pages you opened with the remote; use the phone's Back there.
- **Volume** buttons change the playing video's volume, not the Chromebook's system volume (web pages and extensions can't reach it).
- **In-app navigation is generic.** It's tuned for YouTube's and Netflix's card layouts and works on most sites, but some players have their own controls; Netflix seeking goes through its own keyboard shortcuts.
- **YouTube is the desktop site.** YouTube's TV interface (`youtube.com/tv`) would feel even more native; not done yet.
- The server needs the Chromebook's Linux to be running (open the Terminal once after a reboot if Linux doesn't start on its own).
- One-tap voice needs the one-time Chrome flag on the phone (see Setup); keyboard dictation works without it.

## Credits

- Brand logos from [Simple Icons](https://simpleicons.org) (CC0), recoloured white. The logos are trademarks of their owners and are used only as launcher shortcuts.
- QR codes by [qrcode-generator](https://github.com/kazuhikoarase/qrcode-generator) by Kazuhiko Arase (MIT). *QR Code* is a registered trademark of DENSO WAVE.
- Weather data by [Open-Meteo.com](https://open-meteo.com/) (CC BY 4.0).

## License

TVX is released under the [MIT License](LICENSE). Third-party parts keep their own licences: the brand logos (Simple Icons, CC0; the logos themselves are trademarks of their owners), `vendor/qrcode.js` (MIT) and Open-Meteo weather data (CC BY 4.0).
