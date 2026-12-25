// @vitest-environment jsdom
// A render of the real app in a fake browser: every top-level screen draws without a crash, and the sign-in gate works.
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { App } from './App';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

beforeAll(() => {
  window.matchMedia ??= ((q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, onchange: null, dispatchEvent: () => false })) as never;
  globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as never;
});

const NOW = Math.floor(Date.now() / 1000);
const LEADS = {
  available: true, total: 3, cut: false, retention_days: 180, class: { institute: '' }, statuses: [], removed: [],
  sources: { instagram: 2, direct: 1 },
  sites: [{ slug: 'alice', total: 3, new: 1, won: 1, week: 3, last_at: NOW, enabled: true }],
  leads: [
    { id: 'alice~1~a', slug: 'alice', created_at: NOW - 60, name: 'Riya S.', phone: '+919800000001', status: 'new', interests: ['Maths'], utm: { utm_source: 'instagram' } },
    { id: 'alice~2~b', slug: 'alice', created_at: NOW - 3600, name: 'Kabir M.', phone: '+919800000002', status: 'contacted', tags: ['hot'], utm: { utm_source: 'instagram' } },
    { id: 'alice~3~c', slug: 'alice', created_at: NOW - 86400, name: 'Tara P.', email: 'tara@example.com', status: 'won' },
  ],
};

const COVERAGE = {
  available: true, days: 30, warnings: 1,
  sites: [{ slug: 'alice', id: 'a1', name: 'Alice', tag: 'client', enabled: false, links: { call: 2, whatsapp: 1, email: 0 }, links_at: 1, taps: { call: 0, whatsapp: 0, email: 0 },
    leads: 0, last_lead: 0, chat_at: 0, warn: true }],
};
const CLIENTS_DATA = {
  app_url: 'https://leads.example.com',
  clients: [{ id: 'alice-shop', name: 'Alice Shop', sites: ['alice'], members: [{ email: 'client@example.com', role: 'owner' }] }],
};

const fetchMock = vi.fn(async (url: string) => {
  const body = url.includes('/api/admin/leads/clients') ? CLIENTS_DATA
    : url.includes('/api/admin/leads/coverage') ? COVERAGE
    : url.includes('/api/admin/leads') ? LEADS
    : url.includes('/api/admin/tokens') ? { tokens: [{ id: 't1', slug: 'alice', student_name: 'Alice', status: 'active' }] }
    : url.includes('/api/admin/requests') ? { requests: [], limit_requests: [] }
    : url.includes('/api/admin/access-requests') ? { requests: [] }
    : url.includes('/api/admin/resource-requests') ? { waiting: [] }
    : url.includes('/api/admin/feedback') ? { portal: [] } : {};
  return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
});

// A class with one of every Inbox kind waiting, an expiring project and a recent deploy.
const TOKENS = [
  { id: 't1', slug: 'alice', student_name: 'Alice', status: 'active', created_at: NOW - 30 * 86400, expires_at: NOW + 2 * 86400, warn_at: NOW - 86400, last_deploy_at: NOW - 600,
    regen: { state: 'pending', requested_at: NOW - 5000, note: 'Exams next week' }, token_stored: true, token_viewable: true, hint: 'abcd', url: 'https://alice.example.com/',
    backend: { available: true, enabled: true, state: 'ready', usage: { used: 10, limit: 100, period: 'day' } }, ai: { available: true, enabled: false, limit_usd: 2, used_usd: 0, period: 'month' },
    leads: { available: true, enabled: true, heading: 'Enquire', interests: ['Maths'], trigger: 'scroll', delay: 20 },
    site_feedback: { available: true, enabled: true } },
  { id: 't2', slug: 'bob', student_name: 'Bob', status: 'active', created_at: NOW - 86400, expires_at: NOW + 60 * 86400, warn_at: NOW + 50 * 86400,
    release: { preview_url: 'https://preview.example.com', request: { at: NOW - 4000, parts: ['site'] } } },
];
const BUSY: Record<string, unknown> = {
  '/api/admin/tokens': { tokens: TOKENS },
  '/api/admin/traces': { available: true, traces: [{ trace_id: 'tr_abc123xyz', slug: 'alice', started: 1765000000000, spans: 3, tokens: 120, cost_micro: 500, level: 'metadata' }] },
  '/api/admin/projects': { projects: [{ ref: 'p1', kind: 'team', name: 'robot-club', title: 'Robot club', members: ['alice'], rev: 3, files: 2, bytes: 2048 }] },
  '/api/admin/knowledge': { available: false },
  '/api/admin/traces/summary': { days: [{ day: '2026-12-02', answers: 4, refused: 1, errors: 0, cost_micro: 20000 }, { day: '2026-12-01', answers: 6, refused: 0, errors: 1, cost_micro: 30000 }] },
  '/api/admin/requests': { requests: [TOKENS[0]], limit_requests: [{ token_id: 't2', slug: 'bob', student_name: 'Bob', label: 'Storage', kind: 'number', unit: 'GB', current: 1, minimum: 1, maximum: 10, integer: true,
    request: { id: 'r1', value: 5, created_at: NOW - 3000, note: 'Photos' } }] },
  '/api/admin/resource-requests': { waiting: [{ id: 'x1', token_id: 't2', slug: 'bob', student_name: 'Bob', created_at: NOW - 2000, justification: { goal: 'Send order e-mails' },
    items: [{ capability: 'email', title: 'Send e-mail', on: false, params: [], est_monthly_usd: 1 }] }] },
  '/api/admin/access-requests': { requests: [{ id: 'a1', state: 'pending', kind: 'new_site', requester: { name: 'Chitra' }, requested: { slug: 'chitra', days: 30 }, created_at: NOW - 1000 }] },
  '/api/admin/feedback': { portal: [
    { id: 'f1', kind: 'student', slug: 'alice', student_name: 'Alice', summary: 'The deploy button is hidden', details: 'On a phone', created_at: NOW - 900 },
    { id: 'f2', kind: 'visitor', page: 'report', status: 'open', site: 'bob.example.com', message: 'Spam', created_at: NOW - 800 },
  ] },
};
const busyFetch = vi.fn(async (url: string, init?: RequestInit) => {
  const key = Object.keys(BUSY).find((k) => url.includes(k) && !url.includes(`${k}/`));
  const body = init?.method === 'POST' ? { ok: true } : url.includes('/api/admin/leads/clients') ? CLIENTS_DATA : url.includes('/api/admin/leads/coverage') ? COVERAGE : url.includes('/api/admin/leads') ? LEADS : key ? BUSY[key] : {};
  return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
});

