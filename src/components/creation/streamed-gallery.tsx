'use client'

import { Suspense, use, useLayoutEffect, useRef, type ReactNode } from 'react'
import { Skeleton } from '@/components/ui/skeleton'

export function GallerySkeleton({ label = 'Loading gallery' }: { label?: string }) {
  return (
    <div role="status" aria-live="polite" aria-label={label} className="flex flex-col gap-3">
      <Skeleton className="h-24 w-full" />
      <Skeleton className="h-24 w-full" />
      <Skeleton className="h-16 w-2/3" />
    </div>
  )
}

/** Keep rows the operator already added, then append the loaded history. */
export function mergeGalleryRows<T extends { id: string }>(current: readonly T[], incoming: readonly T[]): T[] {
  if (current.length === 0) return [...incoming]
  const seen = new Set(current.map((item) => item.id))
  return [...current, ...incoming.filter((item) => !seen.has(item.id))]
}

export function StreamedGallery<T>({
  promise,
  fallback,
  onReady,
  children,
}: {
  promise: Promise<T>
  fallback?: ReactNode
  onReady?: (value: T) => void
  children: ReactNode | ((value: T) => ReactNode)
}) {
  return (
    <Suspense fallback={fallback ?? <GallerySkeleton />}>
      <StreamedGalleryBody promise={promise} onReady={onReady}>
        {children}
      </StreamedGalleryBody>
    </Suspense>
  )
}

function StreamedGalleryBody<T>({
  promise,
  onReady,
  children,
}: {
  promise: Promise<T>
  onReady?: (value: T) => void
  children: ReactNode | ((value: T) => ReactNode)
}) {
  const value = use(promise)
  const delivered = useRef(false)
  useLayoutEffect(() => {
    if (!onReady || delivered.current) return
    delivered.current = true
    onReady(value)
  }, [onReady, value])
  return <>{typeof children === 'function' ? children(value) : children}</>
}
