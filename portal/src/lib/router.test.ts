import { describe, expect, it } from 'vitest';
import { href, legacyHash, parseHash } from './router';

describe('hash links', () => {
  it('reads the path and the query', () => {
    const r = parseHash('#/admin/leads/abc?status=new&view=board');
    expect(r.path).toBe('/admin/leads/abc');
    expect(r.parts).toEqual(['admin', 'leads', 'abc']);
    expect(r.query.get('status')).toBe('new');
  });
  it('treats an empty hash as the start page', () => {
    expect(parseHash('').path).toBe('/');
    expect(parseHash('#').parts).toEqual([]);
  });
  it('builds links that read back the same', () => {
    const link = href('/admin/projects/a b', { q: 'x y', empty: '', none: undefined });
    expect(link).toBe('#/admin/projects/a%20b?q=x+y');
    expect(parseHash(link).parts[2]).toBe('a b');
    expect(parseHash(link).query.get('q')).toBe('x y');
  });
  it('opens links from before the business rename at their new address', () => {
    expect(legacyHash('#/teacher')).toBe('#/admin');
    expect(legacyHash('#/teacher/leads/abc?view=board')).toBe('#/admin/leads/abc?view=board');
    expect(legacyHash('#/student/publish')).toBe('#/workspace/publish');
    expect(legacyHash('#/admin/leads')).toBeNull();
    expect(legacyHash('#/teachers')).toBeNull();
    expect(parseHash('#/teacher/projects/t1?view=table').path).toBe('/admin/projects/t1');
    expect(parseHash('#/student').parts).toEqual(['workspace']);
  });
});
