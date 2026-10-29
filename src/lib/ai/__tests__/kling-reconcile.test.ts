/**
 * reconcileKlingCompletion — the Motion Control cap-then-refund money path (ENG-205).
 *
 * Only the pure `computeKlingReconcileRefund` was covered before; the DB wrapper that actually
 * spends the refund had no test at any of its three completion legs. These pin the invariants
 * that make the wrapper safe to call:
 *
 *   - `credit_cost` is lowered ONLY when the refund actually applied. `refund_credits` is
 *     ONE-SHOT per row (it CASes `credits_refunded` false→true and returns -1 forever after),
 *     so lowering the recorded cost after a refund that did NOT apply would leave the row
 *     claiming the wallet holds less than it does, and the later failure refund — already
 *     consumed — would silently return nothing.
 *   - a no-op reconcile must not touch the wallet at all.
 *   - the provider-reported duration is persisted regardless of whether a refund follows,
 *     because the lightbox uses it to explain a short follow.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

const { refundVideoCredits } = vi.hoisted(() => ({
  refundVideoCredits: vi.fn<(...args: unknown[]) => Promise<boolean>>(async () => true),
}))
vi.mock('@/lib/credits/refund-video-credits', () => ({ refundVideoCredits }))

import { generateAudioFromOptions, reconcileKlingCompletion, resolutionFromOptions } from '@/lib/ai/kling-reconcile'

type Update = { payload: Record<string, unknown>; eqs: Record<string, unknown> }

function makeClient(updates: Update[]) {
  function builder() {
    const state = { payload: null as Record<string, unknown> | null, eqs: {} as Record<string, unknown> }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const b: any = {}
    b.update = (p: Record<string, unknown>) => { state.payload = p; return b }
    b.eq = (c: string, v: unknown) => {
      state.eqs[c] = v
      updates.push({ payload: state.payload!, eqs: { ...state.eqs } })
      return Promise.resolve({ error: null })
    }
    return b
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return { from: () => builder() } as any
}

// ENG-1142: usage cents. Motion Control holds the 30 s video-orientation cap: 30 × 13.6¢ × 2.25 = 918.
const ROW = { id: 'row-1', publisher_id: 'pub-1', credit_cost: 918 }

describe('reconcileKlingCompletion', () => {
  beforeEach(() => {
    refundVideoCredits.mockClear()
    refundVideoCredits.mockImplementation(async () => true)
  })

  it('never re-prices a Seedance face overflow that finished on fal (ENG-1779)', async () => {
    const updates: Update[] = []
    await reconcileKlingCompletion(makeClient(updates), { ...ROW, credit_cost: 1258 }, 'seedance-2-5', '720p', 5)

    expect(refundVideoCredits).not.toHaveBeenCalled()
    expect(updates.map(update => update.payload)).toEqual([{ duration_sec: 5 }])
  })

  it('refunds the delta and lowers credit_cost when a 30 s hold produced 8s of output', async () => {
    const updates: Update[] = []
    // 918 cents held (video-orientation cap); 8s of 720p output bills 245.
    await reconcileKlingCompletion(makeClient(updates), ROW, 'kling-3-0-motion', '720p', 8)

    expect(refundVideoCredits).toHaveBeenCalledTimes(1)
    const [, jobId, publisherId, refund] = refundVideoCredits.mock.calls[0]
    expect(jobId).toBe('row-1')
    expect(publisherId).toBe('pub-1')
    expect(refund).toBe(673)

    const costWrite = updates.find(u => 'credit_cost' in u.payload)
    expect(costWrite?.payload.credit_cost).toBe(245)
    expect(costWrite?.eqs.id).toBe('row-1')
  })

  it('leaves credit_cost alone when the refund did NOT apply', async () => {
    // The one-shot guard already fired (or the RPC errored): refundVideoCredits returns false.
    // Recording a lower cost here would misstate what the wallet still holds, and the refund
    // that would have corrected it can never run again.
    refundVideoCredits.mockImplementation(async () => false)
    const updates: Update[] = []
    await reconcileKlingCompletion(makeClient(updates), ROW, 'kling-3-0-motion', '720p', 8)

    expect(refundVideoCredits).toHaveBeenCalledTimes(1)
    expect(updates.find(u => 'credit_cost' in u.payload)).toBeUndefined()
  })

  it('never touches the wallet when the output matches what was charged', async () => {
    const updates: Update[] = []
    // t2v/i2v/omni: 5s requested, 5s delivered → refund 0, so the row's single refund stays
    // unspent and available to the failure path.
    await reconcileKlingCompletion(makeClient(updates), { ...ROW, credit_cost: 153 }, 'kling-3-0', '720p', 5)

    expect(refundVideoCredits).not.toHaveBeenCalled()
    expect(updates.find(u => 'credit_cost' in u.payload)).toBeUndefined()
  })

  it('persists the observed duration even when no refund follows', async () => {
    const updates: Update[] = []
    await reconcileKlingCompletion(makeClient(updates), { ...ROW, credit_cost: 153 }, 'kling-3-0', '720p', 5.041)

    // Rounded the way Kling bills; the lightbox reads this to explain a short follow.
    const durWrite = updates.find(u => 'duration_sec' in u.payload)
    expect(durWrite?.payload.duration_sec).toBe(5)
  })

  it('settles a no-sound job on the no-sound row it was held at (ENG-1142)', async () => {
    const updates: Update[] = []
    // 10 s 720p without sound held 205 (9.1¢ a second); 5 s delivered bills 103.
    await reconcileKlingCompletion(
      makeClient(updates),
      { ...ROW, credit_cost: 205, options: { resolution: '720p', generateAudio: false } },
      'kling-3-0', '720p', 5,
    )
    expect(refundVideoCredits.mock.calls[0][3]).toBe(102)
    expect(updates.find(u => 'credit_cost' in u.payload)?.payload.credit_cost).toBe(103)
  })

  it('prices an unknown sound flag WITH sound, so it never refunds more than was held', async () => {
    const updates: Update[] = []
    await reconcileKlingCompletion(makeClient(updates), { ...ROW, credit_cost: 205 }, 'kling-3-0', '720p', 5)
    // With sound 5 s = 153, so only 52 comes back.
    expect(refundVideoCredits.mock.calls[0][3]).toBe(52)
  })

  it('does nothing when the provider reported no usable duration', async () => {
    const updates: Update[] = []
    await reconcileKlingCompletion(makeClient(updates), ROW, 'kling-3-0-motion', '720p', undefined)

    expect(refundVideoCredits).not.toHaveBeenCalled()
    expect(updates.find(u => 'duration_sec' in u.payload)).toBeUndefined()
  })
})

describe('resolutionFromOptions', () => {
  it('reads the stored billing resolution', () => {
    expect(resolutionFromOptions({ resolution: '1080p' })).toBe('1080p')
  })

  it('defaults conservatively to 720p for junk, null, and a missing key', () => {
    // Conservative = the CHEAPER rate, so a lost option can never over-refund.
    expect(resolutionFromOptions(null)).toBe('720p')
    expect(resolutionFromOptions({})).toBe('720p')
    expect(resolutionFromOptions({ resolution: 42 })).toBe('720p')
    expect(resolutionFromOptions('nonsense')).toBe('720p')
  })
})

describe('generateAudioFromOptions', () => {
  it('reads either spelling and leaves anything else unknown', () => {
    expect(generateAudioFromOptions({ generateAudio: false })).toBe(false)
    expect(generateAudioFromOptions({ generate_audio: true })).toBe(true)
    expect(generateAudioFromOptions({ generateAudio: 'no' })).toBeUndefined()
    expect(generateAudioFromOptions(null)).toBeUndefined()
  })
})
