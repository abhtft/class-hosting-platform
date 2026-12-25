/* Lead card for student sites (docs/LEADS.md). The floating Enquire button is a chat symbol; its word shows on hover, on keyboard focus and
   for a few seconds the first time a visitor sees it. Added by the platform to a project's pages only while the teacher has lead analytics switched on.
   No cookies and no other scripts. A random visitor id and a few dates are kept in localStorage; where the visitor came from (utm_*, fbclid,
   gclid) is kept for the tab in sessionStorage. A page opts out with <meta name="lead-widget" content="off">; any form with the attribute
   data-lead opens this card, filled in, so the visitor still sees the notice before sending.
   Placing it: any element with the attribute data-class-enquire (a button or link anywhere on the page) opens the same card; its value, such as a
   course name, fills the form. The floating Enquire pill then stays away on that page, and so it does with
   <meta name="lead-widget" content="button-off">. The teacher's settings choose the pill's side (button: right, left or off) and how far it
   is raised (lift, in pixels) so it clears a site's own bottom bars. The form, its checks and where it is sent are the same however it opens.
   Taps: a tap on a call, WhatsApp or e-mail link is counted (POST /v1/tap: the kind, the page, the campaign and the random visitor id; never the number
   or the link's text). It never delays or blocks the call. When the visitor comes back to the page, the card asks once "Could not reach us?".
   In an app built on the kit's AppShell it hands over to the app's attention manager (window.classAttention): the pill and the card wait their
   turn with the app's other floating things, the pill stays away while the app shows its own <InquiryCta> button (which opens this card through
   window.classLead), and the colours follow the app's theme. Without the manager the floating pill works as before. Grey, never a fixed
   blue, where the app has no theme. */
