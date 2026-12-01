import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const { mockCreateClient, mockListOrder, mockListNeq } = vi.hoisted(() => ({
  mockCreateClient: vi.fn(),
  mockListOrder: vi.fn(),
  mockListNeq: vi.fn(),
}))

vi.mock('@/lib/supabase/server', () => ({
  createClient: mockCreateClient,
  createServiceClient: vi.fn(),
}))

vi.mock('@/lib/storage/upload-video', () => ({
  deleteVideoFromStorage: vi.fn(),
  uploadVideoToStorage: vi.fn(),
}))

import { GET } from './route'

function queryThatResolves(value: Record<string, unknown>) {
  const query: Record<string, unknown> = {}
  for (const method of ['select', 'eq', 'neq', 'or', 'in', 'lt', 'order']) {
    query[method] = vi.fn(() => query)
  }
  query.range = vi.fn(async () => value)
  query.then = (resolve: (result: Record<string, unknown>) => unknown) => Promise.resolve(value).then(resolve)
  return query
}

describe('GET /api/ai-videos sorting', () => {
  beforeEach(() => {
    mockListOrder.mockReset()
    const listQuery = queryThatResolves({ data: [], error: null, count: 0 })
    listQuery.order = mockListOrder.mockImplementation(() => listQuery)
    listQuery.neq = mockListNeq.mockImplementation(() => listQuery)
    const activeQuery = queryThatResolves({ count: 0 })
    const metadataQuery = queryThatResolves({ data: [] })
    const from = vi.fn()
      .mockReturnValueOnce(listQuery)
      .mockReturnValueOnce(activeQuery)
      .mockReturnValueOnce(metadataQuery)

    mockCreateClient.mockResolvedValue({
      auth: { getUser: async () => ({ data: { user: { id: 'user-1' } } }) },
      from,
    })
  })

  it('excludes failed rows before pagination and merges metadata for visible rows', async () => {
    const completed = { id: 'video-1', prompt: 'Launch', status: 'completed', account_index: 1, provider: 'byteplus' }
    const listQuery = queryThatResolves({ data: [completed], error: null, count: 1 })
    const activeQuery = queryThatResolves({ count: 0 })
    const metadataQuery = queryThatResolves({ data: [{ generation_id: 'video-1', display_name: 'Launch cut', is_favorite: true }] })
    const from = vi.fn()
      .mockReturnValueOnce(listQuery)
      .mockReturnValueOnce(activeQuery)
      .mockReturnValueOnce(metadataQuery)
    mockCreateClient.mockResolvedValue({
      auth: { getUser: async () => ({ data: { user: { id: 'user-1' } } }) },
      from,
    })

    const response = await GET(new NextRequest('http://localhost/api/ai-videos'))
    const body = await response.json()

    expect(listQuery.neq).toHaveBeenCalledWith('status', 'failed')
    expect(metadataQuery.eq).toHaveBeenCalledWith('publisher_id', 'user-1')
    expect(metadataQuery.eq).toHaveBeenCalledWith('media_type', 'video')
    expect(metadataQuery.in).toHaveBeenCalledWith('generation_id', ['video-1'])
    expect(body.videos[0]).toMatchObject({ id: 'video-1', display_name: 'Launch cut', is_favorite: true })
    expect(body.videos[0]).not.toHaveProperty('account_index')
    expect(body.videos[0]).not.toHaveProperty('provider')
  })

  it('requests the oldest page from the database when sort=oldest', async () => {
    const response = await GET(new NextRequest('http://localhost/api/ai-videos?sort=oldest'))

    expect(response.status).toBe(200)
    expect(mockListOrder).toHaveBeenCalledWith('created_at', { ascending: true })
  })
})

describe('GET /api/ai-videos read errors (ENG-2502)', () => {
  it('answers 500 with a plain sentence when the active-count read fails, instead of claiming every slot is free', async () => {
    const listQuery = queryThatResolves({ data: [], error: null, count: 0 })
    const activeQuery = queryThatResolves({ count: null, error: { message: 'relation "ai_video_generations" does not exist' } })
    mockCreateClient.mockResolvedValue({
      auth: { getUser: async () => ({ data: { user: { id: 'user-1' } } }) },
      from: vi.fn().mockReturnValueOnce(listQuery).mockReturnValueOnce(activeQuery),
    })
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})

    const response = await GET(new NextRequest('http://localhost/api/ai-videos'))

    expect(response.status).toBe(500)
    expect(await response.json()).toEqual({ error: 'Could not load your videos. Please try again.' })
    expect(errorSpy).toHaveBeenCalled()
    errorSpy.mockRestore()
  })
})
