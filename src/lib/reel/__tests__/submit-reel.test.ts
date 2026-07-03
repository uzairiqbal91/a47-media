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
  submitReelGeneration,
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

function baseSubmitInput(client: SupabaseClient, over: Partial<Parameters<typeof submitReelGeneration>[0]> = {}) {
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

describe('submitReelGeneration — ugc_ad', () => {
  it('inserts the reel row, stores the spec, submits the avatar once, kicks off b-roll, returns the id', async () => {
    const svc = makeServiceClient()
    const result = await submitReelGeneration(baseSubmitInput(svc.client))

    expect(result.id).toBe('reel-1')
    expect(svc.inserts.ugc_reels).toHaveLength(1)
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
    // no voiceover path for ugc_ad
    expect(svc.uploads).toHaveLength(0)
    expect(svc.updates.some((u) => 'voice_audio_path' in u.payload)).toBe(false)
  })
})

describe('submitReelGeneration — faceless', () => {
  it('synthesizes + uploads a VO WAV, stores voice_audio_path, never submits an avatar', async () => {
    mockDerive.mockResolvedValue(specWith(2, 'faceless'))
    const svc = makeServiceClient()

    const result = await submitReelGeneration(
      baseSubmitInput(svc.client, { reelFormat: 'faceless', avatarSource: undefined, presetId: undefined }),
    )

    expect(result.id).toBe('reel-1')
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

describe('submitReelGeneration — in-flight guard', () => {
  it('rejects a concurrent second submit for the same user (no double run)', async () => {
    // Hold the first run open at the derive step so it stays in-flight.
    let releaseDerive: (spec: ReelSpec) => void = () => {}
    mockDerive.mockImplementationOnce(
      () => new Promise<ReelSpec>((resolve) => { releaseDerive = resolve }),
    )

    const svc1 = makeServiceClient()
    const svc2 = makeServiceClient()

    const p1 = submitReelGeneration(baseSubmitInput(svc1.client))
    const p2 = submitReelGeneration(baseSubmitInput(svc2.client))

    await expect(p2).rejects.toBeInstanceOf(ReelInFlightError)
    // The rejected second call never inserted a reel row.
    expect(svc2.inserts.ugc_reels).toBeUndefined()

    releaseDerive(specWith(2))
    await expect(p1).resolves.toEqual({ id: 'reel-1' })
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
})
