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

const fetchMock = vi.fn(async (url: string) => {
  const body = url.includes('/api/admin/leads') ? LEADS
    : url.includes('/api/admin/tokens') ? { tokens: [{ id: 't1', slug: 'alice', student_name: 'Alice', status: 'active' }] }
    : url.includes('/api/admin/requests') ? { requests: [], limit_requests: [] }
    : url.includes('/api/admin/access-requests') ? { requests: [] }
    : url.includes('/api/admin/resource-requests') ? { waiting: [] }
    : url.includes('/api/admin/feedback') ? { portal: [] } : {};
  return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
});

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
    expect(el.textContent).toContain('I am a teacher');
    root.unmount();
  });

  it('the teacher sign-in when there is no session', async () => {
    const { el, root } = await render('#/teacher');
    expect(el.querySelector('input[name="password"]')).not.toBeNull();
    root.unmount();
  });

  it('every teacher section with a session', async () => {
    vi.stubGlobal('fetch', fetchMock);
    sessionStorage.setItem('session-teacher', 'x');
    for (const section of ['', 'inbox', 'projects', 'leads', 'insights', 'library', 'settings', 'settings/storage', 'nowhere']) {
      const { el, root } = await render(`#/teacher/${section}`);
      expect(el.querySelector('nav[aria-label="Main"]')).not.toBeNull();
      root.unmount();
    }
    expect(fetchMock).toHaveBeenCalled();
  });

  it('the leads screen: numbers, board, table and one lead', async () => {
    vi.stubGlobal('fetch', fetchMock);
    sessionStorage.setItem('session-teacher', 'x');
    let { el, root } = await render('#/teacher/leads');
    expect(el.textContent).toContain('Funnel');
    expect(el.querySelectorAll('section[aria-label="New"] li')).toHaveLength(1);
    expect(el.querySelector('section[aria-label="Spam"]')).toBeNull();
    root.unmount();
    ({ el, root } = await render('#/teacher/leads?view=table&q=kabir'));
    expect(el.querySelectorAll('tr[data-selected]')).toHaveLength(1);
    expect(el.querySelector('tr[data-selected]')?.textContent).toContain('#hot');
    root.unmount();
    ({ el, root } = await render('#/teacher/leads/alice~3~c'));
    expect(document.body.textContent).toContain('tara@example.com');
    root.unmount();
  });

  it('the student side and an unknown address', async () => {
    let { el, root } = await render('#/student');
    expect(el.querySelector('iframe')).not.toBeNull();
    root.unmount();
    ({ el, root } = await render('#/nowhere'));
    expect(el.textContent).toContain('There is nothing at this address.');
    root.unmount();
  });
});
