import { describe, expect, it } from 'vitest'
import { getVideoPromptGuideUrl } from '@/lib/ai/video-prompt-guides'

describe('video prompt guides', () => {
  it('routes Seedance 2.5 to the public 2.5 prompt guide', () => {
    expect(getVideoPromptGuideUrl('seedance-2-5')).toBe(
      'https://docs.byteplus.com/en/docs/ModelArk/2607689',
    )
    expect(getVideoPromptGuideUrl('seedance-2-5')).not.toContain('console.byteplus.com')
  })

  it('keeps Seedance 2.0 variants on the official series guide', () => {
    expect(getVideoPromptGuideUrl('seedance-2-0')).toBe('https://docs.byteplus.com/en/docs/ModelArk/2222480')
    expect(getVideoPromptGuideUrl('seedance-2-0-fast')).toBe('https://docs.byteplus.com/en/docs/ModelArk/2222480')
    expect(getVideoPromptGuideUrl('seedance-2-0-mini')).toBe('https://docs.byteplus.com/en/docs/ModelArk/2222480')
  })

  it('sends Kling Motion Control to its own endpoint doc and other Kling models to the video map', () => {
    expect(getVideoPromptGuideUrl('kling-3-0-motion')).toBe(
      'https://kling.ai/document-api/api/video/motion-control',
    )
    expect(getVideoPromptGuideUrl('kling-3-0')).toBe(
      'https://kling.ai/document-api/guides/capability-map/video',
    )
    expect(getVideoPromptGuideUrl('kling-3-0-omni')).toBe(
      'https://kling.ai/document-api/guides/capability-map/video',
    )
  })

  it('points Wan 3.0 at the shared Model Studio prompt guide', () => {
    expect(getVideoPromptGuideUrl('wan3.0-t2v')).toBe(
      'https://www.alibabacloud.com/help/en/model-studio/text-to-video-prompt',
    )
  })

  it('points MiniMax H3 Max and Reference at the matching official guide', () => {
    expect(getVideoPromptGuideUrl('minimax-h3-max')).toBe(
      'https://huggingface.co/MiniMaxAI/MiniMax-H3/blob/main/docs/VIDEO_PROMPT_WRITING_GUIDE_base_en.md',
    )
    expect(getVideoPromptGuideUrl('minimax-h3-max-reference')).toBe(
      'https://huggingface.co/MiniMaxAI/MiniMax-H3/blob/main/docs/VIDEO_PROMPT_WRITING_GUIDE_ref_en.md',
    )
  })

  it('has no confirmed prompt page for HappyHorse 1.1 or Gemini Omni Flash', () => {
    expect(getVideoPromptGuideUrl('happyhorse-1.1-t2v')).toBeNull()
    expect(getVideoPromptGuideUrl('gemini-omni-flash')).toBeNull()
  })
})
