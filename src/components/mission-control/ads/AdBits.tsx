import { ImageOff } from 'lucide-react'
import { adKindOf, adTypeOf } from '@/lib/ads/ad-library-score'
import { AD_TAG_HELP, AD_TYPE_LABELS } from '@/lib/ads/ad-library-view'
import { AD_VERDICT_LABELS, type AdVerdict, type ParsedAiCheck } from '@/lib/ads/ad-review-view'
import { cn } from '@/lib/utils'

/**
 * ENG-1883 — small pieces shared by the Ads list and detail pages. Server components; the media
 * URLs are signed, expiring links made on the server.
 */

const TAG_CLASS = 'inline-flex items-center rounded-sm px-2 py-0.5 text-xs font-medium'

/**
 * ENG-1892 — the row's type, plus "Not an ad" and "Famous / character" when they apply. Each tag's
 * meaning is its hover text; `AdTagKey` spells them out for touch screens.
 */
export function AdTags({ source, labels }: { source: string; labels: Record<string, unknown> | null | undefined }) {
  const type = adTypeOf(source)
  const kind = adKindOf(labels)
  return (
    <>
      {type && (
        <span className={cn(TAG_CLASS, 'border bg-card text-foreground')} title={AD_TAG_HELP[type]}>
          {AD_TYPE_LABELS[type]}
        </span>
      )}
      {kind.isAd === false && (
        <span
          className={cn(TAG_CLASS, 'bg-muted text-muted-foreground')}
          title={kind.reason ? `${AD_TAG_HELP.not_ad} ${kind.reason}` : AD_TAG_HELP.not_ad}
        >
          Not an ad
        </span>
      )}
      {kind.famous === true && (
        <span
          className={cn(TAG_CLASS, 'border border-dashed border-foreground/40 text-foreground')}
          title={kind.famousNames.length ? `${AD_TAG_HELP.famous} ${kind.famousNames.join(', ')}.` : AD_TAG_HELP.famous}
        >
          Famous / character
        </span>
      )}
    </>
  )
}

/** ENG-2480 — the row's TikTok sound gained fast in the last weekly check. */
export function TrendingSoundTag() {
  return (
    <span className={cn(TAG_CLASS, 'bg-primary/10 text-primary')} title={AD_TAG_HELP.trending_sound}>
      Trending sound
    </span>
  )
}

const KEY: Array<[string, string]> = [
  [AD_TYPE_LABELS.paid_ad, AD_TAG_HELP.paid_ad],
  [AD_TYPE_LABELS.brand_post, AD_TAG_HELP.brand_post],
  [AD_TYPE_LABELS.trend_post, AD_TAG_HELP.trend_post],
  ['Not an ad', AD_TAG_HELP.not_ad],
  ['Famous / character', AD_TAG_HELP.famous],
  ['Trending sound', AD_TAG_HELP.trending_sound],
]

/** A small key that explains every tag in plain words. */
export function AdTagKey() {
  return (
    <details className="text-sm">
      <summary className="cursor-pointer text-muted-foreground hover:text-foreground min-h-11 sm:min-h-0 inline-flex items-center">
        What the tags mean
      </summary>
      <dl className="mt-2 grid gap-x-4 gap-y-1 sm:grid-cols-[auto_1fr]">
        {KEY.map(([term, help]) => (
          <div key={term} className="contents">
            <dt className="font-medium text-foreground">{term}</dt>
            <dd className="text-muted-foreground mb-1 sm:mb-0">{help}</dd>
          </div>
        ))}
      </dl>
    </details>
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

/** ENG-1891: green for pass and keep. The brand colour is red in the A47 theme, so it would read as a failure. */
const PASS_CLASS = 'bg-success/10 text-success'
const FAIL_CLASS = 'bg-destructive/10 text-destructive'

const VERDICT_CLASS: Record<AdVerdict, string> = {
  keep: PASS_CLASS,
  fix: 'bg-warning/15 text-foreground',
  drop: FAIL_CLASS,
}

/** ENG-1891 — Andre's keep / fix / drop, or "Not reviewed" when there is none yet. */
export function VerdictBadge({ verdict }: { verdict: AdVerdict | null }) {
  if (!verdict) {
    return <span className={cn(TAG_CLASS, 'border text-muted-foreground')}>Not reviewed</span>
  }
  return <span className={cn(TAG_CLASS, VERDICT_CLASS[verdict])}>{AD_VERDICT_LABELS[verdict]}</span>
}

/** ENG-1891 — the ENG-1832 AI check: pass or fail with how many of the six passed. */
export function AiCheckBadge({ check }: { check: ParsedAiCheck | null }) {
  if (!check) return <span className={cn(TAG_CLASS, 'border text-muted-foreground')}>Not checked</span>
  return (
    <span className={cn(TAG_CLASS, check.overall === 'pass' ? PASS_CLASS : FAIL_CLASS)}>
      AI check {check.overall === 'pass' ? 'pass' : 'fail'} · {check.passed}/{check.checks.length}
      {check.mode === 'reel' ? ' · Reel' : ''}
      {check.warned ? ` · ${check.warned} ${check.warned === 1 ? 'warning' : 'warnings'}` : ''}
    </span>
  )
}

/** ENG-1891 — one AI check's result. */
export function PassFailBadge({ pass, className }: { pass: boolean; className?: string }) {
  return (
    <span className={cn(TAG_CLASS, pass ? PASS_CLASS : FAIL_CLASS, className)}>{pass ? 'Pass' : 'Fail'}</span>
  )
}
