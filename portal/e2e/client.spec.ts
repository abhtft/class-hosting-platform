// The client app (/leads.html, clients.<domain>): a business's own leads. The /api/client/* answers are played here; the server's side is
// tested in tests/test_lead_clients.py.
import { expect, test, type Page } from '@playwright/test';
import { expectAccessible } from './helpers';

const now = Math.floor(Date.now() / 1000);
const lead = (n: number, over: Record<string, unknown>) => ({
  id: `l${n}`, slug: n % 3 ? 'coaching' : 'library', created_at: now - n * 30000, last_at: now - n * 20000, name: ['Asha Verma', 'Ravi Kumar', 'Neha Singh', 'Imran Ali', 'Pooja Rao', 'Sunil Das', 'Kavita Nair'][n % 7],
  phone: `91980000000${n % 10}`, email: n % 2 ? `person${n}@example.com` : '', interests: [['Class 10 maths', 'Spoken English', 'Library seat'][n % 3]], note: 'What are the fees and timings?',
  status: ['new', 'new', 'contacted', 'qualified', 'won', 'lost'][n % 6], channel: ['whatsapp', 'form', 'meta_ad', 'manual'][n % 4], channels: [['whatsapp', 'form', 'meta_ad', 'manual'][n % 4]],
  level: ['hot', 'interested', 'neutral'][n % 3], needs_reply: n % 4 === 0, returned: n === 2, how: 'call', unanswered: n === 1 ? 2 : 0, bot: '', notes: '', todo: n < 3 ? 'hot' : '', ...over,
});
const CALLS = [{ at: now - 90000, note: 'What are the fees?', channel: 'form' }, { at: now - 3000, note: 'Missed call', channel: 'call' }];
const LEADS = Array.from({ length: 12 }, (_, n) => lead(n, n === 1 ? { missed_call: true, channels: ['form', 'call'], history: CALLS, todo: 'missed' } : {}));
const list = (role: 'owner' | 'staff', today: boolean) => ({
  client: { id: 'bright', name: 'Bright Classes', sites: ['coaching', 'library'], role, site_info: [{ slug: 'coaching', name: 'Coaching', interests: ['Class 10 maths'] }, { slug: 'library', name: 'Library', interests: ['Library seat'] }] },
  clients: [{ id: 'bright', name: 'Bright Classes' }], leads: today ? LEADS.slice(0, 5) : LEADS, total: today ? 5 : 12, cut: false,
  statuses: ['new', 'contacted', 'qualified', 'won', 'lost', 'spam'], counts: { new: 4, contacted: 2, qualified: 2, won: 2, lost: 2, spam: 0 },
  channels: { whatsapp: 5, form: 4, meta_ad: 2, manual: 1 }, levels: { hot: 4, interested: 4, neutral: 4 }, todo: { missed: 1, hot: 3, reply: 2, overdue: 1, new: 2 },
  overview: { total: 12, week: 7, week_before: 3, created: LEADS.map((l, i) => l.created_at - i * 90000) }, retention_days: 180,
});
const group = (key: string, leads: number) => ({ key, leads, hot: 1, won: 1 });
const INSIGHTS = { days: 30, periods: [7, 30, 180], leads: 12, hot: 4, won: 2, waiting: 3, by_source: [group('whatsapp', 5), group('form', 4)], by_interest: [group('Class 10 maths', 6), group('', 2)],
  by_site: [group('coaching', 8), group('library', 4)], unanswered: { people: 1, messages: 2, interests: [{ key: 'Class 10 maths', people: 1 }] } };