(function () {
  'use strict';
  var me = document.currentScript || document.querySelector('script[data-site][src*="/v1/lead.js"]');
  if (!me || window.__classPlatformLeads) return;
  window.__classPlatformLeads = true;
  var site = me.getAttribute('data-site');
  var base = me.src.replace(/\/v1\/lead\.js.*$/, '');
  var DAY = 864e5, BACK_MS = 18e5; // the follow-up card opens only within 30 minutes of a tap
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

  var ACCENT = 'var(--ui-accent,#4b5563)', ON_ACCENT = 'var(--ui-accent-text,#fff)', SURFACE = 'var(--ui-surface,#fff)', TEXT = 'var(--ui-text,#111827)',
    MUTED = 'var(--ui-text-muted,#4b5563)', LINE = 'var(--ui-border,#d1d5db)', FIELD = 'var(--ui-bg,#fff)', FOCUS = 'var(--ui-focus,#111827)';
  var INTRO_MS = 6000;
  var TYPING_MS = 5000; // how long a card that opens by itself waits before looking again whether the visitor is still typing
  var CSS = ':host{all:initial}*{box-sizing:border-box;font-family:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}' +
    '.pill{position:fixed;right:16px;bottom:16px;z-index:2147483000;display:inline-flex;align-items:center;justify-content:center;min-width:48px;height:48px;border:0;border-radius:999px;padding:0 13px;background:' + ACCENT + ';color:' + ON_ACCENT + ';font-size:14px;font-weight:600;box-shadow:0 4px 14px rgba(0,0,0,.2);cursor:pointer}' +
    '.pill svg{flex:none;width:22px;height:22px}.pill span{max-width:0;overflow:hidden;white-space:nowrap}' +
    '.pill[data-intro] span,.pill:focus-visible span{max-width:12em;margin:0 3px 0 8px}@media (hover:hover){.pill:hover span{max-width:12em;margin:0 3px 0 8px}}' +
    '.card{position:fixed;right:16px;bottom:16px;z-index:2147483001;width:min(380px,calc(100vw - 32px));max-height:calc(100vh - 32px);overflow:auto;background:' + SURFACE + ';color:' + TEXT + ';border:1px solid ' + LINE + ';border-radius:14px;box-shadow:0 10px 40px rgba(0,0,0,.25);padding:18px;font-size:14px;line-height:1.4}' +
    'h2{margin:0 36px 4px 0;font-size:17px}p{margin:0 0 10px;color:' + MUTED + '}label{display:block;margin:8px 0 2px;font-weight:600;font-size:13px}' +
    'input,select,textarea{width:100%;min-height:40px;padding:8px 10px;border:1px solid ' + LINE + ';border-radius:8px;font-size:14px;color:' + TEXT + ';background:' + FIELD + '}textarea{height:56px;resize:vertical}' +
    '.check{display:flex;gap:8px;align-items:flex-start;font-weight:400;margin-top:10px}.check input{width:24px;min-height:24px;height:24px;margin:0;flex:none}' +
    '.small{font-size:12px;color:' + MUTED + ';margin-top:10px}.small a{color:inherit;text-decoration:underline}.err{color:var(--ui-danger,#b91c1c);font-size:13px;min-height:1em;margin-top:8px}' +
    '.send{margin-top:10px;width:100%;min-height:44px;border:0;border-radius:8px;padding:10px;background:' + ACCENT + ';color:' + ON_ACCENT + ';font-size:15px;font-weight:600;cursor:pointer}.send[disabled]{opacity:.6}' +
    '.x{position:absolute;top:6px;right:6px;width:40px;height:40px;border:0;border-radius:999px;background:none;font-size:22px;line-height:1;color:' + MUTED + ';cursor:pointer}.hp{position:absolute;left:-9999px;width:1px;height:1px;overflow:hidden}' +
    'button:focus-visible,input:focus-visible,select:focus-visible,textarea:focus-visible,a:focus-visible{outline:3px solid ' + FOCUS + ';outline-offset:2px}' +
    '@media (prefers-reduced-motion:no-preference){.pill,.card{animation:cpl-in .2s ease-out}}@keyframes cpl-in{from{opacity:0;transform:translateY(8px)}to{opacity:1;transform:none}}';

  function chatIcon() { // a speech bubble with three dots
    var ns = 'http://www.w3.org/2000/svg';
    var svg = document.createElementNS(ns, 'svg');
    var path = document.createElementNS(ns, 'path');
    [['viewBox', '0 0 24 24'], ['fill', 'none'], ['stroke', 'currentColor'], ['stroke-width', '2'], ['stroke-linecap', 'round'],
      ['stroke-linejoin', 'round'], ['aria-hidden', 'true']].forEach(function (a) { svg.setAttribute(a[0], a[1]); });
    path.setAttribute('d', 'M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2zM8 10h.01M12 10h.01M16 10h.01');
    svg.appendChild(path);
    return svg;
  }

  // Which kind of contact link this is and whose number it calls: { kind, digits }, or null for any other link (a "share on WhatsApp" link too).
  function contactOf(href) {
    var h = String(href || '').trim(), m;
    if ((m = /^tel:(.*)$/i.exec(h))) { m = digitsOf(m[1]); return m ? { kind: 'call', digits: m } : null; }
    if (/^mailto:[^?]/i.test(h)) return { kind: 'email', digits: '' };
    if ((m = /^(?:https?:)?\/\/(?:www\.)?wa\.me\/([^?#]+)/i.exec(h))) return /^(message|qr)\//i.test(m[1]) ? { kind: 'whatsapp', digits: '' } : digitsOf(m[1]) ? { kind: 'whatsapp', digits: digitsOf(m[1]) } : null;
    if (/^((?:https?:)?\/\/api\.whatsapp\.com\/|whatsapp:)/i.test(h)) {
      m = /[?&]phone=([^&#]+)/i.exec(h);
      m = m ? digitsOf(m[1]) : '';
      return m ? { kind: 'whatsapp', digits: m } : null;
    }
    return null;
  }
  function digitsOf(text) {
    try { text = decodeURIComponent(text); } catch (e) { /* keep it as it is */ }
    return String(text).split(/[;,?]/)[0].replace(/\D/g, '');
  }
  // The site's own numbers (the teacher's list). An empty list: every number counts. Compared by the last 10 digits, so 0 and +91 make no difference.
  function isOurs(digits, numbers) {
    if (!digits || !numbers || !numbers.length) return true;
    return numbers.some(function (n) { return String(n).replace(/\D/g, '').slice(-10) === digits.slice(-10); });
  }
  // A WhatsApp link with a short code in its ready-written text, so the chat that follows can be matched to this page and campaign. Null: leave it alone.
  function newCode() {
    var bytes = new Uint8Array(6);
    window.crypto.getRandomValues(bytes);
    return Array.prototype.map.call(bytes, function (b) { return '23456789ABCDEFGHJKLMNPQRSTUVWXYZ'.charAt(b & 31); }).join('');
  }
  function withCode(href, code) {
    var cut = href.indexOf('#'), hash = cut < 0 ? '' : href.slice(cut), url = cut < 0 ? href : href.slice(0, cut), ref = '(Ref%20' + code + ')';
    var text = /([?&]text=)([^&]*)/i.exec(url);
    if (text) return url.slice(0, text.index) + text[1] + (text[2] || 'Hello') + '%20' + ref + url.slice(text.index + text[0].length) + hash;
    return url + (url.indexOf('?') < 0 ? '?' : '&') + 'text=Hello%20' + ref + hash;
  }
  function markLink(link, href, code) {
    var marked = withCode(href, code);
    link.setAttribute('href', marked);
    setTimeout(function () { if (link.getAttribute('href') === marked) link.setAttribute('href', href); }, 1000); // the page keeps its own link
  }
  function sendTap(body) {
    var text = JSON.stringify(body), url = base + '/v1/tap';
    try { if (navigator.sendBeacon && navigator.sendBeacon(url, text)) return; } catch (e) { /* blocked: the way below */ }
    try { fetch(url, { method: 'POST', mode: 'cors', credentials: 'omit', keepalive: true, body: text }).catch(function () { /* only a count is lost */ }); } catch (e) { /* the same */ }
  }
  function followUpWords() {
    return /^hi\b/i.test(document.documentElement.lang || '') ?
      { heading: 'हमसे बात नहीं हो पाई?', intro: 'अपना नंबर छोड़ दें, हम आपको कॉल करेंगे।' } :
      { heading: 'Could not reach us?', intro: 'Leave your number and we will call you.' };
  }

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
    var host = el('div', { 'data-class-platform': 'leads' });
    document.body.appendChild(host);
    var root = host.attachShadow ? host.attachShadow({ mode: 'open' }) : host;
    root.appendChild(el('style', { text: CSS }));
    var pill = el('button', { class: 'pill', type: 'button', 'aria-label': 'Enquire', onclick: function () { open(null, true); } },
      [chatIcon(), el('span', { text: 'Enquire' })]);
    root.appendChild(pill);
    var side = cfg.button === 'left' ? 'left' : 'right', raise = Math.max(0, Math.min(200, +cfg.lift || 0));
    var pageOff = !!document.querySelector('meta[name="lead-widget"][content="button-off"]');
    function placeAt(node) { node.style[side] = '16px'; node.style[side === 'left' ? 'right' : 'left'] = 'auto'; }
    placeAt(pill);
    function ownButton() { return !!document.querySelector('[data-class-enquire]'); } // the page placed its own Enquire button
    var card = null, openedAt = 0, focusOnShow = false, cardByVisitor = false;

    // The app's attention manager, when the app has one (kit AppShell): one floating thing at a time. visible is whether it is our turn.
    var manager = null, visible = true;
    function findManager() {
      var m = window.classAttention;
      if (m && m.version === 1 && m !== manager) {
        manager = m;
        visible = false;
        window.addEventListener('class-attention-change', want);
      }
      return manager;
    }
    function pillWanted() { // not when the teacher hid it, the page said button-off, the page has its own button, or the app shows <InquiryCta>
      return cfg.button !== 'off' && !pageOff && !ownButton() && !(manager && manager.inline('inquiry'));
    }
    // Without the manager (a site on an older kit), an older install.js may draw its Install bar in this same corner: sit above it.
    // The teacher's lift raises both above the site's own bottom bars. The button also clears a bar it finds there by itself (bottomBar);
    // the open card may cover such a bar, so that it is never pushed off the top of a small screen.
    function lift() {
      var bar = !manager && document.querySelector && document.querySelector('.install-bar');
      var up = (bar && !bar.hidden && bar.offsetHeight ? bar.offsetHeight + 24 : 16) + raise;
      var clear = bottomBar(side === 'left' ? 40 : window.innerWidth - 40);
      pill.style.bottom = Math.max(up, clear ? clear + 8 : 0) + 'px';
      if (card) card.style.bottom = up + 'px';
    }
    var queued = false, hadOwn = ownButton();
    function changed() { // the page changed: the install bar may have moved, or the page's own script added or removed an Enquire button
      if (queued) return;
      queued = true;
      (window.requestAnimationFrame ? function (f) { window.requestAnimationFrame(f); } : function (f) { setTimeout(f, 50); })(function () {
        queued = false;
        lift();
        if (ownButton() !== hadOwn) { hadOwn = !hadOwn; want(); }
      });
    }
    if (window.MutationObserver) new window.MutationObserver(changed).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['hidden', 'style', 'class', 'data-class-enquire'] });
    window.addEventListener('resize', changed);
    setTimeout(changed, 800); // a menu that slides in, or that the app draws after its data arrived
    setTimeout(changed, 2500);
    function introduce() { // once per visitor: show the word beside the symbol, then fold it away
      if (store.get('intro')) return;
      store.set('intro', String(Date.now()));
      pill.setAttribute('data-intro', '');
      setTimeout(function () { pill.removeAttribute('data-intro'); }, INTRO_MS);
    }
    function render() {
      lift();
      pill.style.display = visible && !card && pillWanted() ? '' : 'none';
      if (pill.style.display === '') introduce();
      if (card) {
        card.style.display = visible ? '' : 'none';
        if (visible && focusOnShow) { focusOnShow = false; var first = card.querySelector('input[name=name]'); if (first) first.focus({ preventScroll: true }); }
      }
    }
    // A card the visitor opened with a tap comes before everything else; a card that opened by itself, and the pill, wait their turn.
    function want() {
      if (!findManager()) { visible = true; render(); return; }
      if (card || pillWanted()) {
        manager.request('lead', {
          priority: card && cardByVisitor ? 50 : 20,
          show: function () { visible = true; render(); },
          hide: function () { visible = false; render(); }
        });
      } else {
        manager.release('lead');
      }
      render();
    }
    window.addEventListener('class-attention-ready', function () { want(); });

    function typing() { // the visitor is in one of the page's own fields: a card now would interrupt them
      var a = document.activeElement;
      return !!a && (a.isContentEditable === true || /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName || ''));
    }
    function close() {
      if (card) { card.remove(); card = null; }
      store.set('seen', String(Date.now()));
      want();
    }
    function open(prefill, byVisitor, words) {
      if (card) return;
      prefill = prefill || {};
      openedAt = Date.now();
      var f = {};
      function field(name, label, type, extra) {
        f[name] = el(type === 'textarea' ? 'textarea' : 'input', Object.assign({ name: name, id: 'cpl-' + name }, type === 'textarea' ? {} : { type: type }, extra || {}));
        if (prefill[name]) f[name].value = prefill[name];
        return [el('label', { for: 'cpl-' + name, text: label }), f[name]];
      }
      var err = el('div', { class: 'err', role: 'alert' });
      var kids = [el('button', { class: 'x', type: 'button', 'aria-label': 'Close', text: '\u00d7', onclick: close }),
        el('h2', { id: 'cpl-title', text: words ? words.heading : cfg.heading }), el('p', { text: words ? words.intro : cfg.intro })]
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
      placeAt(card);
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
      cardByVisitor = byVisitor === true;
      focusOnShow = cardByVisitor; // a card that opened by itself never takes the keyboard from what the visitor is doing
      want();
    }
    want();
    // <InquiryCta> in the app opens the card from the app's own button
    window.classLead = { open: function (prefill) { open(prefill && typeof prefill === 'object' ? { interest: String(prefill.interest || '').slice(0, 120) } : null, true); } };
    try { window.dispatchEvent(new Event('class-lead-ready')); } catch (e) { /* very old browser */ }

    // Any element marked data-class-enquire opens the card, also one the page's own script adds later. Its value fills "interested in" when it
    // is one of the choices, else the message. A link keeps working as a link while the card is off, because then nothing listens.
    document.addEventListener('click', function (e) {
      var t = e.target && e.target.closest ? e.target.closest('[data-class-enquire]') : null;
      if (!t || e.defaultPrevented || e.button > 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      e.preventDefault();
      var v = String(t.getAttribute('data-class-enquire') || '').trim().slice(0, 120), pre = {};
      if (v) { if (cfg.interests && cfg.interests.indexOf(v) >= 0) pre.interest = v; else pre.note = v; }
      open(pre, true);
    });

    // Forms the student marked with data-lead open the card, filled in from the form.
    Array.prototype.forEach.call(document.querySelectorAll('form[data-lead]'), function (form) {
      form.addEventListener('submit', function (e) {
        e.preventDefault();
        var d = new FormData(form), pre = {};
        ['name', 'phone', 'email', 'interest'].forEach(function (k) { if (d.get(k)) pre[k] = String(d.get(k)); });
        if (d.get('message') || d.get('note')) pre.note = String(d.get('message') || d.get('note')).slice(0, 300);
        open(pre, true);
      });
    });

    // Taps on contact links. In the capture phase, so a page that stops its own clicks is still counted; found by the click, so links added later
    // count too. It never calls preventDefault and never waits: the call, the chat or the mail opens exactly as before.
    document.addEventListener('click', function (e) {
      try {
        var link = e.target && e.target.closest && !e.target.closest('[data-class-enquire]') ? e.target.closest('[href]') : null; // an Enquire link opens the card instead
        var to = link && contactOf(link.getAttribute('href'));
        if (!to || !isOurs(to.digits, cfg.numbers)) return;
        store.set('tap', String(Date.now()));
        var href = link.getAttribute('href'), code = '';
        try { if (to.kind === 'whatsapp' && to.digits && !/\(Ref(%20|\+| )[2-9A-Z]{6}\)/.test(href)) code = newCode(); } catch (err) { /* no code: the link opens as it is */ }
        sendTap(Object.assign({}, src, { site: site, kind: to.kind, page: location.pathname.slice(0, 200), vid: vid() }, code ? { code: code } : {}));
        if (code) markLink(link, href, code);
      } catch (err) { /* counting must never stand in the way of a call */ }
    }, true);

    // Back from the call or the chat: ask once for a number. Not after a form in the last 90 days, and at most one such card a week.
    function back() {
      var now = Date.now(), tap = +store.get('tap') || 0;
      if (!cfg.followup || card || !tap || now - tap > BACK_MS || document.visibilityState === 'hidden' || typing()) return;
      if (now - (+store.get('sent') || 0) < 90 * DAY || now - (+store.get('back') || 0) < 7 * DAY) return;
      store.set('back', String(now));
      store.set('seen', String(now)); // the card that opens by itself waits a week too
      store.set('tap', '0');
      open(null, false, followUpWords());
    }
    var left = false; // on some phones "Call?" is only a sheet over the page: the page loses the focus but is never hidden
    document.addEventListener('visibilitychange', function () { if (document.visibilityState !== 'hidden') back(); });
    window.addEventListener('pageshow', back);
    window.addEventListener('blur', function () { left = true; });
    window.addEventListener('focus', function () { if (left) { left = false; back(); } });
    back(); // the link opened in this same tab and the visitor pressed Back: the page starts again

    // Open by itself at most once a week, and not for 90 days after a form was sent.
    var seen = +store.get('seen') || 0, sent = +store.get('sent') || 0;
    if (cfg.trigger === 'button' || Date.now() - seen < 7 * DAY || Date.now() - sent < 90 * DAY) return;
    var fired = false, holding = false;
    function auto() {
      if (fired || holding) return;
      if (typing()) { holding = true; setTimeout(function () { holding = false; auto(); }, TYPING_MS); return; }
      fired = true;
      if (Date.now() - (+store.get('seen') || 0) >= 7 * DAY) open(); // the follow-up card may have opened meanwhile
    }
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
