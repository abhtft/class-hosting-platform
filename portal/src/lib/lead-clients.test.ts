// @vitest-environment jsdom
import { describe, expect, it, vi, afterEach } from 'vitest';
import { clientAppLink, clientsForSite, removeSiteStaff, setSiteOwner, suggestClientId, withOwner, type LeadClient } from './lead-clients';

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

  it('keeps the staff and names exactly one owner', () => {
    expect(withOwner([{ email: 'a@example.com', role: 'owner' }, { email: 's@example.com', role: 'staff' }, { email: 'n@example.com', role: 'staff' }], 'n@example.com'))
      .toEqual([{ email: 'n@example.com', role: 'owner' }, { email: 's@example.com', role: 'staff' }]);
  });

  it('changes the owner, joins a site to the business the e-mail owns, or makes a new business', async () => {
    const calls: { url: string; body: string }[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, body: String(init?.body ?? '') });
      return new Response(JSON.stringify({ client: CLIENTS[0] }), { status: 200, headers: { 'content-type': 'application/json' } });
    }));
    sessionStorage.setItem('session-teacher', 't');

    await setSiteOwner(CLIENTS, 'chai', 'Chai Corner', 'NEW@EXAMPLE.COM');
    expect(calls[0].url).toContain('/api/admin/leads/clients/chai');
    expect(JSON.parse(calls[0].body).members).toEqual([{ email: 'new@example.com', role: 'owner' }, { email: 'c@example.com', role: 'staff' }]);

    await setSiteOwner(CLIENTS, 'delta', 'Delta Biz', 'a@example.com');
    expect(calls[1].url).toContain('/api/admin/leads/clients/asha-shop');
    expect(JSON.parse(calls[1].body)).toEqual({ sites: ['asha', 'bina', 'delta'] });

    await setSiteOwner(CLIENTS, 'delta', 'Delta Biz', 'd@example.com');
    expect(calls[2].url).toMatch(/\/api\/admin\/leads\/clients$/);
    expect(JSON.parse(calls[2].body)).toEqual({ id: 'delta', name: 'Delta Biz', sites: ['delta'], members: [{ email: 'd@example.com', role: 'owner' }] });
    sessionStorage.clear();
  });

  it('removes staff and never the owner', async () => {
    const bodies: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init?: RequestInit) => {
      bodies.push(String(init?.body ?? ''));
      return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { 'content-type': 'application/json' } });
    }));
    sessionStorage.setItem('session-teacher', 't');
    const team: LeadClient = { ...CLIENTS[0], members: [{ email: 'a@example.com', role: 'owner' }, { email: 'b@example.com', role: 'staff' }] };
    await removeSiteStaff(team, 'b@example.com');
    await removeSiteStaff(team, 'a@example.com');
    expect(JSON.parse(bodies[0]).members).toEqual([{ email: 'a@example.com', role: 'owner' }]);
    expect(JSON.parse(bodies[1]).members).toHaveLength(2);
    sessionStorage.clear();
  });
});
