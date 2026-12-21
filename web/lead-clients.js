// The owner's screen for client businesses (web/lead-clients.html; docs/LEADS.md, "The client app"). A client business is a name, its sites
// and its people (Google e-mails, each an owner or staff); its people see only those sites' leads in the client app (leads-app.js).
// - Runs under the portal (/lead-clients), at the portal's own address, so it calls the portal's API there.
// - Sign-in: the portal's own owner or admin session, kept in this tab under the same key as the portal (session-teacher), or the owner's
//   user name and password (POST /api/teacher/login), exactly as the portal's own sign-in.
// - Calls only /api/admin/leads/clients and /api/admin/tokens (to list the sites to pick from). Data goes on the page as text, never as HTML.
(function () {
  'use strict';
  var KEY = 'session-teacher';
  var ID_RE = /^[a-z0-9][a-z0-9-]{1,39}$/;
  var EMAIL_RE = /^[^@\s,;<>"']{1,64}@[a-z0-9]([a-z0-9.-]{0,251}[a-z0-9])?\.[a-z]{2,63}$/;
  var MAX_PEOPLE = 20;
  var MAX_SITES = 20;
  var memory = {};
  var $ = function (id) { return document.getElementById(id); };
  var state = { clients: [], sites: [], editing: null };

  function store(value) {
    try {
      if (value === null) sessionStorage.removeItem(KEY);
      else if (value !== undefined) sessionStorage.setItem(KEY, value);
      else return sessionStorage.getItem(KEY);
    } catch (e) {
      if (value === null) delete memory[KEY];
      else if (value !== undefined) memory[KEY] = value;
      else return memory[KEY] || null;
    }
    return null;
  }

  /** The client app's address: leads.<domain> when this page is deploy.<domain>, otherwise the copy under this portal. */
  function appAddress(host) {
    var m = /^deploy\.([a-z0-9.-]+)$/.exec(String(host || '').toLowerCase());
    return m ? 'https://leads.' + m[1] + '/' : 'leads.html';
  }

  /** A slug from a business name, for the short id: lower case, dashes, at most 40 characters. */
  function slugify(name) {
    var s = String(name || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/, '');
    return s.length >= 2 ? s : '';
  }

  /** The body to send for a business, or an error message. people is [{email, role}]. */
  function clientBody(id, name, sites, people, isNew, taken) {
    name = String(name || '').split(/\s+/).filter(Boolean).join(' ');
    if (!name || name.length > 80) return { error: 'Give the business a name of at most 80 characters.' };
    if (/https?:\/\/|www\./i.test(name)) return { error: 'The name cannot hold a link.' };
    if (!ID_RE.test(id || '')) return { error: 'The short id is 2 to 40 letters, numbers and dashes, starting with a letter or number.' };
    if (isNew && taken && taken.indexOf(id) !== -1) return { error: 'Another business already has that short id.' };
    if (sites.length > MAX_SITES) return { error: 'Pick at most ' + MAX_SITES + ' sites.' };
    var seen = {};
    var members = [];
    for (var i = 0; i < people.length; i++) {
      var email = String(people[i].email || '').trim().toLowerCase();
      if (!email) continue;
      if (!EMAIL_RE.test(email)) return { error: email + ' is not an e-mail address.' };
      if (seen[email]) return { error: email + ' is listed twice.' };
      seen[email] = true;
      members.push({ email: email, role: people[i].role === 'owner' ? 'owner' : 'staff' });
    }
    if (members.length > MAX_PEOPLE) return { error: 'Add at most ' + MAX_PEOPLE + ' people.' };
    return { body: { id: id, name: name, sites: sites.slice(), members: members } };
  }

  function say(id, text) {
    var el = $(id);
    el.textContent = text || '';
    el.hidden = !text;
  }

  function show(which) {
    ['signin', 'dash'].forEach(function (x) { $(x).hidden = x !== which; });
    $('who').hidden = which !== 'dash';
  }

  function call(path, opts) {
    opts = opts || {};
    var headers = { 'content-type': 'application/json' };
    var token = store();
    if (token && !opts.anonymous) headers.authorization = 'Bearer ' + token;
    return fetch(path, { method: opts.method || 'GET', headers: headers, body: opts.body ? JSON.stringify(opts.body) : undefined, credentials: 'omit' })
      .then(function (r) {
        return r.json().catch(function () { return {}; }).then(function (data) {
          if (r.status === 401 && !opts.anonymous) { store(null); show('signin'); throw new Error('Please sign in again.'); }
          if (!r.ok) throw new Error(data.error || 'Something went wrong. Try again.');
          return data;
        });
      });
  }

  function el(tag, text, cls) {
    var e = document.createElement(tag);
    if (text != null) e.textContent = text;
    if (cls) e.className = cls;
    return e;
  }

  // ---------- the list ----------
  function render() {
    var list = $('clients');
    list.replaceChildren();
    $('empty').hidden = state.clients.length > 0;
    state.clients.forEach(function (c) {
      var li = el('li', null, 'lead client');
      li.appendChild(el('h3', c.name));
      li.appendChild(el('p', 'Sites: ' + (c.sites.length ? c.sites.join(', ') : 'none yet'), 'muted small'));
      var people = c.members.map(function (m) { return m.email + ' (' + (m.role === 'owner' ? 'owner' : 'staff') + ')'; });
      li.appendChild(el('p', 'People: ' + (people.length ? people.join(', ') : 'none yet'), 'muted small'));
      var row = el('div', null, 'row-actions');
      var edit = el('button', 'Change', 'ghost');
      edit.type = 'button';
      edit.addEventListener('click', function () { openEditor(c); });
      var remove = el('button', 'Remove', 'ghost');
      remove.type = 'button';
      remove.addEventListener('click', function () { removeClient(c); });
      row.appendChild(edit);
      row.appendChild(remove);
      li.appendChild(row);
      list.appendChild(li);
    });
  }

  function load() {
    say('dash-msg', 'Loading…');
    return Promise.all([call('/api/admin/leads/clients'), call('/api/admin/tokens').catch(function () { return { tokens: [] }; })])
      .then(function (res) {
        state.clients = res[0].clients || [];
        var slugs = {};
        (res[1].tokens || []).forEach(function (t) { if (t.slug && !t.archived) slugs[t.slug] = true; });
        state.sites = Object.keys(slugs).sort();
        say('dash-msg', '');
        show('dash');
        render();
      })
      .catch(function (e) { if (store()) { show('dash'); render(); say('dash-msg', e.message); } });
  }

  function removeClient(c) {
    if (!window.confirm('Remove ' + c.name + '? Its people lose access to its leads at once. The leads themselves stay.')) return;
    call('/api/admin/leads/clients/' + encodeURIComponent(c.id), { method: 'DELETE' })
      .then(function () { say('dash-msg', c.name + ' was removed.'); return load(); })
      .catch(function (e) { say('dash-msg', e.message); });
  }

  // ---------- the editor ----------
  function personRow(p) {
    var li = el('li');
    var email = el('input');
    email.type = 'email';
    email.placeholder = 'name@gmail.com';
    email.maxLength = 254;
    email.value = p ? p.email : '';
    email.setAttribute('aria-label', 'E-mail');
    var role = el('select');
    role.setAttribute('aria-label', 'Role');
    [['staff', 'Staff: sees leads'], ['owner', 'Owner: also downloads a CSV']].forEach(function (o) {
      var opt = el('option', o[1]);
      opt.value = o[0];
      role.appendChild(opt);
    });
    role.value = p && p.role === 'owner' ? 'owner' : 'staff';
    var drop = el('button', 'Remove', 'ghost');
    drop.type = 'button';
    drop.addEventListener('click', function () { li.remove(); });
    li.appendChild(email);
    li.appendChild(role);
    li.appendChild(drop);
    $('c-people').appendChild(li);
  }

  function openEditor(c) {
    state.editing = c || null;
    $('editor-title').textContent = c ? 'Change ' + c.name : 'Add a business';
    $('c-name').value = c ? c.name : '';
    $('c-id').value = c ? c.id : '';
    $('c-id').disabled = !!c;
    var box = $('c-sites');
    box.replaceChildren();
    var all = state.sites.slice();
    (c ? c.sites : []).forEach(function (s) { if (all.indexOf(s) === -1) all.push(s); });
    all.forEach(function (s) {
      var label = el('label');
      var tick = el('input');
      tick.type = 'checkbox';
      tick.value = s;
      tick.checked = !!c && c.sites.indexOf(s) !== -1;
      label.appendChild(tick);
      label.appendChild(document.createTextNode(s));
      box.appendChild(label);
    });
    $('c-sites-none').hidden = all.length > 0;
    $('c-people').replaceChildren();
    (c ? c.members : []).forEach(personRow);
    if (!c) personRow({ email: '', role: 'owner' });
    say('editor-msg', '');
    $('editor').hidden = false;
    $('add').hidden = true;
    $('c-name').focus();
  }

  function closeEditor() {
    $('editor').hidden = true;
    $('add').hidden = false;
    state.editing = null;
  }

  function save(ev) {
    ev.preventDefault();
    var isNew = !state.editing;
    var sites = Array.prototype.map.call($('c-sites').querySelectorAll('input:checked'), function (t) { return t.value; });
    var people = Array.prototype.map.call($('c-people').children, function (li) {
      return { email: li.querySelector('input').value, role: li.querySelector('select').value };
    });
    var id = isNew ? $('c-id').value.trim().toLowerCase() : state.editing.id;
    var out = clientBody(id, $('c-name').value, sites, people, isNew, state.clients.map(function (c) { return c.id; }));
    if (out.error) { say('editor-msg', out.error); return; }
    $('save').disabled = true;
    var path = '/api/admin/leads/clients' + (isNew ? '' : '/' + encodeURIComponent(id));
    call(path, { method: 'POST', body: out.body })
      .then(function () { closeEditor(); say('dash-msg', out.body.name + ' was saved.'); return load(); })
      .catch(function (e) { say('editor-msg', e.message); })
      .then(function () { $('save').disabled = false; });
  }

  // ---------- sign-in ----------
  function login(ev) {
    ev.preventDefault();
    say('signin-msg', '');
    call('/api/teacher/login', { method: 'POST', anonymous: true, body: { username: $('username').value, password: $('password').value } })
      .then(function (data) { $('password').value = ''; store(data.session); return load(); })
      .catch(function (e) { say('signin-msg', e.message); });
  }

  function start() {
    $('open-app').href = appAddress(location.hostname);
    $('login').addEventListener('submit', login);
    $('signout').addEventListener('click', function () { store(null); show('signin'); });
    $('add').addEventListener('click', function () { openEditor(null); });
    $('cancel').addEventListener('click', closeEditor);
    $('add-person').addEventListener('click', function () { personRow(null); });
    $('editor').addEventListener('submit', save);
    $('c-name').addEventListener('input', function () {
      if (!state.editing && !$('c-id').dataset.touched) $('c-id').value = slugify($('c-name').value);
    });
    $('c-id').addEventListener('input', function () { $('c-id').dataset.touched = '1'; });
    if (store()) load(); else show('signin');
  }

  window.leadClientsTest = { appAddress: appAddress, slugify: slugify, clientBody: clientBody }; // for tests/test_lead_app.mjs
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
