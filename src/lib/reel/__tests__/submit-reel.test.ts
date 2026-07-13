import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

import type { ReelFormat, ReelSpec } from '@/lib/ai/reel/reel-models'

// --- Mock the reused boundaries only -------------------------------------------
vi.mock('@/lib/ai/reel/derive-reel-spec', () => ({ deriveReelSpec: vi.fn() }))
vi.mock('@/lib/ai/reel/generate-broll', () => ({ generateReelBroll: vi.fn() }))
vi.mock('@/lib/ai/avatar-submit', () => ({
  submitAvatarGeneration: vi.fn(),
}))
// ElevenLabs: a lightweight fake provider so faceless VO synthesizes without a network call.
vi.mock('@/lib/ai/elevenlabs-tts', () => ({
  ElevenLabsProvider: class {
    prepareText(text: string): string {
      return text
    }
    async synthesize(): Promise<ArrayBuffer> {
      return new ArrayBuffer(2048)
    }
  },
}))

import { deriveReelSpec } from '@/lib/ai/reel/derive-reel-spec'
import { generateReelBroll } from '@/lib/ai/reel/generate-broll'
import { submitAvatarGeneration } from '@/lib/ai/avatar-submit'
import {
  createReelPending,
  processReelGeneration,
  resolveReelStatus,
  ReelInFlightError,
  type BrollStatusRow,
  type ReelStatusRow,
} from '@/lib/reel/submit-reel'

const mockDerive = vi.mocked(deriveReelSpec)
const mockBroll = vi.mocked(generateReelBroll)
const mockAvatar = vi.mocked(submitAvatarGeneration)

// --- Fake service client -------------------------------------------------------
// Chainable enough for: from().insert().select().single(), from().update().eq(),
// from('video_voices').select().eq().eq().or().maybeSingle(), and storage upload.
interface FakeClient {
  client: SupabaseClient
  inserts: Record<string, unknown[]>
  updates: Array<{ table: string; payload: Record<string, unknown> }>
  uploads: Array<{ bucket: string; path: string }>
}

function makeServiceClient(): FakeClient {
  const inserts: Record<string, unknown[]> = {}
  const updates: Array<{ table: string; payload: Record<string, unknown> }> = []
  const uploads: Array<{ bucket: string; path: string }> = []
  let reelCounter = 0

  const client = {
    from(table: string) {
      return {
        insert(payload: Record<string, unknown>) {
          ;(inserts[table] ??= []).push(payload)
          const id = table === 'ugc_reels' ? `reel-${++reelCounter}` : `${table}-1`
          return {
            select: () => ({ single: async () => ({ data: { id }, error: null }) }),
          }
        },
        update(payload: Record<string, unknown>) {
          updates.push({ table, payload })
          return { eq: () => Promise.resolve({ error: null }) }
        },
        select() {
          const chain = {
            eq: () => chain,
            or: () => chain,
            maybeSingle: async () => ({
              data: table === 'video_voices' ? { elevenlabs_voice_id: 'el-voice-1' } : null,
              error: null,
            }),
          }
          return chain
        },
      }
    },
    storage: {
      from(bucket: string) {
        return {
          upload: async (path: string) => {
            uploads.push({ bucket, path })
            return { data: { path }, error: null }
          },
        }
      },
    },
  }

  return { client: client as unknown as SupabaseClient, inserts, updates, uploads }
}

// --- Fixtures ------------------------------------------------------------------
function specWith(brollCount: number, reelFormat: ReelFormat = 'ugc_ad'): ReelSpec {
  const segments: ReelSpec['segments'] = [
    { kind: 'aroll', vinRole: 'open_loop', startSec: 0, endSec: 3, captionText: 'hook' },
  ]
  for (let i = 0; i < brollCount; i++) {
    segments.push({
      kind: 'broll',
      vinRole: 'credibility',
      startSec: 3 + i * 4,
      endSec: 7 + i * 4,
      captionText: `beat ${i}`,
      brollShot: { prompt: `shot ${i}`, shotSize: 'MS', angle: 'eye', shotType: 'insert', movement: 'static' },
    })
  }
  return { reelFormat, segments }
}

