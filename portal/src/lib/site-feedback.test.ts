import { describe, expect, it } from 'vitest';
import { csvCell, feedbackCsv, filterFeedback, type SiteFeedback } from './site-feedback';

const items: SiteFeedback[] = [
  { id: 'a', slug: 'asha', type: 'bug', summary: 'Menu breaks', details: 'on phones', created_at: 1765000000, done: false, context: { path: '/' } },
  { id: 'b', slug: 'ravi', type: 'idea', summary: 'Dark mode', created_at: 1765000100, done: true },
];

describe('site feedback', () => {
  it('defuses formulas and quotes cells', () => {
    expect(csvCell('=SUM(A1)')).toBe(`"'=SUM(A1)"`);
    expect(csvCell('say "hi"')).toBe('"say ""hi"""');
    expect(csvCell(null)).toBe('""');
  });
  it('writes the same columns as the classic download', () => {
    const csv = feedbackCsv(items, (t) => (t === 'bug' ? 'Problem' : 'Idea'));
    const [head, first] = csv.split('\r\n');
    expect(head).toBe('"created_at","site","user","type","area","summary","details","page","window","language","kit","status"');
    expect(first).toContain('"Problem"');
    expect(first).toContain('"open"');
  });
  it('filters by state, type and words', () => {
    expect(filterFeedback(items).map((i) => i.id)).toEqual(['a']);
    expect(filterFeedback(items, { state: 'all', type: 'idea' }).map((i) => i.id)).toEqual(['b']);
    expect(filterFeedback(items, { state: 'all', q: 'phones' }).map((i) => i.id)).toEqual(['a']);
  });
});
