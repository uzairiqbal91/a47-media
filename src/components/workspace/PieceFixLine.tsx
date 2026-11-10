'use client'

/**
 * ENG-2009 — what a Library card says about "Reject & fix it".
 *
 * While the fix runs the card is not "Rejected": it says "Fixing — your note: …" and links to the
 * chat doing the work. Once the turn ends the card is back in review with one line saying what came
 * of the note: fixed, or what could not be done and why (the agent's own words).
 *
 * Type-only import: `staff-fix.ts` reads the database.
 */
import Link from 'next/link'
import { Loader2, MessageSquare } from 'lucide-react'

import type { PieceFixCard } from '@/lib/content/staff-fix-rules'

import { useOptionalWorkspace } from './WorkspaceProvider'

type FixedItem = { reviewStatus: string; fix?: PieceFixCard | null }

/**
 * The fix is running on this card. Not only while `rejected`: the agent's render selection leaves the
 * piece `draft` mid-fix. A piece someone approved or published meanwhile is theirs again. PURE.
 */
export function isFixing(item: FixedItem): boolean {
  return item.fix?.state === 'fixing' && ['rejected', 'draft', 'pending_review'].includes(item.reviewStatus)
}

/**
 * The one line the card shows about a fix, or null when it has nothing to say: no fix, or the piece
 * has since been approved, rejected again or published (that decision is the news now). PURE.
 */
export function fixLine(item: FixedItem): string | null {
  const fix = item.fix
  if (!fix) return null
  const note = fix.note.length > 140 ? `${fix.note.slice(0, 139)}…` : fix.note
  if (isFixing(item)) return `Fixing — your note: “${note}”`
  const inReview = item.reviewStatus === 'pending_review' || item.reviewStatus === 'draft'
  if (!inReview || fix.state === 'fixing') return null
  if (fix.state === 'changed') return fix.reply ? `Fixed from your note. ${fix.reply}` : 'Fixed from your note. Check it and approve.'
  // "Not changed yet", not "failed": a video re-render the turn started can still be finishing, and the
  // agent's own words say which it is.
  return fix.reply ? `Not changed yet — the AI says: ${fix.reply}` : 'Couldn’t fix it: nothing was changed.'
}

/** "Watch the fix" — opens the chat doing it beside the Library, as "Made in chat" does. */
export function FixChatLink({ workspaceId, item }: { workspaceId: string; item: FixedItem & { title: string } }) {
  const requestChatOpen = useOptionalWorkspace()?.requestChatOpen
  if (!item.fix || !requestChatOpen) return null
  const conversationId = item.fix.conversationId
  return (
    <Link
      href={`/w/${encodeURIComponent(workspaceId)}`}
      className="inline-flex h-11 items-center gap-1 type-micro text-foreground underline decoration-black/20 underline-offset-2 hover:decoration-foreground lg:h-auto"
      onClick={() => requestChatOpen({
        conversationId,
        title: `Fix: ${item.title}`,
        archived: false,
        canReply: true,
        messageId: null,
      })}
    >
      {isFixing(item)
        ? <Loader2 aria-hidden className="h-3 w-3 animate-spin" />
        : <MessageSquare aria-hidden className="h-3 w-3" />}
      {isFixing(item) ? 'Watch the fix' : 'See the fix chat'}
    </Link>
  )
}
