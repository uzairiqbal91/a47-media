/**
 * ENG-1504 (Andre and Amna, 20 Oct, C12: "there's a place to say why a post is bad, but nothing records
 * what was good") — the optional note a reviewer leaves when approving a piece, and the one place the
 * latest of them are shaped for a prompt.
 *
 * Kept apart from the lessons (`lessons.ts`), which are learned from rejections and say what to AVOID:
 * these say what to KEEP DOING, and never override the guideline, the confirmed facts or a lesson. They
 * reach the same readers as the lessons: every writer through `brand_context_cache` (`prepareRun`) and
 * the chat (`workspace-context.ts`). Never throws: a failed read is "could not be read", never "none".
 */
import type { SupabaseClient } from '@supabase/supabase-js'

export const APPROVAL_NOTES_HEADING = "## WHAT THIS CLIENT'S REVIEWERS LIKED"
export const APPROVAL_NOTE_MAX_CHARS = 500
/** The newest this many notes are told; older ones have been acted on by then. */
export const APPROVAL_NOTES_SHOWN = 8

/** A note as stored: trimmed, single-spaced, at most {@link APPROVAL_NOTE_MAX_CHARS}; null when empty or not text. PURE. */
export function cleanApprovalNote(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const note = raw.replace(/\s+/g, ' ').trim()
  return note ? note.slice(0, APPROVAL_NOTE_MAX_CHARS) : null
}

/** The block, from notes newest first. Null when there are none. PURE. */
export function approvalNotesBlock(notes: ReadonlyArray<{ note: string; reviewedAt: string | null }>): string | null {
  if (notes.length === 0) return null
  const day = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' }) : 'Earlier')
  return [
    APPROVAL_NOTES_HEADING,
    '',
    'What reviewers said worked when they approved a piece, newest first. Keep doing these. They never override',
    'the editorial guideline, the confirmed facts or the lessons from rejections.',
    '',
    ...notes.map((entry) => `- ${day(entry.reviewedAt)}: ${entry.note}`),
  ].join('\n')
}

export async function deliverApprovalNotes(
  client: SupabaseClient,
  workspaceId: string,
): Promise<{ ok: boolean; block: string | null; count: number }> {
  try {
    const { data, error } = await client
      .from('content_outputs')
      .select('approval_note, reviewed_at')
      .eq('client_workspace_id', workspaceId)
      .not('approval_note', 'is', null)
      .order('reviewed_at', { ascending: false })
      .limit(APPROVAL_NOTES_SHOWN)
    if (error) return { ok: false, block: null, count: 0 }
    const notes = ((data ?? []) as Array<{ approval_note: string | null; reviewed_at: string | null }>)
      .flatMap((row) => {
        const note = cleanApprovalNote(row.approval_note)
        return note ? [{ note, reviewedAt: row.reviewed_at }] : []
      })
    return { ok: true, block: approvalNotesBlock(notes), count: notes.length }
  } catch {
    return { ok: false, block: null, count: 0 }
  }
}
