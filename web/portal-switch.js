// Which portal opens at a plain address (docs/PORTAL_APP.md, "Switching over"). Loaded first in the head of index.html, teacher.html and
// student.html, before anything draws, so a move to the new portal shows no flash of the classic page.
// - ?portal=new or ?portal=classic picks a portal for this browser (kept in localStorage) and leaves the address.
// - Without a pick of its own, a browser follows window.PORTAL_DEFAULT ('new' or 'classic'), which the publish writes to portal-default.js
//   (PORTAL_NEW_DEFAULT=1 in admin.mjs). Without that file it is 'classic', so nothing changes until a teacher or a person asks for it.
// - Any other query or hash keeps the classic page: Google and GitHub sign-in returns, ?embed (screens shown inside the new portal),
//   ?preview, ?classic and deep links. A student signed in with Google stays too, because the Google home lives on the classic page.
// No data is sent anywhere and nothing but the one choice is stored.
(function () {
  'use strict';
  var KEY = 'portal-choice';

  // the new portal's addresses for the two sides (business rename: #/admin for the owner and admins, #/workspace for users)
  var NEW_SIDE = { index: '', teacher: 'admin', student: 'workspace' };

  function target(path, search, hash, choice, fallback, googleUser, studentSession) {
    var m = /(?:^|\/)(index|teacher|student)(?:\.html)?$/.exec(path) || (/\/$/.test(path) ? [null, 'index'] : null);
    if (!m) return null;
    var q = new URLSearchParams(search);
    var pick = q.get('portal');
    q.delete('portal');
    var rest = q.toString();
    var keep = path + (rest ? '?' + rest : '') + hash;
    var want = pick === 'new' || pick === 'classic' ? pick : choice === 'new' || choice === 'classic' ? choice : fallback === 'new' ? 'new' : 'classic';
    var save = pick === 'new' || pick === 'classic' ? pick : null;
    var clean = pick !== null ? keep : null; // the pick leaves the address bar
    if (want !== 'new' || rest || hash.length > 1 || (m[1] === 'student' && googleUser && !studentSession)) return { save: save, go: null, clean: clean };
    var base = path.replace(/[^/]*$/, '');
    return { save: save, go: base + 'app/index.html#/' + (NEW_SIDE[m[1]] || ''), clean: null };
  }

  window.portalSwitchTarget = target; // for tests/test_portal_switch.mjs
  try {
    var stored = null;
    try { stored = localStorage.getItem(KEY); } catch (e) { /* private window: no stored choice */ }
    var googleUser = false;
    var studentSession = false;
    try { googleUser = Boolean(sessionStorage.getItem('session-user')); } catch (e) { /* no storage: no Google session either */ }
    try { studentSession = Boolean(sessionStorage.getItem('session-student')); } catch (e) { /* no storage: no project session */ }
    var t = target(location.pathname, location.search, location.hash, stored, window.PORTAL_DEFAULT, googleUser, studentSession);
    if (!t) return;
    if (t.save) { try { localStorage.setItem(KEY, t.save); } catch (e) { /* the pick lasts for this visit only */ } }
    if (t.go) location.replace(t.go);
    else if (t.clean !== null && history.replaceState) history.replaceState(null, '', t.clean);
  } catch (e) { /* never stop the page from opening */ }
})();
