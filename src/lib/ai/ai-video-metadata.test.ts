import { describe, expect, it } from 'vitest'
import type { AiVideoGeneration } from './ai-video-models'
import { videoModelDisplay } from './ai-video-models'
import { mergeAiVideoMetadata } from './ai-video-metadata'

const video = (id: string): AiVideoGeneration => ({
  id,
  publisher_id: 'publisher-1',
  prompt: 'A city at dawn',
  model: 'seedance-2-0',
  options: {},
  status: 'completed',
  credit_cost: 4,
  credits_refunded: false,
  storage_provider: 'supabase',
  created_at: '2026-09-01T00:00:00Z',
  updated_at: '2026-09-01T00:00:00Z',
})

describe('AI video preview metadata', () => {
  it('merges metadata only into its matching video generation', () => {
    expect(mergeAiVideoMetadata(
      [video('one'), video('two')],
      [{ generation_id: 'two', display_name: 'Campaign cut', is_favorite: true }],
    )).toEqual([
      video('one'),
      { ...video('two'), display_name: 'Campaign cut', is_favorite: true },
    ])
  })

  it('displays registered models with providers and historical models by label', () => {
    expect(videoModelDisplay('seedance-2-0')).toEqual({ label: 'Seedance 2.0', provider: 'byteplus' })
    expect(videoModelDisplay('wan-2-6-t2v')).toEqual({ label: 'Wan 2.6' })
    expect(videoModelDisplay('removed-model')).toBeNull()
  })
})
