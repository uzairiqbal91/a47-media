'use client'

/**
 * ENG-1002 — under a chat reply: one "Open piece" chip per piece that request made (or changed).
 *
 * The links are worked out on the server (`chat-piece-links.ts`) from the records the pipeline keeps;
 * this component only lays them out. Type-only import: that module reads the database.
 */
import Link from 'next/link'
import { FileText, Palette } from 'lucide-react'

import { useIsPhoneViewport } from '@/hooks/useIsPhoneViewport'
import type { ChatPieceLink } from '@/lib/agent/chat-piece-links'
import { cn } from '@/lib/utils'

import { openPieceHref, workspaceLibraryPieceHref } from './open-piece-param'

/** The chip's words. A second piece of the same kind and format gets a number, so two never read alike. */
export function chatPieceLinkLabels(links: ChatPieceLink[]): string[] {
  const base = links.map((link) => {
    // "changed", not "new version": the piece opens at the version selected NOW, which a later
    // request may have replaced.
    const verb = link.kind === 'changed' ? 'Open changed piece' : 'Open piece'
    return link.formatName ? `${verb} · ${link.formatName}` : verb
  })
  const total = new Map<string, number>()
  for (const label of base) total.set(label, (total.get(label) ?? 0) + 1)
  const seen = new Map<string, number>()
  return base.map((label) => {
    if ((total.get(label) ?? 0) < 2) return label
    const n = (seen.get(label) ?? 0) + 1
    seen.set(label, n)
    return `${label} (${n})`
  })
}

/**
 * Where a chip goes. On a desktop the chat route shows the feed beside the chat, so the piece opens
 * there and the chat stays put. On a phone that route is the chat alone, so the piece opens in the
 * Library, which has the phone piece viewer.
 */
export function chatPieceHref(workspaceId: string, contentOutputId: string, isPhone: boolean): string {
  return isPhone
    ? workspaceLibraryPieceHref(workspaceId, contentOutputId)
    : openPieceHref(`/w/${encodeURIComponent(workspaceId)}`, contentOutputId)
}

export function ChatPieceLinks({
  links,
  workspaceId,
  align = 'start',
}: {
  links: ChatPieceLink[]
  workspaceId: string
  /** Under the operator's own bubble (a turn with no reply) the chips sit on the right. */
  align?: 'start' | 'end'
}) {
  const isPhone = useIsPhoneViewport()
  if (links.length === 0) return null
  const labels = chatPieceLinkLabels(links)
  return (
    <div
      className={cn('-mt-1 flex flex-wrap gap-1.5', align === 'end' ? 'justify-end' : 'justify-start')}
      data-testid="chat-piece-links"
    >
      {links.map((link, index) => (
        <Link
          key={`${link.kind}:${link.contentOutputId}`}
          href={chatPieceHref(workspaceId, link.contentOutputId, isPhone)}
          className="inline-flex min-h-11 lg:min-h-0 items-center gap-1.5 rounded-full border border-border bg-card px-3 py-1 text-[11px] font-medium text-foreground hover:bg-muted"
        >
          <FileText aria-hidden className="h-3 w-3 text-muted-foreground" />
          {labels[index]}
          {/* ENG-1561 — the set it was made in: a quiet label, nothing to click. */}
          {link.styleSetName && (
            <span className="inline-flex items-center gap-1 text-muted-foreground" data-testid="chat-piece-style">
              <span aria-hidden>·</span><Palette aria-hidden className="h-3 w-3" />{link.styleSetName}
            </span>
          )}
        </Link>
      ))}
    </div>
  )
}
