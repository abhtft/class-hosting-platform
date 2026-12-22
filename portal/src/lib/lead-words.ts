// The words of the lead board and table. They are apart from strings.ts so that the client app (src/client/) can use the same board and
// table without carrying the rest of the portal's wording.
export const LEAD_WORDS = {
  statuses: { new: 'New', contacted: 'Contacted', qualified: 'Qualified', won: 'Won', lost: 'Lost', spam: 'Spam' } as Record<string, string>,
  views: { board: 'Board', table: 'Table', label: 'View' },
  columns: { when: 'When', name: 'Name', site: 'Site', contact: 'Contact', interests: 'Interested in', source: 'Source', status: 'Status', select: 'Select', selectAll: 'Select all' },
  board: { empty: 'No leads here', drag: 'Drag a card to another column, or use its menu, to change its status.', moveTo: 'Move to', visits: (n: number) => `${n} visits` },
};
