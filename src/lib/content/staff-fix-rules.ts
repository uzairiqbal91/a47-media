/**
 * ENG-2009 — the "Reject & fix it" facts both the server and the Library screen read. No imports, so
 * a client component can use it (`staff-fix.ts` reads the database).
 */
export const MAX_FIXES_PER_PIECE = 3
export const FIX_LIMIT_MESSAGE = `This piece has already been fixed ${MAX_FIXES_PER_PIECE} times. Try chat for bigger changes.`

/** What a feed card shows about a fix. */
export interface PieceFixCard {
  state: 'fixing' | 'changed' | 'unchanged'
  note: string
  reply: string | null
  conversationId: string
  /** Fixes asked for so far; the dialog greys "Reject & fix it" out at the limit. */
  count: number
  /** Settled while this page loaded: the row the feed already read still says `rejected`. */
  settledNow?: boolean
}