function baseSubmitInput(client: SupabaseClient, over: Partial<Parameters<typeof createReelPending>[0]> = {}) {
  return {
    userId: 'u1',
    reelFormat: 'ugc_ad' as ReelFormat,
    script: 'hello world',
    voiceSlug: 'vx',
    musicTrackId: null,
    avatarSource: 'preset' as const,
    presetId: 'p1',
    serviceClient: client,
    ...over,
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  mockDerive.mockResolvedValue(specWith(2))
  mockBroll.mockResolvedValue({ brollGenerationIds: ['clip-1', 'clip-2'], warnings: [] })
  mockAvatar.mockResolvedValue({ id: 'avatar-1', status: 'processing' })
})

describe('createReelPending', () => {
  it('inserts the pending reel row and returns the id (no derive/avatar/b-roll)', async () => {
    const svc = makeServiceClient()
    const result = await createReelPending(baseSubmitInput(svc.client))

    expect(result.id).toBe('reel-1')
    expect(svc.inserts.ugc_reels).toHaveLength(1)
    // The fast path does NO heavy work.
    expect(mockDerive).not.toHaveBeenCalled()
    expect(mockAvatar).not.toHaveBeenCalled()
    expect(mockBroll).not.toHaveBeenCalled()

    // Release the guard so later tests aren't blocked by this user.
    await processReelGeneration(result.id, baseSubmitInput(svc.client))
  })

  it('stores product_image_url on the inserted row when supplied', async () => {
    const svc = makeServiceClient()
    const PRODUCT_URL = 'https://cdn.example/reel-products/u1/p.jpg'
    const result = await createReelPending(baseSubmitInput(svc.client, { productImageUrl: PRODUCT_URL }))

    const row = svc.inserts.ugc_reels[0] as { product_image_url?: string }
    expect(row.product_image_url).toBe(PRODUCT_URL)

    // Release the guard for later tests.
    await processReelGeneration(result.id, baseSubmitInput(svc.client, { productImageUrl: PRODUCT_URL }))
  })

  it('rejects a concurrent second submit for the same user (no double insert)', async () => {
    const svc1 = makeServiceClient()
    const svc2 = makeServiceClient()

    // First claim holds the in-flight guard (processReelGeneration not yet called).
    const first = await createReelPending(baseSubmitInput(svc1.client))
    expect(first.id).toBe('reel-1')

    // Second concurrent submit for the same user rejects and never inserts a row.
    await expect(createReelPending(baseSubmitInput(svc2.client))).rejects.toBeInstanceOf(ReelInFlightError)
    expect(svc2.inserts.ugc_reels).toBeUndefined()

    // Releasing the first job clears the guard; a subsequent submit succeeds again.
    await processReelGeneration(first.id, baseSubmitInput(svc1.client))
    const third = await createReelPending(baseSubmitInput(svc1.client))
    expect(third.id).toMatch(/^reel-/)
    expect(svc1.inserts.ugc_reels).toHaveLength(2)
    await processReelGeneration(third.id, baseSubmitInput(svc1.client))
  })
})

