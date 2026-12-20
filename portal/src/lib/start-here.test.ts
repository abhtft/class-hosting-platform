import { describe, expect, it } from 'vitest';
import { KIT_FILES, antigravityConfig, mcpEntry, parseRepo, projectPagePlan, repoLinks, setupCommand, vscodeInstallLink } from './start-here';

describe('Start here (the classic github.js rules)', () => {
  it('reads a GitHub repository address, and nothing else', () => {
    expect(parseRepo('github.com/alice/my-site.git/')).toEqual({ owner: 'alice', repo: 'my-site', base: 'https://github.com/alice/my-site' });
    expect(parseRepo('https://gitlab.com/a/b')).toBeNull();
    expect(parseRepo('https://github.com/bad-/x')).toBeNull();
    expect(repoLinks(parseRepo('https://github.com/a/b')!).secret).toBe('https://github.com/a/b/settings/secrets/actions/new');
    expect(parseRepo('  https://www.github.com/Alice-1/repo_name.v2  ')?.repo).toBe('repo_name.v2');
    for (const bad of ['', 'https://github.com/alice', 'https://evil.com/alice/repo', 'https://github.com/alice/repo/extra', 'http://github.com/alice/repo', 'https://github.com/-bad-/repo',
      'https://github.com/alice/..', 'https://github.com/alice/repo?x=1', 'https://github.com/alice/repo#frag', 'javascript:alert(1)', 'https://github.com/alice/re po', 'https://github.com/a"b/repo']) {
      expect(parseRepo(bad), bad).toBeNull();
    }
  });
  it('builds links that carry no token', () => {
    const link = vscodeInstallLink(mcpEntry('1.2.3', 'https://deploy.example.com'));
    expect(JSON.parse(decodeURIComponent(link.slice('vscode:mcp/install?'.length)))).toEqual({ name: 'class-platform', command: 'npx', args: ['-y', 'https://deploy.example.com/class-platform-mcp-1.2.3.tgz'] });
    expect(/mds_/.test(link + antigravityConfig(mcpEntry('1', 'https://x.example')))).toBe(false);
    expect(KIT_FILES).toEqual({ zip: 'starter-kit.zip', version: 'kit-version.json' });
  });
  it('builds the editor setup without a token', () => {
    expect(setupCommand('https://p.example.com/')).toBe('npx -y https://p.example.com/class-platform-mcp.tgz setup');
    const win = mcpEntry('1.2.3', 'https://p.example.com', true);
    expect(win.command).toBe('cmd');
    expect(vscodeInstallLink(win)).toMatch(/^vscode:mcp\/install\?/);
    expect(JSON.parse(antigravityConfig(mcpEntry('1.2.3', 'https://p.example.com'))).mcpServers['class-platform'].command).toBe('npx');
  });
  it('shows the Playground state on the project screen', () => {
    expect(projectPagePlan({ available: true, enabled: false })).toEqual({ kind: 'none' });
    expect(projectPagePlan({ available: true, enabled: true, state: 'ready', repo: 'o/r', url: 'u' })).toMatchObject({ kind: 'open', repo: 'o/r' });
    expect(projectPagePlan({ available: true, enabled: true, google_people: 0 })).toEqual({ kind: 'note', note: 'nobodyGoogle' });
    expect(projectPagePlan({ available: true, enabled: true, state: 'failed', error: 'x' })).toEqual({ kind: 'note', note: 'failed', error: 'x' });
  });
});
