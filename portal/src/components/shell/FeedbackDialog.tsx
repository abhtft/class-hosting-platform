// "Send feedback" from the account menu (the classic Feedback button, web/feedback.js, native): type, area, summary, details, an optional
// screenshot (choose or paste) and the current screen's details. A project's own session can also read what it sent and the replies.
import { ImagePlus, Send } from 'lucide-react';
import { useEffect, useRef, useState, type ClipboardEvent } from 'react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { Input, Label, Select, Textarea } from '@/components/ui/input';
import { Segmented } from '@/components/ui/segmented';
import { bytes, dateTime } from '@/lib/format';
import {
  FEEDBACK_KINDS, IMAGE_TYPES, MAX_DETAILS, MAX_SUMMARY, feedbackBody, feedbackPage, imageProblem, ownFeedback, screenDetails, sendFeedback,
  senderRole, uploadImage, type FeedbackKind, type OwnFeedback,
} from '@/lib/send-feedback';
import { S } from '@/lib/strings';
import { toast } from '@/lib/toast';

const F = S.feedback;

export function FeedbackDialog({ side, open, onOpenChange, areas, area }: {
  side: 'teacher' | 'student'; open: boolean; onOpenChange: (open: boolean) => void; areas: string[]; area: string;
}) {
  const page = feedbackPage(side);
  const role = senderRole(side);
  const choices = [...areas, F.other];
  const [type, setType] = useState<FeedbackKind>('bug');
  const [where, setWhere] = useState(area);
  const [summary, setSummary] = useState('');
  const [details, setDetails] = useState('');
  const [include, setInclude] = useState(true);
  const [image, setImage] = useState<File | null>(null);
  const [preview, setPreview] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [mine, setMine] = useState<{ open: number; items: OwnFeedback[] } | null>(null);
  const [showMine, setShowMine] = useState(false);
  const file = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    setWhere(area); setType('bug'); setSummary(''); setDetails(''); setInclude(true); setImage(null); setError(''); setShowMine(false);
    if (role === 'student') ownFeedback().then((d) => setMine({ open: d.open || 0, items: d.items || [] })).catch(() => setMine(null));
    else setMine(null);
  }, [open, area, role]);
  useEffect(() => {
    if (!image) { setPreview(''); return; }
    const url = URL.createObjectURL(image);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [image]);

  const pick = (f: File | null | undefined) => {
    const problem = imageProblem(f, F.imageWords);
    if (problem) { setError(problem); return; }
    setError(''); setImage(f!);
  };
  const onPaste = (e: ClipboardEvent) => {
    if (!role) return;
    const f = [...(e.clipboardData?.files || [])].find((x) => x.type.startsWith('image/'));
    if (f) { e.preventDefault(); pick(f); }
  };
  const context = screenDetails({ page, area: where, width: window.innerWidth, height: window.innerHeight });

  const submit = async () => {
    if (!summary.trim()) { setError(F.needSummary); return; }
    setBusy(true); setError('');
    try {
      const key = image ? await uploadImage(image, role, F.uploadFailed) : null;
      await sendFeedback(role, feedbackBody({ page, type, area: where === F.other ? '' : where, summary, details, context: include ? context : null, image: key }));
      onOpenChange(false);
      toast(F.sent, { tone: 'success' });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const mineButton = mine ? <Button size="sm" variant="outline" onClick={() => setShowMine((v) => !v)}>{showMine ? F.back : F.yours(mine.open)}</Button> : null;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title={showMine ? F.yoursTitle : F.title} description={showMine ? F.yoursText : F.text} onPaste={onPaste} className="max-w-xl">
        {mineButton ? <div className="mb-3 flex justify-end">{mineButton}</div> : null}
        {showMine && mine ? (
          mine.items.length ? (
            <ul className="m-0 flex list-none flex-col gap-3 p-0">
              {mine.items.map((x) => (
                <li key={x.id} className="rounded-md border border-border p-3 text-sm">
                  <div><span className="font-medium">{F.types[x.type || 'other'] || F.types.other}</span>{` · ${x.summary || x.message || ''}`}{x.has_image ? <span className="text-muted">{` · ${F.screenshot}`}</span> : null}</div>
                  <div className="text-xs text-muted">{`${x.area ? `${x.area} · ` : ''}${dateTime(x.created_at)} · ${x.done ? F.done : F.open}`}</div>
                  {x.reply ? <p className="m-0 mt-2 text-sm"><span className="font-medium">{F.reply}</span>{x.reply.text}</p> : null}
                </li>
              ))}
            </ul>
          ) : <p className="m-0 text-sm text-muted">{F.nothing}</p>
        ) : (
          <form className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); void submit(); }} noValidate>
            <div className="flex flex-wrap items-end gap-4">
              <div className="flex flex-col gap-1.5 text-sm font-medium">
                <span>{F.type}</span>
                <Segmented label={F.type} value={type} onChange={setType} options={FEEDBACK_KINDS.map((k) => ({ value: k, label: F.types[k] }))} />
              </div>
              <Label className="min-w-40 flex-1">{F.area}
                <Select value={where} onChange={(e) => setWhere(e.target.value)}>{choices.map((c) => <option key={c} value={c}>{c}</option>)}</Select>
              </Label>
            </div>
            <Label>{F.summary}
              <Input value={summary} maxLength={MAX_SUMMARY} autoComplete="off" placeholder={F.summaryHint} onChange={(e) => setSummary(e.target.value)} required />
            </Label>
            <Label>{F.details}
              <span className="text-xs font-normal text-muted">{F.detailsHint}</span>
              <Textarea value={details} maxLength={MAX_DETAILS} rows={4} onChange={(e) => setDetails(e.target.value)} />
            </Label>
            <div className="flex flex-col gap-1.5 text-sm">
              <span className="font-medium">{F.image}</span>
              {role ? (
                <>
                  <span className="text-xs text-muted">{F.imageHint}</span>
                  {image ? (
                    <div className="flex items-center gap-3 rounded-md border border-border p-2">
                      {preview ? <img src={preview} alt="" className="size-14 rounded object-cover" /> : null}
                      <div className="min-w-0 flex-1 text-xs"><div className="truncate">{image.name || F.pasted}</div><div className="text-muted">{bytes(image.size)}</div></div>
                      <Button size="sm" variant="ghost" onClick={() => { setImage(null); if (file.current) file.current.value = ''; }}>{F.remove}</Button>
                    </div>
                  ) : (
                    <div><Button size="sm" variant="outline" onClick={() => file.current?.click()}><ImagePlus />{F.choose}</Button></div>
                  )}
                  <input ref={file} type="file" accept={IMAGE_TYPES.join(',')} className="hidden" aria-label={F.choose} onChange={(e) => pick(e.target.files?.[0])} />
                </>
              ) : <span className="text-xs text-muted">{F.noAttach}</span>}
            </div>
            <label className="flex items-start gap-2 text-sm">
              <Checkbox checked={include} onCheckedChange={(v) => setInclude(v === true)} aria-label={F.include} className="mt-0.5" />
              <span><span className="font-medium">{F.include}</span><span className="block text-xs text-muted">{F.contextLine('', context.screen, context.viewport ? context.viewport.replace('x', '×') : '')}</span></span>
            </label>
            {error ? <p role="alert" className="m-0 text-sm text-danger">{error}</p> : null}
            <div className="flex justify-end gap-2">
              <Button variant="ghost" onClick={() => onOpenChange(false)}>{F.cancel}</Button>
              <Button type="submit" variant="primary" disabled={busy || !summary.trim()}><Send />{busy ? F.sending : F.send}</Button>
            </div>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
