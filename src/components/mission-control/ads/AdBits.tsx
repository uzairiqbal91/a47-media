import { ImageOff } from 'lucide-react'
import type { CheckResult } from '@/lib/ads/ad-library-score'
import { cn } from '@/lib/utils'

/**
 * ENG-1883 — small pieces shared by the Ads list and detail pages. Server components; the media
 * URLs are signed, expiring links made on the server.
 */

export const COPYABLE_TEXT: Record<CheckResult, string> = {
  pass: 'Can make',
  check: 'Check by hand',
  fail: "Can't make",
}

const COPYABLE_CLASS: Record<CheckResult, string> = {
  pass: 'bg-primary/10 text-primary',
  check: 'bg-warning/15 text-foreground',
  fail: 'bg-destructive/10 text-destructive',
}

export function CopyableBadge({ result, className }: { result: CheckResult; className?: string }) {
  return (
    <span className={cn('inline-flex items-center rounded-sm px-2 py-0.5 text-xs font-medium', COPYABLE_CLASS[result], className)}>
      {COPYABLE_TEXT[result]}
    </span>
  )
}

export function ScoreBadge({ score }: { score: number | null }) {
  return (
    <span
      className="inline-flex min-w-11 items-center justify-center rounded-sm border px-2 py-0.5 text-sm font-semibold tabular-nums"
      aria-label={score == null ? 'No score' : `Worth-copying score ${score}`}
    >
      {score ?? '–'}
    </span>
  )
}

/** A still for the list: the first image, or the video's first frame (metadata only). */
export function AdThumb({ url, mediaType, label }: { url: string | null; mediaType: string | null; label: string }) {
  if (!url) {
    return (
      <div className="grid size-full place-items-center bg-muted text-muted-foreground" aria-label={`${label}: no file`}>
        <ImageOff className="size-5" aria-hidden="true" />
      </div>
    )
  }
  if (mediaType === 'VIDEO' && !/\.(jpe?g|png|webp)$/i.test(new URL(url).pathname)) {
    return (
      <video
        src={`${url}#t=0.5`}
        preload="metadata"
        muted
        playsInline
        aria-label={label}
        className="size-full object-cover"
      />
    )
  }
  // Signed links to a private bucket: next/image would cache them past their expiry.
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={url} alt={label} loading="lazy" className="size-full object-cover" />
}

export function fmtCount(n: number | null): string {
  if (n == null) return '–'
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`
  if (n >= 1_000) return `${(n / 1_000).toFixed(n >= 10_000 ? 0 : 1)}k`
  return String(n)
}

export function fmtRate(r: number | null): string {
  return r == null ? '–' : `${(r * 100).toFixed(1)}%`
}
