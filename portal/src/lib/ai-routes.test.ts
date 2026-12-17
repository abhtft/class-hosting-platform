import { describe, expect, it } from 'vitest';
import { firstRed, move, overPrice, priceOf, routeId, sameList, timesFirst, type Route, type RoutesView } from './ai-routes';

const TABLE: Record<string, [number, number]> = { 'gemini-2.5-flash': [0.3, 2.5], 'gemini-2.5-pro': [1.25, 10] };
const G: Route = { provider: 'gemini', model: 'gemini-2.5-flash' };
const OR_G: Route = { provider: 'openrouter', model: 'google/gemini-2.5-flash' };
const PRO: Route = { provider: 'gemini', model: 'gemini-2.5-pro' };
const HAIKU: Route = { provider: 'openrouter', model: 'anthropic/claude-haiku' };

describe('ai routes', () => {
  it('moves a route up and down, and not past the ends', () => {
    expect(move([1, 2, 3], 2, -1)).toEqual([1, 3, 2]);
    expect(move([1, 2, 3], 0, 1)).toEqual([2, 1, 3]);
    const same = [1, 2, 3];
    expect(move(same, 0, -1)).toBe(same);
    expect(move(same, 2, 1)).toBe(same);
  });

  it('prices a route like the server', () => {
    expect(priceOf(G, TABLE)).toEqual([0.3, 2.5]);
    expect(priceOf(OR_G, TABLE)).toEqual([0.3, 2.5]);
    expect(priceOf(HAIKU, TABLE)).toBeNull();
    expect(priceOf({ ...HAIKU, price: [1, 5] }, TABLE)).toEqual([1, 5]);
    expect(routeId(OR_G)).toBe('openrouter:google/gemini-2.5-flash');
  });

  it('warns only when a route costs more than 3 times Priority 1', () => {
    expect(timesFirst(PRO, G, TABLE)).toBeCloseTo(4.1667, 3);
    expect(overPrice(PRO, G, TABLE)).toBeCloseTo(4.1667, 3);
    expect(overPrice(OR_G, G, TABLE)).toBeNull();
    expect(overPrice(HAIKU, G, TABLE)).toBeNull(); // unknown price: no warning
    expect(overPrice({ ...HAIKU, price: [0.9, 7.5] }, G, TABLE)).toBeNull(); // exactly 3 times is fine
    expect(overPrice({ ...HAIKU, price: [0.9, 7.6] }, G, TABLE)).toBeCloseTo(3.04, 2);
    expect(overPrice(PRO, undefined, TABLE)).toBeNull();
  });

  it('finds a red Priority 1 for the Home banner', () => {
    const view = { lists: { default: [G, OR_G] }, health: { routes: { [routeId(G)]: { state: 'red', failures: 6, answers_today: 0, failures_today: 9, fallbacks_today: 0 } }, final_failures_today: 0 } } as unknown as RoutesView;
    expect(firstRed(view)?.route).toEqual(G);
    expect(firstRed({ ...view, health: { routes: { [routeId(G)]: { ...view.health!.routes[routeId(G)], state: 'amber' } }, final_failures_today: 0 } })).toBeNull();
    expect(firstRed(null)).toBeNull();
  });

  it('compares lists', () => {
    expect(sameList([G, OR_G], [G, OR_G])).toBe(true);
    expect(sameList([G, OR_G], [OR_G, G])).toBe(false);
  });
});
