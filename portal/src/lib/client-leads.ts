// The client leads screen's types and small helpers (pages/client/ClientLeads.tsx; routes in lambda/lead_clients.py).
export type ClientLead = {
  id: string; slug: string; created_at: number; name: string; phone: string; email: string; interest: string; note: string;
  status: string; notes: string; channel: string; utm?: Record<string, string>; ref?: string;
};
export type ClientLeads = {
  client: { id: string; name: string; sites: string[]; role: 'owner' | 'staff' };
  clients: { id: string; name: string }[];
  leads: ClientLead[]; total: number; cut: boolean; statuses: string[]; counts: Record<string, number>; today: number; retention_days: number;
};

/** The query string for the client routes: only the filters that are set. */
export function clientQuery(q: { client?: string; site?: string; status?: string; q?: string }) {
  const p = new URLSearchParams(Object.entries(q).filter(([, v]) => v) as [string, string][]).toString();
  return p ? `?${p}` : '';
}

/** A WhatsApp link for an Indian or international number (+ and digits), or '' when there is no phone. */
export function whatsappLink(phone: string) {
  const digits = (phone || '').replace(/\D/g, '');
  return digits ? `https://wa.me/${digits}` : '';
}

export function sourceOf(lead: Pick<ClientLead, 'utm' | 'ref'>) {
  return lead.utm?.utm_source || lead.ref || 'direct';
}
