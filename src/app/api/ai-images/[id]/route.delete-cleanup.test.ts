/**
 * DELETE /api/ai-images/[id] — storage_path-first blob remove + sibling ref scrub.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const USER_ID = 'user-1'
const SOURCE_ID = 'source-1'
const CHILD_ID = 'child-1'
const PATH = `${USER_ID}/generated/source.webp`
const PUBLIC = `https://proj.supabase.co/storage/v1/object/public/ai-generated-images/${PATH}`
const OTHER_REF = `https://proj.supabase.co/storage/v1/object/public/ai-generated-images/${USER_ID}/other.webp`

const { state, mockCreateServiceClient } = vi.hoisted(() => ({
  state: {
    image: null as Record<string, unknown> | null,
    siblings: [] as Array<{ id: string; reference_image_url: string | null }>,
    removed: [] as string[],
    softDeletedId: null as string | null,
    scrubUpdates: [] as Array<{ id: string; reference_image_url: string | null }>,
    metadataDeletes: [] as Array<Record<string, string>>,
    fetchError: null as { message: string } | null,
    deleteError: null as { message: string } | null,
  },
  mockCreateServiceClient: vi.fn(),
}))

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: USER_ID } }, error: null }) },
    from: (table: string) => {
      if (table === 'media_asset_metadata') {
        const filters: Record<string, string> = {}
        const chain = {
          delete: () => chain,
          eq: (col: string, value: string) => {
            filters[col] = value
            return chain
          },
          then: (resolve: (v: { error: null }) => unknown) => {
            state.metadataDeletes.push({ ...filters })
            return resolve({ error: null })
          },
        }
        return chain
      }

      // ai_image_generations — select target, select siblings, update soft-delete / scrub
      let mode: 'fetch' | 'siblings' | 'update' = 'fetch'
      let updatePayload: Record<string, unknown> | null = null
      let updateId: string | null = null
      const filters: Record<string, unknown> = {}

      const chain: Record<string, unknown> = {
        select: (cols: string) => {
          mode = cols.includes('reference_image_url') ? 'siblings' : 'fetch'
          return chain
        },
        update: (payload: Record<string, unknown>) => {
          mode = 'update'
          updatePayload = payload
          return chain
        },
        eq: (col: string, value: unknown) => {
          filters[col] = value
          if (mode === 'update' && col === 'id') updateId = String(value)
          return chain
        },
        neq: () => chain,
        not: () => chain,
        is: () => chain,
        ilike: () => chain,
        maybeSingle: async () => ({
          data: state.fetchError ? null : state.image,
          error: state.fetchError,
        }),
        then: (resolve: (v: { data?: unknown; error: null | { message: string } }) => unknown) => {
          if (mode === 'siblings') {
            return resolve({ data: state.siblings, error: null })
          }
          if (mode === 'update' && updatePayload) {
            if ('deleted_at' in updatePayload) {
              state.softDeletedId = updateId
              return resolve({ error: state.deleteError })
            }
            if ('reference_image_url' in updatePayload && updateId) {
              state.scrubUpdates.push({
                id: updateId,
                reference_image_url: updatePayload.reference_image_url as string | null,
              })
              return resolve({ error: null })
            }
          }
          return resolve({ error: null })
        },
      }
      return chain
    },
  }),
  createServiceClient: mockCreateServiceClient,
}))

import { DELETE } from './route'

function serviceClient() {
  return {
    storage: {
      from: () => ({
        remove: async (paths: string[]) => {
          state.removed.push(...paths)
          return { error: null }
        },
      }),
    },
  }
}

describe('DELETE /api/ai-images/[id]', () => {
  const previous = process.env.NEXT_PUBLIC_SUPABASE_URL

  beforeEach(() => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://proj.supabase.co'
    state.image = null
    state.siblings = []
    state.removed = []
    state.softDeletedId = null
    state.scrubUpdates = []
    state.metadataDeletes = []
    state.fetchError = null
    state.deleteError = null
    mockCreateServiceClient.mockReset()
    mockCreateServiceClient.mockImplementation(async () => serviceClient())
  })

  afterEach(() => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = previous
  })

  it('removes via storage_path, soft-deletes, scrubs sibling refs, and clears metadata', async () => {
    state.image = {
      id: SOURCE_ID,
      publisher_id: USER_ID,
      image_url: PUBLIC,
      storage_path: PATH,
    }
    state.siblings = [
      { id: CHILD_ID, reference_image_url: JSON.stringify([PUBLIC, OTHER_REF]) },
      { id: 'unrelated', reference_image_url: JSON.stringify([OTHER_REF]) },
    ]

    const response = await DELETE(
      new NextRequest(`http://localhost/api/ai-images/${SOURCE_ID}`, { method: 'DELETE' }),
      { params: Promise.resolve({ id: SOURCE_ID }) },
    )

    expect(response.status).toBe(200)
    expect(state.removed).toEqual([PATH, `${PATH}.thumb.webp`])
    expect(state.softDeletedId).toBe(SOURCE_ID)
    expect(state.scrubUpdates).toEqual([
      { id: CHILD_ID, reference_image_url: JSON.stringify([OTHER_REF]) },
    ])
    expect(state.metadataDeletes).toEqual([{
      publisher_id: USER_ID,
      media_type: 'image',
      generation_id: SOURCE_ID,
    }])
  })

  it('nulls sibling reference_image_url when it only pointed at the deleted object', async () => {
    state.image = {
      id: SOURCE_ID,
      publisher_id: USER_ID,
      image_url: PUBLIC,
      storage_path: PATH,
    }
    state.siblings = [
      { id: CHILD_ID, reference_image_url: JSON.stringify([PUBLIC]) },
    ]

    const response = await DELETE(
      new NextRequest(`http://localhost/api/ai-images/${SOURCE_ID}`, { method: 'DELETE' }),
      { params: Promise.resolve({ id: SOURCE_ID }) },
    )

    expect(response.status).toBe(200)
    expect(state.scrubUpdates).toEqual([
      { id: CHILD_ID, reference_image_url: null },
    ])
  })

  it('falls back to image_url path when storage_path is missing', async () => {
    state.image = {
      id: SOURCE_ID,
      publisher_id: USER_ID,
      image_url: PUBLIC,
      storage_path: null,
    }
    state.siblings = []

    const response = await DELETE(
      new NextRequest(`http://localhost/api/ai-images/${SOURCE_ID}`, { method: 'DELETE' }),
      { params: Promise.resolve({ id: SOURCE_ID }) },
    )

    expect(response.status).toBe(200)
    expect(state.removed).toEqual([PATH, `${PATH}.thumb.webp`])
    expect(state.softDeletedId).toBe(SOURCE_ID)
  })

  it('returns 404 when the image is already soft-deleted / missing', async () => {
    state.image = null

    const response = await DELETE(
      new NextRequest(`http://localhost/api/ai-images/${SOURCE_ID}`, { method: 'DELETE' }),
      { params: Promise.resolve({ id: SOURCE_ID }) },
    )

    expect(response.status).toBe(404)
    expect(state.removed).toEqual([])
    expect(state.softDeletedId).toBeNull()
  })
})
