import { describe, expect, it } from 'vitest';
import { playgroundPlan, requestBody, requestFeatures, splitRequests, type HomeRequest } from './google-home';

describe('My projects (a user signed in with Google)', () => {
  it('sends only the ticked features, with the numbers typed (as web/google.js)', () => {
    expect(requestBody({ days: 30, slug: ' My-Site ', note: ' for a shop ', features: ['backend', 'ai', 'storage'], runs: '50', usd: '', mb: '20' })).toEqual({
      kind: 'new_site', days: 30, slug: 'my-site', note: 'for a shop',
      features: { backend: { enabled: true, runs_limit: 50, runs_period: 'day' }, ai: { enabled: true }, storage: { enabled: true, data_mb: 20 } },
    });
    expect(requestFeatures(false)).not.toContain('playground');
    expect(requestFeatures(true)).toContain('playground');
  });

  it('splits waiting requests (newest first) from earlier answers', () => {
    const r = (id: string, state: string, at: number) => ({ id, state, created_at: at, kind: 'new_site', requested: {} }) as HomeRequest;
    const { waiting, earlier } = splitRequests([r('a', 'pending', 1), r('b', 'approved', 2), r('c', 'approving', 3)]);
    expect(waiting.map((x) => x.id)).toEqual(['c', 'a']);
    expect(earlier.map((x) => x.id)).toEqual(['b']);
  });

  it('follows the classic Playground rules', () => {
    expect(playgroundPlan(undefined, {})).toEqual({ kind: 'none' });
    expect(playgroundPlan({ available: true, enabled: false }, { available: true })).toEqual({ kind: 'off' });
    expect(playgroundPlan({ available: true, enabled: false }, {})).toEqual({ kind: 'none' });
    expect(playgroundPlan({ available: true, enabled: true }, {})).toEqual({ kind: 'note', text: 'noApp' });
    expect(playgroundPlan({ available: true, enabled: true }, { available: true })).toEqual({ kind: 'connect' });
    expect(playgroundPlan({ available: true, enabled: true, state: 'failed', error: 'x' }, { available: true, login: 'ann' })).toEqual({ kind: 'make', retry: true, error: 'x' });
    expect(playgroundPlan({ available: true, enabled: true, state: 'ready', people: {} }, { available: true, login: 'ann' })).toEqual({ kind: 'join', error: '' });
    expect(playgroundPlan({ available: true, enabled: true, state: 'ready', url: 'u', people: { ann: 'invited' } }, { available: true, login: 'ann' })).toEqual({ kind: 'accept', url: 'u' });
    expect(playgroundPlan({ available: true, enabled: true, state: 'ready', repo: 'o/r', url: 'u', people: { ann: 'member' } }, { available: true, login: 'ann' }))
      .toMatchObject({ kind: 'open', repo: 'o/r', login: 'ann' });
    expect(playgroundPlan({ available: true, enabled: true, state: 'creating' }, { available: true, login: 'ann' }).kind).toBe('creating');
    for (const state of ['archived', 'released']) expect(playgroundPlan({ available: true, enabled: true, state, people: {} }, { available: true, login: 'ann' }).kind).toBe('note');
  });
});
