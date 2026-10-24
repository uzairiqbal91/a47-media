import { describe, expect, it } from 'vitest'
import { lumaPromptRefused } from '@/lib/ai/luma-reframe'

// fal's 422 body for a refused prompt, as recorded on 2026-10-20 (input trimmed).
const refusedDetail = JSON.stringify([
  {
    loc: ['body', 'prompt'],
    msg: 'The content could not be processed because it contained material flagged by a content checker.',
    type: 'content_policy_violation',
    url: 'https://docs.fal.ai/errors#content_policy_violation',
    input: { prompt: 'Extend the scene left and right…', aspect_ratio: '16:9', resolution: '720p' },
  },
])

describe('lumaPromptRefused', () => {
  it('is true for the result-read detail (the job was refused after it queued)', () => {
    expect(lumaPromptRefused(refusedDetail)).toBe(true)
  })

  it('is true for a refused submit, whose message is cut at 240 characters', () => {
    expect(lumaPromptRefused(`FAL submit failed: HTTP 422 ${refusedDetail}`.slice(0, 240))).toBe(true)
  })

  it('is false when the refusal does not name the prompt', () => {
    expect(lumaPromptRefused('content_policy_violation')).toBe(false)
    expect(lumaPromptRefused(refusedDetail.replace('"prompt"]', '"video_url"]'))).toBe(false)
  })

  it('is false for a prompt error that is not a content refusal', () => {
    expect(lumaPromptRefused(refusedDetail.replace('content_policy_violation"', 'string_too_long"'))).toBe(false)
  })
})
