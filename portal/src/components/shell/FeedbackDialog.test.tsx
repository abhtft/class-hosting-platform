// @vitest-environment jsdom
// The Send feedback form: it sends the summary with the project's own session, and shows the project's earlier feedback with replies.
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { FeedbackDialog } from './FeedbackDialog';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

beforeAll(() => { globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as never; });

const sent: { url: string; body: Record<string, unknown> }[] = [];
const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
  if (init?.method === 'POST') sent.push({ url, body: JSON.parse(String(init.body)) });
  const body = init?.method === 'POST' ? { ok: true }
    : { open: 1, items: [{ id: 'f1', type: 'idea', summary: 'Dark logo', created_at: 1765000000, done: true, reply: { text: 'Added, thanks' } }] };
  return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
});

const type = (input: HTMLInputElement, value: string) => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
};
const tick = () => act(async () => { await new Promise((r) => setTimeout(r, 20)); });

afterEach(() => { sessionStorage.clear(); vi.unstubAllGlobals(); sent.length = 0; });

describe('Send feedback', () => {
  it('sends with the project session and lists earlier feedback', async () => {
    vi.stubGlobal('fetch', fetchMock);
    sessionStorage.setItem('session-student', 'x');
    const el = document.createElement('div');
    document.body.replaceChildren(el);
    const root = createRoot(el);
    await act(async () => { root.render(<FeedbackDialog side="student" open onOpenChange={() => {}} areas={['Overview', 'Publish']} area="Publish" />); });
    await tick();
    const dialog = document.querySelector('[role="dialog"]')!;
    expect(dialog.textContent).toContain('Send feedback');
    expect((dialog.querySelector('select') as HTMLSelectElement).value).toBe('Publish');
    const submit = [...dialog.querySelectorAll('button')].find((b) => b.textContent?.includes('Submit feedback'))!;
    expect(submit.disabled).toBe(true);
    await act(async () => { type(dialog.querySelector('input[maxlength="140"]') as HTMLInputElement, 'Publish button wraps'); });
    expect(submit.disabled).toBe(false);
    await act(async () => { submit.click(); });
    await tick();
    expect(sent).toHaveLength(1);
    expect(sent[0].url).toContain('/api/student/feedback');
    expect(sent[0].body).toMatchObject({ page: 'student', type: 'bug', area: 'Publish', summary: 'Publish button wraps' });
    expect((sent[0].body.context as Record<string, string>).screen).toBe('student#Publish');
    root.unmount();

    const el2 = document.createElement('div');
    document.body.replaceChildren(el2);
    const root2 = createRoot(el2);
    await act(async () => { root2.render(<FeedbackDialog side="student" open onOpenChange={() => {}} areas={['Overview']} area="Overview" />); });
    await tick();
    const mine = [...document.querySelectorAll('button')].find((b) => b.textContent?.includes('Your feedback (1 open)'))!;
    await act(async () => { mine.click(); });
    expect(document.querySelector('[role="dialog"]')!.textContent).toContain('Added, thanks');
    root2.unmount();
  });
});
