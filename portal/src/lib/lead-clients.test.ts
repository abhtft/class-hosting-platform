// @vitest-environment jsdom
import { describe, expect, it, vi, afterEach } from 'vitest';
import { clientAppLink, clientsForSite, removeSiteClientMember, suggestClientId, upsertSiteClientMember, type LeadClient } from './lead-clients';

const CLIENTS: LeadClient[] = [
  { id: 'asha-shop', name: 'Asha Shop', sites: ['asha', 'bina'], members: [{ email: 'a@example.com', role: 'owner' }] },
  { id: 'chai', name: 'Chai', sites: ['chai'], members: [{ email: 'c@example.com', role: 'staff' }] },
];

describe('lead-clients helpers', () => {
  afterEach(() => { vi.unstubAllGlobals(); });

  it('finds clients covering a site', () => {
    expect(clientsForSite(CLIENTS, 'bina').map((c) => c.id)).toEqual(['asha-shop']);
    expect(clientsForSite(CLIENTS, 'none')).toEqual([]);
  });

  it('suggests valid non-colliding client ids', () => {
    expect(suggestClientId('Asha Shop!', CLIENTS)).toBe('asha-shop-2');
    expect(suggestClientId('x', [])).toBe('x-biz');
    expect(suggestClientId('  New Client 1 ', CLIENTS)).toBe('new-client-1');
  });

  it('builds the client app link from app_url or portal fallback', () => {
    expect(clientAppLink('https://leads.example.com')).toBe('https://leads.example.com');
    expect(clientAppLink('')).toContain('/leads.html');
  });

  it('upserts a member onto an existing site client or creates a new one', async () => {
    const calls: { url: string; method?: string; body?: string }[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, method: init?.method, body: String(init?.body ?? '') });
      return new Response(JSON.stringify({ client: CLIENTS[0] }), { status: 200, headers: { 'content-type': 'application/json' } });
    }));
    sessionStorage.setItem('session-teacher', 't');

    await upsertSiteClientMember(CLIENTS, 'chai', 'Chai Corner', { email: 'OWNER@EXAMPLE.COM', role: 'owner' });
    expect(calls[0].url).toContain('/api/admin/leads/clients/chai');
    expect(JSON.parse(calls[0].body!).members).toEqual([{ email: 'c@example.com', role: 'staff' }, { email: 'owner@example.com', role: 'owner' }]);

    await upsertSiteClientMember(CLIENTS, 'delta', 'Delta Biz', { email: 'd@example.com', role: 'owner' });
    expect(calls[1].url).toMatch(/\/api\/admin\/leads\/clients$/);
    expect(JSON.parse(calls[1].body!)).toEqual({ id: 'delta', name: 'Delta Biz', sites: ['delta'], members: [{ email: 'd@example.com', role: 'owner' }] });
    sessionStorage.clear();
  });

  it('removes a member or deletes an empty single-site client', async () => {
    const calls: { url: string; method?: string }[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, method: init?.method });
      return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { 'content-type': 'application/json' } });
    }));
    sessionStorage.setItem('session-teacher', 't');

    const res1 = await removeSiteClientMember(CLIENTS[1], 'c@example.com');
    expect(res1.deleted).toBe(true);
    expect(calls[0]).toEqual({ url: '/api/admin/leads/clients/chai', method: 'DELETE' });

    const multiMember: LeadClient = { ...CLIENTS[0], members: [{ email: 'a@example.com', role: 'owner' }, { email: 'b@example.com', role: 'staff' }] };
    const res2 = await removeSiteClientMember(multiMember, 'b@example.com');
    expect(res2.deleted).toBe(false);
    expect(calls[1].method).toBe('POST');
    sessionStorage.clear();
  });
});
