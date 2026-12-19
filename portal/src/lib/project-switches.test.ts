import { describe, expect, it } from 'vitest';
import { masterState, planFor, projectSwitches, runPlan } from './project-switches';

const t = { id: 'x', slug: 'asha', status: 'active', custom_domain: { available: true, enabled: false }, backend: { available: true, enabled: false, jobs: { enabled: false } },
  ai: { available: true, enabled: true }, site_feedback: { available: true, enabled: true } };

describe('project switches', () => {
  it('lists the switches in order, jobs after the backend', () => {
    expect(projectSwitches(t).map((s) => s.key)).toEqual(['domain', 'backend', 'jobs', 'ai', 'feedback']);
    expect(projectSwitches(t).find((s) => s.key === 'jobs')).toMatchObject({ field: 'jobs_enabled', needs: 'backend', path: '/api/admin/tokens/x/backend' });
  });
  it('turns the rest on when mixed, and all off in reverse when all are on', () => {
    const list = projectSwitches(t);
    expect(masterState(list)).toBe('mixed');
    expect(planFor(list).steps.map((s) => s.key)).toEqual(['domain', 'backend', 'jobs']);
    const all = list.map((s) => ({ ...s, on: true }));
    expect(planFor(all)).toMatchObject({ turnOn: false });
    expect(planFor(all).steps.map((s) => s.key)).toEqual(['feedback', 'ai', 'jobs', 'backend', 'domain']);
  });
  it('skips a step whose prerequisite failed', async () => {
    const out = await runPlan(planFor(projectSwitches(t)), async (path, body) => { if (path.endsWith('/backend') && 'enabled' in body) throw new Error('no'); });
    expect(out.done).toEqual(['domain']);
    expect(out.failed.map((f) => f.key)).toEqual(['backend', 'jobs']);
    expect(out.failed[1].needs).toBe('backend');
  });
});
