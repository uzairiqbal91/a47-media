/**
 * ENG-2438: a scheduled run that is held up, starts late, or never starts says why on the automation
 * (`last_run_note`, shown on the card and by get_automation_result), instead of leaving only an old
 * `last_run_at`. Pure apart from the two best-effort writes, so the card can use the readers too.
 */
import type { SupabaseClient } from '@supabase/supabase-js'

import {
  describeSlot,
  dueScheduledSlot,
  latestScheduledSlot,
  missedScheduledSlot,
  SCHEDULED_SLOT_WINDOW_MS,
} from '@/lib/automation/scheduler'

export type SlotRow = {
  id: string
  schedule_type: string
  schedule_time?: string | null
  schedule_days?: number[] | null
  timezone?: string | null
  last_run_at?: string | null
  last_run_note?: string | null
  status?: string | null
  updated_at?: string | null
  created_at?: string | null
}

const PREFIX = 'Scheduled run for '
const WAITING = ' is waiting: '
const RETRY = '. It tries again every minute until '
/**
 * The cron's claim this soon after the window closes still reads as the slot starting late: it picked
 * the row while the window was open, and a busy minute can finish after it. A Run now gets no grace.
 */
export const CRON_CLAIM_GRACE_MS = 5 * 60 * 1000

/** Why a due row was not started this minute, in plain words. */
export const SLOT_WAIT_REASONS = {
  owner_access_unreadable: "the owner's access could not be checked",
  house_lens_unreadable: 'the brand voice could not be read',
  page_unreadable: 'the brand page could not be read',
  no_time: 'other automations due at the same time used up this minute',
} as const

export type SlotWaitReason = keyof typeof SLOT_WAIT_REASONS

export function isSlotNote(note: string | null | undefined): boolean {
  return Boolean(note?.startsWith(PREFIX))
}

function clockTime(instant: Date, timezone: string | null | undefined): string {
  return describeSlot(instant, timezone).slice(0, 5)
}

function parseWaiting(note: string | null | undefined): { slot: string; reason: string } | null {
  if (!isSlotNote(note)) return null
  const text = note as string
  const waitAt = text.indexOf(WAITING)
  const retryAt = text.indexOf(RETRY)
  if (waitAt < 0 || retryAt < waitAt) return null
  return { slot: text.slice(PREFIX.length, waitAt), reason: text.slice(waitAt + WAITING.length, retryAt) }
}

export function waitingSlotNote(row: SlotRow, reason: SlotWaitReason, now: Date): string | null {
  const slot = dueScheduledSlot(row, now)
  if (!slot) return null
  const closes = new Date(slot.getTime() + SCHEDULED_SLOT_WINDOW_MS)
  return `${PREFIX}${describeSlot(slot, row.timezone)}${WAITING}${SLOT_WAIT_REASONS[reason]}${RETRY}${clockTime(closes, row.timezone)}.`
}

/**
 * Best effort: a due row the cron leaves for the next minute. Writes only when the words change, never
 * over another kind of note (a failed video, a caption), and only while the row is still unclaimed:
 * an overlapping tick that already started it keeps its own note.
 */
export async function noteSlotWaiting(
  client: SupabaseClient,
  row: SlotRow,
  reason: SlotWaitReason,
  now: Date = new Date(),
): Promise<void> {
  if (row.last_run_note && !isSlotNote(row.last_run_note)) return
  const note = waitingSlotNote(row, reason, now)
  if (!note || row.last_run_note === note) return
  try {
    let write = client.from('automations').update({ last_run_note: note }).eq('id', row.id)
    write = row.last_run_at ? write.eq('last_run_at', row.last_run_at) : write.is('last_run_at', null)
    const { error } = await write
    if (error) console.error('[automation] slot wait note was not saved', row.id, error.message)
  } catch (error) {
    console.error('[automation] slot wait note was not saved', row.id, error instanceof Error ? error.message : 'unknown')
  }
}

/**
 * The note to keep once a row is claimed: "started late" if this slot was waiting, nothing if the old
 * note was about another slot. `undefined` means the note is not a slot note: leave it.
 */
export function slotNoteAfterClaim(row: SlotRow, claimedAt: Date, graceMs = 0): string | null | undefined {
  if (!isSlotNote(row.last_run_note)) return undefined
  const waiting = parseWaiting(row.last_run_note)
  const slot = latestScheduledSlot(row, claimedAt)
  // A claim after the window (a Run now later that morning, or the next morning before that day's
  // slot) is not that slot starting late: the old note is cleared. The cron gets `graceMs`.
  const tooLate = slot ? claimedAt.getTime() - slot.getTime() >= SCHEDULED_SLOT_WINDOW_MS + graceMs : true
  if (!waiting || !slot || tooLate || waiting.slot !== describeSlot(slot, row.timezone)) return null
  return `${PREFIX}${waiting.slot} started late, at ${clockTime(claimedAt, row.timezone)}: ${waiting.reason}.`
}

/**
 * Best effort, after a successful claim (the cron's or Run now's). `row` is as read before the claim.
 * The cron passes {@link CRON_CLAIM_GRACE_MS}.
 */
export async function settleSlotNoteOnClaim(client: SupabaseClient, row: SlotRow, claimedAt: Date, graceMs = 0): Promise<void> {
  const next = slotNoteAfterClaim(row, claimedAt, graceMs)
  if (next === undefined) return
  try {
    const { error } = await client
      .from('automations')
      .update({ last_run_note: next })
      .eq('id', row.id)
      .eq('last_run_at', claimedAt.toISOString())
    if (error) console.error('[automation] slot note was not updated', row.id, error.message)
  } catch (error) {
    console.error('[automation] slot note was not updated', row.id, error instanceof Error ? error.message : 'unknown')
  }
}

/** The last slot that never started, and why when the cron said. */
export function missedSlotNote(row: SlotRow, now: Date = new Date()): { due_at: string; note: string } | null {
  const slot = missedScheduledSlot(row, now)
  if (!slot) return null
  const described = describeSlot(slot, row.timezone)
  const waiting = parseWaiting(row.last_run_note)
  const why = waiting && waiting.slot === described
    ? ` It was waiting because ${waiting.reason}.`
    : ' Nothing started it in the hour after its time.'
  return { due_at: slot.toISOString(), note: `The scheduled run for ${described} did not start.${why}` }
}

/**
 * The row's note as a person should read it now. A "waiting" note whose slot can no longer start is
 * shown in the past tense; one whose slot has since run is dropped; any other note is shown as is.
 */
export function currentRunNote(row: SlotRow, now: Date = new Date()): string | null {
  const note = row.last_run_note?.trim() || null
  if (!note || !parseWaiting(note)) return note
  if (dueScheduledSlot(row, now)) return note
  return missedSlotNote(row, now)?.note ?? null
}
