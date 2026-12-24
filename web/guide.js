// The interactive user guide (web/guide.html). Every slide is plain HTML in the page, so the guide reads top to bottom without
// this script; the script turns it into slides with parts, a progress bar, Back and Next, a practice Make live, checklists and a
// glossary search. It builds elements only with createElement and textContent, never from HTML strings, and stores nothing but the reader's
// place, ticks and theme in this browser.
{
  // guide.html is English, guide-hi.html is Hindi: same slides in the same order, so only the words this script writes differ.
  const hindi = document.documentElement.lang === 'hi';
  const T = hindi ? {
    light: 'Light', dark: 'Dark',
    asOnePage: 'इस हिस्से को एक page पर देखें', asSlides: 'Slides पर वापस',
    slide: (n, title) => `Slide ${n}: ${title}`,
    next: 'आगे →', nextPart: (name) => `आगे: ${name} →`,
    allSlides: (name, n) => `${name}: सभी ${n} slides`,
    where: (name, i, n, left) => `${name} · slide ${i} / ${n} · ${i === n ? 'इस हिस्से की आखिरी slide' : `इस हिस्से में लगभग ${left} मिनट बाकी`}`,
    version: (v) => `Version ${v}`, nothing: 'अभी कुछ नहीं',
    published: (v) => `Version ${v} preview पर है। Live site नहीं बदली।`,
    already: 'Live site पर पहले से यही version है।',
    madeLive: (v) => `Version ${v} live है। अब visitors को यही दिखता है।`,
    noUndo: 'अभी वापस लाने को कुछ नहीं: पहले Make live दबाएँ।',
    undone: (v) => (v ? `Live site पर version ${v} वापस आ गया।` : 'Live site पहले Make live से पहले जैसी हो गई।'),
    found: (n, total) => `${total} में से ${n} शब्द`,
  } : {
    light: 'Light', dark: 'Dark',
    asOnePage: 'Show this part as one page', asSlides: 'Back to slides',
    slide: (n, title) => `Slide ${n}: ${title}`,
    next: 'Next →', nextPart: (name) => `Next: ${name} →`,
    allSlides: (name, n) => `${name}: all ${n} slides`,
    where: (name, i, n, left) => `${name} · slide ${i} of ${n} · ${i === n ? 'last slide of this part' : `about ${left} min left in this part`}`,
    version: (v) => `Version ${v}`, nothing: 'Nothing yet',
    published: (v) => `Version ${v} is on the preview. The live site has not changed.`,
    already: 'The live site already shows this version.',
    madeLive: (v) => `Version ${v} is live. Visitors see it now.`,
    noUndo: 'Nothing to bring back yet: press Make live first.',
    undone: (v) => (v ? `Back to version ${v} on the live site.` : 'The live site is back to how it was before your first Make live.'),
    found: (n, total) => `${n} of ${total} words`,
  };
  const PARTS = [
    { key: 'start', name: 'Start', minutes: 3 },
    { key: 'admin', name: 'Admin', minutes: 10 },
    { key: 'user', name: 'User', minutes: 10 },
    { key: 'help', name: 'Help', minutes: 4 },
  ];
  const $ = (id) => document.getElementById(id);
  const store = {
    get(k) { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* private mode: nothing kept */ } },
  };
  const slides = [...document.querySelectorAll('#g-stage .slide')];
  const byPart = Object.fromEntries(PARTS.map((p) => [p.key, slides.filter((s) => s.dataset.part === p.key)]));
  const total = slides.length;
  let part = 'start';
  let index = 0;
  let all = false;

  // ---- theme: the portal's own choice on this device (portal-theme), dark unless it says light ----
  const root = document.documentElement;
  const hostTheme = root.dataset.theme;
  const savedTheme = () => { try { return localStorage.getItem('portal-theme'); } catch { return null; } };
  const applyTheme = () => {
    if (hostTheme) return;
    if (savedTheme() === 'light') root.dataset.theme = 'light';
    else delete root.dataset.theme;
    $('g-theme').textContent = root.dataset.theme === 'light' ? T.dark : T.light;
  };
  if (!hostTheme) {
    $('g-theme').hidden = false;
    $('g-theme').onclick = () => {
      try { localStorage.setItem('portal-theme', root.dataset.theme === 'light' ? 'dark' : 'light'); } catch { /* not kept */ }
      applyTheme();
    };
  }
  applyTheme();

  // ---- tabs ----
  for (const p of PARTS) {
    const b = document.createElement('button');
    b.type = 'button';
    b.dataset.tab = p.key;
    b.textContent = p.name;
    b.onclick = () => go(p.key, 0);
    $('g-tabs').append(b);
  }

  function draw() {
    const list = byPart[part];
    for (const s of slides) s.hidden = all ? s.dataset.part !== part : s !== list[index];
    $('g-stage').className = all ? 'all' : '';
    for (const b of $('g-tabs').children) b.setAttribute('aria-current', String(b.dataset.tab === part));
    $('g-nav').hidden = all;
    $('g-all').textContent = all ? T.asSlides : T.asOnePage;

    const dots = list.map((s, i) => {
      const d = document.createElement('button');
      d.type = 'button';
      d.setAttribute('aria-label', T.slide(i + 1, s.dataset.title));
      d.setAttribute('aria-current', String(i === index));
      d.onclick = () => go(part, i);
      return d;
    });
    $('g-dots').replaceChildren(...dots);

    const p = PARTS.findIndex((x) => x.key === part);
    const first = p === 0 && index === 0;
    const last = p === PARTS.length - 1 && index === list.length - 1;
    $('g-prev').disabled = first;
    $('g-next').disabled = last;
    $('g-next').textContent = index === list.length - 1 && !last ? T.nextPart(PARTS[p + 1].name) : T.next;

    const before = PARTS.slice(0, p).reduce((n, x) => n + byPart[x.key].length, 0);
    $('g-bar').style.width = `${all ? (100 * (p + 1)) / PARTS.length : (100 * (before + index + 1)) / total}%`;
    const left = Math.max(1, Math.round((PARTS[p].minutes * (list.length - index - 1)) / list.length));
    $('g-where').textContent = all ? T.allSlides(PARTS[p].name, list.length) : T.where(PARTS[p].name, index + 1, list.length, left);

    const hash = all ? `#${part}-all` : `#${part}-${index + 1}`;
    if (location.hash !== hash) history.replaceState(null, '', hash);
    $('g-lang').href = `${hindi ? 'guide.html' : 'guide-hi.html'}${hash}`; // the other language opens on the same slide
    store.set('guide-place', { part, index });
  }

  function go(key, i) {
    part = byPart[key] ? key : 'start';
    index = Math.min(Math.max(i, 0), byPart[part].length - 1);
    all = false;
    draw();
    window.scrollTo({ top: 0 });
  }

  function step(delta) {
    let p = PARTS.findIndex((x) => x.key === part);
    let i = index + delta;
    if (i >= byPart[part].length && p < PARTS.length - 1) { p += 1; i = 0; } else if (i < 0 && p > 0) { p -= 1; i = byPart[PARTS[p].key].length - 1; }
    go(PARTS[p].key, i);
  }

  function fromHash() {
    const m = /^#(start|admin|user|help)-(\d+|all)$/.exec(location.hash);
    if (!m) return false;
    part = m[1];
    if (m[2] === 'all') { all = true; index = 0; } else { all = false; index = Math.min(Number(m[2]) - 1, byPart[part].length - 1); }
    return true;
  }

  // ---- links between slides: data-go="admin" or "user:4" (slide number, from 1) ----
  for (const b of document.querySelectorAll('[data-go]')) {
    const [key, n] = b.dataset.go.split(':');
    b.onclick = () => go(key, (Number(n) || 1) - 1);
  }

  // ---- practice Make live (nothing real happens) ----
  let version = 1;
  let live = 0;
  const earlier = [];
  const sim = (sel) => document.querySelector(sel);
  const show = (message) => {
    sim('[data-sim-preview]').textContent = T.version(version);
    sim('[data-sim-live]').textContent = live ? T.version(live) : T.nothing;
    if (message) sim('[data-sim-log]').textContent = message;
  };
  for (const b of document.querySelectorAll('[data-sim]')) {
    b.onclick = () => {
      const act = b.dataset.sim;
      if (act === 'publish') { version += 1; show(T.published(version)); }
      if (act === 'live') {
        if (live === version) show(T.already);
        else { earlier.push(live); live = version; show(T.madeLive(version)); }
      }
      if (act === 'undo') {
        if (!earlier.length) show(T.noUndo);
        else { live = earlier.pop(); show(T.undone(live)); }
      }
    };
  }

  // ---- checklists (ticks kept in this browser) ----
  for (const ul of document.querySelectorAll('[data-chk]')) {
    const key = `guide-ticks-${ul.dataset.chk}`;
    const boxes = [...ul.querySelectorAll('input')];
    const saved = store.get(key) || [];
    boxes.forEach((c, i) => {
      c.checked = Boolean(saved[i]);
      c.onchange = () => store.set(key, boxes.map((x) => x.checked));
    });
  }
  for (const b of document.querySelectorAll('[data-clear]')) {
    b.onclick = () => {
      store.set(`guide-ticks-${b.dataset.clear}`, []);
      for (const c of document.querySelectorAll(`[data-chk="${b.dataset.clear}"] input`)) c.checked = false;
    };
  }

  // ---- glossary search ----
  const q = $('g-q');
  if (q) {
    q.hidden = false;
    const rows = [...$('g-gloss').tBodies[0].rows];
    q.oninput = () => {
      const t = q.value.trim().toLowerCase();
      let n = 0;
      for (const r of rows) { const hit = !t || r.textContent.toLowerCase().includes(t); r.hidden = !hit; n += hit ? 1 : 0; }
      $('g-count').textContent = t ? T.found(n, rows.length) : '';
    };
  }

  // ---- controls ----
  $('g-prev').onclick = () => step(-1);
  $('g-next').onclick = () => step(1);
  $('g-all').hidden = false;
  $('g-all').onclick = () => { all = !all; if (!all) index = 0; draw(); };
  addEventListener('keydown', (e) => {
    if (all || e.altKey || e.ctrlKey || e.metaKey || e.target.closest('input, textarea, select')) return;
    if (e.key === 'ArrowRight') step(1);
    else if (e.key === 'ArrowLeft') step(-1);
  });
  addEventListener('hashchange', () => { if (fromHash()) draw(); });

  if (!fromHash()) {
    const place = store.get('guide-place');
    if (place && byPart[place.part]) { part = place.part; index = Math.min(Number(place.index) || 0, byPart[part].length - 1); }
  }
  draw();
}
