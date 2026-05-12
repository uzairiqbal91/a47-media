/**
 * Tests for `src/lib/clients/interview-persistence.ts` (U6).
 *
 * We mock the Supabase client at the call-chain level — each test builds a
 * tiny fluent stub that mirrors the shape `interview-persistence.ts` uses.
 *
 * Scenarios covered:
 *   - getCurrentInterview: returns null when no row, returns most recent
 *     non-archived row when one exists
 *   - getOrCreateCurrentInterview: reuses existing, inserts when none
 *     exists with the correct amUserId
 *   - updateInterview: partial update preserves omitted fields,
 *     field_origin_flags merges shallowly with the existing JSONB
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import {
  getCurrentInterview,
  getOrCreateCurrentInterview,
  updateInterview,
} from '@/lib/clients/interview-persistence'

const WORKSPACE_ID = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
const STAFF_USER_ID = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'
const INTERVIEW_ID = 'cccccccc-cccc-cccc-cccc-cccccccccccc'

beforeEach(() => {
  vi.clearAllMocks()
})

/**
 * Build a select-chain mock used by `getCurrentInterview`:
 *   .from('client_interviews')
 *     .select(...)
 *     .eq('client_workspace_id', ...)
 *     .is('archived_at', null)
 *     .order('created_at', { ascending: false })
 *     .limit(1)
 *     .maybeSingle()
 */
function makeCurrentInterviewSelectChain(result: {
  data: unknown
  error?: unknown
}) {
  const maybeSingle = vi.fn().mockResolvedValue(result)
  const limit = vi.fn().mockReturnValue({ maybeSingle })
  const order = vi.fn().mockReturnValue({ limit })
  const is = vi.fn().mockReturnValue({ order })
  const eq = vi.fn().mockReturnValue({ is })
  const select = vi.fn().mockReturnValue({ eq })
  return { select, eq, is, order, limit, maybeSingle }
}

describe('getCurrentInterview', () => {
  it('returns null when no rows match', async () => {
    const chain = makeCurrentInterviewSelectChain({ data: null, error: null })
    const client = { from: vi.fn().mockReturnValue({ select: chain.select }) }

    const result = await getCurrentInterview(client as never, WORKSPACE_ID)
    expect(result).toBeNull()
    expect(chain.eq).toHaveBeenCalledWith('client_workspace_id', WORKSPACE_ID)
    expect(chain.is).toHaveBeenCalledWith('archived_at', null)
    expect(chain.order).toHaveBeenCalledWith('created_at', { ascending: false })
  })

  it('returns the most recent non-archived row when one exists', async () => {
    const row = {
      id: INTERVIEW_ID,
      client_workspace_id: WORKSPACE_ID,
      am_user_id: STAFF_USER_ID,
      interview_date: null,
      transcript: null,
      interview_question_set: {},
      captured_answers: {},
      field_origin_flags: {},
      created_at: '2026-05-11T00:00:00Z',
      updated_at: '2026-05-11T00:00:00Z',
      archived_at: null,
    }
    const chain = makeCurrentInterviewSelectChain({ data: row, error: null })
    const client = { from: vi.fn().mockReturnValue({ select: chain.select }) }

    const result = await getCurrentInterview(client as never, WORKSPACE_ID)
    expect(result).toEqual(row)
  })

  it('throws when the DB returns an error', async () => {
    const chain = makeCurrentInterviewSelectChain({
      data: null,
      error: { message: 'permission denied' },
    })
    const client = { from: vi.fn().mockReturnValue({ select: chain.select }) }

    await expect(
      getCurrentInterview(client as never, WORKSPACE_ID)
    ).rejects.toThrow(/permission denied/)
  })
})

