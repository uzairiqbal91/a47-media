/**
 * Tests for the bucket-bridge path contract
 * (`src/lib/story-studio/bucket-bridge.ts`).
 *
 * Two things are pinned here:
 * 1. Input validation — stored paths are re-validated in this service-role
 *    path (user scoping, traversal, dest-name format), per the plan's
 *    "never trust stored URLs/paths" security requirement.
 * 2. The cross-module URL contract: bridged URLs must satisfy the
 *    `isValidFrameUrl` prefix in src/app/api/ai-videos/route.ts
 *    (`/storage/v1/object/public/ai_videos/{userId}/uploads/...`) — the
 *    video route is the consumer; if that validator tightens, this test
 *    is the tripwire.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { bridgeImage, BridgeError } from '@/lib/story-studio/bucket-bridge'
import type { SupabaseClient } from '@supabase/supabase-js'

const USER = '11111111-2222-3333-4444-555555555555'
const EPISODE = '99999999-8888-7777-6666-555555555555'

function mockClient(): SupabaseClient {
  const file = new Blob(['fake'], { type: 'image/png' })
  return {
    storage: {
      from: vi.fn().mockReturnValue({
        download: vi.fn().mockResolvedValue({ data: file, error: null }),
        upload: vi.fn().mockResolvedValue({ error: null }),
      }),
    },
  } as unknown as SupabaseClient
}

beforeEach(() => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://example.supabase.co'
})

describe('bridgeImage — path validation (never trust stored values)', () => {
  it('rejects a source path scoped to another user', async () => {
    await expect(
      bridgeImage(mockClient(), USER, 'other-user/abc.png', 'kf-a.png', EPISODE)
    ).rejects.toThrow(BridgeError)
  })

  it('rejects traversal in the source path', async () => {
    await expect(
      bridgeImage(mockClient(), USER, `${USER}/../victim/abc.png`, 'kf-a.png', EPISODE)
    ).rejects.toThrow(BridgeError)
  })

  it('rejects non-conforming destination names and episode ids', async () => {
    await expect(
      bridgeImage(mockClient(), USER, `${USER}/abc.png`, '../escape.png', EPISODE)
    ).rejects.toThrow(BridgeError)
    await expect(
      bridgeImage(mockClient(), USER, `${USER}/abc.png`, 'kf-a.png', 'not-a-uuid')
    ).rejects.toThrow(BridgeError)
  })
})

describe('bridgeImage — isValidFrameUrl contract', () => {
  it('produces URLs under ai_videos/{userId}/uploads/ (the video route allowlist prefix)', async () => {
    const url = await bridgeImage(mockClient(), USER, `${USER}/abc.png`, 'kf-a.png', EPISODE)
    expect(url).toBe(
      `https://example.supabase.co/storage/v1/object/public/ai_videos/${USER}/uploads/story/${EPISODE}/kf-a.png`
    )
    // the exact prefix isValidFrameUrl checks (route.ts) — keep in lockstep
    expect(url.startsWith(`https://example.supabase.co/storage/v1/object/public/ai_videos/${USER}/uploads/`)).toBe(true)
  })

  it('uploads with upsert (idempotent — credit-free retries must not die on the copy)', async () => {
    const client = mockClient()
    await bridgeImage(client, USER, `${USER}/abc.png`, 'kf-a.png', EPISODE)
    const uploadMock = (client.storage.from('ai_videos') as unknown as { upload: ReturnType<typeof vi.fn> }).upload
    expect(uploadMock).toHaveBeenCalledWith(
      expect.stringContaining('uploads/story/'),
      expect.anything(),
      expect.objectContaining({ upsert: true })
    )
  })
})
