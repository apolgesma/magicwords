import { useLayoutEffect, useRef, useState, type ReactElement, type ReactNode } from 'react'

/** A floating box near a point, kept inside the window. */
export function Floating({
  x,
  y,
  className,
  children
}: {
  x: number
  y: number
  className?: string
  children: ReactNode
}): ReactElement {
  const ref = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState({ left: x, top: y })
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const r = el.getBoundingClientRect()
    setPos({
      left: Math.max(8, Math.min(x, window.innerWidth - r.width - 8)),
      top: Math.max(8, Math.min(y, window.innerHeight - r.height - 8))
    })
  }, [x, y, children])
  return (
    <div ref={ref} className={`floating ${className ?? ''}`} style={pos}>
      {children}
    </div>
  )
}

export interface SpellMenuState {
  x: number
  y: number
  word: string
  from: number
  to: number
  suggestions: string[]
}

export function SpellMenu({
  menu,
  onPick,
  onAdd,
  onClose
}: {
  menu: SpellMenuState
  onPick(s: string): void
  onAdd(): void
  onClose(): void
}): ReactElement {
  return (
    <>
      <div
        className="click-away"
        onMouseDown={onClose}
        onContextMenu={(e) => (e.preventDefault(), onClose())}
      />
      <Floating x={menu.x} y={menu.y} className="menu">
        {menu.suggestions.length === 0 && <div className="menu-item muted">No suggestions</div>}
        {menu.suggestions.map((s) => (
          <button key={s} className="menu-item" onClick={() => onPick(s)}>
            {s}
          </button>
        ))}
        <hr />
        <button className="menu-item" onClick={onAdd}>
          Add “{menu.word}” to dictionary
        </button>
      </Floating>
    </>
  )
}
