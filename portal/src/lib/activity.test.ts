import { describe, expect, it } from 'vitest';
import { activityWords } from './activity';

describe('the activity record in words', () => {
  it('says what was done, never the route', () => {
    expect(activityWords('POST /api/admin/tokens/{id}/extend')).toBe('extended a project');
    expect(activityWords('GET /api/admin/tokens/{id}/backend/env')).toBe('viewed the backend keys');
    expect(activityWords('POST /api/admin/tokens/{id}/limit-requests/{id}/approve')).toBe('approved a request');
    expect(activityWords('POST /api/admin/identity/users/123/disable')).toBe('turned a user off');
    expect(activityWords('DELETE /api/admin/leads/abc_-1')).toBe('deleted a lead');
    expect(activityWords('DELETE /api/admin/leads/clients/shop')).toBe('removed a client business');
  });
  it('has a general sentence for a route it does not know, and keeps text that is not a route', () => {
    expect(activityWords('POST /api/admin/something/new')).toBe('changed a setting');
    expect(activityWords('DELETE /api/admin/something')).toBe('deleted something');
    expect(activityWords('added an admin')).toBe('added an admin');
  });
});
