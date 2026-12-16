import { describe, expect, it } from 'vitest';
import { classUsage, deployRecency, stateCounts, traceTotals } from './insights';
import type { Token } from './teacher-data';

const NOW = 1_800_000_000;
const D = 86400;
const tokens = [
  { id: 'a', slug: 'a', status: 'active', expires_at: NOW + 60 * D, warn_at: NOW + 50 * D, last_deploy_at: NOW - D },
  { id: 'b', slug: 'b', status: 'active', expires_at: NOW + 2 * D, warn_at: NOW - D, last_deploy_at: NOW - 20 * D },
  { id: 'c', slug: 'c', status: 'expired', expires_at: NOW - D, last_deploy_at: NOW - 90 * D },
  { id: 'd', slug: 'd', status: 'revoked', expires_at: NOW + 9 * D, last_deploy_at: NOW - D },
  { id: 'e', slug: 'e', status: 'active', expires_at: NOW + 60 * D },
] as unknown as Token[];

describe('insights', () => {
  it('counts projects by state in a fixed order', () => {
    const c = Object.fromEntries(stateCounts(tokens, NOW).map((s) => [s.state, s.count]));
    expect(stateCounts(tokens, NOW).map((s) => s.state)).toEqual(['active', 'ending', 'expired', 'offline', 'revoked']);
    expect(c).toMatchObject({ active: 2, ending: 1, expired: 1, revoked: 1 });
  });
  it('groups the last deploy by how recent it is and leaves revoked projects out', () => {
    expect(deployRecency(tokens, NOW)).toEqual([{ key: 'week', count: 1 }, { key: 'month', count: 1 }, { key: 'older', count: 1 }, { key: 'never', count: 1 }]);
  });
  it('adds up the AI answer summary', () => {
    expect(traceTotals([{ day: '2026-12-01', answers: 10, refused: 1, errors: 2, cost_micro: 500_000 }, { day: '2026-12-02', answers: 5, refused: 0, errors: 0 }]))
      .toEqual({ answers: 15, refused: 1, errors: 2, cost: 500_000, costUsd: 0.5 });
  });
  it('class usage flags a student near a cap', () => {
    const { rows, totals } = classUsage([
      { id: 'a', slug: 'a', backend: { available: true, enabled: true, usage: { used: 90, limit: 100, period: 'day' } } },
      { id: 'b', slug: 'b', ai: { available: true, enabled: true, used_usd: 0.1, limit_usd: 2, period: 'month' } },
      { id: 'c', slug: 'c' },
    ] as unknown as Token[]);
    expect(rows.map((r) => r.id)).toEqual(['a', 'b']);
    expect(totals).toMatchObject({ students: 3, backendOn: 1, aiOn: 1, attention: 1 });
  });
});
