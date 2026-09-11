/**
 * ENG-564 — finding the change an operator can actually undo.
 *
 * The first version of this took the single newest un-undone row. On production that hid a real
 * undo behind a later failure: THR's newest change was a brand-kit rebuild that refused, and its
 * empty `after_state` made the successful voice change eleven minutes earlier unreachable. The
 * screen simply showed no Undo, which is indistinguishable from "there is nothing to undo".
 */
import { describe, it, expect } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

import { loadUndoableReonboarding } from '@/lib/clients/reonboarding-history'

type Row = {
  id: string
  parts: string[]
  after_state: Record<string, unknown> | null
  created_at: string
}

function clientReturning(rows: Row[] | null, opts: { throws?: boolean } = {}) {
  const builder: Record<string, unknown> = {
    select: () => builder,
    eq: () => builder,
    is: () => builder,
    order: () => builder,
    limit: async () => {
      if (opts.throws) throw new Error('database unavailable')
      return { data: rows, error: null }
    },
  }
  return { from: () => builder } as unknown as SupabaseClient
}

const APPLIED_VOICE: Row = {
  id: 'r-voice',
  parts: ['voice'],
  after_state: { voice: { version_id: 'lv-2' } },
  created_at: '2026-09-09T12:50:00Z',
}
const FAILED_LOOK: Row = {
  id: 'r-look',
  parts: ['look'],
  after_state: {},
  created_at: '2026-09-09T13:01:00Z',
}

describe('a later FAILED change does not bury an earlier undoable one', () => {
  it('skips the failed row and offers the voice change behind it', async () => {
    // Newest first, as the query orders them.
    const result = await loadUndoableReonboarding(
      clientReturning([FAILED_LOOK, APPLIED_VOICE]),
      'ws-1',
    )
    expect(result?.id).toBe('r-voice')
    expect(result?.restorableParts).toEqual(['voice'])
  })

  it('offers nothing when every recent change failed', async () => {
    expect(await loadUndoableReonboarding(clientReturning([FAILED_LOOK]), 'ws-1')).toBeNull()
  })
})

describe('what counts as restorable', () => {
  it('lists only the parts that actually landed, not everything that was ticked', async () => {
    const partial: Row = {
      id: 'r-partial',
      parts: ['voice', 'look'],
      after_state: { voice: { version_id: 'lv-2' } },
      created_at: '2026-09-09T12:50:00Z',
    }
    const result = await loadUndoableReonboarding(clientReturning([partial]), 'ws-1')
    expect(result?.parts).toEqual(['voice', 'look'])
    expect(result?.restorableParts).toEqual(['voice'])
  })

  it('ignores a part name it does not recognise rather than offering to restore it', async () => {
    const odd: Row = {
      id: 'r-odd',
      parts: ['voice', 'routine'],
      after_state: { voice: { version_id: 'lv-2' }, routine: { x: 1 } },
      created_at: '2026-09-09T12:50:00Z',
    }
    const result = await loadUndoableReonboarding(clientReturning([odd]), 'ws-1')
    expect(result?.restorableParts).toEqual(['voice'])
  })
})

describe('it never takes the page down with it', () => {
  it('answers null on a read failure instead of throwing', async () => {
    // The Undo is an extra. A hidden button that returns on the next load is a far smaller cost
    // than a brand document that 500s.
    expect(await loadUndoableReonboarding(clientReturning(null, { throws: true }), 'ws-1')).toBeNull()
  })

  it('answers null when the workspace has never had a direction change', async () => {
    expect(await loadUndoableReonboarding(clientReturning([]), 'ws-1')).toBeNull()
  })
})
