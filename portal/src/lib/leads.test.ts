// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { countBy, funnel, loadExactSummary, matches, parseTags, sourceOf, sourceRows, summary, trend, whatsappLink, type Lead } from './leads';

const lead = (status: Lead['status'], created_at = 0, extra: Partial<Lead> = {}): Lead => ({ id: `${status}${created_at}`, slug: 'a', name: 'X', created_at, status, ...extra });

describe('leads sums', () => {
  it('counts every status, unknown ones ignored', () => {
    expect(countBy([lead('new'), lead('new'), lead('won'), { status: 'odd' } as never])).toMatchObject({ new: 2, won: 1, lost: 0 });
  });

  it('the funnel counts a lead at its step and every step before it, without lost and spam', () => {
    const f = funnel([lead('new'), lead('new'), lead('contacted'), lead('qualified'), lead('won'), lead('lost'), lead('spam')]);
    expect(f.map((s) => s.count)).toEqual([5, 3, 2, 1]);
    expect(f[0].share).toBe(1);
    expect(f[3].share).toBeCloseTo(0.2);
    expect(funnel([]).every((s) => s.share === 0)).toBe(true);
  });

  it('the trend has one point per day, zeros included, oldest first', () => {
    const now = Math.floor(new Date(2026, 11, 16, 12).getTime() / 1000);
    const t = trend([lead('new', now), lead('new', now - 3600), lead('new', now - 86400 * 2), lead('new', now - 86400 * 40)], 7, now);
    expect(t).toHaveLength(7);
    expect(t[6]).toEqual({ day: '2026-12-16', count: 2 });
    expect(t[4].count).toBe(1);
    expect(t.reduce((a, p) => a + p.count, 0)).toBe(3);
  });

  it('the summary adds the sites and works out the win rate from closed leads', () => {
    const now = 10 * 86400 * 7;
    const s = summary({
      sites: [{ slug: 'a', total: 5, new: 2, won: 1, week: 3, last_at: 0, enabled: true }, { slug: 'b', total: 1, new: 0, won: 0, week: 0, last_at: 0, enabled: false }],
      leads: [lead('won', now - 100), lead('lost', now - 8 * 86400), lead('lost', now - 9 * 86400), lead('new', now - 20 * 86400)],
    }, now);
    expect(s).toMatchObject({ total: 6, new: 2, week: 3, collecting: 1, closed: 3, wonShown: 1, lastWeek: 2 });
    expect(s.winRate).toBeCloseTo(1 / 3);
  });

  it('sources: biggest first, the rest folded into other', () => {
    expect(sourceRows({ a: 1, b: 5, c: 3 })).toEqual([{ name: 'b', count: 5 }, { name: 'c', count: 3 }, { name: 'a', count: 1 }]);
    const many = sourceRows({ a: 9, b: 8, c: 7, d: 1, e: 1 }, 3);
    expect(many).toEqual([{ name: 'a', count: 9 }, { name: 'b', count: 8 }, { name: 'other', count: 9 }]);
  });
});

describe('lead details', () => {
  it('names the source as the classic tab does', () => {
    expect(sourceOf({ utm: { utm_source: 'instagram', utm_campaign: 'dec' } })).toBe('instagram / dec');
    expect(sourceOf({ click: { fbclid: 'x' } })).toBe('meta (click)');
    expect(sourceOf({ click: { gclid: 'x' } })).toBe('google (click)');
    expect(sourceOf({ ref: 'news.site' })).toBe('news.site');
    expect(sourceOf({})).toBe('direct');
  });

  it('a WhatsApp link only with a phone number, digits only', () => {
    expect(whatsappLink({ phone: '+91 98000-00001' }, 'Hi')).toBe('https://wa.me/919800000001?text=Hi');
    expect(whatsappLink({ phone: '' }, 'Hi')).toBeNull();
  });

  it('search looks in names, phones, tags and campaigns', () => {
    const l = lead('new', 0, { name: 'Riya', phone: '+9198', tags: ['evening'], utm: { utm_campaign: 'diwali' } });
    expect(matches(l, '')).toBe(true);
    expect(matches(l, 'riya')).toBe(true);
    expect(matches(l, 'EVENING')).toBe(true);
    expect(matches(l, 'diwali')).toBe(true);
    expect(matches(l, 'kabir')).toBe(false);
  });

  it('tags are cleaned like the server does', () => {
    expect(parseTags(' Hot, evening ,, hot,  Two  words ')).toEqual(['hot', 'evening', 'two words']);
  });
});

describe('exact lead counts from the server', () => {
  afterEach(() => vi.unstubAllGlobals());
  const reply = (status: number, body: unknown) => vi.fn(async () => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }));

  it('the funnel can take exact counts by status instead of counting the list', () => {
    const f = funnel([lead('new')], { new: 10, contacted: 5, won: 2 });
    expect(f.map((s) => s.count)).toEqual([17, 7, 2, 2]);
    expect(f[0].share).toBe(1);
  });

  it('uses the summary only when the platform has it switched on', async () => {
    const on = { enabled: true, available: true, total: 3, statuses: { new: 3 }, sources: { direct: 3 }, days: [{ day: '2026-12-16', count: 3 }], contact: { measured: 0, median_hours: null } };
    vi.stubGlobal('fetch', reply(200, on));
    expect(await loadExactSummary('asha')).toMatchObject({ total: 3 });
    vi.stubGlobal('fetch', reply(200, { enabled: false }));
    expect(await loadExactSummary('')).toBeNull();
    vi.stubGlobal('fetch', reply(404, { error: 'not found' }));
    expect(await loadExactSummary('')).toBeNull();
  });
});
