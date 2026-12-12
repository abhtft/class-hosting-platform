/*
 * "A new version is ready" bar. Plain JavaScript on purpose: it works with any frontend and does not touch your React code.
 *
 * Every build writes /version.json ({ "version": "...", "minVersion": "..." }). The page knows the version it was built with (a
 * <meta name="app-version"> line; without it the first answer of /version.json counts). When the visitor comes back to the app (or the page
 * is visible and 30 minutes passed), this script asks /version.json again. A different version shows a small bar: "A new version is ready.
 * Refresh". A tap reloads. Nothing is reloaded by itself, so a half-filled form is never lost.
 *
 * Emergency switch: when the file's minVersion is higher than the running version, a full-screen "This app was updated" notice with one
 * button replaces the bar (deploy with FORCE_REFRESH=1 to set it). Versions are build times (YYYYMMDDHHMMSS), so they compare as text.
 *
 * It stores nothing, caches nothing (the check is sent with cache: 'no-store') and asks for no permission.
 * Remove the <script src="/app-update.js"> line from index.html (or the appUpdate() plugin in vite.config.ts) to turn it off.
 */
(function () {
  var MIN_GAP = 30 * 60 * 1000;
  var meta = document.querySelector('meta[name="app-version"]');
  var running = meta ? meta.getAttribute('content') || '' : '';
  var lastCheck = 0;
  var shown = false;

  function el(tag, css, text) {
    var node = document.createElement(tag);
    if (css) node.style.cssText = css;
    if (text) node.textContent = text;
    return node;
  }

  function show(forced) {
    if (shown && !forced) return;
    shown = true;
    var old = document.getElementById('app-update-bar');
    if (old) old.remove();
    var bar = el('div', forced
      ? 'position:fixed;inset:0;z-index:2147483647;background:rgba(15,23,42,.92);color:#fff;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:16px;font:16px system-ui,sans-serif;text-align:center;padding:24px'
      : 'position:fixed;left:12px;bottom:12px;z-index:9998;background:#111827;color:#fff;display:flex;align-items:center;gap:12px;border-radius:12px;padding:10px 14px;font:14px system-ui,sans-serif;box-shadow:0 2px 12px rgba(0,0,0,.3)');
    bar.id = 'app-update-bar';
    bar.setAttribute('role', forced ? 'alertdialog' : 'status');
    bar.appendChild(el('span', '', forced ? 'This app was updated. Tap to continue.' : 'A new version is ready.'));
    var button = el('button', 'background:#2563eb;color:#fff;border:0;border-radius:999px;padding:10px 16px;font:inherit;cursor:pointer;min-height:44px', forced ? 'Continue' : 'Refresh');
    button.type = 'button';
    button.addEventListener('click', function () { window.location.reload(); });
    bar.appendChild(button);
    document.body.appendChild(bar);
  }

  function check() {
    lastCheck = Date.now();
    fetch('/version.json', { cache: 'no-store', credentials: 'omit' })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (info) {
        if (!info || typeof info.version !== 'string') return;
        if (!running) { running = info.version; return; } // no meta line: the first answer is the version this page runs
        if (typeof info.minVersion === 'string' && info.minVersion && running < info.minVersion) show(true);
        else if (info.version !== running) show(false);
      })
      .catch(function () { /* offline or a server hiccup: try again at the next return */ });
  }

  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'visible' && Date.now() - lastCheck >= MIN_GAP) check();
  });
  check();
})();
