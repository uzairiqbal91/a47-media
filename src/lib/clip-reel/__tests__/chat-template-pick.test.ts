// @vitest-environment node
import { describe, expect, it } from 'vitest'

import { pickTemplateByName } from '../prepare-reel'
import { reelTemplatePreset } from '../reel-template-presets'
import { videoPreset } from '../video-kit-presets'

describe('the reel template a chat request names (review of ENG-1856)', () => {
  const template = reelTemplatePreset('full_title')!.kit
  const rows = [
    { id: 'look', name: 'News', kit: videoPreset('evolving_reel') },
    { id: 'short', name: 'Breaking', kit: template },
    { id: 'long', name: 'Breaking News', kit: template },
    { id: 'carousel', name: 'Breaking News carousel', kit: videoPreset('cream_editorial') },
  ]
  it('is a reel template only: an exact name first, then the longest that matches', () => {
    expect(pickTemplateByName(rows, 'breaking news')).toBe('long')
    expect(pickTemplateByName(rows, 'breaking')).toBe('short')
    expect(pickTemplateByName(rows, 'news')).toBe('long')
    expect(pickTemplateByName(rows.slice(0, 1), 'news')).toBeNull()
  })
})
