'use client'

import { useState } from 'react'
import { ChevronRight } from 'lucide-react'
import { cn } from '@/lib/utils'
import { ExceptionRow } from '@/components/mission-control/ExceptionQueue'
import type { NeedsYouModel } from '@/lib/mission-control/launchpad'

/**
 * Everything waiting on a human, one row per CLIENT rather than one row per item.
 *
 * The page this replaces rendered 224 individual rows here, above the client list, and it was the
 * reason nobody used the page: an account manager who came to open a client scrolled past every
 * stuck piece in the business to reach them. Grouping keeps the whole signal — who is stuck, and how
 * badly — in one line per client, and the items are still one tap away.
 *
 * Test clients sort last rather than being hidden. A failed run on a sandbox is still a person's
 * problem; it is just nobody's emergency.
 */
export function NeedsYouFold({ needsYou }: { needsYou: NeedsYouModel }) {
  const [expanded, setExpanded] = useState<string | null>(null)

  if (needsYou.groups.length === 0) {
    return (
      <p className="px-5 pb-4 text-sm text-muted-foreground">
        {needsYou.partial
          ? 'Some counts could not be loaded, and nothing that did load is waiting on a human.'
          : 'No approvals pending, no content waiting on review, no failed runs. Every client is moving on its own.'}
      </p>
    )
  }

  return (
    <div className="pb-2">
      {needsYou.partial && (
        <p className="px-5 pb-2 text-xs text-muted-foreground">
          Some counts could not be loaded — this list may be incomplete.
        </p>
      )}
      {needsYou.total > needsYou.shown && (
        <p className="px-5 pb-2 text-xs text-muted-foreground tabular-nums">
          {/* Never report the loaded length as the total — that reads as "you are done". */}
          showing the {needsYou.shown} oldest of {needsYou.total}
        </p>
      )}

      <ul className="border-t border-border">
        {needsYou.groups.map((group) => {
          const open = expanded === group.workspaceId
          return (
            <li key={group.workspaceId} className="border-b border-border last:border-b-0">
              <button
                type="button"
                onClick={() => setExpanded(open ? null : group.workspaceId)}
                aria-expanded={open}
                className="flex w-full items-center gap-3 px-5 py-3 text-left transition-colors hover:bg-muted/40"
              >
                <ChevronRight
                  className={cn(
                    'h-4 w-4 shrink-0 text-muted-foreground transition-transform',
                    open && 'rotate-90',
                  )}
                  aria-hidden="true"
                />
                <span className="min-w-0 flex-1">
                  <span className="flex items-baseline gap-2">
                    <span className="truncate text-sm font-medium text-foreground">
                      {group.workspaceName}
                    </span>
                    {group.isTest && (
                      <span className="shrink-0 text-[11px] uppercase tracking-wide text-muted-foreground">
                        test
                      </span>
                    )}
                  </span>
                  <span className="mt-0.5 block truncate text-xs text-muted-foreground">
                    {group.breakdown.map((b) => b.label).join(' · ')}
                  </span>
                </span>
                <span className="shrink-0 text-sm tabular-nums text-muted-foreground">
                  {group.count}
                </span>
              </button>

              {open && (
                <ul className="border-t border-border bg-muted/20">
                  {group.items.map((item) => (
                    <ExceptionRow key={item.id} exception={item} showClientName={false} />
                  ))}
                </ul>
              )}
            </li>
          )
        })}
      </ul>
    </div>
  )
}
