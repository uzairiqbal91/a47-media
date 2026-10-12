'use client'

import { Children, isValidElement, useEffect, useRef, useState, type ReactNode } from 'react'
import { cn } from '@/lib/utils'

export function masonryPositions(ratios: readonly number[], width: number, columns: number, gap: number) {
  const cardWidth = Math.max(0, (width - gap * (columns - 1)) / columns)
  const heights = Array<number>(columns).fill(0)
  const positions = ratios.map(ratio => {
    const column = heights.indexOf(Math.min(...heights))
    const height = cardWidth / (Number.isFinite(ratio) && ratio > 0 ? ratio : 1)
    const position = { left: column * (cardWidth + gap), top: heights[column], width: cardWidth, height }
    heights[column] += height + gap
    return position
  })
  return { positions, height: Math.max(0, ...heights) - (ratios.length ? gap : 0) }
}

export function TemplateMasonry({ children, ratios, label, className }: {
  children: ReactNode; ratios: readonly number[]; label?: string; className?: string
}) {
  const ref = useRef<HTMLUListElement>(null)
  const [size, setSize] = useState({ width: 0, phone: false })
  useEffect(() => {
    const element = ref.current
    if (!element) return
    const measure = () => setSize(previous => {
      const next = { width: element.clientWidth, phone: window.innerWidth < 700 }
      return previous.width === next.width && previous.phone === next.phone ? previous : next
    })
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element); window.addEventListener('resize', measure)
    return () => { observer.disconnect(); window.removeEventListener('resize', measure) }
  }, [])
  const items = Children.toArray(children)
  const columns = size.phone ? 2 : Math.max(1, Math.min(4, Math.floor((size.width + 12) / 252)))
  const { positions, height } = masonryPositions(items.map((_, index) => ratios[index] ?? 1), size.width, columns, size.phone ? 10 : 12)
  return <ul ref={ref} role="list" aria-label={label} className={cn(size.width ? 'relative w-full' : 'grid grid-cols-2 gap-3 lg:grid-cols-3', className)} style={size.width ? { height } : undefined}>
    {items.map((child, index) => <li key={isValidElement(child) && child.key != null ? child.key : index}
      className="min-w-0 [&>*]:h-full" style={size.width ? { position: 'absolute', ...positions[index] } : undefined}>{child}</li>)}
  </ul>
}
