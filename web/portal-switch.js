// index.html, teacher.html and student.html only pass on to the new portal (docs/PORTAL_APP.md, "Classic pages"): the classic pages are
// retired. Loaded first in the head, before anything draws; the page is hidden while it moves.
// - A Google sign-in return (?code or ?error on student.html, for the owner, an admin or a user) goes on to the new portal, which finishes it
//   (#/signin), or says why it could not (a return with no sign-in started in this tab). Google's return address stays /student.html, so no sign-in setting changes.
// - An old link to the owner's user view (student.html?preview=1) opens the new portal's user view (#/workspace?preview=1).
// - An old saved choice of the classic pages (localStorage portal-choice) is removed, and ?portal=... no longer picks a portal.
// - A Google return that the client app (web/leads/, docs/LEADS.md "The client app") started (its state begins leads-p-, leads-c- or leads-d-) goes back
//   to that app: under this portal at leads.html, or at clients.<domain> or leads.<domain> when this portal is deploy.<domain>. Nowhere else.
// No data is sent anywhere.
(function () {
  'use strict';
  var NEW_SIDE = { index: '', teacher: 'admin', student: 'workspace' };
  var RETURN_KEYS = ['code', 'state', 'error', 'error_description'];

  /** Where this page should go instead, or null to stay. `host` is this page's host name (for the client app's own address). */
  function target(path, search, host) {
    var m = /(?:^|\/)(index|teacher|student)(?:\.html)?$/.exec(path) || (/\/$/.test(path) ? [null, 'index'] : null);
    if (!m) return null;
    var app = path.replace(/[^/]*$/, '') + 'app/index.html';
    var q = new URLSearchParams(search);
    if (m[1] === 'student' && (q.has('code') || q.has('error'))) {
      var keep = new URLSearchParams();
      RETURN_KEYS.forEach(function (k) { if (q.has(k)) keep.set(k, q.get(k)); });
      var client = /^leads-([cdp])-[A-Za-z0-9_-]{8,80}$/.exec(q.get('state') || '');
      if (client) {
        var own = /^deploy\.([a-z0-9.-]+)$/.exec(String(host || '').toLowerCase());
        var names = { c: 'clients', d: 'leads' };
        if (names[client[1]] && own) return 'https://' + names[client[1]] + '.' + own[1] + '/?' + keep.toString() + '#signin';
        return path.replace(/[^/]*$/, '') + 'leads.html?' + keep.toString() + '#signin';
      }
      return app + '?' + keep.toString() + '#/signin';
    }
    if (m[1] === 'student' && q.get('preview') === '1') return app + '#/workspace?preview=1';
    if (m[1] === 'student' && q.get('github') === 'connected') return app + '#/workspace/projects?github=connected';
    return app + '#/' + NEW_SIDE[m[1]];
  }

  window.portalSwitchTarget = target; // for tests/test_portal_switch.mjs
  try {
    try { localStorage.removeItem('portal-choice'); } catch (e) { /* private window: nothing was saved */ }
    var go = target(location.pathname, location.search, location.hostname);
    if (!go) return;
    try { document.documentElement.style.visibility = 'hidden'; } catch (e) { /* nothing to hide */ }
    location.replace(go);
  } catch (e) { /* never stop the page from opening */ }
})();
