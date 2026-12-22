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
  var CHANNEL = { form: 'Website form', meta_ad: 'Meta ad', chat: 'Chat', whatsapp: 'WhatsApp', web_chat: 'Website chat',
    messenger: 'Messenger', instagram: 'Instagram', manual: 'Added by hand' };
  var HOW = { call: 'phone call', email: 'e-mail', walk_in: 'walk-in', other: 'other' };
  var LEVEL = { hot: 'Hot', interested: 'Interested', neutral: 'Neutral' };
  var STATUS = { new: 'New', contacted: 'Called', qualified: 'Qualified', won: 'Won', lost: 'Lost', spam: 'Spam' };

  /** The API's address: this page's own, or deploy.<domain> when this page is leads.<domain>. */
  function apiBase(host) {
    var m = /^leads\.([a-z0-9.-]+)$/.exec(String(host || '').toLowerCase());
    return m ? 'https://deploy.' + m[1] : '';
  }
  var API = apiBase(location.hostname);
  var onOwnSite = API !== '';

  var $ = function (id) { return document.getElementById(id); };
  var state = { session: null, client: '', data: null, team: '', view: 'today', extra: [] };
  var FILTERS = ['status', 'site', 'level', 'via', 'interest'];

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
  function load(offset) {
    offset = typeof offset === 'number' ? offset : 0;
    if (!offset) say('dash-msg', '');
    var q = new URLSearchParams();
    if (state.client) q.set('client', state.client);
    FILTERS.forEach(function (id) { if ($(id).value) q.set(id, $(id).value); });
    if ($('q').value.trim()) q.set('q', $('q').value.trim());
    if (state.view === 'today') q.set('view', 'today');
    if (offset) q.set('offset', offset);
    var asked = state.asked = (state.asked || 0) + 1;
    return call('/api/client/leads?' + q.toString()).then(function (data) {
      if (asked !== state.asked) return; // an older answer than the one on screen
      if (offset) data.leads = state.data.leads.concat(data.leads);
      state.data = data;
      state.client = data.client.id;
      render(data);
      show('dash');
    }).catch(function (e) {
      if (state.session) { show('dash'); say('dash-msg', e.message); }
      else say('signin-msg', e.message);
    });
  }

  function choices(id, first, values, label) {
    var sel = $(id), keep = sel.value;
    sel.textContent = '';
    option(sel, '', first, !keep);
    values.forEach(function (v) { option(sel, v, label(v), v === keep); });
    if (keep && values.indexOf(keep) < 0) option(sel, keep, label(keep), true);
  }

  function setView(view) {
    state.view = view;
    ['today', 'all', 'insights'].forEach(function (v) { $('tab-' + v).setAttribute('aria-pressed', String(v === view)); });
    var insights = view === 'insights';
    $('insights').hidden = !insights;
    $('listview').hidden = insights;
    say('dash-msg', '');
    if (insights) loadInsights(); else load();
  }

  // ---------- insights ----------
  function loadInsights() {
    var q = new URLSearchParams({ client: state.client, days: $('i-days').value || '30' });
    if ($('i-site').value) q.set('site', $('i-site').value);
    return call('/api/client/insights?' + q.toString()).then(renderInsights).catch(function (e) { say('dash-msg', e.message); });
  }

  function table(title, heads, rows) {
    var box = el('div', 'insight');
    box.appendChild(el('h2', '', title));
    if (!rows.length) { box.appendChild(el('p', 'muted small', 'Nothing yet.')); return box; }
    var t = el('table'), head = el('tr');
    heads.forEach(function (h) { head.appendChild(el('th', '', h)); });
    t.appendChild(head);
    rows.forEach(function (cells) {
      var tr = el('tr');
      cells.forEach(function (c) { tr.appendChild(el('td', '', String(c))); });
      t.appendChild(tr);
    });
    box.appendChild(t);
    return box;
  }

  function renderInsights(d) {
    var days = $('i-days'), keep = String(d.days);
    days.textContent = '';
    d.periods.forEach(function (p) { option(days, String(p), 'Last ' + p + ' days', String(p) === keep); });
    var site = $('i-site'), keepSite = site.value;
    site.textContent = '';
    option(site, '', 'Every project', !keepSite);
    state.data.client.sites.forEach(function (s) { option(site, s, siteName(s), s === keepSite); });
    site.hidden = state.data.client.sites.length < 2;
    $('i-total').textContent = d.leads + ' leads · ' + d.hot + ' hot · ' + d.won + ' won · ' + d.waiting + ' not called yet';
    var box = $('i-tables');
    box.textContent = '';
    function rows(list, name) { return list.map(function (g) { return [name(g.key), g.leads, g.hot, g.won]; }); }
    var heads = ['Leads', 'Hot', 'Won'];
    box.appendChild(table('By source', ['Source'].concat(heads), rows(d.by_source, function (k) { return CHANNEL[k] || k; })));
    box.appendChild(table('By interest', ['Interest'].concat(heads), rows(d.by_interest, function (k) { return k || 'Not known'; })));
    if (d.by_site.length > 1) box.appendChild(table('By project', ['Project'].concat(heads), rows(d.by_site, siteName)));
    var u = d.unanswered;
    var missed = table('Questions the bot could not answer', ['Interested in', 'People'], u.interests.map(function (g) { return [g.key, g.people]; }));
    if (u.people) missed.appendChild(el('p', 'muted small', u.messages + ' messages from ' + u.people + ' people. The wording is in Studio, under the bot’s analytics.'));
    box.appendChild(missed);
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

    var info = d.client.site_info || [], interests = [];
    info.forEach(function (x) { x.interests.forEach(function (i) { if (interests.indexOf(i) < 0) interests.push(i); }); });
    choices('status', 'Every status', d.statuses, function (v) { return (STATUS[v] || v) + ' (' + (d.counts[v] || 0) + ')'; });
    choices('level', 'Every level', ['hot', 'interested', 'neutral'], function (v) { return LEVEL[v] + ' (' + (d.levels[v] || 0) + ')'; });
    choices('via', 'Every source', Object.keys(d.channels), function (v) { return CHANNEL[v] || v; });
    choices('interest', 'Every interest', interests, function (v) { return v; });
    $('interest').hidden = !interests.length;
    choices('site', 'Every project', d.client.sites, siteName);
    $('site').hidden = d.client.sites.length < 2;

    var addSite = $('add-site'), keepSite = addSite.value;
    addSite.textContent = '';
    d.client.sites.forEach(function (slug) { option(addSite, slug, siteName(slug), slug === keepSite); });
    addSite.hidden = d.client.sites.length < 2;
    $('add-interests').textContent = '';
    interests.forEach(function (v) { option($('add-interests'), v, v, false); });

    var now = Date.now() / 1000;
    $('t-hot').textContent = d.todo.hot;
    $('t-reply').textContent = d.todo.reply;
    $('t-overdue').textContent = d.todo.overdue;
    $('t-today').textContent = d.today;
    $('channels').textContent = Object.keys(d.channels).length
      ? 'From: ' + Object.keys(d.channels).map(function (c) { return (CHANNEL[c] || c) + ' ' + d.channels[c]; }).join(' · ') : '';
    $('export').hidden = d.client.role !== 'owner';

    team(d.client);

    var list = $('list');
    list.textContent = '';
    d.leads.forEach(function (l) { list.appendChild(row(l, d.statuses, now)); });
    $('empty').textContent = state.view === 'today' ? 'Nothing waiting. See All leads for the rest.' : 'No leads match.';
    $('empty').hidden = d.leads.length > 0;
    $('more').hidden = !d.cut;
    $('foot').textContent = 'Showing ' + d.leads.length + ' of ' + d.total + '. Leads are kept ' + d.retention_days + ' days after the last message.';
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

  function siteName(slug) {
    var found = ((state.data && state.data.client.site_info) || []).filter(function (x) { return x.slug === slug; })[0];
    return found ? found.name : slug;
  }

  function row(l, statuses, now) {
    var li = el('li', 'lead');
    var top = el('div', 'top');
    var left = el('div');
    left.appendChild(el('div', 'name', l.name || '(no name)'));
    var from = (l.channels && l.channels.length ? l.channels : [l.channel || 'form']).map(function (c) {
      return (CHANNEL[c] || c) + (c === 'manual' && HOW[l.how] ? ' (' + HOW[l.how] + ')' : '');
    }).join(' + ');
    var bits = [from, siteName(l.slug), 'last ' + ago(l.last_at || l.created_at)];
    if (l.bot) bits.splice(1, 0, 'bot ' + l.bot);
    if (l.interests && l.interests.length) bits.unshift(l.interests.join(', '));
    left.appendChild(el('div', 'meta', bits.join(' · ')));
    var chips = el('div', 'chips');
    chips.appendChild(el('span', 'chip ' + l.level, LEVEL[l.level] || l.level));
    if (l.needs_reply) chips.appendChild(el('span', 'chip reply', 'Needs reply'));
    if (l.returned) chips.appendChild(el('span', 'chip', 'Came back'));
    if (l.unanswered) chips.appendChild(el('span', 'chip reply', 'Bot could not answer' + (l.unanswered > 1 ? ' × ' + l.unanswered : '')));
    left.appendChild(chips);
    top.appendChild(left);
    if (l.todo === 'overdue') top.appendChild(el('span', 'late', 'Waiting ' + ago(l.last_at).replace(' ago', '')));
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
    var level = el('select');
    level.setAttribute('aria-label', 'Level');
    ['hot', 'interested', 'neutral'].forEach(function (v) { option(level, v, LEVEL[v], v === l.level); });
    level.addEventListener('change', function () { save(l.id, { level: level.value }, level); });
    acts.appendChild(level);
    if (l.needs_reply) {
      var done = el('button', 'ghost', 'Replied');
      done.type = 'button';
      done.addEventListener('click', function () { save(l.id, { needs_reply: false }, done); });
      acts.appendChild(done);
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

  function addLead(e) {
    e.preventDefault();
    var button = e.target.querySelector('button'), body = {};
    ['site', 'how', 'name', 'phone', 'email', 'interest', 'level', 'note'].forEach(function (k) { body[k] = $('add-' + k).value.trim(); });
    button.disabled = true;
    say('add-msg', '');
    call('/api/client/leads?client=' + encodeURIComponent(state.client), { method: 'POST', body: body })
      .then(function (d) {
        ['name', 'phone', 'email', 'interest', 'note'].forEach(function (k) { $('add-' + k).value = ''; });
        say('add-msg', d.outcome === 'new' ? 'Added.' : 'This person was already here. Their lead is updated.');
        return load();
      })
      .catch(function (err) { say('add-msg', err.message); })
      .then(function () { button.disabled = false; });
  }

  function exportCsv() {
    var q = new URLSearchParams({ client: state.client }); // the same filters as on screen, so the file matches them
    FILTERS.forEach(function (id) { if ($(id).value) q.set(id, $(id).value); });
    if ($('q').value.trim()) q.set('q', $('q').value.trim());
    if (state.view === 'today') q.set('view', 'today');
    call('/api/client/leads/export?' + q.toString()).then(function (d) {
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
    $('refresh').addEventListener('click', function () { load(); });
    $('more').addEventListener('click', function () { load(state.data.leads.length); });
    ['today', 'all', 'insights'].forEach(function (v) { $('tab-' + v).addEventListener('click', function () { setView(v); }); });
    ['i-days', 'i-site'].forEach(function (id) { $(id).addEventListener('change', loadInsights); });
    $('export').addEventListener('click', exportCsv);
    $('add-form').addEventListener('submit', addLead);
    $('team-add').addEventListener('submit', function (e) {
      e.preventDefault();
      changeTeam('/api/client/members', $('team-email').value.trim(), e.target.querySelector('button')).then(function (done) { if (done) $('team-email').value = ''; });
    });
    $('business').addEventListener('change', function () {
      state.client = $('business').value;
      FILTERS.concat('i-site').forEach(function (id) { $(id).value = ''; });
      load().then(function () { if (state.view === 'insights') loadInsights(); });
    });
    FILTERS.forEach(function (id) { $(id).addEventListener('change', function () { load(); }); });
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
