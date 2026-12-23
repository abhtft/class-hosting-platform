import { describe, expect, it } from 'vitest';
import { featuresOf, projectState, projectsCsv, shownProjects } from './projects';
import type { TeacherData, Token } from './teacher-data';

const now = 1_000_000;
const tk = (o: Partial<Token>): Token => ({ id: 'x', slug: 'x', status: 'active', ...o } as Token);

describe('projects', () => {
  it('names the state the way the classic page does', () => {
    expect(projectState(tk({ warn_at: now + 1 }), now)).toBe('active');
    expect(projectState(tk({ warn_at: now - 1 }), now)).toBe('ending');
    expect(projectState(tk({ status: 'expired' }), now)).toBe('expired');
    expect(projectState(tk({ status: 'expired', archived: true }), now)).toBe('offline');
    expect(projectState(tk({ status: 'revoked', archived: true }), now)).toBe('revoked');
  });

  it('lists what is switched on, in a fixed order', () => {
    expect(featuresOf(tk({ ai: { available: true, enabled: true }, backend: { available: true, enabled: true }, storage: { enabled: false }, custom_domain: { available: false, enabled: true } }))).toEqual(['backend', 'ai']);
  });

  it('filters, searches and sorts with the classic rules, waiting included', () => {
    const d = {
      tokens: [tk({ id: 'a', slug: 'asha', last_deploy_at: 5 }), tk({ id: 'b', slug: 'bala', last_deploy_at: 9 }), tk({ id: 'c', slug: 'chan', status: 'expired' })],
      requests: [], limitRequests: [{ token_id: 'a' }], extras: [], access: [], feedback: [],
    } as unknown as TeacherData;
    expect(shownProjects(d, {}, now).map((t) => t.id)).toEqual(['b', 'a', 'c']);
    expect(shownProjects(d, { filter: 'waiting' }, now).map((t) => t.id)).toEqual(['a']);
    expect(shownProjects(d, { filter: 'ended' }, now).map((t) => t.id)).toEqual(['c']);
    expect(shownProjects(d, { q: 'BAL' }, now).map((t) => t.id)).toEqual(['b']);
    expect(shownProjects(d, { sort: 'name' }, now).map((t) => t.id)).toEqual(['a', 'b', 'c']);
  });

  it('filters by tag; a project without a store block is a test', () => {
    const d = { tokens: [tk({ slug: 'a' }), tk({ slug: 'b', store: { tag: 'client' } }), tk({ slug: 'c', store: { tag: 'template' } })], limitRequests: [], extras: [] } as unknown as TeacherData;
    const names = (tag: string) => shownProjects(d, { tag }).map((t) => t.slug).sort();
    expect([names(''), names('test'), names('client'), names('template')]).toEqual([['a', 'b', 'c'], ['a'], ['b'], ['c']]);
  });
  it('exports a CSV with no token and guards cells that a spreadsheet would run', () => {
    const csv = projectsCsv([tk({ slug: 'asha', student_name: '=SUM(1)', url: 'https://asha.example.com', token: 'secret' })], now);
    expect(csv.split('\n')[0]).toBe('user,site,address,state,ends,last_deploy,switched_on,tag');
    expect(csv).toContain(`"'=SUM(1)"`);
    expect(csv).not.toContain('secret');
  });
});
