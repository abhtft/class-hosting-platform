// @vitest-environment jsdom
// Text a person is typing is never wiped by the minute's refresh, and a User view press never shows the project opened before.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AskHost } from './components/shell/AskHost';
import type { Lead } from './lib/leads';
import { PREVIEW_OPEN_KEY } from './lib/student';
import { LeadDrawer } from './pages/teacher/leads/LeadDrawer';
import { splitGroups, type LimitRow } from './pages/student/settings/LimitsCard';
import { StudentApp } from './pages/student/StudentApp';

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
let box: HTMLDivElement;
let root: Root;
beforeEach(() => { box = document.createElement('div'); document.body.append(box); root = createRoot(box); });
afterEach(async () => { await act(async () => root.unmount()); box.remove(); sessionStorage.clear(); vi.unstubAllGlobals(); });

const lead = (more: Partial<Lead> = {}) => ({ id: 'l1', slug: 'zz-a', name: 'Test Person', status: 'new', tags: ['hot'], notes: 'old note', created_at: 1_800_000_000, ...more }) as Lead;
const type = (el: HTMLTextAreaElement | HTMLInputElement, value: string) => act(async () => {
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value')!.set!.call(el, value);
  el.dispatchEvent(new Event('input', { bubbles: true }));
});

describe('a lead\'s notes and tags', () => {
  const closed = vi.fn();
  const show = (l: Lead) => act(async () => root.render(<><LeadDrawer lead={l} open onClose={closed} onStatus={() => {}} onSave={async () => {}} /><AskHost /></>));
  const notes = () => document.querySelector('textarea') as HTMLTextAreaElement;
  const tags = () => document.querySelector('input') as HTMLInputElement;
  it('stay as typed through a refresh, while the untouched box follows the server', async () => {
    await show(lead());
    expect(notes().value).toBe('old note');
    await type(notes(), 'called, wants a demo');
    await show(lead({ tags: ['hot'], notes: 'old note' })); // the minute's refresh: the same values in new objects
    expect(notes().value).toBe('called, wants a demo');
    await show(lead({ tags: ['hot', 'evening'], notes: 'a colleague wrote this' }));
    expect([notes().value, tags().value]).toEqual(['called, wants a demo', 'hot, evening']);
    await show(lead({ id: 'l2', notes: 'another lead' }));
    expect(notes().value).toBe('another lead');
  });
  it('ask before closing with unsaved text', async () => {
    closed.mockClear();
    await show(lead());
    await type(notes(), 'not saved');
    await act(async () => { (document.querySelector('button[aria-label="Close"]') as HTMLButtonElement).click(); });
    expect(closed).not.toHaveBeenCalled();
    expect(document.body.textContent).toContain('Close without saving?');
    await act(async () => { [...document.querySelectorAll('button')].find((b) => b.textContent === 'Close without saving')!.click(); });
    expect(closed).toHaveBeenCalledOnce();
  });
});

describe('User view', () => {
  it('waits for the new project when the tab still holds the one opened before', async () => {
    const sent: unknown[] = [];
    vi.stubGlobal('opener', { postMessage: (m: unknown) => sent.push(m) });
    vi.stubGlobal('fetch', () => new Promise(() => {}));
    sessionStorage.setItem('session-student', 'project-a');
    sessionStorage.setItem('portal-preview', '1');
    sessionStorage.setItem(PREVIEW_OPEN_KEY, 'first');
    location.hash = '#/workspace?preview=1&open=second';
    await act(async () => root.render(<StudentApp />));
    expect(sent).toEqual([{ type: 'student-preview-ready' }]); // it asks for the session instead of using the old one
    await act(async () => { window.dispatchEvent(new MessageEvent('message', { origin: location.origin, source: window.opener as never, data: { type: 'student-preview-session', session: 'project-b' } })); });
    expect(sessionStorage.getItem('session-student')).toBe('project-b');
    expect(sessionStorage.getItem(PREVIEW_OPEN_KEY)).toBe('second');
    location.hash = '';
  });
});

describe('the user\'s limits', () => {
  it('show only for what is on; what is off keeps its button to ask', () => {
    const row = (group: string, kind: string, value: unknown) => ({ key: `${group}.${kind}`, label: group, group, kind, value }) as LimitRow;
    const groups = [['Access', 'switch', false], ['Backend', 'switch', true], ['Storage', 'switch', false], ['Traces', 'number', 5]].map(([g, k, v]) => ({ name: g as string, rows: [row(g as string, k as string, v), row(g as string, 'number', 1)] }));
    const { on, off } = splitGroups(groups, false);
    expect(on.map((g) => g.name)).toEqual(['Access', 'Backend']);
    expect(off.map((r) => r.key)).toEqual(['Storage.switch']);
    expect(splitGroups(groups, true).on.map((g) => g.name)).toContain('Traces');
  });
});
