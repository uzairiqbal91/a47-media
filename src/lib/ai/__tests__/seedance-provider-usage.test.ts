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

  it('returns strict total tokens for Seedance 2.5 while preserving completion tokens', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({
      id: 'task-2',
      status: 'succeeded',
      content: { video_url: 'https://example.test/video.mp4' },
      usage: { completion_tokens: 90_000, total_tokens: 100_000 },
    }), { status: 200 })))

    await expect(pollSeedanceJob('task-2', 'test-key')).resolves.toMatchObject({
      completionTokens: 90_000,
      totalTokens: 100_000,
    })
  })

  it('rejects malformed total tokens without dropping valid completion tokens', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({
      id: 'task-3',
      status: 'succeeded',
      content: { video_url: 'https://example.test/video.mp4' },
      usage: { completion_tokens: 90_000, total_tokens: '100000' },
    }), { status: 200 })))

    await expect(pollSeedanceJob('task-3', 'test-key')).resolves.toMatchObject({
      completionTokens: 90_000,
      totalTokens: undefined,
    })
  })
})
