import { describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

import {
  currentRunNote,
  isSlotNote,
  missedSlotNote,
  noteSlotWaiting,
  slotNoteAfterClaim,
  CRON_CLAIM_GRACE_MS,
  waitingSlotNote,
} from '@/lib/automation/slot-note'

const row = {
  id: 'auto-1',
  schedule_type: 'daily',
  schedule_time: '06:15:00',
  timezone: 'Asia/Kuala_Lumpur',
  last_run_at: '2026-11-26T09:08:43.843Z',
  last_run_note: null as string | null,
  status: 'active',
  created_at: '2026-11-23T12:19:52Z',
  updated_at: '2026-11-23T12:19:52Z',
}
const at = (iso: string) => new Date(iso)
const WAITING =
  "Scheduled run for 06:15 on 27 Nov (Asia/Kuala_Lumpur) is waiting: the owner's access could not be checked."
  + ' It tries again every minute until 07:15.'

function fakeClient() {
  const filters: Array<[string, string, unknown]> = []
  const chain: Record<string, unknown> = {
    eq: (column: string, value: unknown) => { filters.push(['eq', column, value]); return chain },
    is: (column: string, value: unknown) => { filters.push(['is', column, value]); return chain },
    then: (resolve: (value: unknown) => unknown) => resolve({ error: null }),
  }
  const update = vi.fn(() => chain)
  return { client: { from: () => ({ update }) } as unknown as SupabaseClient, update, filters }
}

describe('slot notes (ENG-2438)', () => {
  it('says why a due slot is waiting and until when', () => {
    expect(waitingSlotNote(row, 'owner_access_unreadable', at('2026-11-26T22:15:50Z'))).toBe(WAITING)
  })

  it('writes the waiting note once, not every minute', async () => {
    const first = fakeClient()
    await noteSlotWaiting(first.client, row, 'owner_access_unreadable', at('2026-11-26T22:15:50Z'))
    expect(first.update).toHaveBeenCalledWith({ last_run_note: WAITING })
    // Only while still unclaimed: an overlapping tick that started it keeps its own note.
    expect(first.filters).toContainEqual(['eq', 'last_run_at', row.last_run_at])

    const again = fakeClient()
    await noteSlotWaiting(again.client, { ...row, last_run_note: WAITING }, 'owner_access_unreadable', at('2026-11-26T22:16:50Z'))
    expect(again.update).not.toHaveBeenCalled()
  })

  it('never writes over another kind of note', async () => {
    const { client, update } = fakeClient()
    const failed = 'The video failed, so the usage came back.'
    await noteSlotWaiting(client, { ...row, last_run_note: failed }, 'no_time', at('2026-11-26T22:15:50Z'))
    expect(update).not.toHaveBeenCalled()
  })

  it('writes nothing for a row that is not in a slot window', async () => {
    const { client, update } = fakeClient()
    await noteSlotWaiting(client, { ...row, schedule_type: 'hourly' }, 'no_time', at('2026-11-26T22:15:50Z'))
    expect(update).not.toHaveBeenCalled()
  })

  it('turns a waiting note into "started late" when that slot is claimed', () => {
    expect(slotNoteAfterClaim({ ...row, last_run_note: WAITING }, at('2026-11-26T22:31:50Z')))
      .toBe("Scheduled run for 06:15 on 27 Nov (Asia/Kuala_Lumpur) started late, at 06:31: the owner's access could not be checked.")
    // The cron's claim that lands just after the hour still explains itself.
    expect(slotNoteAfterClaim({ ...row, last_run_note: WAITING }, at('2026-11-26T23:15:03Z'), CRON_CLAIM_GRACE_MS)).toContain('started late, at 07:15')
  })

  it('a Run now after the window is an extra run, not the slot starting late (ENG-2475 review)', () => {
    expect(slotNoteAfterClaim({ ...row, last_run_note: WAITING }, at('2026-11-26T23:18:00Z'))).toBeNull()
    expect(slotNoteAfterClaim({ ...row, last_run_note: WAITING }, at('2026-11-26T23:15:03Z'))).toBeNull()
  })

  it("clears yesterday's waiting note on a Run now the next morning, before that day's slot (ENG-2475)", () => {
    // The 27 Nov slot (22:15 UTC on 26 Nov) was missed; Run now at 05:45 on 28 Nov (21:45 UTC on 27 Nov).
    expect(slotNoteAfterClaim({ ...row, last_run_note: WAITING }, at('2026-11-27T21:45:00Z'))).toBeNull()
  })

  it("clears a slot note left from another day's slot", () => {
    expect(slotNoteAfterClaim({ ...row, last_run_note: WAITING }, at('2026-11-27T22:15:50Z'))).toBeNull()
    const late = "Scheduled run for 06:15 on 27 Nov (Asia/Kuala_Lumpur) started late, at 06:31: x."
    expect(slotNoteAfterClaim({ ...row, last_run_note: late }, at('2026-11-27T22:15:50Z'))).toBeNull()
  })

  it('leaves other notes alone', () => {
    const note = 'This post did not run. It has no instruction, so nothing was started.'
    expect(slotNoteAfterClaim({ ...row, last_run_note: note }, at('2026-11-26T22:15:50Z'))).toBeUndefined()
    expect(isSlotNote(note)).toBe(false)
    expect(isSlotNote(WAITING)).toBe(true)
  })

  it('reports a missed slot, with the reason the cron gave', () => {
    expect(missedSlotNote({ ...row, last_run_note: WAITING }, at('2026-11-27T00:02:00Z'))).toEqual({
      due_at: '2026-11-26T22:15:00.000Z',
      note: "The scheduled run for 06:15 on 27 Nov (Asia/Kuala_Lumpur) did not start. It was waiting because the owner's access could not be checked.",
    })
    expect(missedSlotNote(row, at('2026-11-27T00:02:00Z'))?.note).toBe(
      'The scheduled run for 06:15 on 27 Nov (Asia/Kuala_Lumpur) did not start. Nothing started it in the hour after its time.',
    )
    expect(missedSlotNote(row, at('2026-11-26T22:30:00Z'))).toBeNull()
  })

  it('reads a waiting note as it stands now', () => {
    const waitingRow = { ...row, last_run_note: WAITING }
    // Still in its hour: as written.
    expect(currentRunNote(waitingRow, at('2026-11-26T22:40:00Z'))).toBe(WAITING)
    // Hour gone, never started: past tense.
    expect(currentRunNote(waitingRow, at('2026-11-27T00:02:00Z'))).toBe(
      "The scheduled run for 06:15 on 27 Nov (Asia/Kuala_Lumpur) did not start. It was waiting because the owner's access could not be checked.",
    )
    // A Run now covered the slot: nothing left to say.
    expect(currentRunNote({ ...waitingRow, last_run_at: '2026-11-26T22:40:00Z' }, at('2026-11-26T22:41:00Z'))).toBeNull()
    // Other notes are shown as they are.
    expect(currentRunNote({ ...row, last_run_note: 'This post did not run.' }, at('2026-11-27T00:02:00Z'))).toBe('This post did not run.')
  })
})
