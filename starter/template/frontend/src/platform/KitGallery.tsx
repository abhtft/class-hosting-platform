import { useState } from 'react'
import { useConfirm, useToast } from './ui'
import { Alert, Badge, Button, ButtonLink, Card, Checkbox, Dialog, EmptyState, Grid, Input, Row, Select, Skeleton, Spinner, Stack, Switch, Tabs, Textarea } from './components'

/**
 * Every platform component on one page, at /_kit while `npm run dev` runs (it never ships in the published app).
 * Use it to see what exists before building something by hand, and to check a new look (change tokens in styles.css) in light and dark.
 */
export default function KitGallery() {
  const toast = useToast()
  const confirm = useConfirm()
  const [open, setOpen] = useState(false)
  const [on, setOn] = useState(true)
  const [loading, setLoading] = useState(false)
  return (
    <Stack gap={5}>
      <div>
        <h1>The kit's components</h1>
        <p className="ui-muted">Import them from <code>./platform</code>. Change the look with tokens (for example <code>--app-accent</code>) in <code>src/styles.css</code>. This page exists only in <code>npm run dev</code>.</p>
      </div>
      <Card title="Buttons">
        <Row>
          <Button variant="primary">Primary</Button>
          <Button>Secondary</Button>
          <Button variant="ghost">Ghost</Button>
          <Button variant="danger" onClick={async () => { if (await confirm({ title: 'Delete this?', confirmLabel: 'Delete', danger: true })) toast('Deleted', 'success') }}>Danger</Button>
          <Button variant="primary" loading={loading} onClick={() => { setLoading(true); setTimeout(() => setLoading(false), 1500) }}>Save</Button>
          <Button size="sm">Small</Button>
          <ButtonLink to="/">A link that looks like a button</ButtonLink>
        </Row>
      </Card>
      <Card title="Form fields">
        <Grid min={240}>
          <Input label="Name" placeholder="Asha" required />
          <Input label="E-mail" type="email" error="Write a full e-mail address, with an @ and a dot." />
          <Select label="Class" options={['9A', '9B', '10A']} placeholder="Choose a class" />
          <Textarea label="Message" hint="At most 500 characters." rows={3} />
        </Grid>
        <Row gap={5}>
          <Checkbox label="Remember me" />
          <Switch label="Reminders" checked={on} onChange={(e) => setOn(e.target.checked)} />
        </Row>
      </Card>
      <Card title="Messages and labels">
        <Alert tone="info" title="Heads up">Class storage is off, so notes are kept in this browser only.</Alert>
        <Alert tone="success" title="Saved" />
        <Alert tone="warning" title="Almost full">You have used 90% of your AI allowance.</Alert>
        <Alert tone="danger" title="Could not save">The server could not be reached.</Alert>
        <Row>
          <Badge>Draft</Badge> <Badge tone="success">Paid</Badge> <Badge tone="warning">Due soon</Badge> <Badge tone="danger">Late</Badge> <Badge tone="info">New</Badge>
        </Row>
        <Button onClick={() => toast('A short message that goes away by itself')}>Show a toast</Button>
      </Card>
      <Card title="Loading and empty">
        <Row gap={4}><Spinner /> <Spinner size="lg" /></Row>
        <Skeleton lines={3} />
        <EmptyState title="No notes yet" action={<Button variant="primary">Write the first note</Button>}>Your notes appear here.</EmptyState>
      </Card>
      <Card title="Tabs and dialog">
        <Tabs tabs={[{ id: 'a', label: 'This week', content: <p>Three tasks this week.</p> }, { id: 'b', label: 'All', content: <p>Twelve tasks in all.</p> }]} />
        <Button onClick={() => setOpen(true)}>Open a dialog</Button>
        <Dialog open={open} onClose={() => setOpen(false)} title="Edit note" footer={<><Button onClick={() => setOpen(false)}>Cancel</Button><Button variant="primary" onClick={() => setOpen(false)}>Save</Button></>}>
          <Input label="Title" defaultValue="Science fair" />
        </Dialog>
      </Card>
    </Stack>
  )
}
