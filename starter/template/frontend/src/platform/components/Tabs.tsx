import { useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'

export type Tab = { id: string; label: ReactNode; content: ReactNode }

/**
 * Tabs: several panels in the same place, one shown at a time. Arrow keys move between tabs (the accessible tab pattern).
 *
 *   <Tabs tabs={[{ id: 'week', label: 'This week', content: <Week /> }, { id: 'all', label: 'All', content: <All /> }]} />
 */
export function Tabs({ tabs, initial, onChange, label = 'Sections' }: { tabs: Tab[]; initial?: string; onChange?: (id: string) => void; label?: string }) {
  const [active, setActive] = useState(initial ?? tabs[0]?.id)
  const base = useId()
  const refs = useRef<(HTMLButtonElement | null)[]>([])
  const choose = (id: string) => {
    setActive(id)
    onChange?.(id)
  }
  function onKey(event: KeyboardEvent, index: number) {
    const last = tabs.length - 1
    const next = event.key === 'ArrowRight' ? (index === last ? 0 : index + 1) : event.key === 'ArrowLeft' ? (index === 0 ? last : index - 1) : event.key === 'Home' ? 0 : event.key === 'End' ? last : -1
    if (next < 0) return
    event.preventDefault()
    choose(tabs[next].id)
    refs.current[next]?.focus()
  }
  return (
    <div className="ui-tabs">
      <div role="tablist" aria-label={label} className="ui-tablist">
        {tabs.map((tab, i) => (
          <button
            key={tab.id}
            ref={(el) => {
              refs.current[i] = el
            }}
            type="button"
            role="tab"
            id={`${base}-tab-${tab.id}`}
            aria-selected={tab.id === active}
            aria-controls={`${base}-panel-${tab.id}`}
            tabIndex={tab.id === active ? 0 : -1}
            className="ui-tab"
            onClick={() => choose(tab.id)}
            onKeyDown={(e) => onKey(e, i)}
          >
            {tab.label}
          </button>
        ))}
      </div>
      {tabs.map((tab) => (
        <div key={tab.id} role="tabpanel" id={`${base}-panel-${tab.id}`} aria-labelledby={`${base}-tab-${tab.id}`} hidden={tab.id !== active} className="ui-tabpanel" tabIndex={0}>
          {tab.id === active && tab.content}
        </div>
      ))}
    </div>
  )
}