describe('getOrCreateCurrentInterview', () => {
  it('returns the existing row when one is in progress', async () => {
    const existing = {
      id: INTERVIEW_ID,
      client_workspace_id: WORKSPACE_ID,
      am_user_id: STAFF_USER_ID,
      interview_date: null,
      transcript: null,
      interview_question_set: {},
      captured_answers: {},
      field_origin_flags: {},
      created_at: '2026-05-11T00:00:00Z',
      updated_at: '2026-05-11T00:00:00Z',
      archived_at: null,
    }
    const chain = makeCurrentInterviewSelectChain({
      data: existing,
      error: null,
    })
    const insert = vi.fn() // should NOT be called
    const client = {
      from: vi.fn().mockReturnValue({ select: chain.select, insert }),
    }

    const result = await getOrCreateCurrentInterview(client as never, {
      workspaceId: WORKSPACE_ID,
      amUserId: STAFF_USER_ID,
    })
    expect(result).toEqual(existing)
    expect(insert).not.toHaveBeenCalled()
  })

  it('inserts a new row with the correct amUserId when none exists', async () => {
    const chain = makeCurrentInterviewSelectChain({ data: null, error: null })

    const inserted = {
      id: INTERVIEW_ID,
      client_workspace_id: WORKSPACE_ID,
      am_user_id: STAFF_USER_ID,
      interview_date: null,
      transcript: null,
      interview_question_set: {},
      captured_answers: {},
      field_origin_flags: {},
      created_at: '2026-05-11T00:00:00Z',
      updated_at: '2026-05-11T00:00:00Z',
      archived_at: null,
    }
    const insertSingle = vi
      .fn()
      .mockResolvedValue({ data: inserted, error: null })
    const insertSelect = vi.fn().mockReturnValue({ single: insertSingle })
    const insert = vi.fn().mockReturnValue({ select: insertSelect })

    const client = {
      from: vi.fn().mockReturnValue({ select: chain.select, insert }),
    }

    const result = await getOrCreateCurrentInterview(client as never, {
      workspaceId: WORKSPACE_ID,
      amUserId: STAFF_USER_ID,
    })

    expect(insert).toHaveBeenCalledWith({
      client_workspace_id: WORKSPACE_ID,
      am_user_id: STAFF_USER_ID,
    })
    expect(result).toEqual(inserted)
  })
})

