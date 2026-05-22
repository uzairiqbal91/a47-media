'use client'

import { motion } from 'motion/react'
import { cn } from '@/lib/utils'
import { useReducedMotion } from '@/hooks/useReducedMotion'

// One source detonating into many outputs (OTT: 1 episode -> 30 assets; News:
// 1 filing -> 7 formats). The first `items` tiles are labelled formats; any
// remaining tiles are blank, to convey volume without inventing labels. Tiles
// stagger in on scroll; the resting state is the full set, so it is correct
// under reduced motion / no JS.

const EASE_OUT: [number, number, number, number] = [0.2, 0, 0, 1]

export function AssetExplosion({
  sourceLabel,
  sourceSub,
  count,
  items,
  countLabel,
  columns = 6,
  className,
}: {
  sourceLabel: string
  sourceSub?: string
  count: number
  items: readonly string[]
  countLabel: string
  columns?: number
  className?: string
}) {
  const reduced = useReducedMotion()
  const tiles = Array.from({ length: count }, (_, i) => items[i] ?? null)

  return (
    <figure
      className={cn(
        'grid grid-cols-1 gap-8 lg:grid-cols-[180px_1fr] lg:items-center lg:gap-12',
        className,
      )}
      role="img"
      aria-label={`One ${sourceLabel} becomes ${count} ${countLabel}: ${items.join(', ')}, and more.`}
    >
      {/* Source */}
      <div className="flex items-center gap-4 lg:flex-col lg:items-start lg:gap-3">
        <div className="grid h-16 w-16 shrink-0 place-items-center rounded-sm border border-editorial-rust bg-editorial-bg">
          <svg viewBox="0 0 24 24" className="h-6 w-6 text-editorial-rust" fill="currentColor" aria-hidden="true">
            <path d="M8 5v14l11-7z" />
          </svg>
        </div>
        <div className="flex flex-col">
          <span className="font-editorial-serif text-xl font-medium text-editorial-ink">
            {sourceLabel}
          </span>
          {sourceSub && (
            <span className="font-editorial-sans text-sm text-editorial-muted">{sourceSub}</span>
          )}
        </div>
      </div>

      {/* Output tiles */}
      <div className="flex flex-col gap-4">
        <div
          className="grid gap-1.5"
          style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}
        >
          {tiles.map((label, i) => (
            <motion.div
              key={i}
              className={cn(
                'flex h-9 items-center justify-center rounded-sm px-1 text-center font-editorial-sans text-[10px] font-medium leading-tight sm:text-[11px]',
                label && 'border border-editorial-rule bg-editorial-bg text-editorial-ink',
              )}
              // Blank tiles use an inline rust tint so the "burst" reads regardless
              // of whether the JIT generated a new bg-editorial-rust/NN utility.
              style={label ? undefined : { backgroundColor: 'rgba(184, 69, 30, 0.28)' }}
              initial={reduced ? false : { opacity: 0, scale: 0.5 }}
              whileInView={{ opacity: 1, scale: 1 }}
              viewport={{ once: true, margin: '0px 0px -10% 0px' }}
              transition={{ duration: 0.32, ease: EASE_OUT, delay: reduced ? 0 : Math.min(i * 0.025, 0.9) }}
            >
              {label ?? ''}
            </motion.div>
          ))}
        </div>
        <p className="flex items-baseline gap-2 font-editorial-sans text-sm text-editorial-muted">
          <span className="font-editorial-serif text-3xl font-medium leading-none text-editorial-rust tabular-nums">
            {count}
          </span>
          {countLabel}
        </p>
      </div>
    </figure>
  )
}
