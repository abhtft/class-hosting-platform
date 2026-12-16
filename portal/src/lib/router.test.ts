import { describe, expect, it } from 'vitest';
import { href, parseHash } from './router';

describe('hash links', () => {
  it('reads the path and the query', () => {
    const r = parseHash('#/teacher/leads/abc?status=new&view=board');
    expect(r.path).toBe('/teacher/leads/abc');
    expect(r.parts).toEqual(['teacher', 'leads', 'abc']);
    expect(r.query.get('status')).toBe('new');
  });
  it('treats an empty hash as the start page', () => {
    expect(parseHash('').path).toBe('/');
    expect(parseHash('#').parts).toEqual([]);
  });
  it('builds links that read back the same', () => {
    const link = href('/teacher/projects/a b', { q: 'x y', empty: '', none: undefined });
    expect(link).toBe('#/teacher/projects/a%20b?q=x+y');
    expect(parseHash(link).parts[2]).toBe('a b');
    expect(parseHash(link).query.get('q')).toBe('x y');
  });
});
