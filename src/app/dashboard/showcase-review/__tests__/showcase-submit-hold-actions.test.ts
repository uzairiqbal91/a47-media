import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  row: null as Record<string, unknown> | null,
  updates: [] as Array<Record<string, unknown>>,
  advanceShowcaseRecreations: vi.fn(),
}))

function service() {
  return {
    rpc: vi.fn(async () => ({ error: null })),
    from() {
      const api = {
        select: () => api,
        eq: () => api,
        update(patch: Record<string, unknown>) {
          mocks.updates.push(patch)
          return { eq: async () => ({ error: null }) }
        },
        single: async () => ({ data: mocks.row, error: null }),
        maybeSingle: async () => ({ data: mocks.row, error: null }),
      }
      return api
    },
  }
}

vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('next/navigation', () => ({ redirect: vi.fn() }))
vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(async () => ({
    auth: { getUser: async () => ({ data: { user: { id: 'staff-1', email: 'ken@a47.ae' } } }) },
    rpc: async () => ({ data: true }),
  })),
  createServiceClient: vi.fn(async () => service()),
}))
vi.mock('@/lib/dashboard/showcase-recreation', () => ({ advanceShowcaseRecreations: mocks.advanceShowcaseRecreations }))

import { decideShowcasePost, retryShowcaseGenerationAction } from '../actions'

const hold = { at: '2026-10-28T07:00:00.000Z', phase: 'generating', reason: 'timeout' }

function form(fields: Record<string, string>) {
  const formData = new FormData()
  for (const [key, value] of Object.entries(fields)) formData.set(key, value)
  return formData
}

describe('a held showcase submit (ENG-1385)', () => {
  beforeEach(() => {
    mocks.updates = []
    mocks.advanceShowcaseRecreations.mockReset()
  })

  it('Run Again clears the hold, so the new run is sent once', async () => {
    mocks.row = {
      id: 'row-1',
      model_key: 'seedance-2-5',
      reviewed_by: 'staff-1',
      draft_task_id: null,
      settings: { aspectRatio: '9:16', prefillDuration: 9, submitUnknown: hold },
    }
    await retryShowcaseGenerationAction(form({ id: 'row-1' }))
    const reset = mocks.updates.at(-1)
    expect(reset).toEqual(expect.objectContaining({ status: 'generating', byteplus_task_id: null }))
    expect(reset?.settings).toEqual(expect.objectContaining({ aspectRatio: '9:16' }))
    expect(reset?.settings).not.toHaveProperty('submitUnknown')
    expect(mocks.advanceShowcaseRecreations).toHaveBeenCalledTimes(1)
  })

  it('a 1080p retry clears the hold and keeps the other settings', async () => {
    mocks.row = { settings: { aspectRatio: '16:9', submitUnknown: { ...hold, phase: 'finalizing' } } }
    await decideShowcasePost(form({ id: 'row-1', decision: 'retry-final' }))
    const reset = mocks.updates.at(-1)
    expect(reset).toEqual(expect.objectContaining({ status: 'finalizing', settings: { aspectRatio: '16:9' } }))
  })

  it('a 1080p retry leaves settings alone when it cannot read them', async () => {
    mocks.row = null
    await decideShowcasePost(form({ id: 'row-1', decision: 'retry-final' }))
    expect(mocks.updates.at(-1)).not.toHaveProperty('settings')
  })
})
