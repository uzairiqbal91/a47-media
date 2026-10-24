import { cn } from '@/lib/utils'

/**
 * ENG-1332 — one Brand Setup tile, in the overview cards' style (white card, serif title, one rust
 * action on the right), so the editing screens read like the overview clients already see.
 */
export function BrandTile({
  title,
  note,
  action,
  className,
  children,
  testId,
  icon,
}: {
  title: string
  /** ENG-1544 — a 40 px ink square with a glyph before the title: the Styles columns use it. */
  icon?: React.ReactNode
  /** One short line under the title: where this came from, or what reads it. */
  note?: React.ReactNode
  /** One control on the right of the title row, usually a text button. */
  action?: React.ReactNode
  className?: string
  children: React.ReactNode
  testId?: string
}) {
  return (
    <section className={cn('flex min-w-0 flex-col gap-3 rounded-lg border border-border bg-card p-4 lg:p-5', className)} data-testid={testId} aria-label={title}>
      <div className="flex items-start justify-between gap-3">
        <div className={cn('min-w-0', icon ? 'flex items-center gap-3' : 'space-y-0.5')}>
          {icon && <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md bg-foreground text-background" aria-hidden="true">{icon}</span>}
          <div className="min-w-0 space-y-0.5">
            <h2 className="font-display text-lg font-semibold text-foreground">{title}</h2>
            {note && <p className={cn('font-sans text-muted-foreground', icon ? 'text-sm' : 'text-xs')}>{note}</p>}
          </div>
        </div>
        {action && <div className="shrink-0">{action}</div>}
      </div>
      {children}
    </section>
  )
}

/** The tile's action, in the overview's "Open ›" voice. */
export function TileAction({ children, ...props }: React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      type="button"
      {...props}
      className={cn('font-sans text-[13px] font-semibold text-primary hover:underline disabled:opacity-50', props.className)}
    >
      {children}
    </button>
  )
}
