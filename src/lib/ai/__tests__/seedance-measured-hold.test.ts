import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { normalizeVideoSubmission } from '@/lib/ai/normalize-video-submission'
import { calculateSeedance25FinalCredits, calculateSeedance25ReservationCredits } from '@/lib/ai/seedance-2-5-pricing'
import { seedance25MeasuredClipHold, type ModelId } from '@/lib/ai/ai-video-models'
import { signClipReceipt } from '@/lib/ai/reference-clip-receipt'
import { referenceVideoHoldSeconds } from '@/lib/ai/seedance-draft'

// ENG-1334: a Seedance 2.5 clip with a verified measured length holds what BytePlus can bill.
const USER = 'user-1'
const path = (name: string) => `${USER}/uploads/${name}`
const OWN = (name: string) => `https://projectref.supabase.co/storage/v1/object/public/ai_videos/${path(name)}`

function measuredClip(seconds: number, name = 'clip-720p.mp4', signFor = { userId: USER, storagePath: path(name) }) {
  return {
    type: 'video', role: 'reference_video', url: OWN(name), durationSec: Math.round(seconds),
    measuredDurationSec: seconds,
    durationReceipt: signClipReceipt({ ...signFor, durationSec: seconds }),
  }
}

function submit(input: {
  references: unknown[]
  duration?: number
  resolution?: string
  model?: ModelId
  task?: 'edit' | 'extend'
  publisherId?: string | null
  draftPreview?: boolean
}) {
  const result = normalizeVideoSubmission({
    prompt: 'Remove the title text in the sky',
    model: input.model ?? 'seedance-2-5',
    options: {
      duration: input.duration ?? 5,
      resolution: input.resolution ?? '720p',
      references: input.references,
      ...(input.task && { omniReferenceTaskType: input.task }),
    },
  }, {
    pricingMode: 'manual',
    ...(input.publisherId !== null && { publisherId: input.publisherId ?? USER }),
    ...(input.draftPreview && { seedanceDraftPreview: true }),
  })
  if (!result.ok) throw new Error(result.message)
  return result.value
}

const hold = (outputSec: number, clipSec: number, resolution: '480p' | '720p' | '1080p' = '720p') =>
  calculateSeedance25ReservationCredits(outputSec, 'with-reference-video', clipSec, resolution)

beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://projectref.supabase.co')
  vi.stubEnv('REFERENCE_CLIP_RECEIPT_SECRET', 'test-secret')
})
afterEach(() => vi.unstubAllEnvs())

describe('seedance25MeasuredClipHold', () => {
  it('holds the longer of the length asked for and the clip, plus the clip', () => {
    expect(seedance25MeasuredClipHold(5, [12])).toEqual({ outputSec: 12, clipSec: 12 })
    expect(seedance25MeasuredClipHold(24, [10])).toEqual({ outputSec: 24, clipSec: 10 })
    expect(seedance25MeasuredClipHold(5, [6, 5.958])).toEqual({ outputSec: 6, clipSec: 11.958 })
  })

  it('caps both sides at 30 s', () => {
    expect(seedance25MeasuredClipHold(30, [30])).toEqual({ outputSec: 30, clipSec: 30 })
    expect(seedance25MeasuredClipHold(5, [20, 20])).toEqual({ outputSec: 20, clipSec: 30 })
  })

  it('gives up when there is no clip or any clip is unmeasured', () => {
    expect(seedance25MeasuredClipHold(5, [])).toBeNull()
    expect(seedance25MeasuredClipHold(5, [12, undefined])).toBeNull()
    expect(seedance25MeasuredClipHold(5, [0])).toBeNull()
    expect(seedance25MeasuredClipHold(5, [Number.NaN])).toBeNull()
  })
})

describe('the Seedance 2.5 submit hold', () => {
  it('holds a 5 s clip with 5 s asked for at 10 s, not 35 s', () => {
    const value = submit({ references: [measuredClip(5.06)] })
    expect(value.perVideoCost).toBe(hold(5.06, 5.06))
    expect(value.perVideoCost).toBeLessThan(hold(5, 30))
    expect(value.seedance25CapPerVideoCost).toBe(hold(5, 30))
  })

  it('holds a 12 s clip with 5 s asked for as 12 + 12, which also covers a read-as-edit resend', () => {
    expect(submit({ references: [measuredClip(12)] }).perVideoCost).toBe(hold(12, 12))
  })

  it('covers a 30 s clip edit in full, which the cap hold did not', () => {
    const value = submit({ references: [measuredClip(30)] })
    expect(value.perVideoCost).toBe(hold(30, 30))
    expect(value.perVideoCost).toBeGreaterThan(hold(5, 30))
  })

  it('holds an edit at its clip length on both sides', () => {
    expect(submit({ references: [measuredClip(12)], task: 'edit' }).perVideoCost).toBe(hold(12, 12))
  })

  it('holds a smart length at the model maximum plus the measured clip', () => {
    expect(submit({ references: [measuredClip(10)], duration: -1 }).perVideoCost).toBe(hold(30, 10))
  })

  it('prices a draft preview at 480p from the measured clip', () => {
    expect(submit({ references: [measuredClip(8)], draftPreview: true }).perVideoCost).toBe(hold(8, 8, '480p'))
  })

  it('stores the verified length and never the receipt', () => {
    const value = submit({ references: [measuredClip(12)] })
    const stored = value.providerOptions.references as Array<Record<string, unknown>>
    expect(stored[0]).toMatchObject({ role: 'reference_video', measuredDurationSec: 12 })
    expect(JSON.stringify(value.providerOptions)).not.toContain('durationReceipt')
  })
})

