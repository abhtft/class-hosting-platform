// class_leads: an entry of your app's own form also becomes a lead in the team's list of enquiries. Node 22 built-ins only.
//
//   import * as classLeads from './class_leads.mjs';
//
//   await classLeads.save({ name, phone, interest: 'Class 9 maths', message, page: '/fees' });   // { saved: true, outcome: 'new' }
//
// A phone number or an e-mail address is needed, the rest is optional. The contact form (class_forms, form name "contact") already does this by itself: call
// save() only for a form of your own, after you kept the entry.
//
// It never throws and never slows a page for long: when the lead card is not switched on for this site, or the platform does not answer, the answer says
// { saved: false, outcome: '<why>' } and one log line has the reason (never what the visitor wrote). So always keep the entry in your own app first.
//
//   new, merged     saved (merged: this person was already a lead)     off, not_installed   the lead card is not switched on for this site
//   contact         no usable phone number or e-mail address           rate_contact, rate_site   too many from this person or on this site today
//   not_enabled     class storage is off (it carries the key)          unavailable, error   the platform did not answer
//
// Say it in the app: put a sentence in dataKept (src/site.json) that the enquiry reaches the team. On your computer (npm run dev) the leads are written to
// .class-storage/leads.jsonl, so you can see what would be sent.
import * as log from './class_log.mjs';
import * as storage from './class_storage.mjs';

const TRACKING = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content', 'fbclid', 'gclid', 'ref', 'vid', 'lang'];

/** Send one entry to the team's list of enquiries. Always resolves to { saved, outcome }. */
export async function save({ name, phone, email, interest, message, page, ...tracking } = {}) {
  const given = { name, phone, email, interest, page, note: message, ...Object.fromEntries(TRACKING.map((k) => [k, tracking[k]])) };
  const lead = Object.fromEntries(Object.entries(given).filter(([, v]) => v !== undefined && v !== null && String(v).trim()).map(([k, v]) => [k, String(v).trim().slice(0, 2000)]));
  if (!lead.phone && !lead.email) return { saved: false, outcome: 'contact' };
  let result;
  try {
    const answer = await storage.saveLead(lead);
    result = { saved: answer.saved === true, outcome: String(answer.outcome || 'error') };
  } catch (error) { // a lead is an extra: it must never break the form that sent it
    result = { saved: false, outcome: error instanceof storage.StorageError ? error.kind : 'error' };
  }
  if (!result.saved && !['off', 'not_installed', 'not_enabled'].includes(result.outcome)) log.warn('lead not sent', { reason: result.outcome });
  return result;
}
