import { hostnameOf } from '@/lib/content/sources'
import { cn } from '@/lib/utils'

/**
 * ENG-554 (ENG-553 U1) — where a story came from, on every list that shows a story.
 *
 * ─── Why this is one component and not four copies ───
 *
 * The chips shipped inside `TodayPickCard` and were rendered for picks only. Backups, passed-over
 * and parked stories all carry the same `sources` — `morning-validate.ts` calls
 * `sourcesForCandidate` for every item kind — so the data was there the whole time and three of the
 * four lists simply never read it.
 *
 * Four copies of a renderer is how the swap sheet ends up showing a bare URL a year after the pick
 * card stopped. One component, so a change to how a source looks cannot land on picks and miss the
 * list a client actually chooses from.
 *
 * ─── The host check is `hostnameOf`, not a local try/catch ───
 *
 * This file's first version carried its own, whose `catch` returned the RAW URL. A schemeless
 * `example.com/story` — which nothing on the write path validates — then rendered as its own label
 * (the opposite of "publisher names, never bare URLs") with an `href` the browser resolved against
 * the app, so the chip opened an in-app 404 in a new tab.
 *
 * `src/lib/content/sources.ts` already owned the correct version: `hostnameOf` returns `''` for
 * anything that is not valid http(s). Reusing it makes a bad URL fail the `Boolean` filter below
 * instead of rendering, which is the behaviour this file's own docblock always claimed.
 *
 * ─── Publisher names, never bare URLs and never counts ───
 *
 * `sources` is what the client is being asked to trust. "Khaleej Times" is a thing they have an
 * opinion about in a way "3 sources" is not — and a count cannot be clicked, which is the request.
 *
 * ─── A malformed entry is skipped, not rendered empty ───
 *
 * `sources` is jsonb and arrives as `unknown`. A row a client cannot click is worse than one that is
 * absent, because it looks like something already checked. `execution-directive.ts` reads this same
 * column and rejects `!url.trim()`, so a chip rendered from whitespace would also be a chip claiming
 * a source the dispatcher would refuse the piece for lacking.
 */

interface PlanSourceView {
  title?: string
  url: string
  publisher?: string
  /** `hostnameOf(url)`, computed once — non-empty by construction, since an empty one is dropped. */
  host: string
}

export function readSources(raw: unknown): PlanSourceView[] {
  if (!Array.isArray(raw)) return []

  const seen = new Set<string>()
  const out: PlanSourceView[] = []

  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue
    const record = entry as Record<string, unknown>

    const url = typeof record.url === 'string' ? record.url.trim() : ''
    // One check does the work of three: empty, whitespace-only, schemeless and `javascript:` all
    // yield an empty host and are dropped rather than rendered as a dead chip.
    const host = url ? hostnameOf(url) : ''
    if (!host) continue

    // Deduped by URL, as `normalizeSources` does for the other reader of this shape. Inert while
    // `sourcesForCandidate` returns one entry per item; not inert the day it returns two.
    if (seen.has(url)) continue
    seen.add(url)

    const title = typeof record.title === 'string' ? record.title.trim() : ''
    const publisher = typeof record.publisher === 'string' ? record.publisher.trim() : ''

    out.push({
      url,
      host,
      ...(title ? { title } : {}),
      ...(publisher ? { publisher } : {}),
    })
  }

  return out
}

export interface TodaySourcesProps {
  /** The item's raw `sources` jsonb. */
  sources: unknown
  /**
   * The word before the chips. REQUIRED, deliberately.
   *
   * It had a default of "Sources", and the card's backup list took it while the swap sheet passed
   * "Read it" — so one story was described two ways on two surfaces. The choice is editorial: a
   * story we ARE making has sources; one we are not is an invitation to disagree. A default makes
   * that decision by omission, and the wrong way round for three of the four current lists.
   *
   * `SOURCE_LABELS` in `today-copy.ts` holds both words.
   */
  label: string
  /** Merged onto the base layout, never replacing it. */
  className?: string
  /**
   * ENG-1486 (layout A) — also print the link's address (`vatupdate.com/2026/09/27/…`). Used where a
   * story is chosen INSTEAD of another (the desk's inline swap), so the client can see where it comes
   * from before pressing anything: Amna's "the source link doesn't change after a swap" (20 Oct).
   */
  showAddress?: boolean
}

/** `host/path`, without the scheme or `www.`, for reading rather than for clicking. */
function readableAddress(url: string, host: string): string {
  try {
    const { pathname } = new URL(url)
    return `${host.replace(/^www\./, '')}${pathname === '/' ? '' : pathname}`
  } catch {
    return host
  }
}

export function TodaySources({ sources, label, className, showAddress = false }: TodaySourcesProps) {
  const parsed = readSources(sources)
  if (parsed.length === 0) return null

  return (
    // `cn`, not `className ?? base`. Replacing the base meant the swap sheet had to retype five
    // layout classes to change two, which is the copy this component exists to remove.
    <p
      className={cn(
        'mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11.5px] text-muted-foreground',
        className,
      )}
    >
      <span className="uppercase tracking-wide text-muted-foreground/70">{label}</span>
      {parsed.map((source) => (
        <a
          key={source.url}
          href={source.url}
          target="_blank"
          rel="noopener noreferrer"
          title={source.title || source.url}
          className={cn('underline underline-offset-2 hover:text-foreground', showAddress && 'max-w-full truncate')}
        >
          {source.publisher || source.host}
          {showAddress && ` · ${readableAddress(source.url, source.host)} ↗`}
        </a>
      ))}
    </p>
  )
}
