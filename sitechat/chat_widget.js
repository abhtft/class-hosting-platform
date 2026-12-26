/* Studio chat on a client's site (docs/SITE_CHAT.md). One script line added by the platform when the teacher switches Studio chat on.
   No cookies, no other scripts, no libraries. The conversation is kept for this tab only (sessionStorage) and goes back with each message so the
   bot can follow it; nothing is kept on the server. A page opts out with <meta name="studio-chat" content="off">. Replies are shown as text, never
   as HTML. When the bot cannot help, the panel offers the site's Lead card form (if the teacher switched it on) or a fixed "contact us" line. */
(function () {
  'use strict';
  var me = document.currentScript || document.querySelector('script[data-site][src*="/v1/chat.js"]');
  if (!me || window.__studioChat) return;
  window.__studioChat = true;
  var site = me.getAttribute('data-site') || '';
  var base = me.src.replace(/\/v1\/chat\.js.*$/, '');
  var MAX_TURNS = 6;
  var optOut = document.querySelector('meta[name="studio-chat"]');
  if (optOut && String(optOut.getAttribute('content')).toLowerCase() === 'off') return;

  // Where the visitor came from, as the lead card reads it: this page's address, else what the card kept for the tab.
  function campaign() {
    var keys = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content', 'fbclid', 'gclid'], out = {}, any = false;
    try {
      var q = new URLSearchParams(location.search);
      keys.forEach(function (k) { if (q.get(k)) { out[k] = q.get(k).slice(0, 200); any = true; } });
    } catch (e) { /* an old browser */ }
    try { if (!any) out = JSON.parse(sessionStorage.getItem('cpl_src') || '{}') || {}; } catch (e) { /* storage blocked */ }
    try {
      var r = document.referrer && new URL(document.referrer);
      if (r && r.host !== location.host) out.ref = r.host;
    } catch (e) { /* no referrer */ }
    return out;
  }
  var came = campaign();  // read when the page opens, as the address may change later

  var memory = {
    key: 'csc_' + site,
    read: function () { try { var v = JSON.parse(sessionStorage.getItem(this.key) || '[]'); return Array.isArray(v) ? v : []; } catch (e) { return []; } },
    write: function (turns) { try { sessionStorage.setItem(this.key, JSON.stringify(turns.slice(-MAX_TURNS))); } catch (e) { /* private mode */ } }
  };

  function el(tag, attrs, kids) {
    var n = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (k) {
      if (k === 'text') n.textContent = attrs[k]; else if (k.slice(0, 2) === 'on') n.addEventListener(k.slice(2), attrs[k]); else n.setAttribute(k, attrs[k]);
    });
    (kids || []).forEach(function (c) { if (c) n.appendChild(c); });
    return n;
  }

  var CSS = ':host{all:initial}*{box-sizing:border-box;font-family:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}' +
    '.bubble{position:fixed;left:16px;z-index:2147483000;min-width:48px;min-height:48px;border:0;border-radius:999px;padding:12px 18px;background:#111827;color:#fff;font-size:15px;font-weight:600;box-shadow:0 4px 14px rgba(0,0,0,.25);cursor:pointer}' +
    '.panel{position:fixed;left:16px;z-index:2147483001;width:min(380px,calc(100vw - 32px));height:min(520px,calc(100vh - 96px));display:flex;flex-direction:column;background:#fff;color:#111827;border-radius:14px;box-shadow:0 10px 40px rgba(0,0,0,.25);font-size:14px;line-height:1.45;overflow:hidden}' +
    '.head{display:flex;align-items:center;justify-content:space-between;padding:12px 14px;background:#111827;color:#fff}.head h2{margin:0;font-size:16px}' +
    '.x{min-width:44px;min-height:44px;border:0;background:none;color:inherit;font-size:24px;line-height:1;cursor:pointer}' +
    '.log{flex:1;overflow-y:auto;padding:12px 14px;display:flex;flex-direction:column;gap:8px}' +
    '.msg{max-width:85%;padding:8px 12px;border-radius:12px;white-space:pre-wrap;word-wrap:break-word}.me{align-self:flex-end;background:#111827;color:#fff}.bot{align-self:flex-start;background:#f3f4f6}' +
    '.note{align-self:center;font-size:12px;color:#6b7280;text-align:center}' +
    '.row{display:flex;gap:8px;padding:10px;border-top:1px solid #e5e7eb}.row textarea{flex:1;min-height:44px;max-height:120px;padding:10px;border:1px solid #d1d5db;border-radius:10px;font-size:14px;resize:none;color:#111827;background:#fff}' +
    '.send{min-width:64px;min-height:44px;border:0;border-radius:10px;background:#111827;color:#fff;font-size:15px;font-weight:600;cursor:pointer}.send[disabled]{opacity:.6}' +
    '.lead{align-self:stretch;border:1px solid #e5e7eb;border-radius:12px;padding:10px}.lead label{display:block;margin:6px 0 2px;font-weight:600;font-size:13px}' +
    '.lead input,.lead select{width:100%;min-height:40px;padding:8px 10px;border:1px solid #d1d5db;border-radius:8px;font-size:14px;color:#111827;background:#fff}' +
    '.check{display:flex;gap:8px;align-items:flex-start;font-weight:400}.check input{width:auto;min-height:0;margin-top:3px}.small{font-size:12px;color:#6b7280;margin-top:8px}.small a{color:#111827}' +
    '.err{color:#b91c1c;font-size:13px;min-height:1em;margin-top:6px}.hp{position:absolute;left:-9999px;width:1px;height:1px;overflow:hidden}' +
    '@media (prefers-reduced-motion:no-preference){.panel{animation:rise .18s ease-out}@keyframes rise{from{transform:translateY(8px);opacity:0}to{transform:none;opacity:1}}}' +
    ':focus-visible{outline:3px solid #2563eb;outline-offset:2px}';

  fetch(base + '/v1/chat/config?site=' + encodeURIComponent(site), { mode: 'cors', credentials: 'omit' })
    .then(function (r) { return r.ok ? r.json() : { enabled: false }; })
    .then(function (cfg) { if (cfg && cfg.enabled) start(cfg); })
    .catch(function () { /* the site works without the chat */ });

  // A site's own bar along the bottom (a phone menu, a cookie line): how high from the bottom a button at x must start to clear it, or 0.
  // Only something fixed or sticky, at the bottom edge and at most a quarter of the screen counts, so a full-screen backdrop never moves the button.
  function bottomBar(x) {
    if (!document.elementsFromPoint || !window.getComputedStyle) return 0;
    var h = window.innerHeight, up = 0;
    [8, 40, 72].forEach(function (dy) {
      (document.elementsFromPoint(x, h - dy) || []).some(function (node) {
        if (node.getAttribute && node.getAttribute('data-class-platform')) return false; // our own buttons
        for (var e = node; e && e !== document.body && e !== document.documentElement; e = e.parentElement) {
          var pos = window.getComputedStyle(e).position;
          if (pos !== 'fixed' && pos !== 'sticky') continue;
          var r = e.getBoundingClientRect();
          if (r.height && r.height <= h / 4 && h - r.bottom <= 32) up = Math.max(up, Math.round(h - r.top));
          return true;
        }
        return false;
      });
    });
    return up;
  }

  function start(cfg) {
    var host = el('div', { 'data-class-platform': 'studio-chat' });
    document.body.appendChild(host);
    var root = host.attachShadow ? host.attachShadow({ mode: 'open' }) : host;
    root.appendChild(el('style', { text: CSS }));
    var bubble = el('button', { class: 'bubble', type: 'button', 'aria-label': 'Open chat', 'aria-expanded': 'false', text: cfg.title || 'Chat', onclick: open });
    root.appendChild(bubble);
    var panel = null, log = null, input = null, send = null, leadShown = false;

    // The kit's update bar sits in the same corner: stay above it while it shows. The button also clears the site's own bottom bar (bottomBar).
    function place() {
      var bar = document.getElementById('app-update-bar');
      var lift = bar && bar.offsetHeight ? bar.offsetHeight + 24 : 16;
      var clear = bottomBar(40);
      bubble.style.bottom = Math.max(lift, clear ? clear + 8 : 0) + 'px';
      if (panel) panel.style.bottom = lift + 'px';
    }
    var queued = false;
    function changed() { // many page changes become one look
      if (queued) return;
      queued = true;
      setTimeout(function () { queued = false; place(); }, 100);
    }
    place();
    if (window.MutationObserver) new MutationObserver(changed).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['hidden', 'style', 'class'] });
    if (window.addEventListener) window.addEventListener('resize', changed);
    if (typeof setTimeout === 'function') { setTimeout(place, 800); setTimeout(place, 2500); }

    function line(cls, text) {
      var n = el('div', { class: 'msg ' + cls, text: String(text || '') });
      log.appendChild(n);
      log.scrollTop = log.scrollHeight;
      return n;
    }
    function note(text) { log.appendChild(el('div', { class: 'note', text: text })); log.scrollTop = log.scrollHeight; }

    function close() {
      if (panel) { panel.remove(); panel = null; }
      bubble.style.display = '';
      bubble.setAttribute('aria-expanded', 'false');
      bubble.focus({ preventScroll: true });
    }

    function open() {
      if (panel) return;
      bubble.style.display = 'none';
      bubble.setAttribute('aria-expanded', 'true');
      log = el('div', { class: 'log', role: 'log', 'aria-live': 'polite' });
      input = el('textarea', { 'aria-label': 'Your message', placeholder: 'Type your question', maxlength: '1000', rows: '1' });
      send = el('button', { class: 'send', type: 'submit', text: 'Send' });
      var form = el('form', { class: 'row' }, [input, send]);
      panel = el('div', { class: 'panel', role: 'dialog', 'aria-label': cfg.title || 'Chat' }, [
        el('div', { class: 'head' }, [el('h2', { text: cfg.title || 'Chat' }), el('button', { class: 'x', type: 'button', 'aria-label': 'Close chat', text: '×', onclick: close })]),
        log, form]);
      panel.addEventListener('keydown', function (e) { if (e.key === 'Escape') close(); });
      input.addEventListener('keydown', function (e) { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); ask(); } });
      form.addEventListener('submit', function (e) { e.preventDefault(); ask(); });
      root.appendChild(panel);
      place();
      line('bot', cfg.greeting || 'Hi!');
      memory.read().forEach(function (t) { line('me', t.c); line('bot', t.b); });
      input.focus({ preventScroll: true });
    }

    function ask() {
      var text = input.value.trim();
      if (!text || send.disabled) return;
      input.value = '';
      line('me', text);
      send.disabled = true;
      var waiting = el('div', { class: 'note', text: 'Typing…' });
      log.appendChild(waiting);
      var history = memory.read();
      var body = { site: site, text: text, history: history, page: { url: location.pathname.slice(0, 200), title: String(document.title || '').slice(0, 120) } };
      fetch(base + '/v1/chat', { method: 'POST', mode: 'cors', credentials: 'omit', body: JSON.stringify(body) })
        .then(function (r) { return r.json().catch(function () { return {}; }); })
        .then(function (d) {
          waiting.remove();
          var reply = d && typeof d.reply === 'string' ? d.reply : (d && d.error) || 'Sorry, something went wrong. Please try again.';
          line('bot', reply);
          if (d && typeof d.reply === 'string' && d.route !== 'limit' && d.route !== 'off' && d.route !== 'error') memory.write(history.concat([{ c: text, b: reply }]));
          if (d && d.lead) offerLead();
        })
        .catch(function () { waiting.remove(); note('Could not send. Check your connection and try again.'); })
        .then(function () { send.disabled = false; input.focus({ preventScroll: true }); });
    }

    function offerLead() {
      if (leadShown) return;
      leadShown = true;
      if (!cfg.lead_form) { note((cfg.lines && cfg.lines.contact) || 'Please contact us directly.'); return; }
      fetch(cfg.lead_form + '/v1/config?site=' + encodeURIComponent(site), { mode: 'cors', credentials: 'omit' })
        .then(function (r) { return r.ok ? r.json() : { enabled: false }; })
        .then(function (lc) { if (lc && lc.enabled) leadForm(lc); else note((cfg.lines && cfg.lines.contact) || 'Please contact us directly.'); })
        .catch(function () { note((cfg.lines && cfg.lines.contact) || 'Please contact us directly.'); });
    }

    function leadForm(lc) {
      var openedAt = Date.now(), f = {};
      function field(name, label, type) {
        f[name] = el('input', { name: name, id: 'csc-' + name, type: type });
        return [el('label', { for: 'csc-' + name, text: label }), f[name]];
      }
      var kids = [el('div', { text: 'Leave your details and we will get back to you.' })]
        .concat(field('name', 'Name', 'text'), field('phone', 'Phone', 'tel'));
      if (lc.interests && lc.interests.length) {
        f.interest = el('select', { id: 'csc-interest' }, [el('option', { value: '', text: 'Choose…' })].concat(lc.interests.map(function (i) { return el('option', { value: i, text: i }); })));
        kids.push(el('label', { for: 'csc-interest', text: 'Interested in' }), f.interest);
      }
      f.adult = el('input', { type: 'checkbox', id: 'csc-adult' });
      kids.push(el('label', { class: 'check', for: 'csc-adult' }, [f.adult, el('span', { text: lc.adult })]));
      f.website = el('input', { name: 'website', tabindex: '-1', autocomplete: 'off' });
      kids.push(el('div', { class: 'hp', 'aria-hidden': 'true' }, [f.website]));
      var err = el('div', { class: 'err', role: 'alert' });
      var go = el('button', { class: 'send', type: 'submit', text: 'Send my details' });
      var notice = el('div', { class: 'small', text: lc.consent + ' ' });
      if (lc.privacy_url) notice.appendChild(el('a', { href: lc.privacy_url, target: '_blank', rel: 'noopener', text: 'Privacy' }));
      kids.push(err, go, notice);
      var card = el('form', { class: 'lead' }, kids);
      card.addEventListener('submit', function (e) {
        e.preventDefault();
        err.textContent = '';
        if (!f.name.value.trim()) { err.textContent = 'Please give your name.'; return; }
        if (!f.phone.value.trim()) { err.textContent = 'Please give a phone number.'; return; }
        if (f.interest && !f.interest.value) { err.textContent = 'Please choose what you are interested in.'; return; }
        if (!f.adult.checked) { err.textContent = 'Please tick the box to confirm your age, or that you are a parent or guardian.'; return; }
        var body = { site: site, version: lc.version, name: f.name.value, phone: f.phone.value, email: '', interest: f.interest ? f.interest.value : '', note: '',
          adult: true, marketing: false, website: f.website.value, ms: Date.now() - openedAt, page: location.pathname.slice(0, 200), via: 'chat' };
        Object.keys(came).forEach(function (k) { body[k] = came[k]; });
        go.disabled = true;
        fetch(cfg.lead_form + '/v1/lead', { method: 'POST', mode: 'cors', credentials: 'omit', body: JSON.stringify(body) })
          .then(function (r) { return r.json().then(function (d) { return { ok: r.ok, d: d }; }); })
          .then(function (res) {
            if (!res.ok) { err.textContent = (res.d && res.d.error) || 'Something went wrong. Please try again.'; go.disabled = false; return; }
            card.replaceWith(el('div', { class: 'note', text: 'Thank you! We have your details and will contact you soon.' }));
          })
          .catch(function () { err.textContent = 'Could not send. Check your connection and try again.'; go.disabled = false; });
      });
      log.appendChild(card);
      log.scrollTop = log.scrollHeight;
    }
  }
})();