async function open(page: Page, role: 'owner' | 'staff' = 'owner') {
  const sent: { url: string; body: unknown; auth: string }[] = [];
  await page.addInitScript((expires) => localStorage.setItem('leads-client-session', JSON.stringify({ session: 'test-session', expires_at: expires })), now + 3600);
  await page.route('**/api/**', (route) => {
    const req = route.request(), url = new URL(req.url());
    sent.push({ url: url.pathname + url.search, body: req.postDataJSON(), auth: req.headers().authorization || '' });
    if (req.method() === 'POST') return route.fulfill({ json: url.pathname === '/api/client/leads' ? { outcome: 'new' } : { lead: {} } });
    if (url.pathname.endsWith('/insights')) return route.fulfill({ json: INSIGHTS });
    if (url.pathname.endsWith('/members')) return route.fulfill({ json: { members: [{ email: 'owner@example.com', role: 'owner' }, { email: 'staff@example.com', role: 'staff' }] } });
    return route.fulfill({ json: list(role, url.searchParams.get('view') === 'today') });
  });
  await page.goto('/leads.html');
  await expect(page.getByRole('heading', { name: 'Bright Classes' })).toBeVisible();
  return sent;
}
const shot = async (page: Page, name: string, isMobile: boolean) => {
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${isMobile ? 'phone' : 'laptop'}-${name}.png` });
};

test('a signed-out visitor sees only the sign-in', async ({ page, isMobile }) => {
  await page.goto('/leads.html');
  await expect(page.getByRole('button', { name: 'Sign in with Google' })).toBeVisible();
  await shot(page, 'signin', isMobile);
  await expectAccessible(page);
});

test('the start page\'s client door goes straight to Google sign-in', async ({ page }) => {
  await page.route('**/api/client/login/config', (route) => route.fulfill({ json: { enabled: true, host: 'https://signin.example.test', client_id: 'abc', redirect_uri: 'https://deploy.example.test/student.html', scopes: ['openid', 'email'] } }));
  await page.route('https://signin.example.test/**', (route) => route.fulfill({ contentType: 'text/html', body: '<h1>Google</h1>' }));
  await page.goto('#/');
  await page.getByRole('link', { name: /I am a client/ }).click();
  await page.waitForURL(/signin\.example\.test\/oauth2\/authorize\?.*identity_provider=Google.*state=leads-p-/);
});

for (const scheme of ['light', 'dark'] as const) {
  test(`home, leads and insights in ${scheme}`, async ({ page, isMobile }) => {
    await page.emulateMedia({ colorScheme: scheme });
    const sent = await open(page);
    await expect(page.getByText('Asha Verma').first()).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Follow up now' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Where leads come from' })).toBeVisible();
    await shot(page, `${scheme}-home`, isMobile);
    await expectAccessible(page);

    await page.getByRole('button', { name: 'Leads', exact: true }).click();
    await expect(page.getByText('Showing 12 of 12')).toBeVisible();
    await shot(page, `${scheme}-leads`, isMobile);
    await expectAccessible(page);
    if (!isMobile) {
      await page.getByRole('button', { name: 'Table', exact: true }).click();
      await expect(page.getByRole('table')).toBeVisible();
      await shot(page, `${scheme}-table`, isMobile);
      await expectAccessible(page);
    }

    await page.getByRole('button', { name: 'Insights' }).click();
    await expect(page.getByRole('heading', { name: /12 leads/ })).toBeVisible();
    await shot(page, `${scheme}-insights`, isMobile);
    await expectAccessible(page);
    expect(sent.every((s) => s.url.startsWith('/api/client/') && s.auth === 'Bearer test-session')).toBe(true);
  });
}

test('open a lead, change it, add one by hand, and see the team', async ({ page, isMobile }) => {
  const sent = await open(page);
  await page.getByRole('button', { name: /Asha Verma/ }).first().click();
  const dialog = page.getByRole('dialog');
  await shot(page, 'lead', isMobile);
  await expectAccessible(page);
  await dialog.getByLabel('Status').selectOption('contacted');
  await expect(page.getByRole('status').filter({ hasText: 'Saved.' })).toHaveCount(1);
  expect(sent.find((s) => s.url.startsWith('/api/client/leads/l0?client=bright'))?.body).toEqual({ status: 'contacted' });
  await page.keyboard.press('Escape');

  await page.getByRole('button', { name: 'Add lead' }).click();
  await dialog.getByLabel('Phone number').fill('9800000000');
  await shot(page, 'add', isMobile);
  await expectAccessible(page);
  await dialog.getByRole('button', { name: 'Add lead' }).click();
  await expect(page.getByText('Lead added.')).toBeVisible();

  await page.getByRole('button', { name: 'Team' }).click();
  await expect(dialog.getByText('staff@example.com')).toBeVisible();
  await expectAccessible(page);
});

test('a missed call says so, its history is not quoted as a message, and one press settles it', async ({ page, isMobile }) => {
  const sent = await open(page);
  await expect(page.getByText('1 missed call ·')).toBeVisible();
  await page.getByRole('button', { name: /Ravi Kumar.*Phone call.*Missed call/ }).first().click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByText('“What are the fees?”')).toBeVisible();
  await expect(dialog.getByText('“Missed call”')).toHaveCount(0);
  await shot(page, 'missed-call', isMobile);
  await expectAccessible(page);
  await dialog.getByRole('button', { name: 'Mark as replied' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Saved.' })).toHaveCount(1);
  expect(sent.find((s) => s.url.startsWith('/api/client/leads/l1?'))?.body).toEqual({ needs_reply: false });
});

test('staff see no team and no CSV; the owner does', async ({ page }) => {
  await open(page, 'staff');
  await page.getByRole('button', { name: 'Filter' }).click();
  await expect(page.getByLabel('Status')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Team' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'CSV' })).toHaveCount(0);
});

test('a person who only tries a bot chats with it on one screen, and switches between bots', async ({ page, isMobile }) => {
  const asked: { bot: string; text: string; history: { c: string; b: string }[] }[] = [];
  await page.addInitScript((expires) => localStorage.setItem('leads-client-session', JSON.stringify({ session: 'test-session', expires_at: expires })), now + 3600);
  await page.route('**/api/**', (route) => {
    const req = route.request(), url = new URL(req.url());
    if (url.pathname === '/api/client/chat') {
      asked.push(req.postDataJSON());
      return route.fulfill({ json: { reply: 'A 1 kg cake costs 500 rupees.', route: 'rag' } });
    }
    return route.fulfill({ json: { email: 'tester@example.com', leads: false, bots: [{ id: 'bakery', name: 'Sunrise Bakery', live: true }, { id: 'desk', name: 'Front desk', live: false }] } });
  });
  await page.goto('/leads.html');
  await page.getByRole('textbox', { name: 'Message' }).fill('How much is a cake?');
  await page.getByRole('button', { name: 'Send' }).click();
  await expect(page.getByText('A 1 kg cake costs 500 rupees.')).toBeVisible();
  await shot(page, 'trybot', isMobile);
  await expectAccessible(page);
  await page.getByRole('textbox', { name: 'Message' }).fill('And half?');
  await page.getByRole('button', { name: 'Send' }).click();
  await expect.poll(() => asked.length).toBe(2);
  expect(asked[1]).toMatchObject({ bot: 'bakery', text: 'And half?', history: [{ c: 'How much is a cake?', b: 'A 1 kg cake costs 500 rupees.' }] });

  await page.getByRole('combobox', { name: 'Bot' }).selectOption('desk');
  await expect(page.getByText('This bot is not ready to try yet.')).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'Message' })).toBeDisabled();
});

test('a person with leads and a bot moves between them with the buttons at the bottom', async ({ page, isMobile }) => {
  await page.route('**/api/client/bots', (route) => route.fulfill({ json: { email: 'owner@example.com', leads: true, website: true, bots: [{ id: 'desk', name: 'Front desk', live: true, numbers: { messages: 42, answered: 38, handover: 3, lead_signals: 5 } }] } }));
  await page.addInitScript((expires) => localStorage.setItem('leads-client-session', JSON.stringify({ session: 'test-session', expires_at: expires })), now + 3600);
  const data = list('owner', true);
  const client = { ...data.client, links: [{ title: 'Approve your bot plan', url: 'https://studio.example.com/plan/abc' }],
    site_info: [{ slug: 'bright', name: 'Bright Classes', interests: [], url: 'https://bright.example.com/', preview_url: 'https://bright-preview.example.com/' }] };
  await page.route(/\/api\/client\/leads/, (route) => route.fulfill({ json: { ...data, client } }));
  await page.goto('/leads.html');
  const nav = page.getByRole('navigation', { name: 'Sections' });
  await expect(page.getByRole('heading', { name: 'Bright Classes' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Approve your bot plan' })).toHaveAttribute('href', 'https://studio.example.com/plan/abc');
  await shot(page, 'nav-home', isMobile);
  await page.route('**/api/client/messages**', (route) => route.fulfill({ json: route.request().method() === 'POST' ? { done: true }
    : { messages: [{ id: 'aaaaaaaaaaaaaaaa', site: 'bright', type: 'idea', area: '', summary: 'Please add evening batches', details: '', created_at: now, done: false }], total: 1 } }));
  await nav.getByRole('button', { name: 'Website' }).click();
  await expect(page.getByText('Please add evening batches')).toBeVisible();
  await page.getByRole('button', { name: 'Mark as done' }).click();
  await expect(page.getByRole('link', { name: 'Open the website' })).toHaveAttribute('href', 'https://bright.example.com/');
  await expect(page.getByRole('link', { name: 'Open the preview (next version)' })).toBeVisible();
  await expectAccessible(page);
  await shot(page, 'nav-website', isMobile);
  await nav.getByRole('button', { name: 'Bot' }).click();
  await expect(page.getByRole('heading', { name: 'Front desk' })).toBeVisible();
  await expect(page.getByText('42 messages', { exact: false })).toBeVisible();
  await shot(page, 'nav-bot', isMobile);
  await expectAccessible(page);
  await nav.getByRole('button', { name: 'Leads' }).click();
  await expect(page.getByRole('button', { name: 'Insights' })).toBeVisible();
  await shot(page, 'nav-leads', isMobile);
});
