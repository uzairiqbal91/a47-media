'use client'

import { useEffect, useState } from 'react'
import { formatDistanceToNowStrict } from 'date-fns'
import { Download, Loader2 } from 'lucide-react'
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from '@/components/ui/accordion'
import { GuideRenderer } from '@/components/handbook/GuideRenderer'

/**
 * Read-only version history for a (workspace, lens_type) pair.
 *
 * Renders versions newest-first as an `<Accordion type="multiple">`. Each
 * entry shows `Version N · creator · relative-time` in its trigger, and on
 * expand reveals the markdown body via `GuideRenderer` plus a Download
 * button that opens the print stylesheet route in a new tab.
 *
 * Per origin R25, version history is read-only — there is no revert action
 * here. The Download button targets
 * `/dashboard/clients/[workspaceId]/{type}-lens/print` which U12 will
 * implement; until then the link 404s, which is acceptable.
 *
 * ─── DRIFT NOTE (M2 pragmatic decision) ───────────────────────────────
 * Step 5 (editorial guideline) renders an *inline* sibling component
 * `EditorialGuidelineHistoryList` inside `EditorialGuidelineStep.tsx`
 * with a similar shape but different concerns:
 *   - Lens versions carry `is_definitive`; guideline versions carry
 *     `is_approved` and support rollback.
 *   - Lens versions expose a Download → print route; guideline versions
 *     render a raw `<pre>` of `rendered_markdown` (only generated on
 *     approval) and do not have a print route in v1.
 *   - This list re-fetches via `/api/clients/[wid]/lens-versions`;
 *     the guideline list reuses the in-memory rows the parent already
 *     loaded (no extra round-trip).
 *
 * The drift is intentional. Do NOT add a rollback prop here speculatively
 * — when a third consumer emerges, extract a shared
 * `VersionHistoryAccordion` primitive (see review M2). Until then keep
 * the two flavors independent.
 */

export interface LensVersionHistoryListProps {
  workspaceId: string
  lensType: 'sample' | 'qa' | 'master'
}

interface VersionEntry {
  id: string
  version_number: number
  created_at: string
  created_by_name: string | null
  json_payload: Record<string, unknown>
  is_current: boolean
  is_definitive: boolean
}

const PAYLOAD_KEY_BY_TYPE: Record<
  LensVersionHistoryListProps['lensType'],
  string
> = {
  sample: 'sample_lens_md',
  qa: 'qa_lens_md',
  master: 'master_lens_md',
}

const LENS_TYPE_LABEL: Record<LensVersionHistoryListProps['lensType'], string> = {
  sample: 'Sample Lens',
  qa: 'Q&A Lens',
  master: 'Master Lens',
}

export function LensVersionHistoryList({
  workspaceId,
  lensType,
}: LensVersionHistoryListProps) {
  const [versions, setVersions] = useState<VersionEntry[]>([])
  const [isLoading, setIsLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false

    async function load() {
      setIsLoading(true)
      setError(null)
      try {
        const res = await fetch(
          `/api/clients/${workspaceId}/lens-versions?type=${lensType}`
        )
        if (!res.ok) {
          const body = await res.json().catch(() => ({}))
          throw new Error(body?.error ?? `Request failed (${res.status})`)
        }
        const body = (await res.json()) as { versions: VersionEntry[] }
        if (!cancelled) {
          setVersions(body.versions)
        }
      } catch (err) {
        if (!cancelled) {
          setError((err as Error).message)
        }
      } finally {
        if (!cancelled) {
          setIsLoading(false)
        }
      }
    }

    load()
    return () => {
      cancelled = true
    }
  }, [workspaceId, lensType])

  if (isLoading) {
    return (
      <div className="mt-6 border-t border-border pt-4">
        <h4 className="text-sm font-display font-semibold text-foreground mb-3">
          Version history
        </h4>
        <p className="text-xs text-muted-foreground font-sans flex items-center gap-2">
          <Loader2 className="w-3 h-3 animate-spin" />
          Loading versions…
        </p>
      </div>
    )
  }

  if (error) {
    return (
      <div className="mt-6 border-t border-border pt-4">
        <h4 className="text-sm font-display font-semibold text-foreground mb-3">
          Version history
        </h4>
        <p className="text-xs text-destructive font-sans">
          Could not load version history: {error}
        </p>
      </div>
    )
  }

  if (versions.length === 0) {
    return (
      <div className="mt-6 border-t border-border pt-4">
        <h4 className="text-sm font-display font-semibold text-foreground mb-3">
          Version history
        </h4>
        <p className="text-xs text-muted-foreground font-sans italic">
          No versions yet — generate the {LENS_TYPE_LABEL[lensType]} above to
          create v1.
        </p>
      </div>
    )
  }

  return (
    <div className="mt-6 border-t border-border pt-4">
      <h4 className="text-sm font-display font-semibold text-foreground mb-3">
        Version history
        <span className="ml-2 text-xs text-muted-foreground font-sans font-normal">
          ({versions.length})
        </span>
      </h4>
      <Accordion type="multiple" className="border rounded-lg bg-card">
        {versions.map(v => {
          const md =
            (v.json_payload[PAYLOAD_KEY_BY_TYPE[lensType]] as
              | string
              | undefined) ?? ''
          return (
            <AccordionItem
              key={v.id}
              value={v.id}
              className="border-b last:border-b-0"
            >
              <div className="flex items-center gap-2 px-4">
                <AccordionTrigger className="flex-1">
                  <div className="flex items-center gap-2 text-sm">
                    <span className="font-semibold text-foreground">
                      Version {v.version_number}
                    </span>
                    {v.is_current && (
                      <span className="text-[10px] uppercase tracking-wide bg-emerald-500/10 text-emerald-700 px-1.5 py-0.5 rounded">
                        Current
                      </span>
                    )}
                    {v.is_definitive && (
                      <span className="text-[10px] uppercase tracking-wide bg-primary/10 text-primary px-1.5 py-0.5 rounded">
                        Definitive
                      </span>
                    )}
                    <span className="text-muted-foreground font-sans font-normal">
                      · {v.created_by_name ?? 'Unknown'} ·{' '}
                      {formatDistanceToNowStrict(new Date(v.created_at), {
                        addSuffix: true,
                      })}
                    </span>
                  </div>
                </AccordionTrigger>
                <a
                  href={`/dashboard/clients/${workspaceId}/${lensType}-lens/print?version=${v.version_number}&print=1`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-xs text-primary hover:underline inline-flex items-center gap-1 font-sans shrink-0"
                  onClick={e => e.stopPropagation()}
                >
                  <Download className="w-3 h-3" />
                  Download
                </a>
              </div>
              <AccordionContent className="px-4">
                {md ? (
                  <GuideRenderer markdown={md} />
                ) : (
                  <p className="text-xs italic text-muted-foreground font-sans">
                    No markdown payload on this version.
                  </p>
                )}
              </AccordionContent>
            </AccordionItem>
          )
        })}
      </Accordion>
    </div>
  )
}