const ME = { id: 's1', slug: 'asha', student_name: 'Asha', url: 'https://asha.example.com/', status: 'active', created_at: NOW - 20 * 86400, expires_at: NOW + 3 * 86400,
  warn_at: NOW - 86400, can_request_regen: true, regen: { state: 'none' }, last_deploy_at: NOW - 7200,
  release: { available: true, preview_url: 'https://preview.example.com', candidate: { site: NOW - 60 }, preview_is_newer: true },
  leads: { available: true, enabled: true }, site_feedback: { available: true, enabled: false },
  settings: { rows: [{ key: 'site.maxMb', label: 'Site size', group: 'Site', kind: 'number', value: 50, unit: 'MB', minimum: 10, maximum: 200, integer: true, requestable: true }],
    requests: [{ setting: 'site.maxMb', value: 80, state: 'declined', reason: 'Not yet' }] },
  custom_domain: { available: true, enabled: true, domain: 'www.asha.in', state: 'waiting_dns', message: 'Waiting for the DNS record', cname_target: 'd1.cloudfront.net' },
  backend: { available: true, enabled: true, state: 'ready', runtime: 'python3.12', env_names: ['DB_URL'], limits: { timeout_seconds: 10, memory_mb: 256, zip_mb: 5 },
    usage: { used: 90, limit: 100, period: 'day' } } };
const studentFetch = vi.fn(async (url: string) => {
  const body = url.includes('/api/student/me') ? { token: ME }
    : url.includes('/api/student/leads') ? { enabled: true, total: 2, statuses: { new: 1, contacted: 1, won: 0 }, last14: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 1], sources: { instagram: 2 }, channels: { form: 2 }, overview: { total: 2, week: 2, week_before: 0, created: [NOW - 60, NOW - 3600] },
      leads: [{ name: 'Riya S.', phone: '+91 98•••01', status: 'new', created_at: NOW - 60 }] }
    : url.includes('/api/student/site-feedback') ? { enabled: false, open: 1, items: [{ id: 'f1', type: 'bug', summary: 'Menu breaks on phones', created_at: NOW - 60 }] }
    : url.includes('/api/student/backend/env') ? { env: { ready: true, platform: ['CLASS_AUTH_HOST'], own: { DB_URL: 'postgres://example' } } } : {};
  return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
});

/** Wait (up to a second) for a lazily loaded screen to draw. */
async function until(check: () => unknown) {
  for (let i = 0; i < 50 && !check(); i++) await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
}

async function render(hash: string) {
  location.hash = hash;
  const el = document.createElement('div');
  document.body.replaceChildren(el);
  const root = createRoot(el);
  await act(async () => { root.render(<App />); });
  await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
  return { el, root };
}

