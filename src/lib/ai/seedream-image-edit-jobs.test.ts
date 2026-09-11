import type { SupabaseClient } from '@supabase/supabase-js'
import { describe, expect, it, vi } from 'vitest'

import { listAiImageSeedreamEdits } from './seedream-image-edit-jobs'

function editsQuery(data: unknown[]) {
  const query: Record<string, ReturnType<typeof vi.fn>> = {}
  query.select = vi.fn(() => query)
  query.eq = vi.fn(() => query)
  query.order = vi.fn(() => query)
  query.limit = vi.fn(async () => ({ data, error: null }))
  return query
}

function imagesQuery(data: unknown[]) {
  const query: Record<string, ReturnType<typeof vi.fn>> = {}
  query.select = vi.fn(() => query)
  query.eq = vi.fn(() => query)
  query.in = vi.fn(() => query)
  query.is = vi.fn(async () => ({ data, error: null }))
  return query
}

describe('listAiImageSeedreamEdits', () => {
  it('attaches the exact owned result image without depending on the gallery window', async () => {
    const editRows = [{
      id: 'edit-1',
      status: 'ready',
      result_image_generation_id: 'result-1',
    }]
    const resultRows = [{
      id: 'result-1',
      image_url: 'https://media.example/result.png',
    }]
    const edits = editsQuery(editRows)
    const images = imagesQuery(resultRows)
    const client = {
      from: vi.fn((table: string) => table === 'seedream_image_edits' ? edits : images),
    } as unknown as SupabaseClient

    const result = await listAiImageSeedreamEdits(client, 'source-1', 'publisher-1')

    expect(images.select).toHaveBeenCalledWith('id,image_url')
    expect(images.eq).toHaveBeenCalledWith('publisher_id', 'publisher-1')
    expect(images.in).toHaveBeenCalledWith('id', ['result-1'])
    expect(result[0]).toMatchObject({
      id: 'edit-1',
      result_image: resultRows[0],
    })
  })

  it('does not query image results when no edit has a result id', async () => {
    const edits = editsQuery([{ id: 'edit-1', status: 'processing', result_image_generation_id: null }])
    const from = vi.fn(() => edits)
    const client = { from } as unknown as SupabaseClient

    const result = await listAiImageSeedreamEdits(client, 'source-1', 'publisher-1')

    expect(from).toHaveBeenCalledTimes(1)
    expect(result[0]).toMatchObject({ result_image: null })
  })
})
