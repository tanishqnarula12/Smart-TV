<div align="center">

# TVX

**Turn an old Chromebook into a smart TV, with your phone as the remote.**

A 10-foot TV home screen, an instant phone remote over Wi-Fi (buttons or touchpad), voice search, YouTube's real TV app, *Continue watching*, your own videos and music, "send to TV" from your phone, a sleep timer and a Chrome extension that makes the remote work *inside* Netflix, YouTube and friends. Plain HTML, CSS and JavaScript plus one dependency-free Python server, built to stay smooth on a Celeron N3350 with 4 GB of RAM.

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
| 📻 **Now playing on the phone** | Whenever something plays on the TV, the remote shows it: picture, title, app or artist, and a seek bar you drag to jump anywhere, plus ⏮ ⏯ ⏭, subtitles (CC) and speed where the site has them. Works for apps (YouTube, Netflix, Spotify…), YouTube's TV app, music left playing in the background and TVX's own player. Tap the title to make it smaller. |
| 👆 **Touchpad mode** | Switch the remote from *Buttons* to *Touchpad*. **Swipe** moves focus (a long swipe moves several steps), tap is OK. **Mouse** moves a pointer on the TV, tap clicks, two fingers scroll: for the odd sign-in page or cookie banner. |
| ▶️ **YouTube's TV app** | The YouTube tile opens `youtube.com/tv`, the same big-tile, remote-first interface Android TVs get, instead of the desktop site. Phone arrows, OK, Back, typing, voice search, ⏯ ⏪ ⏩ and volume all work in it, and its ads are skipped when YouTube allows. |
| 📤 **Send to TV** | Tap *Send link* on the remote and paste a YouTube, Instagram or any web link, or (with the remote installed as an app) share it from any app's Share menu to *TVX Remote*. It opens on the TV; YouTube videos play full screen from the time in the link. |
| ⏯️ **Continue watching** | A row of what you were watching, with thumbnails, the app, *"12 min left"* and a progress bar. OK picks it up where you stopped, full screen. Works for YouTube (website and TV app), Netflix, Prime Video and most sites. |
| 💾 **On this device** | Your own videos and music from the Chromebook (Downloads, a USB drive, Linux files) in a row, with a full-screen player driven by the remote. Videos remember where you stopped; songs play on through the folder like an album. |
| 🎵 **Now playing** | Press Home while Spotify or YouTube Music is playing and the music keeps going, like on a real TV. A *Now playing* card on the home screen shows the song; ⏯ on the phone pauses it, OK goes back to it. Starting a video pauses it. |
| 💤 **Sleep timer** | *Settings → Sleep timer* (15–90 min) or say *"sleep in 30 minutes"*, even in the middle of a film. A minute's warning, then everything pauses and the screen goes black so ChromeOS can switch the display off. |
| 🎙️ **Voice** | Tap the mic and talk: words appear on the TV as you speak, then run as a command. *"Open Netflix"*, *"lofi beats on YouTube"*, *"play Arijit Singh on Spotify"*, *"settings"*, *"home"*. Inside an app: *"pause"*, *"next episode"*, *"subtitles on"*, *"skip 30 seconds"*, *"go back"*, and *"play …"* / *"search for …"* search that app (JioHotstar, YouTube, Netflix, Prime Video, Spotify). |
| 🧭 **Remote inside apps** | The TVX Companion extension moves a white focus ring through any site, one stop per video card (not every link in it), like a real TV. OK opens, Back goes to the app's previous page, Home always returns to TVX. |
| ⏭️ **Skip ads** | Like the YouTube app on Android TV: when a site shows its **Skip** button, OK (or ⏩) presses it, or TVX presses it for you as soon as it appears (*Settings → Skip ads when possible*). |
| 🖥️ **Looks like a TV** | Whole Chrome window goes full screen (no tabs, address bar or shelf), no mouse cursor, no scrollbars, a short boot splash. **The screen stays on** while you use it, even though ChromeOS doesn't count phone-remote presses as activity. |
| 🌙 **Screensaver** | After a few idle minutes: a dark drifting clock with the weather, so nothing burns into the panel. Any button wakes it. |
| ⚙️ **Settings** | Clock 12/24 h, screensaver timer, weather (°C/°F, city), TV mode, keep screen on, sleep timer, YouTube TV app or website, **add any website as an app tile** by typing its name on your phone. |

## Screenshots

