import { afterEach, describe, expect, it, vi } from 'vitest'
import { pollSeedanceJob } from '@/lib/ai/ai-video-providers'

describe('pollSeedanceJob usage', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('returns BytePlus completion tokens for successful reconciliation', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({
      id: 'task-1',
      status: 'succeeded',
      content: { video_url: 'https://example.test/video.mp4' },
      usage: { completion_tokens: 454_500 },
    }), { status: 200 })))

    await expect(pollSeedanceJob('task-1', 'test-key')).resolves.toMatchObject({
      status: 'succeeded',
      completionTokens: 454_500,
    })
  })
})
