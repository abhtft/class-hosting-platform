// Every plain address of the classic pages opens the new portal (docs/PORTAL_APP.md, "Classic pages"). Loaded first in the head of
// index.html, teacher.html and student.html, before anything draws; the page is hidden while it moves, so no classic page ever shows.
// - A Google sign-in return for the owner or an admin (?code or ?error on student.html, with the sign-in started for 'admin') goes on to the
//   new portal, which finishes it (#/signin). Google's return address stays /student.html, so no sign-in setting changes.
// - Still on the classic page for now: the screens the new portal shows inside frames (?embed), the owner's user view (?preview), a user's
//   GitHub and Google returns, the Google button (student.html?classic) and the Google home on student.html.
// - An old saved choice of the classic pages (localStorage portal-choice) is removed, and ?portal=... no longer picks a portal.
// No data is sent anywhere.
(function () {
  'use strict';
  var NEW_SIDE = { index: '', teacher: 'admin', student: 'workspace' };
  var RETURN_KEYS = ['code', 'state', 'error', 'error_description'];

  function adminSignIn(saved) {
    try { return Boolean(saved) && JSON.parse(saved).purpose === 'admin'; } catch (e) { return false; }
  }

  /** Where this page should go instead, or null to stay. pkce is sessionStorage google-pkce (the started Google sign-in). */
  function target(path, search, pkce, googleUser, studentSession) {
    var m = /(?:^|\/)(index|teacher|student)(?:\.html)?$/.exec(path) || (/\/$/.test(path) ? [null, 'index'] : null);
    if (!m) return null;
    var app = path.replace(/[^/]*$/, '') + 'app/index.html';
    var q = new URLSearchParams(search);
    if (m[1] === 'student' && (q.has('code') || q.has('error'))) {
      if (!adminSignIn(pkce)) return null; // a user's Google sign-in still finishes on the classic page
      var keep = new URLSearchParams();
      RETURN_KEYS.forEach(function (k) { if (q.has(k)) keep.set(k, q.get(k)); });
      return app + '?' + keep.toString() + '#/signin';
    }
    if (q.has('embed') || q.has('preview')) return null;
    if (m[1] === 'student' && (q.has('github') || q.has('classic') || (googleUser && !studentSession))) return null;
    return app + '#/' + NEW_SIDE[m[1]];
  }

  window.portalSwitchTarget = target; // for tests/test_portal_switch.mjs
  try {
    try { localStorage.removeItem('portal-choice'); } catch (e) { /* private window: nothing was saved */ }
    var pkce = null;
    var googleUser = false;
    var studentSession = false;
    try {
      pkce = sessionStorage.getItem('google-pkce');
      googleUser = Boolean(sessionStorage.getItem('session-user'));
      studentSession = Boolean(sessionStorage.getItem('session-student'));
    } catch (e) { /* no storage: no sign-in in progress and no session */ }
    var go = target(location.pathname, location.search, pkce, googleUser, studentSession);
    if (!go) return;
    try { document.documentElement.style.visibility = 'hidden'; } catch (e) { /* nothing to hide */ }
    location.replace(go);
  } catch (e) { /* never stop the page from opening */ }
})();