describe('everything else keeps the 30 s cap hold', () => {
  const cap = hold(5, 30)

  it.each([
    ['a forged receipt', { ...measuredClip(5), durationReceipt: 'forged' }],
    ['a changed length', { ...measuredClip(30), measuredDurationSec: 5 }],
    ['a receipt for another user', measuredClip(5, 'clip-720p.mp4', { userId: 'user-2', storagePath: 'user-2/uploads/clip-720p.mp4' })],
    ['a receipt for another file', measuredClip(5, 'clip-720p.mp4', { userId: USER, storagePath: path('short.mp4') })],
    ['no receipt (the browser length alone)', { type: 'video', role: 'reference_video', url: OWN('clip.mp4'), durationSec: 5 }],
  ])('%s', (_, reference) => {
    const value = submit({ references: [reference] })
    expect(value.perVideoCost).toBe(cap)
    expect(value).not.toHaveProperty('seedance25CapPerVideoCost')
    expect((value.providerOptions.references as Array<Record<string, unknown>>)[0]).not.toHaveProperty('measuredDurationSec')
  })

  it('a caller with no publisher (Auto plan, API key route without receipts)', () => {
    expect(submit({ references: [measuredClip(5)], publisherId: null }).perVideoCost).toBe(cap)
  })

  it('a missing receipt secret', () => {
    const reference = measuredClip(5)
    vi.stubEnv('REFERENCE_CLIP_RECEIPT_SECRET', '')
    expect(submit({ references: [reference] }).perVideoCost).toBe(cap)
  })

  it('any unmeasured clip among several', () => {
    const unmeasured = { type: 'video', role: 'reference_video', url: OWN('b.mp4'), durationSec: 5 }
    expect(submit({ references: [measuredClip(5, 'a.mp4'), unmeasured] }).perVideoCost).toBe(cap)
  })

  it('an extend, which keeps its own 30 s rule (ENG-1155)', () => {
    const extend = submit({ references: [measuredClip(8)], task: 'extend' })
    const unmeasured = submit({ references: [{ type: 'video', role: 'reference_video', url: OWN('clip-720p.mp4'), durationSec: 8 }], task: 'extend' })
    expect(extend.perVideoCost).toBe(unmeasured.perVideoCost)
  })

  it('Seedance 2.0, whose hold this ticket does not change', () => {
    const measured = submit({ references: [measuredClip(5)], model: 'seedance-2-0' })
    const plain = submit({ references: [{ type: 'video', role: 'reference_video', url: OWN('clip-720p.mp4'), durationSec: 5 }], model: 'seedance-2-0' })
    expect(measured.perVideoCost).toBe(plain.perVideoCost)
  })
})

describe('the measured hold covers what BytePlus actually billed on staging (2026-09-27 to 10-14)', () => {
  // Every settled reference-clip Seedance 2.5 job on staging: length asked for, browser clip
  // seconds, resolution and BytePlus's own total_tokens.
  const billed = [
    { picked: 5, clips: [5.06], res: '720p', tokens: 216_000 },
    { picked: 9, clips: [5.958333, 6], res: '720p', tokens: 432_900 },
    { picked: 5, clips: [6], res: '480p', tokens: 106_082 },
    { picked: 5, clips: [5.06], res: '480p', tokens: 96_075 },
    { picked: 12, clips: [10], res: '480p', tokens: 211_765 },
    { picked: 24, clips: [10], res: '480p', tokens: 384_700 },
    { picked: -1, clips: [13.576667], res: '480p', tokens: 253_397 },
    { picked: 5, clips: [12.064], res: '480p', tokens: 163_327 },
    { picked: 5, clips: [5.958333], res: '480p', tokens: 96_475 },
  ] as const

  it.each(billed)('$picked s asked, clips $clips, $res', ({ picked, clips, res, tokens }) => {
    const references = clips.map((seconds, i) => measuredClip(seconds, `clip-${i}.mp4`))
    const value = submit({ references, duration: picked, resolution: res })
    const charged = calculateSeedance25FinalCredits(tokens, 'with-reference-video', res)!
    expect(value.perVideoCost).toBeGreaterThanOrEqual(charged)
  })
})

describe('the 1080p promote clip hold', () => {
  it('uses the stored measured lengths when every clip has one', () => {
    expect(referenceVideoHoldSeconds({ references: [{ type: 'video', role: 'reference_video', url: OWN('a.mp4'), durationSec: 12, measuredDurationSec: 12.06 }] })).toBe(12.06)
  })

  it('keeps the cap when any clip has none, and holds nothing without a clip', () => {
    expect(referenceVideoHoldSeconds({ references: [
      { type: 'video', role: 'reference_video', url: OWN('a.mp4'), durationSec: 5, measuredDurationSec: 5 },
      { type: 'video', role: 'reference_video', url: OWN('b.mp4'), durationSec: 5 },
    ] })).toBe(30)
    expect(referenceVideoHoldSeconds({ references: [{ type: 'image', role: 'reference_image', url: OWN('a.png') }] })).toBe(0)
  })
})
