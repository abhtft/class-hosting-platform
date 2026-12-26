// The client app's longer phrases, as strings.ts holds the portal's (kept apart so the app does not carry the portal's wording).
export const WORDS = {
  followUp: 'Follow up now',
  markReplied: 'Mark as replied',
  accessEnded: 'Your access has ended',
  how: 'How they got in touch',
  asked: 'What they asked',
  signInTitle: 'Your leads and your bot',
  signInHelp: 'Sign in with the Google account that was added for your business, to see your leads or try your bot.',
  nav: { home: 'Home', leads: 'Leads', bot: 'Bot', website: 'Website' },
  links: 'For you',
  numbers: (n: { messages: number; answered: number; handover: number; lead_signals: number }) =>
    `Customers, last 30 days: ${n.messages} messages · ${n.answered} answered · ${n.handover} passed to a person · ${n.lead_signals} showed interest`,
  visitorMessages: 'Messages from visitors',
  noMessages: 'No messages from visitors yet.',
  markDone: 'Mark as done',
  reopen: 'Open again',
  openSite: 'Open the website',
  openPreview: 'Open the preview (next version)',
  allLeads: 'All leads',
  testNote: 'Test chat: nothing here reaches a customer, and no enquiry is saved.',
  notLive: 'This bot is not ready to try yet. Ask Margdarshak to make a version live.',
  askHint: 'Ask what your customers would ask, in your own words.',
};
