import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

import { BROLL_STYLE_DIRECTIVE, type BrollShot, type ReelSegment, type ReelSpec } from '@/lib/ai/reel/reel-models'

// --- Mock the DISCOVERED reuse boundaries only ---------------------------------
// Keyframe generation (Story Studio image path). Fully mocked so we don't load
// sharp / OpenRouter and so we can assert the keyframe prompt shape.
vi.mock('@/lib/story-studio/generate-image', () => ({
  generateStoryImage: vi.fn(),
}))

// BytePlus (Seedance 2.0) submit. Keep everything else real.
vi.mock('@/lib/ai/ai-video-providers', async (importActual) => {
  const actual = await importActual<typeof import('@/lib/ai/ai-video-providers')>()
  return { ...actual, submitSeedance2Job: vi.fn() }
})

// DashScope (HappyHorse) submit. Keep buildWanInput/buildWanOptions real.
vi.mock('@/lib/ai/dashscope-video-provider', async (importActual) => {
  const actual = await importActual<typeof import('@/lib/ai/dashscope-video-provider')>()
  return { ...actual, submitWanJob: vi.fn() }
})

// Refund path (idempotent, p_video_gen_id).
vi.mock('@/lib/credits/refund-video-credits', () => ({
  refundVideoCredits: vi.fn().mockResolvedValue(true),
}))

import { generateStoryImage } from '@/lib/story-studio/generate-image'
import { submitSeedance2Job } from '@/lib/ai/ai-video-providers'
import { submitWanJob } from '@/lib/ai/dashscope-video-provider'
import { refundVideoCredits } from '@/lib/credits/refund-video-credits'
import { generateReelBroll } from '@/lib/ai/reel/generate-broll'

const mockGenerateStoryImage = vi.mocked(generateStoryImage)
const mockSubmitSeedance2 = vi.mocked(submitSeedance2Job)
const mockSubmitWan = vi.mocked(submitWanJob)
const mockRefund = vi.mocked(refundVideoCredits)

// --- Fake service client -------------------------------------------------------
// Chainable enough for: from().insert().select().single(), from().update().eq(),
// and rpc('deduct_credits', ...). Hands out a unique clip id per insert.
let clipCounter = 0
const rpcMock = vi.fn().mockResolvedValue({ error: null })

function makeServiceClient(): SupabaseClient {
  const client = {
    from: vi.fn(() => ({
      insert: vi.fn(() => ({
        select: vi.fn(() => ({
          single: vi.fn(async () => ({ data: { id: `clip-${++clipCounter}` }, error: null })),
        })),
      })),
      update: vi.fn(() => ({
        eq: vi.fn(async () => ({ error: null })),
      })),
    })),
    rpc: rpcMock,
  }
  return client as unknown as SupabaseClient
}

// --- Fixtures ------------------------------------------------------------------
function brollSegment(shot: BrollShot, startSec: number, endSec: number): ReelSegment {
  return {
    kind: 'broll',
    vinRole: 'credibility',
    startSec,
    endSec,
    brollShot: shot,
    captionText: 'caption',
  }
}

// Neutral (non-face) b-roll shots — route to Seedance 2.0.
const NEUTRAL_SHOTS: BrollShot[] = [
  { prompt: 'A dashboard on a clean desk reading 2.5 hours saved', shotSize: 'ECU', angle: 'eye', shotType: 'insert', movement: 'static' },
  { prompt: 'A tidy workspace with a laptop and coffee', shotSize: 'MS', angle: 'high', shotType: 'cutaway', movement: 'pan' },
  { prompt: 'A wide modern office lobby at golden hour', shotSize: 'LS', angle: 'eye', shotType: 'establishing', movement: 'dolly' },
  { prompt: 'A calendar app clearing four tasks in sequence', shotSize: 'CS', angle: 'eye', shotType: 'insert', movement: 'push-in' },
]

// A face-bearing shot (cameo) — must route to HappyHorse.
const FACE_SHOT: BrollShot = {
  prompt: 'A founder speaking to camera on a clean neutral set',
  shotSize: 'MS',
  angle: 'eye',
  shotType: 'cameo',
  movement: 'push-in',
}

function specFrom(shots: BrollShot[], reelFormat: ReelSpec['reelFormat'] = 'ugc_ad'): ReelSpec {
  return {
    reelFormat,
    segments: shots.map((shot, i) => brollSegment(shot, i * 5, i * 5 + 5)),
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  clipCounter = 0
  rpcMock.mockResolvedValue({ error: null })
  mockGenerateStoryImage.mockImplementation(async ({ prompt }) => ({
    rowId: `img-${prompt.length}`,
    imageUrl: 'https://supabase.example/storage/v1/object/public/ai-generated-images/user/kf.png',
    storagePath: 'user/kf.png',
  }))
  mockSubmitSeedance2.mockResolvedValue('seedance-task-id')
  mockSubmitWan.mockResolvedValue('wan-task-id')
})