| Home & focus | Search |
|---|---|
| ![Focus moves with a glow in the app's colour](docs/screenshots/focus.png) | ![Search filters apps and offers Google / YouTube](docs/screenshots/search.png) |
| **Voice** | **Settings** |
| ![Live voice transcript on the TV](docs/screenshots/voice.png) | ![Settings side panel](docs/screenshots/settings.png) |
| **Connect a phone (QR)** | **Screensaver** |
| ![Scan the QR code to open the remote](docs/screenshots/connect.png) | ![Drifting ambient clock](docs/screenshots/screensaver.png) |
| **Now playing** | **Continue watching & On this device** |
| ![Music keeps playing; the card shows the song](docs/screenshots/nowplaying.png) | ![Continue watching row with progress bars, and the files on the Chromebook](docs/screenshots/rows.png) |

<p align="center">
  <img src="docs/screenshots/remote.png" width="300" alt="Phone remote">
  &nbsp;&nbsp;
  <img src="docs/screenshots/touchpad.png" width="300" alt="Phone remote in touchpad mode"><br>
  <em>The phone remote: buttons (D-pad, Back / Home / Voice / Search, playback, volume) or touchpad, and <b>Send link</b>.</em>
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
  ext -. "focus ring, OK, Back, play/pause,<br/>Continue watching, Now playing" .-> apps
  tvx -. "launch" .-> apps
  media["💾 Downloads / USB<br/>(shared with Linux)"] -- "/media (TV only)" --> server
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
| phone | `{"t":"open","url":"https://youtu.be/…"}` | *Send link* / Share menu: open this link on the TV |
| phone | `{"t":"ptr","dx":4,"dy":-2}` · `{"t":"click"}` · `{"t":"scroll","dy":120}` | Touchpad *Mouse* mode: move the pointer, click, scroll |
| phone | `{"t":"np?"}` | What's playing? (sent when the remote connects) |
| phone | `{"t":"media","src":"app","tab":12,"a":"seekTo","v":90}` | Now playing panel: `toggle`, `seekTo` (seconds), `next`, `prev`, `cc`, `speed`, `Rewind`, `Forward`; `src` is `app` (extension) or `tvx` (TVX's player) |
| TV | `{"t":"np","src":"app","title":…,"sub":…,"site":…,"art":…,"pos":42.5,"dur":213,"paused":false,"rate":1,"canSeek":true,"canNext":true,"canPrev":true,"cc":false,"canSpeed":true,"ad":false}` | What's playing, on every change and every 4 s while playing; `{"t":"np","src":…,"none":true}` when it stops |
| server | `{"t":"tvs","n":1}` / `{"t":"remotes","n":1}` | How many TVs / phones are connected |
| extension | `{"t":"hb"}` | Heartbeat that keeps Chrome's extension worker alive (not relayed) |

The same site is also served over **HTTPS on port 8443** for phones that installed the TVX certificate.

HTTP: `/` (TV), `/remote/` (phone), `/healthz` (204 if up), `/api/remote-info` (where phones can reach the server, see [The phone's address](#the-phones-address)), `/tvx-ca.crt` (the TVX certificate for phones, see [HTTPS for phones](#https-for-phones-one-tap-voice-on-any-network)), `/media/index.json` and `/media/f/<id>` (your videos and music, with Range requests for seeking; **only answered for the TV itself**, i.e. requests from `localhost`, so other devices on the Wi-Fi get `403`), everything else is a static file.

Between TVX and the extension (same tab, `window.postMessage`): TVX sends `{tvxCmd:{…}}` (`sleep`, `np`, `fillNext`, `clearContinue`), the extension's `bridge.js` answers with `{tvxData:{continue, nowPlaying, sleepAt}}` whenever they change.

## Setup

**You need:** a Chromebook with Linux (Crostini) turned on, Python 3.8+ in the container (Debian ships 3.11), and a phone on the same Wi-Fi. There is nothing to `pip install`.

1. **Get the code onto the Chromebook.** Either clone it inside the Linux terminal:
   ```bash
   git clone https://github.com/tanishqnarula12/Smart-TV.git ~/tvx
   cd ~/tvx && python3 server.py
   ```
   or develop on another machine and deploy over SSH: add a host entry to `~/.ssh/config`
   ```sshconfig
   Host tvx
       HostName <chromebook-wifi-ip>
       User <your-linux-username>
       Port 8022
   ```
   then run `./deploy.sh` (or `./deploy.sh --autostart` once, to start it automatically from then on). If the Chromebook later gets another IP (a different Wi-Fi, a phone hotspot), only this `HostName` needs changing, for deploying; TVX itself finds the new address on its own. Adding `HostKeyAlias tvx` to the entry stops SSH from asking about the host key again each time the IP changes.
2. **Open TVX on the Chromebook:** `http://localhost:8000` in Chrome. Optionally install it as an app from the Chrome menu (*Install TVX*), and set Chrome to open it on startup.
3. **Let the phone in:** ChromeOS *Settings → About ChromeOS → Developers → Linux development environment → Port forwarding → Add* `8000`, TCP, and `8443`, TCP (HTTPS, for one-tap voice), both switched on.
4. **Connect the phone:** scan the QR code on the TV (or type the address shown under it). Keep it with Chrome ⋮ → *Add to Home screen*. The address is worked out every time TVX loads, so after switching networks just reload TVX (or come back to it from an app).
5. **Install the TVX Companion extension** (remote inside apps, full-screen TV mode): `chrome://extensions` → *Developer mode* → *Load unpacked* → pick `Linux files/tvx/extension`. After updating the code, click its reload icon.
6. **One-tap voice (optional, once per phone):** Android Chrome only lets a web page use the microphone, and only installs it as an app (for the Share menu), over HTTPS. TVX serves the remote over HTTPS with its own certificate; install that certificate on the phone once:
   1. On the remote, tap **Voice**: a *Turn on one-tap voice* guide opens. Tap **Download the TVX certificate** (or open `http://<chromebook-ip>:8000/tvx-ca.crt`).
   2. Phone **Settings** → search **CA certificate** → *Install anyway* → pick **TVX-remote.crt**. (On most phones: *Security & privacy → More security settings → Encryption & credentials → Install a certificate → CA certificate*.)
   3. Back on the remote, tap **Done**. It switches to `https://<chromebook-ip>:8443/remote` by itself, from now on on every network; tap **Voice** and allow the microphone.

   No Chrome flags, and nothing to redo when the IP changes: TVX signs a new certificate for each new address, and the plain `http://` QR code moves the phone to HTTPS by itself. The only thing per network is Chrome's *Allow microphone?* question, once per address. Without the certificate, Voice falls back to your keyboard's mic and *Send link* replaces the Share menu; both work anywhere. Once it's on HTTPS, *Install app* puts the remote in the phone's Share menu.
7. **Weather:** allow location once on the TV, or type a city in *Settings → Weather*.
8. **Your videos and music (optional):** in the Chromebook's **Files** app, right-click **Downloads** (or a USB drive) → **Share with Linux**. Anything you put in *Linux files* shows up too. The *On this device* row shows a tip until there's something to play.
9. **YouTube's TV app, first time:** the YouTube tile opens YouTube's TV interface. The first time, pick **Watch as guest**, or **Sign in with your phone** (scan the code with your phone, no typing). Prefer the website? *Settings → YouTube → Website*.

After updating the code, click the reload icon on **TVX Companion** in `chrome://extensions` (it should say version 1.6.0).

> 💡 Reserve the Chromebook's IP in your router (DHCP reservation) so the phone address never changes.

### On the TV (HDMI)

The TV is just the Chromebook's screen, so nothing in TVX changes. ChromeOS's own handling of an external screen is worth setting up once:

1. **Show TVX on the TV:** ChromeOS extends the desktop onto a TV by default. Turn on *Settings → Device → Displays → Mirror built-in display*, or close the lid with the charger plugged in (the TV becomes the only screen).
2. **Keep the charger plugged in:** with the lid closed, a Chromebook only stays awake while it's charging and a screen is connected.
3. **Resolution:** on a 4K TV pick **1920×1080** in *Displays*: much smoother on a Celeron, and TVX is sized for it (everything scales from one font size, ~23 px at 1080p).
4. **Sound:** normally switches to the TV by itself; otherwise quick settings (the clock) → audio output → HDMI.
5. **Edges cut off?** Set the TV's picture size to *Just Scan* / *Screen Fit*, or use *Overscan* in ChromeOS's display settings.
6. **Remote:** the TV's own remote can't control a Chromebook (ChromeOS doesn't support HDMI-CEC). Use the phone, or any USB/Bluetooth air-mouse remote (it sends arrow keys).
7. **Screen staying on:** TVX Companion keeps the display on while TVX is in use (*Settings → Keep screen on*), so no ChromeOS power setting is needed.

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
| ⏪ ⏯ ⏩ | | Play/pause and ±10 s on the video playing in an app (or the TVX player); OK or ⏩ presses an ad's **Skip** button. On the home screen with music playing: pause/play the music |
| 🔉 🔇 🔊 | | Volume of the video playing in an app |
| ⛶ | | In an app: the video fills the whole screen (Back, ⛶ or Esc to exit). Elsewhere: toggle full-screen TV mode |
| Touchpad → Swipe | | Swipe = arrows (a long swipe moves several steps), tap = OK |
| Touchpad → Mouse | | Drag = pointer, tap = click, two fingers = scroll (inside apps) |
| Send link | | Paste a link; it opens on the TV (YouTube videos full screen) |
| Now playing panel | | Appears while something plays: drag the bar to seek; ⏮ ⏯ ⏭; CC; speed (1× → 1.25× → 1.5× → 2× → 0.75×). Tap the title to shrink it |

### Watching

| | |
|---|---|
| **Continue watching** | Appears under your apps once you've watched something for 20 seconds. OK resumes it full screen (YouTube jumps to the exact second; Netflix, Prime and others remember the spot themselves). Videos watched to the end drop off. *Settings → Clear Continue watching* empties it. |
| **On this device** | OK plays a file full screen. **OK/⏯** pause, **← →/⏪ ⏩** 10 s, **↑ ↓** show the progress bar, **Back** closes. Plays MP4, WebM, MP3, M4A, WAV, Ogg/Opus, FLAC (and MKV/MOV when Chrome supports what's inside). |
| **Now playing** | Home from music (sound playing, no video on screen) keeps it playing next to TVX. The card at the top right shows the song; OK on it goes back to the app. Home from paused music closes it as before. |
| **Sleep timer** | *Settings → Sleep timer*: each press goes Off → 15 → 30 → 45 → 60 → 90 min. A *Sleep · 25 min* pill sits under the clock. When time is up, everything pauses and the TV shows *Good night*, then black; any button wakes it. |

### Voice commands

| Say | Does |
|---|---|
| "Open Netflix", "launch Prime", "Hotstar" | Opens that app |
| "Lofi beats on YouTube", "search cats on YouTube" | YouTube search |
| "Play Arijit Singh", "watch cricket highlights" | YouTube search |
| "Play Arijit Singh on Spotify" | Spotify search |
| "Search weather tomorrow" / anything else | Google search (or matching apps) |
| "Home", "go back", "settings", "connect phone", "screensaver" | Navigation |
| "Continue watching" | Jumps to that row |
| "Sleep in 30 minutes", "set a sleep timer for an hour", "cancel the sleep timer" | Sleep timer (works inside apps too, without leaving the video) |
| Inside an app: "pause", "play", "mute", "louder", "quieter" | Controls the player |
| Inside an app: "next" / "next episode", "previous", "skip ad" | The app's own Next/Previous, the ad's Skip button |
| Inside an app: "subtitles on" / "turn off subtitles" | The app's subtitles |
| Inside an app: "skip 30 seconds", "back 2 minutes", "rewind", "faster", "slower", "normal speed" | Seek and speed |
| Inside an app: "full screen", "exit full screen", "go back" | Full screen; the app's previous page |
| Inside an app: "search for Dhamaal", "play Pati Patni aur Panga", "watch …" | Searches **that** app (its search box, or its search page: JioHotstar, YouTube, Netflix, Prime Video, Spotify). Say "… on YouTube" to search YouTube instead |

## Under the hood

### Built for a Celeron N3350

- **Animations only touch `transform`/`translate`/`scale` and `opacity`**, the properties the GPU composites without re-laying out the page. No `backdrop-filter`, no animated shadows (glows live on a pseudo-element that only fades), no blur.
- **Rolling clock digits:** every character has its own slot; only the slots that change animate (Web Animations API, 420 ms). Seconds tick live; the timer stops while the tab is hidden.
- **Ambient glow** follows the focused app's colour by painting a hidden layer and cross-fading it, so a colour change never repaints anything visible.
- **No framework, no bundler.** The core is one ~970-line `app.js`; features are separate modules that only use the public `window.TVX` API, so each can be deleted on its own.
- **New rows cost nothing while you're elsewhere:** *Continue watching* is drawn from a copy kept in the browser (no wait when TVX opens), thumbnails are YouTube's small 320×180 ones loaded lazily, and *On this device* has no thumbnails to generate (there's no ffmpeg on the Chromebook; cards use an icon).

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

### YouTube's TV app on a Chromebook

YouTube only serves `youtube.com/tv` (internally *Leanback*, the interface smart TVs and consoles run) to devices that say they are a TV; desktop Chrome gets a 5 KB page instead of the 200 KB app. The extension makes Chrome introduce itself as a Samsung smart TV **only on that page**: a static `declarativeNetRequest` rule sets the `User-Agent` of the `youtube.com/tv` page request (and drops Chrome's `Sec-CH-UA` hints), a session rule scoped to that one tab covers the app's other requests and is removed as soon as the tab leaves `/tv`, and `tv-ua.js` runs in the page before YouTube's scripts to report the same identity to JavaScript. Every other site, and regular YouTube in any tab, sees normal Chrome.

The TV app drives itself with arrow keys, Enter and Escape, so inside it the extension draws no ring and passes the phone's keys on as key presses. Typing on the phone opens `#/search?q=…`, and Enter on the phone moves focus from YouTube's on-screen keyboard down to the first result. Its ads have their own Skip button, which YouTube focuses when skipping is allowed and which only reacts to Enter (a click does nothing), so that's how TVX presses it. Back on YouTube's home screen returns to TVX.

### Send to TV, Continue watching, Now playing

- **Links:** the phone extracts the first `http(s)` address from whatever was pasted or shared (*"Watch this! https://…"*), and the extension opens it in the current tab; `javascript:` and other schemes are refused. YouTube video links (`youtu.be/…`, `watch?v=`, `live/`, with `t=1m30s`-style start times) become `youtube.com/watch?v=…&t=…`, because the TV app redirects any link to a specific video to its home screen. The tab is marked so that, once the video plays, it fills the screen. The remote's manifest declares a `share_target`, so an installed remote appears in Android's Share menu; a link shared before the TV is connected is sent as soon as it is.
- **Continue watching** (`watch.js`): every 5 s, if the biggest video on the page is playing, longer than 2 minutes and covers at least a fifth of the screen (so muted hover previews and trailers don't count), it notes the position; after 20 s of watching it saves every 15 s, and again on pause, tab switch or leaving the page. YouTube titles come from YouTube's oEmbed endpoint (the page title lags behind when YouTube switches videos, and the TV app's title is always *"YouTube on TV"*); ads are skipped over (the website's `.ad-showing`, the TV app's ad bar). The newest 12 are kept in `chrome.storage`; a video watched to the last 30 s or 95 % drops off.
- **Now playing:** on Home, the extension asks the page whether it's playing sound with no big video on screen (`chrome.tabs` reports *audible*). If so, the tab stays, TVX opens next to it, and the song comes from the page's Media Session metadata. ⏯ from TVX toggles the page's media element or, for players that keep theirs out of the page (Spotify), presses their own Play/Pause button. A video starting with sound in another tab pauses it, and at most one music tab is kept.
- **Sleep timer:** `chrome.alarms` in the extension, so it keeps counting while you watch something; at the end every tab's media is paused, TVX opens on `#sleep` (a black screen) and the extension stops keeping the display on, so ChromeOS can switch it off. Without the extension it only runs while TVX is on screen.
- **Keep screen on:** ChromeOS switches the display off after a few idle minutes, and only the Chromebook's own keyboard and touchpad count as activity, not the phone remote (playing video keeps it on, but browsing TVX or an app with the phone doesn't). So while TVX is in use the extension holds `chrome.power.requestKeepAwake('display')`, re-asserted every minute. It lets go when the sleep timer ends (until a button wakes the TV) and when *Settings → Keep screen on* is off.

### HTTPS for phones (one-tap voice on any network)

Browsers only allow the microphone (and installing a page as an app) on secure origins. A certificate from a public authority needs a domain name, and TVX only has an IP that changes between networks. The old workaround, Chrome's `unsafely-treat-insecure-origin-as-secure` flag, names one exact address, so it broke on every new network. Instead, `server.py` is its own small certificate authority:

- **Made once** with `openssl` on first start and kept in `~/.config/tvx/tls/` (outside `~/tvx`, so deploys never replace it; the private keys are only readable by you). Without `openssl`, HTTPS is simply off and the log says so.
- **Limited by name constraints** (a critical X.509 extension) to home-network addresses: `10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`, plus the impossible name `tvx.invalid`. So even installed on a phone it can't vouch for any website or public address. OpenSSL refuses a certificate it signs for `www.google.com` or `8.8.8.8` ("permitted subtree violation"), and Chrome enforces the same rule.
- **A fresh certificate per network:** when a phone reaches TVX at an address the current certificate doesn't cover (its `http://` request shows which one), TVX signs a new one (397 days, with the 12 most recent addresses) and swaps it in for new connections without restarting.
- **The QR code stays `http://`**, so it works on any phone. On every load, the remote asks the server for the HTTPS port and quietly tries `https://<same address>:8443`. That only succeeds if the phone trusts the TVX certificate (and port 8443 is forwarded); then it moves there, keeping any link shared to it. Phones without the certificate never notice.
- Failed handshakes from phones that haven't installed it are expected and kept out of the log.

Options: `--https-port 8443` (or `TVX_HTTPS_PORT`), `--https-port 0` turns HTTPS off, `TVX_TLS_DIR` moves the certificate folder. To start over, delete `~/.config/tvx/tls` on the Chromebook and install the new certificate on the phone (remove the old one under *Trusted credentials → User*).

### The phone's address

Nothing in TVX contains an IP address. Every time the TV page loads, the network comes back (`online`), or TVX returns from an app, `app.js` works out where phones can reach it and the QR code is drawn from that, in the browser:

1. **TVX opened at a real address** (`http://<chromebook-ip>:8000`): that same address.
2. **TVX opened at `localhost`** (the normal case on the Chromebook):
   - a `--public-host` / `TVX_PUBLIC_HOST` given to the server on purpose (optional; `deploy.sh` no longer sets one);
   - else the Chromebook's Wi-Fi or hotspot address from **TVX Companion**. ChromeOS doesn't give extensions its network list (`chrome.system.network` is for Chrome Apps only), but WebRTC does: in an extension's own pages Chrome lists the device's real addresses as ICE candidates (web pages only get random `.local` names). So a hidden offscreen page opens a WebRTC connection to nowhere (no STUN server, nothing sent), reads the addresses, skips loopback, link-local and ChromeOS-internal ones, prefers home-network ranges, and closes. It's checked when TVX loads, when it says the network came back, and every 5 minutes;
   - else `GET /api/remote-info` → `{"url","ip","port","source"}`: the server's own address on the network (the interface its default route uses). That works when the server runs on a normal computer, but not on the Chromebook, where it runs in the Linux container and only has ChromeOS's internal `100.115.92.x` address, which phones can't reach, so it's never offered. As a last resort, the server offers the address phones on the Wi-Fi used to reach it in the last 10 minutes.
3. **Nothing found:** no address and no QR code, rather than a wrong one.

### Sound and play on newer sites (Chrome's autoplay rule)

Chrome only lets a page unmute a video, or start one with sound, after a real tap, click or key press on that page. Sites you use a lot are exempt (that's why YouTube always worked). Presses from the phone remote are synthetic, so on a newer site like JioHotstar play was refused (`NotAllowedError`) and unmuting paused the video (*"Unmuting failed and the element was paused instead because the user didn't interact with the document before"*). Chrome's *Sound: Allow* site setting doesn't change that (tested).

So the first time a remote press that needs sound (OK, ⏯, ⏩/⏪, volume, the phone's Now playing controls, a voice command) reaches a page with video or audio that hasn't been unlocked, TVX Companion gives that page one real key press through Chrome's debugging interface (`chrome.debugger`, `Input.dispatchKeyEvent`). It uses **F24**, a key no keyboard has and no site listens to; Chrome ignores Shift and other modifier keys for this (also tested). That unlocks the page for as long as it's open, and the press then goes through. Chrome shows *"TVX Companion started debugging this browser"* for a moment while it does this: once per page load, which on apps like JioHotstar, YouTube and Netflix means once per session.

### Now playing on the phone

`content.js` in each tab reports what it's playing whenever something starts, pauses, seeks, changes speed or ends, and every 4 s while playing: title, artist and picture from the page's Media Session (YouTube, Spotify and YouTube Music set it), YouTube thumbnails and oEmbed titles where there's none (the TV app), position and length, and which controls exist: the site's own Next/Previous buttons, YouTube's CC button or the video's text tracks, and whether seeking and speed are safe (not on Netflix, whose player breaks if the time is changed directly). Muted previews never count. `background.js` passes on the one that matters, the app on screen or else the music left playing, and TVX's own player reports itself the same way. The phone runs the clock on between updates, moves the bar at once when you drag it, and sends commands back to exactly that tab.

### On this device

`server.py` looks for video and music files in the Linux home folder (`~`, `~/Videos`, `~/Music`, …), `/mnt/chromeos/MyFiles` (ChromeOS folders shared with Linux) and each USB drive under `/mnt/chromeos/removable`, skipping hidden and developer folders, at most 4 levels deep and 3000 folders per drive; the newest 400 are listed. Each file gets a short id (a hash of its path), and only ids from that list can be played, so no other path on the Chromebook can be requested. Files are streamed in 256 KB chunks with `Range` support (seeking, and Chrome reading an MP4's index from the end) and never loaded into memory whole. Both routes only answer requests from `localhost`: the TV's own Chrome reaches the container as `127.0.0.1`, while phones on the Wi-Fi come in through ChromeOS port forwarding and get `403`. Add more folders with `python3 server.py --media /path/to/folder`.

### Touchpad

Swipe mode turns every 56 px of finger travel into one arrow press, so a long swipe moves several steps and a short flick (24 px+) still counts once; a tap under 300 ms and 12 px is OK. Mouse mode adds up finger movement with acceleration (slow drags stay precise) and sends it at most every 30 ms, holding it back (still adding up) while the connection is busy, so the pointer never lags behind a backlog. Inside apps the extension draws the pointer and, on a tap, sends the element under it `pointerdown`/`mousedown`/`mouseup`/`click` and focuses it, so the phone keyboard then types into a text box you clicked; two fingers scroll the scrollable box under the pointer, else the page.

### TV details that matter

- **Back never leaves the home screen:** TVX keeps one extra history entry; the browser/Chromebook Back key lands below it, TVX runs its own Back step and restores the entry (added after the first interaction, because Chrome skips entries pushed without one).
- **Cache-busting per deploy** plus `no-cache` revalidation: the TV can't run a stale stylesheet next to new code.
- **Cards are `<button>`s, not links**, so Chrome never shows a URL bubble in the corner of the TV.
- Boot splash only on the first open of a session, not every time you come back from an app.

### How it was tested

Everything was driven end to end in real Chromium with Playwright: an emulated Android phone, the TV page and the unpacked extension talking through the real server on the Chromebook. That covered navigation, search, launching and Back, the remote (latency, hold-to-repeat, typing), voice commands (with a simulated speech engine), settings, custom apps, screensaver, weather (stubbed API), QR, PWA and TV mode. A DevTools connection to the extension's worker confirmed that it logs zero errors through a server restart and a 25 s outage. In-app navigation was tested on stand-in pages shaped like YouTube and Netflix, not the live sites.

The second round of features was tested the same way, in four suites:

- **Phone remote:** swipes (a long swipe = 2 presses, a flick = 1, a tap = OK), Mouse moves and clicks, the mode being remembered, *Send link* (with `https://` added to `youtu.be/…`, text that isn't a link refused) and the Share menu (`?text=Watch this! https://…` → just the link), including a link shared before the TV connected.
- **TV + extension:** links from the phone (YouTube → watch page from the right second, full screen; `javascript:` refused), Continue watching (remembered after 20 s with the oEmbed title, shown as a row with progress, resumed at the right second, cleared from Settings), the touchpad pointer (moves, clicks a button, focuses a text box the phone then types into, scrolls), the sleep timer (by voice inside a video without leaving it, the 1-minute warning, the black screen, waking, Settings steps, the pill, cancelling by voice), *On this device* (listed newest first, songs and a video play, the next song in the folder follows, ⏯/Back/Home, no screensaver while playing) and the YouTube tile and voice search opening the TV app.
- **Now playing:** music keeps playing after Home in its own tab, the card shows title/artist/app, ⏯ from the home screen pauses and plays it, a video starting pauses it, OK returns to it, and Home from paused music closes it, leaving one tab.
- **The real YouTube TV app** (live site, extension only): it's served the TV app, phone arrows and OK work through its first-run screen, phone typing and Enter search it and land on the first result, the video plays after its ads were skipped automatically, ⏯ ⏩ 🔉 work, Continue watching records it with the real title, Back walks back to TVX, and the TV identity is dropped when the tab leaves.

- **Now playing panel:** a YouTube-like page playing on the TV appears on a phone within a second, with title, artist, app and running time; dragging the bar to the middle jumps the video to 1:30; ⏯ pauses and plays; ⏭ presses the page's Next button; CC turns subtitles on (and the chip lights up); speed goes to 1.25×; the panel goes away when Home closes the video. TVX's player (a song, ⏭ to the next one in the folder) and music left playing in the background (⏭ skips in Spotify, ⏯ pauses it) were checked too.
- **Phone address and HTTPS:** the QR code was decoded from screenshots (not just read from the page) for TVX opened at `localhost` with and without the extension, at the Chromebook's IP, after a simulated network switch and after Ctrl+R. The certificates were checked with Python's strict TLS verification: trusted at the signed address, refused at other addresses, refused without the TVX certificate, and refused for `www.google.com`/`8.8.8.8` by the name constraints. A phone without the certificate stays on `http://` and gets the setup guide; a phone that trusts it moves to `https://…:8443` by itself, connects over a secure WebSocket, gets its shared link through exactly once, and registers the service worker needed for *Install app*.

The server's media routes were also checked on the Chromebook itself: answered for the TV, `403` from another device on the Wi-Fi. The test scripts aren't part of this repo yet.

## Customising

**Add an app:** easiest is *Settings → Add an app* on the TV (type the name and website on your phone). To make it permanent for everyone, add a line to `APPS` at the top of `app.js`:

```js
{ id: 'sonyliv', name: 'SonyLIV', url: 'https://www.sonyliv.com', color: '#5a2d82',
  badge: 'SonyLIV', desc: 'Sports, movies and shows', tags: ['sports'] },
```

`logo: 'icons/name.svg'` shows a white SVG logo instead of the text `badge`.

**Add a row:** push a section to `SECTIONS` (`type: 'apps'`), or create one from a module, like *Continue watching* does:

```js
const row = TVX.makeShelf({ id: 'mine', title: 'My row', order: 30 });   // below Apps (0), Continue (10), On this device (20)
row.setItems([{ id: 'x1', name: 'Title', url: 'https://…', media: true, image: 'https://…/thumb.jpg', meta: 'Site · 12 min left', progress: 0.4 }]);
```

Items with `media: true` become picture cards; give one `action(item)` to run code instead of opening `url`.

**Write a module:** a file in `modules/` that calls `TVX.registerModule({ id, init(tvx) { … } })`, loaded after `app.js`. Useful hooks: `tvx.on('focus' | 'launch' | 'remote' | 'minute' | 'weather' | 'settings-changed' | 'companion', fn)`, `tvx.onBack(fn)`, `tvx.interceptKey(fn)`, `tvx.toast(text)`, `tvx.launch(url)`, `tvx.webSearch(engine, q)`, `tvx.prefs` / `tvx.savePrefs()`, `tvx.companion.send(cmd)` (talk to the extension).

**More media folders:** `python3 server.py --media /path/to/folder` (repeatable), or add them to `MEDIA_DIRS` in `server.py`.

## Project structure

```
├── index.html              TV home screen (top bar, spotlight, shelves, overlays)
├── style.css               10-foot dark theme; one font-size line scales the whole UI
├── app.js                  core: config, render, clock, search, spatial nav, launch, remote receiver
├── modules/
│   ├── settings.js         side panel: TV mode, clock, screensaver, sleep timer, YouTube, weather, add/remove apps
│   ├── weather.js          Open-Meteo weather, date/weather line
│   ├── screensaver.js      ambient drifting clock
│   ├── sleep.js            sleep timer, pill under the clock, black "Good night" screen
│   ├── voice.js            voice panel + command parser
│   ├── connect.js          QR code card and panel
│   ├── tvmode.js           full screen, hidden cursor
│   ├── continue.js         Continue watching row
│   ├── media.js            On this device row + full-screen player
│   └── nowplaying.js       Now playing card for music left playing
├── remote/                 phone remote: buttons/touchpad, Send link, share target (index.html, remote.css, remote.js, manifest)
├── extension/              TVX Companion (Manifest V3)
│   ├── background.js       remote relay, Home/Back, Send to TV, Now playing, sleep timer, YouTube TV rules
│   ├── content.js          in-app remote: focus ring, video, ads, touchpad pointer, YouTube TV keys
│   ├── watch.js            Continue watching recorder
│   ├── bridge.js           talks to the TVX page
│   ├── offscreen.html/.js  finds the Chromebook's Wi-Fi address (WebRTC)
│   ├── tv-ua.js, rules.json   YouTube's TV app (TV identity on youtube.com/tv only)
│   └── content.css         ring, on-screen labels, pointer
├── server.py               static files + WebSocket relay + media streaming + HTTPS for phones, standard library only (+ openssl command)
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
- **TV apps for JioHotstar, Netflix and Prime Video:** only YouTube offers a TV interface in the browser (`youtube.com/tv`). The others' TV apps are native Android TV, Tizen and webOS apps, not web pages: JioHotstar gives a TV the same page as a desktop, and Prime Video's `/tv` is an advert for its apps (checked). Their Android phone apps from the Play Store can run on a Chromebook, but the phone remote and the extension can't control Android apps, so TVX uses their websites.
- **In-app navigation is generic.** It's tuned for YouTube's and Netflix's card layouts and works on most sites, but some players have their own controls; Netflix seeking goes through its own keyboard shortcuts.
- **YouTube's TV app relies on YouTube treating Chrome as a TV.** It works today; if YouTube changes how it recognises TVs, switch to *Settings → YouTube → Website*. It also won't open a link to one specific video, so videos sent from the phone and *Continue watching* open on regular YouTube (full screen) instead. In the TV app, *Continue watching* knows the video but resumes it on regular YouTube too.
- **Casting from the YouTube phone app** (*Watch on TV*) isn't set up; YouTube's TV app has *Settings → Link with TV code* for that, untested here. *Send link* works for any app's links.
- **The Share menu needs the remote installed as an app**, which Android Chrome only does over HTTPS (the TVX certificate, Setup step 6). An installed app remembers the address it was installed from, so on a network where the Chromebook gets a different IP, scan the QR code again (and reinstall if you want the Share menu there). Reserving the Chromebook's IP in your home router avoids this. *Send link* (paste) always works.
- **Installing the TVX certificate** makes Android show a *Network may be monitored* notice. That's Android's standard text for any user-installed certificate; this one can only vouch for home-network addresses (see [HTTPS for phones](#https-for-phones-one-tap-voice-on-any-network)).
- **Continue watching** only knows what's watched in this Chrome with the extension; Netflix and others show the title without a picture (they don't publish one in the page) and resume from their own saved position.
- **On this device has no thumbnails** and can only play what Chrome can decode (MP4/H.264, WebM, MP3, AAC, Opus, FLAC, WAV; not AVI, WMV or most MKVs with AC3/DTS sound).
- **Sleep turns the screen black, not the TV off.** At the end of the timer TVX lets go of the display, ChromeOS switches it off after its own idle time (*Settings → Device → Power*), and most TVs then go to standby when the signal stops.
- **Not tested on a real TV over HDMI yet.** The layout was checked at 1080p in Chromium; the HDMI-specific parts (mirroring, sound, overscan) are ChromeOS settings, listed under [On the TV (HDMI)](#on-the-tv-hdmi).
- **On the Chromebook, the phone address at `localhost` comes from TVX Companion** (the Linux side can't see the Wi-Fi). Without the extension, TVX shows it only after a phone has connected in the last 10 minutes, or if you open TVX at `http://<chromebook-ip>:8000`.
- The server needs the Chromebook's Linux to be running (open the Terminal once after a reboot if Linux doesn't start on its own).
- One-tap voice needs the TVX certificate on the phone, once (see Setup step 6); keyboard dictation works without it. iPhones would need the certificate trusted under *Settings → General → About → Certificate Trust Settings* too (not tested).

## Credits

- Brand logos from [Simple Icons](https://simpleicons.org) (CC0), recoloured white. The logos are trademarks of their owners and are used only as launcher shortcuts.
- QR codes by [qrcode-generator](https://github.com/kazuhikoarase/qrcode-generator) by Kazuhiko Arase (MIT). *QR Code* is a registered trademark of DENSO WAVE.
- Weather data by [Open-Meteo.com](https://open-meteo.com/) (CC BY 4.0).

## License

TVX is released under the [MIT License](LICENSE). Third-party parts keep their own licences: the brand logos (Simple Icons, CC0; the logos themselves are trademarks of their owners), `vendor/qrcode.js` (MIT) and Open-Meteo weather data (CC BY 4.0).
