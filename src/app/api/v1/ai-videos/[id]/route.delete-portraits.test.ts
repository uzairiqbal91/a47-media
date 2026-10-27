/**
 * ENG-1692: deleting a video removes the row that carried the only note that its BytePlus
 * portraits still need deleting, so the delete releases them itself.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const { releaseVirtualPortraits, deleteVideoFromStorage, row } = vi.hoisted(() => ({
  releaseVirtualPortraits: vi.fn(),
  deleteVideoFromStorage: vi.fn(),
  row: { current: null as Record<string, unknown> | null },
}))

const serviceClient = {
  from: () => {
    const chain: Record<string, unknown> = {}
    for (const name of ['select', 'eq', 'delete']) chain[name] = () => chain
    chain.maybeSingle = async () => ({ data: row.current, error: null })
    return chain
  },
  storage: { from: () => ({ remove: async () => ({ error: null }) }) },
}

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user: { id: 'user-1' } } }) } }),
  createServiceClient: async () => serviceClient,
}))
vi.mock('@/lib/workspace/mc-capability-gates', () => ({ forbidIfExternal: async () => null }))
vi.mock('@/lib/ai/byteplus-library', () => ({ releaseVirtualPortraits, withPortraitReferencePreviews: vi.fn() }))
vi.mock('@/lib/storage/upload-video', () => ({ deleteVideoFromStorage }))

import { DELETE } from './route'

const ID = 'video-1'
const del = () =>
  DELETE(new NextRequest(`http://localhost/api/v1/ai-videos/${ID}`, { method: 'DELETE' }), {
    params: Promise.resolve({ id: ID }),
  })

const options = {
  virtualPortraitRelease: 'pending',
  references: [{ type: 'image', role: 'reference_image', url: 'asset://Asset-1' }],
}

describe('DELETE /api/v1/ai-videos/[id] portraits (ENG-1692)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    releaseVirtualPortraits.mockResolvedValue(undefined)
    deleteVideoFromStorage.mockResolvedValue(undefined)
    row.current = {
      id: ID,
      publisher_id: 'user-1',
      status: 'failed',
      storage_path: null,
      storage_provider: null,
      options,
      account_index: 1,
    }
  })

  it('releases the portraits a deleted video still held, on its own account', async () => {
    const res = await del()
    expect(res.status).toBe(200)
    expect(releaseVirtualPortraits).toHaveBeenCalledExactlyOnceWith(serviceClient, 'user-1', ID, options, 1)
  })

  it('still deletes the video when BytePlus cannot release the portrait', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    releaseVirtualPortraits.mockRejectedValueOnce(new Error('BytePlus down'))
    row.current = { ...row.current, status: 'completed', storage_path: `user-1/${ID}.mp4`, account_index: null }
    const res = await del()
    expect(res.status).toBe(200)
    expect(releaseVirtualPortraits).toHaveBeenCalledWith(serviceClient, 'user-1', ID, options, 0)
    expect(deleteVideoFromStorage).toHaveBeenCalledWith(`user-1/${ID}.mp4`, 'supabase', serviceClient)
    error.mockRestore()
  })
})
