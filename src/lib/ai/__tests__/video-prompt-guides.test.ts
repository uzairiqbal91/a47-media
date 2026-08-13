import { describe, expect, it } from 'vitest'
import { getVideoPromptGuideUrl } from '@/lib/ai/video-prompt-guides'

describe('video prompt guides', () => {
  it('routes Seedance 2.5 to its dedicated guide', () => {
    expect(getVideoPromptGuideUrl('seedance-2-5')).toBe(
      'https://console.byteplus.com/ark/region:ap-southeast-1/docs/ModelArk/2607689',
    )
  })

  it('keeps Seedance 2.0 variants on the official series guide', () => {
    expect(getVideoPromptGuideUrl('seedance-2-0')).toBe('https://docs.byteplus.com/en/docs/ModelArk/2222480')
    expect(getVideoPromptGuideUrl('seedance-2-0-fast')).toBe('https://docs.byteplus.com/en/docs/ModelArk/2222480')
  })
})
