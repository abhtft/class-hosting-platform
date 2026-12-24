// Start here (the classic web/github.js card, native): progress, the starter kit, the one-command editor setup and auto-deploy from the
// user's own GitHub repository. Deep links only; no token is ever put in a link or a downloaded file.
import { Check, Circle } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input, Label } from '@/components/ui/input';
import {
  antigravityConfig, DOWNLOAD_FILES, KIT_FILES, mcpEntry, pageFile, parseRepo, readRepo, repoLinks, saveRepo, setupCommand, vscodeInstallLink,
} from '@/lib/start-here';
import type { StudentToken } from '@/lib/student';
import { S } from '@/lib/strings';
import { toast } from '@/lib/toast';

const T = S.student.start;
type Feature = { available?: boolean; enabled?: boolean; state?: string };

async function copy(text: string, done: string) {
  try { await navigator.clipboard.writeText(text); toast(done, { ms: 1800 }); } catch { toast(S.errors.generic, { tone: 'danger' }); }
}

function Item({ done, text, hint }: { done: boolean; text: string; hint: string }) {
  return (
    <li className="flex items-baseline gap-2 text-sm [&_svg]:size-3.5 [&_svg]:shrink-0">
      {done ? <Check className="text-success" aria-label={S.student.publish.state.done} /> : <Circle className="text-muted" aria-hidden="true" />}
      <span>{text}{!done ? <span className="text-muted"> · {hint}</span> : null}</span>
    </li>
  );
}

function Steps({ items }: { items: string[] }) {
  return <ol className="m-0 flex list-decimal flex-col gap-1 pl-5 text-sm">{items.map((line) => <li key={line}>{line}</li>)}</ol>;
}