describe('generateReelBroll', () => {
  it('generates a keyframe + a 9:16 clip for each of 4 b-roll segments and returns 4 ids', async () => {
    const result = await generateReelBroll({
      reelSpec: specFrom(NEUTRAL_SHOTS),
      publisherId: 'pub-1',
      serviceClient: makeServiceClient(),
    })

    expect(result.brollGenerationIds).toHaveLength(4)
    expect(result.warnings).toHaveLength(0)
    expect(mockGenerateStoryImage).toHaveBeenCalledTimes(4)
    expect(mockSubmitSeedance2).toHaveBeenCalledTimes(4)

    // Every clip submitted at ratio 9:16 (DashScope/BytePlus default 16:9 otherwise).
    for (const call of mockSubmitSeedance2.mock.calls) {
      const options = call[2] as { ratio: string; duration: number }
      expect(options.ratio).toBe('9:16')
      expect(options.duration).toBeGreaterThanOrEqual(4)
      expect(options.duration).toBeLessThanOrEqual(15)
    }
  })

  it('injects BROLL_STYLE_DIRECTIVE + shot size/angle/type into every keyframe prompt', async () => {
    await generateReelBroll({
      reelSpec: specFrom(NEUTRAL_SHOTS),
      publisherId: 'pub-1',
      serviceClient: makeServiceClient(),
    })

    expect(mockGenerateStoryImage).toHaveBeenCalledTimes(4)
    mockGenerateStoryImage.mock.calls.forEach((call, i) => {
      const prompt = call[0].prompt
      const shot = NEUTRAL_SHOTS[i]
      expect(prompt).toContain(BROLL_STYLE_DIRECTIVE)
      expect(prompt).toContain(shot.shotSize)
      expect(prompt).toContain(shot.angle)
      expect(prompt).toContain(shot.shotType)
      expect(prompt).toContain(shot.prompt)
    })
  })

  it('does NOT retry a moderation failure — refunds, warns, and continues the batch', async () => {
    // 1st clip succeeds, 2nd clip fails moderation (must not retry).
    mockSubmitSeedance2
      .mockResolvedValueOnce('ok-task')
      .mockRejectedValue(new Error('DataInspectionFailed: content flagged by moderation'))

    const result = await generateReelBroll({
      reelSpec: specFrom([NEUTRAL_SHOTS[0], NEUTRAL_SHOTS[1]]),
      publisherId: 'pub-1',
      serviceClient: makeServiceClient(),
    })

    // 2 clips, 2 submit calls total → the failing clip was NOT retried (retry would be 4).
    expect(mockSubmitSeedance2).toHaveBeenCalledTimes(2)
    // Positional invariant: ONE slot per b-roll segment, in order — the failed submit records
    // `null` in its slot (NOT compacted out), so downstream index↔segment mapping stays exact.
    expect(result.brollGenerationIds).toHaveLength(2)
    expect(result.brollGenerationIds[0]).toEqual(expect.any(String))
    expect(result.brollGenerationIds[1]).toBeNull() // 2nd clip failed submit → null slot, not dropped
    expect(result.warnings).toHaveLength(1)
    expect(result.warnings[0]).toMatch(/moderation/i)
    expect(mockRefund).toHaveBeenCalledTimes(1) // failed clip refunded
  })

  it('retries a transient failure', async () => {
    mockSubmitSeedance2
      .mockRejectedValueOnce(new Error('InvalidParameter: transient hiccup'))
      .mockResolvedValue('recovered-task')

    const result = await generateReelBroll({
      reelSpec: specFrom([NEUTRAL_SHOTS[0]]),
      publisherId: 'pub-1',
      serviceClient: makeServiceClient(),
    })

    expect(mockSubmitSeedance2).toHaveBeenCalledTimes(2) // one retry
    expect(result.brollGenerationIds).toHaveLength(1)
    expect(result.warnings).toHaveLength(0)
    expect(mockRefund).not.toHaveBeenCalled()
  })

  it('animates a supplied product image (no keyframe gen) and submits it as the clip first frame', async () => {
    const PRODUCT_URL = 'https://supabase.example/storage/v1/object/public/ai-generated-images/reel-products/u1/p.jpg'

    const result = await generateReelBroll({
      reelSpec: specFrom([NEUTRAL_SHOTS[0], NEUTRAL_SHOTS[1]]),
      publisherId: 'pub-1',
      productImageUrl: PRODUCT_URL,
      serviceClient: makeServiceClient(),
    })

    // No text keyframe generated (skips GPT Image 2 + its credit / 429 exposure).
    expect(mockGenerateStoryImage).not.toHaveBeenCalled()
    expect(result.brollGenerationIds).toHaveLength(2)
    expect(result.warnings).toHaveLength(0)
    expect(mockSubmitSeedance2).toHaveBeenCalledTimes(2)

    for (const call of mockSubmitSeedance2.mock.calls) {
      // The product image rides as the clip's first frame (i2v animate-the-image).
      const options = call[2] as { ratio: string; references: Array<{ url: string; role: string }> }
      expect(options.ratio).toBe('9:16')
      const firstFrame = options.references.find((r) => r.role === 'first_frame')
      expect(firstFrame?.url).toBe(PRODUCT_URL)
      // The provider prompt carries the motion direction (shot prompt + "Animate ...").
      const prompt = call[1] as string
      expect(prompt).toMatch(/Animate the product/i)
    }
  })

  it('falls back to a generated keyframe when no product image is supplied', async () => {
    await generateReelBroll({
      reelSpec: specFrom([NEUTRAL_SHOTS[0]]),
      publisherId: 'pub-1',
      serviceClient: makeServiceClient(),
    })

    // Current behavior unchanged: one keyframe generated per b-roll segment.
    expect(mockGenerateStoryImage).toHaveBeenCalledTimes(1)
  })

  it('routes a face-bearing shot to HappyHorse (DashScope), not Seedance', async () => {
    const result = await generateReelBroll({
      reelSpec: specFrom([FACE_SHOT]),
      publisherId: 'pub-1',
      serviceClient: makeServiceClient(),
    })

    expect(result.brollGenerationIds).toHaveLength(1)
    expect(mockSubmitWan).toHaveBeenCalledTimes(1)
    expect(mockSubmitSeedance2).not.toHaveBeenCalled()

    const [model, , options] = mockSubmitWan.mock.calls[0]
    expect(model).toBe('happyhorse-1.0-r2v')
    expect((options as { ratio?: string }).ratio).toBe('9:16')
  })
})