describe('processReelGeneration — ugc_ad', () => {
  it('stores the spec, submits the avatar once, kicks off b-roll, flips to generating_assets', async () => {
    const svc = makeServiceClient()
    await processReelGeneration('reel-1', baseSubmitInput(svc.client))

    expect(mockDerive).toHaveBeenCalledTimes(1)
    expect(mockAvatar).toHaveBeenCalledTimes(1)
    expect(mockBroll).toHaveBeenCalledTimes(1)

    // spec stored
    expect(svc.updates.some((u) => 'reel_spec' in u.payload)).toBe(true)
    // avatar_generation_id stored from the submit result
    expect(svc.updates.some((u) => u.payload.avatar_generation_id === 'avatar-1')).toBe(true)
    // b-roll ids + generating_assets flip
    const finalUpdate = svc.updates.find((u) => u.payload.status === 'generating_assets')
    expect(finalUpdate).toBeTruthy()
    expect(finalUpdate?.payload.broll_generation_ids).toEqual(['clip-1', 'clip-2'])
    // no failure marked, no voiceover path for ugc_ad
    expect(svc.updates.some((u) => u.payload.status === 'failed')).toBe(false)
    expect(svc.uploads).toHaveLength(0)
    expect(svc.updates.some((u) => 'voice_audio_path' in u.payload)).toBe(false)
  })

  it('threads product_image_url into generateReelBroll', async () => {
    const svc = makeServiceClient()
    const PRODUCT_URL = 'https://cdn.example/reel-products/u1/p.jpg'
    await processReelGeneration('reel-1', baseSubmitInput(svc.client, { productImageUrl: PRODUCT_URL }))

    expect(mockBroll).toHaveBeenCalledTimes(1)
    expect(mockBroll.mock.calls[0][0].productImageUrl).toBe(PRODUCT_URL)
  })

  it('passes undefined product_image_url through when none supplied (keyframe path)', async () => {
    const svc = makeServiceClient()
    await processReelGeneration('reel-1', baseSubmitInput(svc.client))

    expect(mockBroll.mock.calls[0][0].productImageUrl).toBeUndefined()
  })
})

describe('processReelGeneration — faceless', () => {
  it('synthesizes + uploads a VO WAV, stores voice_audio_path, never submits an avatar', async () => {
    mockDerive.mockResolvedValue(specWith(2, 'faceless'))
    const svc = makeServiceClient()

    await processReelGeneration(
      'reel-1',
      baseSubmitInput(svc.client, { reelFormat: 'faceless', avatarSource: undefined, presetId: undefined }),
    )

    expect(mockAvatar).not.toHaveBeenCalled()

    // WAV uploaded to ai_videos at the reel-vo path
    expect(svc.uploads).toHaveLength(1)
    expect(svc.uploads[0].bucket).toBe('ai_videos')
    expect(svc.uploads[0].path).toBe('u1/reel-vo/reel-1.wav')

    // voice_audio_path stored; avatar_generation_id never written
    expect(svc.updates.some((u) => u.payload.voice_audio_path === 'u1/reel-vo/reel-1.wav')).toBe(true)
    expect(svc.updates.some((u) => 'avatar_generation_id' in u.payload)).toBe(false)

    expect(mockBroll).toHaveBeenCalledTimes(1)
  })
})

describe('processReelGeneration — failure handling', () => {
  it('marks the row failed and does NOT rethrow when the heavy work throws', async () => {
    mockDerive.mockRejectedValueOnce(new Error('derive blew up'))
    const svc = makeServiceClient()

    // Must not reject — nothing awaits the background job.
    await expect(processReelGeneration('reel-1', baseSubmitInput(svc.client))).resolves.toBeUndefined()

    const failedUpdate = svc.updates.find((u) => u.payload.status === 'failed')
    expect(failedUpdate).toBeTruthy()
    expect(failedUpdate?.payload.error_message).toBe('derive blew up')
    // No b-roll kicked off after the failure.
    expect(mockBroll).not.toHaveBeenCalled()
  })

  it('releases the in-flight guard in finally (a later submit for the same user succeeds)', async () => {
    mockDerive.mockRejectedValueOnce(new Error('boom'))
    const svc = makeServiceClient()

    // Claim the guard, then run a failing job — the finally must release it.
    const first = await createReelPending(baseSubmitInput(svc.client))
    await processReelGeneration(first.id, baseSubmitInput(svc.client))

    // Guard cleared → a fresh submit for the same user is allowed.
    const second = await createReelPending(baseSubmitInput(svc.client))
    expect(second.id).toMatch(/^reel-/)
    await processReelGeneration(second.id, baseSubmitInput(svc.client))
  })
})

