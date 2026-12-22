// The client app (docs/LEADS.md, "The client app"): a business's own leads, for its people (clients), apart from the portal.
// - Runs under the portal at /leads (same address as the API) or, published as the site "leads", at leads.<domain>, where it calls
//   https://deploy.<domain>/api/client/* (that one address is allowed by the platform; nothing else is).
// - Sign-in: Google through the platform's own sign-in (PKCE). Google returns to the portal's /student.html, which hands the answer back
//   here (web/portal-switch.js). The platform gives a "client" session that opens /api/client/* and nothing else.
// - Everything shown is put on the page as text, never as HTML.
(function () {
  'use strict';
  var KEY_PKCE = 'leads-pkce';
  var KEY_SESSION = 'leads-client-session';
  var DAY = 86400;
  var CHANNEL = { form: 'Site form', meta_ad: 'Meta ad', chat: 'Chat' };
  var STATUS = { new: 'New', contacted: 'Called', qualified: 'Interested', won: 'Won', lost: 'Lost', spam: 'Spam' };

  /** The API's address: this page's own, or deploy.<domain> when this page is leads.<domain>. */
  function apiBase(host) {
    var m = /^leads\.([a-z0-9.-]+)$/.exec(String(host || '').toLowerCase());
    return m ? 'https://deploy.' + m[1] : '';
  }
  var API = apiBase(location.hostname);
  var onOwnSite = API !== '';

  var $ = function (id) { return document.getElementById(id); };
  var state = { session: null, client: '', data: null, team: '' };

  function b64url(bytes) {
    var s = '';
    bytes = new Uint8Array(bytes);
    for (var i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
    return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  function call(path, opts) {
    opts = opts || {};
    var headers = { 'content-type': 'application/json' };
    if (state.session) headers.authorization = 'Bearer ' + state.session;
    return fetch(API + path, { method: opts.method || 'GET', headers: headers, body: opts.body ? JSON.stringify(opts.body) : undefined, credentials: 'omit' })
      .then(function (r) {
        return r.json().catch(function () { return {}; }).then(function (data) {
          if (r.status === 401) { signOut(); throw new Error('Please sign in again.'); }
          if (!r.ok) throw new Error(data.error || 'Something went wrong. Try again.');
          return data;
        });
      });
  }

  function show(id) {
    ['signin', 'dash'].forEach(function (x) { $(x).hidden = x !== id; });
    $('who').hidden = id !== 'dash';
  }

  function say(id, text) {
    var el = $(id);
    el.textContent = text || '';
    el.hidden = !text;
  }

  // ---------- sign-in ----------
  function saveSession(s) {
    state.session = s.session;
    try { localStorage.setItem(KEY_SESSION, JSON.stringify({ session: s.session, expires_at: s.expires_at })); } catch (e) { /* private window */ }
  }

  function loadSession() {
    try {
      var s = JSON.parse(localStorage.getItem(KEY_SESSION) || 'null');
      if (s && s.session && s.expires_at > Date.now() / 1000 + 60) return s.session;
    } catch (e) { /* nothing saved */ }
    return null;
  }

  function signOut() {
    state.session = null;
    state.team = '';
    $('team-list').textContent = '';
    $('team').hidden = true;
    try { localStorage.removeItem(KEY_SESSION); } catch (e) { /* nothing saved */ }
    show('signin');
  }

  function startGoogle() {
    say('signin-msg', '');
    call('/api/client/login/config').then(function (cfg) {
      if (!cfg.enabled) throw new Error('Sign-in is not set up yet. Ask Margdarshak.');
      var verifier = b64url(crypto.getRandomValues(new Uint8Array(48)));
      var stateValue = 'leads-' + (onOwnSite ? 'd' : 'p') + '-' + b64url(crypto.getRandomValues(new Uint8Array(16)));
      return crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)).then(function (digest) {
        sessionStorage.setItem(KEY_PKCE, JSON.stringify({ verifier: verifier, state: stateValue }));
        var q = new URLSearchParams({ response_type: 'code', client_id: cfg.client_id, redirect_uri: cfg.redirect_uri, scope: (cfg.scopes || []).join(' '),
          identity_provider: 'Google', code_challenge: b64url(digest), code_challenge_method: 'S256', state: stateValue });
        location.assign(cfg.host + '/oauth2/authorize?' + q.toString());
      });
    }).catch(function (e) { say('signin-msg', e.message); });
  }

  /** A Google return in the address: finish it once, then take it out of the address bar. */
  function finishGoogle() {
    var q = new URLSearchParams(location.search);
    if (!q.has('code') && !q.has('error')) return Promise.resolve(false);
    var saved = null;
    try { saved = JSON.parse(sessionStorage.getItem(KEY_PKCE) || 'null'); sessionStorage.removeItem(KEY_PKCE); } catch (e) { saved = null; }
    history.replaceState(null, '', location.pathname);
    if (q.has('error')) { say('signin-msg', 'Sign-in was cancelled.'); return Promise.resolve(false); }
    if (!saved || saved.state !== q.get('state')) { say('signin-msg', 'That sign-in had expired. Please try again.'); return Promise.resolve(false); }
    return call('/api/client/login', { method: 'POST', body: { code: q.get('code'), verifier: saved.verifier } })
      .then(function (s) { saveSession(s); return true; })
      .catch(function (e) { say('signin-msg', e.message); return false; });
  }

  // ---------- the dashboard ----------
  function load() {
    say('dash-msg', '');
    var q = new URLSearchParams();
    if (state.client) q.set('client', state.client);
    if ($('status').value) q.set('status', $('status').value);
    if ($('site').value) q.set('site', $('site').value);
    if ($('q').value.trim()) q.set('q', $('q').value.trim());
    return call('/api/client/leads?' + q.toString()).then(function (data) {
      state.data = data;
      state.client = data.client.id;
      render(data);
      show('dash');
    }).catch(function (e) {
      if (state.session) { show('dash'); say('dash-msg', e.message); }
      else say('signin-msg', e.message);
    });
  }

  function option(select, value, text, selected) {
    var o = document.createElement('option');
    o.value = value;
    o.textContent = text;
    if (selected) o.selected = true;
    select.appendChild(o);
  }

  function ago(ts) {
    var s = Date.now() / 1000 - ts;
    if (s < 3600) return Math.max(1, Math.round(s / 60)) + ' min ago';
    if (s < DAY) return Math.round(s / 3600) + ' h ago';
    return Math.round(s / DAY) + ' d ago';
  }

  function render(d) {
    $('title').textContent = d.client.name || 'Your leads';
    var biz = $('business');
    biz.textContent = '';
    d.clients.forEach(function (c) { option(biz, c.id, c.name || c.id, c.id === d.client.id); });
    biz.hidden = d.clients.length < 2;

    var st = $('status'), keepStatus = st.value;
    st.textContent = '';
    option(st, '', 'Every status', !keepStatus);
    d.statuses.forEach(function (s) { option(st, s, (STATUS[s] || s) + ' (' + (d.counts[s] || 0) + ')', s === keepStatus); });
    var site = $('site'), keepSite = site.value;
    site.textContent = '';
    option(site, '', 'Every site', !keepSite);
    d.client.sites.forEach(function (s) { option(site, s, s, s === keepSite); });
    site.hidden = d.client.sites.length < 2;

    var now = Date.now() / 1000;
    var waiting = d.leads.filter(function (l) { return l.status === 'new' && now - l.created_at > DAY; }).length;
    $('t-today').textContent = d.today;
    $('t-new').textContent = d.counts.new || 0;
    $('t-wait').textContent = waiting;
    $('t-won').textContent = d.counts.won || 0;
    $('channels').textContent = Object.keys(d.channels).length
      ? 'From: ' + Object.keys(d.channels).map(function (c) { return (CHANNEL[c] || c) + ' ' + d.channels[c]; }).join(' · ') : '';
    $('export').hidden = d.client.role !== 'owner';

    team(d.client);

    var list = $('list');
    list.textContent = '';
    d.leads.forEach(function (l) { list.appendChild(row(l, d.statuses, now)); });
    $('empty').hidden = d.leads.length > 0;
    $('foot').textContent = (d.cut ? 'Showing the newest ' + d.leads.length + ' of ' + d.total + '. ' : '') + 'Leads are kept ' + d.retention_days + ' days.';
  }

  // ---------- the owner's team ----------
  function teamUrl(path) { return path + '?client=' + encodeURIComponent(state.client); }

  function team(client) {
    var owner = client.role === 'owner';
    $('team').hidden = !owner;
    if (!owner) { state.team = ''; $('team-list').textContent = ''; return; }
    if (state.team === client.id) return; // already shown for this business
    state.team = client.id;
    $('team-list').textContent = '';
    say('team-msg', '');
    call(teamUrl('/api/client/members')).then(function (d) { if (state.team === client.id) renderTeam(d.members); })
      .catch(function (e) { state.team = ''; say('team-msg', e.message); });
  }

  function renderTeam(members) {
    var list = $('team-list');
    list.textContent = '';
    members.forEach(function (m) {
      var li = el('li');
      li.appendChild(el('span', null, m.email + (m.role === 'owner' ? ' (owner)' : '')));
      if (m.role !== 'owner') {
        var remove = el('button', 'ghost', 'Remove');
        remove.type = 'button';
        remove.addEventListener('click', function () {
          if (window.confirm('Remove ' + m.email + '? They lose access at once.')) changeTeam('/api/client/members/remove', m.email, remove);
        });
        li.appendChild(remove);
      }
      list.appendChild(li);
    });
  }

  function changeTeam(path, email, control) {
    var client = state.client;
    control.disabled = true;
    say('team-msg', '');
    return call(teamUrl(path), { method: 'POST', body: { email: email } })
      .then(function (d) {
        if (state.client !== client) return false;
        renderTeam(d.members);
        say('team-msg', path.indexOf('/remove') > 0 ? 'Removed.' : 'Added. Ask them to sign in here with that Google account.');
        return true;
      })
      .catch(function (e) { say('team-msg', e.message); return false; })
      .then(function (done) { control.disabled = false; return done; });
  }

  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }

  function row(l, statuses, now) {
    var li = el('li', 'lead');
    var top = el('div', 'top');
    var left = el('div');
    left.appendChild(el('div', 'name', l.name || '(no name)'));
    var bits = [CHANNEL[l.channel] || l.channel || 'Site form', l.slug, ago(l.created_at)];
    if (l.interest) bits.unshift(l.interest);
    left.appendChild(el('div', 'meta', bits.join(' · ')));
    top.appendChild(left);
    if (l.status === 'new' && now - l.created_at > DAY) top.appendChild(el('span', 'late', 'Waiting ' + ago(l.created_at).replace(' ago', '')));
    li.appendChild(top);
    if (l.note) li.appendChild(el('p', 'meta', 'They wrote: ' + l.note));

    var acts = el('div', 'acts');
    var digits = String(l.phone || '').replace(/[^0-9]/g, '');
    if (digits) {
      var tel = el('a', null, 'Call ' + l.phone);
      tel.href = 'tel:+' + digits;
      acts.appendChild(tel);
      var wa = el('a', null, 'WhatsApp');
      wa.href = 'https://wa.me/' + digits;
      wa.target = '_blank';
      wa.rel = 'noopener noreferrer';
      acts.appendChild(wa);
    }
    if (l.email) {
      var mail = el('a', null, 'E-mail');
      mail.href = 'mailto:' + encodeURIComponent(l.email).replace(/%40/g, '@');
      acts.appendChild(mail);
    }
    var sel = el('select');
    sel.setAttribute('aria-label', 'Status');
    statuses.forEach(function (s) { option(sel, s, STATUS[s] || s, s === l.status); });
    sel.addEventListener('change', function () { save(l.id, { status: sel.value }, sel); });
    acts.appendChild(sel);
    li.appendChild(acts);

    var notes = el('textarea');
    notes.value = l.notes || '';
    notes.placeholder = 'Your notes (only your business sees them)';
    notes.maxLength = 1000;
    notes.setAttribute('aria-label', 'Notes');
    var keep = el('button', 'ghost', 'Save notes');
    keep.type = 'button';
    keep.addEventListener('click', function () { save(l.id, { notes: notes.value }, keep); });
    li.appendChild(notes);
    li.appendChild(keep);
    return li;
  }

  function save(id, fields, control) {
    control.disabled = true;
    call('/api/client/leads/' + encodeURIComponent(id) + '?client=' + encodeURIComponent(state.client), { method: 'POST', body: fields })
      .then(function () { say('dash-msg', 'Saved.'); return load(); })
      .catch(function (e) { say('dash-msg', e.message); })
      .then(function () { control.disabled = false; });
  }

  function exportCsv() {
    call('/api/client/leads/export?client=' + encodeURIComponent(state.client)).then(function (d) {
      var url = URL.createObjectURL(new Blob([d.csv], { type: 'text/csv' }));
      var a = el('a');
      a.href = url;
      a.download = (state.client || 'leads') + '-leads.csv';
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
    }).catch(function (e) { say('dash-msg', e.message); });
  }

  function start() {
    $('google').addEventListener('click', startGoogle);
    $('signout').addEventListener('click', signOut);
    $('refresh').addEventListener('click', load);
    $('export').addEventListener('click', exportCsv);
    $('team-add').addEventListener('submit', function (e) {
      e.preventDefault();
      changeTeam('/api/client/members', $('team-email').value.trim(), e.target.querySelector('button')).then(function (done) { if (done) $('team-email').value = ''; });
    });
    $('business').addEventListener('change', function () { state.client = $('business').value; $('site').value = ''; load(); });
    ['status', 'site'].forEach(function (id) { $(id).addEventListener('change', load); });
    var timer = null;
    $('q').addEventListener('input', function () { clearTimeout(timer); timer = setTimeout(load, 400); });
    finishGoogle().then(function () {
      state.session = state.session || loadSession();
      if (state.session) load(); else show('signin');
    });
  }

  if (typeof window !== 'undefined') window.leadsAppApiBase = apiBase; // for tests/test_lead_app.mjs
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})();