export function StartHere({ t }: { t: StudentToken }) {
  const backend = (t.backend ?? {}) as Feature;
  const ai = (t.ai ?? {}) as Feature;
  const [version, setVersion] = useState('');
  const [entry, setEntry] = useState<ReturnType<typeof mcpEntry> | null>(null);
  const [repoText, setRepoText] = useState(readRepo);
  const [layout, setLayout] = useState<'frontend' | 'root'>('frontend');
  const origin = location.origin;
  const command = setupCommand(origin);
  useEffect(() => {
    fetch(pageFile(KIT_FILES.version)).then((r) => (r.ok ? r.json() : null)).then((v) => { if (v?.kitVersion) setVersion(v.kitVersion); }).catch(() => {});
    fetch(pageFile('mcp-version.json')).then((r) => (r.ok ? r.json() : null)).then((v) => {
      if (v?.version) setEntry(mcpEntry(v.version, origin, /Windows/i.test(navigator.userAgent || '')));
    }).catch(() => {});
  }, [origin]);
  const repo = parseRepo(repoText);
  useEffect(() => { if (repo) saveRepo(repo.base); }, [repo?.base]); // eslint-disable-line react-hooks/exhaustive-deps
  const links = repo ? repoLinks(repo) : null;
  const G = T.github;
  return (
    <Card>
      <CardHeader><CardTitle>{T.title}</CardTitle><CardDescription>{T.hint}</CardDescription></CardHeader>
      <CardContent className="flex flex-col gap-4">
        <div className="flex flex-col gap-1.5">
          <strong className="text-sm">{T.progress}</strong>
          <ul className="m-0 flex list-none flex-col gap-1 p-0" aria-label={T.progress}>
            <Item done={Boolean(t.last_deploy_at)} text={T.published} hint={T.publishedHint} />
            {backend.available ? <Item done={backend.state === 'ready'} text={T.backend} hint={backend.enabled ? T.backendOn : T.backendOff} /> : null}
            {ai.available ? <Item done={Boolean(ai.enabled)} text={T.ai} hint={T.aiHint} /> : null}
          </ul>
        </div>
        <details open className="rounded-md border border-border p-3">
          <summary className="cursor-pointer text-sm font-medium">{T.kit.title}</summary>
          <div className="mt-3 flex flex-col gap-3">
            <p className="m-0 text-sm text-muted">{T.kit.text}</p>
            <div className="flex flex-wrap items-center gap-2">
              <Button asChild variant="primary" size="sm"><a href={pageFile(KIT_FILES.zip)} download="class-platform-starter.zip">{T.kit.download}</a></Button>
              {version ? <span className="text-xs text-muted">{T.kit.version(version)}</span> : null}
            </div>
            <Steps items={T.kit.steps} />
          </div>
        </details>
        <details className="rounded-md border border-border p-3">
          <summary className="cursor-pointer text-sm font-medium">{T.other}</summary>
          <div className="mt-3 flex flex-col gap-3">
            <details className="rounded-md border border-border p-3">
              <summary className="cursor-pointer text-sm font-medium">{T.editor.title}</summary>
              <div className="mt-3 flex flex-col gap-3">
                <p className="m-0 text-sm text-muted">{T.editor.text}</p>
                <code className="break-all rounded-md bg-surface-2 px-2 py-1 text-xs">{command}</code>
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" variant="primary" onClick={() => copy(command, T.editor.copied)}>{T.editor.copy}</Button>
                  {entry ? <Button asChild size="sm" variant="outline"><a href={vscodeInstallLink(entry)}>{T.editor.vscode}</a></Button> : null}
                  <Button size="sm" variant="outline" disabled={!entry} onClick={() => entry && copy(antigravityConfig(entry), T.editor.configCopied)}>{T.editor.antigravity}</Button>
                </div>
                <Steps items={T.editor.steps} />
              </div>
            </details>
            <details className="rounded-md border border-border p-3">
              <summary className="cursor-pointer text-sm font-medium">{G.title}</summary>
              <div className="mt-3 flex flex-col gap-3">
                <Label>{G.repo}<Input value={repoText} onChange={(e) => setRepoText(e.target.value)} placeholder={G.placeholder} spellCheck={false} autoComplete="off" /></Label>
                {repoText.trim() && !repo ? <p className="m-0 text-sm text-danger">{G.bad}</p> : null}
                {links ? (
                  <>
                    <div className="flex flex-wrap gap-2">
                      <Button asChild size="sm" variant="outline"><a href={links.secret} target="_blank" rel="noopener noreferrer">{G.secret}</a></Button>
                      <Button asChild size="sm" variant="outline"><a href={links.actions} target="_blank" rel="noopener noreferrer">{G.actions}</a></Button>
                    </div>
                    <p className="m-0 text-xs text-muted">{G.secretHint}</p>
                  </>
                ) : null}
                <details className="rounded-md border border-border p-3">
                  <summary className="cursor-pointer text-sm font-medium">{G.existing}</summary>
                  <div className="mt-3 flex flex-col gap-2 text-sm">
                    <strong>{G.where}</strong>
                    {(['frontend', 'root'] as const).map((v) => (
                      <label key={v} className="flex items-center gap-2"><input type="radio" name="gh-layout" checked={layout === v} onChange={() => setLayout(v)} className="accent-[var(--ui-accent)]" />{G[v]}</label>
                    ))}
                    <div className="flex flex-wrap gap-2">
                      <Button asChild size="sm" variant="outline"><a href={pageFile(DOWNLOAD_FILES.cli)} download={DOWNLOAD_FILES.cli}>{G.cli}</a></Button>
                      <Button asChild size="sm" variant="outline"><a href={pageFile(DOWNLOAD_FILES.workflow[layout])} download="deploy.yml">{G.workflow}</a></Button>
                      <Button asChild size="sm" variant="outline"><a href={pageFile(DOWNLOAD_FILES.guide)} download="GITHUB-DEPLOY-GUIDE.md">{G.guide}</a></Button>
                    </div>
                    <p className="m-0 text-xs text-muted">{G.steps}</p>
                  </div>
                </details>
              </div>
            </details>
          </div>
        </details>
      </CardContent>
    </Card>
  );
}

export const hasSavedRepo = () => Boolean(parseRepo(readRepo()));
