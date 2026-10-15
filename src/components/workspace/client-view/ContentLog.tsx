import Link from 'next/link'

import type { ContentLogEntry } from '@/lib/content/content-log'
import { formatSlot } from './post-slot'

function who(entry: ContentLogEntry): string {
  if (entry.createdByKind === 'staff' && entry.createdBy !== 'Staff') return `${entry.createdBy} (staff)`
  return entry.createdBy
}

function when(iso: string | null): string {
  return formatSlot(iso) || 'Date unknown'
}

function VersionList({ entries, links }: { entries: ContentLogEntry[]; links?: Record<number, string> }) {
  if (entries.length === 0) {
    return <p className="text-muted-foreground">No versions yet.</p>
  }
  const oldestFirst = [...entries].sort((a, b) => a.version - b.version)
  return (
    <ol aria-label="Content log" className="space-y-3">
      {oldestFirst.map((entry) => (
        <li key={entry.version}>
          <p className="font-medium text-foreground">
            v{entry.version}
            <span className="font-normal text-muted-foreground"> · {when(entry.generatedAt)} · {who(entry)}</span>
          </p>
          {links?.[entry.version] ? (
            <p className="mt-1">
              <Link
                href={links[entry.version]}
                className="font-medium text-primary underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                Open this version
              </Link>
            </p>
          ) : null}
          {entry.previousVersion ? <p className="mt-1 text-foreground">Previous: v{entry.previousVersion}</p> : null}
          {entry.nextVersion ? <p className="mt-1 text-foreground">Next: v{entry.nextVersion}</p> : null}
          {entry.rejection ? (
            <div className="mt-1 text-foreground">
              <p>Changes requested{entry.rejection.issue ? `: ${entry.rejection.issue}` : ''}</p>
              {entry.rejection.feedback ? <p>Feedback: {entry.rejection.feedback}</p> : null}
            </div>
          ) : null}
          {entry.changed ? <p className="mt-1 text-foreground">What changed: {entry.changed}</p> : null}
        </li>
      ))}
    </ol>
  )
}

/**
 * The piece's version log. `embedded` sits in the client details list, after Where and before When.
 * The staff piece screen uses the same list with its own heading.
 */
export function ContentLog({
  entries,
  embedded = false,
  links,
}: {
  entries: ContentLogEntry[]
  embedded?: boolean
  /** Page for each version's pictures, keyed by version number. */
  links?: Record<number, string>
}) {
  const label = (
    <>
      Versions <span className="font-normal">· oldest first</span>
    </>
  )
  if (embedded) {
    return (
      <>
        <dt className="mt-3.5 text-[13px] text-muted-foreground">{label}</dt>
        <dd className="mt-0.5 text-[0.9375rem]">
          <VersionList entries={entries} links={links} />
        </dd>
      </>
    )
  }
  return (
    <section className="rounded-card border border-border bg-card p-5 text-[0.9375rem]">
      <h2 className="text-[13px] font-normal text-muted-foreground">{label}</h2>
      <div className="mt-1">
        <VersionList entries={entries} links={links} />
      </div>
    </section>
  )
}
