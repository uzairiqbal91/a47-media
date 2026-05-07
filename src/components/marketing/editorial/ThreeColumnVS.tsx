import { cn } from '@/lib/utils'

type Column = {
  label: string
  title: string
  body: string
}

type Props = {
  columns: ReadonlyArray<Column>
  className?: string
}

// §6.5 Three-column "vs." block.
export function ThreeColumnVS({ columns, className }: Props) {
  return (
    <div className={cn('grid grid-cols-1 md:grid-cols-3', className)}>
      {columns.map((col, i) => (
        <div
          key={col.label}
          className={cn(
            'flex flex-col gap-4 py-8 md:px-8 md:py-0',
            i > 0 && 'border-t border-editorial-rule md:border-l md:border-t-0',
          )}
        >
          <p className="font-editorial-sans text-xs font-semibold uppercase tracking-[0.18em] text-editorial-rust">
            {col.label}
          </p>
          <h3 className="font-editorial-serif text-2xl leading-tight text-editorial-ink">
            {col.title}
          </h3>
          <p className="font-editorial-sans text-base leading-relaxed text-editorial-ink/85">
            {col.body}
          </p>
        </div>
      ))}
    </div>
  )
}
