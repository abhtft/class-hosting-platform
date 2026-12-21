// Lead clients (businesses that see their own leads on leads.<domain>): API calls and pure helpers (docs/LEADS.md, "The client app").
import { api } from './api';

export type ClientRole = 'owner' | 'staff';
export type LeadClientMember = { email: string; role: ClientRole };
export type LeadClient = {
  id: string; name: string; sites: string[]; members: LeadClientMember[];
  created_at?: number; updated_at?: number;
};
export type LeadClientsData = { clients: LeadClient[]; app_url?: string };

export const loadLeadClients = (signal?: AbortSignal) =>
  api<LeadClientsData>('/api/admin/leads/clients', { role: 'teacher', signal });

export const saveLeadClient = (body: { id: string; name: string; sites: string[]; members: LeadClientMember[] }) =>
  api<{ client: LeadClient }>('/api/admin/leads/clients', { method: 'POST', body, role: 'teacher' });

export const updateLeadClient = (id: string, body: Partial<{ name: string; sites: string[]; members: LeadClientMember[] }>) =>
  api<{ client: LeadClient }>(`/api/admin/leads/clients/${encodeURIComponent(id)}`, { method: 'POST', body, role: 'teacher' });

export const deleteLeadClient = (id: string) =>
  api<{ deleted: string }>(`/api/admin/leads/clients/${encodeURIComponent(id)}`, { method: 'DELETE', role: 'teacher' });

export const clientsForSite = (clients: LeadClient[], slug: string) =>
  clients.filter((c) => c.sites.includes(slug));

/** Build a valid 2-40 char lowercase [a-z0-9-] id not already used in `clients`. */
export function suggestClientId(raw: string, clients: Pick<LeadClient, 'id'>[] = []) {
  const taken = new Set(clients.map((c) => c.id));
  let base = raw.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 36);
  if (!base) base = 'client';
  if (base.length < 2) base = `${base}-biz`;
  if (!taken.has(base)) return base;
  for (let i = 2; i < 100; i += 1) {
    const candidate = `${base.slice(0, 40 - String(i).length - 1)}-${i}`;
    if (!taken.has(candidate)) return candidate;
  }
  return `${base.slice(0, 32)}-${Date.now().toString(36).slice(-6)}`;
}

export function clientAppLink(appUrl?: string) {
  if (appUrl) return appUrl;
  if (typeof window !== 'undefined' && window.location?.origin) return `${window.location.origin}/leads.html`;
  return '/leads.html';
}

/** Add or update one member on a site's client: creates a single-site client when none covers `slug` yet. */
export async function upsertSiteClientMember(
  clients: LeadClient[], slug: string, fallbackName: string, member: LeadClientMember,
) {
  const email = member.email.trim().toLowerCase();
  const existing = clientsForSite(clients, slug)[0];
  if (existing) {
    const next = [...existing.members.filter((m) => m.email !== email), { email, role: member.role }];
    return updateLeadClient(existing.id, { members: next });
  }
  const id = suggestClientId(slug, clients);
  return saveLeadClient({ id, name: fallbackName || slug, sites: [slug], members: [{ email, role: member.role }] });
}

/** Remove one member from a client; deletes the client when that removes the last member of a single-site client. */
export async function removeSiteClientMember(client: LeadClient, email: string) {
  const remaining = client.members.filter((m) => m.email !== email);
  if (!remaining.length && client.sites.length <= 1) {
    await deleteLeadClient(client.id);
    return { deleted: true as const };
  }
  await updateLeadClient(client.id, { members: remaining });
  return { deleted: false as const };
}
