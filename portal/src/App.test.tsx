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

const fetchMock = vi.fn(async (url: string) => {
  const body = url.includes('/api/admin/tokens') ? { tokens: [{ id: 't1', slug: 'alice', student_name: 'Alice', status: 'active' }] }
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

  it('the student side and an unknown address', async () => {
    let { el, root } = await render('#/student');
    expect(el.querySelector('iframe')).not.toBeNull();
    root.unmount();
    ({ el, root } = await render('#/nowhere'));
    expect(el.textContent).toContain('There is nothing at this address.');
    root.unmount();
  });
});
