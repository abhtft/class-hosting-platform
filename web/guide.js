// The interactive user guide (web/guide.html). Every slide is plain HTML in the page, so the guide reads top to bottom without
// this script; the script turns it into slides with parts, a progress bar, Back and Next, a practice Make live, checklists and a
// glossary search. It builds elements only with createElement and textContent, never from HTML strings, and stores nothing but the reader's
// place, ticks and theme in this browser.
{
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
    $('g-theme').textContent = root.dataset.theme === 'light' ? 'Dark' : 'Light';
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
    $('g-all').textContent = all ? 'Back to slides' : 'Show this part as one page';

    const dots = list.map((s, i) => {
      const d = document.createElement('button');
      d.type = 'button';
      d.setAttribute('aria-label', `Slide ${i + 1}: ${s.dataset.title}`);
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
    $('g-next').textContent = index === list.length - 1 && !last ? `Next: ${PARTS[p + 1].name} →` : 'Next →';

    const before = PARTS.slice(0, p).reduce((n, x) => n + byPart[x.key].length, 0);
    $('g-bar').style.width = `${all ? (100 * (p + 1)) / PARTS.length : (100 * (before + index + 1)) / total}%`;
    const left = Math.max(1, Math.round((PARTS[p].minutes * (list.length - index - 1)) / list.length));
    $('g-where').textContent = all
      ? `${PARTS[p].name}: all ${list.length} slides`
      : `${PARTS[p].name} · slide ${index + 1} of ${list.length} · ${index === list.length - 1 ? 'last slide of this part' : `about ${left} min left in this part`}`;

    const hash = all ? `#${part}-all` : `#${part}-${index + 1}`;
    if (location.hash !== hash) history.replaceState(null, '', hash);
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
    sim('[data-sim-preview]').textContent = `Version ${version}`;
    sim('[data-sim-live]').textContent = live ? `Version ${live}` : 'Nothing yet';
    if (message) sim('[data-sim-log]').textContent = message;
  };
  for (const b of document.querySelectorAll('[data-sim]')) {
    b.onclick = () => {
      const act = b.dataset.sim;
      if (act === 'publish') { version += 1; show(`Version ${version} is on the preview. The live site has not changed.`); }
      if (act === 'live') {
        if (live === version) show('The live site already shows this version.');
        else { earlier.push(live); live = version; show(`Version ${version} is live. Visitors see it now.`); }
      }
      if (act === 'undo') {
        if (!earlier.length) show('Nothing to undo yet: press Make live first.');
        else { live = earlier.pop(); show(live ? `Back to version ${live} on the live site.` : 'The live site is back to how it was before your first Make live.'); }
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
      $('g-count').textContent = t ? `${n} of ${rows.length} words` : '';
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
