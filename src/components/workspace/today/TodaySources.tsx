/**
 * ENG-554 (ENG-553 U1) — where a story came from, on every list that shows a story.
 *
 * ─── Why this is one component and not four copies ───
 *
 * The chips shipped inside `TodayPickCard` and were rendered for picks only. Backups, passed-over
 * and parked stories all carry the same `sources` — `morning-validate.ts` calls
 * `sourcesForCandidate` for every item kind — so the data was there the whole time and three of the
 * four lists simply never read it. Andre asked for the swap and passed-over links after two days of
 * live cards.
 *
 * Four copies of a renderer is how the swap sheet ends up showing a bare URL a year after the pick
 * card stopped. One component, so a change to how a source looks cannot land on picks and miss the
 * list a client actually chooses from.
 *
 * ─── Publisher names, never bare URLs and never counts ───
 *
 * `sources` is what the client is being asked to trust. "Khaleej Times" is a thing they have an
 * opinion about in a way "3 sources" is not — and a count cannot be clicked, which is the whole
 * request.
 *
 * ─── A malformed entry is skipped, not rendered empty ───
 *
 * `sources` is jsonb and arrives as `unknown`. A row a client cannot click is worse than one that is
 * absent, because it looks like something already checked.
 */

interface PlanSourceView {
  title?: string
  url?: string
  publisher?: string | null
}

export function readSources(raw: unknown): PlanSourceView[] {
  if (!Array.isArray(raw)) return []
  return raw
    .filter((entry): entry is Record<string, unknown> => Boolean(entry) && typeof entry === 'object')
    .map((entry) => ({
      title: typeof entry.title === 'string' ? entry.title : undefined,
      url: typeof entry.url === 'string' ? entry.url : undefined,
      publisher: typeof entry.publisher === 'string' ? entry.publisher : null,
    }))
    .filter((source) => Boolean(source.url))
}

/** The host, for a source with no publisher name recorded. Never the whole URL. */
export function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '')
  } catch {
    return url
  }
}

export interface TodaySourcesProps {
  /** The item's raw `sources` jsonb. */
  sources: unknown
  /**
   * The word before the chips.
   *
   * Picks say "Sources" — the story is going out and these are what back it. A passed-over story
   * says "Read it" instead: the client is being invited to disagree with a rejection, and calling
   * the link a source of something we are not making would be describing the wrong act.
   */
  label?: string
  className?: string
}

export function TodaySources({ sources, label = 'Sources', className }: TodaySourcesProps) {
  const parsed = readSources(sources)
  if (parsed.length === 0) return null

  return (
    <p
      className={
        className ??
        'mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11.5px] text-muted-foreground'
      }
    >
      <span className="uppercase tracking-wide text-muted-foreground/70">{label}</span>
      {parsed.map((source, index) => (
        <a
          key={`${source.url}-${index}`}
          href={source.url}
          target="_blank"
          rel="noopener noreferrer"
          title={source.title || source.url}
          className="underline underline-offset-2 hover:text-foreground"
        >
          {source.publisher || hostOf(source.url ?? '')}
        </a>
      ))}
    </p>
  )
}
