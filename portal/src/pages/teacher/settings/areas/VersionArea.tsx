// Settings > Version and updates (the classic Version tab, native): the platform's version, the newest release, the laptop commands.
import { isNewer, isSecurity, notesText, teacherCommands } from '@web/updates.js';
import { Card } from '@/components/ui/card';
import { Empty, Loading } from '@/components/ui/states';
import { S } from '@/lib/strings';
import { toast } from '@/lib/toast';
import { usePortalUpdates } from '@/lib/updates';
import { Act, Facts, Small } from '../../projects/details/parts';

const V = S.areas.version;

function Command({ label, text, hint }: { label: string; text: string; hint: string }) {
  return (
    <div className="flex flex-col gap-1">
      <strong className="text-sm">{label}</strong>
      <div className="flex flex-wrap items-center gap-2"><code className="break-all rounded-md bg-surface-2 px-2 py-1 text-xs">{text}</code>
        <Act onClick={async () => { await navigator.clipboard.writeText(text); toast(V.copied, { ms: 1800 }); }}>{V.copy}</Act></div>
      <Small>{hint}</Small>
    </div>
  );
}

export function VersionArea() {
  const { info, release, loaded, checking, check } = usePortalUpdates({ askGitHub: true, always: true });
  if (!loaded) return <Loading />;
  if (!info) return <Empty title={V.unknown} />;
  const newer = Boolean(release?.version && isNewer(release.version, info.platform));
  const security = newer && isSecurity(release);
  const { upgrade } = teacherCommands(info.repo, { latest: newer ? release?.version : '' });
  const { goBack } = teacherCommands(info.repo, { previous: info.previous });
  return (
    <div className="flex flex-col gap-4">
      <Card className="p-4">
        <Facts rows={[
          [V.platform, info.platform],
          [V.newest, checking ? V.checkingShort : release?.version ? release.version : info.repo ? V.noRelease : V.noAddress],
          [V.notices, info.notices ? V.noticesOn : V.noticesOff],
        ]} />
      </Card>
      {newer && release ? (
        <Card className="flex flex-col gap-3 p-4">
          <p className={security ? 'm-0 font-medium text-danger' : 'm-0 font-medium text-warning'} role="status">{security ? V.security(release.version) : V.out(release.version)}</p>
          {release.notes ? <pre className="m-0 max-h-64 overflow-auto whitespace-pre-wrap text-xs">{notesText(release.notes)}</pre> : null}
          {upgrade ? <Command label={V.update} text={upgrade} hint={V.updateHint} /> : null}
        </Card>
      ) : release?.version ? <p className="m-0 text-sm text-success" role="status">{V.upToDate}</p> : null}
      {goBack ? <Card className="p-4"><Command label={V.goBack(info.previous)} text={goBack} hint={V.goBackHint} /></Card> : null}
      {info.repo ? <div><Act disabled={checking} onClick={check}>{V.check}</Act></div> : null}
    </div>
  );
}
