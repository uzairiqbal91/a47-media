/**
 * DELETE /api/ai-videos/[id] — which uploaded inputs get reclaimed.
 *
 * The cleanup walks a hand-maintained key list against the row's `options`. Every key the POST
 * handler learns to persist has to be added here too, or the row is deleted while the file it
 * pointed at stays in the bucket forever — and the path is only knowable from the row that was
 * just removed. Gemini's `editVideoUrl` is a full source VIDEO, so each miss is orders of
 * magnitude larger than a stranded frame.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const USER_ID = 'user-1'
const OWN = (name: string) =>
  `https://projectref.supabase.co/storage/v1/object/public/ai_videos/${USER_ID}/uploads/${name}`

const { state, mockCreateServiceClient } = vi.hoisted(() => ({
  state: { row: {} as Record<string, unknown>, removed: [] as string[], deleteError: null as { code: string } | null, events: [] as string[] },
  mockCreateServiceClient: vi.fn(),
}))

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: USER_ID } } }) },
  }),
  createServiceClient: mockCreateServiceClient,
}))

vi.mock('@/lib/storage/upload-video', () => ({
  deleteVideoFromStorage: vi.fn(async () => undefined),
  uploadVideoToStorage: vi.fn(),
}))

vi.mock('@/lib/ai/drain-pending-jobs', () => ({ drainPendingJobs: vi.fn(async () => undefined) }))
vi.mock('@/lib/credits/refund-video-credits', () => ({ refundVideoCredits: vi.fn(async () => undefined) }))

import { DELETE } from './route'
import { refundVideoCredits } from '@/lib/credits/refund-video-credits'

function serviceClient() {
  return {
    from() {
      let deleting = false
      const chain = {
        select: () => chain,
        eq: () => chain,
        maybeSingle: () => {
          if (deleting) state.events.push('delete-row')
          return Promise.resolve({ data: deleting && state.deleteError ? null : state.row, error: deleting ? state.deleteError : null })
        },
        delete: () => { deleting = true; return chain },
        update: () => chain,
        then: (resolve: (v: { error: null }) => unknown) => resolve({ error: null }),
      }
      return chain
    },
    storage: {
      from: () => ({
        remove: async (paths: string[]) => { state.events.push('remove-files'); state.removed.push(...paths); return { error: null } },
      }),
    },
  }
}

describe('DELETE /api/ai-videos/[id] upload cleanup', () => {
  beforeEach(() => {
    state.removed.length = 0
    state.events.length = 0
    state.deleteError = null
    mockCreateServiceClient.mockReset()
    mockCreateServiceClient.mockImplementation(async () => serviceClient())
  })

  it('reclaims every media input the POST handler persists', async () => {
    state.row = {
      id: 'row-1',
      publisher_id: USER_ID,
      status: 'completed',
      storage_path: null,
      storage_provider: 'supabase',
      credit_cost: 10,
      options: {
        firstFrameUrl: OWN('first.png'),
        lastFrameUrl: OWN('last.png'),
        referenceImageUrl: OWN('style.png'),
        motionImageUrl: OWN('look.png'),
        motionVideoUrl: OWN('motion.mp4'),
        referenceImageUrls: [OWN('kling-a.png'), OWN('kling-b.png')],
        // Gemini — persisted by POST, so DELETE has to know about them
        editVideoUrl: OWN('source-clip.mp4'),
        referenceUrls: [OWN('gemini-ref.png')],
      },
    }

    const response = await DELETE(
      new NextRequest('http://localhost/api/ai-videos/row-1', { method: 'DELETE' }),
      { params: Promise.resolve({ id: 'row-1' }) },
    )

    expect(response.status).toBe(200)
    expect(state.events[0]).toBe('delete-row')
    expect(state.removed.sort()).toEqual([
      `${USER_ID}/row-1-social-vertical.mp4`,
      `${USER_ID}/uploads/first.png`,
      `${USER_ID}/uploads/gemini-ref.png`,
      `${USER_ID}/uploads/kling-a.png`,
      `${USER_ID}/uploads/kling-b.png`,
      `${USER_ID}/uploads/last.png`,
      `${USER_ID}/uploads/look.png`,
      `${USER_ID}/uploads/motion.mp4`,
      `${USER_ID}/uploads/source-clip.mp4`,
      `${USER_ID}/uploads/style.png`,
    ].sort())
  })
  it('keeps all files when an uploading video is refused by the atomic database guard', async () => {
    state.row = { id: 'row-1', publisher_id: USER_ID, status: 'completed', storage_path: null, options: { firstFrameUrl: OWN('first.png') } }
    state.deleteError = { code: '55000' }
    const response = await DELETE(new NextRequest('http://localhost/api/ai-videos/row-1', { method: 'DELETE' }), { params: Promise.resolve({ id: 'row-1' }) })
    expect(response.status).toBe(409)
    expect(state.removed).toEqual([])
    expect(state.events).toEqual(['delete-row'])
  })
  it('keeps all files when deleting the database record fails', async () => {
    state.row = { id: 'row-1', publisher_id: USER_ID, status: 'completed', storage_path: null, options: { firstFrameUrl: OWN('first.png') } }
    state.deleteError = { code: '08006' }
    const response = await DELETE(new NextRequest('http://localhost/api/ai-videos/row-1', { method: 'DELETE' }), { params: Promise.resolve({ id: 'row-1' }) })
    expect(response.status).toBe(500)
    expect(state.removed).toEqual([])
  })

  it('refuses to cancel a video whose submit got no answer, and refunds nothing (ENG-1335)', async () => {
    state.row = {
      id: 'row-1',
      publisher_id: USER_ID,
      status: 'processing',
      provider: 'byteplus',
      external_task_id: null,
      credit_cost: 120,
      options: { submitIndeterminate: { provider: 'byteplus', at: '2026-10-16T08:00:00.000Z', accountIndex: 0, reason: 'timeout' } },
    }
    vi.mocked(refundVideoCredits).mockClear()
    const response = await DELETE(new NextRequest('http://localhost/api/ai-videos/row-1', { method: 'DELETE' }), { params: Promise.resolve({ id: 'row-1' }) })
    expect(response.status).toBe(409)
    expect((await response.json()).error).toBe("We're confirming this video with the provider. It can't be cancelled yet.")
    expect(refundVideoCredits).not.toHaveBeenCalled()
    expect(state.events).toEqual([])
  })

})
