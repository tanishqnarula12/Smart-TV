/* =========================================================================
   TVX module: Voice
   -------------------------------------------------------------------------
   Shows what you say into the phone remote's mic live on the TV, then runs
   it as a command. Messages arrive from the remote as
     {"t":"voice","s":"listening"|"partial"|"final"|"cancel"|"error","v":"text"}
   and, from the TVX Companion extension, as TVX opened with #voice=<text>.

   Understood phrases (case and punctuation don't matter):
     "open Netflix" / "launch prime" / just "Hotstar"    -> open that app
     "lofi beats on YouTube" / "search cats on YouTube"   -> YouTube search
     "play Arijit Singh" / "watch cricket highlights"     -> YouTube search
     "play Arijit Singh on Spotify"                       -> Spotify search
     "search weather tomorrow" / "google ..."             -> Google search
     "home" / "go back" / "settings" / "screensaver"
     "sleep in 30 minutes" / "sleep timer one hour" / "cancel the sleep timer"
     "continue watching"                                  -> that row
     anything else -> filters your apps, or searches Google if none match
   Add your own phrases to COMMANDS below.
   ========================================================================= */
(() => {
  'use strict';
  const norm = (s) => s.toLowerCase().replace(/[^a-z0-9]/g, '');

  TVX.registerModule({
    id: 'voice',
    init(tvx) {
      /* ---- Finding apps by spoken name ---- */
      function findApp(spoken) {
        const n = norm(spoken);
        if (!n) return null;
        const apps = tvx.apps;
        return apps.find((a) => norm(a.name) === n || a.id === n)
          || apps.find((a) => norm(a.name).startsWith(n) || n.startsWith(norm(a.name)))
          || apps.find((a) => norm(a.name).includes(n) || (a.tags || []).some((t) => norm(t) === n))
          || null;
      }

      const SITE_SEARCH = {
        youtube: (q) => tvx.webSearch('youtube', q),
        google: (q) => tvx.webSearch('google', q),
        spotify: (q) => tvx.launch('https://open.spotify.com/search/' + encodeURIComponent(q)),
        netflix: (q) => tvx.launch('https://www.netflix.com/search?q=' + encodeURIComponent(q)),
      };
      const SITE_NAMES = { youtube: 'YouTube', google: 'Google', spotify: 'Spotify', netflix: 'Netflix' };

      /* Each command: a pattern and what to do. The first match wins.
         `run` returns the message to show on screen. */
      // "30", "thirty", "an", "half an" -> a number (minutes or hours, see sleepFor)
      const WORDS = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, ten: 10, fifteen: 15, twenty: 20, thirty: 30, forty: 40, 'forty five': 45, sixty: 60, ninety: 90 };
      function sleepFor(m) {
        const n = /^half/.test(m[1]) ? 0.5 : /^\d+$/.test(m[1]) ? Number(m[1]) : WORDS[m[1]];
        if (!n || !tvx.sleep) return 'Sorry, I didn’t catch how long';
        const minutes = Math.min(600, Math.max(1, Math.round(/^h/.test(m[2]) ? n * 60 : n)));
        tvx.sleep.set(minutes);
        return `Sleeping in ${minutes} min`;
      }

      const COMMANDS = [
        [/^(cancel|stop|turn off|remove|clear)( the)? sleep( timer)?$|^sleep timer off$/, () => { tvx.sleep?.cancel(); return 'Sleep timer off'; }],
        [/^(?:set )?(?:a |the )?sleep(?: timer)?(?: (?:in|for|after))? (half an?|\d+|[a-z]+(?: five)?) ?(minutes?|mins?|hours?|hrs?)$/, sleepFor],
        [/^(show )?continue watching$/, () => {
          const card = document.querySelector('[data-section="continue"]:not([hidden]) .card');
          if (!card) return 'Nothing to continue yet';
          tvx.focus(card);
          return 'Continue watching';
        }],
        [/^(go )?(to )?home( screen)?$/, () => { tvx.goHome(); return 'Home'; }],
        [/^(go )?back$/, () => { tvx.back(); return 'Back'; }],
        [/^(open )?settings$/, () => { tvx.emit('settings:open'); return 'Settings'; }],
        [/^(connect|pair|add)( a| my)? (phone|remote|mobile)$/, () => { tvx.emit('connect:open'); return 'Connect a phone'; }],
        [/^(start )?(the )?(screen ?saver|ambient mode)$|^(go to )?sleep$/, () => { setTimeout(() => tvx.emit('screensaver:start'), 900); return 'Screensaver'; }],
        [/^(?:search(?: for)?|find|look up)\s+(.+?)\s+on\s+(youtube|google|spotify|netflix)$/, (m) => siteSearch(m[2], m[1])],
        [/^(?:play|watch|listen to)\s+(.+?)\s+on\s+(youtube|spotify|netflix)$/, (m) => siteSearch(m[2], m[1])],
        [/^(.+?)\s+on\s+(youtube|google|spotify|netflix)$/, (m) => siteSearch(m[2], m[1])],
        [/^(?:open|launch|start|go to|switch to|show)\s+(.+)$/, (m) => openOrSearch(m[1])],
        [/^(?:play|watch)\s+(.+)$/, (m) => siteSearch('youtube', m[1])],
        [/^(?:search(?: for)?|google|look up|find)\s+(.+)$/, (m) => siteSearch('google', m[1])],
      ];

      function siteSearch(site, q) {
        SITE_SEARCH[site](q);
        return `Searching ${SITE_NAMES[site]} for “${q}”`;
      }

      function openOrSearch(name) {
        const app = findApp(name);
        if (app) { tvx.launchApp(app.id); return `Opening ${app.name}`; }
        return siteSearch('google', name);
      }

      function run(text) {
        const t = text.trim().toLowerCase().replace(/[.,!?]+$/g, '').replace(/\s+/g, ' ');
        if (!t) return '';
        for (const [re, fn] of COMMANDS) {
          const m = t.match(re);
          if (m) return fn(m);
        }
        const app = findApp(t);
        if (app) { tvx.launchApp(app.id); return `Opening ${app.name}`; }
        // Otherwise: show matching apps if any, else search the web.
        const anyMatch = tvx.apps.some((a) => [a.name, a.id, ...(a.tags || [])].join(' ').toLowerCase().includes(t));
        if (anyMatch) { tvx.search(text.trim()); return `Apps matching “${text.trim()}”`; }
        return siteSearch('google', text.trim());
      }

      /* ---- On-screen panel ---- */
      const panel = document.createElement('div');
      panel.className = 'voice';
      panel.hidden = true;
      panel.innerHTML = `
        <div class="voice-mic"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21"/></svg></div>
        <div class="voice-body">
          <p class="voice-text">Listening…</p>
          <p class="voice-hint">Try “open Netflix”, “lofi beats on YouTube” or “play Arijit Singh”</p>
        </div>`;
      tvx.overlays.appendChild(panel);
      const textEl = panel.querySelector('.voice-text');
      const hintEl = panel.querySelector('.voice-hint');
      let hideTimer = 0;

      function show(text, state, hint) {
        clearTimeout(hideTimer);
        document.querySelector('.toast')?.classList.remove('is-on');   // don't stack under a toast
        textEl.textContent = text;
        hintEl.textContent = hint ?? hintEl.textContent;
        panel.dataset.state = state;
        if (panel.hidden) {
          panel.hidden = false;
          void panel.offsetWidth;
        }
        panel.classList.add('is-on');
      }
      function hide(delay = 0) {
        clearTimeout(hideTimer);
        hideTimer = setTimeout(() => {
          panel.classList.remove('is-on');
          hideTimer = setTimeout(() => { panel.hidden = true; }, 300);
        }, delay);
      }

      function finish(text) {
        show(`“${text}”`, 'done', '');
        setTimeout(() => {
          const result = run(text);
          if (result) show(result, 'done', '');
          // If the command opened a panel (Settings, QR), get out of its way.
          hide(document.querySelector('.sheet.is-open') ? 150 : 1300);
        }, 380);
      }

      tvx.on('remote', (m) => {
        if (m.t !== 'voice') return;
        switch (m.s) {
          case 'listening': show('Listening…', 'listening', 'Try “open Netflix”, “lofi beats on YouTube” or “play Arijit Singh”'); break;
          case 'partial':   show(m.v || 'Listening…', 'listening'); break;
          case 'final':     if (m.v) finish(String(m.v)); else hide(); break;
          case 'error':     show(m.v || 'Didn’t catch that', 'error', ''); hide(1600); break;
          case 'cancel':    hide(); break;
        }
      });

      // Spoken inside an app: the extension reopens TVX with #voice=<text>.
      const fromHash = () => {
        if (!location.hash.startsWith('#voice=')) return;
        const text = decodeURIComponent(location.hash.slice(7));
        history.replaceState(history.state, '', location.pathname + location.search);
        setTimeout(() => finish(text), 500);
      };
      addEventListener('hashchange', fromHash);
      fromHash();

      tvx.voice = { run };
    },
  });
})();
