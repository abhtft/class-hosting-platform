import type { CSSProperties, ElementType, ReactNode } from 'react'

type Space = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8
const gap = (n: Space) => (n === 0 ? '0' : `var(--ui-space-${n})`)

/**
 * A box with a border for one thing: a note, a product, a result.
 *
 *   <Card title="Today's plan" actions={<Button>Edit</Button>}>...</Card>
 */
export function Card({ title, actions, children, as: Tag = 'section', className = '' }: { title?: ReactNode; actions?: ReactNode; children?: ReactNode; as?: ElementType; className?: string }) {
  return (
    <Tag className={`ui-card ${className}`.trim()}>
      {(title || actions) && (
        <div className="ui-card-head">
          {title && <h2 className="ui-card-title">{title}</h2>}
          {actions && <div className="ui-row">{actions}</div>}
        </div>
      )}
      {children}
    </Tag>
  )
}

/** Children one under the other, with an even gap.  <Stack gap={4}>...</Stack> */
export function Stack({ gap: g = 3, children, style }: { gap?: Space; children: ReactNode; style?: CSSProperties }) {
  return <div className="ui-stack" style={{ gap: gap(g), ...style }}>{children}</div>
}

/** Children side by side; they wrap onto the next line on a narrow screen.  <Row gap={2} justify="between">...</Row> */
export function Row({ gap: g = 2, justify = 'start', align = 'center', children, style }: { gap?: Space; justify?: 'start' | 'center' | 'end' | 'between'; align?: 'start' | 'center' | 'end' | 'stretch'; children: ReactNode; style?: CSSProperties }) {
  const j = justify === 'between' ? 'space-between' : justify === 'start' ? 'flex-start' : justify === 'end' ? 'flex-end' : 'center'
  return <div className="ui-row" style={{ gap: gap(g), justifyContent: j, alignItems: align === 'start' ? 'flex-start' : align === 'end' ? 'flex-end' : align, ...style }}>{children}</div>
}

/**
 * A grid of cards that fits the screen: as many columns of at least `min` pixels as there is room for (one on a phone).
 *
 *   <Grid min={220}>{items.map((item) => <Card key={item.id} title={item.name} />)}</Grid>
 */
export function Grid({ min = 240, gap: g = 4, children }: { min?: number; gap?: Space; children: ReactNode }) {
  return <div className="ui-grid" style={{ gap: gap(g), gridTemplateColumns: `repeat(auto-fill, minmax(min(${min}px, 100%), 1fr))` }}>{children}</div>
}
