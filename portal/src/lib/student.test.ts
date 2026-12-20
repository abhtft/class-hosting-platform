import { describe, expect, it } from 'vitest';
import { daysLeft, leadPoints, lifePercent, nextSteps, noticesOf, publishSteps, type StudentToken } from './student';

const NOW = 1_800_000_000;
const D = 86400;
const base = { id: 's', slug: 'asha', url: 'https://asha.example.com/', status: 'active', created_at: NOW - 20 * D, expires_at: NOW + 10 * D } as StudentToken;

describe('student workspace helpers', () => {
  it('time used and days left', () => {
    expect(lifePercent(base, NOW)).toBe(67);
    expect(daysLeft(base, NOW)).toBe(10);
    expect(lifePercent({ ...base, expires_at: NOW - D }, NOW)).toBe(100);
    expect(daysLeft({ ...base, expires_at: NOW - D }, NOW)).toBe(0);
  });
  it('notices follow the classic order', () => {
    expect(noticesOf(base, NOW)).toEqual([]);
    expect(noticesOf({ ...base, can_request_regen: true }, NOW).map((n) => n.key)).toEqual(['ending']);
    expect(noticesOf({ ...base, status: 'expired', offline_at: NOW + 3 * D, regen: { state: 'denied', reason: 'No' } }, NOW))
      .toEqual([{ key: 'expired', tone: 'danger', days: 3 }, { key: 'denied', tone: 'info', reason: 'No' }]);
    expect(noticesOf({ ...base, status: 'offline', regen: { state: 'pending', requested_at: NOW - D } }, NOW).map((n) => n.key)).toEqual(['pending']);
    expect(noticesOf({ ...base, regen: { state: 'approved', resolved_at: NOW - 8 * D } }, NOW)).toEqual([]);
  });
  it('publish steps without preview sites', () => {
    expect(publishSteps(base).map((s) => s.state)).toEqual(['current', 'todo']);
    expect(publishSteps({ ...base, last_deploy_at: NOW }).map((s) => s.state)).toEqual(['done', 'done']);
  });
  it('publish steps with preview sites', () => {
    const r = { available: true, candidate: { site: NOW }, preview_is_newer: true };
    expect(publishSteps({ ...base, release: { available: true } }).map((s) => s.key)).toEqual(['upload', 'preview', 'live']);
    expect(publishSteps({ ...base, release: r }).map((s) => s.state)).toEqual(['done', 'current', 'todo']);
    expect(publishSteps({ ...base, release: { ...r, request: { at: NOW } } }).map((s) => s.state)).toEqual(['done', 'current', 'waiting']);
    expect(publishSteps({ ...base, last_deploy_at: NOW, release: { ...r, preview_is_newer: false } }).map((s) => s.state)).toEqual(['done', 'done', 'done']);
  });
  it('next steps list only what applies', () => {
    expect(nextSteps(base).map((s) => s.key)).toEqual(['upload']);
    expect(nextSteps({ ...base, last_deploy_at: NOW, release: { available: true }, custom_domain: { available: true, enabled: true, state: 'waiting_dns' } }))
      .toEqual([{ key: 'upload', done: true, path: '/workspace/publish' }, { key: 'live', done: true, path: '/workspace/publish' }, { key: 'domain', done: false, path: '/workspace/settings' }]);
  });
  it('lead counts become one point a day, today last', () => {
    const p = leadPoints([1, 0, 2], NOW);
    expect(p.map((x) => x.count)).toEqual([1, 0, 2]);
    expect(p[2].day > p[0].day).toBe(true);
  });
});
