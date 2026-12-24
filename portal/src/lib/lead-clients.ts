// Lead clients (businesses that see their own leads on clients.<domain>): API calls and pure helpers (docs/LEADS.md, "The client app").
import { api } from './api';

export type ClientRole = 'owner' | 'staff';
export type LeadClientMember = { email: string; role: ClientRole };
export type ClientLink = { title: string; url: string };
export type LeadClient = {
  id: string; name: string; sites: string[]; members: LeadClientMember[]; links?: ClientLink[];
  created_at?: number; updated_at?: number;
};
export type LeadClientsData = { clients: LeadClient[]; app_url?: string };

export const loadLeadClients = (signal?: AbortSignal) =>
  api<LeadClientsData>('/api/admin/leads/clients', { role: 'teacher', signal });

export const saveLeadClient = (body: { id: string; name: string; sites: string[]; members: LeadClientMember[]; links?: ClientLink[] }) =>
  api<{ client: LeadClient }>('/api/admin/leads/clients', { method: 'POST', body, role: 'teacher' });

export const updateLeadClient = (id: string, body: Partial<{ name: string; sites: string[]; members: LeadClientMember[]; links: ClientLink[] }>) =>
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

export const ownerOf = (client: LeadClient) => client.members.find((m) => m.role === 'owner')?.email ?? '';

/** Keep the staff, name exactly one owner. The previous owner loses access. */
export const withOwner = (members: LeadClientMember[], owner: string): LeadClientMember[] => [
  { email: owner, role: 'owner' }, ...members.filter((m) => m.role === 'staff' && m.email !== owner),
];

/**
 * Give a site its client owner (platform owner only). A site with a business gets a new owner for that business. A site without one joins
 * the business this e-mail already owns, so one sign-in shows all their sites; else a new business is made for it.
 */
export async function setSiteOwner(clients: LeadClient[], slug: string, fallbackName: string, rawEmail: string) {
  const email = rawEmail.trim().toLowerCase();
  const onSite = clientsForSite(clients, slug)[0];
  if (onSite) return updateLeadClient(onSite.id, { members: withOwner(onSite.members, email) });
  const owned = clients.find((c) => ownerOf(c) === email);
  if (owned) return updateLeadClient(owned.id, { sites: [...owned.sites, slug] });
  const id = suggestClientId(slug, clients);
  return saveLeadClient({ id, name: fallbackName || slug, sites: [slug], members: [{ email, role: 'owner' }] });
}

/** Remove one staff member from a client. The owner is changed with setSiteOwner, never removed. */
export const removeSiteStaff = (client: LeadClient, email: string) =>
  updateLeadClient(client.id, { members: client.members.filter((m) => m.role === 'owner' || m.email !== email) });
