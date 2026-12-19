// Embed mode: the new portal (web/app/, docs/PORTAL_APP.md) shows some classic screens inside a same-origin frame while they wait for their
// own new screen. With ?embed=<what> the page hides its own header, tabs and summary tiles, follows the portal's theme (?theme=light|dark),
// and tells the portal how tall it is so the frame grows with it. Without ?embed nothing changes. Pure page code; no data of its own.

/** { what, id, section, theme } from the address, or null when the page is not embedded. */
export function embedMode(search = location.search) {
  const params = new URLSearchParams(search);
  const what = params.get('embed');
  if (!what || !/^[\w,-]{1,80}$/.test(what)) return null;
  const theme = params.get('theme');
  return { what, id: params.get('id') || '', section: params.get('section') || '', theme: theme === 'light' || theme === 'dark' ? theme : '' };
}

/** Switch the page into embed mode: hide the chrome, take the theme, report the height to the portal (same origin only). */
export function startEmbed(mode) {
  if (!mode) return;
  document.body.classList.add('embed');
  if (mode.what === 'drawer') document.body.classList.add('embed-drawer');
  if (mode.theme) document.documentElement.dataset.theme = mode.theme;
  if (window.parent === window) return;
  const send = () => window.parent.postMessage({ type: 'portal-embed-height', height: Math.ceil(document.documentElement.scrollHeight) }, location.origin);
  new ResizeObserver(send).observe(document.body);
  send();
}

/** Tell the portal the embedded screen asked to close (a drawer's close button). */
export function closeEmbed() {
  if (window.parent !== window) window.parent.postMessage({ type: 'portal-embed-close' }, location.origin);
}

/** Tell the portal something changed (a request answered), so its own numbers refresh. */
export function embedChanged() {
  if (window.parent !== window) window.parent.postMessage({ type: 'portal-embed-changed' }, location.origin);
}

/** Tell the portal the session ended (a 401), so it shows its own sign-in; the classic sign-in form never shows inside the portal. */
export function embedSignedOut() {
  if (window.parent !== window) window.parent.postMessage({ type: 'portal-embed-signed-out' }, location.origin);
}
