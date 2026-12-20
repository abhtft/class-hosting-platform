// Browser tests of the new portal (decision S22): sign-in and navigation, accessibility (axe) and screenshots, against the real Lambda code
// with in-memory AWS (tests/dev_server.py). Run: npm run e2e (needs Python 3 with boto3, and `npx playwright install chromium` once).
import { defineConfig, devices } from '@playwright/test';

// Each screen size gets its own dev server, because tests change its data (approve a request, create a project).
const PORT = 8791;
const PHONE_PORT = 8792;
const server = (port: number) => ({ command: `python3 ../tests/dev_server.py ${port}`, url: `http://127.0.0.1:${port}/app/index.html`, reuseExistingServer: !process.env.CI, timeout: 60_000 });
export default defineConfig({
  testDir: 'e2e',
  timeout: 30_000,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: { baseURL: `http://127.0.0.1:${PORT}/app/index.html`, trace: 'retain-on-failure', locale: 'en-IN', timezoneId: 'Asia/Kolkata', reducedMotion: 'reduce' },
  expect: { toHaveScreenshot: { maxDiffPixelRatio: 0.02, animations: 'disabled' } },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 860 } } },
    { name: 'phone', use: { ...devices['Pixel 7'], baseURL: `http://127.0.0.1:${PHONE_PORT}/app/index.html` } },
  ],
  webServer: [server(PORT), server(PHONE_PORT)],
});
