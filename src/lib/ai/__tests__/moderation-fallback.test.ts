/**
 * Video moderation auto-fallback — the chain logic (Seedance real-person block → HappyHorse → Omni).
 * Billing-sensitive: the re-route must keep the SAME row + charge (same cost) and only start the chain
 * on a genuine face-block, escalating an in-progress fallback on any failure, bounded so it can't loop.
 */
import { describe, it, expect, vi } from 'vitest'
import {
  reconstructRouteInput,
  nextFallback,
  attemptModerationFallback,
  type FallbackRow,
} from '@/lib/ai/moderation-fallback'

const FACE_BLOCK = 'Seedance 2.0 submit failed: 400 {"error":{"code":"InputImageSensitiveContentDetected.PrivacyInformation"}}'
const OTHER_ERR = 'Seedance 2.0 submit failed: 500 upstream exploded'
const KEYFRAME = 'https://sb.example/ai_videos/u/uploads/story/co/scene-2.png'

const seedanceOptions = {
  ratio: '9:16',
  duration: 6,
  watermark: false,
  references: [{ url: KEYFRAME, role: 'first_frame', type: 'image' }],
  resolution: '720p',
  generate_audio: false,
}

/** Chainable mock that captures the .update() payload and returns a claimed row from .maybeSingle(). */
function mockClient(opts: { claimed?: boolean } = {}) {
  const updates: Record<string, unknown>[] = []
  const b: Record<string, unknown> = {}
  b.from = () => b
  b.update = (payload: Record<string, unknown>) => { updates.push(payload); return b }
  b.eq = () => b
  b.in = () => b
  b.select = () => b
  b.maybeSingle = () => Promise.resolve({ data: opts.claimed === false ? null : { id: 'row-1' }, error: null })
  return { client: b as never, updates }
}

describe('reconstructRouteInput', () => {
  it('pulls the keyframe (first_frame) + params from a Seedance options blob', () => {
    expect(reconstructRouteInput(seedanceOptions)).toEqual({
      keyframeUrl: KEYFRAME,
      referenceUrls: [],
      durationSec: 6,
      aspectRatio: '9:16',
      generateAudio: false,
    })
  })

  it('pulls keyframe + refs from a DashScope media blob (reference_image[0] is the keyframe)', () => {
    const r = reconstructRouteInput({ ratio: '16:9', duration: 5, media: [
      { url: 'k', type: 'reference_image' },
      { url: 'r1', type: 'reference_image' },
    ] })
    expect(r).toMatchObject({ keyframeUrl: 'k', referenceUrls: ['r1'], durationSec: 5, aspectRatio: '16:9' })
  })

  it('returns null when there is no usable keyframe', () => {
    expect(reconstructRouteInput(null)).toBeNull()
    expect(reconstructRouteInput({})).toBeNull()
    expect(reconstructRouteInput({ references: [] })).toBeNull()
  })
})

describe('nextFallback (bounded chain)', () => {
  it('progresses 0→HappyHorse, 1→Omni, then exhausts', () => {
    expect(nextFallback(0)).toEqual({ model: 'happyhorse-1.1-r2v', provider: 'dashscope', nextStage: 1 })
    expect(nextFallback(1)).toEqual({ model: 'gemini-omni-flash', provider: 'google', nextStage: 2 })
    expect(nextFallback(2)).toBeNull()
  })
})

describe('attemptModerationFallback', () => {
  const row = (over: Partial<FallbackRow> = {}): FallbackRow => ({
    id: 'row-1', model: 'seedance-2-0', provider: 'byteplus', options: seedanceOptions, credit_cost: 6, fallback_stage: 0, ...over,
  })

  it('does NOT re-route a NON-face-block failure at stage 0 (genuine failure → caller fails+refunds)', async () => {
    const { client, updates } = mockClient()
    expect(await attemptModerationFallback(client, row(), OTHER_ERR)).toBe(false)
    expect(updates).toHaveLength(0)
  })

  it('re-routes a Seedance face-block to HappyHorse (dashscope), stage→1, charge untouched', async () => {
    const { client, updates } = mockClient()
    expect(await attemptModerationFallback(client, row(), FACE_BLOCK)).toBe(true)
    expect(updates).toHaveLength(1)
    const u = updates[0]
    expect(u).toMatchObject({ status: 'pending', model: 'happyhorse-1.1-r2v', provider: 'dashscope', fallback_stage: 1, external_task_id: null })
    // the keyframe rides as a DashScope reference_image; NO credit fields are touched (same cost).
    expect(JSON.stringify(u.options)).toContain(KEYFRAME)
    expect(JSON.stringify(u.options)).toContain('reference_image')
    expect(u).not.toHaveProperty('credit_cost')
  })

  it('escalates an in-progress fallback (stage 1) to Omni on ANY failure', async () => {
    const { client, updates } = mockClient()
    expect(await attemptModerationFallback(client, row({ model: 'happyhorse-1.1-r2v', provider: 'dashscope', fallback_stage: 1 }), OTHER_ERR)).toBe(true)
    expect(updates[0]).toMatchObject({ model: 'gemini-omni-flash', provider: 'google', fallback_stage: 2 })
    expect(JSON.stringify(updates[0].options)).toContain(KEYFRAME) // keyframe carried for the google leg
  })

  it('stops at the end of the chain (stage 2 → false, caller fails+refunds)', async () => {
    const { client, updates } = mockClient()
    expect(await attemptModerationFallback(client, row({ fallback_stage: 2 }), FACE_BLOCK)).toBe(false)
    expect(updates).toHaveLength(0)
  })

  it('does not re-route when the keyframe cannot be reconstructed', async () => {
    const { client, updates } = mockClient()
    expect(await attemptModerationFallback(client, row({ options: {} }), FACE_BLOCK)).toBe(false)
    expect(updates).toHaveLength(0)
  })

  it('returns false if the CAS claim is lost (a concurrent writer already moved the row)', async () => {
    const { client } = mockClient({ claimed: false })
    expect(await attemptModerationFallback(client, row(), FACE_BLOCK)).toBe(false)
  })
})
