/*
 * "Install this app" button and home-screen help. Plain JavaScript on purpose: it works with any frontend and does not touch your React code.
 *
 *  - Android, Chrome, Edge and desktop: when the browser offers an install, an "Install app" button is shown; a tap installs the icon.
 *  - iPhone and iPad (Safari has no install button): a "Add to Home Screen" button opens three steps.
 *  - Already installed (opened from the icon): nothing is shown.
 *
 * In an app built on the platform's AppShell it waits its turn with the other floating things (src/platform/attention.ts): never on the
 * first visit, only one floating thing at a time, and "Not now" keeps it away for 30 days. Place <InstallOffer> in a page to offer the
 * install there instead; give your own install button the attribute data-class-install and this one stays away. Without AppShell it shows
 * as soon as the browser offers the install. Colours come from the app's theme (--ui-accent), grey when there is none.
 *
 * It caches nothing and asks for no permission. Remove the <script src="/install.js"> line in index.html to turn it off.
 */
(function () {
  var installed = (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) || window.navigator.standalone === true;
  var isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent) && !window.MSStream;
  var state = installed ? 'installed' : isIOS ? 'ios' : 'none';
  var deferred = null;

  function changed() {
    try { window.dispatchEvent(new Event('class-install-change')); } catch (e) { /* very old browser */ }
  }
  // <InstallOffer> uses this to install from inside the page
  window.classInstall = {
    state: function () { return state; },
    install: function () {
      if (state !== 'prompt' || !deferred) return Promise.resolve(state === 'ios' ? 'ios' : 'unavailable');
      var event = deferred;
      event.prompt();
      return event.userChoice.then(function (choice) {
        deferred = null;
        state = choice && choice.outcome === 'accepted' ? 'installed' : 'none';
        changed();
        done();
        return choice ? choice.outcome : 'dismissed';
      });
    },
  };
  if (installed) return; // opened from the icon: nothing to offer

  var style = document.createElement('style');
  style.textContent =
    '.install-bar{position:fixed;right:12px;bottom:12px;z-index:9999;display:flex;flex-wrap:wrap;justify-content:flex-end;align-items:center;gap:8px;max-width:calc(100vw - 24px);font:14px system-ui,sans-serif}' +
    '.install-bar[hidden]{display:none}' +
    '.install-bar button{min-height:44px;border-radius:999px;padding:10px 16px;font:inherit;cursor:pointer;box-shadow:0 2px 8px rgba(0,0,0,.2)}' +
    '.install-bar .install-go{background:var(--ui-accent,#4b5563);color:var(--ui-accent-text,#fff);border:1px solid var(--ui-accent,#4b5563)}' +
    '.install-bar .install-later{background:var(--ui-surface,#fff);color:var(--ui-text,#18181b);border:1px solid var(--ui-border,#d4d4d8)}' +
    '.install-bar button:focus-visible{outline:3px solid var(--ui-focus,#18181b);outline-offset:2px}' +
    '.install-panel{flex-basis:100%;max-width:280px;margin-left:auto;background:var(--ui-surface,#fff);color:var(--ui-text,#18181b);border:1px solid var(--ui-border,#d4d4d8);border-radius:12px;padding:12px 14px;box-shadow:0 2px 12px rgba(0,0,0,.2)}' +
    '.install-panel[hidden]{display:none}' +
    '.install-panel ol{margin:6px 0 0 18px;padding:0}' +
    '@media (prefers-reduced-motion:no-preference){.install-bar:not([hidden]){animation:install-in .2s ease-out}}' +
    '@keyframes install-in{from{opacity:0;transform:translateY(8px)}to{opacity:1;transform:none}}';
  document.head.appendChild(style);

  var bar = document.createElement('div');
  bar.className = 'install-bar';
  bar.setAttribute('data-attention', 'install'); // this copy asks the attention manager for its turn itself
  bar.hidden = true;
  var later = document.createElement('button');
  later.type = 'button';
  later.className = 'install-later';
  later.textContent = 'Not now';
  var button = document.createElement('button');
  button.type = 'button';
  button.className = 'install-go';
  button.textContent = isIOS ? 'Add to Home Screen' : 'Install app'; // the visible text is the button's name (no aria-label that says something else)
  bar.appendChild(later);
  bar.appendChild(button);
  document.body.appendChild(bar);

  var panel = null;
  function closeSteps() {
    if (panel) panel.hidden = true;
    if (isIOS) button.setAttribute('aria-expanded', 'false');
  }
  function showIOSSteps() {
    if (!panel) {
      panel = document.createElement('div');
      panel.className = 'install-panel';
      var title = document.createElement('strong');
      title.textContent = 'Add this app to your home screen';
      var steps = document.createElement('ol');
      ['Tap the Share button at the bottom of Safari (the square with an arrow).', 'Scroll down and tap "Add to Home Screen".', 'Tap "Add". The icon opens the app full screen.'].forEach(function (text) {
        var li = document.createElement('li');
        li.textContent = text;
        steps.appendChild(li);
      });
      panel.appendChild(title);
      panel.appendChild(steps);
      panel.hidden = true;
      bar.appendChild(panel);
    }
    panel.hidden = !panel.hidden;
    button.setAttribute('aria-expanded', panel.hidden ? 'false' : 'true');
  }

  function manager() { return window.classAttention && window.classAttention.version === 1 ? window.classAttention : null; }
  // The manager comes with the app's own code, which runs after this script: decide once the page has loaded.
  function whenLoaded(fn) {
    if (document.readyState === 'complete') fn();
    else window.addEventListener('load', fn);
  }
  function offer() {
    whenLoaded(function () {
      if (state !== 'prompt' && state !== 'ios') return;
      var m = manager();
      if (m) m.request('install', { show: function () { bar.hidden = false; }, hide: function () { bar.hidden = true; closeSteps(); } });
      else bar.hidden = false;
    });
  }
  function done() {
    var m = manager();
    if (m) m.release('install');
    bar.hidden = true;
  }

  later.addEventListener('click', function () {
    var m = manager();
    if (m) m.notNow('install'); // remembered for 30 days on this device
    bar.hidden = true;
  });

  if (isIOS) {
    button.addEventListener('click', showIOSSteps);
    button.setAttribute('aria-expanded', 'false');
    offer();
    return;
  }

  // Android, Chrome, Edge and desktop: the browser offers the install once the page is ready
  window.addEventListener('beforeinstallprompt', function (event) {
    event.preventDefault();
    deferred = event;
    state = 'prompt';
    changed();
    offer();
  });
  button.addEventListener('click', function () {
    if (!deferred) return;
    deferred.prompt();
    deferred.userChoice.finally(function () {
      deferred = null;
      state = 'none';
      changed();
      done();
    });
  });
  window.addEventListener('appinstalled', function () {
    deferred = null;
    state = 'installed';
    changed();
    done();
  });
})();
