import { describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

import {
  missedSlotNote,
  noteSlotWaiting,
  slotNoteAfterClaim,
  slotNoteOf,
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
  const update = vi.fn(() => ({ eq: () => Promise.resolve({ error: null }) }))
  return { client: { from: () => ({ update }) } as unknown as SupabaseClient, update }
}

describe('slot notes (ENG-2438)', () => {
  it('says why a due slot is waiting and until when', () => {
    expect(waitingSlotNote(row, 'owner_access_unreadable', at('2026-11-26T22:15:50Z'))).toBe(WAITING)
  })

  it('writes the waiting note once, not every minute', async () => {
    const first = fakeClient()
    await noteSlotWaiting(first.client, row, 'owner_access_unreadable', at('2026-11-26T22:15:50Z'))
    expect(first.update).toHaveBeenCalledWith({ last_run_note: WAITING })

    const again = fakeClient()
    await noteSlotWaiting(again.client, { ...row, last_run_note: WAITING }, 'owner_access_unreadable', at('2026-11-26T22:16:50Z'))
    expect(again.update).not.toHaveBeenCalled()
  })

  it('writes nothing for a row that is not in a slot window', async () => {
    const { client, update } = fakeClient()
    await noteSlotWaiting(client, { ...row, schedule_type: 'hourly' }, 'no_time', at('2026-11-26T22:15:50Z'))
    expect(update).not.toHaveBeenCalled()
  })

  it('turns a waiting note into "started late" when that slot is claimed', () => {
    expect(slotNoteAfterClaim({ ...row, last_run_note: WAITING }, at('2026-11-26T22:15:00Z'), at('2026-11-26T22:31:50Z')))
      .toBe("Scheduled run for 06:15 on 27 Nov (Asia/Kuala_Lumpur) started late, at 06:31: the owner's access could not be checked.")
  })

  it("clears a slot note left from another day's slot", () => {
    expect(slotNoteAfterClaim({ ...row, last_run_note: WAITING }, at('2026-11-27T22:15:00Z'), at('2026-11-27T22:15:50Z'))).toBeNull()
    const late = "Scheduled run for 06:15 on 27 Nov (Asia/Kuala_Lumpur) started late, at 06:31: x."
    expect(slotNoteAfterClaim({ ...row, last_run_note: late }, at('2026-11-27T22:15:00Z'), at('2026-11-27T22:15:50Z'))).toBeNull()
  })

  it('leaves other notes alone', () => {
    const note = 'This post did not run. It has no instruction, so nothing was started.'
    expect(slotNoteAfterClaim({ ...row, last_run_note: note }, at('2026-11-26T22:15:00Z'), at('2026-11-26T22:15:50Z'))).toBeUndefined()
    expect(slotNoteOf(note)).toBeNull()
    expect(slotNoteOf(WAITING)).toBe(WAITING)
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
})
