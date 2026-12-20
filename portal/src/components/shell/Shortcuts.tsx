import { Dialog, DialogContent } from '@/components/ui/dialog';
import { Kbd } from '@/components/ui/kbd';
import { S } from '@/lib/strings';

export function Shortcuts({ open, onOpenChange }: { open: boolean; onOpenChange: (v: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title={S.shortcuts.title}>
        <dl className="grid grid-cols-[auto_1fr] items-center gap-x-6 gap-y-2 text-sm m-0">
          {S.shortcuts.rows.map(([keys, what]) => (
            <div key={keys} className="contents">
              <dt className="flex gap-1">{keys.split(' ').map((k, i) => (k === 'then' ? <span key={i} className="text-muted text-xs self-center">then</span> : <Kbd key={i}>{k}</Kbd>))}</dt>
              <dd className="m-0 text-muted">{what}</dd>
            </div>
          ))}
        </dl>
      </DialogContent>
    </Dialog>
  );
}
