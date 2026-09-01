import { describe, expect, it } from 'vitest'
import type { AiImageGeneration } from './ai-image-models'
import { mergeAiImageMetadata } from './ai-image-metadata'

const image = (id: string): AiImageGeneration => ({
  id,
  publisher_id: 'publisher-1',
  prompt: `Prompt ${id}`,
  size: '2K',
  status: 'completed',
  created_at: '2026-09-01T00:00:00.000Z',
  updated_at: '2026-09-01T00:00:00.000Z',
})

describe('mergeAiImageMetadata', () => {
  it('adds matching library titles and favourites without dropping images', () => {
    expect(mergeAiImageMetadata([image('one'), image('two')], [
      { generation_id: 'two', display_name: 'Renamed image', is_favorite: true },
    ])).toEqual([
      image('one'),
      { ...image('two'), display_name: 'Renamed image', is_favorite: true },
    ])
  })
})
