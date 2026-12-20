import { describe, expect, it } from 'vitest';
import { durationOptions, nativeActions, originalDays, quoteOf, reviewTarget, type InboxRow } from './inbox';
import { homeFacts, startSteps } from '@/pages/teacher/home/HomePage';

const row = (kind: InboxRow['kind'], source: Record<string, unknown> = {}): InboxRow => ({ key: `${kind}:1`, kind, who: 'A', slug: 'a', what: 'x', at: 1, source });

describe('the inbox', () => {
  it('offers the original duration first among the usual ones', () => {
    expect(originalDays({ created_at: 0, expires_at: 45 * 86400 })).toBe(45);
    expect(originalDays({})).toBe(30);
    expect(durationOptions(45)).toEqual([7, 14, 30, 45, 60, 90, 180]);
    expect(durationOptions(30)).toEqual([7, 14, 30, 60, 90, 180]);
  });

  it('answers most kinds on the row and opens a side panel for the rest', () => {
    expect(nativeActions(row('time'))).toEqual(['approve', 'decline']);
    expect(nativeActions(row('extras'))).toEqual([]);
    expect(reviewTarget(row('extras'))).toEqual({ kind: 'extras' });
    expect(reviewTarget(row('live', { id: 't9' }))).toEqual({ kind: 'live', id: 't9' });
    expect(nativeActions(row('feedback', { kind: 'student' }))).toEqual(['reply', 'done']);
    expect(nativeActions(row('feedback', { kind: 'visitor' }))).toEqual(['done']);
    expect(nativeActions(row('feedback', { page: 'report', status: 'open' }))).toEqual(['acted', 'dismiss']);
    expect(reviewTarget(row('feedback', { page: 'report', status: 'open' }))).toEqual({ kind: 'report' });
    expect(reviewTarget(row('project', { kind: 'new_site' }))).toEqual({ kind: 'project' });
    expect(reviewTarget(row('project', { kind: 'join_project' }))).toBeNull();
    expect(reviewTarget(row('time'))).toBeNull();
  });

  it('quotes the student in one short line', () => {
    expect(quoteOf(row('time', { regen: { note: ' Exams\n next week ' } }))).toBe('Exams next week');
    expect(quoteOf(row('feedback', { details: 'x'.repeat(200) }))).toHaveLength(140);
    expect(quoteOf(row('project'))).toBe('');
  });
});

describe('home', () => {
  const now = 1_000_000;
  const tokens = [
    { id: '1', slug: 'a', status: 'active', warn_at: now - 1, expires_at: now + 10, last_deploy_at: now - 5 },
    { id: '2', slug: 'b', status: 'active', warn_at: now - 1, expires_at: now + 5 },
    { id: '3', slug: 'c', status: 'active', warn_at: now + 100, expires_at: now + 200, last_deploy_at: now - 1 },
    { id: '4', slug: 'd', status: 'expired', warn_at: now - 100, expires_at: now - 1 },
  ];
  it('counts active projects, lists the ones ending soonest first, and the latest deploys', () => {
    const f = homeFacts(tokens, now);
    expect(f.total).toBe(4);
    expect(f.active).toBe(3);
    expect(f.expiring.map((t) => t.id)).toEqual(['2', '1']);
    expect(f.recent.map((t) => t.id)).toEqual(['3', '1']);
  });
  it('ticks the first-run steps from what exists', () => {
    expect(startSteps([], 0).map((s) => s.done)).toEqual([false, false, false, false]);
    expect(startSteps(tokens, 1).map((s) => s.done)).toEqual([true, true, true, false]);
  });
});
