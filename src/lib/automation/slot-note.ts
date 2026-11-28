/**
 * ENG-2438: a scheduled run that is held up, starts late, or never starts says why on the automation
 * (`last_run_note`, shown on the card and by get_automation_result), instead of leaving only an old
 * `last_run_at`.
 */
import type { SupabaseClient } from '@supabase/supabase-js'

import {
  describeSlot,
  dueScheduledSlot,
  missedScheduledSlot,
  SCHEDULED_SLOT_WINDOW_MS,
} from '@/lib/automation/scheduler'

type SlotRow = {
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

/** Why a due row was not started this minute, in plain words. */
export const SLOT_WAIT_REASONS = {
  owner_access_unreadable: "the owner's access could not be checked",
  house_lens_unreadable: 'the brand voice could not be read',
  page_unreadable: 'the brand page could not be read',
  no_time: 'other automations due at the same time used up this minute',
} as const

export type SlotWaitReason = keyof typeof SLOT_WAIT_REASONS

function clockTime(instant: Date, timezone: string | null | undefined): string {
  return describeSlot(instant, timezone).slice(0, 5)
}

function parseWaiting(note: string | null | undefined): { slot: string; reason: string } | null {
  if (!note?.startsWith(PREFIX)) return null
  const waitAt = note.indexOf(WAITING)
  const retryAt = note.indexOf(RETRY)
  if (waitAt < 0 || retryAt < waitAt) return null
  return { slot: note.slice(PREFIX.length, waitAt), reason: note.slice(waitAt + WAITING.length, retryAt) }
}

export function waitingSlotNote(row: SlotRow, reason: SlotWaitReason, now: Date): string | null {
  const slot = dueScheduledSlot(row, now)
  if (!slot) return null
  const closes = new Date(slot.getTime() + SCHEDULED_SLOT_WINDOW_MS)
  return `${PREFIX}${describeSlot(slot, row.timezone)}${WAITING}${SLOT_WAIT_REASONS[reason]}${RETRY}${clockTime(closes, row.timezone)}.`
}

/** Best effort: a due row the cron leaves for the next minute. Writes only when the words change. */
export async function noteSlotWaiting(
  client: SupabaseClient,
  row: SlotRow,
  reason: SlotWaitReason,
  now: Date = new Date(),
): Promise<void> {
  const note = waitingSlotNote(row, reason, now)
  if (!note || row.last_run_note === note) return
  try {
    const { error } = await client.from('automations').update({ last_run_note: note }).eq('id', row.id)
    if (error) console.error('[automation] slot wait note was not saved', row.id, error.message)
  } catch (error) {
    console.error('[automation] slot wait note was not saved', row.id, error instanceof Error ? error.message : 'unknown')
  }
}

/**
 * The note to keep once the cron has claimed a row: "started late" if this slot was waiting, nothing
 * if the old note was about another slot. `undefined` means the note is not a slot note: leave it.
 */
export function slotNoteAfterClaim(row: SlotRow, slotDue: Date | null, claimedAt: Date): string | null | undefined {
  if (!row.last_run_note?.startsWith(PREFIX)) return undefined
  const waiting = parseWaiting(row.last_run_note)
  if (!waiting || !slotDue || waiting.slot !== describeSlot(slotDue, row.timezone)) return null
  return `${PREFIX}${waiting.slot} started late, at ${clockTime(claimedAt, row.timezone)}: ${waiting.reason}.`
}

/** Best effort, after a successful claim. `row` is the row as read before the claim. */
export async function settleSlotNoteOnClaim(
  client: SupabaseClient,
  row: SlotRow,
  claimedAt: Date,
): Promise<void> {
  if (!row.last_run_note?.startsWith(PREFIX)) return
  const next = slotNoteAfterClaim(row, dueScheduledSlot(row, claimedAt), claimedAt)
  if (next === undefined) return
  try {
    const { error } = await client.from('automations').update({ last_run_note: next }).eq('id', row.id)
    if (error) console.error('[automation] slot note was not updated', row.id, error.message)
  } catch (error) {
    console.error('[automation] slot note was not updated', row.id, error instanceof Error ? error.message : 'unknown')
  }
}

/** The row's note when it is about a scheduled slot (waiting or started late), else null. */
export function slotNoteOf(note: string | null | undefined): string | null {
  return note?.startsWith(PREFIX) ? note : null
}

/** For get_automation_result: the last slot that never started, and why when the cron said. */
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
