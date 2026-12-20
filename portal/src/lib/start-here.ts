// The user's Start here card (the classic web/github.js, ported): the starter kit, the one-command editor setup and auto-deploy from their own
// GitHub repository. Deep links only: no token is ever put in a link or a downloaded file. The files sit next to the pages, one folder up.
export const DOWNLOAD_FILES = { cli: 'portal-deploy.mjs', guide: 'github-deploy-guide.md', workflow: { frontend: 'deploy-frontend-folder.yml', root: 'deploy-root-app.yml' } };
export const KIT_FILES = { zip: 'starter-kit.zip', version: 'kit-version.json' };
/** A published file next to the pages (the app lives in app/, the files one folder up). */
export const pageFile = (name: string) => new URL(`../${name}`, location.href).href;

export const setupCommand = (origin: string) => `npx -y ${String(origin).replace(/\/$/, '')}/class-platform-mcp.tgz setup`;
export function mcpEntry(version: string, origin: string, windows = false) {
  const npx = ['-y', `${String(origin).replace(/\/$/, '')}/class-platform-mcp-${version}.tgz`];
  return windows ? { command: 'cmd', args: ['/c', 'npx', ...npx] } : { command: 'npx', args: npx };
}
type Entry = ReturnType<typeof mcpEntry>;
export const vscodeInstallLink = (entry: Entry) => `vscode:mcp/install?${encodeURIComponent(JSON.stringify({ name: 'class-platform', ...entry }))}`;
export const antigravityConfig = (entry: Entry) => JSON.stringify({ mcpServers: { 'class-platform': entry } }, null, 2);

const REPO_KEY = 'student-github-repo'; // the same key as the classic page, so a saved repository carries over
export type Repo = { owner: string; repo: string; base: string };
export function parseRepo(text: string): Repo | null {
  const m = String(text ?? '').trim().match(/^(?:https:\/\/)?(?:www\.)?github\.com\/([A-Za-z0-9](?:[A-Za-z0-9-]{0,38}))\/([A-Za-z0-9._-]{1,100}?)(?:\.git)?\/?$/);
  if (!m || m[2] === '.' || m[2] === '..' || m[1].endsWith('-')) return null;
  return { owner: m[1], repo: m[2], base: `https://github.com/${m[1]}/${m[2]}` };
}
export const repoLinks = (repo: Repo) => ({ secret: `${repo.base}/settings/secrets/actions/new`, actions: `${repo.base}/actions` });
export const readRepo = () => { try { return localStorage.getItem(REPO_KEY) || ''; } catch { return ''; } };
export const saveRepo = (value: string) => { try { localStorage.setItem(REPO_KEY, value); } catch { /* the box starts empty next time */ } };

export type Playground = { available?: boolean; enabled?: boolean; state?: string; error?: string; repo?: string; url?: string; google_people?: number;
  editors?: Partial<Record<'claude' | 'codespaces' | 'githubdev', string>> };
/** What the project page shows about the Playground (web/playground.js projectPagePlan, the same rules). */
export function projectPagePlan(p: Playground | undefined | null) {
  if (!p || !p.available || !p.enabled) return { kind: 'none' as const };
  if (p.state === 'archived') return { kind: 'note' as const, note: 'archived' as const };
  if (p.state === 'released') return { kind: 'note' as const, note: 'released' as const };
  if (p.state === 'ready' && p.repo) return { kind: 'open' as const, repo: p.repo, url: p.url || '', editors: p.editors || {} };
  if (p.state === 'failed') return { kind: 'note' as const, note: 'failed' as const, error: p.error || '' };
  if (p.state === 'creating') return { kind: 'note' as const, note: 'creating' as const };
  if (p.google_people === 0) return { kind: 'note' as const, note: 'nobodyGoogle' as const };
  return { kind: 'note' as const, note: 'make' as const };
}