describe('the app renders', () => {
  afterEach(() => { sessionStorage.clear(); vi.unstubAllGlobals(); });

  it('the start page', async () => {
    const { el, root } = await render('#/');
    expect(el.textContent).toContain('I run the platform');
    root.unmount();
  });

  it('the admin sign-in when there is no session', async () => {
    const { el, root } = await render('#/admin');
    expect(el.querySelector('input[name="password"]')).not.toBeNull();
    expect(el.textContent).toContain('Admin sign in');
    root.unmount();
  });

  it('a link from before the rename opens the same screen at its new address', async () => {
    const { el, root } = await render('#/teacher/settings');
    expect(location.hash).toBe('#/admin/settings');
    expect(el.querySelector('input[name="password"]')).not.toBeNull();
    root.unmount();
  });

  it('every teacher section with a session', async () => {
    vi.stubGlobal('fetch', fetchMock);
    sessionStorage.setItem('session-teacher', 'x');
    for (const section of ['', 'inbox', 'projects', 'leads', 'insights', 'library', 'settings', 'settings/storage', 'nowhere']) {
      const { el, root } = await render(`#/admin/${section}`);
      expect(el.querySelector('nav[aria-label="Main"]')).not.toBeNull();
      root.unmount();
    }
    expect(fetchMock).toHaveBeenCalled();
  });

  it('the leads screen: numbers, board, table and one lead', async () => {
    vi.stubGlobal('fetch', fetchMock);
    sessionStorage.setItem('session-teacher', 'x');
    let { el, root } = await render('#/admin/leads');
    await until(() => el.textContent?.includes('Funnel'));
    expect(el.textContent).toContain('Funnel');
    expect(el.querySelectorAll('section[aria-label="New"] li')).toHaveLength(1);
    expect(el.querySelector('section[aria-label="Spam"]')).toBeNull();
    await until(() => el.textContent?.includes('Coverage'));
    expect(el.textContent).toContain('1 site has contact links that nobody captures');
    expect(el.textContent).toContain('Not captured');
    root.unmount();
    ({ el, root } = await render('#/admin/leads?view=table&q=kabir'));
    expect(el.querySelectorAll('tr[data-selected]')).toHaveLength(1);
    expect(el.querySelector('tr[data-selected]')?.textContent).toContain('#hot');
    root.unmount();
    ({ el, root } = await render('#/admin/leads/alice~3~c'));
    expect(document.body.textContent).toContain('tara@example.com');
    root.unmount();
    document.body.querySelectorAll('[role="dialog"]').forEach((d) => d.remove());
    ({ el, root } = await render('#/admin/leads?clients=1'));
    await until(() => document.body.textContent?.includes('Alice Shop'));
    expect(document.body.textContent).toContain('Lead clients');
    expect(document.body.textContent).toContain('https://leads.example.com');
    expect(document.body.textContent).toContain('client@example.com');
    root.unmount();
    document.body.querySelectorAll('[role="dialog"]').forEach((d) => d.remove());
  });

  it('the inbox: every kind, the chips and an answer', async () => {
    vi.stubGlobal('fetch', busyFetch);
    sessionStorage.setItem('session-teacher', 'x');
    let { el, root } = await render('#/admin/inbox');
    const rows = el.querySelectorAll('ul[aria-label="Inbox"] > li');
    expect([...rows].map((r) => r.getAttribute('data-kind'))).toEqual(['time', 'live', 'setting', 'extras', 'project', 'feedback', 'feedback']);
    expect(el.textContent).toContain('Exams next week');
    expect(el.textContent).toContain('1 GB → asked 5 GB');
    expect(el.querySelector('button[aria-pressed="true"]')?.textContent).toContain('7');
    const approve = [...rows[0].querySelectorAll('button')].find((b) => b.textContent === 'Approve…')!;
    await act(async () => { approve.click(); });
    expect(document.body.querySelector('select')?.value).toBe('32');
    root.unmount();
    document.body.querySelectorAll('[role="dialog"]').forEach((d) => d.remove());
    ({ el, root } = await render('#/admin/inbox?kind=extras'));
    const review = [...el.querySelectorAll('button')].find((b) => b.textContent === 'Review…')!;
    await act(async () => { review.click(); });
    const panel = document.body.querySelector('[role="dialog"]');
    expect(panel?.querySelector('iframe')).toBeNull(); // native since retiring the classic portal (phase 4)
    expect(panel?.textContent).toContain('Send order e-mails');
    expect(panel?.textContent).toContain('Send e-mail: switch on (at most');
    expect(panel?.textContent).toContain('Adjust…');
    root.unmount();
    ({ el, root } = await render('#/admin/inbox?kind=feedback'));
    expect(el.querySelectorAll('ul[aria-label="Inbox"] > li')).toHaveLength(2);
    expect(el.textContent).toContain('Report about bob.example.com');
    expect(el.textContent).toContain('Reply…');
    root.unmount();
  });

  it('home: numbers, what needs the teacher and the ending projects', async () => {
    vi.stubGlobal('fetch', busyFetch);
    sessionStorage.setItem('session-teacher', 'x');
    localStorage.removeItem('portal.home.start.hidden');
    const { el, root } = await render('#/admin');
    expect(el.textContent).toMatch(/Good (morning|afternoon|evening)/);
    expect(el.querySelectorAll('ul[aria-label="Needs you"] > li')).toHaveLength(5);
    expect(el.querySelector('ul[aria-label="Ending soon"]')?.textContent).toContain('Alice');
    expect(el.querySelector('ul[aria-label="Recent deploys"]')?.textContent).toContain('Alice');
    expect(el.querySelector('ul[aria-label="Get started"]')).toBeNull(); // a project, a deploy and a lead card: nothing left to start
    root.unmount();
  });

  it('projects: cards, the table with bulk actions, and one project', async () => {
    vi.stubGlobal('fetch', busyFetch);
    sessionStorage.setItem('session-teacher', 'x');
    let { el, root } = await render('#/admin/projects');
    expect(el.querySelectorAll('ul[aria-label="Projects"] > li')).toHaveLength(2);
    expect(el.textContent).toContain('2 projects');
    root.unmount();
    ({ el, root } = await render('#/admin/projects?view=table&filter=soon'));
    expect(el.querySelectorAll('tr[data-selected]')).toHaveLength(1);
    const box = el.querySelector('tr[data-selected] button[role="checkbox"]') as HTMLButtonElement;
    await act(async () => { box.click(); });
    expect(el.querySelector('[role="toolbar"]')?.textContent).toContain('1 selected');
    root.unmount();
    ({ el, root } = await render('#/admin/projects/t1'));
    expect(el.querySelectorAll('ul[aria-label="Projects"] > li')).toHaveLength(2);
    const dialog = document.body.querySelector('[role="dialog"]');
    expect(dialog?.textContent).toContain('Alice');
    expect(dialog?.querySelector('iframe')).toBeNull(); // native since retiring the classic portal (phase 4)
    const tab = async (name: string) => {
      const trigger = [...dialog!.querySelectorAll('[role="tab"]')].find((b) => b.textContent === name) as HTMLElement;
      await act(async () => { trigger.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 })); await new Promise((r) => setTimeout(r, 20)); });
    };
    expect([...dialog!.querySelectorAll('[role="tab"]')].map((b) => b.textContent)).toEqual(['Overview', 'Access', 'Features']); // Versions only while previews are on
    for (const part of ['Created', 'Goes offline', 'Public address']) expect(dialog?.textContent).toContain(part);
    expect(dialog?.textContent).not.toContain('Deploys'); // the server never sent that number
    await tab('Access');
    for (const part of ['Project token', 'mds_', 'New token…', 'User view', 'People']) expect(dialog?.textContent).toContain(part);
    await tab('Features');
    for (const part of ['All features', 'Backend', 'Platform AI', 'Lead card', 'Client viewers', 'Feedback button']) expect(dialog?.textContent).toContain(part);
    await until(() => dialog?.textContent?.includes('client@example.com'));
    expect(dialog?.textContent).toContain('client@example.com');
    expect(dialog?.querySelector('[role="meter"][aria-label="Runs"]')?.getAttribute('aria-valuenow')).toBe('10');
    // switching a feature off asks first and says what stops
    await act(async () => { (dialog!.querySelector('button[role="switch"][aria-label="Backend"]') as HTMLButtonElement).click(); });
    expect(document.body.textContent).toContain('Switch off Backend?');
    expect(document.body.textContent).toContain('stops answering at once');
    root.unmount();
  });

  it('insights: the overview charts, usage, and settings areas', async () => {
    vi.stubGlobal('fetch', busyFetch);
    sessionStorage.setItem('session-teacher', 'x');
    let { el, root } = await render('#/admin/insights');
    expect(el.textContent).toContain('Projects by state');
    expect(el.textContent).toContain('Last deploy');
    expect(el.textContent).toContain('$0.05');
    root.unmount();
    ({ el, root } = await render('#/admin/insights/usage'));
    expect(el.textContent).toContain('Backend on');
    root.unmount();
    ({ el, root } = await render('#/admin/insights/traces'));
    await until(() => el.textContent?.includes('alice · abc123'));
    expect(el.querySelector('iframe')).toBeNull(); // native since retiring the classic portal (phase 5)
    expect(el.textContent).toContain('alice · abc123');
    root.unmount();
    ({ el, root } = await render('#/admin/library'));
    await until(() => el.textContent?.includes('not set up'));
    expect(el.querySelector('iframe')).toBeNull();
    expect(el.textContent).toContain('Platform knowledge is not set up on this server');
    root.unmount();
    ({ el, root } = await render('#/admin/settings'));
    expect(el.querySelectorAll('a[href*="#/admin/settings/"]')).toHaveLength(8);
    root.unmount();
    ({ el, root } = await render('#/admin/settings/team'));
    await until(() => el.textContent?.includes('Robot club'));
    expect(el.querySelector('iframe')).toBeNull(); // native since retiring the classic portal (phase 5)
    expect(el.textContent).toContain('Robot club');
    expect(el.textContent).toContain('All settings');
    root.unmount();
    ({ el, root } = await render('#/admin/settings/version'));
    await until(() => el.textContent?.includes('recorded its version'));
    expect(el.querySelector('iframe')).toBeNull();
    expect(el.textContent).toContain('recorded its version');
    root.unmount();
  });

  it('staff roles, kit badges, and student kit card', async () => {
    const withStaff = (role: 'owner' | 'admin') =>
      vi.fn(async (url: string, init?: RequestInit) => {
        if (url.includes('/api/admin/staff/me')) {
          return new Response(JSON.stringify({ enabled: true, role }), { status: 200, headers: { 'content-type': 'application/json' } });
        }
        if (url.includes('kits/index.json')) {
          return new Response(JSON.stringify({ released: [{ version: '2.22.0' }] }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          });
        }
        if (url.includes('version.json')) {
          return new Response(JSON.stringify({ platform: '2.22.0', notices: true }), { status: 200, headers: { 'content-type': 'application/json' } });
        }
        if (url.includes('/api/admin/tokens') && !url.includes('/api/admin/tokens/')) {
          return new Response(JSON.stringify({ tokens: [{ ...TOKENS[0], kit: { version: '2.21.0', released: true } }] }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          });
        }
        if (url.includes('/api/student/me')) {
          return new Response(JSON.stringify({ token: { ...ME, kit: { version: '2.21.0', released: true } } }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          });
        }
        return url.includes('/api/student/') ? studentFetch(url) : busyFetch(url, init);
      });

    sessionStorage.setItem('session-teacher', 'x');
    vi.stubGlobal('fetch', withStaff('owner'));
    let { el, root } = await render('#/admin/settings');
    expect(el.querySelectorAll('a[href*="#/admin/settings/"]')).toHaveLength(9);
    root.unmount();

    vi.stubGlobal('fetch', withStaff('admin'));
    ({ el, root } = await render('#/admin/settings'));
    expect(el.querySelectorAll('a[href*="#/admin/settings/"]')).toHaveLength(5);
    root.unmount();

    ({ el, root } = await render('#/admin/projects'));
    await until(() => el.textContent?.includes('Kit behind'));
    expect(el.textContent).toContain('Kit behind');
    root.unmount();

    sessionStorage.clear();
    sessionStorage.setItem('session-student', 'x');
    ({ el, root } = await render('#/workspace'));
    await until(() => el.textContent?.includes('Your kit'));
    expect(el.textContent).toContain('Your kit');
    root.unmount();
  });

  it('the student sign-in, workspace sections and an unknown address', async () => {
    let { el, root } = await render('#/workspace');
    expect(el.querySelector('input[name="token"]')).not.toBeNull();
    root.unmount();
    vi.stubGlobal('fetch', studentFetch);
    sessionStorage.setItem('session-student', 'x');
    ({ el, root } = await render('#/workspace'));
    await until(() => el.querySelector('h1'));
    expect(el.querySelector('h1')?.textContent).toBe('Asha');
    expect(el.textContent).toContain('asha.example.com');
    expect(el.querySelector('[data-notice="ending"]')).not.toBeNull();
    expect(el.textContent).toContain('Ask for more time');
    root.unmount();
    ({ el, root } = await render('#/workspace/publish'));
    await until(() => el.querySelector('li[data-step]'));
    expect([...el.querySelectorAll('li[data-step]')].map((x) => x.getAttribute('data-state'))).toEqual(['done', 'current', 'todo']);
    expect(el.querySelector('iframe')).toBeNull(); // native since retiring the classic portal (phase 3)
    expect(el.textContent).toContain('Upload your site');
    expect(el.textContent).toContain('Start here');
    root.unmount();
    ({ el, root } = await render('#/workspace/leads'));
    await until(() => el.textContent?.includes('Riya S.'));
    expect(el.textContent).toContain('Where leads come from');
    expect(el.textContent).toContain('Riya S.');
    await until(() => el.textContent?.includes('Menu breaks on phones'));
    expect(el.textContent).toContain('Menu breaks on phones');
    expect(el.textContent).toContain('switched the Feedback button off');
    expect(el.querySelector('iframe')).toBeNull();
    root.unmount();
    ({ el, root } = await render('#/workspace/settings'));
    await until(() => el.textContent?.includes('My settings and requests'));
    expect(el.querySelector('iframe')).toBeNull(); // native since retiring the classic portal (phase 3)
    expect(el.textContent).toContain('Site size');
    expect(el.textContent).toContain('declined: “Not yet”');
    expect(el.textContent).toContain('www.asha.in');
    expect(el.textContent).toContain('d1.cloudfront.net');
    expect(el.querySelector('li[aria-current="step"]')?.textContent).toContain('Add the DNS record');
    expect(el.textContent).toContain('You have used most of your run allowance');
    await until(() => el.textContent?.includes('Platform keys'));
    expect(el.textContent).toContain('CLASS_AUTH_HOST'); // the keys editor (F-env-json): platform names only, the user's own keys with values
    expect([...el.querySelectorAll('input')].map((i) => i.value)).toEqual(expect.arrayContaining(['DB_URL', 'postgres://example']));
    expect(el.textContent).toContain('Edit as JSON');
    expect(el.querySelector('[role="meter"][aria-label="Runs used"]')?.getAttribute('aria-valuenow')).toBe('90');
    root.unmount();
    sessionStorage.removeItem('session-student');
    ({ el, root } = await render('#/nowhere'));
    expect(el.textContent).toContain('There is nothing at this address.');
    root.unmount();
  });

  it("a user's Google home (My projects) in the new portal, and the Google button on the user sign-in", async () => {
    const HOME = { user: { name: 'Asha', email: 'asha@example.com' }, level: 'member', limits: { sites: 3 },
      sites: [{ ...ME, people: 2, playground: { available: true, enabled: true } }],
      requests: [{ id: 'r1', kind: 'new_site', state: 'pending', created_at: NOW - 60, requested: { slug: 'shop', days: 30 } },
        { id: 'r2', kind: 'new_site', state: 'approved', created_at: NOW - 9000, requested: { days: 30 }, granted: { days: 14 }, teacher_note: 'Two weeks first' }],
      projects: [{ id: 'p1', title: 'Team files', state: 'none' }] };
    const homeFetch = vi.fn(async (url: string) => {
      const body = url.includes('/api/student/google/home') ? HOME : url.includes('/api/student/google/github') ? { available: true }
        : url.includes('/api/student/google/config') ? { enabled: true, host: 'https://login.example.com', client_id: 'c', redirect_uri: 'https://p.example.com/student.html', scopes: ['openid'] } : {};
      return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
    });
    vi.stubGlobal('fetch', homeFetch);
    let { el, root } = await render('#/workspace');
    await until(() => el.textContent?.includes('Sign in with Google'));
    expect(el.querySelector('a[href*="student.html"]')).toBeNull();
    expect(el.textContent).toContain('Sign in with Google');
    root.unmount();
    sessionStorage.setItem('session-user', 'g');
    ({ el, root } = await render('#/workspace'));
    await until(() => el.textContent?.includes('Asha'));
    expect(el.textContent).toContain('My projects');
    expect(el.textContent).toContain('2 people work on this project');
    expect(el.textContent).toContain('Connect GitHub');
    expect(el.textContent).toContain('waiting for an admin');
    expect(el.textContent).toContain('Ask to join');
    expect(el.textContent).toContain('An admin gave you 14 days.');
    expect(el.textContent).toContain('Ask for a new project');
    expect(el.textContent).toContain('Preview and live');
    expect(el.textContent).toContain('The preview has changes that are not live yet.');
    expect(el.textContent).toContain('How to build and publish');
    // only Make live changes the live site: there is no switch to turn that off
    expect(el.textContent).toContain('The live site changes only with Make live.');
    expect(el.textContent).not.toMatch(/Turn (on|off) preview first/);
    root.unmount();
  });

  it('lists the versions, saves today’s live site first, and brings an older version back', async () => {
    const { ReleaseSection } = await import('@/components/project/ReleaseSection');
    const calls: [string, unknown][] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      calls.push([String(url), JSON.parse(String(init?.body || '{}'))]);
      return new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } });
    }));
    const release = { available: true, preview_url: 'https://preview.example.com', candidate: { site: NOW }, can_make_live: true, keeps: 10, history: [
      { id: 'c', version: 3, at: NOW - 60, who: 'Asha', parts: ['site', 'backend'], live: true, from: 1 },
      { id: 'b', version: 2, at: NOW - 120, who: 'Asha', approved_by: 'ravi', parts: ['site'], live: false },
      { id: 'a', version: 1, at: NOW - 180, who: 'Asha', parts: ['site'], live: false, saved: true }] };
    const el = document.createElement('div');
    document.body.append(el);
    const root = createRoot(el);
    const show = (r: object) => act(async () => { root.render(<ReleaseSection release={r as never} base="/api/student/google/sites/s1" role="user" who="user" onChanged={() => {}} />); });
    const press = async (label: string) => {
      const button = [...document.querySelectorAll('button')].reverse().find((b) => b.getAttribute('aria-label') === label || b.textContent === label);
      expect(button, label).toBeTruthy();
      await act(async () => { button!.click(); await new Promise((r) => setTimeout(r, 20)); });
    };
    await show(release);
    expect(el.textContent).not.toContain('Undo');
    await press('Versions (3)');
    expect(el.textContent).toContain('Version 3Live now');
    for (const words of ['copy of version 1', 'approved by ravi', 'the live site as it was', 'website and backend', 'The last 10 versions are kept']) expect(el.textContent).toContain(words);
    expect([...el.querySelectorAll('button')].filter((b) => b.textContent === 'Bring back')).toHaveLength(2);
    await press('Bring back version 1');
    expect(calls).toHaveLength(0);
    expect(document.body.textContent).toContain('Only the code changes');
    await press('Bring back');
    expect(calls).toEqual([['/api/student/google/sites/s1/live/bring-back', { version: 'a', confirm: true }]]);
    calls.length = 0;
    await show({ ...release, history: [], save_first: true });
    expect(el.textContent).not.toContain('Versions (');
    await press('Make live');
    expect(document.body.textContent).toContain('saved as a version first');
    await press('Make live');
    expect(calls.map(([u]) => u.split('/').slice(-2).join('/'))).toEqual(['live/save', 's1/live']);
    calls.length = 0;
    const opened: string[] = [];
    const tab = { opener: window as unknown, location: { href: '' }, close: () => {} };
    vi.stubGlobal('open', vi.fn((u: string) => { opened.push(u); return tab; }));
    await show({ available: true, preview_url: 'https://preview.example.com', has_live: true, has_preview: false, save_first: true, history: [] });
    const link = el.querySelector('a[href="https://preview.example.com"]') as HTMLAnchorElement;
    expect(link).toBeTruthy();
    await act(async () => { link.click(); await new Promise((r) => setTimeout(r, 20)); });
    expect(calls.map(([u]) => u.split('/').slice(-2).join('/'))).toEqual(['live/save']);
    expect(tab.location.href).toBe('https://preview.example.com');
    root.unmount();
    el.remove();
  });

  it('Copy to dev packs a project with only the ticked keys, and Bring it in makes the copy on the other portal', async () => {
    const { CopyToDevButton } = await import('@/components/project/CopyToDev');
    const { takeTicket } = await import('@/lib/copies');
    const calls: [string, unknown][] = [];
    const answers: Record<string, unknown> = {
      '/tokens/t1/copy': { to: 'https://deploy.dev.example', minutes: 10, keys: [{ name: 'MAIL_KEY' }, { name: 'SUPABASE_URL', outside: true }], code: 'the-code', expires_at: NOW + 600 },
      '/copies/look': { slug: 'asha-shop', name: 'zz-asha-shop', parts: ['site', 'backend'], features: ['backend', 'signin'], days: 7,
        keys: [{ name: 'MAIL_KEY', value: true }, { name: 'SUPABASE_URL', value: false, outside: true }], replaces: { id: 'z', at: NOW - 86400 } },
      '/copies/bring': { token: { id: 'z', slug: 'zz-asha-shop', url: 'https://zz-asha-shop.dev.example/' }, notes: ['AI: not set up'], parts: ['site', 'backend'], replaced: true },
      '/copies/z/publish': { token: { id: 'z', slug: 'zz-asha-shop', url: 'https://zz-asha-shop.dev.example/' }, missing: ['SUPABASE_URL'] },
    };
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      const key = Object.keys(answers).find((k) => String(url).endsWith(k));
      if (key) calls.push([`${init?.method ?? 'GET'} ${key}`, init?.body ? JSON.parse(String(init.body)) : null]);
      return key ? new Response(JSON.stringify(answers[key]), { status: 200, headers: { 'content-type': 'application/json' } }) : busyFetch(url, init);
    }));
    const press = async (label: string) => {
      const button = [...document.querySelectorAll('button')].reverse().find((b) => b.textContent === label);
      expect(button, label).toBeTruthy();
      await act(async () => { button!.click(); await new Promise((r) => setTimeout(r, 20)); });
    };
    const box = document.createElement('div');
    document.body.append(box);
    const live = createRoot(box);
    await act(async () => { live.render(<CopyToDevButton id="t1" slug="asha-shop" />); });
    await press('Copy to dev…');
    const text = () => document.body.textContent ?? '';
    expect(text()).toContain('MAIL_KEY');
    expect(text()).toContain('looks like an outside database');
    expect(text()).not.toContain('your real data');
    const ticks = [...document.querySelectorAll<HTMLButtonElement>('button[role="checkbox"]')];
    await act(async () => { ticks[1].click(); });
    expect(text()).toContain('your real data');
    await act(async () => { ticks[1].click(); ticks[0].click(); });
    await press('Pack it');
    expect(calls[calls.length - 1]).toEqual(['POST /tokens/t1/copy', { keys: ['MAIL_KEY'] }]);
    const link = document.querySelector<HTMLAnchorElement>('a[href^="https://deploy.dev.example/"]')!;
    expect(link.getAttribute('href')).toBe(`https://deploy.dev.example/#/admin/bring-in?from=${encodeURIComponent(location.origin)}&code=the-code`);
    await act(async () => { live.unmount(); });
    box.remove();

    // the other portal: signed out first, so the link is kept for the way back from Google
    const at = '#/admin/bring-in?from=https%3A%2F%2Fdeploy.live.example&code=the-code';
    let { root } = await render(at);
    expect(takeTicket()).toEqual({ from: 'https://deploy.live.example', code: 'the-code' });
    expect(takeTicket()).toBeNull();
    root.unmount();
    sessionStorage.setItem('session-teacher', 't');
    calls.length = 0;
    let el;
    ({ el, root } = await render(at));
    await until(() => el.textContent?.includes('zz-asha-shop'));
    for (const words of ['website and backend', 'Backend, Google sign-in', 'Keys to fill in later', 'This replaces zz-asha-shop', '7 days', 'Not copied: leads']) expect(el.textContent).toContain(words);
    expect(calls.map(([c]) => c)).toEqual(['POST /copies/look']);
    await press('Bring it in');
    await until(() => el.textContent?.includes('zz-asha-shop is ready.'));
    expect(calls.map(([c]) => c)).toEqual(['POST /copies/look', 'POST /copies/bring', 'POST /copies/z/publish']);
    expect(calls[2][1]).toEqual({ from: 'https://deploy.live.example', code: 'the-code' });
    expect(location.hash).toBe('#/admin/bring-in');
    expect(el.textContent).toContain('SUPABASE_URL');
    expect(el.textContent).toContain('AI: not set up');
    root.unmount();
  });

  it('with previews on, the upload page and the backend upload send to the preview; without them, to the live site as before', async () => {
    const puts: string[] = [];
    vi.stubGlobal('XMLHttpRequest', class {
      upload: { onprogress?: unknown } = {}; status = 200; onload?: () => void; url = '';
      open(_m: string, url: string) { this.url = url; }
      send() { puts.push(this.url); this.onload?.(); }
    });
    const choose = async (el: Element, n: number) => {
      const input = el.querySelectorAll<HTMLInputElement>('input[type="file"][accept]')[n];
      Object.defineProperty(input, 'files', { configurable: true, value: [new File(['zip'], 'site.zip')] });
      await act(async () => { input.dispatchEvent(new Event('change', { bubbles: true })); });
    };
    const press = async (el: Element, text: string) => {
      const button = [...el.querySelectorAll('button')].find((b) => b.textContent === text);
      expect(button, text).toBeTruthy();
      await act(async () => { button!.click(); await new Promise((r) => setTimeout(r, 20)); });
    };
    for (const previews of [true, false]) {
      const posts: string[] = [];
      const me = { ...ME, can_deploy: true, release: previews ? ME.release : { available: false }, backend: { ...ME.backend, ...(previews ? { preview: { state: 'ready', runtime: 'python3.12' } } : {}) } };
      vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
        if (init?.method === 'PUT') { puts.push(url); return new Response('', { status: 200 }); }
        if (init?.method === 'POST') posts.push(url);
        const body = url.includes('upload-url') ? { uploadUrl: 'https://bucket.example.com/x' } : url.includes('/backend') ? { token: me }
          : url.endsWith('/publish') ? { files: 3, url: 'https://where.example.com' } : { token: me };
        return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
      }));
      sessionStorage.setItem('session-student', 'x');
      let { el, root } = await render('#/workspace/publish');
      await until(() => el.querySelector('input[type="file"][accept]'));
      await choose(el, 0);
      await press(el, previews ? 'Upload to the preview' : 'Upload and publish');
      const side = previews ? '/preview' : '';
      await until(() => el.textContent?.includes('Published 3 files'));
      expect(posts.map((u) => u.replace(/^.*\/api/, '/api'))).toEqual([`/api/student${side}/upload-url`, `/api/student${side}/publish`]);
      expect(el.textContent?.includes('Your live site has not changed')).toBe(previews);
      root.unmount();
      posts.length = 0;
      ({ el, root } = await render('#/workspace/settings'));
      await until(() => el.textContent?.includes('Choose backend folder'));
      expect([...el.querySelectorAll('button')].some((b) => b.textContent === 'Remove backend')).toBe(!previews);
      await choose(el, 0);
      await press(el, previews ? 'Upload a new preview version' : 'Upload new version');
      await until(() => posts.length === 2);
      expect(posts.map((u) => u.replace(/^.*\/api/, '/api'))).toEqual([`/api/student/backend${side}/upload-url`, `/api/student/backend${side}/publish`]);
      root.unmount();
    }
    expect(puts).toHaveLength(4);
  });
});
