'use client'

import { useState } from 'react'
import Link from 'next/link'
import { MoreHorizontal, BookOpen, Pencil, Archive } from 'lucide-react'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { EditClientDialog } from '@/components/mission-control/EditClientDialog'
import { ArchiveClientDialog } from '@/components/mission-control/launchpad/ArchiveClientDialog'
import type { LaunchpadClient } from '@/lib/mission-control/launchpad'

/**
 * The per-client "…" menu — Brand Book, Edit client, Archive — shared by the tile and the fold row.
 *
 * The two SHAPES are deliberately separate components (a tile and a row look nothing alike), but the
 * menu CONTENTS have no reason to exist twice: the next action added to one would quietly not exist
 * on the other. This is the same move `ExceptionRow` made for the same reason.
 *
 * It owns the two dialogs and their open state, so a caller wires one component rather than three.
 *
 * ─── It must live above the stretched-link overlay ───
 *
 * Both callers make their whole card or row clickable with a `before:absolute before:inset-0`
 * overlay on the client name. This menu therefore sits in a `relative z-10` cluster: without it the
 * overlay swallows the tap and the menu can never open. That is why the wrapper class is fixed here
 * rather than left to each caller — `className` only adds to it.
 */
export function ClientActionsMenu({
  client,
  showBrandBook,
  className,
}: {
  client: LaunchpadClient
  /**
   * Only a LIVE client has a Brand Book to open — an onboarding one bounces off the workspace
   * layout's unlock redirect, so offering it would be a dead menu item.
   */
  showBrandBook: boolean
  /** Extra classes on the cluster — the tile uses them to stay quiet until hover on desktop. */
  className?: string
}) {
  const [editing, setEditing] = useState(false)
  const [archiving, setArchiving] = useState(false)

  return (
    <div className={cn('relative z-10 shrink-0', className)}>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            // 44px on touch (R20 / DESIGN.md §14); back to the 32px icon button from `lg`, where a
            // pointer does not need the margin. The UNPREFIXED size is the one a phone gets, so it
            // has to be the large one.
            className="h-11 w-11 lg:h-8 lg:w-8 text-muted-foreground hover:text-foreground"
            aria-label={`Actions for ${client.name}`}
            // The tile's overlay is a sibling link; without this the tap navigates as well as
            // opening the menu.
            onClick={(e) => e.stopPropagation()}
          >
            <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {showBrandBook && (
            <DropdownMenuItem asChild>
              <Link href={`/w/${client.id}/brand`}>
                <BookOpen className="mr-2 h-4 w-4" aria-hidden="true" />
                Brand Book
              </Link>
            </DropdownMenuItem>
          )}
          <DropdownMenuItem onSelect={() => setEditing(true)}>
            <Pencil className="mr-2 h-4 w-4" aria-hidden="true" />
            Edit client
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => setArchiving(true)}>
            <Archive className="mr-2 h-4 w-4" aria-hidden="true" />
            Archive
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      <EditClientDialog
        workspaceId={client.id}
        currentName={client.name}
        open={editing}
        onOpenChange={setEditing}
      />
      <ArchiveClientDialog
        workspaceId={client.id}
        clientName={client.name}
        open={archiving}
        onOpenChange={setArchiving}
      />
    </div>
  )
}
