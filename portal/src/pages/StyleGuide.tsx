// #/ui: every building block in one place, in both themes. Only in development builds (`npm run dev`); the published app leaves it out.
import { Inbox } from 'lucide-react';
import { useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogTrigger } from '@/components/ui/dialog';
import { Input, Label, Select } from '@/components/ui/input';
import { Empty, ErrorState, Loading, Skeleton } from '@/components/ui/states';
import { Switch } from '@/components/ui/switch';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { ThemeMenu } from '@/components/shell/ThemeMenu';
import { Toaster } from '@/components/shell/Toaster';
import { toast, withUndo } from '@/lib/toast';
import { S, VERBS } from '@/lib/strings';

export default function StyleGuide() {
  const [on, setOn] = useState(true);
  const [done, setDone] = useState(false);
  return (
    <main id="main" className="mx-auto flex max-w-4xl flex-col gap-8 px-4 py-8">
      <div className="flex items-center justify-between">
        <div><h1 className="m-0 text-2xl font-semibold">{S.ui.title}</h1><p className="m-0 text-sm text-muted">{S.ui.lede}</p></div>
        <ThemeMenu />
      </div>
      <section className="flex flex-wrap gap-2">
        <Button variant="primary">{VERBS.approve}</Button>
        <Button>{VERBS.cancel}</Button>
        <Button variant="outline">{VERBS.export}</Button>
        <Button variant="ghost">{VERBS.open}</Button>
        <Button variant="danger">{VERBS.revoke}</Button>
        <Button variant="link">{VERBS.open}</Button>
        <Button size="sm">Small</Button>
      </section>
      <section className="flex flex-wrap gap-2">
        <Badge>Neutral</Badge><Badge tone="strong">Strong</Badge><Badge tone="success">Live</Badge><Badge tone="warning">Expiring</Badge><Badge tone="danger">Ended</Badge><Badge tone="outline">Outline</Badge>
      </section>
      <section className="grid gap-4 sm:grid-cols-2">
        <Card><CardHeader><CardTitle>Card</CardTitle><CardDescription>Description line.</CardDescription></CardHeader><CardContent>Body text.</CardContent></Card>
        <Card><CardContent className="pt-5 flex flex-col gap-3">
          <Label>Name<Input placeholder="Alice" /></Label>
          <Label>Order<Select><option>Recent</option><option>Name</option></Select></Label>
          <label className="flex items-center gap-2 text-sm"><Checkbox checked={done} onCheckedChange={(v) => setDone(v === true)} />Done</label>
          <label className="flex items-center gap-2 text-sm"><Switch checked={on} onCheckedChange={setOn} />Switch</label>
        </CardContent></Card>
      </section>
      <Tabs defaultValue="a"><TabsList><TabsTrigger value="a">One</TabsTrigger><TabsTrigger value="b">Two</TabsTrigger></TabsList><TabsContent value="a">First tab.</TabsContent><TabsContent value="b">Second tab.</TabsContent></Tabs>
      <section className="flex flex-wrap gap-2">
        <Button onClick={() => toast('Saved')}>Toast</Button>
        <Button onClick={() => withUndo({ message: 'Marked as contacted', apply: () => {}, commit: async () => {}, revert: () => {} })}>Toast with Undo</Button>
        <Dialog><DialogTrigger asChild><Button>Dialog</Button></DialogTrigger><DialogContent title="Dialog title" description="A line of help.">Dialog body.</DialogContent></Dialog>
      </section>
      <Card><Empty icon={<Inbox />} title="Nothing is waiting" action={<Button variant="primary">Create a project</Button>}>Requests from students show up here.</Empty></Card>
      <Loading /><Skeleton className="h-16" /><ErrorState error={new Error('Example error')} onRetry={() => {}} />
      <Toaster />
    </main>
  );
}