describe('updateInterview', () => {
  /**
   * Helper: mock the simple update-chain
   *   .from('client_interviews').update(...).eq('id', ...).select(...).single()
   */
  function makeUpdateChain(returnRow: unknown) {
    const single = vi
      .fn()
      .mockResolvedValue({ data: returnRow, error: null })
    const select = vi.fn().mockReturnValue({ single })
    const eq = vi.fn().mockReturnValue({ select })
    const update = vi.fn().mockReturnValue({ eq })
    return { update, eq, select, single }
  }

  it('writes only the fields provided (transcript only)', async () => {
    const returnRow = {
      id: INTERVIEW_ID,
      client_workspace_id: WORKSPACE_ID,
      am_user_id: STAFF_USER_ID,
      interview_date: null,
      transcript: 'cleaned text',
      interview_question_set: {},
      captured_answers: {},
      field_origin_flags: {},
      created_at: '2026-05-11T00:00:00Z',
      updated_at: '2026-05-11T00:00:01Z',
      archived_at: null,
    }
    const { update, eq, select, single } = makeUpdateChain(returnRow)
    const client = {
      from: vi.fn().mockReturnValue({ update }),
    }

    const result = await updateInterview(client as never, {
      interviewId: INTERVIEW_ID,
      transcript: 'cleaned text',
    })

    expect(update).toHaveBeenCalledWith({ transcript: 'cleaned text' })
    expect(eq).toHaveBeenCalledWith('id', INTERVIEW_ID)
    expect(select).toHaveBeenCalled()
    expect(single).toHaveBeenCalled()
    expect(result).toEqual(returnRow)
  })

  it('writes interview_question_set when provided', async () => {
    const returnRow = {
      id: INTERVIEW_ID,
      interview_question_set: { sections: [] },
    }
    const { update } = makeUpdateChain(returnRow)
    const client = { from: vi.fn().mockReturnValue({ update }) }

    await updateInterview(client as never, {
      interviewId: INTERVIEW_ID,
      interview_question_set: { sections: [{ section: 'a', questions: ['q1'] }] },
    })

    expect(update).toHaveBeenCalledWith({
      interview_question_set: {
        sections: [{ section: 'a', questions: ['q1'] }],
      },
    })
  })

  it('merges field_origin_flags shallowly with existing JSONB', async () => {
    // First read returns existing flags
    const maybeSingleRead = vi.fn().mockResolvedValue({
      data: { field_origin_flags: { brand_voice: true, target_audience: true } },
      error: null,
    })
    const eqRead = vi.fn().mockReturnValue({ maybeSingle: maybeSingleRead })
    const selectRead = vi.fn().mockReturnValue({ eq: eqRead })

    // Then update with merged
    const returnRow = {
      id: INTERVIEW_ID,
      field_origin_flags: {
        brand_voice: true, // preserved
        target_audience: false, // overwritten by caller
        topics_covered: true, // new from caller
      },
    }
    const singleUpd = vi.fn().mockResolvedValue({ data: returnRow, error: null })
    const selectUpd = vi.fn().mockReturnValue({ single: singleUpd })
    const eqUpd = vi.fn().mockReturnValue({ select: selectUpd })
    const update = vi.fn().mockReturnValue({ eq: eqUpd })

    const client = {
      from: vi.fn().mockReturnValue({ select: selectRead, update }),
    }

    await updateInterview(client as never, {
      interviewId: INTERVIEW_ID,
      field_origin_flags: { target_audience: false, topics_covered: true },
    })

    expect(update).toHaveBeenCalledWith({
      field_origin_flags: {
        brand_voice: true,
        target_audience: false,
        topics_covered: true,
      },
    })
  })

  it('treats absent existing field_origin_flags as empty object', async () => {
    const maybeSingleRead = vi
      .fn()
      .mockResolvedValue({ data: { field_origin_flags: null }, error: null })
    const eqRead = vi.fn().mockReturnValue({ maybeSingle: maybeSingleRead })
    const selectRead = vi.fn().mockReturnValue({ eq: eqRead })

    const returnRow = { id: INTERVIEW_ID, field_origin_flags: { a: true } }
    const singleUpd = vi.fn().mockResolvedValue({ data: returnRow, error: null })
    const selectUpd = vi.fn().mockReturnValue({ single: singleUpd })
    const eqUpd = vi.fn().mockReturnValue({ select: selectUpd })
    const update = vi.fn().mockReturnValue({ eq: eqUpd })

    const client = {
      from: vi.fn().mockReturnValue({ select: selectRead, update }),
    }

    await updateInterview(client as never, {
      interviewId: INTERVIEW_ID,
      field_origin_flags: { a: true },
    })

    expect(update).toHaveBeenCalledWith({ field_origin_flags: { a: true } })
  })

  it('writes captured_answers verbatim when no additional_notes provided', async () => {
    const returnRow = {
      id: INTERVIEW_ID,
      captured_answers: { brand_voice: 'x' },
    }
    const { update } = makeUpdateChain(returnRow)
    const client = { from: vi.fn().mockReturnValue({ update }) }

    await updateInterview(client as never, {
      interviewId: INTERVIEW_ID,
      captured_answers: { brand_voice: 'x' },
    })

    expect(update).toHaveBeenCalledWith({
      captured_answers: { brand_voice: 'x' },
    })
  })

  it('folds additional_notes into captured_answers when both provided', async () => {
    const returnRow = {
      id: INTERVIEW_ID,
      captured_answers: { brand_voice: 'x', additional_notes: 'notes' },
    }
    const { update } = makeUpdateChain(returnRow)
    const client = { from: vi.fn().mockReturnValue({ update }) }

    await updateInterview(client as never, {
      interviewId: INTERVIEW_ID,
      captured_answers: { brand_voice: 'x' },
      additional_notes: 'notes',
    })

    expect(update).toHaveBeenCalledWith({
      captured_answers: { brand_voice: 'x', additional_notes: 'notes' },
    })
  })

  it('merges additional_notes-only update with existing captured_answers', async () => {
    // Read existing captured_answers
    const maybeSingleRead = vi.fn().mockResolvedValue({
      data: { captured_answers: { brand_voice: 'kept' } },
      error: null,
    })
    const eqRead = vi.fn().mockReturnValue({ maybeSingle: maybeSingleRead })
    const selectRead = vi.fn().mockReturnValue({ eq: eqRead })

    const returnRow = {
      id: INTERVIEW_ID,
      captured_answers: { brand_voice: 'kept', additional_notes: 'hi' },
    }
    const singleUpd = vi.fn().mockResolvedValue({ data: returnRow, error: null })
    const selectUpd = vi.fn().mockReturnValue({ single: singleUpd })
    const eqUpd = vi.fn().mockReturnValue({ select: selectUpd })
    const update = vi.fn().mockReturnValue({ eq: eqUpd })

    const client = {
      from: vi.fn().mockReturnValue({ select: selectRead, update }),
    }

    await updateInterview(client as never, {
      interviewId: INTERVIEW_ID,
      additional_notes: 'hi',
    })

    expect(update).toHaveBeenCalledWith({
      captured_answers: { brand_voice: 'kept', additional_notes: 'hi' },
    })
  })
})