// --- resolveReelStatus (pure) --------------------------------------------------
function reelRow(over: Partial<ReelStatusRow> = {}): ReelStatusRow {
  return {
    status: 'generating_assets',
    reel_format: 'ugc_ad',
    reel_spec: specWith(2),
    voice_audio_path: null,
    warnings: [],
    ...over,
  }
}

const READY_AVATAR = { status: 'completed', reupload_status: 'completed', video_url: 'https://cdn/presenter.mp4' }

function broll(id: string, over: Partial<BrollStatusRow> = {}): BrollStatusRow {
  return { id, status: 'completed', reupload_status: 'completed', video_url: `https://cdn/${id}.mp4`, ...over }
}

describe('resolveReelStatus', () => {
  it('is generating_assets while a b-roll clip is still pending', async () => {
    const resolved = resolveReelStatus({
      reel: reelRow(),
      avatarRow: READY_AVATAR,
      brollRows: [broll('clip-1'), broll('clip-2', { status: 'processing', reupload_status: null })],
      brollGenerationIds: ['clip-1', 'clip-2'],
    })
    expect(resolved.status).toBe('generating_assets')
  })

  it('is generating_assets when the presenter is completed but not yet reuploaded', async () => {
    const resolved = resolveReelStatus({
      reel: reelRow(),
      avatarRow: { status: 'completed', reupload_status: 'pending', video_url: 'https://cdn/p.mp4' },
      brollRows: [broll('clip-1'), broll('clip-2')],
      brollGenerationIds: ['clip-1', 'clip-2'],
    })
    expect(resolved.status).toBe('generating_assets')
  })

  it('is ready only when the presenter (completed + reuploaded) and every b-roll clip are terminal+reuploaded', async () => {
    const resolved = resolveReelStatus({
      reel: reelRow(),
      avatarRow: READY_AVATAR,
      brollRows: [broll('clip-1'), broll('clip-2')],
      brollGenerationIds: ['clip-1', 'clip-2'],
    })
    expect(resolved.status).toBe('ready')
    expect(resolved.presenterUrl).toBe('https://cdn/presenter.mp4')
    expect(resolved.brollUrls).toEqual(['https://cdn/clip-1.mp4', 'https://cdn/clip-2.mp4'])
    expect(resolved.warnings).toHaveLength(0)
    // No failures → spec unchanged (both b-roll segments retained).
    expect(resolved.adjustedSpec?.segments.filter((s) => s.kind === 'broll')).toHaveLength(2)
  })

  it('reaches ready with a warning and DROPS the failed b-roll span (ugc_ad → A-roll)', async () => {
    const resolved = resolveReelStatus({
      reel: reelRow(),
      avatarRow: READY_AVATAR,
      brollRows: [broll('clip-1'), broll('clip-2', { status: 'failed', reupload_status: null, video_url: null })],
      brollGenerationIds: ['clip-1', 'clip-2'],
    })
    expect(resolved.status).toBe('ready')
    expect(resolved.warnings).toHaveLength(1)
    expect(resolved.warnings[0]).toMatch(/A-roll/i)
    // The 2nd b-roll span is dropped from the returned timeline.
    expect(resolved.adjustedSpec?.segments.filter((s) => s.kind === 'broll')).toHaveLength(1)
    // Only the surviving clip's url is returned.
    expect(resolved.brollUrls).toEqual(['https://cdn/clip-1.mp4'])
  })

  it('treats a null slot (submit-failed clip) as terminal-failed at the RIGHT segment, not pending', async () => {
    // The 2nd b-roll segment failed to SUBMIT → its slot is null (no gen row). It must not block
    // ready, and applyBrollFallback must drop THIS segment (index 1), not shift onto another span.
    const resolved = resolveReelStatus({
      reel: reelRow(),
      avatarRow: READY_AVATAR,
      brollRows: [broll('clip-1')], // only the 1st segment ever produced a clip row
      brollGenerationIds: ['clip-1', null],
    })
    expect(resolved.status).toBe('ready') // null slot is terminal, never 'pending'
    expect(resolved.brollClips.map((c) => c.state)).toEqual(['ready', 'failed'])
    expect(resolved.warnings.some((w) => /A-roll/i.test(w))).toBe(true)
    // The failed (2nd) span is the one dropped — alignment held.
    expect(resolved.adjustedSpec?.segments.filter((s) => s.kind === 'broll')).toHaveLength(1)
    expect(resolved.brollUrls).toEqual(['https://cdn/clip-1.mp4'])
  })

  it('does NOT block ready on a leading null slot — the failed span drops, later clip survives (faceless holds)', async () => {
    // A submit failure at the FIRST b-roll segment (index 0) must not shift the surviving clip
    // onto the wrong span. faceless KEEPS the segment (hold-frame) rather than dropping it.
    const resolved = resolveReelStatus({
      reel: reelRow({ reel_format: 'faceless', voice_audio_path: 'u/vo.wav' }),
      avatarRow: null,
      brollRows: [broll('clip-2')],
      brollGenerationIds: [null, 'clip-2'],
    })
    expect(resolved.status).toBe('ready')
    expect(resolved.brollClips.map((c) => c.state)).toEqual(['failed', 'ready'])
    // faceless keeps both segments; the surviving clip stays aligned to the 2nd segment.
    expect(resolved.adjustedSpec?.segments.filter((s) => s.kind === 'broll')).toHaveLength(2)
    expect(resolved.warnings.some((w) => /previous frame/i.test(w))).toBe(true)
  })

  it('is failed when the presenter render failed', async () => {
    const resolved = resolveReelStatus({
      reel: reelRow(),
      avatarRow: { status: 'failed', reupload_status: null, video_url: null },
      brollRows: [broll('clip-1'), broll('clip-2')],
      brollGenerationIds: ['clip-1', 'clip-2'],
    })
    expect(resolved.status).toBe('failed')
  })

  it('faceless is ready once the VO exists and all b-roll are terminal', async () => {
    const resolved = resolveReelStatus({
      reel: reelRow({ reel_format: 'faceless', voice_audio_path: 'u1/reel-vo/reel-1.wav', reel_spec: specWith(2, 'faceless') }),
      avatarRow: null,
      brollRows: [broll('clip-1'), broll('clip-2')],
      brollGenerationIds: ['clip-1', 'clip-2'],
    })
    expect(resolved.status).toBe('ready')
  })

  it('does NOT flash ready while still deriving (VO done, b-roll not yet submitted)', async () => {
    // The real bug window: status is still 'deriving' (processReelGeneration mid-build), faceless VO
    // is done, and broll_generation_ids is the '{}' default → [] here. Without the status guard this
    // would wrongly resolve `ready` with no b-roll.
    const resolved = resolveReelStatus({
      reel: reelRow({ status: 'deriving', reel_format: 'faceless', voice_audio_path: 'u1/reel-vo/reel-1.wav', reel_spec: specWith(2, 'faceless') }),
      avatarRow: null,
      brollRows: [],
      brollGenerationIds: [],
    })
    expect(resolved.status).toBe('generating_assets')
    expect(resolved.expectedBrollCount).toBe(2)
  })

  it('exposes per-clip states for the progressive preview', async () => {
    const resolved = resolveReelStatus({
      reel: reelRow(),
      avatarRow: READY_AVATAR,
      brollRows: [broll('clip-1'), broll('clip-2', { status: 'processing', reupload_status: null, video_url: null })],
      brollGenerationIds: ['clip-1', 'clip-2'],
    })
    expect(resolved.brollClips).toEqual([
      { id: 'clip-1', state: 'ready', url: 'https://cdn/clip-1.mp4' },
      { id: 'clip-2', state: 'pending', url: null },
    ])
    expect(resolved.expectedBrollCount).toBe(2)
  })
})
