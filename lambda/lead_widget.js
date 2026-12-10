/* Lead card for student sites (docs/LEADS.md). Added by the platform to a project's pages only while the teacher has lead analytics switched on.
   No cookies and no other scripts. A random visitor id and a few dates are kept in localStorage; where the visitor came from (utm_*, fbclid,
   gclid) is kept for the tab in sessionStorage. A page opts out with <meta name="lead-widget" content="off">; any form with the attribute
   data-lead opens this card, filled in, so the visitor still sees the notice before sending. */
(function () {
  'use strict';
  var me = document.currentScript || document.querySelector('script[data-site][src*="/v1/lead.js"]');
  if (!me || window.__classPlatformLeads) return;
  window.__classPlatformLeads = true;
  var site = me.getAttribute('data-site');
  var base = me.src.replace(/\/v1\/lead\.js.*$/, '');
  var DAY = 864e5;
  var store = {
    get: function (k) { try { return localStorage.getItem('cpl_' + k); } catch (e) { return null; } },
    set: function (k, v) { try { localStorage.setItem('cpl_' + k, v); } catch (e) { /* private mode */ } }
  };
  function vid() {
    var v = store.get('vid');
    if (!v) {
      var a = new Uint8Array(16);
      (window.crypto || window.msCrypto).getRandomValues(a);
      v = Array.prototype.map.call(a, function (b) { return ('0' + b.toString(16)).slice(-2); }).join('');
      store.set('vid', v);
    }
    return v;
  }
  function source() {
    var keys = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content', 'fbclid', 'gclid'];
    var q = new URLSearchParams(location.search), out = {}, any = false;
    keys.forEach(function (k) { if (q.get(k)) { out[k] = q.get(k).slice(0, 200); any = true; } });
    try {
      if (any) sessionStorage.setItem('cpl_src', JSON.stringify(out));
      else out = JSON.parse(sessionStorage.getItem('cpl_src') || '{}');
    } catch (e) { /* storage blocked */ }
    try {
      var r = document.referrer && new URL(document.referrer);
      if (r && r.host !== location.host) out.ref = r.host;
    } catch (e) { /* no referrer */ }
    return out;
  }
  var src = source();

  fetch(base + '/v1/config?site=' + encodeURIComponent(site), { mode: 'cors', credentials: 'omit' })
    .then(function (r) { return r.ok ? r.json() : { enabled: false }; })
    .then(function (cfg) { if (cfg && cfg.enabled) start(cfg); })
    .catch(function () { /* the site works without the card */ });

  function el(tag, attrs, kids) {
    var n = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (k) {
      if (k === 'text') n.textContent = attrs[k]; else if (k.slice(0, 2) === 'on') n.addEventListener(k.slice(2), attrs[k]); else n.setAttribute(k, attrs[k]);
    });
    (kids || []).forEach(function (c) { if (c) n.appendChild(c); });
    return n;
  }

  var CSS = ':host{all:initial}*{box-sizing:border-box;font-family:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}' +
    '.pill{position:fixed;right:16px;bottom:16px;z-index:2147483000;border:0;border-radius:999px;padding:10px 16px;background:#1d4ed8;color:#fff;font-size:14px;font-weight:600;box-shadow:0 4px 14px rgba(0,0,0,.2);cursor:pointer}' +
    '.card{position:fixed;right:16px;bottom:16px;z-index:2147483001;width:min(380px,calc(100vw - 32px));max-height:calc(100vh - 32px);overflow:auto;background:#fff;color:#111827;border-radius:14px;box-shadow:0 10px 40px rgba(0,0,0,.25);padding:18px;font-size:14px;line-height:1.4}' +
    'h2{margin:0 28px 4px 0;font-size:17px}p{margin:0 0 10px;color:#4b5563}label{display:block;margin:8px 0 2px;font-weight:600;font-size:13px}' +
    'input,select,textarea{width:100%;padding:8px 10px;border:1px solid #d1d5db;border-radius:8px;font-size:14px;color:#111827;background:#fff}textarea{height:56px;resize:vertical}' +
    '.check{display:flex;gap:8px;align-items:flex-start;font-weight:400;margin-top:10px}.check input{width:auto;margin-top:2px}' +
    '.small{font-size:12px;color:#6b7280;margin-top:10px}.small a{color:#1d4ed8}.err{color:#b91c1c;font-size:13px;min-height:1em;margin-top:8px}' +
    '.send{margin-top:10px;width:100%;border:0;border-radius:8px;padding:10px;background:#1d4ed8;color:#fff;font-size:15px;font-weight:600;cursor:pointer}.send[disabled]{opacity:.6}' +
    '.x{position:absolute;top:10px;right:12px;border:0;background:none;font-size:22px;line-height:1;color:#6b7280;cursor:pointer}.hp{position:absolute;left:-9999px;width:1px;height:1px;overflow:hidden}';

  function start(cfg) {
    var host = el('div', { 'data-class-platform': 'leads' });
    document.body.appendChild(host);
    var root = host.attachShadow ? host.attachShadow({ mode: 'open' }) : host;
    root.appendChild(el('style', { text: CSS }));
    var pill = el('button', { class: 'pill', type: 'button', text: 'Enquire', onclick: function () { open(); } });
    root.appendChild(pill);
    var card = null, openedAt = 0;

    function close() {
      if (card) { card.remove(); card = null; }
      pill.style.display = '';
      store.set('seen', String(Date.now()));
    }
    function open(prefill) {
      if (card) return;
      prefill = prefill || {};
      openedAt = Date.now();
      pill.style.display = 'none';
      var f = {};
      function field(name, label, type, extra) {
        f[name] = el(type === 'textarea' ? 'textarea' : 'input', Object.assign({ name: name, id: 'cpl-' + name }, type === 'textarea' ? {} : { type: type }, extra || {}));
        if (prefill[name]) f[name].value = prefill[name];
        return [el('label', { for: 'cpl-' + name, text: label }), f[name]];
      }
      var err = el('div', { class: 'err', role: 'alert' });
      var kids = [el('button', { class: 'x', type: 'button', 'aria-label': 'Close', text: '\u00d7', onclick: close }),
        el('h2', { id: 'cpl-title', text: cfg.heading }), el('p', { text: cfg.intro })]
        .concat(field('name', 'Your name', 'text', { autocomplete: 'name', maxlength: '80', required: 'required' }))
        .concat(field('phone', 'Phone (or e-mail below)', 'tel', { autocomplete: 'tel', maxlength: '20', inputmode: 'tel' }))
        .concat(field('email', 'E-mail', 'email', { autocomplete: 'email', maxlength: '120' }));
      if (cfg.interests && cfg.interests.length) {
        f.interest = el('select', { name: 'interest', id: 'cpl-interest', required: 'required' }, [el('option', { value: '', text: 'Choose one' })]
          .concat(cfg.interests.map(function (i) { return el('option', { value: i, text: i }); })));
        if (prefill.interest && cfg.interests.indexOf(prefill.interest) >= 0) f.interest.value = prefill.interest;
        kids.push(el('label', { for: 'cpl-interest', text: 'Interested in' }), f.interest);
      }
      kids = kids.concat(field('note', 'Message (optional)', 'textarea', { maxlength: '300' }));
      f.website = el('input', { name: 'website', tabindex: '-1', autocomplete: 'off' });
      kids.push(el('div', { class: 'hp', 'aria-hidden': 'true' }, [f.website]));
      f.adult = el('input', { type: 'checkbox', id: 'cpl-adult', required: 'required' });
      kids.push(el('label', { class: 'check', for: 'cpl-adult' }, [f.adult, el('span', { text: cfg.adult })]));
      if (cfg.marketing) {
        f.marketing = el('input', { type: 'checkbox', id: 'cpl-marketing' });
        kids.push(el('label', { class: 'check', for: 'cpl-marketing' }, [f.marketing, el('span', { text: cfg.marketing })]));
      }
      var send = el('button', { class: 'send', type: 'submit', text: 'Send' });
      kids.push(send, err);
      var notice = el('div', { class: 'small', text: cfg.consent + ' ' });
      if (cfg.privacy_url) notice.appendChild(el('a', { href: cfg.privacy_url, target: '_blank', rel: 'noopener', text: 'Privacy' }));
      kids.push(notice);
      card = el('form', { class: 'card', role: 'dialog', 'aria-labelledby': 'cpl-title', novalidate: 'novalidate' }, kids);
      card.addEventListener('keydown', function (e) { if (e.key === 'Escape') close(); });
      card.addEventListener('submit', function (e) {
        e.preventDefault();
        err.textContent = '';
        if (!f.name.value.trim()) { err.textContent = 'Please give your name.'; return; }
        if (!f.phone.value.trim() && !f.email.value.trim()) { err.textContent = 'Please give a phone number or an e-mail address.'; return; }
        if (f.interest && !f.interest.value) { err.textContent = 'Please choose what you are interested in.'; return; }
        if (!f.adult.checked) { err.textContent = 'Please tick the box to confirm your age, or that you are a parent or guardian.'; return; }
        var body = Object.assign({}, src, {
          site: site, version: cfg.version, name: f.name.value, phone: f.phone.value, email: f.email.value, interest: f.interest ? f.interest.value : '',
          note: f.note.value, adult: true, marketing: !!(f.marketing && f.marketing.checked), website: f.website.value, ms: Date.now() - openedAt,
          page: location.pathname.slice(0, 200), vid: vid(), lang: (document.documentElement.lang || navigator.language || '').slice(0, 10)
        });
        send.disabled = true;
        fetch(base + '/v1/lead', { method: 'POST', mode: 'cors', credentials: 'omit', body: JSON.stringify(body) })
          .then(function (r) { return r.json().then(function (d) { return { ok: r.ok, d: d }; }); })
          .then(function (res) {
            if (!res.ok) { err.textContent = (res.d && res.d.error) || 'Something went wrong. Please try again.'; send.disabled = false; return; }
            store.set('sent', String(Date.now()));
            card.replaceChildren(el('button', { class: 'x', type: 'button', 'aria-label': 'Close', text: '\u00d7', onclick: close }),
              el('h2', { text: 'Thank you!' }), el('p', { text: 'We have your details and will contact you soon.' }));
          })
          .catch(function () { err.textContent = 'Could not send. Check your connection and try again.'; send.disabled = false; });
      });
      root.appendChild(card);
      f.name.focus({ preventScroll: true });
    }

    // Forms the student marked with data-lead open the card, filled in from the form.
    Array.prototype.forEach.call(document.querySelectorAll('form[data-lead]'), function (form) {
      form.addEventListener('submit', function (e) {
        e.preventDefault();
        var d = new FormData(form), pre = {};
        ['name', 'phone', 'email', 'interest'].forEach(function (k) { if (d.get(k)) pre[k] = String(d.get(k)); });
        if (d.get('message') || d.get('note')) pre.note = String(d.get('message') || d.get('note')).slice(0, 300);
        open(pre);
      });
    });

    // Open by itself at most once a week, and not for 90 days after a form was sent.
    var seen = +store.get('seen') || 0, sent = +store.get('sent') || 0;
    if (cfg.trigger === 'button' || Date.now() - seen < 7 * DAY || Date.now() - sent < 90 * DAY) return;
    var fired = false;
    function auto() { if (!fired) { fired = true; open(); } }
    var delay = Math.max(5, +cfg.delay || 20) * 1000;
    var touch = window.matchMedia && window.matchMedia('(pointer: coarse)').matches;
    if (cfg.trigger === 'time') setTimeout(auto, delay);
    if (cfg.trigger === 'scroll' || (cfg.trigger === 'exit' && touch)) {
      setTimeout(auto, delay);
      window.addEventListener('scroll', function onScroll() {
        var h = document.documentElement.scrollHeight - window.innerHeight;
        if (h > 0 && window.scrollY / h >= 0.5) { window.removeEventListener('scroll', onScroll); auto(); }
      }, { passive: true });
    }
    if (cfg.trigger === 'exit' && !touch) {
      document.addEventListener('mouseout', function (e) { if (!e.relatedTarget && e.clientY <= 0) auto(); });
    }
  }
})();
