// The words of the lead board and table. They are apart from strings.ts so that the client app (src/client/) can use the same board and
// table without carrying the rest of the portal's wording.
export const LEAD_WORDS = {
  statuses: { new: 'New', contacted: 'Contacted', qualified: 'Qualified', won: 'Won', lost: 'Lost', spam: 'Spam' } as Record<string, string>,
  none: 'No leads yet.',
  views: { board: 'Board', table: 'Table', label: 'View' },
  columns: { when: 'When', name: 'Name', site: 'Site', contact: 'Contact', interests: 'Interested in', source: 'Source', level: 'Level', channel: 'Channel', needsReply: 'Needs reply', missedCall: 'Missed call', status: 'Status', select: 'Select', selectAll: 'Select all' },
  board: { empty: 'No leads here', drag: 'Drag a card to another column, or use its menu, to change its status.', moveTo: 'Move to', visits: (n: number) => `${n} visits` },
};
/** One entry of a person's history: their own words in quotes, a phone call without. */
export const historyWords = (m: { note: string; channel: string }) => (m.channel === 'call' ? m.note : `“${m.note}”`);
/** The kinds of contact link a visitor can tap (lambda/lead_taps.py KINDS). */
export const TAP: Record<string, string> = { call: 'Call', whatsapp: 'WhatsApp', email: 'E-mail' };
export const tappedWords = (kinds?: string[]) => (kinds ?? []).map((k) => TAP[k] ?? k).join(', ');
export const TAP_WORDS = {
  title: 'Taps on contact links',
  text: (days: number) => `The last ${days} days. A tap is counted, never the person: a browser does not tell a site who they are.`,
  none: 'No taps yet.', pages: 'By page', campaigns: 'By campaign', tapped: 'Tapped',
};
export const LEVEL: Record<string, string> = { hot: 'Hot', interested: 'Interested', neutral: 'Neutral' };
export const CHANNEL: Record<string, string> = {
  form: 'Website form', site_form: 'Site’s own form', meta_ad: 'Meta ad', chat: 'Chat', whatsapp: 'WhatsApp', web_chat: 'Website chat', messenger: 'Messenger', instagram: 'Instagram', call: 'Phone call', manual: 'Added by hand',
};
