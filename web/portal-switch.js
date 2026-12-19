// Every plain address of the classic pages opens the new portal (docs/PORTAL_APP.md, "Classic pages"). Loaded first in the head of
// index.html, teacher.html and student.html, before anything draws; the page is hidden while it moves, so no classic page ever shows.
// - A Google sign-in return (?code or ?error on student.html, for the owner, an admin or a user) goes on to the new portal, which finishes it
//   (#/signin), or says why it could not (a return with no sign-in started in this tab). Google's return address stays /student.html, so no sign-in setting changes.
// - An old link to the owner's user view (student.html?preview=1) opens the new portal's user view (#/workspace?preview=1).
// - Still on the classic page: only the screens the new portal shows inside frames (?embed).
// - An old saved choice of the classic pages (localStorage portal-choice) is removed, and ?portal=... no longer picks a portal.
// No data is sent anywhere.
(function () {
  'use strict';
  var NEW_SIDE = { index: '', teacher: 'admin', student: 'workspace' };
  var RETURN_KEYS = ['code', 'state', 'error', 'error_description'];

  /** Where this page should go instead, or null to stay. */
  function target(path, search) {
    var m = /(?:^|\/)(index|teacher|student)(?:\.html)?$/.exec(path) || (/\/$/.test(path) ? [null, 'index'] : null);
    if (!m) return null;
    var app = path.replace(/[^/]*$/, '') + 'app/index.html';
    var q = new URLSearchParams(search);
    if (m[1] === 'student' && (q.has('code') || q.has('error'))) {
      var keep = new URLSearchParams();
      RETURN_KEYS.forEach(function (k) { if (q.has(k)) keep.set(k, q.get(k)); });
      return app + '?' + keep.toString() + '#/signin';
    }
    if (q.has('embed')) return null;
    if (m[1] === 'student' && q.get('preview') === '1') return app + '#/workspace?preview=1';
    if (m[1] === 'student' && q.get('github') === 'connected') return app + '#/workspace/projects?github=connected';
    return app + '#/' + NEW_SIDE[m[1]];
  }

  window.portalSwitchTarget = target; // for tests/test_portal_switch.mjs
  try {
    try { localStorage.removeItem('portal-choice'); } catch (e) { /* private window: nothing was saved */ }
    var go = target(location.pathname, location.search);
    if (!go) return;
    try { document.documentElement.style.visibility = 'hidden'; } catch (e) { /* nothing to hide */ }
    location.replace(go);
  } catch (e) { /* never stop the page from opening */ }
})();
